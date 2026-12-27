import { Router } from "express";
import { pool } from "../config/db.js";

export const publicJobsRouter = Router();

/**
 * Public Job Board API for www.workvision.com.au
 * PRIVACY GUARANTEE: Never exposes employer_id, employer_name, or any employer contact details.
 */

function toSlug(jobNumber, title, id) {
  const base = String(title || "vacancy")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  if (jobNumber != null) return `${jobNumber}-${base || "vacancy"}`;
  return id;
}

function serializePublicJob(row) {
  return {
    id: row.id,
    slug: toSlug(row.job_number, row.title, row.id),
    job_number: row.job_number,
    title: row.title,
    description: row.description ?? null,
    industry: row.industry ?? null,
    job_type: row.vacancy_type || row.job_type || null,
    vacancy_type: row.vacancy_type ?? null,
    work_model: row.work_model ?? null,
    city: row.city || row.work_location || null,
    state: row.state ?? null,
    country: row.country || "Australia",
    work_location: row.work_location ?? null,
    is_remote: Boolean(row.is_remote),
    pay_rate: row.pay_rate ?? null,
    pay_rate_type: row.pay_rate_type ?? null,
    positions_count: row.positions_count ?? 1,
    police_check: row.police_check ?? null,
    drug_alcohol_test: row.drug_alcohol_test ?? null,
    wwc: row.wwc ?? null,
    car_required: row.car_required ?? null,
    public_transport: row.public_transport ?? null,
    wage_subsidy_required: row.wage_subsidy_required ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
  };
}

const PUBLIC_SELECT = `
  SELECT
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
    j.created_at,
    j.updated_at
  FROM jobs j
  LEFT JOIN locations l ON j.location_id = l.id
`;

// GET /api/public/jobs
publicJobsRouter.get("/", async (req, res, next) => {
  try {
    const { page = 1, limit = 50, state, industry, search, q, work_model, job_type } = req.query;
    const pageNum = Math.max(1, Number(page));
    const limitNum = Math.min(100, Math.max(1, Number(limit)));
    const offset = (pageNum - 1) * limitNum;
    const searchTerm = (search || q || "").toString().trim();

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

    if (searchTerm) {
      params.push(`%${searchTerm}%`);
      conditions.push(`(j.title ILIKE $${params.length} OR j.description ILIKE $${params.length} OR j.work_location ILIKE $${params.length} OR j.industry ILIKE $${params.length})`);
    }

    const where = `WHERE ${conditions.join(" AND ")}`;

    const { rows } = await pool.query(
      `${PUBLIC_SELECT}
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

    const items = rows.map(serializePublicJob);

    res.json({
      success: true,
      data: {
        items,
        page: pageNum,
        limit: limitNum,
        total,
      },
      meta: { total, page: pageNum, limit: limitNum },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/jobs/:idOrSlug
publicJobsRouter.get("/:idOrSlug", async (req, res, next) => {
  try {
    const raw = String(req.params.idOrSlug || "").trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
    const numMatch = /^(\d+)(?:-|$)/.exec(raw);

    let rows = [];
    if (isUuid) {
      ({ rows } = await pool.query(
        `${PUBLIC_SELECT} WHERE j.id = $1 AND j.status IN ('published', 'open') LIMIT 1`,
        [raw]
      ));
    } else if (numMatch) {
      ({ rows } = await pool.query(
        `${PUBLIC_SELECT} WHERE j.job_number = $1 AND j.status IN ('published', 'open') LIMIT 1`,
        [Number(numMatch[1])]
      ));
    }

    if (!rows[0]) {
      return res.status(404).json({ success: false, error: "Vacancy not found" });
    }
    res.json({ success: true, data: serializePublicJob(rows[0]) });
  } catch (err) {
    next(err);
  }
});
