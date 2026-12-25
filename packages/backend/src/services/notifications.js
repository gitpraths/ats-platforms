import { pool } from "../config/db.js";
import logger from "../config/logger.js";

/**
 * Creates a single in-app notification for a staff recipient.
 * Skips silently if recipient === actor (no self-spam). Never throws.
 */
export async function createNotification({
  recipientUserId,
  actorUserId = null,
  type = "activity",
  title,
  message = null,
  link = null,
}) {
  try {
    if (!recipientUserId) return null;
    if (actorUserId && recipientUserId === actorUserId) return null;

    const { rows } = await pool.query(
      `INSERT INTO notifications (recipient_user_id, actor_user_id, type, title, message, link)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [recipientUserId, actorUserId || null, type, title, message, link]
    );
    return rows[0];
  } catch (err) {
    logger.warn(`[Notifications] Failed to create notification: ${err.message}`);
    return null;
  }
}

/**
 * Broadcasts an in-app notification to all active internal staff (excludes actor and provider users).
 */
export async function notifyAllStaff({
  actorUserId = null,
  type = "vacancy_created",
  title,
  message = null,
  link = null,
}) {
  try {
    const { rows: staff } = await pool.query(
      `SELECT id FROM users WHERE role != 'provider' AND ($1::uuid IS NULL OR id != $1)`,
      [actorUserId || null]
    );
    if (!staff.length) return;
    await Promise.all(
      staff.map((u) =>
        pool.query(
          `INSERT INTO notifications (recipient_user_id, actor_user_id, type, title, message, link)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [u.id, actorUserId || null, type, title, message, link]
        ).catch(() => {})
      )
    );
  } catch (err) {
    logger.warn(`[Notifications] Failed to notify staff: ${err.message}`);
  }
}
