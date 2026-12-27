import { Fragment, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { displayEmail, fmtDate, validateNotBeforeApplied, toYYYYMMDD, formatName } from "../lib/utils";
import { useNavigate, useSearchParams } from "react-router-dom";
import { List, Grid, Calendar, X, Pencil, Info, FilterX, Lock, User, Users, Trash2, Download, Star, UserPlus } from "lucide-react";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";
import { exportToExcel } from "../lib/excelExport";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth } from "date-fns";
import { useCandidatePool } from "../hooks/useCandidatePool";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import { api } from "../lib/api";
import { useToast } from "../components/ui/use-toast";
import type { CandidatePoolRow as BaseCandidatePoolRow, CandidateWorkStatus, User as UserRecord } from "../types";
import Pagination from "../components/Pagination";
import { CellTooltip } from "../components/CellTooltip";

// Extend base type with extra fields returned by API but not yet in the type definition
type CandidatePoolRow = BaseCandidatePoolRow & {
  sr_no?: string | null;
  comments?: string | null;
  car?: string | null;
  police_check?: string | null;
  wwc?: string | null;
  is_starred?: boolean;
  has_cv?: boolean;
  cv_filename?: string | null;
  cv_uploaded_at?: string | null;
  placement_status?: string | null;
  placement_end_date?: string | null;
};

type ColFilters = {
  name: string; email: string; phone: string; provider: string; industry: string; comments: string;
  referral_date: string; training_date: string; interview_date: string;
  ets_date: string; placement_date: string;
  referral_date_to: string; training_date_to: string; interview_date_to: string;
  ets_date_to: string; placement_date_to: string;
};
const EMPTY_FILTERS: ColFilters = {
  name: "", email: "", phone: "", provider: "", industry: "", comments: "",
  referral_date: "", training_date: "", interview_date: "", ets_date: "", placement_date: "",
  referral_date_to: "", training_date_to: "", interview_date_to: "", ets_date_to: "", placement_date_to: "",
};

const DATE_FILTER_KEYS = [
  "referral_date", "training_date", "interview_date", "ets_date", "placement_date",
  "referral_date_to", "training_date_to", "interview_date_to", "ets_date_to", "placement_date_to",
] as const;

// Ignore half-typed dates (e.g. year "0002" while typing) so we only query on a complete, sensible date
function validDate(v: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
  const y = Number(v.slice(0, 4));
  return y >= 1900 && y <= 2100 ? v : "";
}

type Tab        = "all" | "in_progress" | "interview" | "ets" | "placed";
type View       = "list" | "card";
type DateFilter = "all" | "this_week" | "this_month";

const TABS: { id: Tab; label: string }[] = [
  { id: "all",         label: "All"         },
  { id: "in_progress", label: "In Progress" },
  { id: "interview",   label: "Interview"   },
  { id: "ets",         label: "ETS"         },
  { id: "placed",      label: "Placed"      },
];

const DATE_FILTERS: { id: DateFilter; label: string }[] = [
  { id: "all",        label: "All Time"   },
  { id: "this_week",  label: "This Week"  },
  { id: "this_month", label: "This Month" },
];

const STATUS_BADGE: Record<string, string> = {
  placed:      "bg-green-100 text-green-700",
  job_seeking: "bg-amber-100 text-amber-700",
  employed:    "bg-blue-100 text-blue-700",
  inactive:    "bg-slate-100 text-slate-500",
};



// Pipeline stage derived from candidate's date progression
function getPipelineStage(row: CandidatePoolRow): { label: string; color: string; bg: string } {
  if (row.latest_placement_date) return { label: "Placed",     color: "text-green-700", bg: "bg-green-500" };
  if (row.latest_ets_date)        return { label: "ETS",        color: "text-amber-700", bg: "bg-amber-500" };
  if (row.latest_interview_date)  return { label: "Interview",  color: "text-blue-700",  bg: "bg-blue-500"  };
  return                                 { label: "Referred",   color: "text-slate-500", bg: "bg-slate-300" };
}

// Tooltip showing extra candidate info on hover
// ── CellTooltip — appears on hover over any table cell ───────────────────────


function InfoTooltip({ row }: { row: CandidatePoolRow }) {
  const [show, setShow] = useState(false);
  const [style, setStyle] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false,
  });
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    const tip = tipRef.current;
    if (!btn || !tip) return;

    const r = btn.getBoundingClientRect();
    const tipW = tip.offsetWidth || 288;
    const tipH = tip.offsetHeight || 220;
    const margin = 12;
    const gap = 8;

    let left = Math.max(margin, Math.min(r.left - 24, window.innerWidth - tipW - margin));
    let top: number;

    if (r.top - tipH - gap >= margin) {
      // Default: position on top of the hovered icon
      top = r.top - tipH - gap;
    } else if (r.bottom + tipH + gap <= window.innerHeight - margin) {
      // Flip below if too close to the top of the viewport
      top = r.bottom + gap;
    } else {
      // Fallback for very short viewports: place to the side and clamp vertically
      left = Math.max(margin, Math.min(r.right + 10, window.innerWidth - tipW - margin));
      top = Math.max(margin, Math.min(r.top - 12, window.innerHeight - tipH - margin));
    }

    setStyle({ left, top, ready: true });
  }, []);

  useLayoutEffect(() => {
    if (!show) {
      setStyle((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    updatePosition();
  }, [show, updatePosition]);

  useEffect(() => {
    if (!show) return;
    const close = () => setShow(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [show]);

  const yesNo = (v?: string | null) =>
    v === "yes" ? <span className="text-green-600 font-semibold">Yes</span>
               : v === "no"  ? <span className="text-red-500 font-semibold">No</span>
               : <span className="text-slate-400">—</span>;

  return (
    <div className="relative inline-block">
      <button
        ref={btnRef}
        type="button"
        onMouseEnter={() => setShow(true)}
        onMouseLeave={() => setShow(false)}
        onClick={(e) => e.stopPropagation()}
        className="ml-1.5 text-slate-300 hover:text-[#e88e2e] transition-colors"
      >
        <Info size={12} />
      </button>
      {show &&
        createPortal(
          <div
            ref={tipRef}
            className="fixed z-[9999] bg-white border border-slate-200 rounded-xl shadow-xl p-3 w-72 text-xs whitespace-normal pointer-events-none"
            style={{
              left: style.left,
              top: style.top,
              visibility: style.ready ? "visible" : "hidden",
            }}
          >
            <p className="font-semibold text-slate-700 mb-2 border-b pb-1.5">Extra Details</p>
            <div className="space-y-1.5">
              {(row.suburb || row.state) && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Location</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">
                    {[row.suburb || row.city, row.state].filter(Boolean).join(", ")}
                  </span>
                </div>
              )}
              {row.staff_name && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Staff</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">{row.staff_name}</span>
                </div>
              )}
              {row.consultant_name && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Consultant</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">{row.consultant_name}</span>
                </div>
              )}
              {row.benchmark_hours && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Benchmark</span>
                  <span className="font-medium text-slate-700 text-right">{row.benchmark_hours}h / week</span>
                </div>
              )}
              {(row.industry_preference ?? []).length > 0 && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Industry</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">
                    {row.industry_preference!.join(", ")}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="text-slate-400 flex-shrink-0">Car</span>
                {yesNo(row.car)}
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400 flex-shrink-0">Police Check</span>
                {yesNo(row.police_check)}
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400 flex-shrink-0">WWC</span>
                {yesNo(row.wwc)}
              </div>
              {row.wage_subsidy && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Wage Subsidy</span>
                  <span className="font-semibold text-green-600">Yes</span>
                </div>
              )}
              {row.employer_name && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Employer</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">{row.employer_name}</span>
                </div>
              )}
              {row.job_title && (
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400 flex-shrink-0">Job Role</span>
                  <span className="font-medium text-slate-700 text-right break-words min-w-0">{row.job_title}</span>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}



// ── Inline Date Cell ──────────────────────────────────────────────────────────
function InlineDateCell({
  appId,
  field,
  value,
  onSaved,
  validate,
  allowClear,
  min,
}: {
  appId: string | null | undefined;
  field: "interview_date" | "ets_date" | "placement_date";
  value: string | null | undefined;
  onSaved: () => void;
  validate?: (newDate: string | null) => string | null;
  allowClear?: boolean;
  min?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState<string | null>(null);

  if (!appId) {
    return <span className="text-slate-200 text-xs">—</span>;
  }

  async function clearValue() {
    setError(null);
    setSaving(true);
    try {
      await api.patch(`/applications/${appId}`, { [field]: null });
      onSaved();
    } catch (e: any) {
      setError(e?.message ?? "Error");
    } finally { setSaving(false); }
  }

  async function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const newVal = e.target.value || null;
    setError(null);
    if (newVal !== null && validate) {
      const err = validate(newVal);
      if (err) { setError(err); return; }
    }
    setSaving(true);
    try {
      await api.patch(`/applications/${appId}`, { [field]: newVal });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.error ?? e?.message ?? "Save failed");
    } finally {
      setSaving(false);
      setEditing(false);
    }
  }

  if (editing) {
    return (
      <div className="flex flex-col gap-1">
        <input
          type="date"
          autoFocus
          min={min || "2000-01-01"}
          max="2099-12-31"
          defaultValue={value ? (toYYYYMMDD(value) || "") : ""}
          onBlur={() => { setEditing(false); setError(null); }}
          onChange={handleChange}
          className="border border-[#e88e2e] rounded-lg px-1.5 py-0.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/40 w-32"
        />
        {error && <span className="text-[10px] text-red-500 leading-tight max-w-[130px]">{error}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1">
        <button
          onClick={(e) => { e.stopPropagation(); setEditing(true); }}
          disabled={saving}
          className="group flex items-center gap-1 text-xs text-left transition-colors hover:text-[#e88e2e]"
        >
          {saving ? (
            <span className="text-slate-400">Saving…</span>
          ) : value ? (
            <><span className="font-medium text-slate-700 group-hover:text-[#e88e2e]">{fmtDate(value)}</span><Pencil size={9} className="text-slate-300 group-hover:text-[#e88e2e] ml-0.5 opacity-0 group-hover:opacity-100 transition-opacity" /></>
          ) : (
            <span className="text-slate-300 group-hover:text-[#e88e2e]/60 italic">+ set</span>
          )}
        </button>
        {allowClear && value && !saving && (
          <button
            onClick={(e) => { e.stopPropagation(); if (confirm("Remove this placement date?")) clearValue(); }}
            className="text-slate-300 hover:text-red-500 transition-colors ml-0.5"
            title="Clear placement date"
          >
            <X size={10} />
          </button>
        )}
      </div>
      {error && <span className="text-[10px] text-red-500 leading-tight max-w-[160px]">{error}</span>}
    </div>
  );
}

function getStatusLabel(row: CandidatePoolRow): string {
  if (row.work_status === "placed")   return "Placed";
  if (row.work_status === "inactive") return "Inactive";
  if (row.work_status === "employed") return "Employed";
  if (row.latest_stage && ["applied","screening","interview","ets"].includes(row.latest_stage)) return "In Progress";
  return "Job Seeking";
}

// Date range helpers (formatted in local timezone so UTC conversion never shifts the day)
function getDateFrom(filter: DateFilter): string | undefined {
  if (filter === "this_week")  return format(startOfWeek(new Date(), { weekStartsOn: 1 }), "yyyy-MM-dd");
  if (filter === "this_month") return format(startOfMonth(new Date()), "yyyy-MM-dd");
  return undefined;
}
function getDateTo(filter: DateFilter): string | undefined {
  if (filter === "this_week")  return format(endOfWeek(new Date(), { weekStartsOn: 1 }), "yyyy-MM-dd");
  if (filter === "this_month") return format(endOfMonth(new Date()), "yyyy-MM-dd");
  return undefined;
}

// ── Column filter subcomponents ───────────────────────────────────────────────
function ColInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-2 pr-6 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#e88e2e] focus:border-[#e88e2e] bg-white placeholder-slate-300 font-normal"
      />
      {value && (
        <button onClick={() => onChange("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-500">
          <X size={10} />
        </button>
      )}
    </div>
  );
}
function ColDate({ from, to, onFrom, onTo }: {
  from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void;
}) {
  const cls = "w-full min-w-[120px] px-1.5 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#e88e2e] focus:border-[#e88e2e] bg-white text-slate-600 font-normal";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <span className="text-[9px] text-slate-400 w-7 flex-shrink-0 normal-case">From</span>
        <input type="date" min="2000-01-01" max="2099-12-31" value={from} onChange={(e) => onFrom(e.target.value)} className={cls} />
      </div>
      <div className="flex items-center gap-1">
        <span className="text-[9px] text-slate-400 w-7 flex-shrink-0 normal-case">To</span>
        <input type="date" min="2000-01-01" max="2099-12-31" value={to} onChange={(e) => onTo(e.target.value)} className={cls} />
      </div>
    </div>
  );
}

export default function Candidates() {

  const navigate    = useNavigate();
  const { user }    = useAuth();
  const queryClient = useQueryClient();
  const { toast }   = useToast();

  const [searchParams] = useSearchParams();
  const validTabs: Tab[] = ["all", "in_progress", "interview", "ets", "placed"];
  const initialTabParam = searchParams.get("tab") as Tab | null;
  const [view, setView] = useState<View>(
    () => (localStorage.getItem("candidatesView") as View) || "list"
  );
  const [tab,          setTab]          = useState<Tab>(
    initialTabParam && validTabs.includes(initialTabParam) ? initialTabParam : "all"
  );
  const [page,         setPage]         = useState(1);
  const [dateFilter,   setDateFilter]   = useState<DateFilter>("all");
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [bulkAssignStaffId, setBulkAssignStaffId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Per-column filter state
  const [colFilters, setColFilters]         = useState<ColFilters>(EMPTY_FILTERS);
  const [debounced,  setDebounced]          = useState<ColFilters>(EMPTY_FILTERS);

  // Debounce text filters (350ms), apply date filters immediately
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced((prev) => ({
        ...prev,
        name:     colFilters.name,
        email:    colFilters.email,
        phone:    colFilters.phone,
        provider: colFilters.provider,
        industry: colFilters.industry,
        comments: colFilters.comments,
      }));
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [colFilters.name, colFilters.email, colFilters.phone, colFilters.provider, colFilters.industry, colFilters.comments]);

  // Date filters apply immediately
  useEffect(() => {
    setDebounced((prev) => {
      const next = { ...prev };
      for (const k of DATE_FILTER_KEYS) next[k] = validDate(colFilters[k]);
      return next;
    });
    setPage(1);
  }, DATE_FILTER_KEYS.map((k) => colFilters[k]));

  function setCol(key: keyof ColFilters, val: string) {
    setColFilters((prev) => ({ ...prev, [key]: val }));
  }
  function clearAll() {
    setColFilters(EMPTY_FILTERS);
    setDebounced(EMPTY_FILTERS);
    setSelectedStaffId("");
    setSelectedProviderId("");
    setDateFilter("all");
    setPage(1);
  }

  const hasFilters =
    Object.values(colFilters).some(Boolean) ||
    Boolean(selectedStaffId) ||
    Boolean(selectedProviderId) ||
    dateFilter !== "all";

  const { hasPermission, isSuperAdmin } = usePermissions();
  const canCreate = hasPermission("candidates:create");
  const canEdit   = hasPermission("candidates:edit");
  const canView   = hasPermission("candidates:view");
  const showCheckboxes = isSuperAdmin || canEdit;
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const bulkAssign = useMutation({
    mutationFn: ({ ids, staffId }: { ids: string[]; staffId: string }) =>
      api.patch("/candidates/bulk-assign", { candidate_ids: ids, staff_id: staffId || null }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
      setSelectedIds(new Set());
      setBulkAssignStaffId("");
      toast({ title: "Staff Assigned", description: `Updated ${vars.ids.length} candidate${vars.ids.length > 1 ? "s" : ""}.` });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to assign candidates to staff.", variant: "destructive" });
    },
  });

  const toggleStar = useMutation({
    mutationFn: ({ id, is_starred }: { id: string; is_starred: boolean }) =>
      api.patch(`/candidates/${id}/star`, { is_starred }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
    },
  });

  const deleteCandidates = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api.delete(`/candidates/${id}`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
      setSelectedIds(new Set());
      setDeleteTarget(null);
      setDeleteError("");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete candidate"),
  });

  const { data: users = [] } = useQuery<UserRecord[]>({
    queryKey: ["users-staff"],
    queryFn: () => api.get("/users"),
    enabled: canView,
  });

  const staffMembers = useMemo(() => {
    return users
      .filter((u) => u.role !== "provider")
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  }, [users]);

  const { data: providersList } = useQuery({
    queryKey: ["providers-all-filter"],
    queryFn: () => api.list<{ id: string; name: string }>("/providers?limit=200"),
    enabled: canView,
  });
  const providers = providersList?.data ?? [];

  const { data, isLoading } = useCandidatePool({
    tab, page,
    date_from:         getDateFrom(dateFilter),
    date_to:           getDateTo(dateFilter),
    name_q:            debounced.name,
    email_q:           debounced.email,
    phone_q:           debounced.phone,
    provider_q:        debounced.provider,
    industry_q:        debounced.industry,
    comments_q:        debounced.comments,
    staff_id:          selectedStaffId,
    provider_id:       selectedProviderId,
    referral_date:     debounced.referral_date,
    training_date:     debounced.training_date,
    interview_date:    debounced.interview_date,
    ets_date:          debounced.ets_date,
    placement_date:    debounced.placement_date,
    referral_date_to:  debounced.referral_date_to,
    training_date_to:  debounced.training_date_to,
    interview_date_to: debounced.interview_date_to,
    ets_date_to:       debounced.ets_date_to,
    placement_date_to: debounced.placement_date_to,
    enabled:           canView,
  });

  async function handleExportExcel() {
    setExporting(true);
    try {
      const params = new URLSearchParams({ tab, page: "1", limit: "5000" });
      const df = getDateFrom(dateFilter);
      const dt = getDateTo(dateFilter);
      if (df) params.set("date_from", df);
      if (dt) params.set("date_to", dt);
      if (debounced.name) params.set("name_q", debounced.name);
      if (debounced.email) params.set("email_q", debounced.email);
      if (debounced.phone) params.set("phone_q", debounced.phone);
      if (debounced.provider) params.set("provider_q", debounced.provider);
      if (debounced.industry) params.set("industry_q", debounced.industry);
      if (debounced.comments) params.set("comments_q", debounced.comments);
      if (selectedStaffId) params.set("staff_id", selectedStaffId);
      if (selectedProviderId) params.set("provider_id", selectedProviderId);
      for (const k of DATE_FILTER_KEYS) {
        if (debounced[k]) params.set(k, debounced[k]);
      }
      const res = await api.list<CandidatePoolRow>(`/candidate-pool?${params}`);
      exportToExcel(
        res.data ?? [],
        [
          { header: "SR #", accessor: (r) => r.sr_no || "" },
          { header: "Name", accessor: (r) => formatName(r.name) },
          { header: "Starred", accessor: (r) => Boolean(r.is_starred) },
          { header: "CV Attached", accessor: (r) => Boolean(r.has_cv) },
          { header: "Email", accessor: (r) => displayEmail(r.email) || "" },
          { header: "Mobile", accessor: (r) => r.phone || "" },
          { header: "Provider", accessor: (r) => r.provider_name || "" },
          { header: "Staff", accessor: (r) => r.staff_name || "" },
          { header: "Industry", accessor: (r) => (r.industry_preference ?? []).join(", ") },
          { header: "Status", accessor: (r) => getStatusLabel(r) },
          { header: "Referral Date", accessor: (r) => r.date_referred ? fmtDate(r.date_referred) : "" },
          { header: "Interview Date", accessor: (r) => r.latest_interview_date ? fmtDate(r.latest_interview_date) : "" },
          { header: "ETS Date", accessor: (r) => r.latest_ets_date ? fmtDate(r.latest_ets_date) : "" },
          { header: "Placement Date", accessor: (r) => r.job_start_date ? fmtDate(r.job_start_date) : (r.latest_placement_date ? fmtDate(r.latest_placement_date) : "") },
          { header: "Comments", accessor: (r) => r.comments || "" },
        ],
        `WorkVision_Candidates_${tab}`,
        "Candidates"
      );
    } finally {
      setExporting(false);
    }
  }

  const rows       = (data?.data ?? []) as CandidatePoolRow[];
  const meta       = data?.meta;
  const tabCounts  = (meta?.tab_counts ?? { all: 0, in_progress: 0, interview: 0, ets: 0, placed: 0 }) as Record<string, number>;
  const totalPages = meta ? Math.ceil(meta.total / meta.limit) : 1;

  const sendConfirmation = useMutation({
    mutationFn: (placementId: string) =>
      api.post(`/placements/${placementId}/send-confirmation`, {}),
    onSuccess: () => {
      setConfirmingId(null);
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
    },
    onError: () => {
      setConfirmingId(null);
      toast({ title: "Error", description: "Failed to send confirmation email.", variant: "destructive" });
    },
  });

  function handleTabChange(newTab: Tab) {
    setTab(newTab);
    setPage(1);
  }

  function handleViewChange(v: View) {
    setView(v);
    localStorage.setItem("candidatesView", v);
  }

  if (!canView) {
    return (
      <div className="p-8 max-w-4xl mx-auto mt-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-sm">
          <div className="w-16 h-16 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
            <Lock size={28} />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Access Restricted</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto mt-2">
            You do not have permission to view the candidate directory. Please contact your system administrator if you require access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-3 sm:p-4 flex flex-col overflow-hidden">
      <div className="w-full h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-4 sm:p-5 flex flex-col min-h-0 overflow-hidden space-y-3">
        <div className="flex-none">
      {/* ── Header ────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between mb-3">
        <div>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">
            Candidates
            {meta && (
              <span className="ml-2 text-lg text-slate-400 font-normal">({tabCounts.all})</span>
            )}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {/* View toggle */}
          <div className="flex border border-slate-200 rounded-xl overflow-hidden">
            <button onClick={() => handleViewChange("list")}
              className={`px-3 py-2 transition ${view === "list" ? "bg-[#e88e2e] text-white" : "text-slate-500 hover:bg-slate-50"}`}
              title="List view">
              <List size={15} />
            </button>
            <button onClick={() => handleViewChange("card")}
              className={`px-3 py-2 transition ${view === "card" ? "bg-[#e88e2e] text-white" : "text-slate-500 hover:bg-slate-50"}`}
              title="Card view">
              <Grid size={15} />
            </button>
          </div>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50"
          >
            <Download size={14} /> {exporting ? "Exporting..." : "Export Excel"}
          </button>
          {canEdit && selectedIds.size > 0 && (
            <div className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 rounded-xl px-2.5 py-1">
              <UserPlus size={14} className="text-blue-600" />
              <select
                value={bulkAssignStaffId}
                onChange={(e) => setBulkAssignStaffId(e.target.value)}
                aria-label="Select staff for bulk assignment"
                className="text-xs font-medium text-slate-700 bg-white border border-blue-200 rounded-lg px-2 py-1 focus:outline-none"
              >
                <option value="">Assign {selectedIds.size} to Staff…</option>
                {staffMembers.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!bulkAssignStaffId || bulkAssign.isPending}
                onClick={() => bulkAssign.mutate({ ids: Array.from(selectedIds), staffId: bulkAssignStaffId })}
                className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition"
              >
                {bulkAssign.isPending ? "Saving…" : "Assign"}
              </button>
            </div>
          )}
          {isSuperAdmin && selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                setDeleteError("");
                setDeleteTarget({
                  ids: Array.from(selectedIds),
                  label: `${selectedIds.size} selected candidate${selectedIds.size > 1 ? "s" : ""}`,
                });
              }}
              className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl text-sm font-medium transition"
            >
              <Trash2 size={14} /> Delete Selected ({selectedIds.size})
            </button>
          )}
          {canCreate && (
            <button onClick={() => navigate("/candidates/new")}
              className="bg-[#e88e2e] hover:bg-[#d07d20] text-white px-4 py-2 rounded-xl text-sm font-medium transition">
              + Add Candidate
            </button>
          )}
        </div>
      </div>

      {/* ── Top bar: date pills + staff & intention filters + clear all ──────────────────── */}
      <div className="flex flex-wrap gap-3 mb-3 items-center">
        {/* Date filter pills (Placement date on Placed tab, Referral date otherwise) */}
        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
          <Calendar size={13} className="text-slate-400 ml-1.5" />
          <span className="text-xs text-slate-400 mr-1">{tab === "placed" ? "Placed:" : "Referred:"}</span>
          {DATE_FILTERS.map((df) => (
            <button key={df.id} onClick={() => { setDateFilter(df.id); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                dateFilter === df.id
                  ? "bg-[#e88e2e] text-white"
                  : "text-slate-500 hover:bg-slate-50"
              }`}>
              {df.label}
            </button>
          ))}
        </div>

        {/* Staff Filter (Internal WorkVision Staff - Row 56) */}
        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs shadow-sm">
          <User size={13} className="text-slate-400" />
          <span className="text-slate-400 mr-1">Staff:</span>
          <select
            value={selectedStaffId}
            onChange={(e) => { setSelectedStaffId(e.target.value); setPage(1); }}
            className="text-xs font-medium text-slate-700 bg-transparent focus:outline-none cursor-pointer max-w-[160px]"
          >
            <option value="">All Staff</option>
            {staffMembers.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        </div>

        {/* Providers Filter (replaces Consultant filter) */}
        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs shadow-sm">
          <Users size={13} className="text-slate-400" />
          <span className="text-slate-400 mr-1">Providers:</span>
          <select
            value={selectedProviderId}
            onChange={(e) => { setSelectedProviderId(e.target.value); setPage(1); }}
            className="text-xs font-medium text-slate-700 bg-transparent focus:outline-none cursor-pointer max-w-[180px]"
          >
            <option value="">All Providers</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        {/* Clear all column filters */}
        {hasFilters && (
          <button onClick={clearAll}
            className="flex items-center gap-1.5 text-xs font-medium text-red-500 border border-red-200 bg-red-50 hover:bg-red-100 rounded-xl px-3 py-2 transition shadow-sm">
            <FilterX size={13} /> Clear All Filters
          </button>
        )}
      </div>

      {/* ── Status Tabs & Pagination ─────────────────────────────────────────── */}
      <div className="flex items-end justify-between border-b border-slate-200 mb-3">
        <div className="flex gap-0">
        {TABS.map(({ id, label }) => {
          const count    = tabCounts[id] ?? 0;
          const isActive = tab === id;
          return (
            <button key={id} onClick={() => handleTabChange(id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                isActive
                  ? "border-[#e88e2e] text-[#e88e2e]"
                  : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
              }`}>
              {label}
              <span className={`ml-1.5 text-xs px-1.5 py-0.5 rounded-full ${
                isActive ? "bg-[#e88e2e] text-white" : "bg-slate-100 text-slate-500"
              }`}>
                {count}
              </span>
            </button>
          );
        })}
        </div>
        <div className="pb-1 scale-95 origin-bottom-right">
          <Pagination
            page={page}
            totalPages={totalPages}
            total={meta?.total ?? 0}
            perPage={meta?.limit ?? 20}
            onChange={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }}
            label="candidates"
          />
        </div>
      </div>
      </div>

      {/* ── Content ─────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 flex flex-col">
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-6 h-6 border-2 border-[#e88e2e] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <div className="text-center py-16">
          <Info size={36} className="text-slate-200 mx-auto mb-3" />
          <p className="text-slate-400">
            {hasFilters ? "No candidates match the current filters." : "No candidates found."}
          </p>
          {hasFilters && (
            <button onClick={clearAll} className="mt-2 text-sm text-[#e88e2e] hover:underline">
              Clear all filters
            </button>
          )}
        </div>
      ) : view === "list" ? (
        /* ── List View — focused table with per-column search ── */
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex-1 flex flex-col min-h-0">
          <div className="overflow-auto flex-1 relative">
            <table className="w-full text-sm relative">
              <thead className="bg-slate-50 sticky top-0 z-20 shadow-sm border-b border-slate-200">
              {/* Row 1: Column labels */}
              <tr className="bg-slate-50">
                <th className="sticky left-0 top-0 z-30 bg-slate-50 text-left px-3 py-2.5 text-xs font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap w-[106px] min-w-[106px] max-w-[106px]">
                  <div className="flex items-center gap-2">
                    {showCheckboxes && (
                      <input
                        type="checkbox"
                        checked={rows.length > 0 && rows.every((r) => selectedIds.has(r.id))}
                        onChange={() => {
                          const allChecked = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            rows.forEach((r) => (allChecked ? next.delete(r.id) : next.add(r.id)));
                            return next;
                          });
                        }}
                        aria-label="Select all candidates on page"
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    )}
                    <span>SR #</span>
                  </div>
                </th>
                <th className="sticky left-[106px] top-0 z-30 bg-slate-50 text-left px-3 py-2.5 text-xs font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap min-w-[240px] border-r border-slate-200 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.06)]">
                  Candidate
                </th>
                {["Email","Mobile","Provider","Industry","Referral Date","Training Date","Interview Date","ETS Date","Placement Date","Comments",""].map((h) => (
                  <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                ))}
              </tr>
              {/* Row 2: Per-column search inputs */}
              <tr className="border-t border-slate-100 bg-slate-50">
                {/* SR # — no search */}
                <th className="sticky left-0 z-30 bg-slate-50 px-3 pb-2 pt-1 w-[106px] min-w-[106px] max-w-[106px]" />
                {/* Candidate */}
                <th className="sticky left-[106px] z-30 bg-slate-50 px-3 pb-2 pt-1 min-w-[240px] border-r border-slate-200 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.06)]">
                  <ColInput value={colFilters.name}     onChange={(v) => setCol("name", v)}     placeholder="Name…" />
                </th>
                {/* Email */}
                <th className="px-3 pb-2 pt-1">
                  <ColInput value={colFilters.email}    onChange={(v) => setCol("email", v)}    placeholder="Email…" />
                </th>
                {/* Mobile */}
                <th className="px-3 pb-2 pt-1">
                  <ColInput value={colFilters.phone}    onChange={(v) => setCol("phone", v)}    placeholder="Mobile…" />
                </th>
                {/* Provider */}
                <th className="px-3 pb-2 pt-1">
                  <ColInput value={colFilters.provider} onChange={(v) => setCol("provider", v)} placeholder="Provider…" />
                </th>
                {/* Industry */}
                <th className="px-3 pb-2 pt-1">
                  <ColInput value={colFilters.industry} onChange={(v) => setCol("industry", v)} placeholder="Industry…" />
                </th>
                {/* Referral Date */}
                <th className="px-3 pb-2 pt-1">
                  <ColDate from={colFilters.referral_date} to={colFilters.referral_date_to} onFrom={(v) => setCol("referral_date", v)} onTo={(v) => setCol("referral_date_to", v)} />
                </th>
                {/* Training Date */}
                <th className="px-3 pb-2 pt-1">
                  <ColDate from={colFilters.training_date} to={colFilters.training_date_to} onFrom={(v) => setCol("training_date", v)} onTo={(v) => setCol("training_date_to", v)} />
                </th>
                {/* Interview Date */}
                <th className="px-3 pb-2 pt-1">
                  <ColDate from={colFilters.interview_date} to={colFilters.interview_date_to} onFrom={(v) => setCol("interview_date", v)} onTo={(v) => setCol("interview_date_to", v)} />
                </th>
                {/* ETS Date */}
                <th className="px-3 pb-2 pt-1">
                  <ColDate from={colFilters.ets_date} to={colFilters.ets_date_to} onFrom={(v) => setCol("ets_date", v)} onTo={(v) => setCol("ets_date_to", v)} />
                </th>
                {/* Placement Date */}
                <th className="px-3 pb-2 pt-1">
                  <ColDate from={colFilters.placement_date} to={colFilters.placement_date_to} onFrom={(v) => setCol("placement_date", v)} onTo={(v) => setCol("placement_date_to", v)} />
                </th>
                {/* Comments */}
                <th className="px-3 pb-2 pt-1">
                  <ColInput value={colFilters.comments} onChange={(v) => setCol("comments", v)} placeholder="Comments…" />
                </th>
                {/* Actions — no search */}
                <th className="px-3 pb-2 pt-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const stage = getPipelineStage(row);
                return (
                  <Fragment key={row.id}>
                    <tr onClick={() => navigate(`/candidates/${row.id}`)}
                      className={`cursor-pointer border-b transition group ${
                        row.intention_to_work === "not_suitable"
                          ? "bg-red-50 hover:bg-red-100"
                          : row.intention_to_work === "remove_from_main_list"
                          ? "bg-slate-50 hover:bg-slate-100 text-slate-500"
                          : "bg-white hover:bg-[#fff7ed]"
                      }`}>

                      {/* SR # */}
                      <td className={`sticky left-0 z-10 w-[106px] min-w-[106px] max-w-[106px] px-3 py-3 text-xs text-slate-500 font-mono font-semibold whitespace-nowrap transition-colors ${
                        row.intention_to_work === "not_suitable"
                          ? "bg-red-50 group-hover:bg-red-100"
                          : row.intention_to_work === "remove_from_main_list"
                          ? "bg-slate-50 group-hover:bg-slate-100"
                          : "bg-white group-hover:bg-[#fff7ed]"
                      }`}>
                        <div className="flex items-center gap-2">
                          {showCheckboxes && (
                            <input
                              type="checkbox"
                              checked={selectedIds.has(row.id)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  next.has(row.id) ? next.delete(row.id) : next.add(row.id);
                                  return next;
                                });
                              }}
                              aria-label={`Select ${row.name}`}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            />
                          )}
                          {row.sr_no ? (
                            <span className="inline-flex items-center bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-xs font-mono font-semibold text-slate-700 whitespace-nowrap select-none">
                              {row.sr_no}
                            </span>
                          ) : "—"}
                        </div>
                      </td>

                      {/* Candidate name + pipeline dot + info icon */}
                      <td className={`sticky left-[106px] z-10 min-w-[240px] px-3 py-3 border-r border-slate-200 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.06)] transition-colors ${
                        row.intention_to_work === "not_suitable"
                          ? "bg-red-50 group-hover:bg-red-100"
                          : row.intention_to_work === "remove_from_main_list"
                          ? "bg-slate-50 group-hover:bg-slate-100"
                          : "bg-white group-hover:bg-[#fff7ed]"
                      }`}>
                        <div className="min-w-0">
                          {/* Line 1: Star + CV Dot + Candidate Name + Info Tooltip */}
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleStar.mutate({ id: row.id, is_starred: !row.is_starred });
                                }}
                                title={row.is_starred ? "Unstar candidate" : "Star candidate (highlight in blue)"}
                                className="flex-shrink-0 transition-transform hover:scale-110"
                              >
                                <Star
                                  size={14}
                                  className={row.is_starred ? "text-blue-600 fill-blue-500" : "text-slate-300 hover:text-blue-400"}
                                />
                              </button>
                            )}
                            <span
                              title={row.has_cv ? `CV attached: ${row.cv_filename || "Resume"}` : "No CV / Resume uploaded"}
                              className={`inline-block w-2 h-2 rounded-full flex-shrink-0 ${
                                row.has_cv ? "bg-emerald-500" : "bg-red-500"
                              }`}
                            />
                            <span className={`font-semibold text-sm ${
                              row.is_starred
                                ? "text-blue-600 font-bold"
                                : row.intention_to_work === "not_suitable"
                                ? "text-red-700"
                                : "text-slate-900"
                            }`}>
                              {formatName(row.name)}
                            </span>
                            <InfoTooltip row={row} />
                          </div>

                          {/* Line 2: Pipeline Stage + Assigned Staff Pill + Intention Badge */}
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <div className="flex items-center gap-1">
                              <span className={`inline-block w-1.5 h-1.5 rounded-full ${stage.bg}`} />
                              <span className={`text-[11px] font-medium ${stage.color}`}>{stage.label}</span>
                            </div>

                            {row.staff_name && (
                              <span
                                title={`Assigned Staff: ${row.staff_name}`}
                                className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 max-w-[110px] truncate"
                              >
                                <User size={9} className="text-slate-400 flex-shrink-0" />
                                <span className="truncate">{row.staff_name}</span>
                              </span>
                            )}

                            {row.intention_to_work === "not_suitable" && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 border border-red-200">
                                Not Suitable
                              </span>
                            )}
                            {row.intention_to_work === "remove_from_main_list" && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                Removed
                              </span>
                            )}
                            {row.intention_to_work === "suitable" && (
                              <span className="text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Suitable
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Email */}
                      <td className="px-4 py-3 text-slate-500 text-xs whitespace-nowrap">
                        {row.email ? displayEmail(row.email) : "—"}
                      </td>

                      {/* Mobile */}
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap text-xs">{row.phone || "—"}</td>

                      {/* Provider & Consultant */}
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap text-xs">
                        <CellTooltip
                          title="Provider & Consultant"
                          items={[
                            { key: "Consultant", value: row.consultant_name },
                            { key: "Contact",    value: (row as any).provider_contact_name },
                            { key: "Email",      value: (row as any).provider_contact_email },
                          ]}
                        >
                          <div>
                            {row.provider_name
                              ? <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-medium inline-block">{row.provider_name}</span>
                              : <span className="text-slate-300">—</span>}
                            {row.consultant_name && (
                              <p className="text-[11px] text-slate-400 mt-0.5">{row.consultant_name}</p>
                            )}
                          </div>
                        </CellTooltip>
                      </td>

                      {/* Industry */}
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap text-xs">
                        <CellTooltip
                          title="Industry Preferences"
                          items={(row.industry_preference ?? []).map((ind, idx) => ({
                            key: `Option ${idx + 1}`,
                            value: ind,
                          }))}
                        >
                          {(row.industry_preference ?? []).length > 0 ? (
                            <span
                              className="inline-block max-w-[150px] truncate px-2.5 py-0.5 rounded-full bg-orange-50 text-[#e88e2e] border border-orange-200 text-xs font-medium cursor-help"
                              title={(row.industry_preference ?? []).join(", ")}
                            >
                              {(row.industry_preference ?? []).length === 1
                                ? row.industry_preference![0]
                                : `${row.industry_preference![0]} (+${row.industry_preference!.length - 1} more)`}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </CellTooltip>
                      </td>

                      {/* Referral Date */}
                      <td className="px-4 py-3 text-slate-500 whitespace-nowrap text-xs">
                        <CellTooltip
                          title="Referral Details"
                          items={[
                            { key: "Benchmark",  value: row.benchmark_hours ? `${row.benchmark_hours}h / week` : null },
                            { key: "Industry",   value: (row.industry_preference ?? []).join(", ") || null },
                            { key: "Wage Sub.",  value: row.wage_subsidy ? "Yes" : null },
                          ]}
                        >
                          {row.date_referred ? fmtDate(row.date_referred) : "—"}
                        </CellTooltip>
                      </td>

                      {/* Training Date */}
                      <td className="px-4 py-3 text-slate-500 whitespace-nowrap text-xs">
                        {row.training_start_date
                          ? <span>{fmtDate(row.training_start_date)}{row.training_end_date ? <span className="text-slate-300"> – {fmtDate(row.training_end_date)}</span> : ""}</span>
                          : <span className="text-slate-300">—</span>}
                      </td>

                      {/* Interview Date — inline editable + tooltip */}
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <CellTooltip
                          title="Pipeline Dates"
                          items={[
                            { key: "Employer",  value: row.employer_name },
                            { key: "Job Title", value: row.job_title },
                            { key: "ETS Date",  value: row.latest_ets_date       ? fmtDate(row.latest_ets_date)       : null },
                            { key: "Placed",    value: row.latest_placement_date ? fmtDate(row.latest_placement_date) : null },
                          ]}
                        >
                          <InlineDateCell
                            appId={row.latest_application_id}
                            field="interview_date"
                            value={row.latest_interview_date}
                            onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate-pool"] })}
                            allowClear
                            min={toYYYYMMDD(row.date_referred) || undefined}
                            validate={(d) => validateNotBeforeApplied(d, row.date_referred)}
                          />
                        </CellTooltip>
                      </td>

                      {/* ETS Date — inline editable */}
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <InlineDateCell
                            appId={row.latest_application_id}
                            field="ets_date"
                            value={row.latest_ets_date}
                            onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate-pool"] })}
                            allowClear
                            min={toYYYYMMDD(row.date_referred) || undefined}
                            validate={(d) => validateNotBeforeApplied(d, row.date_referred)}
                          />
                      </td>

                      {/* Placement Date — inline editable */}
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <InlineDateCell
                          appId={row.latest_application_id}
                          field="placement_date"
                          value={row.latest_placement_date}
                          onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate-pool"] })}
                          allowClear
                          min={toYYYYMMDD(row.date_referred) || undefined}
                          validate={(d) => validateNotBeforeApplied(d, row.date_referred)}
                        />
                      </td>

                      {/* Comments */}
                      <td className="px-4 py-3 text-slate-500 text-xs max-w-[160px]">
                        {(row as any).comments
                          ? <span className="truncate block" title={(row as any).comments}>{(row as any).comments}</span>
                          : <span className="text-slate-300">—</span>}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5 justify-end">
                          {row.placement_id && !row.confirmed_by_employer && hasPermission("placements:confirm") && (
                            <button
                              onClick={() => { setConfirmingId(row.placement_id!); sendConfirmation.mutate(row.placement_id!); }}
                              disabled={confirmingId === row.placement_id}
                              className="text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1 hover:bg-slate-50 whitespace-nowrap disabled:opacity-50 transition">
                              {confirmingId === row.placement_id ? "Sending…" : "Email to Confirm"}
                            </button>
                          )}
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError("");
                                setDeleteTarget({ ids: [row.id], label: `candidate "${formatName(row.name)}"` });
                              }}
                              title="Delete candidate (Super Admin)"
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      ) : (
        /* ── Card View ── */
        <div className="overflow-y-auto flex-1 h-full min-h-0 relative">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 p-1">
          {rows.map((row) => (
            <button key={row.id} onClick={() => navigate(`/candidates/${row.id}`)}
              className="bg-white rounded-2xl shadow-sm p-4 text-left hover:shadow-md hover:border-orange-200 border border-transparent transition">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#e88e2e] to-[#f5a623] text-white flex items-center justify-center font-bold text-sm flex-shrink-0">
                  {row.name.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="font-semibold text-slate-900 truncate">{row.name}</p>
                    {row.intention_to_work === "not_suitable" && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 border border-red-200">Not Suitable</span>
                    )}
                    {row.intention_to_work === "remove_from_main_list" && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">Removed</span>
                    )}
                    {row.intention_to_work === "suitable" && (
                      <span className="text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Suitable</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 truncate">{displayEmail(row.email)}</p>
                </div>
              </div>
              {row.phone && (
                <p className="text-xs text-slate-400 mb-1">{row.phone}</p>
              )}
              {(row.city || row.state) && (
                <p className="text-xs text-slate-400 mb-2">
                  {[row.city, row.state].filter(Boolean).join(", ")}
                </p>
              )}
              <div className="flex items-center justify-between mt-auto pt-2 border-t border-slate-50">
                <span className={`text-xs rounded-full px-2.5 py-0.5 font-medium ${
                  STATUS_BADGE[row.work_status as CandidateWorkStatus] ?? "bg-slate-100 text-slate-600"
                }`}>
                  {getStatusLabel(row)}
                </span>
                <div className="flex flex-col items-end text-xs text-slate-400 truncate ml-2">
                  {row.provider_name && <span className="truncate font-medium">{row.provider_name}</span>}
                  {row.consultant_name && <span className="text-[10px] text-slate-400">{row.consultant_name}</span>}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
      )}
      <DeleteConfirmDialog
        open={!!deleteTarget}
        itemLabel={deleteTarget?.label ?? ""}
        isPending={deleteCandidates.isPending}
        error={deleteError}
        onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => { if (deleteTarget) deleteCandidates.mutate(deleteTarget.ids); }}
      />
    </div>
  </div>
</div>
);
}
