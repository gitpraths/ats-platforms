import { useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle, Clock, AlertTriangle, Mail, Check, Pencil, Trash2 } from "lucide-react";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";
import { format } from "date-fns";
import { fmtDate, formatName } from "../lib/utils";
import { computeWageSubsidyDisplay } from "../lib/wageSubsidy";
import { api } from "../lib/api";
import type { Placement, WelfareCheck, WelfareCheckType } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import { CandidateBadge } from "../components/CandidateBadge";

const CHECK_LABELS: Record<WelfareCheckType, string> = {
  day_1:   "Day 1 Check",
  week_1:  "Week 1 Check",
  month_1: "1 Month Check",
  month_3: "3 Month Check",
  month_6: "6 Month Check",
};

/** Calculate full weeks elapsed since a YYYY-MM-DD date string. Returns -1 if invalid. */
function weeksOnPlacement(startDate: string): number {
  if (!startDate) return -1;
  const start = new Date(startDate);
  if (isNaN(start.getTime())) return -1;
  return Math.floor((Date.now() - start.getTime()) / (7 * 24 * 60 * 60 * 1000));
}

/** Small inline component for editing wagesub notes */
function WagesubNotes({ value, onSave, isPending }: { value: string; onSave: (v: string) => void; isPending: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  if (!editing) {
    return (
      <div className="flex items-center gap-2 mt-1">
        <p className="text-xs text-slate-500 italic flex-1">{value || "No notes"}</p>
        <button onClick={() => { setDraft(value); setEditing(true); }}
          className="text-xs text-slate-400 hover:text-slate-600 underline">Edit notes</button>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2}
        placeholder="Add wage subsidy notes..."
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
      <div className="flex gap-2 mt-1 justify-end">
        <button onClick={() => setEditing(false)}
          className="text-xs text-slate-500 border rounded px-2 py-1 hover:bg-slate-50">Cancel</button>
        <button onClick={() => { onSave(draft); setEditing(false); }} disabled={isPending}
          className="text-xs bg-[#e88e2e] text-white rounded px-2 py-1 hover:bg-[#d07d20] disabled:opacity-50">Save</button>
      </div>
    </div>
  );
}

export default function PlacementDetail() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { hasPermission, isAdmin, isSuperAdmin } = usePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canAct = isAdmin || hasPermission("placements:create");
  const canConfirm = isAdmin || hasPermission("placements:confirm");
  const canWelfare = isAdmin || hasPermission("placements:welfare");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const deletePlacement = useMutation({
    mutationFn: () => api.delete(`/placements/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      navigate("/placements");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete placement"),
  });

  const [completeId, setCompleteId] = useState<string | null>(null);
  const [employerResponse, setEmployerResponse] = useState("");
  const [showEdit, setShowEdit] = useState(false);
  const [editStatus, setEditStatus] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [editTerminationReason, setEditTerminationReason] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editWagesubStatus, setEditWagesubStatus] = useState("");
  const [editError, setEditError] = useState("");

  const { data: placement, isLoading } = useQuery<Placement>({
    queryKey: ["placement", id],
    queryFn: () => api.get<Placement>(`/placements/${id}`),
  });

  const sendConfirmation = useMutation({
    mutationFn: () => api.post(`/placements/${id}/send-confirmation`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["placement", id] }),
  });

  const markComplete = useMutation({
    mutationFn: ({ checkId, response }: { checkId: string; response: string }) =>
      api.patch(`/welfare-checks/${checkId}`, { employer_response: response }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["placement", id] });
      setCompleteId(null);
      setEmployerResponse("");
    },
  });

  const sendWelfareEmail = useMutation({
    mutationFn: (checkId: string) => api.post(`/welfare-checks/${checkId}/send-email`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["placement", id] }),
  });

  const updatePlacement = useMutation({
    mutationFn: (body: {
      employment_status?: string | null;
      end_date?: string | null;
      notes?: string;
      wagesub_status?: string | null;
      wagesub_4wk_paid_at?: string | null;
      wagesub_13wk_paid_at?: string | null;
      wagesub_26wk_paid_at?: string | null;
      wagesub_notes?: string | null;
      [key: string]: string | null | undefined;
    }) =>
      api.patch<Placement>(`/placements/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["placement", id] });
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      setShowEdit(false);
    },
    onError: (err: Error) => setEditError(err.message),
  });

  if (isLoading) return <p className="p-6 text-slate-500">Loading...</p>;
  if (!placement) return <p className="p-6 text-red-500">Placement not found.</p>;

  const today = new Date().toISOString().split("T")[0];
  const wcs = placement.welfare_checks ?? [];

  function getCheckIcon(wc: WelfareCheck) {
    if (wc.completed_at) return <CheckCircle size={18} className="text-green-600" />;
    if (wc.due_date <= today) return <AlertTriangle size={18} className="text-yellow-500" />;
    return <Clock size={18} className="text-slate-400" />;
  }

  function getCheckStatus(wc: WelfareCheck) {
    if (wc.completed_at) return { label: "Completed", cls: "text-green-700 bg-green-50" };
    if (wc.due_date <= today) return { label: "Overdue", cls: "text-yellow-700 bg-yellow-50" };
    return { label: "Pending", cls: "text-slate-600 bg-slate-50" };
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <Link to="/placements" className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 mb-6">
        <ArrowLeft size={15} /> Back to Placements
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <CandidateBadge srNo={placement.candidate_sr_no} className="text-xs px-2 py-0.5" />
            <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">
              {formatName(placement.candidate_name)} → {placement.job_title}
            </h1>
          </div>
          {placement.employer_name && (
            <p className="text-sm text-slate-500 mt-1">
              <Link to={`/employers/${placement.employer_id}`} className="hover:underline text-slate-600">
                {placement.employer_name}
              </Link>
            </p>
          )}
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            {(() => {
              const wks = weeksOnPlacement(placement.start_date);
              if (wks < 0) return null;
              if (wks < 26) return (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold bg-orange-100 text-orange-700 border border-orange-200">
                  {wks} week{wks !== 1 ? "s" : ""} on placement
                  <span className="text-xs font-normal opacity-80">· Check employment status</span>
                </span>
              );
              return (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold bg-green-100 text-green-700 border border-green-200">
                  {wks} weeks on placement
                  <span className="text-xs font-normal opacity-80">· ✓ 26wk milestone reached</span>
                </span>
              );
            })()}
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              placement.confirmed_by_employer
                ? "border border-green-500 text-green-700 bg-transparent"
                : "border border-amber-400 text-amber-600 bg-transparent"
            }`}>
              {placement.confirmed_by_employer ? "Confirmed" : "Pending Confirmation"}
            </span>
          </div>
        </div>
        {canAct && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setEditStatus(placement.employment_status || "active");
                setEditEndDate(placement.end_date ? placement.end_date.slice(0, 10) : "");
                setEditTerminationReason(placement.termination_reason ?? "");
                setEditNotes(placement.notes ?? "");
                setEditWagesubStatus(placement.wagesub_status || "pending");
                setEditError("");
                setShowEdit(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50"
            >
              <Pencil size={14} /> Edit
            </button>
            {!placement.confirmed_by_employer && canConfirm && (
              <button onClick={() => {
                if (window.confirm("Are you sure you want to send the confirmation email to this employer?")) {
                  sendConfirmation.mutate();
                }
              }}
                disabled={sendConfirmation.isPending}
                className="flex items-center gap-1.5 px-3 py-2 bg-[#e88e2e] text-white rounded-lg text-sm hover:bg-[#d07d20] disabled:opacity-50">
                <Mail size={14} /> {sendConfirmation.isPending ? "Sending..." : "Send Confirmation Email"}
              </button>
            )}
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => { setDeleteError(""); setConfirmDeleteOpen(true); }}
                className="flex items-center gap-1.5 px-3 py-2 border border-red-200 text-red-600 rounded-lg text-sm hover:bg-red-50"
              >
                <Trash2 size={14} /> Delete
              </button>
            )}
          </div>
        )}
      </div>

      <DeleteConfirmDialog
        open={confirmDeleteOpen}
        itemLabel={`placement for "${formatName(placement.candidate_name)}"`}
        isPending={deletePlacement.isPending}
        error={deleteError}
        onCancel={() => { setConfirmDeleteOpen(false); setDeleteError(""); }}
        onConfirm={() => deletePlacement.mutate()}
      />

      {/* Info cards */}
      <div className="grid sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-sm p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Candidate</p>
          <div className="flex items-center gap-1.5 flex-wrap">
            <CandidateBadge srNo={placement.candidate_sr_no} />
            <Link to={`/candidates/${placement.candidate_id}`}
              className="font-medium text-slate-900 hover:text-[#e88e2e] hover:underline text-sm">
              {formatName(placement.candidate_name)}
            </Link>
          </div>
          {placement.candidate_work_status && (
            <p className="text-xs text-slate-500 mt-1">{placement.candidate_work_status.replace("_", " ")}</p>
          )}
          {placement.provider_name && (
            <p className="text-xs text-slate-500 mt-0.5">via {placement.provider_name}</p>
          )}
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Job</p>
          <Link to={`/jobs/${placement.job_id}`}
            className="font-medium text-slate-600 hover:underline text-sm">{placement.job_title}</Link>
          {placement.employer_name && (
            <p className="text-xs text-slate-500 mt-1">{placement.employer_name}</p>
          )}
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 space-y-2">
          <p className="text-xs font-semibold text-slate-400 uppercase">Placement</p>
          <p className="text-sm font-medium text-slate-900">Start: {fmtDate(placement.start_date)}</p>
          
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 font-medium">Status:</label>
            {canAct ? (
              <select
                value={placement.employment_status ?? "active"}
                onChange={(e) => updatePlacement.mutate({ employment_status: e.target.value })}
                className="border border-slate-200 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
              >
                <option value="active">Active</option>
                <option value="resigned">Resigned</option>
                <option value="terminated">Terminated</option>
                <option value="completed">Completed</option>
              </select>
            ) : (
              <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                placement.employment_status === "active" ? "bg-green-100 text-green-700" :
                placement.employment_status === "resigned" ? "bg-orange-100 text-orange-700" :
                placement.employment_status === "terminated" ? "bg-red-100 text-red-700" :
                placement.employment_status === "completed" ? "bg-blue-100 text-blue-700" :
                "bg-slate-100 text-slate-600"
              }`}>
                {placement.employment_status ? placement.employment_status.charAt(0).toUpperCase() + placement.employment_status.slice(1) : "Active"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 font-medium">End Date:</label>
            {canAct ? (
              <input
                type="date"
                value={placement.end_date ? placement.end_date.slice(0, 10) : ""}
                onChange={(e) => updatePlacement.mutate({ end_date: e.target.value || null })}
                className="border border-slate-200 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
              />
            ) : (
              <span className="text-xs text-slate-600">{placement.end_date ? fmtDate(placement.end_date) : "—"}</span>
            )}
          </div>
          {placement.notes && <p className="text-xs text-slate-500 mt-1">{placement.notes}</p>}
        </div>
      </div>

      {/* Placement Tracker (Welfare Check Timeline) — moved above Wage Subsidy */}
      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <h2 className="font-semibold text-slate-900 tracking-tight mb-5">Placement Tracker (Welfare Check Timeline)</h2>
        {wcs.length === 0 ? (
          <p className="text-sm text-slate-400">No welfare checks scheduled yet.</p>
        ) : (
          <div className="space-y-4">
            {wcs.map((wc) => {
              const status = getCheckStatus(wc);
              return (
                <div key={wc.id} className={`flex gap-4 p-4 rounded-xl border ${
                  wc.due_date <= today && !wc.completed_at ? "border-yellow-200 bg-yellow-50/30" : "border-slate-100"
                }`}>
                  <div className="flex-shrink-0 mt-0.5">{getCheckIcon(wc)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium text-slate-900 text-sm">{CHECK_LABELS[wc.check_type as WelfareCheckType]}</p>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${status.cls}`}>{status.label}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">Due: {fmtDate(wc.due_date)}</p>
                    {wc.completed_at && (
                      <p className="text-xs text-green-600 mt-0.5">
                        Completed: {fmtDate(wc.completed_at)}
                      </p>
                    )}
                    {wc.employer_response && (
                      <p className="text-sm text-slate-700 mt-2 italic">"{wc.employer_response}"</p>
                    )}
                    {wc.email_sent_at && (
                      <p className="text-xs text-slate-400 mt-1">
                        Email sent {fmtDate(wc.email_sent_at)}
                      </p>
                    )}
                  </div>
                  {canWelfare && (
                    <div className="flex-shrink-0 flex flex-col gap-2">
                      {!wc.email_sent_at && !wc.completed_at && (
                        <button onClick={() => sendWelfareEmail.mutate(wc.id)}
                          disabled={sendWelfareEmail.isPending}
                          className="flex items-center gap-1 text-xs text-slate-600 border border-slate-200 rounded px-2 py-1 hover:bg-slate-50">
                          <Mail size={11} /> Send Email
                        </button>
                      )}
                      {!wc.completed_at && (
                        <button onClick={() => { setCompleteId(wc.id); setEmployerResponse(""); }}
                          className="flex items-center gap-1 text-xs text-green-700 border border-green-200 rounded px-2 py-1 hover:bg-green-50">
                          <Check size={11} /> Mark Complete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Wage Subsidy Section — moved below Placement Tracker */}
      {(() => {
        const wsDisplay = computeWageSubsidyDisplay({
          wage_subsidy: (placement as any).wage_subsidy,
          wagesub_status: placement.wagesub_status,
          start_date: placement.start_date,
        });
        return (
          <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
            <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
              <div>
                <h2 className="font-semibold text-slate-900 tracking-tight">Wage Subsidy</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Per-placement eligibility only — changing this does not remove the candidate&apos;s eligibility for future placements.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {canAct && (
                  <>
                    <label className="text-xs text-slate-500 font-medium">Status:</label>
                    <select
                      value={placement.wagesub_status ?? ""}
                      onChange={(e) => updatePlacement.mutate({ wagesub_status: e.target.value || null })}
                      className="border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                    >
                      <option value="">— Auto (28-day window) —</option>
                      <option value="pending">Pending</option>
                      <option value="agreement_signed">Agreement Signed</option>
                      <option value="in_progress">In Progress</option>
                      <option value="claimed">Claimed</option>
                      <option value="paid">Paid</option>
                      <option value="no_longer_eligible">No Longer Eligible</option>
                      <option value="not_applicable">Not Eligible / NA</option>
                    </select>
                  </>
                )}
                <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border ${wsDisplay.badgeClass}`}>
                  {wsDisplay.label}
                </span>
              </div>
            </div>

            {!wsDisplay.showInstalments ? (
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-600 mb-3">
                {wsDisplay.label === "NA"
                  ? "No Wage Subsidy is selected on this candidate's profile (NA). No instalment payments apply."
                  : `Wage Subsidy is marked "${wsDisplay.label}" for this placement — no 4-week, 13-week, or 26-week payments are due. You can override the status above if needed.`}
              </div>
            ) : (
              /* Wage Subsidy Instalments — sequential: 4wk → 13wk → 26wk */
              [
                { key: "4wk",  weeks: 4,  label: "4-Week Instalment",  prevKey: null           },
                { key: "13wk", weeks: 13, label: "13-Week Instalment", prevKey: "4wk"          },
                { key: "26wk", weeks: 26, label: "26-Week Instalment", prevKey: "13wk"         },
              ].map(({ key, weeks, label, prevKey }) => {
                const paidAtKey  = `wagesub_${key}_paid_at`  as "wagesub_4wk_paid_at" | "wagesub_13wk_paid_at" | "wagesub_26wk_paid_at";
                const prevPaidKey = prevKey ? `wagesub_${prevKey}_paid_at` as "wagesub_4wk_paid_at" | "wagesub_13wk_paid_at" | "wagesub_26wk_paid_at" : null;

                const paidAt     = placement[paidAtKey];
                const prevPaidAt = prevPaidKey ? placement[prevPaidKey] : true;

                const isPaid     = !!paidAt;
                const isLocked   = !isPaid && !prevPaidAt;

                const d = new Date(placement.start_date);
                d.setDate(d.getDate() + weeks * 7);
                const dueDate  = d.toISOString().split("T")[0];
                const isOverdue = !isPaid && !isLocked && dueDate <= today;

                return (
                  <div key={key} className={`flex items-center justify-between gap-3 p-3 rounded-xl border mb-3 ${
                    isPaid   ? "border-green-200 bg-green-50/40"  :
                    isLocked ? "border-slate-100 bg-slate-50/50 opacity-60" :
                    isOverdue ? "border-amber-200 bg-amber-50/30" :
                    "border-slate-100"
                  }`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                        isPaid ? "bg-green-500" : isLocked ? "bg-slate-200" : isOverdue ? "bg-amber-400" : "bg-slate-300"
                      }`} />
                      <div>
                        <p className="text-sm font-medium text-slate-800">{label}</p>
                        <p className="text-xs text-slate-500">
                          Due: {fmtDate(dueDate)}
                          {isPaid && (
                            <span className="ml-2 text-green-600 font-medium">· Paid {fmtDate(paidAt!)}</span>
                          )}
                          {isLocked && (
                            <span className="ml-2 text-slate-400 italic">
                              · Complete {prevKey === "4wk" ? "4-Week" : "13-Week"} instalment first
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        isPaid    ? "bg-green-100 text-green-700"  :
                        isLocked  ? "bg-slate-100 text-slate-400"  :
                        isOverdue ? "bg-amber-100 text-amber-700"  :
                        "bg-slate-100 text-slate-500"
                      }`}>
                        {isPaid ? "✓ Paid" : isLocked ? "🔒 Locked" : isOverdue ? "Due" : "Upcoming"}
                      </span>
                      {canAct && !isPaid && !isLocked && (
                        <button
                          onClick={() => {
                            const body: Record<string, string | null> = {};
                            body[paidAtKey] = new Date().toISOString().split("T")[0];
                            updatePlacement.mutate(body);
                          }}
                          disabled={updatePlacement.isPending}
                          className="text-xs px-2 py-1 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
                        >
                          Mark Paid
                        </button>
                      )}
                      {canAct && isPaid && (
                        <button
                          onClick={() => {
                            const body: Record<string, string | null> = {};
                            body[paidAtKey] = null;
                            updatePlacement.mutate(body);
                          }}
                          disabled={updatePlacement.isPending}
                          className="text-xs px-2 py-1 border border-slate-200 text-slate-500 rounded hover:bg-slate-50 disabled:opacity-50"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {/* Wagesub Notes */}
            {canAct && (
              <WagesubNotes
                value={placement.wagesub_notes ?? ""}
                onSave={(val) => updatePlacement.mutate({ wagesub_notes: val })}
                isPending={updatePlacement.isPending}
              />
            )}
            {!canAct && placement.wagesub_notes && (
              <p className="text-xs text-slate-500 italic mt-2">{placement.wagesub_notes}</p>
            )}
          </div>
        );
      })()}

      {/* Mark Complete Dialog */}
      {completeId && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">Mark Welfare Check Complete</h2>
            <div className="mb-4">
              <label className="block text-xs font-medium text-slate-600 mb-1">Employer Response / Notes</label>
              <textarea value={employerResponse}
                onChange={(e) => setEmployerResponse(e.target.value)} rows={4}
                placeholder="Optional: record employer's response..."
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
            </div>
            <div className="flex gap-3 justify-end">
              <button onClick={() => setCompleteId(null)}
                className="px-4 py-2 text-sm text-slate-600 border rounded-lg hover:bg-slate-50">Cancel</button>
              <button
                onClick={() => markComplete.mutate({ checkId: completeId, response: employerResponse })}
                disabled={markComplete.isPending}
                className="px-4 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50">
                {markComplete.isPending ? "Saving..." : "Confirm Complete"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Edit Placement Dialog */}
      {showEdit && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">Edit Placement</h2>
            {editError && (
              <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2 mb-3">{editError}</p>
            )}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employment Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                >
                  <option value="active">Active</option>
                  <option value="resigned">Resigned</option>
                  <option value="terminated">Terminated</option>
                  <option value="on_leave">On Leave</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Wage Sub Process Status</label>
                <select
                  value={editWagesubStatus}
                  onChange={(e) => setEditWagesubStatus(e.target.value)}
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
                <label className="block text-xs font-medium text-slate-600 mb-1">End Date / Termination Date</label>
                <input
                  type="date"
                  value={editEndDate}
                  onChange={(e) => setEditEndDate(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                />
                <p className="text-[11px] text-slate-400 mt-0.5">Set for resignations, terminations or placement end</p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Reason for Termination / Resignation</label>
                <input
                  type="text"
                  value={editTerminationReason}
                  onChange={(e) => setEditTerminationReason(e.target.value)}
                  placeholder="e.g. Resigned to move interstate, performance..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  rows={3}
                  placeholder="Add reason for status change, context..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                />
              </div>
            </div>
            <div className="flex gap-3 justify-end pt-4">
              <button
                onClick={() => setShowEdit(false)}
                className="px-4 py-2 text-sm text-slate-600 border rounded-lg hover:bg-slate-50"
              >Cancel</button>
              <button
                onClick={() => updatePlacement.mutate({
                  employment_status: editStatus || null,
                  end_date: editEndDate || null,
                  termination_reason: editTerminationReason || null,
                  notes: editNotes || undefined,
                  wagesub_status: editWagesubStatus || null,
                })}
                disabled={updatePlacement.isPending}
                className="px-4 py-2 text-sm bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] disabled:opacity-50"
              >
                {updatePlacement.isPending ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
