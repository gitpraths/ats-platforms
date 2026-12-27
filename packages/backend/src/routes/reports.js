import { Router } from "express";
import { pool } from "../config/db.js";
import { requireAuth, requireRole, requirePermission } from "../middleware/auth.js";

export const reportsRouter = Router();
reportsRouter.use(requireAuth);
reportsRouter.use(requirePermission("reports:view"));

// ── GET /api/reports/providers ───────────────────────────
reportsRouter.get("/providers", async (req, res, next) => {
  try {
    const { from, to, provider_id, page = 1, limit = 50 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    // Optional WHERE clause to filter to one provider
    const providerWhere = provider_id ? `WHERE pr.id = $5` : "";

    // Date filter goes into the JOIN condition so providers with zero candidates
    // are still returned (not excluded by a WHERE on the LEFT-joined table).
    const { rows } = await pool.query(
      `SELECT
         pr.id AS provider_id,
         pr.name AS provider_name,
         COUNT(c.id)::int AS total_candidates,
         COUNT(c.id) FILTER (WHERE c.work_status != 'inactive')::int AS active_candidates,
         COUNT(c.id) FILTER (WHERE c.work_status = 'placed')::int AS placed_candidates,
         COUNT(c.id) FILTER (WHERE c.work_status = 'job_seeking')::int AS job_seeking_candidates,
         COUNT(c.id) FILTER (WHERE c.work_status = 'inactive')::int AS inactive_candidates
       FROM providers pr
       LEFT JOIN candidates c ON c.provider_id = pr.id
         AND ($1::date IS NULL OR c.created_at::date >= $1::date)
         AND ($2::date IS NULL OR c.created_at::date <= $2::date)
       ${providerWhere}
       GROUP BY pr.id, pr.name
       ORDER BY pr.name
       LIMIT $3 OFFSET $4`,
      provider_id
        ? [from || null, to || null, Number(limit), offset, provider_id]
        : [from || null, to || null, Number(limit), offset]
    );

    const data = rows.map((r) => ({
      ...r,
      placement_rate: r.total_candidates > 0
        ? `${Math.round((r.placed_candidates / r.total_candidates) * 100)}%`
        : "0%",
    }));

    res.json({ success: true, data });
  } catch (err) { next(err); }
});

// ── GET /api/reports/placements ──────────────────────────
reportsRouter.get("/placements", async (req, res, next) => {
  try {
    const { from, to, employer_id, provider_id, staff_id, sort = "newest", page = 1, limit = 50 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);
    const orderDir = String(sort).toLowerCase() === "oldest" ? "ASC" : "DESC";

    const conditions = [];
    const params = [];
    let idx = 1;

    // Cast both sides to ::date so a date string like '2026-05-23' matches
    // records created any time on that day, not just before midnight.
    if (from)        { conditions.push(`p.start_date >= $${idx}::date`);   params.push(from);        idx++; }
    if (to)          { conditions.push(`p.start_date <= $${idx}::date`);   params.push(to);          idx++; }
    if (employer_id) { conditions.push(`p.employer_id = $${idx}`);         params.push(employer_id); idx++; }
    if (provider_id) { conditions.push(`c.provider_id = $${idx}`);         params.push(provider_id); idx++; }
    if (staff_id)    { conditions.push(`COALESCE(c.staff_id, c.created_by, p.created_by) = $${idx}`); params.push(staff_id); idx++; }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         p.id AS placement_id,
         c.name AS candidate_name,
         c.sr_no AS candidate_sr_no,
         j.title AS job_title,
         e.name AS employer_name,
         pr.name AS provider_name,
         COALESCE(u_staff.name, '—') AS staff_name,
         COALESCE(c.staff_id, c.created_by, p.created_by) AS staff_id,
         p.start_date,
         p.end_date,
         p.employment_status,
         p.confirmed_by_employer
       FROM placements p
       JOIN candidates c  ON c.id = p.candidate_id
       JOIN jobs j        ON j.id = p.job_id
       LEFT JOIN employers e  ON e.id = p.employer_id
       LEFT JOIN providers pr ON pr.id = c.provider_id
       LEFT JOIN users u_staff ON u_staff.id = COALESCE(c.staff_id, c.created_by, p.created_by)
       ${where}
       ORDER BY p.start_date ${orderDir} NULLS LAST, p.created_at ${orderDir}
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, Number(limit), offset]
    );

    // Attach welfare checks
    const ids = rows.map((r) => r.placement_id);
    let wcMap = {};
    if (ids.length) {
      const { rows: wcs } = await pool.query(
        `SELECT placement_id, check_type, due_date, completed_at
         FROM welfare_checks WHERE placement_id = ANY($1)`,
        [ids]
      );
      for (const wc of wcs) {
        if (!wcMap[wc.placement_id]) wcMap[wc.placement_id] = {};
        const dueIso = wc.due_date instanceof Date
          ? wc.due_date.toISOString().slice(0, 10)
          : String(wc.due_date || "").slice(0, 10);
        wcMap[wc.placement_id][wc.check_type] = {
          due_date: dueIso,
          completed: !!wc.completed_at,
        };
      }
    }

    const data = rows.map((r) => ({
      ...r,
      welfare_checks: wcMap[r.placement_id] || {},
    }));

    res.json({ success: true, data });
  } catch (err) { next(err); }
});

// ── GET /api/reports/staff ───────────────────────────────
reportsRouter.get("/staff", async (req, res, next) => {
  try {
    const { from, to, employer_id, page = 1, limit = 50 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    // Optional employer filter added to the JOIN so staff with no jobs still appear
    const employerCondition = employer_id ? `AND j.employer_id = $5` : "";

    // Date filter on jobs goes into the JOIN condition so staff members with
    // no jobs in the period still appear (not dropped by a WHERE on LEFT-joined jobs).
    const { rows } = await pool.query(
      `SELECT
         u.id AS user_id,
         u.name AS user_name,
         u.role,
         COUNT(DISTINCT jr.job_id)::int AS jobs_assigned,
         COUNT(DISTINCT jr.job_id) FILTER (WHERE j.status = 'open')::int AS active_jobs,
         COUNT(DISTINCT a.id)::int AS total_applications,
         COUNT(DISTINCT c_managed.id)::int AS candidates_managed,
         COUNT(DISTINCT p.id)::int AS total_placements
       FROM users u
       LEFT JOIN job_recruiter jr ON jr.user_id = u.id
       LEFT JOIN jobs j           ON j.id = jr.job_id
         AND ($1::date IS NULL OR j.created_at::date >= $1::date)
         AND ($2::date IS NULL OR j.created_at::date <= $2::date)
         ${employerCondition}
       LEFT JOIN applications a   ON a.job_id = j.id
       LEFT JOIN candidates c_managed ON COALESCE(c_managed.staff_id, c_managed.created_by) = u.id
       LEFT JOIN (
         SELECT p_sub.id, p_sub.job_id, COALESCE(c_sub.staff_id, c_sub.created_by, p_sub.created_by) AS staff_id
         FROM placements p_sub
         JOIN candidates c_sub ON c_sub.id = p_sub.candidate_id
         WHERE ($1::date IS NULL OR p_sub.start_date >= $1::date)
           AND ($2::date IS NULL OR p_sub.start_date <= $2::date)
       ) p ON (p.job_id = j.id OR p.staff_id = u.id)
       WHERE u.is_active = true
       GROUP BY u.id, u.name, u.role
       ORDER BY u.name
       LIMIT $3 OFFSET $4`,
      employer_id
        ? [from || null, to || null, Number(limit), offset, employer_id]
        : [from || null, to || null, Number(limit), offset]
    );

    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── GET /api/reports/vacancies ───────────────────────────
reportsRouter.get("/vacancies", async (req, res, next) => {
  try {
    const { from, to, status, employer_id, page = 1, limit = 200 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    const conditions = [];
    const params = [];
    let idx = 1;

    if (from)        { conditions.push(`j.created_at::date >= $${idx}::date`); params.push(from);        idx++; }
    if (to)          { conditions.push(`j.created_at::date <= $${idx}::date`); params.push(to);          idx++; }
    if (status)      { conditions.push(`j.status = $${idx}`);                  params.push(status);      idx++; }
    if (employer_id) { conditions.push(`j.employer_id = $${idx}`);             params.push(employer_id); idx++; }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         j.id,
         j.title,
         j.status,
         j.vacancy_type,
         j.positions_count,
         j.pay_rate,
         j.pay_rate_type,
         j.work_location,
         l.city,
         l.state,
         j.created_at,
         e.name AS employer_name,
         u_src.name AS sourced_by_name,
         j.sourced_by_type,
         j.sourced_by_custom_name,
         COUNT(DISTINCT a.id)::int AS application_count
       FROM jobs j
       LEFT JOIN employers  e ON e.id = j.employer_id
       LEFT JOIN locations  l ON l.id = j.location_id
       LEFT JOIN users  u_src ON u_src.id = j.sourced_by_user_id
       LEFT JOIN applications a ON a.job_id = j.id
       ${where}
       GROUP BY j.id, e.name, l.city, l.state, u_src.name
       ORDER BY j.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, Number(limit), offset]
    );

    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});
