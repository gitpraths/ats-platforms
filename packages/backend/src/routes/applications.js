import { Router } from "express";
import { pool } from "../config/db.js";
import { requireAuth, requireAnyPermission } from "../middleware/auth.js";
import { ensureWelfareChecksForPlacement } from "../services/welfareChecks.js";
import { createNotification } from "../services/notifications.js";

export const applicationsRouter = Router();
applicationsRouter.use(requireAuth);

const VALID_STAGES = ["applied", "screening", "interview", "ets", "hired", "rejected"];

function toDateOnly(val) {
  if (!val) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    if (/^\d{2}\/\d{2}\/\d{4}/.test(trimmed)) {
      const parts = trimmed.split("/");
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
  }
  const d = typeof val === "string" ? new Date(val) : val;
  if (isNaN(d.getTime())) return null;
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatAU(isoStr) {
  if (!isoStr) return "";
  const parts = isoStr.split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return isoStr;
}

// ── GET /api/applications ────────────────────────────────────────────────────
// Supports filters: job_id, candidate (name search), job_title (title search)
applicationsRouter.get(
  "/",
  requireAnyPermission("candidates:view", "jobs:view", "important_updates:view"),
  async (req, res, next) => {
    try {
      const { candidate, job_title, job_id, candidate_id } = req.query;
      const params = [];
      const conditions = ["a.deleted_at IS NULL"];

      if (job_id)       { params.push(job_id);              conditions.push(`a.job_id = $${params.length}`); }
      if (candidate_id) { params.push(candidate_id);         conditions.push(`a.candidate_id = $${params.length}`); }
      if (candidate)    { params.push(`%${candidate}%`);    conditions.push(`c.name ILIKE $${params.length}`); }
      if (job_title)    { params.push(`%${job_title}%`);    conditions.push(`j.title ILIKE $${params.length}`); }

    const { rows } = await pool.query(
      `SELECT
         a.id, a.candidate_id, a.job_id, a.stage, a.source, a.score, a.notes,
         a.applied_at, a.updated_at, a.interview_date, a.ets_date, a.placement_date,
         j.title        AS job_title,
         j.job_number   AS job_number,
         j.status       AS job_status,
         c.name         AS candidate_name,
         c.sr_no        AS candidate_sr_no,
         c.email        AS candidate_email,
         c.phone        AS candidate_phone,
         c.city         AS candidate_city,
         c.state        AS candidate_state,
         d.name         AS department_name,
         e.name         AS employer_name,
         l.city, l.state, l.country, l.is_remote
       FROM applications a
       JOIN jobs       j ON a.job_id       = j.id
       JOIN candidates c ON a.candidate_id = c.id
       LEFT JOIN employers e ON j.employer_id = e.id
       LEFT JOIN departments d ON j.department_id = d.id
       LEFT JOIN locations   l ON j.location_id   = l.id
       ${conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""}
       ORDER BY a.applied_at DESC`,
      params
    );

    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── POST /api/applications ───────────────────────────────────────────────────
applicationsRouter.post(
  "/",
  requireAnyPermission("candidates:create", "candidates:edit", "jobs:create", "jobs:edit"),
  async (req, res, next) => {
  try {
    const { job_id, candidate_id, source, stage, interview_date, ets_date, placement_date, applied_at } = req.body;
    if (!job_id || !candidate_id)
      return res.status(400).json({ success: false, error: "job_id and candidate_id are required" });

    if (placement_date) {
      const pDate = toDateOnly(placement_date);
      const aDate = toDateOnly(applied_at);
      if (pDate && aDate && pDate < aDate) {
        return res.status(400).json({
          success: false,
          error: `Placement start date (${formatAU(pDate)}) cannot be earlier than application date (${formatAU(aDate)})`,
        });
      }
    }

    // Build dynamic insert to handle optional dates
    const cols = ["job_id", "candidate_id", "source", "score", "stage"];
    const vals = [job_id, candidate_id, source || "manual", 0, stage || "applied"];
    
    if (interview_date) { cols.push("interview_date"); vals.push(interview_date); }
    if (ets_date)       { cols.push("ets_date");       vals.push(ets_date); }
    if (placement_date) { cols.push("placement_date"); vals.push(placement_date); }
    if (applied_at)     { cols.push("applied_at");     vals.push(applied_at); }

    const placeholders = vals.map((_, i) => `$${i + 1}`).join(", ");
    
    const { rows } = await pool.query(
      `INSERT INTO applications (${cols.join(", ")})
       VALUES (${placeholders}) RETURNING *`,
      vals
    );

    // If created directly with placement_date, auto-create placement + 5 welfare_checks
    if (placement_date && rows[0]) {
      const appData = rows[0];
      const { rows: jb } = await pool.query(`SELECT employer_id FROM jobs WHERE id = $1`, [appData.job_id]);
      const employerId = jb[0]?.employer_id || null;
      const { rows: newPlc } = await pool.query(
        `INSERT INTO placements (application_id, candidate_id, job_id, employer_id, start_date, employment_status, created_by)
         VALUES ($1, $2, $3, $4, $5, 'active', $6) RETURNING id`,
        [appData.id, appData.candidate_id, appData.job_id, employerId, placement_date, req.user?.id || null]
      );
      if (newPlc[0]?.id) {
        await ensureWelfareChecksForPlacement(pool, newPlc[0].id, placement_date);
      }
      await pool.query(
        `UPDATE candidates SET work_status = 'placed', updated_at = NOW(), updated_by = $2 WHERE id = $1`,
        [appData.candidate_id, req.user?.id || null]
      );
    }

    // Notify candidate's assigned staff when candidate is added to a vacancy by another staff member
    if (rows[0]) {
      Promise.all([
        pool.query("SELECT name, COALESCE(staff_id, created_by) AS owner_id FROM candidates WHERE id = $1", [rows[0].candidate_id]),
        pool.query("SELECT title FROM jobs WHERE id = $1", [rows[0].job_id]),
      ])
        .then(([cRes, jRes]) => {
          const c = cRes.rows[0];
          const j = jRes.rows[0];
          if (c?.owner_id && c.owner_id !== req.user?.id) {
            createNotification({
              recipientUserId: c.owner_id,
              actorUserId: req.user?.id || null,
              type: "application_added",
              title: `${c.name} added to vacancy`,
              message: `${req.user?.name || "A team member"} added ${c.name} to "${j?.title || "a vacancy"}".`,
              link: `/candidates/${rows[0].candidate_id}`,
            });
          }
        })
        .catch(() => {});
    }

    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ success: false, error: "Candidate already applied to this job" });
    }
    next(err);
  }
});

// ── PATCH /api/applications/:id ──────────────────────────────────────────────
applicationsRouter.patch(
  "/:id",
  requireAnyPermission("candidates:edit", "jobs:edit", "important_updates:view"),
  async (req, res, next) => {
    try {
      const { stage, score, notes, interview_date, ets_date, placement_date, applied_at } = req.body;

      const { rows: appRows } = await pool.query(
        `SELECT a.*, j.created_by FROM applications a JOIN jobs j ON a.job_id = j.id WHERE a.id = $1`,
        [req.params.id]
      );
      if (!appRows[0]) return res.status(404).json({ success: false, error: "Application not found" });

    if (stage && !VALID_STAGES.includes(stage))
      return res.status(400).json({ success: false, error: `stage must be one of: ${VALID_STAGES.join(", ")}` });

    if (placement_date) {
      const pDate = toDateOnly(placement_date);
      const refAppDate = applied_at || appRows[0].applied_at;
      const aDate = toDateOnly(refAppDate);
      if (pDate && aDate && pDate < aDate) {
        return res.status(400).json({
          success: false,
          error: `Placement start date (${formatAU(pDate)}) cannot be earlier than application date (${formatAU(aDate)})`,
        });
      }
    }

    let targetStage = stage !== undefined ? stage : appRows[0].stage;
    
    // If dates are provided, auto-compute targetStage (unless explicitly rejected)
    if (interview_date !== undefined || ets_date !== undefined || placement_date !== undefined) {
      const finalPlacement = placement_date !== undefined ? placement_date : appRows[0].placement_date;
      const finalEts       = ets_date !== undefined ? ets_date : appRows[0].ets_date;
      const finalInterview = interview_date !== undefined ? interview_date : appRows[0].interview_date;

      let computedStage = "applied";
      if (finalPlacement) computedStage = "hired";
      else if (finalEts) computedStage = "ets";
      else if (finalInterview) computedStage = "interview";

      if (computedStage === "applied" && appRows[0].stage === "screening") {
        computedStage = "screening";
      }

      if (appRows[0].stage !== "rejected") {
        targetStage = computedStage;
      }
    }

    const updates = [];
    const params  = [];
    
    // We only update stage if it changed from the DB, or if explicitly requested
    if (targetStage !== appRows[0].stage || stage !== undefined) {
      params.push(targetStage);
      updates.push(`stage = $${params.length}`);
    }

    if (score !== undefined)          { params.push(score);                  updates.push(`score          = $${params.length}`); }
    if (notes !== undefined)          { params.push(notes);                  updates.push(`notes          = $${params.length}`); }
    if (applied_at !== undefined)     { params.push(applied_at);             updates.push(`applied_at     = $${params.length}`); }
    if (interview_date !== undefined) { params.push(interview_date || null); updates.push(`interview_date = $${params.length}`); }
    if (ets_date !== undefined)       { params.push(ets_date || null);       updates.push(`ets_date       = $${params.length}`); }
    if (placement_date !== undefined) { params.push(placement_date || null); updates.push(`placement_date = $${params.length}`); }

    if (updates.length === 0)
      return res.status(400).json({ success: false, error: "No updatable fields provided" });

    // ── Date chronology validation ───────────────────────────────────────────
    const effectiveAppliedAt = applied_at !== undefined ? applied_at : appRows[0].applied_at;
    const effectivePlacementDate = placement_date !== undefined ? placement_date : appRows[0].placement_date;

    if (effectivePlacementDate && effectiveAppliedAt) {
      const plcIso = toDateOnly(effectivePlacementDate);
      const appIso = toDateOnly(effectiveAppliedAt);
      if (plcIso && appIso && plcIso < appIso) {
        return res.status(400).json({
          success: false,
          error: `Placement date (${formatAU(plcIso)}) cannot be earlier than application date (${formatAU(appIso)})`,
        });
      }
    }

    // If applied_at is being updated, verify it does not conflict with existing placements table record
    if (applied_at !== undefined && applied_at) {
      const { rows: linkedPlacements } = await pool.query(
        `SELECT start_date FROM placements WHERE application_id = $1`,
        [req.params.id]
      );
      const appIso = toDateOnly(applied_at);
      for (const lp of linkedPlacements) {
        const plcIso = toDateOnly(lp.start_date);
        if (plcIso && appIso && plcIso < appIso) {
          return res.status(400).json({
            success: false,
            error: `Application date (${formatAU(appIso)}) cannot be after placement start date (${formatAU(plcIso)})`,
          });
        }
      }
    }

    // ── 1-active-placement-at-a-time validation ────────────────────────────────
    if (placement_date) {
      const { rows: activePlacements } = await pool.query(
        `SELECT p.id FROM placements p
         WHERE p.candidate_id = $1 AND p.application_id != $2
           AND (p.employment_status IS NULL OR p.employment_status = 'active')
           AND p.end_date IS NULL`,
        [appRows[0].candidate_id, req.params.id]
      );
      if (activePlacements.length > 0)
        return res.status(400).json({
          success: false,
          error: "This candidate already has an active placement. Please terminate or end their current placement before adding a new one."
        });
    }

    params.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE applications SET ${updates.join(", ")}, updated_at = NOW() WHERE id = $${params.length} RETURNING *`,
      params
    );

    // If placement_date was updated and is not null, ensure a placement record exists in placements table
    if (placement_date) {
      const appData = rows[0];
      const { rows: plc } = await pool.query(
        `SELECT id, employment_status, end_date FROM placements WHERE application_id = $1`,
        [appData.id]
      );
      if (plc.length === 0) {
        const { rows: jb } = await pool.query(`SELECT employer_id FROM jobs WHERE id = $1`, [appData.job_id]);
        const employerId = jb[0]?.employer_id || null;
        const { rows: insertedPlc } = await pool.query(
          `INSERT INTO placements (application_id, candidate_id, job_id, employer_id, start_date, employment_status, created_by)
           VALUES ($1, $2, $3, $4, $5, 'active', $6) RETURNING id`,
          [appData.id, appData.candidate_id, appData.job_id, employerId, placement_date, req.user?.id || null]
        );
        if (insertedPlc[0]?.id) {
          await ensureWelfareChecksForPlacement(pool, insertedPlc[0].id, placement_date);
        }
        await pool.query(
          `UPDATE candidates SET work_status = 'placed', updated_at = NOW(), updated_by = $2 WHERE id = $1`,
          [appData.candidate_id, req.user?.id || null]
        );
      } else {
        await pool.query(
          `UPDATE placements SET start_date = $1, updated_at = NOW() WHERE id = $2`,
          [placement_date, plc[0].id]
        );
        await ensureWelfareChecksForPlacement(pool, plc[0].id, placement_date);
        const isActive = !plc[0].end_date && (!plc[0].employment_status || plc[0].employment_status === "active");
        if (isActive) {
          await pool.query(
            `UPDATE candidates SET work_status = 'placed', updated_at = NOW(), updated_by = $2 WHERE id = $1`,
            [appData.candidate_id, req.user?.id || null]
          );
        }
      }
    } else if (placement_date === null) {
      // Explicit removal of placement_date: remove linked placement and recalculate candidate work_status
      const appData = rows[0];
      const { rows: removedPlc } = await pool.query(
        `DELETE FROM placements WHERE application_id = $1 RETURNING id, start_date, employer_id`,
        [appData.id]
      );
      if (removedPlc.length > 0) {
        const { rows: activeOther } = await pool.query(
          `SELECT 1 FROM placements
           WHERE candidate_id = $1
             AND end_date IS NULL
             AND COALESCE(employment_status, 'active') = 'active'
           LIMIT 1`,
          [appData.candidate_id]
        );
        if (activeOther.length === 0) {
          await pool.query(
            `UPDATE candidates
             SET work_status = 'job_seeking', updated_at = NOW(), updated_by = $2
             WHERE id = $1 AND work_status != 'inactive'`,
            [appData.candidate_id, req.user?.id || null]
          );
        }
        await pool.query(
          `INSERT INTO activity_log (entity_type, entity_id, action, performed_by, metadata)
           VALUES ('placement', $1, 'removed', $2, $3)`,
          [
            removedPlc[0].id,
            req.user?.id || null,
            JSON.stringify({
              candidate_id: appData.candidate_id,
              application_id: appData.id,
              reason: "placement_date_cleared",
            }),
          ]
        ).catch(() => {});
      }
    }

    res.json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

// ── DELETE /api/applications/:id ─────────────────────────────────────────────
applicationsRouter.delete(
  "/:id",
  requireAnyPermission("candidates:edit", "candidates:delete", "jobs:delete", "placements:create"),
  async (req, res, next) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const { rows } = await client.query(
        `UPDATE applications
         SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id, candidate_id, job_id, stage`,
        [req.params.id, req.user?.id || null]
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Application not found" });
      }

      const app = rows[0];

      // Delete any placement linked to this application (welfare_checks cascade via FK)
      const { rows: removedPlacements } = await client.query(
        `DELETE FROM placements WHERE application_id = $1 RETURNING id, start_date, employer_id`,
        [app.id]
      );

      // Recalculate candidate work_status if a placement was removed
      if (removedPlacements.length > 0) {
        const { rows: activeOther } = await client.query(
          `SELECT 1 FROM placements
           WHERE candidate_id = $1
             AND end_date IS NULL
             AND COALESCE(employment_status, 'active') = 'active'
           LIMIT 1`,
          [app.candidate_id]
        );
        if (activeOther.length === 0) {
          await client.query(
            `UPDATE candidates
             SET work_status = 'job_seeking', updated_at = NOW(), updated_by = $2
             WHERE id = $1 AND work_status != 'inactive'`,
            [app.candidate_id, req.user?.id || null]
          );
        }
      }

      // Log who removed the application / placement
      await client.query(
        `INSERT INTO activity_log (entity_type, entity_id, action, performed_by, metadata)
         VALUES ('application', $1, 'removed', $2, $3)`,
        [
          app.id,
          req.user?.id || null,
          JSON.stringify({
            candidate_id: app.candidate_id,
            job_id: app.job_id,
            previous_stage: app.stage,
            placement_removed: removedPlacements.length > 0,
            removed_placement_ids: removedPlacements.map((p) => p.id),
          }),
        ]
      );

      await client.query("COMMIT");
      res.json({
        success: true,
        data: {
          id: app.id,
          status: "DELETED",
          placement_removed: removedPlacements.length > 0,
        },
      });
    } catch (err) {
      await client.query("ROLLBACK");
      next(err);
    } finally {
      client.release();
    }
  }
);
