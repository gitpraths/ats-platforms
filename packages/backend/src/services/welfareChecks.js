const WELFARE_OFFSETS = [
  { check_type: "day_1",   days: 1 },
  { check_type: "week_1",  days: 7 },
  { check_type: "month_1", months: 1 },
  { check_type: "month_3", months: 3 },
  { check_type: "month_6", months: 6 },
];

export function computeWelfareDueDate(startDate, offset) {
  const iso = typeof startDate === "string"
    ? startDate.slice(0, 10)
    : startDate instanceof Date
      ? startDate.toISOString().slice(0, 10)
      : null;
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;

  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (offset.days)   dt.setUTCDate(dt.getUTCDate() + offset.days);
  if (offset.months) dt.setUTCMonth(dt.getUTCMonth() + offset.months);
  return dt.toISOString().slice(0, 10);
}

/**
 * Ensures all 5 welfare_checks rows (day_1, week_1, month_1, month_3, month_6)
 * exist for a placement and keeps uncompleted due_dates synced with startDate.
 */
export async function ensureWelfareChecksForPlacement(db, placementId, startDate) {
  if (!placementId || !startDate) return;

  for (const offset of WELFARE_OFFSETS) {
    const dueDate = computeWelfareDueDate(startDate, offset);
    if (!dueDate) continue;

    const { rows: existing } = await db.query(
      `SELECT id, completed_at, due_date
       FROM welfare_checks
       WHERE placement_id = $1 AND check_type = $2
       LIMIT 1`,
      [placementId, offset.check_type]
    );

    if (existing.length === 0) {
      await db.query(
        `INSERT INTO welfare_checks (placement_id, check_type, due_date)
         VALUES ($1, $2, $3)`,
        [placementId, offset.check_type, dueDate]
      );
    } else if (!existing[0].completed_at) {
      const existingIso = existing[0].due_date instanceof Date
        ? existing[0].due_date.toISOString().slice(0, 10)
        : String(existing[0].due_date || "").slice(0, 10);
      if (existingIso !== dueDate) {
        await db.query(
          `UPDATE welfare_checks SET due_date = $1 WHERE id = $2`,
          [dueDate, existing[0].id]
        );
      }
    }
  }
}
