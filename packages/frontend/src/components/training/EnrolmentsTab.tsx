import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Trash2, Download, Mail, Search, X } from "lucide-react";
import { exportToExcel } from "../../lib/excelExport";
import { TrainingReminderModal } from "./TrainingReminderModal";
import { useCandidateTrainingsList, useTrainingStats } from "../../hooks/useCandidateTrainings";
import { useTrainings } from "../../hooks/useTrainings";
import { api } from "../../lib/api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import DeleteConfirmDialog from "../DeleteConfirmDialog";
import type { CandidateTraining, TrainingStatus } from "../../types";
import type { PrefilterToEnrolments } from "../../pages/Training";
import { GenerateInvoiceDialog } from "./GenerateInvoiceDialog";
import { EnrolmentDialog } from "./EnrolmentDialog";
import { useXeroInvoicesForEnrolment } from "../../hooks/useXero";
import { usePermissions } from "../../hooks/usePermissions";
import Pagination from "../Pagination";
import { fmtDate, formatName } from "../../lib/utils";
import { CandidateBadge } from "../CandidateBadge";

const ALL_STATUSES: TrainingStatus[] = ["enrolled", "in_progress", "completed", "withdrawn", "failed"];

const STATUS_BADGE: Record<TrainingStatus, string> = {
  enrolled:    "border border-amber-400 text-amber-700 bg-amber-50",
  in_progress: "border border-blue-400 text-blue-700 bg-blue-50",
  completed:   "border border-green-500 text-green-700 bg-green-50",
  withdrawn:   "border border-orange-400 text-orange-700 bg-orange-50",
  failed:      "border border-red-400 text-red-700 bg-red-50",
};

const STATUS_TAB_ACTIVE: Record<TrainingStatus, string> = {
  enrolled:    "bg-amber-500 text-white border-amber-600 shadow-xs",
  in_progress: "bg-blue-600 text-white border-blue-700 shadow-xs",
  completed:   "bg-green-600 text-white border-green-700 shadow-xs",
  withdrawn:   "bg-orange-500 text-white border-orange-600 shadow-xs",
  failed:      "bg-red-600 text-white border-red-700 shadow-xs",
};

const STATUS_TAB_IDLE: Record<TrainingStatus, string> = {
  enrolled:    "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100",
  in_progress: "bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100",
  completed:   "bg-green-50 text-green-800 border-green-200 hover:bg-green-100",
  withdrawn:   "bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100",
  failed:      "bg-red-50 text-red-800 border-red-200 hover:bg-red-100",
};

interface ProviderOption { id: string; name: string }

export function EnrolmentsTab({
  prefilter,
  onPrefilterConsumed,
}: {
  prefilter?: PrefilterToEnrolments;
  onPrefilterConsumed: () => void;
}) {
  const { isSuperAdmin } = usePermissions();
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const deleteEnrolments = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api.delete(`/candidate-trainings/${id}`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate-trainings-list"] });
      queryClient.invalidateQueries({ queryKey: ["training-stats"] });
      setSelectedIds(new Set());
      setDeleteTarget(null);
      setDeleteError("");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete enrolment"),
  });

  // ─── Draft filter inputs + Applied filter state ───────────────
  const [statuses, setStatuses] = useState<TrainingStatus[]>([]);
  const [trainingId, setTrainingId] = useState<string>("");
  const [providerId, setProviderId] = useState<string>("");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [applied, setApplied] = useState({
    trainingId: "",
    providerId: "",
    dateFrom: "",
    dateTo: "",
    search: "",
  });
  const [page, setPage] = useState<number>(1);
  const [invoicingEnrolment, setInvoicingEnrolment] = useState<(CandidateTraining & { candidate_name: string }) | null>(null);
  const [editingEnrolment, setEditingEnrolment] = useState<CandidateTraining | null>(null);
  const [remindingEnrolment, setRemindingEnrolment] = useState<CandidateTraining | null>(null);

  // Apply prefilter from Cohort enrol "View enrolments" handoff
  useEffect(() => {
    if (!prefilter) return;
    const nextTraining = prefilter.training_id ?? "";
    const nextFrom = prefilter.date_from ?? "";
    if (prefilter.training_id) setTrainingId(nextTraining);
    if (prefilter.date_from)   setDateFrom(nextFrom);
    if (prefilter.status)      setStatuses(prefilter.status);
    setApplied((prev) => ({
      ...prev,
      ...(prefilter.training_id ? { trainingId: nextTraining } : {}),
      ...(prefilter.date_from ? { dateFrom: nextFrom } : {}),
    }));
    setPage(1);
    onPrefilterConsumed();
  }, [prefilter, onPrefilterConsumed]);

  function handleApplyFilters(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setApplied({
      trainingId,
      providerId,
      dateFrom,
      dateTo,
      search: search.trim(),
    });
    setPage(1);
  }

  // ─── Catalogue + provider options for the comboboxes ──────────
  const { data: catalogueResult } = useTrainings({ isActive: true, limit: 200 });
  const trainings = catalogueResult?.data ?? [];
  const priceByTrainingId = new Map(trainings.map((t) => [t.id, t.unit_price]));

  const { data: providersResult } = useQuery({
    queryKey: ["providers-select"],
    queryFn:  () => api.list<ProviderOption>("/providers?limit=200"),
  });
  const providers = providersResult?.data ?? [];

  // ─── Server queries ───────────────────────────────────────────
  const filters = useMemo(() => ({
    status: statuses.length ? statuses : undefined,
    training_id: applied.trainingId || undefined,
    provider_id: applied.providerId || undefined,
    date_from: applied.dateFrom || undefined,
    date_to: applied.dateTo || undefined,
    search: applied.search || undefined,
    page,
    limit: 25,
  }), [statuses, applied, page]);

  const { data: listResult, isLoading } = useCandidateTrainingsList(filters);
  const { data: stats } = useTrainingStats({
    training_id: filters.training_id,
    provider_id: filters.provider_id,
    date_from: filters.date_from,
    date_to: filters.date_to,
    search: filters.search,
  });
  const rows = listResult?.data ?? [];
  const total = listResult?.meta?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  function toggleStatus(s: TrainingStatus) {
    setPage(1);
    setStatuses((cur) => cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]);
  }

  function clearAll() {
    setStatuses([]); setTrainingId(""); setProviderId("");
    setDateFrom(""); setDateTo(""); setSearch("");
    setApplied({ trainingId: "", providerId: "", dateFrom: "", dateTo: "", search: "" });
    setPage(1);
  }

  const hasActiveFilters =
    Boolean(statuses.length || trainingId || providerId || dateFrom || dateTo || search.trim() ||
    applied.trainingId || applied.providerId || applied.dateFrom || applied.dateTo || applied.search);

  const totalAllStatuses =
    (stats?.enrolled ?? 0) +
    (stats?.in_progress ?? 0) +
    (stats?.completed ?? 0) +
    (stats?.withdrawn ?? 0) +
    (stats?.failed ?? 0);

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-2">
      {/* Filter bar */}
      <div className="flex-none bg-white rounded-xl shadow-sm p-3 space-y-2 border border-slate-200">
        {/* Unified Color-Coded Clickable Status Tabs with Live Counts */}
        <div className="flex flex-wrap gap-2 items-center">
          <button
            type="button"
            onClick={() => { setStatuses([]); setPage(1); }}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
              statuses.length === 0
                ? "bg-slate-800 text-white border-slate-900 shadow-xs"
                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
            }`}
          >
            All ({totalAllStatuses})
          </button>
          {ALL_STATUSES.map((s) => {
            const active = statuses.includes(s);
            const cnt = stats?.[s] ?? 0;
            return (
              <button
                key={s}
                type="button"
                onClick={() => toggleStatus(s)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors capitalize ${
                  active ? STATUS_TAB_ACTIVE[s] : STATUS_TAB_IDLE[s]
                }`}
              >
                {s.replace("_", " ")} ({cnt})
              </button>
            );
          })}
        </div>

        <form onSubmit={handleApplyFilters} className="flex flex-wrap items-center gap-2">
          <select
            value={trainingId}
            onChange={(e) => setTrainingId(e.target.value)}
            aria-label="Filter by course"
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30 min-w-[160px]"
          >
            <option value="">All courses</option>
            {trainings.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            aria-label="Filter by provider"
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30 min-w-[160px]"
          >
            <option value="">All providers</option>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
            <span className="text-[11px] font-medium text-slate-400">From</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Start date from"
              className="text-xs text-slate-700 bg-transparent focus:outline-none cursor-pointer"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
            <span className="text-[11px] font-medium text-slate-400">To</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Start date to"
              className="text-xs text-slate-700 bg-transparent focus:outline-none cursor-pointer"
            />
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search candidate name or SR #..."
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30 flex-1 min-w-[180px]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#e88e2e] hover:bg-[#d07d20] text-white rounded-lg text-xs font-semibold transition shadow-xs"
          >
            <Search size={13} /> Search
          </button>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition"
            >
              <X size={12} /> Clear
            </button>
          )}
        </form>
      </div>

      {/* Top Pagination + Super Admin Bulk Delete */}
      <div className="flex-none flex items-center justify-between gap-2 flex-wrap">
        <div className="flex-1">
          <Pagination
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={25}
            onChange={setPage}
            label="enrolments"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              exportToExcel(
                rows,
                [
                  { header: "SR #", accessor: (r: any) => r.candidate_sr_no || "" },
                  { header: "Candidate", accessor: (r: any) => r.candidate_name || "" },
                  { header: "Course / Training", accessor: (r: any) => r.training_name || "" },
                  { header: "Provider", accessor: (r: any) => r.provider_name || "" },
                  { header: "Status", accessor: (r: any) => r.status || "" },
                  { header: "Start Date", accessor: (r: any) => r.start_date ? fmtDate(r.start_date) : "" },
                  { header: "End Date", accessor: (r: any) => r.end_date ? fmtDate(r.end_date) : "" },
                  { header: "Notes", accessor: (r: any) => r.notes || "" },
                ],
                "WorkVision_Training_Enrolments",
                "Enrolments"
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold transition"
          >
            <Download size={13} /> Export Excel
          </button>
          {isSuperAdmin && selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                setDeleteError("");
                setDeleteTarget({
                  ids: Array.from(selectedIds),
                  label: `${selectedIds.size} selected training enrolment${selectedIds.size > 1 ? "s" : ""}`,
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold transition"
            >
              <Trash2 size={13} /> Delete Selected ({selectedIds.size})
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm flex-1 min-h-0 overflow-auto border border-slate-200">
        {isLoading ? (
          <p className="p-6 text-slate-500">Loading...</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-slate-400">No enrolments match these filters.</p>
        ) : (
          <table className="w-full text-sm min-w-[1020px]">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 sticky top-0 z-20 shadow-[0_1px_0_0_#e2e8f0] border-b border-slate-200 select-none">
              <tr>
                {isSuperAdmin && (
                  <th className="px-3 py-3 w-10">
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
                      aria-label="Select all enrolments"
                      className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </th>
                )}
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[220px]">Candidate</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[260px]">Course</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[160px]">Provider</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[110px]">Status</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[120px]">Start</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[120px]">End</th>
                <th className="text-left px-4 py-3 whitespace-nowrap min-w-[125px]">Cert Received</th>
                <th className="px-4 py-3 text-right whitespace-nowrap min-w-[130px]"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50/70 transition-colors">
                  {isSuperAdmin && (
                    <td className="px-3 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(e.id)}
                        onChange={() => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            next.has(e.id) ? next.delete(e.id) : next.add(e.id);
                            return next;
                          });
                        }}
                        aria-label={`Select enrolment for ${e.candidate_name}`}
                        className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 whitespace-nowrap min-w-[220px]">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <CandidateBadge srNo={e.candidate_sr_no} />
                      <Link
                        to={`/candidates/${e.candidate_id}`}
                        className="text-[#e88e2e] hover:underline font-semibold"
                      >
                        {formatName(e.candidate_name)}
                      </Link>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap min-w-[260px]">
                    <span className="font-medium text-slate-900">{e.training_name}</span>
                    {e.training_code && <span className="text-xs text-slate-400 ml-1.5 font-normal">({e.training_code})</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap min-w-[160px]">{e.provider_name || "—"}</td>
                  <td className="px-4 py-3 whitespace-nowrap min-w-[110px]">
                    <span className={`inline-block px-2.5 py-0.5 rounded text-xs font-medium ${STATUS_BADGE[e.status]}`}>
                      {e.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap min-w-[120px] font-mono text-xs">{fmtDate(e.start_date)}</td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap min-w-[120px] font-mono text-xs">{fmtDate(e.end_date)}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap min-w-[125px]">
                    {e.certificate_received === true ? (
                      <span className="inline-flex items-center text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded text-xs font-medium">Yes</span>
                    ) : e.certificate_received === false ? (
                      <span className="inline-flex items-center text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-xs">No</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap min-w-[130px]">
                    <div className="inline-flex items-center justify-end gap-2.5 whitespace-nowrap">
                      {(e.status === "enrolled" || e.status === "in_progress") && (
                        <>
                          <button
                            type="button"
                            onClick={() => setRemindingEnrolment(e)}
                            title="Send reminder email to candidate"
                            className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2 py-0.5 rounded font-medium transition"
                          >
                            <Mail size={11} /> Remind
                          </button>
                          <span className="text-slate-300">·</span>
                        </>
                      )}
                      <button
                        onClick={() => setEditingEnrolment(e)}
                        className="text-xs text-slate-600 hover:text-slate-900 hover:underline font-medium"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <Link
                        to={`/candidates/${e.candidate_id}`}
                        className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 hover:underline font-medium"
                      >
                        Open <ExternalLink size={12} />
                      </Link>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError("");
                            setDeleteTarget({ ids: [e.id], label: `training enrolment for "${formatName(e.candidate_name)}"` });
                          }}
                          title="Delete enrolment (Super Admin)"
                          className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="mt-4">
        <Pagination
          page={page}
          totalPages={totalPages}
          total={total}
          perPage={25}
          onChange={setPage}
          label="enrolments"
        />
      </div>

      {editingEnrolment && (
        <EnrolmentDialog
          candidateId={editingEnrolment.candidate_id}
          enrolment={editingEnrolment}
          onClose={() => setEditingEnrolment(null)}
        />
      )}

      {remindingEnrolment && (
        <TrainingReminderModal
          enrolment={remindingEnrolment}
          onClose={() => setRemindingEnrolment(null)}
        />
      )}

      {invoicingEnrolment && (
        <GenerateInvoiceDialog
          enrolment={invoicingEnrolment}
          candidateName={invoicingEnrolment.candidate_name}
          defaultUnitPrice={priceByTrainingId.get(invoicingEnrolment.training_id) ?? null}
          onClose={() => setInvoicingEnrolment(null)}
          onSuccess={() => setInvoicingEnrolment(null)}
        />
      )}

      <DeleteConfirmDialog
        open={!!deleteTarget}
        itemLabel={deleteTarget?.label ?? ""}
        isPending={deleteEnrolments.isPending}
        error={deleteError}
        onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => { if (deleteTarget) deleteEnrolments.mutate(deleteTarget.ids); }}
      />
    </div>
  );
}

function InvoiceCell<E extends CandidateTraining>({ enrolment, onGenerate }: { enrolment: E; onGenerate: (e: E) => void }) {
  const { isAdmin } = usePermissions();
  const { data } = useXeroInvoicesForEnrolment(enrolment.id);
  const existing = data?.data?.[0];
  if (existing) {
    if (!isAdmin) return <span className="text-xs text-slate-400">Invoiced</span>;
    return (
      <a href={`https://invoicing.xero.com/edit/${existing.xero_invoice_id}`} target="_blank" rel="noreferrer"
         className="text-xs text-blue-600 hover:underline">
        View in Xero
      </a>
    );
  }
  if (!isAdmin) return <span className="text-xs text-slate-400">—</span>;
  return (
    <button onClick={() => onGenerate(enrolment)} className="text-xs text-slate-500 hover:underline">
      Generate invoice
    </button>
  );
}
