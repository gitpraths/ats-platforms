import { Router } from "express";
import { pool } from "../config/db.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";

export const candidatePoolRouter = Router();
candidatePoolRouter.use(requireAuth);

function tabCondition(tab, intentionFilter = "") {
  switch (tab) {
    case "in_progress":
      return `EXISTS (
        SELECT 1 FROM applications a
        WHERE a.candidate_id = c.id
          AND a.deleted_at IS NULL
          AND a.stage IN ('applied','screening','interview','ets')
      ) AND c.work_status != 'inactive' AND COALESCE(c.intention_to_work, '') != 'remove_from_main_list'`;
    case "interview":
      return `EXISTS (
        SELECT 1 FROM applications a
        WHERE a.candidate_id = c.id
          AND a.deleted_at IS NULL
          AND a.stage = 'interview'
      ) AND c.work_status != 'inactive' AND COALESCE(c.intention_to_work, '') != 'remove_from_main_list'`;
    case "ets":
      return `EXISTS (
        SELECT 1 FROM applications a
        WHERE a.candidate_id = c.id
          AND a.deleted_at IS NULL
          AND a.stage = 'ets'
      ) AND c.work_status != 'inactive' AND COALESCE(c.intention_to_work, '') != 'remove_from_main_list'`;
    case "placed":
      return `(c.work_status = 'placed' OR EXISTS (SELECT 1 FROM placements p WHERE p.candidate_id = c.id))`;
    case "not_successful":
      return `NOT EXISTS (
          SELECT 1 FROM applications a
          WHERE a.candidate_id = c.id
            AND a.deleted_at IS NULL
            AND a.stage IN ('applied','screening','interview','ets')
        )
        AND EXISTS (
          SELECT 1 FROM applications a2
          WHERE a2.candidate_id = c.id
            AND a2.deleted_at IS NULL
            AND a2.stage = 'rejected'
        )
        AND c.work_status NOT IN ('placed','inactive')
        AND COALESCE(c.intention_to_work, '') != 'remove_from_main_list'`;
    case "inactive":
      return `(c.work_status = 'inactive' OR c.intention_to_work = 'remove_from_main_list')`;
    default:
      if (intentionFilter === "remove_from_main_list") {
        return "1=1";
      }
      return `(c.work_status != 'inactive' AND COALESCE(c.intention_to_work, '') != 'remove_from_main_list')`;
  }
}

// GET /api/candidate-pool
candidatePoolRouter.get("/", requirePermission("candidates:view"), async (req, res, next) => {
  try {
    const {
      tab = "all",
      page: rawPage = 1,
      limit: rawLimit = 20,
      q = "",
      date_from      = "",
      date_to        = "",
      name_q         = "",
      email_q        = "",
      phone_q        = "",
      provider_q     = "",
      industry_q     = "",
      comments_q     = "",
      staff_id       = "",
      provider_id    = "",
      consultant_id  = "",
      intention_to_work = "",
      referral_date  = "",
      training_date  = "",
      interview_date = "",
      ets_date       = "",
      placement_date = "",
      referral_date_to  = "",
      training_date_to  = "",
      interview_date_to = "",
      ets_date_to       = "",
      placement_date_to = "",
    } = req.query;

    const page   = Math.max(1, Number(rawPage));
    const limit  = Math.min(5000, Math.max(1, Number(rawLimit)));
    const offset = (page - 1) * limit;

    // ── Build dynamic WHERE conditions ───────────────────────
    const params = [];
    let idx = 1;
    const conditions = [];

    // Legacy global search
    if (q) {
      conditions.push(
        `(c.name ILIKE $${idx} OR c.email ILIKE $${idx} OR c.phone ILIKE $${idx} OR pr.name ILIKE $${idx})`
      );
      params.push(`%${q}%`); idx++;
    }

    // Preset date range (All Time / This Week / This Month pills):
    // Filters by placement date on the Placed tab and by referral date on all other tabs.
    let dateFromParam = null;
    let dateToParam = null;
    if (date_from) { dateFromParam = `$${idx++}`; params.push(date_from); }
    if (date_to)   { dateToParam = `$${idx++}`; params.push(date_to); }

    const buildDateCond = (col) => {
      const parts = [];
      if (dateFromParam) parts.push(`${col}::date >= ${dateFromParam}::date`);
      if (dateToParam)   parts.push(`${col}::date <= ${dateToParam}::date`);
      return parts.length > 0 ? parts.join(" AND ") : "1=1";
    };

    const referredDateCond = buildDateCond("c.date_referred");
    const placedDateCond   = buildDateCond("COALESCE(lp.start_date, la.placement_date, lp.created_at::date)");
    const activeDateCond   = tab === "placed" ? placedDateCond : referredDateCond;

    // Text column filters
    if (name_q)     { conditions.push(`c.name ILIKE $${idx++}`);                        params.push(`%${name_q}%`); }
    if (email_q)    { conditions.push(`c.email ILIKE $${idx++}`);                       params.push(`%${email_q}%`); }
    if (phone_q)    { conditions.push(`c.phone ILIKE $${idx++}`);                       params.push(`%${phone_q}%`); }
    if (provider_q) { conditions.push(`pr.name ILIKE $${idx++}`);                      params.push(`%${provider_q}%`); }
    if (industry_q) { conditions.push(`EXISTS (SELECT 1 FROM unnest(c.industry_preference) ind WHERE ind ILIKE $${idx++})`); params.push(`%${industry_q}%`); }
    if (comments_q) { conditions.push(`COALESCE(c.comments, c.notes) ILIKE $${idx++}`); params.push(`%${comments_q}%`); }

    // Internal Staff filter (WorkVision Staff - Row 56: Candidates Managed by staff)
    if (staff_id) {
      if (staff_id === "unassigned") {
        conditions.push(`COALESCE(c.staff_id, c.created_by) IS NULL`);
      } else {
        conditions.push(`COALESCE(c.staff_id, c.created_by) = $${idx++}`);
        params.push(staff_id);
      }
    }

    // Exact Provider filter
    if (provider_id) {
      if (provider_id === "unassigned") {
        conditions.push(`c.provider_id IS NULL`);
      } else {
        conditions.push(`c.provider_id = $${idx++}`);
        params.push(provider_id);
      }
    }

    // Provider Consultant filter
    if (consultant_id) {
      if (consultant_id === "unassigned") {
        conditions.push(`c.consultant_id IS NULL`);
      } else {
        conditions.push(`c.consultant_id = $${idx++}`);
        params.push(consultant_id);
      }
    }

    // Intention to work filter
    if (intention_to_work) {
      conditions.push(`c.intention_to_work = $${idx++}`);
      params.push(intention_to_work);
    }

    // Date column filters: inclusive range. "from" only => on/after, "to" only => on/before,
    // both => between, same value in both => exact day.
    const addDateRange = (col, from, to) => {
      if (from) { conditions.push(`${col}::date >= $${idx++}::date`); params.push(from); }
      if (to)   { conditions.push(`${col}::date <= $${idx++}::date`); params.push(to); }
    };
    addDateRange("c.date_referred",                          referral_date,  referral_date_to);
    addDateRange("c.training_start_date",                    training_date,  training_date_to);
    addDateRange("la.interview_date",                        interview_date, interview_date_to);
    addDateRange("la.ets_date",                              ets_date,       ets_date_to);
    addDateRange("COALESCE(lp.start_date, la.placement_date, lp.created_at::date)", placement_date, placement_date_to);

    const colWhere = conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : "";

    // Shared lateral joins used in both data + total count queries
    const lateralJoins = `
       LEFT JOIN providers pr    ON pr.id = c.provider_id
       LEFT JOIN consultants con ON con.id = c.consultant_id
       LEFT JOIN users u_staff   ON u_staff.id = COALESCE(c.staff_id, c.created_by)
       LEFT JOIN LATERAL (
         SELECT id, job_id, employer_id, start_date, end_date, employment_status, created_at, confirmed_by_employer
         FROM placements
         WHERE candidate_id = c.id
         ORDER BY created_at DESC
         LIMIT 1
       ) lp ON true
       LEFT JOIN LATERAL (
         SELECT file_name AS cv_filename, created_at AS cv_uploaded_at
         FROM candidate_documents
         WHERE candidate_id = c.id
         ORDER BY (document_type = 'cv') DESC, created_at DESC
         LIMIT 1
       ) lcv ON true
       LEFT JOIN employers e ON e.id = lp.employer_id
       LEFT JOIN jobs j ON j.id = lp.job_id
       LEFT JOIN LATERAL (
         SELECT a.id, a.stage, a.interview_date, a.ets_date, a.placement_date,
                j2.title AS app_job_title, e2.name AS app_employer_name
         FROM applications a
         LEFT JOIN jobs j2 ON a.job_id = j2.id
         LEFT JOIN employers e2 ON j2.employer_id = e2.id
         WHERE a.candidate_id = c.id
           AND a.deleted_at IS NULL
         ORDER BY a.updated_at DESC
         LIMIT 1
       ) la ON true`;

    const orderBy = tab === "placed"
      ? "COALESCE(lp.start_date, la.placement_date, lp.created_at::date, c.date_referred, c.created_at::date) DESC"
      : "COALESCE(c.date_referred, c.created_at::date) DESC";

    // ── Main data query ─────────────────────────────────
    const { rows } = await pool.query(
      `SELECT
         c.id, c.name, c.email, c.phone,
         c.sr_no,
         c.is_starred,
         c.updated_at,
         c.city, c.state, c.suburb, c.date_referred,
         c.work_status,
         c.intention_to_work,
         c.provider_id,
         c.consultant_id,
         COALESCE(c.staff_id, c.created_by) AS staff_id,
         u_staff.name    AS staff_name,
         c.car, c.police_check, c.wwc,
         COALESCE(c.comments, c.notes) AS comments,
         c.benchmark_hours,
         c.wage_subsidy,
         c.industry_preference,
         c.training_start_date, c.training_end_date,
         pr.name         AS provider_name,
         pr.contact_name AS provider_contact_name,
         pr.email        AS provider_contact_email,
         con.name        AS consultant_name,
         lp.id           AS placement_id,
         lp.start_date   AS job_start_date,
         lp.end_date     AS placement_end_date,
         lp.employment_status AS placement_status,
         lp.confirmed_by_employer,
         (lcv.cv_filename IS NOT NULL) AS has_cv,
         lcv.cv_filename,
         lcv.cv_uploaded_at,
         COALESCE(e.name, la.app_employer_name) AS employer_name,
         COALESCE(j.title, la.app_job_title) AS job_title,
         la.stage          AS latest_stage,
         la.id             AS latest_application_id,
         la.interview_date AS latest_interview_date,
         la.ets_date       AS latest_ets_date,
         la.placement_date AS latest_placement_date
       FROM candidates c
       ${lateralJoins}
       WHERE ${tabCondition(tab, intention_to_work)} AND ${activeDateCond} ${colWhere}
       ORDER BY ${orderBy}
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );

    // ── Welfare checks for placed candidates ────────────────
    const placementIds = rows.map((r) => r.placement_id).filter(Boolean);
    const wcMap = {};
    if (placementIds.length) {
      const { rows: wcs } = await pool.query(
        `SELECT placement_id, check_type, due_date, completed_at, email_sent_at
         FROM welfare_checks WHERE placement_id = ANY($1)`,
        [placementIds]
      );
      for (const wc of wcs) {
        if (!wcMap[wc.placement_id]) wcMap[wc.placement_id] = [];
        wcMap[wc.placement_id].push(wc);
      }
    }

    const data = rows.map((r) => ({
      ...r,
      welfare_checks: r.placement_id ? (wcMap[r.placement_id] || []) : [],
    }));

    // ── Total count (respects all column filters, for pagination) ─
    const { rows: totalRows } = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM candidates c
       ${lateralJoins}
       WHERE ${tabCondition(tab, intention_to_work)} AND ${activeDateCond} ${colWhere}`,
      params
    );
    const total = totalRows[0].total;

    // ── Tab counts (respect active filters so tab badges match the filtered table) ──
    const { rows: countRows } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE ${tabCondition("all", intention_to_work)} AND ${referredDateCond})::int AS all_count,
         COUNT(*) FILTER (WHERE ${tabCondition("in_progress", intention_to_work)} AND ${referredDateCond})::int AS in_progress_count,
         COUNT(*) FILTER (WHERE ${tabCondition("interview", intention_to_work)} AND ${referredDateCond})::int AS interview_count,
         COUNT(*) FILTER (WHERE ${tabCondition("ets", intention_to_work)} AND ${referredDateCond})::int AS ets_count,
         COUNT(*) FILTER (WHERE ${tabCondition("placed", intention_to_work)} AND ${placedDateCond})::int AS placed_count
       FROM candidates c
       ${lateralJoins}
       WHERE 1=1 ${colWhere}`,
      params
    );

    const tabCounts = {
      all:            countRows[0].all_count,
      in_progress:    countRows[0].in_progress_count,
      interview:      countRows[0].interview_count,
      ets:            countRows[0].ets_count,
      placed:         countRows[0].placed_count,
    };

    res.json({
      success: true,
      data,
      meta: { total, page, limit, tab_counts: tabCounts },
    });
  } catch (err) { next(err); }
});
