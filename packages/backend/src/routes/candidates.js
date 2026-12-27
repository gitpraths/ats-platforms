import { Router } from "express";
import { pool } from "../config/db.js";
import { requireAuth, requireRole, requirePermission, requireSuperAdmin } from "../middleware/auth.js";
import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { mountCandidateTrainingsList } from "./candidate-trainings.js";
import { toTitleCase } from "../utils/toTitleCase.js";
import { uploadToR2, getFromR2, deleteFromR2 } from "../services/r2Storage.js";
import { createNotification } from "../services/notifications.js";
import logger from "../config/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const candidatesRouter = Router();
candidatesRouter.use(requireAuth);
mountCandidateTrainingsList(candidatesRouter);

const ALLOWED_DOC_TYPES = ["cv", "id", "certificate", "other"];
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

// Resolve uploads dir — uses Railway Volume path if UPLOAD_DIR is set
const UPLOADS_ROOT = process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");

function getDocUpload(candidateId) {
  const dir = path.join(UPLOADS_ROOT, "candidates", candidateId);
  fs.mkdirSync(dir, { recursive: true });
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, dir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname);
      cb(null, `${Date.now()}-${file.fieldname}${ext}`);
    },
  });
  return multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_MIME_TYPES.includes(file.mimetype)) cb(null, true);
      else cb(new Error("Invalid file type"));
    },
  });
}

// ── PATCH /api/candidates/bulk-assign ────────────────────
candidatesRouter.patch("/bulk-assign", requirePermission("candidates:edit"), async (req, res, next) => {
  try {
    const { candidate_ids, staff_id } = req.body;
    if (!Array.isArray(candidate_ids) || candidate_ids.length === 0) {
      return res.status(400).json({ success: false, error: "candidate_ids array is required" });
    }
    const targetStaffId = staff_id || null;
    const { rowCount } = await pool.query(
      `UPDATE candidates
       SET staff_id = $1, updated_at = NOW(), updated_by = $2
       WHERE id = ANY($3::uuid[])`,
      [targetStaffId, req.user.id, candidate_ids]
    );
    if (targetStaffId && rowCount > 0) {
      createNotification({
        recipientUserId: targetStaffId,
        actorUserId: req.user.id,
        type: "candidate_assigned",
        title: `${rowCount} candidate${rowCount > 1 ? "s" : ""} assigned to you`,
        message: `${req.user.name || "A team member"} assigned ${rowCount} candidate${rowCount > 1 ? "s" : ""} to your caseload.`,
        link: "/candidates",
      });
    }
    res.json({ success: true, data: { updated: rowCount, staff_id: targetStaffId } });
  } catch (err) { next(err); }
});

// ── PATCH /api/candidates/:id/star ───────────────────────
candidatesRouter.patch("/:id/star", requirePermission("candidates:edit"), async (req, res, next) => {
  try {
    const { is_starred } = req.body;
    const { rows } = await pool.query(
      is_starred === undefined
        ? `UPDATE candidates SET is_starred = NOT COALESCE(is_starred, FALSE), updated_at = NOW(), updated_by = $2 WHERE id = $1 RETURNING id, is_starred`
        : `UPDATE candidates SET is_starred = $3, updated_at = NOW(), updated_by = $2 WHERE id = $1 RETURNING id, is_starred`,
      is_starred === undefined ? [req.params.id, req.user.id] : [req.params.id, req.user.id, Boolean(is_starred)]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Candidate not found" });
    res.json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

// ── GET /api/candidates/check-duplicate ─────────────────
candidatesRouter.get("/check-duplicate", async (req, res, next) => {
  try {
    const { phone, name, exclude_id } = req.query;
    const results = {};
    if (phone) {
      const { rows } = await pool.query(
        `SELECT id, name, email FROM candidates WHERE phone = $1 ${exclude_id ? 'AND id != $2' : ''} LIMIT 1`,
        exclude_id ? [phone, exclude_id] : [phone]
      );
      if (rows[0]) results.phone = rows[0];
    }
    if (name) {
      const { rows } = await pool.query(
        `SELECT id, name, email FROM candidates WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) ${exclude_id ? 'AND id != $2' : ''} LIMIT 1`,
        exclude_id ? [name, exclude_id] : [name]
      );
      if (rows[0]) results.name = rows[0];
    }
    res.json({ success: true, data: results });
  } catch (err) { next(err); }
});

// ── GET /api/candidates ──────────────────────────────────
candidatesRouter.get("/", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, q, search, work_status, provider_id, staff_id } = req.query;
    const offset = (Number(page) - 1) * Number(limit);
    const searchTerm = `%${q || search || ""}%`;

    const conditions = [
      `(c.name ILIKE $1 OR c.email ILIKE $1 OR c.phone ILIKE $1
        OR pr.name ILIKE $1
        OR EXISTS (
          SELECT 1 FROM master_industries mi
          WHERE mi.name ILIKE $1 AND mi.name = ANY(c.industry_preference)
        ))`
    ];
    const params = [searchTerm];
    let idx = 2;

    // Provider scope
    if (req.user.role === "provider") {
      conditions.push(`c.provider_id = $${idx}`);
      params.push(req.user.provider_id);
      idx++;
    } else if (provider_id) {
      conditions.push(`c.provider_id = $${idx}`);
      params.push(provider_id);
      idx++;
    }

    if (work_status) {
      conditions.push(`c.work_status = $${idx}`);
      params.push(work_status);
      idx++;
    }

    if (staff_id) {
      conditions.push(`COALESCE(c.staff_id, c.created_by) = $${idx}`);
      params.push(staff_id);
      idx++;
    }

    const where = `WHERE ${conditions.join(" AND ")}`;

    const { rows } = await pool.query(
      `SELECT c.*, COUNT(a.id)::int AS application_count,
              pr.name AS provider_name,
              con.name AS consultant_name,
              COALESCE(c.staff_id, c.created_by) AS staff_id,
              u_staff.name AS staff_name
       FROM candidates c
       LEFT JOIN applications a  ON a.candidate_id = c.id
       LEFT JOIN providers pr    ON pr.id = c.provider_id
       LEFT JOIN consultants con ON con.id = c.consultant_id
       LEFT JOIN users u_staff   ON u_staff.id = COALESCE(c.staff_id, c.created_by)
       ${where}
       GROUP BY c.id, pr.name, con.name, u_staff.name
       ORDER BY c.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, Number(limit), offset]
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── GET /api/candidates/:id ────────────────────────────
candidatesRouter.get("/:id", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.*,
              pr.name  AS provider_name,
              con.name AS consultant_name,
              COALESCE(c.staff_id, c.created_by) AS staff_id,
              u_staff.name  AS staff_name,
              u_staff.email AS staff_email
       FROM candidates c
       LEFT JOIN providers   pr      ON pr.id  = c.provider_id
       LEFT JOIN consultants con     ON con.id = c.consultant_id
       LEFT JOIN users       u_staff ON u_staff.id = COALESCE(c.staff_id, c.created_by)
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Candidate not found" });

    // Provider scope
    if (req.user.role === "provider" && rows[0].provider_id !== req.user.provider_id) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    // Active application dates and placement details
    const { rows: apps } = await pool.query(
      `SELECT a.id, a.job_id, a.stage, a.source, a.score, a.applied_at,
              a.interview_date, a.ets_date, a.placement_date,
              j.title AS job_title,
              p.id AS placement_id,
              p.employment_status AS placement_status,
              p.end_date AS placement_end_date,
              p.notes AS placement_notes,
              p.termination_reason AS placement_termination_reason
       FROM applications a
       JOIN jobs j ON a.job_id = j.id
       LEFT JOIN placements p ON p.application_id = a.id
       WHERE a.candidate_id = $1 AND a.deleted_at IS NULL
       ORDER BY a.applied_at DESC`,
      [req.params.id]
    );

    // Full application history (including soft-deleted applications + who removed them)
    const { rows: appHistory } = await pool.query(
      `SELECT a.id, a.job_id, a.stage, a.source, a.applied_at, a.deleted_at,
              a.deleted_by, u_del.name AS deleted_by_name,
              a.interview_date, a.ets_date, a.placement_date,
              j.title AS job_title,
              p.id AS placement_id,
              p.employment_status AS placement_status,
              p.end_date AS placement_end_date
       FROM applications a
       JOIN jobs j ON a.job_id = j.id
       LEFT JOIN placements p ON p.application_id = a.id
       LEFT JOIN users u_del ON u_del.id = a.deleted_by
       WHERE a.candidate_id = $1
       ORDER BY a.applied_at DESC`,
      [req.params.id]
    );

    // Compute most recent activity across profile update, notes, documents, applications
    const { rows: [recentAct] } = await pool.query(
      `SELECT ts, label, actor_name FROM (
         SELECT c.updated_at AS ts, 'Profile updated' AS label, u.name AS actor_name
           FROM candidates c LEFT JOIN users u ON u.id = c.updated_by WHERE c.id = $1 AND c.updated_at IS NOT NULL
         UNION ALL
         SELECT n.created_at AS ts, 'Communication note added' AS label, u.name AS actor_name
           FROM candidate_notes n LEFT JOIN users u ON u.id = n.created_by WHERE n.candidate_id = $1
         UNION ALL
         SELECT d.created_at AS ts, ('Document uploaded: ' || COALESCE(d.file_name, 'file')) AS label, u.name AS actor_name
           FROM candidate_documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.candidate_id = $1
         UNION ALL
         SELECT a.updated_at AS ts, ('Application stage: ' || a.stage) AS label, NULL::text AS actor_name
           FROM applications a WHERE a.candidate_id = $1 AND a.deleted_at IS NULL
       ) acts
       ORDER BY ts DESC NULLS LAST
       LIMIT 1`,
      [req.params.id]
    );

    res.json({
      success: true,
      data: {
        ...rows[0],
        applications: apps,
        application_history: appHistory,
        last_activity_at: recentAct?.ts || rows[0].updated_at || rows[0].created_at,
        last_activity_label: recentAct?.label || "Profile created",
        last_activity_by: recentAct?.actor_name || null,
      },
    });
  } catch (err) { next(err); }
});

function validateCandidateDate(val, label) {
  if (val === undefined || val === null || val === "") return null;
  const s = String(val).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return `${label} must be a valid YYYY-MM-DD date`;
  const year = Number(m[1]);
  if (year < 1900 || year > 2100) return `${label} year must be between 1900 and 2100`;
  return null;
}

// ── POST /api/candidates ─────────────────────────────────
candidatesRouter.post("/", requirePermission("candidates:create"), async (req, res, next) => {
  try {
    const {
      first_name, last_name, name,
      email, phone, suburb, city, state, postcode,
      provider_id, consultant_id, staff_id,
      date_referred, benchmark_hours, availability,
      industry_preference, car, police_check, wwc,
      comments, notes,
      wage_subsidy, wage_subsidy_amount, interested_job, intention_to_work, work_status,
    } = req.body;

    const dateErr = validateCandidateDate(date_referred, "Date referred");
    if (dateErr) return res.status(400).json({ success: false, error: dateErr });

    const cleanFirst = first_name ? toTitleCase(first_name.trim()) : null;
    const cleanLast = last_name ? toTitleCase(last_name.trim()) : null;
    const fullName = toTitleCase((name || [cleanFirst, cleanLast].filter(Boolean).join(" ")).trim());
    const cleanSuburb = (suburb || city) ? toTitleCase((suburb || city).trim()) : null;

    if (!fullName.trim()) return res.status(400).json({ success: false, error: "Name is required" });
    if (!phone)          return res.status(400).json({ success: false, error: "Phone is required" });
    if (!provider_id)    return res.status(400).json({ success: false, error: "Provider is required" });
    if (!benchmark_hours) return res.status(400).json({ success: false, error: "Benchmark hours is required" });

    // Check for existing candidate by email or first_name + last_name
    if (email && email.trim()) {
      const { rows: exEmail } = await pool.query(
        `SELECT id, name, first_name, last_name, email FROM candidates WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`,
        [email.trim()]
      );
      if (exEmail.length > 0) {
        const c = exEmail[0];
        return res.status(409).json({
          success: false,
          error: "A candidate with this email already exists",
          existing_candidate_id: c.id,
          existing_candidate_name: c.name || `${c.first_name || ""} ${c.last_name || ""}`.trim(),
        });
      }
    }

    if (cleanFirst && cleanLast) {
      const { rows: exName } = await pool.query(
        `SELECT id, name, first_name, last_name, email FROM candidates WHERE LOWER(TRIM(first_name)) = LOWER(TRIM($1)) AND LOWER(TRIM(last_name)) = LOWER(TRIM($2)) LIMIT 1`,
        [cleanFirst.trim(), cleanLast.trim()]
      );
      if (exName.length > 0) {
        const c = exName[0];
        return res.status(409).json({
          success: false,
          error: "A candidate with this first and last name already exists",
          existing_candidate_id: c.id,
          existing_candidate_name: c.name || `${c.first_name || ""} ${c.last_name || ""}`.trim(),
        });
      }
    }

    // Auto-generate sr_no
    const srResult = await pool.query("SELECT 'JS-' || LPAD(nextval('candidate_sr_seq')::TEXT, 3, '0') AS sr_no");
    const sr_no = srResult.rows[0].sr_no;

    const { rows } = await pool.query(
      `INSERT INTO candidates
         (sr_no, name, first_name, last_name,
          email, phone, suburb, city, state, postcode, country,
          provider_id, consultant_id, staff_id, date_referred,
          benchmark_hours, availability, industry_preference,
          car, police_check, wwc,
          comments, notes, interested_job,
          wage_subsidy, wage_subsidy_amount, work_status, intention_to_work,
          created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$29)
       RETURNING *`,
      [
        sr_no, fullName, cleanFirst || null, cleanLast || null,
        email || null, phone, cleanSuburb || null, cleanSuburb || null, state || null,
        postcode || null, "Australia",
        provider_id, consultant_id || null, staff_id || req.user.id, date_referred || null,
        benchmark_hours ? Number(benchmark_hours) : null, availability || null,
        industry_preference || [],
        car || null, police_check || null, wwc || null,
        comments || notes || null, notes || comments || null, interested_job || null,
        wage_subsidy ?? false, wage_subsidy_amount || null,
        intention_to_work === "remove_from_main_list" ? "inactive" : (work_status || "job_seeking"),
        intention_to_work || "suitable",
        req.user.id
      ]
    );
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      let existingId = null;
      let existingName = null;
      if (req.body.email) {
        const { rows: ex } = await pool.query(`SELECT id, name FROM candidates WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`, [req.body.email]);
        if (ex[0]) { existingId = ex[0].id; existingName = ex[0].name; }
      }
      return res.status(409).json({
        success: false,
        error: "A candidate with this email already exists",
        existing_candidate_id: existingId,
        existing_candidate_name: existingName,
      });
    }
    next(err);
  }
});

// ── PUT /api/candidates/:id ──────────────────────────────
candidatesRouter.put("/:id", requirePermission("candidates:edit"), async (req, res, next) => {
  try {
    const {
      first_name, last_name, name,
      email, phone, suburb, city, state, postcode,
      provider_id, consultant_id, staff_id, date_referred,
      benchmark_hours, availability, industry_preference,
      car, police_check, wwc,
      comments, notes, interested_job,
      wage_subsidy, wage_subsidy_amount, work_status, intention_to_work,
    } = req.body;

    const dateErr = validateCandidateDate(date_referred, "Date referred");
    if (dateErr) return res.status(400).json({ success: false, error: dateErr });

    const cleanFirst = first_name !== undefined ? (first_name ? toTitleCase(first_name.trim()) : null) : undefined;
    const cleanLast = last_name !== undefined ? (last_name ? toTitleCase(last_name.trim()) : null) : undefined;
    const cleanName = name !== undefined
      ? (name ? toTitleCase(name.trim()) : null)
      : (cleanFirst && cleanLast ? `${cleanFirst} ${cleanLast}` : (cleanFirst || undefined));
    const cleanSuburb = (suburb !== undefined || city !== undefined)
      ? (suburb || city ? toTitleCase((suburb || city).trim()) : null)
      : undefined;

    const { rows } = await pool.query(
      `UPDATE candidates SET
         name                = COALESCE($1,  name),
         first_name          = COALESCE($2,  first_name),
         last_name           = COALESCE($3,  last_name),
         email               = COALESCE($4,  email),
         phone               = COALESCE($5,  phone),
         suburb              = COALESCE($6,  suburb),
         city                = COALESCE($6,  city),
         state               = COALESCE($7,  state),
         postcode            = COALESCE($8,  postcode),
         provider_id         = COALESCE($9,  provider_id),
         consultant_id       = COALESCE($10, consultant_id),
         date_referred       = COALESCE($11, date_referred),
         benchmark_hours     = COALESCE($12, benchmark_hours),
         availability        = COALESCE($13, availability),
         industry_preference = COALESCE($14, industry_preference),
         car                 = $15,
         police_check        = $16,
         wwc                 = $17,
         comments            = COALESCE($18, comments),
         notes               = COALESCE($18, notes),
         interested_job      = COALESCE($19, interested_job),
         wage_subsidy        = COALESCE($20, wage_subsidy),
         wage_subsidy_amount = COALESCE($21, wage_subsidy_amount),
         work_status         = CASE
                                 WHEN $23 = 'remove_from_main_list' THEN 'inactive'
                                 ELSE COALESCE($22, work_status)
                               END,
         intention_to_work   = COALESCE($23, intention_to_work),
         staff_id            = CASE WHEN $27 = true THEN $24 ELSE staff_id END,
         updated_at          = NOW(),
         updated_by          = $26
       WHERE id = $25 RETURNING *`,
      [
        cleanName !== undefined ? cleanName : null,
        cleanFirst !== undefined ? cleanFirst : null,
        cleanLast !== undefined ? cleanLast : null,
        email      || null,
        phone      || null,
        cleanSuburb !== undefined ? cleanSuburb : null,
        state      || null,
        postcode   || null,
        provider_id   || null,
        consultant_id || null,
        date_referred || null,
        benchmark_hours ? Number(benchmark_hours) : null,
        availability || null,
        industry_preference || null,
        car          || null,
        police_check || null,
        wwc          || null,
        comments || notes || null,
        interested_job || null,
        wage_subsidy !== undefined ? wage_subsidy : null,
        wage_subsidy_amount || null,
        work_status || null,
        intention_to_work || null,
        staff_id !== undefined ? (staff_id || null) : null,
        req.params.id,
        req.user.id,
        staff_id !== undefined,
      ]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Candidate not found" });
    const updatedCand = rows[0];

    // Bidirectional sync: if candidate work_status was explicitly changed, keep latest placement in sync
    if (work_status) {
      if (work_status === "placed") {
        await pool.query(
          `UPDATE placements
           SET employment_status = 'active', end_date = NULL, updated_at = NOW()
           WHERE id = (
             SELECT id FROM placements WHERE candidate_id = $1 ORDER BY created_at DESC LIMIT 1
           ) AND COALESCE(employment_status, 'active') != 'active'`,
          [updatedCand.id]
        ).catch(() => {});
      } else if (work_status === "job_seeking" || work_status === "inactive") {
        await pool.query(
          `UPDATE placements
           SET employment_status = 'terminated', end_date = COALESCE(end_date, CURRENT_DATE), updated_at = NOW()
           WHERE candidate_id = $1 AND end_date IS NULL AND COALESCE(employment_status, 'active') = 'active'`,
          [updatedCand.id]
        ).catch(() => {});
      }
    }

    const ownerId = updatedCand.staff_id || updatedCand.created_by;
    if (ownerId && ownerId !== req.user.id) {
      createNotification({
        recipientUserId: ownerId,
        actorUserId: req.user.id,
        type: staff_id && staff_id === ownerId ? "candidate_assigned" : "candidate_updated",
        title: staff_id && staff_id === ownerId
          ? `Candidate assigned: ${updatedCand.name}`
          : `Candidate updated: ${updatedCand.name}`,
        message: `${req.user.name || "A team member"} updated ${updatedCand.name}'s profile.`,
        link: `/candidates/${updatedCand.id}`,
      });
    }
    res.json({ success: true, data: updatedCand });
  } catch (err) { next(err); }
});

// ── GET /api/candidates/:id/documents ───────────────────
candidatesRouter.get("/:id/documents", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { rows: candidate } = await pool.query("SELECT id, provider_id FROM candidates WHERE id = $1", [req.params.id]);
    if (!candidate[0]) return res.status(404).json({ success: false, error: "Candidate not found" });

    if (req.user.role === "provider" && candidate[0].provider_id !== req.user.provider_id) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const { rows } = await pool.query(
      `SELECT cd.*, u.name AS uploaded_by_name
       FROM candidate_documents cd
       LEFT JOIN users u ON u.id = cd.uploaded_by
       WHERE cd.candidate_id = $1
       ORDER BY cd.created_at DESC`,
      [req.params.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── POST /api/candidates/:id/documents ──────────────────
candidatesRouter.post("/:id/documents", requirePermission("candidates:edit"), async (req, res, next) => {
  const upload = getDocUpload(req.params.id);
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, error: err.message });
    if (!req.file) return res.status(400).json({ success: false, error: "file is required" });

    const { document_type } = req.body;
    if (!document_type || !ALLOWED_DOC_TYPES.includes(document_type)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ success: false, error: `document_type must be one of: ${ALLOWED_DOC_TYPES.join(", ")}` });
    }

    try {
      const { rows: candidate } = await pool.query("SELECT id FROM candidates WHERE id = $1", [req.params.id]);
      if (!candidate[0]) return res.status(404).json({ success: false, error: "Candidate not found" });

      const relativePath = `/uploads/candidates/${req.params.id}/${req.file.filename}`;
      const { rows } = await pool.query(
        `INSERT INTO candidate_documents
           (candidate_id, document_type, file_name, file_path, file_size, mime_type, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [
          req.params.id, document_type, req.file.originalname,
          relativePath, req.file.size, req.file.mimetype, req.user.id,
        ]
      );

      pool.query(
        `INSERT INTO activity_log (entity_type, entity_id, action, performed_by, metadata)
         VALUES ('candidate_document', $1, 'uploaded', $2, $3)`,
        [req.params.id, req.user.id, JSON.stringify({ document_type, file_name: req.file.originalname })]
      ).catch(() => {});

      // Asynchronously mirror uploaded document to Cloudflare R2 backup storage
      uploadToR2({
        key: relativePath,
        filePath: req.file.path,
        contentType: req.file.mimetype,
      }).catch((err) => {
        logger.error(`[R2 Background Upload Error] ${err.message}`);
      });

      res.status(201).json({ success: true, data: rows[0] });
    } catch (dbErr) { next(dbErr); }
  });
});

// ── GET /api/candidates/:id/documents/:doc_id/download ──
candidatesRouter.get("/:id/documents/:doc_id/download", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM candidate_documents WHERE id = $1 AND candidate_id = $2`,
      [req.params.doc_id, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Document not found" });
    const filePath = path.join(UPLOADS_ROOT, rows[0].file_path.replace(/^\/uploads\//, ""));

    if (fs.existsSync(filePath)) {
      return res.download(filePath, rows[0].file_name, (err) => {
        if (err && !res.headersSent) next(err);
      });
    }

    // Fallback: fetch from Cloudflare R2 backup storage
    const r2File = await getFromR2({ key: rows[0].file_path });
    if (r2File) {
      const safeName = encodeURIComponent(rows[0].file_name);
      res.setHeader("Content-Type", rows[0].mime_type || r2File.contentType || "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${safeName}`);
      if (r2File.contentLength) {
        res.setHeader("Content-Length", r2File.contentLength);
      }
      return r2File.stream.pipe(res);
    }

    return res.status(404).json({ success: false, error: "Document file not found on disk or backup storage" });
  } catch (err) { next(err); }
});

// ── GET /api/candidates/:id/documents/:doc_id/view ───────
// Serves the file inline so PDFs and images open in the browser tab
candidatesRouter.get("/:id/documents/:doc_id/view", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM candidate_documents WHERE id = $1 AND candidate_id = $2`,
      [req.params.doc_id, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Document not found" });
    const filePath = path.join(UPLOADS_ROOT, rows[0].file_path.replace(/^\/uploads\//, ""));

    if (fs.existsSync(filePath)) {
      const mimeType = rows[0].mime_type || "application/octet-stream";
      const safeName = encodeURIComponent(rows[0].file_name);
      return res.sendFile(path.resolve(filePath), {
        headers: {
          "Content-Type": mimeType,
          "Content-Disposition": `inline; filename*=UTF-8''${safeName}`
        }
      }, (err) => {
        if (err) next(err);
      });
    }

    // Fallback: fetch from Cloudflare R2 backup storage
    const r2File = await getFromR2({ key: rows[0].file_path });
    if (r2File) {
      const mimeType = rows[0].mime_type || r2File.contentType || "application/octet-stream";
      const safeName = encodeURIComponent(rows[0].file_name);
      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${safeName}`);
      if (r2File.contentLength) {
        res.setHeader("Content-Length", r2File.contentLength);
      }
      return r2File.stream.pipe(res);
    }

    return res.status(404).json({ success: false, error: "Document file not found on disk or backup storage" });
  } catch (err) { next(err); }
});

// ── DELETE /api/candidates/:id/documents/:doc_id ─────────
candidatesRouter.delete("/:id/documents/:doc_id", requirePermission("candidates:edit"), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM candidate_documents WHERE id = $1 AND candidate_id = $2 RETURNING *`,
      [req.params.doc_id, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Document not found" });

    const filePath = path.join(UPLOADS_ROOT, rows[0].file_path.replace(/^\/uploads\//, ""));
    fs.unlink(filePath, () => {});

    // Delete mirrored copy from Cloudflare R2
    deleteFromR2({ key: rows[0].file_path }).catch(() => {});

    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── Notes (Xero-style communication log) ─────────────────────────────────────

// GET /api/candidates/:id/notes  — list all notes newest first
candidatesRouter.get("/:id/notes", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT n.id, n.candidate_id, n.body, n.created_at, n.updated_at,
              u.id AS author_id, COALESCE(u.name, 'Staff Member') AS author_name, u.email AS author_email
         FROM candidate_notes n
         LEFT JOIN users u ON u.id = n.created_by
        WHERE n.candidate_id = $1
        ORDER BY n.created_at DESC`,
      [req.params.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// POST /api/candidates/:id/notes  — add a new note
candidatesRouter.post("/:id/notes", requirePermission("candidates:edit"), async (req, res, next) => {
  try {
    const { body } = req.body;
    if (!body || !body.trim()) {
      return res.status(400).json({ success: false, error: "Note body is required" });
    }

    const { rows } = await pool.query(
      `INSERT INTO candidate_notes (candidate_id, body, created_by)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [req.params.id, body.trim(), req.user.id]
    );
    // Return with author info
    const { rows: full } = await pool.query(
      `SELECT n.id, n.candidate_id, n.body, n.created_at, n.updated_at,
              u.id AS author_id, COALESCE(u.name, 'Staff Member') AS author_name, u.email AS author_email
         FROM candidate_notes n
         LEFT JOIN users u ON u.id = n.created_by
        WHERE n.id = $1`,
      [rows[0].id]
    );
    // Notify candidate's assigned staff if another staff member added a note
    pool.query("SELECT name, COALESCE(staff_id, created_by) AS owner_id FROM candidates WHERE id = $1", [req.params.id])
      .then(({ rows: cRows }) => {
        const c = cRows[0];
        if (c?.owner_id && c.owner_id !== req.user.id) {
          createNotification({
            recipientUserId: c.owner_id,
            actorUserId: req.user.id,
            type: "candidate_note",
            title: `New note on ${c.name}`,
            message: `${full[0]?.author_name || "Staff"}: "${body.trim().slice(0, 100)}"`,
            link: `/candidates/${req.params.id}`,
          });
        }
      })
      .catch(() => {});

    res.status(201).json({ success: true, data: full[0] });
  } catch (err) { next(err); }
});

// DELETE /api/candidates/:id/notes/:note_id  — edit permission required
candidatesRouter.delete(
  "/:id/notes/:note_id",
  requirePermission("candidates:edit"),
  async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `DELETE FROM candidate_notes WHERE id = $1 AND candidate_id = $2 RETURNING id`,
        [req.params.note_id, req.params.id]
      );
      if (!rows[0]) return res.status(404).json({ success: false, error: "Note not found" });
      res.json({ success: true });
    } catch (err) { next(err); }
  }
);

// DELETE /api/candidates/:id
candidatesRouter.delete("/:id", requireSuperAdmin, async (req, res, next) => {
  try {
    const { rows } = await pool.query("DELETE FROM candidates WHERE id = $1 RETURNING id", [req.params.id]);
    if (!rows[0]) return res.status(404).json({ success: false, error: "Candidate not found" });
    res.json({ success: true, data: { id: req.params.id } });
  } catch (err) { next(err); }
});
