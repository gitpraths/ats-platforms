import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import bcrypt from "bcrypt";
import { pool } from "./db.js";
import logger from "./logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function initDatabase() {
  try {
    // 1. Check if tables are already created
    const { rows: tableCheck } = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_name = 'users';
    `);

    if (tableCheck.length === 0) {
      logger.info("[DB Init] Users table not found. Initializing database schema...");
      const schemaPath = path.join(__dirname, "schema.sql");
      if (fs.existsSync(schemaPath)) {
        const sql = fs.readFileSync(schemaPath, "utf8");
        await pool.query(sql);
        logger.info("[DB Init] All database tables created successfully.");
      }
    } else {
      logger.info("[DB Init] Core database tables exist.");
    }

    // 2. Ensure initial admin user exists with password123
    const passwordHash = await bcrypt.hash("password123", 10);
    await pool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = true;`,
      ["WorkVision Admin", "admin@workvision.com.au", passwordHash, "admin"]
    );
    logger.info("[DB Init] Admin user active: admin@workvision.com.au / password123");

    // 3. Ensure master lookups exist
    await pool.query(`
      INSERT INTO master_industries (name, sort_order) VALUES
        ('Cleaning', 1), ('Warehouse', 2), ('Security', 3), ('Admin', 4),
        ('Call Centre', 5), ('Retail', 6), ('Hospitality', 7), ('Construction', 8),
        ('Logistics', 9), ('Manufacturing', 10), ('Healthcare', 11), ('IT', 12)
      ON CONFLICT (name) DO NOTHING;

      INSERT INTO master_work_types (name, sort_order) VALUES
        ('Full-time', 1), ('Part-time', 2), ('Casual', 3), ('Contract', 4), ('Temporary', 5)
      ON CONFLICT (name) DO NOTHING;

      INSERT INTO master_work_status (name, sort_order) VALUES
        ('Job Seeking', 1), ('Employed', 2), ('Placed', 3), ('Inactive', 4)
      ON CONFLICT (name) DO NOTHING;
    `).catch(() => {});

    // 4. Ensure jobs.pay_rate supports alphanumeric text (Award Wage, salary ranges)
    await pool.query(`
      ALTER TABLE jobs ALTER COLUMN pay_rate TYPE TEXT USING pay_rate::TEXT;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on pay_rate column alteration: " + err.message);
    });

    // 5. Ensure users.permissions column exists for granular permissions
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '[]'::jsonb;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on users.permissions column addition: " + err.message);
    });

    // 5b. Ensure users_role_check allows super_admin, hr, marketing (plus all legacy roles)
    await pool.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
        role IN (
          'super_admin', 'admin', 'staff', 'hr', 'marketing',
          'recruiter_admin', 'recruiter', 'hiring_manager', 'provider', 'training_admin'
        )
      );
    `).catch((err) => {
      logger.warn("[DB Init] Notice on users_role_check update: " + err.message);
    });

    // 6. Ensure Super Admins (kavil, dhaval, admin@workvision.com.au) exist and are protected
    const { SUPER_ADMIN_EMAILS, ROLE_DEFAULTS } = await import("./permissions.js");
    await pool.query(
      `UPDATE users
       SET role = 'super_admin', permissions = $1
       WHERE LOWER(TRIM(email)) = ANY($2::text[])`,
      [JSON.stringify(ROLE_DEFAULTS.super_admin), SUPER_ADMIN_EMAILS.map((e) => e.toLowerCase())]
    ).catch((err) => {
      logger.warn("[DB Init] Notice on Super Admin promotion: " + err.message);
    });

    // 7. Backfill users with empty permissions with their role defaults
    for (const [role, perms] of Object.entries(ROLE_DEFAULTS)) {
      await pool.query(
        `UPDATE users
         SET permissions = $1
         WHERE role = $2 AND (permissions IS NULL OR permissions = '[]'::jsonb)`,
        [JSON.stringify(perms), role]
      ).catch(() => {});
    }

    // 8. Clean up contradictory placement records (active placements cannot have an end_date, and end_date cannot be earlier than start_date)
    await pool.query(`
      UPDATE placements
      SET end_date = NULL
      WHERE (employment_status = 'active' OR employment_status IS NULL)
        AND end_date IS NOT NULL;

      UPDATE placements
      SET end_date = NULL
      WHERE end_date IS NOT NULL AND start_date IS NOT NULL AND end_date < start_date;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on placement cleanup: " + err.message);
    });

    // 9. Ensure applications.deleted_by exists to log which staff removed an application/placement
    await pool.query(`
      ALTER TABLE applications ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id);
    `).catch((err) => {
      logger.warn("[DB Init] Notice on applications.deleted_by column addition: " + err.message);
    });

    // 10. Replace full UNIQUE(job_id, candidate_id) with partial unique index so soft-deleted
    //     applications do not block re-referring a candidate to the same vacancy
    await pool.query(`
      ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_job_id_candidate_id_key;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_active_job_candidate
        ON applications (job_id, candidate_id)
        WHERE deleted_at IS NULL;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on applications partial unique index: " + err.message);
    });

    // 11. Additive columns for Day 1–3 features (star candidates, staff email signature)
    await pool.query(`
      ALTER TABLE candidates ADD COLUMN IF NOT EXISTS is_starred BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_signature TEXT;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on additive columns (is_starred / email_signature): " + err.message);
    });

    // 12. Create in-app staff notifications table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        actor_user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
        type              TEXT NOT NULL,
        title             TEXT NOT NULL,
        message           TEXT,
        link              TEXT,
        is_read           BOOLEAN NOT NULL DEFAULT false,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_recipient
        ON notifications (recipient_user_id, is_read, created_at DESC);
    `).catch((err) => {
      logger.warn("[DB Init] Notice on notifications table creation: " + err.message);
    });

    // 13. Backfill sequential integer job_number for any jobs missing one
    await pool.query(`
      WITH max_num AS (
        SELECT COALESCE(MAX(job_number), 0) AS m FROM jobs
      ),
      missing AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS rn
        FROM jobs
        WHERE job_number IS NULL
      )
      UPDATE jobs j
      SET job_number = (max_num.m + missing.rn)
      FROM missing, max_num
      WHERE j.id = missing.id;
    `).catch((err) => {
      logger.warn("[DB Init] Notice on jobs.job_number backfill: " + err.message);
    });

    // 14. Backfill missing 5 welfare_checks rows for all existing placements with 0 rows
    //     and sync uncompleted welfare check dates that drifted from placements.start_date
    await pool.query(`
      INSERT INTO welfare_checks (placement_id, check_type, due_date)
      SELECT p.id, v.check_type,
        CASE v.check_type
          WHEN 'day_1'   THEN (p.start_date + INTERVAL '1 day')::date
          WHEN 'week_1'  THEN (p.start_date + INTERVAL '7 days')::date
          WHEN 'month_1' THEN (p.start_date + INTERVAL '1 month')::date
          WHEN 'month_3' THEN (p.start_date + INTERVAL '3 months')::date
          WHEN 'month_6' THEN (p.start_date + INTERVAL '6 months')::date
        END AS due_date
      FROM placements p
      CROSS JOIN (VALUES ('day_1'), ('week_1'), ('month_1'), ('month_3'), ('month_6')) AS v(check_type)
      WHERE p.start_date IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM welfare_checks wc
          WHERE wc.placement_id = p.id AND wc.check_type = v.check_type
        );

      UPDATE welfare_checks wc
      SET due_date = CASE wc.check_type
        WHEN 'day_1'   THEN (p.start_date + INTERVAL '1 day')::date
        WHEN 'week_1'  THEN (p.start_date + INTERVAL '7 days')::date
        WHEN 'month_1' THEN (p.start_date + INTERVAL '1 month')::date
        WHEN 'month_3' THEN (p.start_date + INTERVAL '3 months')::date
        WHEN 'month_6' THEN (p.start_date + INTERVAL '6 months')::date
      END
      FROM placements p
      WHERE wc.placement_id = p.id
        AND wc.completed_at IS NULL
        AND p.start_date IS NOT NULL
        AND wc.due_date IS DISTINCT FROM (
          CASE wc.check_type
            WHEN 'day_1'   THEN (p.start_date + INTERVAL '1 day')::date
            WHEN 'week_1'  THEN (p.start_date + INTERVAL '7 days')::date
            WHEN 'month_1' THEN (p.start_date + INTERVAL '1 month')::date
            WHEN 'month_3' THEN (p.start_date + INTERVAL '3 months')::date
            WHEN 'month_6' THEN (p.start_date + INTERVAL '6 months')::date
          END
        );
    `).catch((err) => {
      logger.warn("[DB Init] Notice on welfare_checks backfill: " + err.message);
    });

  } catch (err) {
    logger.error("[DB Init] Error during database initialization: " + err.message);
  }
}
