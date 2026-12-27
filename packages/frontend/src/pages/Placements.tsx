import { useState, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, CheckCircle, Mail, FileText, X, Lock, ArrowUpDown, ArrowUp, ArrowDown, Trash2, Search, Download } from "lucide-react";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";
import { exportToExcel } from "../lib/excelExport";
import { format } from "date-fns";
import { fmtDate, toYYYYMMDD, stageLabel, formatName } from "../lib/utils";
import { computeWageSubsidyDisplay } from "../lib/wageSubsidy";
import { api } from "../lib/api";
import type { Placement, Candidate, Employer, Provider, Application, User as UserRecord } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";

import Pagination from "../components/Pagination";
import SearchableSelect from "../components/SearchableSelect";

interface PlacementsData {
  data: Placement[];
}

interface CreateForm {
  candidate_id: string;
  job_id: string;
  employer_id: string;
  start_date: string;
  notes: string;
  application_id: string;
  wagesub_status?: string;
}

/** Ignore half-typed dates (e.g. year "0002" while typing) so we only query on complete dates. */
function validDate(v: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
  const y = Number(v.slice(0, 4));
  return y >= 1900 && y <= 2100 ? v : "";
}

/** Calculate full weeks elapsed since a YYYY-MM-DD date string. Returns -1 if invalid. */
function weeksOnPlacement(startDate: string): number {
  if (!startDate) return -1;
  const start = new Date(startDate);
  if (isNaN(start.getTime())) return -1;
  const msPerWeek = 7 * 24 * 60 * 60 * 1000;
  return Math.floor((Date.now() - start.getTime()) / msPerWeek);
}

export default function Placements() {
  const { user } = useAuth();
  const { hasPermission, isAdmin, isSuperAdmin } = usePermissions();
  const canView = hasPermission("placements:view");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canCreate = hasPermission("placements:create");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const deletePlacements = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api.delete(`/placements/${id}`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      setSelectedIds(new Set());
      setDeleteTarget(null);
      setDeleteError("");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete placement"),
  });

  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("search") || "");
  const [filterStatus, setFilterStatus] = useState(() => searchParams.get("status") || "all");
  const [filterStaff, setFilterStaff] = useState(() => searchParams.get("staff_id") || "");
  const [filterEmployer, setFilterEmployer] = useState("");
  const [filterProvider, setFilterProvider] = useState("");
  const [from, setFrom] = useState(() => searchParams.get("from") || "");
  const [to, setTo] = useState(() => searchParams.get("to") || "");
  const [overdueWelfare, setOverdueWelfare] = useState(
    () => searchParams.get("overdue_welfare") === "true" || searchParams.get("overdue_welfare") === "1"
  );
  const [page, setPage]       = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [exporting, setExporting] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [invoicingPlacement, setInvoicingPlacement] = useState<Placement | null>(null);
  const [createForm, setCreateForm] = useState<CreateForm>({
    candidate_id: "", job_id: "", employer_id: "", start_date: "", notes: "", application_id: "",
  });
  const [createError, setCreateError] = useState("");

  const PER_PAGE  = perPage;
  const validFrom = validDate(from);
  const validTo   = validDate(to);
  const hasActiveFilters = Boolean(searchQuery.trim() || filterStatus !== "all" || filterStaff || from || to || filterEmployer || filterProvider || overdueWelfare);

  const params = new URLSearchParams({
    page: String(page), limit: String(PER_PAGE),
    ...(searchQuery.trim() && { search: searchQuery.trim() }),
    ...(filterStatus !== "all" && { employment_status: filterStatus }),
    ...(filterStaff && { staff_id: filterStaff }),
    ...(filterEmployer && { employer_id: filterEmployer }),
    ...(filterProvider && { provider_id: filterProvider }),
    ...(validFrom && { from: validFrom }),
    ...(validTo && { to: validTo }),
    ...(overdueWelfare && { overdue_welfare: "true" }),
  });

  const { data: placementsData, isLoading } = useQuery({
    queryKey: ["placements", searchQuery, filterStatus, filterStaff, filterEmployer, filterProvider, validFrom, validTo, overdueWelfare, page, PER_PAGE],
    queryFn: () => api.list<Placement>(`/placements?${params}`),
    enabled: canView,
  });

  const { data: usersList = [] } = useQuery<UserRecord[]>({
    queryKey: ["users-staff-placements"],
    queryFn: () => api.get("/users"),
    enabled: canView,
  });
  const staffMembers = useMemo(
    () => usersList.filter((u) => u.role !== "provider").sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    [usersList]
  );

  async function handleExportExcel() {
    setExporting(true);
    try {
      const expParams = new URLSearchParams({
        page: "1", limit: "1000",
        ...(searchQuery.trim() && { search: searchQuery.trim() }),
        ...(filterStatus !== "all" && { employment_status: filterStatus }),
        ...(filterStaff && { staff_id: filterStaff }),
        ...(filterEmployer && { employer_id: filterEmployer }),
        ...(filterProvider && { provider_id: filterProvider }),
        ...(validFrom && { from: validFrom }),
        ...(validTo && { to: validTo }),
      });
      const res = await api.list<Placement>(`/placements?${expParams}`);
      exportToExcel(
        res.data ?? [],
        [
          { header: "SR #", accessor: (p) => p.candidate_sr_no || "" },
          { header: "Candidate", accessor: (p) => formatName(p.candidate_name) },
          { header: "Employment Status", accessor: (p) => p.employment_status || "Placed" },
          { header: "Job", accessor: (p) => p.job_title || "" },
          { header: "Employer", accessor: (p) => p.employer_name || "" },
          { header: "Provider", accessor: (p) => p.provider_name || "" },
          { header: "Staff", accessor: (p) => p.staff_name || "" },
          { header: "Start Date", accessor: (p) => p.start_date ? fmtDate(p.start_date) : "" },
          { header: "End Date", accessor: (p) => p.end_date ? fmtDate(p.end_date) : "" },
          { header: "Confirmed", accessor: (p) => p.confirmed_by_employer ? "Yes" : "Pending" },
          { header: "Wage Subsidy Status", accessor: (p) => computeWageSubsidyDisplay({ wage_subsidy: (p as any).wage_subsidy, wagesub_status: p.wagesub_status, start_date: p.start_date }).label },
        ],
        "WorkVision_Placements",
        "Placements"
      );
    } finally {
      setExporting(false);
    }
  }

  const { data: candidatesResult } = useQuery({
    queryKey: ["candidates-select"],
    queryFn: () => api.list<Candidate>("/candidates?limit=100"),
  });
  const candidates = candidatesResult?.data ?? [];

  const { data: employersResult } = useQuery({
    queryKey: ["employers-select"],
    queryFn: () => api.list<Employer>("/employers?limit=100"),
  });
  const employers = employersResult?.data ?? [];

  const { data: providersResult } = useQuery({
    queryKey: ["providers-select"],
    queryFn: () => api.list<Provider>("/providers?limit=200"),
  });
  const providers = providersResult?.data ?? [];

  const { data: candidateAppsResult } = useQuery({
    queryKey: ["applications-for-candidate", createForm.candidate_id],
    queryFn: () => api.list<Application>(`/applications?candidate_id=${createForm.candidate_id}`),
    enabled: !!createForm.candidate_id,
  });
  const candidateApplications = candidateAppsResult?.data ?? [];
  const selectedApp = candidateApplications.find((a) => a.id === createForm.application_id);

  const createPlacement = useMutation({
    mutationFn: (body: CreateForm) => api.post<Placement>("/placements", body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      setShowCreate(false);
      navigate(`/placements/${data.id}`);
    },
    onError: (err: Error) => setCreateError(err.message),
  });

  const sendConfirmation = useMutation({
    mutationFn: (id: string) => api.post(`/placements/${id}/send-confirmation`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["placements"] }),
  });

  const updateWagesubStatus = useMutation({
    mutationFn: ({ id, wagesub_status }: { id: string; wagesub_status: string }) =>
      api.patch(`/placements/${id}`, { wagesub_status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["placements"] }),
  });

  const placements      = placementsData?.data ?? [];
  const placementTotal  = placementsData?.meta?.total ?? 0;
  const placementPages  = Math.max(1, Math.ceil(placementTotal / PER_PAGE));

  type PlacementSortField =
    | "candidate_sr_no"
    | "candidate_name"
    | "job_title"
    | "employer_name"
    | "provider_name"
    | "staff_name"
    | "start_date"
    | "wagesub_status";

  const [sortField, setSortField] = useState<PlacementSortField>("start_date");
  const [sortDir, setSortDir]     = useState<"asc" | "desc">("desc");

  function handleSort(field: PlacementSortField) {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "start_date" ? "desc" : "asc");
    }
  }

  const sortedPlacements = useMemo(() => {
    return [...placements].sort((a, b) => {
      let valA: any = a[sortField as keyof Placement];
      let valB: any = b[sortField as keyof Placement];

      if (valA == null && valB == null) return 0;
      if (valA == null) return 1;
      if (valB == null) return -1;

      if (typeof valA === "string" && typeof valB === "string") {
        const cmp = valA.localeCompare(valB, undefined, { sensitivity: "base", numeric: true });
        return sortDir === "asc" ? cmp : -cmp;
      }

      if (valA < valB) return sortDir === "asc" ? -1 : 1;
      if (valA > valB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [placements, sortField, sortDir]);

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!createForm.candidate_id || !createForm.application_id || !createForm.start_date) {
      setCreateError("Candidate, Application, and Start Date are required.");
      return;
    }
    if (selectedApp?.applied_at) {
      const startIso = toYYYYMMDD(createForm.start_date);
      const appIso = toYYYYMMDD(selectedApp.applied_at);
      if (startIso && appIso && startIso < appIso) {
        setCreateError(
          `Placement start date (${fmtDate(createForm.start_date)}) cannot be earlier than application date (${fmtDate(selectedApp.applied_at)}).`
        );
        return;
      }
    }
    setCreateError("");
    createPlacement.mutate(createForm);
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
            You do not have permission to view placements. Please contact your system administrator if you require access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-2.5 sm:p-3 flex flex-col overflow-hidden">
      <div className="w-full max-w-7xl xl:max-w-[1440px] mx-auto h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-3 sm:p-4 flex flex-col min-h-0 overflow-hidden gap-2">
        <div className="flex-none space-y-2">
          {/* Row 1: Compact Title + Status Pills + Actions */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                Placements
                <span className="ml-1.5 text-sm font-normal text-slate-400">({placementTotal})</span>
              </h1>
              <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5">
                {[
                  { value: "all", label: "All" },
                  { value: "placed", label: "Placed" },
                  { value: "resigned", label: "Resigned" },
                  { value: "terminated", label: "Terminated" },
                ].map((st) => (
                  <button
                    key={st.value}
                    type="button"
                    onClick={() => { setFilterStatus(st.value); setPage(1); }}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                      filterStatus === st.value
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => { setOverdueWelfare((v) => !v); setPage(1); }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                  overdueWelfare
                    ? "bg-amber-100 text-amber-800 border-amber-300 shadow-xs"
                    : "bg-white text-slate-600 border-slate-200 hover:border-amber-300 hover:text-amber-700"
                }`}
              >
                Overdue Welfare
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exporting}
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 text-xs font-medium disabled:opacity-50"
              >
                <Download size={13} /> {exporting ? "Exporting..." : "Export Excel"}
              </button>
              {isSuperAdmin && selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError("");
                    setDeleteTarget({
                      ids: Array.from(selectedIds),
                      label: `${selectedIds.size} selected placement${selectedIds.size > 1 ? "s" : ""}`,
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700 text-xs font-medium"
                >
                  <Trash2 size={13} /> Delete Selected ({selectedIds.size})
                </button>
              )}
              {canCreate && (
                <button onClick={() => setShowCreate(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] text-xs font-medium">
                  <Plus size={14} /> New Placement
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Compact Filters + Per Page + Pagination */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-44 sm:w-52">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                placeholder="Search candidate, SR #, job..."
                className="w-full pl-8 pr-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
              />
            </div>
            <select
              value={filterStaff}
              onChange={(e) => { setFilterStaff(e.target.value); setPage(1); }}
              aria-label="Filter by staff"
              className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
            >
              <option value="">All Staff</option>
              {staffMembers.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-2 py-1">
              <span className="text-[11px] text-slate-400">From</span>
              <input value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }}
                type="date" aria-label="Start date from"
                className="text-xs text-slate-700 bg-transparent focus:outline-none" />
            </div>
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-2 py-1">
              <span className="text-[11px] text-slate-400">To</span>
              <input value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }}
                type="date" aria-label="Start date to"
                className="text-xs text-slate-700 bg-transparent focus:outline-none" />
            </div>
            <SearchableSelect
              options={employers.map((e) => ({ value: e.id, label: e.name }))}
              value={filterEmployer}
              onChange={(v) => { setFilterEmployer(v); setPage(1); }}
              allLabel="All Employers"
              placeholder="Search employer..."
            />
            <SearchableSelect
              options={providers.map((p) => ({ value: p.id, label: p.name }))}
              value={filterProvider}
              onChange={(v) => { setFilterProvider(v); setPage(1); }}
              allLabel="All Providers"
              placeholder="Search provider..."
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => { setSearchQuery(""); setFilterStatus("all"); setFilterStaff(""); setFrom(""); setTo(""); setFilterEmployer(""); setFilterProvider(""); setOverdueWelfare(false); setPage(1); }}
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
              >
                <X size={12} /> Clear
              </button>
            )}
            <div className="ml-auto flex items-center gap-2">
              <select
                value={perPage}
                onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
                aria-label="Rows per page"
                className="border border-slate-200 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e] bg-white"
              >
                {[20, 50, 100].map((n) => (
                  <option key={n} value={n}>{n}/page</option>
                ))}
              </select>
              <div className="scale-90 origin-right">
                <Pagination page={page} totalPages={placementPages} total={placementTotal}
                  perPage={PER_PAGE} onChange={(p) => { setPage(p); }} label="placements" />
              </div>
            </div>
          </div>
        </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 sticky-table-container flex-1 min-h-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b select-none">
            <tr>
              {isSuperAdmin && (
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={sortedPlacements.length > 0 && sortedPlacements.every((p) => selectedIds.has(p.id))}
                    onChange={() => {
                      const allChecked = sortedPlacements.length > 0 && sortedPlacements.every((p) => selectedIds.has(p.id));
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        sortedPlacements.forEach((p) => (allChecked ? next.delete(p.id) : next.add(p.id)));
                        return next;
                      });
                    }}
                    aria-label="Select all placements"
                    className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                  />
                </th>
              )}
              <th
                onClick={() => handleSort("candidate_sr_no")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors w-[105px] min-w-[105px] whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="whitespace-nowrap">SR #</span>
                  {sortField === "candidate_sr_no" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("candidate_name")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Candidate</span>
                  {sortField === "candidate_name" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("job_title")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Job</span>
                  {sortField === "job_title" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("employer_name")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Employer</span>
                  {sortField === "employer_name" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("provider_name")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Provider</span>
                  {sortField === "provider_name" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("staff_name")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Staff</span>
                  {sortField === "staff_name" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort("start_date")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Start Date</span>
                  {sortField === "start_date" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Weeks</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Confirmed</th>
              <th
                onClick={() => handleSort("wagesub_status")}
                className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span>Wage Subsidy Status</span>
                  {sortField === "wagesub_status" ? (
                    sortDir === "asc" ? <ArrowUp size={13} className="text-[#e88e2e]" /> : <ArrowDown size={13} className="text-[#e88e2e]" />
                  ) : (
                    <ArrowUpDown size={12} className="text-slate-400 opacity-60" />
                  )}
                </div>
              </th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={isSuperAdmin ? 12 : 11} className="px-4 py-8 text-center text-slate-400">Loading...</td></tr>
            ) : sortedPlacements.length === 0 ? (
              <tr><td colSpan={isSuperAdmin ? 12 : 11} className="px-4 py-8 text-center text-slate-400">No placements found.</td></tr>
            ) : (
              sortedPlacements.map((p) => {
                const wsDisplay = computeWageSubsidyDisplay({
                  wage_subsidy: (p as any).wage_subsidy,
                  wagesub_status: p.wagesub_status,
                  start_date: p.start_date,
                });
                return (
                  <tr key={p.id} className="hover:bg-slate-50 transition">
                    {isSuperAdmin && (
                      <td className="px-3 py-3 w-10">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(p.id)}
                          onChange={() => {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              next.has(p.id) ? next.delete(p.id) : next.add(p.id);
                              return next;
                            });
                          }}
                          aria-label={`Select placement for ${p.candidate_name}`}
                          className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 w-[105px] min-w-[105px] whitespace-nowrap">
                      {p.candidate_sr_no ? (
                        <span className="inline-flex items-center bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-xs font-mono font-semibold text-slate-700 whitespace-nowrap select-none">
                          {p.candidate_sr_no}
                        </span>
                      ) : (
                        <span className="text-slate-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div>
                        <Link
                          to={`/candidates/${p.candidate_id}`}
                          className="font-semibold text-slate-900 hover:text-[#e88e2e] hover:underline"
                        >
                          {formatName(p.candidate_name)}
                        </Link>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          {p.employment_status && p.employment_status !== "active" && (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full capitalize ${
                              p.employment_status === "terminated" ? "bg-red-100 text-red-700" :
                              p.employment_status === "resigned"   ? "bg-orange-100 text-orange-700" :
                              p.employment_status === "completed"  ? "bg-blue-100 text-blue-700" :
                              "bg-slate-100 text-slate-600"
                            }`}>
                              {p.employment_status}
                            </span>
                          )}
                          {p.candidate_work_status && (
                            <span className="text-xs text-purple-600">{p.candidate_work_status.replace("_", " ")}</span>
                          )}
                        </div>
                        {wsDisplay.showEligibleBadge && (
                          <span className="text-[10px] text-emerald-600 font-medium block">
                            Wage Sub Eligible {(p as any).wage_subsidy_amount ? `($${Number((p as any).wage_subsidy_amount).toLocaleString()})` : ""}
                          </span>
                        )}
                        {!wsDisplay.showEligibleBadge && wsDisplay.sublabel && (
                          <span className="text-[10px] text-red-500 font-medium block">
                            {wsDisplay.sublabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{p.job_title}</td>
                    <td className="px-4 py-3 text-slate-600">{p.employer_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{p.provider_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{p.staff_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                      {fmtDate(p.start_date)}
                    </td>
                    <td className="px-4 py-3">
                      {(() => {
                        const wks = weeksOnPlacement(p.start_date);
                        if (wks < 0) return <span className="text-slate-300 text-xs">—</span>;
                        if (wks < 26) return (
                          <span className="inline-flex flex-col gap-0.5">
                            <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-orange-100 text-orange-700 border border-orange-200">
                              {wks} wk{wks !== 1 ? "s" : ""}
                            </span>
                            <span className="text-[10px] text-orange-500 font-medium">Check status</span>
                          </span>
                        );
                        return (
                          <span className="inline-flex flex-col gap-0.5">
                            <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-green-100 text-green-700 border border-green-200">
                              {wks} wks
                            </span>
                            <span className="text-[10px] text-green-600 font-medium">✓ 26wk+</span>
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3">
                      {p.confirmed_by_employer
                        ? <CheckCircle size={15} className="text-green-600" />
                        : <span className="text-xs text-slate-400">Pending</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold border ${wsDisplay.badgeClass}`}>
                        {wsDisplay.label}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 justify-end">
                        <Link to={`/placements/${p.id}`}
                          className="text-xs text-slate-600 border border-slate-200 rounded px-2.5 py-1 hover:bg-slate-50 whitespace-nowrap font-medium">Placement Info</Link>
                        {isAdmin && (
                          <button
                            onClick={() => setInvoicingPlacement(p)}
                            title="Generate Invoice for Placement"
                            className="flex items-center gap-1 text-xs text-slate-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 hover:bg-amber-100 font-medium transition-colors">
                            <FileText size={11} className="text-[#e88e2e]" /> Invoice
                          </button>
                        )}
                        {isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError("");
                              setDeleteTarget({ ids: [p.id], label: `placement for "${formatName(p.candidate_name)}"` });
                            }}
                            title="Delete placement (Super Admin)"
                            className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {invoicingPlacement && (
        <GeneratePlacementInvoiceModal
          placement={invoicingPlacement}
          onClose={() => setInvoicingPlacement(null)}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["placements"] });
            setInvoicingPlacement(null);
          }}
        />
      )}

      <DeleteConfirmDialog
        open={!!deleteTarget}
        itemLabel={deleteTarget?.label ?? ""}
        isPending={deletePlacements.isPending}
        error={deleteError}
        onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => { if (deleteTarget) deletePlacements.mutate(deleteTarget.ids); }}
      />

      {/* Create Placement Dialog */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">New Placement</h2>
            {createError && (
              <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2 mb-3">{createError}</p>
            )}
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Candidate *</label>
                <select value={createForm.candidate_id}
                  onChange={(e) => {
                    setCreateError("");
                    setCreateForm((f) => ({ ...f, candidate_id: e.target.value, application_id: "", job_id: "" }));
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400">
                  <option value="">Select candidate...</option>
                  {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Application *</label>
                <select value={createForm.application_id}
                  disabled={!createForm.candidate_id}
                  onChange={(e) => {
                    setCreateError("");
                    const app = candidateApplications.find((a) => a.id === e.target.value);
                    setCreateForm((f) => ({ ...f, application_id: e.target.value, job_id: app?.job_id ?? f.job_id }));
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:bg-slate-50 disabled:text-slate-400">
                  <option value="">{createForm.candidate_id ? "Select application..." : "Select a candidate first"}</option>
                  {candidateApplications.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.job_title} — {stageLabel(a.stage)} {a.applied_at ? `(Applied: ${fmtDate(a.applied_at)})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employer</label>
                <select value={createForm.employer_id}
                  onChange={(e) => setCreateForm((f) => ({ ...f, employer_id: e.target.value }))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400">
                  <option value="">No employer</option>
                  {employers.filter((e) => e.is_active !== false).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-600">Start Date *</label>
                  {selectedApp?.applied_at && (
                    <span className="text-[11px] text-slate-500 font-normal">
                      Applied: {fmtDate(selectedApp.applied_at)}
                    </span>
                  )}
                </div>
                <input
                  type="date"
                  min={toYYYYMMDD(selectedApp?.applied_at) || undefined}
                  value={createForm.start_date}
                  onChange={(e) => {
                    setCreateError("");
                    setCreateForm((f) => ({ ...f, start_date: e.target.value }));
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
                />
                {selectedApp?.applied_at && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Must be on or after application date ({fmtDate(selectedApp.applied_at)})
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Wage Sub Process Status</label>
                <select
                  value={createForm.wagesub_status ?? "pending"}
                  onChange={(e) => setCreateForm((f) => ({ ...f, wagesub_status: e.target.value }))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                >
                  <option value="pending">Pending</option>
                  <option value="agreement_signed">Agreement Signed</option>
                  <option value="in_progress">In Progress</option>
                  <option value="claimed">Claimed</option>
                  <option value="paid">Paid</option>
                  <option value="not_applicable">N/A / Not Eligible</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
                <textarea value={createForm.notes} rows={2}
                  onChange={(e) => setCreateForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button type="button" onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm text-slate-600 border rounded-lg hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={createPlacement.isPending}
                  className="px-4 py-2 text-sm bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] disabled:opacity-50">
                  {createPlacement.isPending ? "Creating..." : "Create Placement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

export function GeneratePlacementInvoiceModal({
  placement,
  onClose,
  onSuccess,
}: {
  placement: Placement;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [unitPrice, setUnitPrice] = useState<string>("500");
  const [quantity, setQuantity]   = useState<string>("1");
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState<string | null>(null);

  async function handleGenerate() {
    if (!unitPrice) { setError("Unit price is required."); return; }
    setSaving(true);
    setError(null);
    try {
      await api.post("/xero/invoices", {
        placement_id: placement.id,
        unit_price: Number(unitPrice),
        quantity: Number(quantity || 1),
      });
      onSuccess();
      onClose();
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || "Failed to generate invoice");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6 border border-slate-100 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-semibold text-slate-900 text-base">Generate Placement Invoice</h3>
            <p className="text-xs text-slate-400 mt-0.5">{placement.candidate_name} → {placement.job_title}</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100">
            <X size={16} />
          </button>
        </div>

        {error && (
          <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
            {error}
          </div>
        )}

        <div className="space-y-3 text-sm text-slate-600">
          <div className="bg-slate-50 rounded-xl p-3 space-y-1 text-xs">
            <div className="flex justify-between"><span className="text-slate-400">Employer:</span> <span className="font-medium text-slate-800">{placement.employer_name || "—"}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Provider:</span> <span className="font-medium text-slate-800">{placement.provider_name || "—"}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Start Date:</span> <span className="font-medium text-slate-800">{fmtDate(placement.start_date)}</span></div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Unit Price (AUD) *</label>
              <input
                type="number"
                step="0.01"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="500.00"
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Quantity</label>
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
              />
            </div>
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-3 border-t border-slate-100">
          <button onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl">
            Cancel
          </button>
          <button
            onClick={handleGenerate}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold bg-[#e88e2e] text-white rounded-xl hover:bg-[#d07d20] disabled:opacity-50"
          >
            {saving ? "Generating..." : "Generate Invoice"}
          </button>
        </div>
      </div>
    </div>
  );
}
