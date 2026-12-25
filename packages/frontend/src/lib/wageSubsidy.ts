export interface WageSubsidyDisplay {
  label: string;
  badgeClass: string;
  showEligibleBadge: boolean;
  sublabel: string | null;
  showInstalments: boolean;
  isExpiredWindow: boolean;
  daysLeft: number | null;
}

function getTodayMelbourneIso(): string {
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

function diffDaysIso(startIso: string, todayIso: string): number | null {
  const s = startIso.slice(0, 10);
  const t = todayIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const [sy, sm, sd] = s.split("-").map(Number);
  const [ty, tm, td] = t.split("-").map(Number);
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(sy, sm - 1, sd)) / msPerDay);
}

/**
 * Computes consistent Wage Subsidy display state for both Placements table and Placement Info.
 * Per-placement status overrides do NOT alter candidate-level eligibility for future jobs.
 */
export function computeWageSubsidyDisplay(input: {
  wage_subsidy?: boolean | null;
  wagesub_status?: string | null;
  start_date?: string | null;
}): WageSubsidyDisplay {
  const status = (input.wagesub_status || "").trim().toLowerCase();
  const candEligible = Boolean(input.wage_subsidy);

  // 1. Explicit per-placement Not Eligible / No Longer Eligible
  if (status === "not_applicable") {
    return {
      label: candEligible ? "Not Eligible" : "NA",
      badgeClass: candEligible
        ? "bg-red-50 text-red-700 border-red-200"
        : "bg-slate-100 text-slate-500 border-slate-200",
      showEligibleBadge: false,
      sublabel: candEligible ? "Not eligible for this placement" : null,
      showInstalments: false,
      isExpiredWindow: false,
      daysLeft: null,
    };
  }

  if (status === "no_longer_eligible") {
    return {
      label: "No Longer Eligible",
      badgeClass: "bg-red-50 text-red-700 border-red-200",
      showEligibleBadge: false,
      sublabel: "Not eligible for this placement",
      showInstalments: false,
      isExpiredWindow: true,
      daysLeft: 0,
    };
  }

  // 2. Agreement Signed / Claimed / Paid — stop 28-day countdown
  if (status === "agreement_signed" || status === "approved") {
    return {
      label: "Agreement Signed",
      badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
      showEligibleBadge: true,
      sublabel: null,
      showInstalments: true,
      isExpiredWindow: false,
      daysLeft: null,
    };
  }

  if (status === "claimed") {
    return {
      label: "Claimed",
      badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
      showEligibleBadge: true,
      sublabel: null,
      showInstalments: true,
      isExpiredWindow: false,
      daysLeft: null,
    };
  }

  if (status === "paid") {
    return {
      label: "Paid",
      badgeClass: "bg-green-50 text-green-700 border-green-200",
      showEligibleBadge: true,
      sublabel: null,
      showInstalments: true,
      isExpiredWindow: false,
      daysLeft: null,
    };
  }

  // 3. Candidate has NO Wage Subsidy selected in Candidate Profile -> NA
  if (!candEligible && status !== "in_progress") {
    return {
      label: "NA",
      badgeClass: "bg-slate-100 text-slate-500 border-slate-200",
      showEligibleBadge: false,
      sublabel: null,
      showInstalments: false,
      isExpiredWindow: false,
      daysLeft: null,
    };
  }

  // 4. Eligible & Pending / In Progress -> 28-day auto countdown from start_date
  const elapsed = input.start_date ? diffDaysIso(input.start_date, getTodayMelbourneIso()) : null;
  if (elapsed !== null) {
    const remaining = 28 - elapsed;
    if (remaining <= 0) {
      return {
        label: "No Longer Eligible",
        badgeClass: "bg-red-50 text-red-700 border-red-200",
        showEligibleBadge: false,
        sublabel: "28-day window expired",
        showInstalments: false,
        isExpiredWindow: true,
        daysLeft: 0,
      };
    }
    const clamped = Math.min(28, remaining);
    return {
      label: status === "in_progress"
        ? `In Progress (${clamped}d left)`
        : `Pending (${clamped} ${clamped === 1 ? "day" : "days"} left)`,
      badgeClass: clamped <= 7
        ? "bg-amber-50 text-amber-700 border-amber-300"
        : "bg-amber-50/70 text-amber-700 border-amber-200",
      showEligibleBadge: true,
      sublabel: null,
      showInstalments: true,
      isExpiredWindow: false,
      daysLeft: clamped,
    };
  }

  return {
    label: status === "in_progress" ? "In Progress" : "Pending",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    showEligibleBadge: true,
    sublabel: null,
    showInstalments: true,
    isExpiredWindow: false,
    daysLeft: null,
  };
}
