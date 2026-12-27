import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Plus, Building2, MapPin, Briefcase, ChevronRight, Users,
  ChevronLeft, ChevronsLeft, ChevronsRight, Send, CheckSquare, Square, Lock, Trash2, Search, Download
} from "lucide-react";
import { api } from "../lib/api";
import { exportToExcel } from "../lib/excelExport";
import type { Job } from "../types";
import CreateJobDialog from "../components/CreateJobDialog";
import BroadcastMultiModal from "../components/BroadcastMultiModal";
import { usePermissions } from "../hooks/usePermissions";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";

const PER_PAGE = 10;

const STATUS_STYLE: Record<string, string> = {
  draft:     "bg-slate-100 text-slate-600",
  published: "bg-green-100 text-green-700",
  closed:    "bg-red-100 text-red-600",
  archived:  "bg-amber-100 text-amber-700",
};

const STATUS_LABEL: Record<string, string> = {
  draft:     "Draft",
  published: "Open",
  closed:    "Closed",
  archived:  "Archived",
};

const WORK_TYPE_LABEL: Record<string, string> = {
  full_time:  "Full-time",
  part_time:  "Part-time",
  casual:     "Casual",
  contract:   "Contract",
  temporary:  "Temporary",
};

function ComplianceTag({ label, value }: { label: string; value?: string }) {
  if (!value || value === "") return null;
  const yes = value === "yes";
  return (
    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border font-medium
      ${yes ? "border-green-200 text-green-700 bg-green-50" : "border-slate-200 text-slate-400 bg-slate-50"}`}>
      {label} {yes ? "✓" : "✗"}
    </span>
  );
}

// ── Pagination component ──────────────────────────────────────────────────────
function Pagination({
  page, totalPages, total, perPage, onChange,
}: {
  page: number; totalPages: number; total: number; perPage: number; onChange: (p: number) => void;
}) {
  // Always render so the user can see the total count and the paging controls
  // if (totalPages <= 1) return null;

  const from = total === 0 ? 0 : (page - 1) * perPage + 1;
  const to   = Math.min(page * perPage, total);

  // Build page number array with ellipsis
  function pageNumbers(): (number | "...")[] {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const pages: (number | "...")[] = [];
    if (page <= 4) {
      pages.push(1, 2, 3, 4, 5, "...", totalPages);
    } else if (page >= totalPages - 3) {
      pages.push(1, "...", totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
    } else {
      pages.push(1, "...", page - 1, page, page + 1, "...", totalPages);
    }
    return pages;
  }

  const btnBase = "flex items-center justify-center w-9 h-9 rounded-lg text-sm font-medium transition-all";
  const btnActive = `${btnBase} bg-[#e88e2e] text-white shadow-sm`;
  const btnNormal = `${btnBase} border border-slate-200 text-slate-600 hover:border-[#e88e2e] hover:text-[#e88e2e] bg-white`;
  const btnDisabled = `${btnBase} border border-slate-100 text-slate-300 cursor-not-allowed bg-white`;
  const btnIcon = `${btnBase} border border-slate-200 text-slate-500 hover:border-[#e88e2e] hover:text-[#e88e2e] bg-white`;

  return (
    <div className="flex items-center justify-between py-3">
      {/* Count info */}
      <p className="text-sm text-slate-500">
        Showing <span className="font-medium text-slate-700">{from}–{to}</span> of{" "}
        <span className="font-medium text-slate-700">{total}</span> vacancies
      </p>

      {/* Controls */}
      <div className="flex items-center gap-1">
        {/* First */}
        <button onClick={() => onChange(1)} disabled={page === 1}
          className={page === 1 ? btnDisabled : btnIcon} title="First page">
          <ChevronsLeft size={15} />
        </button>

        {/* Prev */}
        <button onClick={() => onChange(page - 1)} disabled={page === 1}
          className={page === 1 ? btnDisabled : btnIcon} title="Previous page">
          <ChevronLeft size={15} />
        </button>

        {/* Page numbers */}
        <div className="flex items-center gap-1 mx-1">
          {pageNumbers().map((p, i) =>
            p === "..." ? (
              <span key={`ellipsis-${i}`} className="w-9 h-9 flex items-center justify-center text-slate-400 text-sm">
                ···
              </span>
            ) : (
              <button key={p} onClick={() => onChange(p as number)}
                className={page === p ? btnActive : btnNormal}>
                {p}
              </button>
            )
          )}
        </div>

        {/* Next */}
        <button onClick={() => onChange(page + 1)} disabled={page === totalPages}
          className={page === totalPages ? btnDisabled : btnIcon} title="Next page">
          <ChevronRight size={15} />
        </button>

        {/* Last */}
        <button onClick={() => onChange(totalPages)} disabled={page === totalPages}
          className={page === totalPages ? btnDisabled : btnIcon} title="Last page">
          <ChevronsRight size={15} />
        </button>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Jobs() {
  const { hasPermission, isSuperAdmin } = usePermissions();
  const queryClient = useQueryClient();
  const canView = hasPermission("jobs:view");
  const [searchParams] = useSearchParams();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [stateFilter, setStateFilter] = useState(() => searchParams.get("state") || "all");
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get("status") || "active");
  const [industryFilter, setIndustryFilter] = useState(() => searchParams.get("industry") || "");
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("search") || "");
  const [exporting, setExporting] = useState(false);
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(new Set());
  const [multiBroadcastOpen, setMultiBroadcastOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const { data: industriesData } = useQuery({
    queryKey: ["master-industries"],
    queryFn: () => api.get<{ id: string; name: string }[]>("/master/industries"),
    enabled: canView,
  });
  const industries = Array.isArray(industriesData) ? industriesData : [];

  function buildJobsQuery(limitNum: number, pageNum: number) {
    const qs = new URLSearchParams({ page: String(pageNum), limit: String(limitNum) });
    if (statusFilter && statusFilter !== "all") qs.set("status", statusFilter);
    if (stateFilter && stateFilter !== "all") qs.set("state", stateFilter);
    if (industryFilter) qs.set("industry", industryFilter);
    if (searchQuery.trim()) qs.set("search", searchQuery.trim());
    return `/jobs?${qs.toString()}`;
  }

  async function handleExportExcel() {
    setExporting(true);
    try {
      const res = await api.list<Job>(buildJobsQuery(1000, 1));
      exportToExcel(
        res.data ?? [],
        [
          { header: "Vacancy #", accessor: (j) => j.job_number ? `VAC-${String(j.job_number).padStart(3, "0")}` : "" },
          { header: "Title", accessor: (j) => j.title },
          { header: "Employer", accessor: (j) => j.employer_name || "" },
          { header: "Industry", accessor: (j) => j.industry || "" },
          { header: "Location", accessor: (j) => j.work_location || [j.city, j.state].filter(Boolean).join(", ") },
          { header: "Work Type", accessor: (j) => j.vacancy_type ? (WORK_TYPE_LABEL[j.vacancy_type] ?? j.vacancy_type) : "" },
          { header: "Pay Rate", accessor: (j) => formatPayRate(j) || "" },
          { header: "Positions", accessor: (j) => j.positions_count ?? 1 },
          { header: "Applicants", accessor: (j) => j.application_count ?? 0 },
          { header: "Status", accessor: (j) => STATUS_LABEL[j.status] ?? j.status },
        ],
        "WorkVision_Vacancies",
        "Vacancies"
      );
    } finally {
      setExporting(false);
    }
  }

  const deleteJobs = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api.delete(`/jobs/${id}`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
      setSelectedJobIds(new Set());
      setDeleteTarget(null);
      setDeleteError("");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete vacancy"),
  });

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["jobs", page, stateFilter, statusFilter, industryFilter, searchQuery],
    queryFn:  () => api.list<Job>(buildJobsQuery(PER_PAGE, page)),
    enabled:  canView,
  });
  
  const jobs = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  function formatPayRate(job: Job) {
    if (job.pay_rate_type === "award_wage") {
      if (!job.pay_rate || String(job.pay_rate).trim().toLowerCase() === "award wage") return "Award Wage";
      return String(job.pay_rate).toLowerCase().includes("award") ? String(job.pay_rate) : `Award Wage (${job.pay_rate})`;
    }
    if (!job.pay_rate) return null;
    const str = String(job.pay_rate).trim();
    if (!str) return null;
    const suffix = job.pay_rate_type === "annual" ? "/yr" : "/hr";
    const num = Number(str);
    if (!isNaN(num)) {
      return `$${num.toLocaleString()}${suffix}`;
    }
    if (str.toLowerCase().includes("award")) {
      return str;
    }
    return str.startsWith("$") ? `${str}${suffix}` : `$${str}${suffix}`;
  }

  const totalPages  = Math.max(1, Math.ceil(total / PER_PAGE));
  const safePage    = Math.min(page, totalPages);
  const paged       = jobs; // Backend already paginated

  const allPageSelected  = paged.length > 0 && paged.every((j) => selectedJobIds.has(j.id));
  const somePageSelected = paged.some((j) => selectedJobIds.has(j.id));

  const toggleAllPage = () => {
    if (allPageSelected) {
      setSelectedJobIds((prev) => {
        const next = new Set(prev);
        paged.forEach((j) => next.delete(j.id));
        return next;
      });
    } else {
      setSelectedJobIds((prev) => {
        const next = new Set(prev);
        paged.forEach((j) => next.add(j.id));
        return next;
      });
    }
  };

  const toggleJob = (id: string) => {
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const selectedJobs = jobs.filter((j) => selectedJobIds.has(j.id));

  function goTo(p: number) {
    setPage(Math.max(1, Math.min(p, totalPages)));
    window.scrollTo({ top: 0, behavior: "smooth" });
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
            You do not have permission to view vacancies. Please contact your system administrator if you require access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-3 sm:p-4 flex flex-col overflow-hidden">
      <div className="w-full max-w-7xl mx-auto h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-4 sm:p-5 flex flex-col min-h-0 overflow-hidden gap-3">
        <div className="flex-none space-y-3">
        {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">Vacancies</h1>
          {selectedJobIds.size > 0 && (
            <p className="text-xs text-slate-500 mt-1">
              <strong className="text-slate-800">{selectedJobIds.size}</strong> vacanc{selectedJobIds.size !== 1 ? "ies" : "y"} selected
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          >
            <Download size={14} /> {exporting ? "Exporting..." : "Export Excel"}
          </button>
          {/* Broadcast to Providers Button (Blue/Dark) */}
          <button
            onClick={() => setMultiBroadcastOpen(true)}
            disabled={selectedJobIds.size === 0}
            className="flex items-center gap-2 bg-[#0f172a] hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-sm font-semibold transition-all shadow-sm"
            title={selectedJobIds.size === 0 ? "Select at least 1 vacancy using checkboxes below" : "Broadcast selected vacancies to providers"}
          >
            <Send size={15} className="text-[#e88e2e]" />
            Broadcast to Providers {selectedJobIds.size > 0 ? `(${selectedJobIds.size})` : ""}
          </button>
          {isSuperAdmin && selectedJobIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                setDeleteError("");
                setDeleteTarget({
                  ids: Array.from(selectedJobIds),
                  label: `${selectedJobIds.size} selected vacanc${selectedJobIds.size > 1 ? "ies" : "y"}`,
                });
              }}
              className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            >
              <Trash2 size={14} /> Delete Selected ({selectedJobIds.size})
            </button>
          )}
          {hasPermission("jobs:create") && (
            <button onClick={() => setDialogOpen(true)}
              className="flex items-center gap-2 bg-[#e88e2e] hover:bg-[#d07d20] text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
              <Plus size={16} /> Add Vacancy
            </button>
          )}
          {hasPermission("employers:create") && (
            <Link to="/employers/new"
              className="flex items-center gap-2 bg-[#e88e2e] hover:bg-[#d07d20] text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
              <Building2 size={16} /> Add Employer
            </Link>
          )}
        </div>
      </div>

      {/* Filters bar: State, Status (incl. Archived), Industry, Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5">
          {[
            { value: "all", label: "All States" },
            { value: "VIC", label: "VIC" },
            { value: "NSW", label: "NSW" },
          ].map((st) => (
            <button
              key={st.value}
              type="button"
              onClick={() => { setStateFilter(st.value); setPage(1); }}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition ${
                stateFilter === st.value
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {st.label}
            </button>
          ))}
          <select
            aria-label="Other AU states"
            value={["all", "VIC", "NSW"].includes(stateFilter) ? "" : stateFilter}
            onChange={(e) => { setStateFilter(e.target.value || "all"); setPage(1); }}
            className="text-xs text-slate-600 bg-transparent px-2 py-1 focus:outline-none border-l border-slate-200 ml-0.5"
          >
            <option value="">More…</option>
            <option value="QLD">QLD</option>
            <option value="WA">WA</option>
            <option value="SA">SA</option>
            <option value="TAS">TAS</option>
            <option value="ACT">ACT</option>
            <option value="NT">NT</option>
          </select>
        </div>

        <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5">
          {[
            { value: "active", label: "Active" },
            { value: "published", label: "Open" },
            { value: "draft", label: "Draft" },
            { value: "archived", label: "Archived" },
            { value: "all", label: "All" },
          ].map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => { setStatusFilter(tab.value); setPage(1); }}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition ${
                statusFilter === tab.value
                  ? "bg-[#e88e2e] text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          value={industryFilter}
          onChange={(e) => { setIndustryFilter(e.target.value); setPage(1); }}
          className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
        >
          <option value="">All Industries</option>
          {industries.map((ind) => (
            <option key={ind.id} value={ind.name}>{ind.name}</option>
          ))}
        </select>

        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
            placeholder="Search by VAC-#, title, industry, location, employer..."
            className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
          />
        </div>
      </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
      {isLoading ? (
        <p className="text-slate-500">Loading...</p>
      ) : jobs.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-slate-400 mb-4">No vacancies yet.</p>
          {hasPermission("jobs:create") && (
            <button onClick={() => setDialogOpen(true)} className="text-slate-600 hover:underline text-sm">
              Create your first vacancy
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Top toolbar: Select All on this page + Pagination */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={toggleAllPage}
              className="flex items-center gap-2.5 text-xs font-bold text-slate-700 hover:text-slate-900 transition-colors"
            >
              {allPageSelected ? (
                <CheckSquare size={17} className="text-[#e88e2e]" />
              ) : somePageSelected ? (
                <CheckSquare size={17} className="text-slate-400" />
              ) : (
                <Square size={17} className="text-slate-300" />
              )}
              {allPageSelected ? "Deselect All on Page" : "Select All on Page"}
              <span className="font-normal text-slate-400">({selectedJobIds.size} selected total)</span>
            </button>

            <Pagination page={safePage} totalPages={totalPages} total={total}
              perPage={PER_PAGE} onChange={goTo} />
          </div>

          {/* Vacancy cards with checkboxes */}
          <div className="grid gap-3 my-3">
            {paged.map((job) => {
              const payRate       = formatPayRate(job);
              const displayLoc    = job.work_location
                || (job.is_remote ? "Remote" : [job.city, job.state].filter(Boolean).join(", "));
              const displayType   = job.vacancy_type
                ? (WORK_TYPE_LABEL[job.vacancy_type] ?? job.vacancy_type)
                : null;
              const hasCompliance = job.police_check || job.drug_alcohol_test
                || job.wwc || job.car_required || job.wage_subsidy_required;
              const isSelected    = selectedJobIds.has(job.id);

              return (
                <div
                  key={job.id}
                  className={`bg-white rounded-xl shadow-sm hover:shadow-md transition-all border-l-4 flex overflow-hidden group ${
                    isSelected
                      ? "border-l-[#e88e2e] ring-2 ring-[#e88e2e]/20 bg-orange-50/10"
                      : "border-l-transparent hover:border-l-[#e88e2e]"
                  }`}
                >
                  {/* Selection Checkbox */}
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleJob(job.id);
                    }}
                    className="flex items-center justify-center px-4 cursor-pointer hover:bg-slate-50 border-r border-slate-100"
                    title={isSelected ? "Deselect vacancy" : "Select vacancy for broadcast"}
                  >
                    {isSelected ? (
                      <CheckSquare size={19} className="text-[#e88e2e]" />
                    ) : (
                      <Square size={19} className="text-slate-300 hover:text-slate-400 transition-colors" />
                    )}
                  </div>

                  {/* Vacancy Card Body (Clickable to detail page) */}
                  <Link to={`/jobs/${job.id}`} className="flex-1 p-5 block">
                    {/* Row 1: Vacancy # + Title + Status */}
                    <div className="flex items-start justify-between gap-4 mb-2">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        {job.job_number != null && (
                          <span className="inline-flex items-center bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-xs font-mono font-bold text-slate-700">
                            VAC-{String(job.job_number).padStart(3, "0")}
                          </span>
                        )}
                        <h2 className="font-semibold text-slate-900 text-lg tracking-tight group-hover:text-[#e88e2e] transition-colors">
                          {job.title}
                        </h2>
                      </div>
                      <span className={`text-xs px-2.5 py-1 rounded-full font-semibold flex-shrink-0 ${STATUS_STYLE[job.status] ?? "bg-slate-100 text-slate-600"}`}>
                        {STATUS_LABEL[job.status] ?? job.status}
                      </span>
                    </div>

                    {/* Row 2: Employer | Location | Work Type */}
                    <div className="flex flex-wrap items-center gap-4 text-sm text-slate-500 mb-3">
                      {job.employer_name && (
                        <span className="flex items-center gap-1.5">
                          <Building2 size={13} className="text-slate-400" />{job.employer_name}
                        </span>
                      )}
                      {displayLoc && (
                        <span className="flex items-center gap-1.5">
                          <MapPin size={13} className="text-slate-400" />{displayLoc}
                        </span>
                      )}
                      {displayType && (
                        <span className="flex items-center gap-1.5">
                          <Briefcase size={13} className="text-slate-400" />{displayType}
                        </span>
                      )}
                    </div>

                    {/* Row 3: Industry | Pay Rate | Positions | Applicants */}
                    <div className="flex flex-wrap items-center gap-3">
                      {job.industry && (
                        <span className="text-xs bg-blue-50 text-blue-700 border border-blue-100 px-2.5 py-1 rounded-full font-medium">
                          {job.industry}
                        </span>
                      )}
                      {payRate && (
                        <span className="text-sm font-semibold text-[#e88e2e]">{payRate}</span>
                      )}
                      {(job.positions_count ?? 0) > 0 && (
                        <span className="text-xs text-slate-500">
                          {job.positions_count} {job.positions_count === 1 ? "Position" : "Positions"}
                        </span>
                      )}
                      <span className="ml-auto flex items-center gap-1.5 text-sm text-slate-400">
                        <Users size={13} />
                        {job.application_count ?? 0} Applicants
                        <ChevronRight size={14} className="text-[#e88e2e] opacity-0 group-hover:opacity-100 transition-opacity" />
                      </span>
                    </div>

                    {/* Row 4: Compliance tags */}
                    {hasCompliance && (
                      <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-slate-100">
                        <ComplianceTag label="Police Check"  value={job.police_check} />
                        <ComplianceTag label="WWC"           value={job.wwc} />
                        <ComplianceTag label="Car"           value={job.car_required} />
                        <ComplianceTag label="Drug Test"     value={job.drug_alcohol_test} />
                        <ComplianceTag label="Wage Subsidy"  value={job.wage_subsidy_required} />
                      </div>
                    )}
                  </Link>
                  {isSuperAdmin && (
                    <div className="flex items-start p-3 pl-0">
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError("");
                          setDeleteTarget({ ids: [job.id], label: `vacancy "${job.title}"` });
                        }}
                        title="Delete vacancy (Super Admin)"
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom pagination */}
          <Pagination page={safePage} totalPages={totalPages} total={total}
            perPage={PER_PAGE} onChange={goTo} />
        </>
      )}
      </div>

      <CreateJobDialog isOpen={dialogOpen} onClose={() => setDialogOpen(false)} />

      {multiBroadcastOpen && selectedJobs.length > 0 && (
        <BroadcastMultiModal
          jobs={selectedJobs}
          onClose={() => setMultiBroadcastOpen(false)}
          onSuccess={() => {
            setSelectedJobIds(new Set());
            refetch();
          }}
        />
      )}

      <DeleteConfirmDialog
        open={!!deleteTarget}
        itemLabel={deleteTarget?.label ?? ""}
        isPending={deleteJobs.isPending}
        error={deleteError}
        onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => { if (deleteTarget) deleteJobs.mutate(deleteTarget.ids); }}
      />
      </div>
    </div>
  );
}
