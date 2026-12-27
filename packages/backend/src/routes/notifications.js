import { Router } from "express";
import { pool } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

// GET /api/notifications — latest 30 notifications for current user + unread count
notificationsRouter.get("/", async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
    const [{ rows }, { rows: [cnt] }] = await Promise.all([
      pool.query(
        `SELECT n.id, n.type, n.title, n.message, n.link, n.is_read, n.created_at,
                u.name AS actor_name
         FROM notifications n
         LEFT JOIN users u ON u.id = n.actor_user_id
         WHERE n.recipient_user_id = $1
         ORDER BY n.created_at DESC
         LIMIT $2`,
        [req.user.id, limit]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS unread_count
         FROM notifications
         WHERE recipient_user_id = $1 AND is_read = FALSE`,
        [req.user.id]
      ),
    ]);

    res.json({
      success: true,
      data: rows,
      meta: { unread_count: cnt?.unread_count ?? 0 },
    });
  } catch (err) { next(err); }
});

// PATCH /api/notifications/read-all — mark all unread notifications as read
notificationsRouter.patch("/read-all", async (req, res, next) => {
  try {
    await pool.query(
      `UPDATE notifications SET is_read = TRUE WHERE recipient_user_id = $1 AND is_read = FALSE`,
      [req.user.id]
    );
    res.json({ success: true });
  } catch (err) { next(err); }
});

// PATCH /api/notifications/:id/read — mark single notification read
notificationsRouter.patch("/:id/read", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `UPDATE notifications SET is_read = TRUE
       WHERE id = $1 AND recipient_user_id = $2
       RETURNING id, is_read`,
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, error: "Notification not found" });
    res.json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});
