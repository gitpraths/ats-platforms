import type { WelfareCheck, WelfareCheckType } from "../types";

const CHECK_ORDER: WelfareCheckType[] = ["day_1", "week_1", "month_1", "month_3", "month_6"];
const CHECK_LABELS: Record<WelfareCheckType, string> = {
  day_1:   "Day 1",
  week_1:  "Week 1",
  month_1: "1 Month",
  month_3: "3 Months",
  month_6: "6 Months",
};

interface Props {
  checks: WelfareCheck[];
  endDate?: string | null;
  employmentStatus?: string | null;
}

function toIsoDate(val?: string | null): string {
  if (!val) return "";
  return String(val).slice(0, 10);
}

function getTodayMelbourne(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Australia/Melbourne",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getDotColor(check: WelfareCheck | undefined, today: string, cutoffDate: string): string {
  if (!check) return "bg-gray-200";
  if (check.completed_at) return "bg-green-500";
  const due = toIsoDate(check.due_date);
  if (!due) return "bg-gray-200";
  // If placement ended before this check was due, do not flag yellow/overdue
  if (cutoffDate && due > cutoffDate) return "bg-gray-200";
  if (due <= today) return "bg-yellow-400";
  return "bg-gray-200";
}

export default function WelfareCheckDots({ checks, endDate, employmentStatus }: Props) {
  const today = getTodayMelbourne();
  const isEnded = employmentStatus === "terminated" || employmentStatus === "resigned" || employmentStatus === "completed";
  const cutoffDate = isEnded && endDate ? toIsoDate(endDate) : "";
  const checkMap = Object.fromEntries(checks.map((c) => [c.check_type, c]));

  return (
    <div className="flex items-center gap-1">
      {CHECK_ORDER.map((type) => {
        const check = checkMap[type] as WelfareCheck | undefined;
        const due = toIsoDate(check?.due_date);
        const color = getDotColor(check, today, cutoffDate);
        const label = CHECK_LABELS[type];
        const status = check?.completed_at
          ? "Completed"
          : cutoffDate && due && due > cutoffDate
            ? `Ended (${cutoffDate})`
            : due && due <= today
              ? `Due / Overdue (${due})`
              : due
                ? `Upcoming (${due})`
                : "Pending";

        return (
          <div key={type} className="relative group">
            <div className={`w-3 h-3 rounded-full ${color}`} />
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 hidden group-hover:block z-20 pointer-events-none">
              <div className="bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap">
                {label}: {status}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
