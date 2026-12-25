import { Router } from "express";
import { pool } from "../config/db.js";

export const publicJobsRouter = Router();

/**
 * Public Job Board API for www.workvision.com.au
 * PRIVACY GUARANTEE: Never exposes employer_id, employer_name, or any employer contact details.
 */

// GET /api/public/jobs
publicJobsRouter.get("/", async (req, res, next) => {
  try {
    const { page = 1, limit = 50, state, industry, search, work_model, job_type } = req.query;
    const pageNum = Math.max(1, Number(page));
    const limitNum = Math.min(100, Math.max(1, Number(limit)));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [`j.status IN ('published', 'open')`];
    const params = [];

    if (state && state !== "all") {
      const st = String(state).trim().toUpperCase();
      if (st === "VIC") {
        conditions.push(`(j.work_location ILIKE '%VIC%' OR j.work_location ILIKE '%Victoria%' OR l.state = 'VIC' OR l.city ILIKE '%Melbourne%' OR j.work_location ~ '\\m3[0-9]{3}\\M')`);
      } else if (st === "NSW") {
        conditions.push(`(j.work_location ILIKE '%NSW%' OR j.work_location ILIKE '%New South Wales%' OR l.state = 'NSW' OR l.city ILIKE '%Sydney%' OR j.work_location ~ '\\m2[0-9]{3}\\M')`);
      } else {
        params.push(st, `%${st}%`);
        conditions.push(`(UPPER(COALESCE(l.state, '')) = $${params.length - 1} OR j.work_location ILIKE $${params.length})`);
      }
    }

    if (industry) {
      params.push(`%${industry}%`);
      conditions.push(`j.industry ILIKE $${params.length}`);
    }

    if (work_model) {
      params.push(work_model);
      conditions.push(`j.work_model = $${params.length}`);
    }

    if (job_type) {
      params.push(job_type);
      conditions.push(`j.job_type = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(j.title ILIKE $${params.length} OR j.description ILIKE $${params.length} OR j.work_location ILIKE $${params.length} OR j.industry ILIKE $${params.length})`);
    }

    const where = `WHERE ${conditions.join(" AND ")}`;

    const { rows } = await pool.query(
      `SELECT
         j.id,
         j.job_number,
         j.title,
         j.description,
         j.industry,
         j.work_location,
         l.city,
         l.state,
         l.country,
         l.is_remote,
         j.job_type,
         j.vacancy_type,
         j.work_model,
         j.pay_rate,
         j.pay_rate_type,
         j.positions_count,
         j.police_check,
         j.drug_alcohol_test,
         j.wwc,
         j.car_required,
         j.public_transport,
         j.wage_subsidy_required,
         j.created_at
       FROM jobs j
       LEFT JOIN locations l ON j.location_id = l.id
       ${where}
       ORDER BY j.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limitNum, offset]
    );

    const { rows: [{ total }] } = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM jobs j
       LEFT JOIN locations l ON j.location_id = l.id
       ${where}`,
      params
    );

    res.json({
      success: true,
      data: rows,
      meta: { total, page: pageNum, limit: limitNum },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/jobs/:id
publicJobsRouter.get("/:id", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         j.id,
         j.job_number,
         j.title,
         j.description,
         j.industry,
         j.work_location,
         l.city,
         l.state,
         l.country,
         l.is_remote,
         j.job_type,
         j.vacancy_type,
         j.work_model,
         j.pay_rate,
         j.pay_rate_type,
         j.positions_count,
         j.police_check,
         j.drug_alcohol_test,
         j.wwc,
         j.car_required,
         j.public_transport,
         j.wage_subsidy_required,
         j.created_at
       FROM jobs j
       LEFT JOIN locations l ON j.location_id = l.id
       WHERE j.id = $1 AND j.status IN ('published', 'open')`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: "Vacancy not found" });
    }
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    next(err);
  }
});
