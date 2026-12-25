import { useState, useRef } from "react";
import { displayEmail, stageLabel, fmtDate, fmtDateTime, validateNotBeforeApplied, validateNotAfterDate, toYYYYMMDD, toTitleCase, formatName } from "../lib/utils";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Mail, Phone, MapPin, Edit2, Upload, Download, Trash2, FileText, Eye, ExternalLink, Car, Shield, Users, DollarSign, Building2, Calendar, CheckCircle, XCircle, User, Briefcase, Clock, Pencil, X, ChevronDown } from "lucide-react";
import { api } from "../lib/api";
import SearchableSelect from "../components/SearchableSelect";
import { CandidateFormPanel, EMPTY_FORM, sanitizePhone } from "../components/CandidateFormPanel";
import type { CandidateFormData } from "../components/CandidateFormPanel";
import { CandidateBadge } from "../components/CandidateBadge";
import { useToast } from "../components/ui/use-toast";
import type { Candidate, ApplicationStage, CandidateDocument, CandidateNote, CandidateWorkStatus, CandidateTraining, TrainingStatus, Training } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";
import {
  useCandidateTrainings,
  useCreateEnrolment,
  useUpdateEnrolment,
  useDeleteEnrolment,
} from "../hooks/useCandidateTrainings";
import { useTrainings } from "../hooks/useTrainings";
import { GenerateInvoiceDialog } from "../components/training/GenerateInvoiceDialog";
import { EnrolmentDialog } from "../components/training/EnrolmentDialog";
import { useXeroInvoicesForEnrolment } from "../hooks/useXero";

const BASE_URL = import.meta.env.VITE_API_URL?.replace("/api", "") || "http://localhost:3001";

const TRAINING_BADGE: Record<TrainingStatus, string> = {
  enrolled:    "border border-slate-400 text-slate-600 bg-transparent",
  in_progress: "border border-blue-400 text-blue-600 bg-transparent",
  completed:   "border border-green-500 text-green-700 bg-transparent",
  withdrawn:   "border border-amber-400 text-amber-600 bg-transparent",
  failed:      "border border-red-400 text-red-500 bg-transparent",
};

const STAGE_BADGE: Record<ApplicationStage, string> = {
  applied:   "border border-blue-400 text-blue-600 bg-transparent",
  screening: "border border-purple-400 text-purple-600 bg-transparent",
  interview: "border border-amber-400 text-amber-600 bg-transparent",
  ets:       "border border-orange-400 text-orange-600 bg-transparent",
  hired:     "border border-green-500 text-green-700 bg-transparent",
  rejected:  "border border-red-400 text-red-500 bg-transparent",
};

const WORK_STATUS_BADGE: Record<CandidateWorkStatus, string> = {
  job_seeking: "border border-blue-400 text-blue-600 bg-transparent",
  employed:    "border border-green-500 text-green-700 bg-transparent",
  placed:      "border border-purple-400 text-purple-600 bg-transparent",
  inactive:    "border border-slate-400 text-slate-600 bg-transparent",
};

const DOC_TYPE_BADGE: Record<string, string> = {
  cv:           "border border-blue-400 text-blue-600 bg-transparent",
  cover_letter: "border border-purple-400 text-purple-600 bg-transparent",
  id:           "border border-orange-400 text-orange-600 bg-transparent",
  certificate:  "border border-green-500 text-green-700 bg-transparent",
  other:        "border border-slate-400 text-slate-600 bg-transparent",
};

const DOC_TYPE_LABEL: Record<string, string> = {
  cv:           "Resume / CV",
  cover_letter: "Cover Letter",
  id:           "ID Document",
  certificate:  "Certificate",
  other:        "Other",
};

interface CandidateWithApps extends Candidate {
  applications: {
    id: string;
    stage: ApplicationStage;
    source: string;
    score: number;
    applied_at: string;
    job_title: string;
  }[];
}

export default function CandidateDetail() {
  const { id }      = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast }   = useToast();
  const { user }    = useAuth();
  const { hasPermission, isAdmin, isSuperAdmin } = usePermissions();
  const canWrite = isAdmin || hasPermission("candidates:edit");
  const navigate = useNavigate();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteCandidateError, setDeleteCandidateError] = useState("");

  const deleteCandidateMutation = useMutation({
    mutationFn: () => api.delete(`/candidates/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
      navigate("/candidates");
    },
    onError: (err: any) => setDeleteCandidateError(err?.message || err?.error || "Failed to delete candidate"),
  });
  const canWriteTraining = isAdmin || hasPermission("training:enroll");

  const [activeTab, setActiveTab] = useState<"overview"|"documents"|"training"|"applications"|"notes">("overview");
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<CandidateFormData>(EMPTY_FORM);
  const [saveError, setSaveError] = useState("");

  // Document upload state
  const [showUpload, setShowUpload]   = useState(false);
  const [docType, setDocType]         = useState("cv");
  const [docFile, setDocFile]         = useState<File | null>(null);
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: candidate, isLoading } = useQuery<CandidateWithApps>({
    queryKey: ["candidate", id],
    queryFn:  () => api.get<CandidateWithApps>(`/candidates/${id}`),
  });

  const { data: documents = [] } = useQuery<CandidateDocument[]>({
    queryKey: ["candidate-docs", id],
    queryFn:  () => api.get<CandidateDocument[]>(`/candidates/${id}/documents`)
      .then((r) => (r as unknown as { data?: CandidateDocument[] }).data ?? (r as unknown as CandidateDocument[])),
  });

  const { data: notes = [], error: notesError, refetch: refetchNotes } = useQuery<CandidateNote[]>({
    queryKey: ["candidate-notes", id],
    queryFn:  () => api.get<CandidateNote[]>(`/candidates/${id}/notes`),
    enabled:  !!id,
    refetchOnMount: true,
    staleTime: 0,
  });

  const { data: usersData = [] } = useQuery<{ id: string; name: string; role: string }[]>({
    queryKey: ["users-staff"],
    queryFn: () => api.get("/users"),
  });
  const staffMembers = (usersData ?? [])
    .filter((u) => u.role !== "provider")
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const [noteBody, setNoteBody]         = useState("");
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [noteError, setNoteError]       = useState("");

  async function submitNote() {
    if (!noteBody.trim()) return;
    setNoteSubmitting(true); setNoteError("");
    try {
      await api.post(`/candidates/${id}/notes`, { body: noteBody.trim() });
      setNoteBody("");
      queryClient.invalidateQueries({ queryKey: ["candidate-notes", id] });
    } catch (e: any) {
      setNoteError(e?.response?.data?.error ?? "Failed to save note");
    } finally { setNoteSubmitting(false); }
  }

  const deleteNote = useMutation({
    mutationFn: (noteId: string) => api.delete(`/candidates/${id}/notes/${noteId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["candidate-notes", id] }),
  });

  const updateCandidate = useMutation({
    mutationFn: (body: Partial<Candidate>) => api.put<Candidate>(`/candidates/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate", id] });
      queryClient.invalidateQueries({ queryKey: ["candidates"] });
      setEditing(false);
      setSaveError("");
      toast({ title: "Updated", description: "Candidate updated successfully." });
    },
    onError: (err: Error) => setSaveError(err.message),
  });

  const deleteDoc = useMutation({
    mutationFn: (docId: string) => api.delete(`/candidates/${id}/documents/${docId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["candidate-docs", id] }),
  });

  function startEdit() {
    if (!candidate) return;
    const ext = candidate as unknown as {
      sr_no?: string; date_referred?: string; suburb?: string;
      car?: string; police_check?: string; wwc?: string;
      industry_preference?: string[]; consultant_id?: string; comments?: string;
    };
    // Split name into first/last
    const nameParts = (candidate.name ?? "").split(" ");
    const first_name = nameParts[0] ?? "";
    const last_name  = nameParts.slice(1).join(" ");

    setEditForm({
      ...EMPTY_FORM,
      first_name,
      last_name,
      email:               candidate.email ?? "",
      phone:               candidate.phone ?? "",
      postcode:            ext.suburb ? (candidate.postcode ?? "") : (candidate.postcode ?? ""),
      suburb:              ext.suburb ?? candidate.city ?? "",
      state:               candidate.state ?? "",
      provider_id:         candidate.provider_id ?? "",
      consultant_id:       ext.consultant_id ?? "",
      staff_id:            candidate.staff_id ?? "",
      benchmark_hours:     candidate.benchmark_hours ? String(candidate.benchmark_hours) : "",
      availability:        candidate.availability ?? "Monday to Friday",
      work_status:         candidate.work_status ?? "job_seeking",
      wage_subsidy:        candidate.wage_subsidy ?? false,
      wage_subsidy_amount: candidate.wage_subsidy_amount ? String(candidate.wage_subsidy_amount) : "",
      car:                 (ext.car as "yes"|"no"|"") ?? "",
      police_check:        (ext.police_check as "yes"|"no"|"") ?? "",
      wwc:                 (ext.wwc as "yes"|"no"|"") ?? "",
      industry_preference: ext.industry_preference ?? [],
      comments:            ext.comments ?? candidate.notes ?? "",
      date_referred:       ext.date_referred ? ext.date_referred.slice(0, 10) : "",
      intention_to_work:   (ext as any).intention_to_work ?? "suitable",
      training_ids:        [],   // trainings managed via Training tab
    });
    setSaveError("");
    setEditing(true);
  }

  function handleSave() {
    const cleanFirst = toTitleCase(editForm.first_name);
    const cleanLast = toTitleCase(editForm.last_name);
    const cleanSuburb = toTitleCase(editForm.suburb);
    const fullName = [cleanFirst, cleanLast].filter(Boolean).join(" ");
    if (!fullName.trim()) { setSaveError("First name is required."); return; }
    const cleanPhone = sanitizePhone(editForm.phone);
    if (!cleanPhone)      { setSaveError("Phone is required."); return; }
    if (cleanPhone.length !== 10) {
      setSaveError("Phone must be a valid 10-digit number."); return;
    }
    updateCandidate.mutate({
      name:                fullName,
      email:               editForm.email,
      phone:               cleanPhone,
      city:                cleanSuburb,
      state:               editForm.state,
      postcode:            editForm.postcode,
      provider_id:         editForm.provider_id || null,
      benchmark_hours:     editForm.benchmark_hours ? Number(editForm.benchmark_hours) : undefined,
      work_status:         editForm.work_status as CandidateWorkStatus,
      wage_subsidy:        editForm.wage_subsidy,
      wage_subsidy_amount: editForm.wage_subsidy && editForm.wage_subsidy_amount
        ? Number(editForm.wage_subsidy_amount) : undefined,
      notes:               editForm.comments,
      // New fields
      suburb:              cleanSuburb,
      car:                 editForm.car,
      police_check:        editForm.police_check,
      wwc:                 editForm.wwc,
      industry_preference: editForm.industry_preference,
      consultant_id:       editForm.consultant_id || null,
      staff_id:            editForm.staff_id || null,
      intention_to_work:   editForm.intention_to_work || "suitable",
      comments:            editForm.comments,
      date_referred:       editForm.date_referred || null,
    } as unknown as Partial<Candidate>);
  }

  async function handleDocUpload() {
    if (!docFile) { setUploadError("Please select a file."); return; }
    setUploadError("");
    const formData = new FormData();
    formData.append("file", docFile);
    formData.append("document_type", docType);

    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${BASE_URL}/api/candidates/${id}/documents`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Upload failed");
      queryClient.invalidateQueries({ queryKey: ["candidate-docs", id] });
      setShowUpload(false);
      setDocFile(null);
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  if (isLoading) return <p className="p-6 text-slate-500">Loading...</p>;
  if (!candidate) return <p className="p-6 text-red-500">Candidate not found.</p>;

  const initials = candidate.name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  // Typed access to new fields not yet in the Candidate type definition
  const ext = candidate as unknown as {
    sr_no?: string; date_referred?: string; suburb?: string; postcode?: string;
    car?: string; police_check?: string; wwc?: string;
    industry_preference?: string[]; consultant_name?: string; comments?: string;
  };

  const statusConfig: Record<string, { label: string; bg: string; text: string }> = {
    job_seeking: { label: "Job Seeking", bg: "bg-blue-100",   text: "text-blue-700"   },
    employed:    { label: "Employed",    bg: "bg-green-100",  text: "text-green-700"  },
    placed:      { label: "Placed",      bg: "bg-purple-100", text: "text-purple-700" },
    inactive:    { label: "Inactive",    bg: "bg-slate-100",  text: "text-slate-600"  },
  };
  const statusCfg = statusConfig[candidate.work_status ?? ""] ?? { label: candidate.work_status ?? "", bg: "bg-slate-100", text: "text-slate-600" };

  const tabs = [
    { key: "overview",   label: "Overview"   },
    { key: "training",   label: "Training Program"   },
  ] as const;

  // ── When editing: full-page light layout (same look as Create Candidate) ──
  if (editing) {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="max-w-6xl mx-auto px-6 py-6">
          <button onClick={() => setEditing(false)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl px-3 py-2 hover:bg-slate-50 shadow-sm transition mb-5">
            <ArrowLeft size={14} /> Back to {candidate.name}
          </button>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight mb-6">Edit Candidate</h1>
          <CandidateFormPanel
            form={editForm}
            setForm={setEditForm}
            mode="edit"
            error={saveError}
            isSubmitting={updateCandidate.isPending}
            onSubmit={handleSave}
            onCancel={() => setEditing(false)}
            submitLabel={updateCandidate.isPending ? "Saving..." : "Save Changes"}
            showResumeUpload={false}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F1F5F9] px-4 py-2 sm:px-6 sm:py-3">
      <div className="w-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] overflow-hidden flex flex-col">

      {/* ═══════════════════════════════════════════════════════
          HEADER — Candidate Workspace
      ═══════════════════════════════════════════════════════ */}
      <div
        style={{ background: '#FFF7ED', borderBottom: '3px solid #e88e2e' }}
        className="flex-shrink-0"
      >
        <div className="w-full px-6">

          {/* Back */}
          <div className="pt-2 pb-1">
            <Link to="/candidates"
              className="inline-flex items-center gap-2 text-xs font-medium text-[#e88e2e] border border-[#e88e2e] hover:bg-orange-50 rounded-lg px-3 py-1.5 transition-colors">
              <ArrowLeft size={12} /> All Candidates
            </Link>
          </div>

          {/* Candidate Identity */}
          <div className="flex items-start gap-4 pt-2 pb-2">
            {/* Avatar */}
            <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-[#e88e2e] to-[#b8711a] flex items-center justify-center text-lg font-bold text-white shadow-md flex-shrink-0">
              {initials}
            </div>

            {/* Name + meta */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-3 mb-1.5">
                <h1 className="text-xl font-bold text-slate-900 tracking-tight leading-none">{candidate.name}</h1>
                {ext.sr_no && (
                  <CandidateBadge srNo={ext.sr_no} className="text-xs px-2 py-0.5" />
                )}
                <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${statusCfg.bg} ${statusCfg.text}`}>
                  {statusCfg.label}
                </span>
              </div>

              {/* Pipe-separated metadata */}
              <div className="flex items-center flex-wrap divide-x divide-orange-200">
                <span className="flex items-center gap-1.5 text-xs text-slate-600 pr-3">
                  <Mail size={11} className="text-orange-400 flex-shrink-0" />{displayEmail(candidate.email)}
                </span>
                {candidate.phone && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-600 px-3">
                    <Phone size={11} className="text-orange-400 flex-shrink-0" />{candidate.phone}
                  </span>
                )}
                {(ext.suburb || candidate.city || candidate.state) && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-600 px-3">
                    <MapPin size={11} className="text-orange-400 flex-shrink-0" />
                    {[ext.suburb || candidate.city, candidate.state].filter(Boolean).join(", ")}
                  </span>
                )}
                {candidate.provider_name && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-600 px-3">
                    <Building2 size={11} className="text-orange-400 flex-shrink-0" />{candidate.provider_name}
                  </span>
                )}
                {ext.date_referred && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-600 px-3">
                    <Calendar size={11} className="text-orange-400 flex-shrink-0" />
                    Referred {fmtDate(ext.date_referred)}
                  </span>
                )}
                {candidate.staff_name && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-600 px-3">
                    <User size={11} className="text-orange-400 flex-shrink-0" />
                    Managed by {candidate.staff_name}
                  </span>
                )}
              </div>
            </div>

            {/* Edit & Super Admin Delete */}
            <div className="flex items-center gap-2 flex-shrink-0">
              {canWrite && (
                <button onClick={startEdit}
                  className="flex items-center gap-2 text-xs font-medium text-white bg-[#e88e2e] hover:bg-[#d07d20] rounded-lg px-3 py-1.5 transition-colors">
                  <Edit2 size={12} /> Edit
                </button>
              )}
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => { setDeleteCandidateError(""); setConfirmDeleteOpen(true); }}
                  className="flex items-center gap-1.5 text-xs font-medium text-red-600 border border-red-200 hover:bg-red-50 rounded-lg px-3 py-1.5 transition-colors"
                >
                  <Trash2 size={12} /> Delete
                </button>
              )}
            </div>
          </div>

          <DeleteConfirmDialog
            open={confirmDeleteOpen}
            itemLabel={`candidate "${formatName(candidate.name)}"`}
            isPending={deleteCandidateMutation.isPending}
            error={deleteCandidateError}
            onCancel={() => { setConfirmDeleteOpen(false); setDeleteCandidateError(""); }}
            onConfirm={() => deleteCandidateMutation.mutate()}
          />

          {/* Tab Nav */}
          {!editing && (
            <div className="flex">
              {tabs.map((t) => (
                <button key={t.key} onClick={() => setActiveTab(t.key)}
                  className={`px-5 py-2 text-sm font-medium transition-all border-b-2 -mb-px ${
                    activeTab === t.key
                      ? "border-[#e88e2e] text-[#e88e2e]"
                      : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
                  }`}>
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════
          TAB CONTENT
      ═══════════════════════════════════════════════════════ */}
      <div className="flex-1 overflow-y-auto min-h-0">
        <div className="w-full px-6 py-3">

          {/* ══ OVERVIEW ══════════════════════════════════════ */}
          {activeTab === "overview" && (
            <div className="grid grid-cols-1 lg:grid-cols-10 gap-4" style={{height: 'calc(100vh - 160px)'}}>

              {/* ── Left 70% ──────────────────────────── */}
              <div className="lg:col-span-7 flex flex-col gap-3">

                {/* Candidate Details — unified card with internal sections */}
                <div className="bg-white border border-slate-200 rounded-2xl" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 8px 24px rgba(15,23,42,0.07)'}}>

                  <div className="px-6 py-2 bg-orange-50 border-b border-orange-100 rounded-t-2xl">
                    <h2 className="text-sm font-semibold text-orange-900">Candidate Details</h2>
                  </div>

                  {/* Contact */}
                  <div className="px-6 py-3">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Contact Information</p>
                    <div className="grid grid-cols-3 gap-x-8 gap-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Email Address</p>
                        <p className="text-sm font-semibold text-slate-900 truncate">{displayEmail(candidate.email)}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Phone Number</p>
                        <p className="text-sm font-semibold text-slate-900">{candidate.phone || "—"}</p>
                      </div>
                    </div>
                  </div>

                  {/* Location */}
                  <div className="border-t border-slate-200/60 px-6 py-3">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Location</p>
                    <div className="grid grid-cols-3 gap-x-8 gap-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Suburb</p>
                        <p className="text-sm font-semibold text-slate-900">{ext.suburb || candidate.city || "—"}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">State</p>
                        <p className="text-sm font-semibold text-slate-900">{candidate.state || "—"}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Postcode</p>
                        <p className="text-sm font-semibold text-slate-900">{ext.postcode || candidate.postcode || "—"}</p>
                      </div>
                    </div>
                  </div>

                  {/* Provider & Consultant */}
                  <div className="border-t border-slate-200/60 px-6 py-3">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Provider &amp; Consultant</p>
                    <div className="grid grid-cols-2 gap-x-8 gap-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Organisation</p>
                        {candidate.provider_id ? (
                          <Link to={`/providers/${candidate.provider_id}`}
                            className="text-sm font-semibold text-[#e88e2e] hover:text-[#c97a20] hover:underline transition-colors truncate block">
                            {candidate.provider_name || "View Provider"}
                          </Link>
                        ) : (
                          <p className="text-sm text-slate-400">Not assigned</p>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Consultant</p>
                        <p className="text-sm font-semibold text-slate-900">{ext.consultant_name || "—"}</p>
                      </div>
                    </div>
                  </div>

                  {/* Work Details */}
                  <div className={`border-t border-slate-200/60 px-6 py-3 bg-slate-50/40 ${!candidate.comments ? 'rounded-b-2xl' : ''}`}>
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Work Details</p>
                    <div className="grid grid-cols-3 gap-x-8 gap-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Work Status</p>
                        <span className={`inline-flex w-fit text-xs font-semibold px-2.5 py-0.5 rounded-full ${statusCfg.bg} ${statusCfg.text}`}>
                          {statusCfg.label}
                        </span>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Benchmark Hours</p>
                        <p className="text-sm font-bold text-slate-900">
                          {candidate.benchmark_hours ? `${candidate.benchmark_hours} hrs / wk` : "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-0.5">Wage Subsidy</p>
                        {candidate.wage_subsidy ? (
                          <div className="flex items-center gap-1.5 text-green-700">
                            <CheckCircle size={12} />
                            <span className="text-sm font-semibold">
                              Eligible{candidate.wage_subsidy_amount
                                ? ` · $${Number(candidate.wage_subsidy_amount).toLocaleString()}`
                                : ""}
                            </span>
                          </div>
                        ) : (
                          <p className="text-sm text-slate-400">Not eligible</p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* General Comments */}
                  {candidate.comments && (
                    <div className="border-t border-slate-200/60 px-6 py-4 bg-orange-50/30 rounded-b-2xl">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">General Comments</p>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">{candidate.comments}</p>
                    </div>
                  )}

                </div>

                {/* ── Xero-style Communication Notes ── */}
                <div className="flex-shrink-0 bg-white border border-slate-200 rounded-2xl overflow-hidden" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.05), 0 4px 12px rgba(15,23,42,0.05)'}}>
                  {/* Header */}
                  <div className="flex items-center justify-between px-5 py-3 bg-amber-50 border-b border-amber-100 rounded-t-2xl gap-3 flex-wrap">
                    <div>
                      <h2 className="text-sm font-semibold text-amber-900">Communication Notes</h2>
                      <p className="text-xs text-amber-700/70 mt-0.5">{notes.length} {notes.length === 1 ? "note" : "notes"} logged</p>
                    </div>

                    {/* Managed By (Staff) Dropdown moved to Communication Notes per user request */}
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-amber-900 whitespace-nowrap">Managed By:</span>
                        {canWrite ? (
                          <div className="relative">
                            <select
                              value={candidate.staff_id || ""}
                              onChange={(e) => updateCandidate.mutate({ staff_id: e.target.value || null } as any)}
                              disabled={updateCandidate.isPending}
                              className="text-xs font-semibold text-slate-800 bg-white border border-amber-300 rounded-lg pl-7 pr-7 py-1.5 shadow-sm hover:border-[#e88e2e] focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/20 focus:border-[#e88e2e] cursor-pointer transition-colors appearance-none min-w-[170px]"
                            >
                              <option value="">— Select Staff —</option>
                              {staffMembers.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                            <User size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-orange-500 pointer-events-none" />
                            <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-slate-800 bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 shadow-sm">
                            {candidate.staff_name || "— Unassigned —"}
                          </div>
                        )}
                      </div>
                      <button onClick={() => refetchNotes()} className="text-xs text-amber-700/60 hover:text-amber-900 border border-amber-200 bg-white rounded-lg px-2 py-1 transition-colors shadow-sm" title="Refresh notes">↻</button>
                    </div>
                  </div>

                  {/* Error state */}
                  {notesError && (
                    <div className="px-5 py-2 bg-red-50 border-b border-red-100 text-xs text-red-600">
                      Failed to load notes — <button onClick={() => refetchNotes()} className="underline font-semibold">Retry</button>
                    </div>
                  )}

                  {/* Compose box */}
                  {canWrite && (
                    <div className="px-5 py-3 bg-amber-50/40 border-b border-amber-100">
                      <textarea
                        value={noteBody}
                        onChange={(e) => setNoteBody(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submitNote(); }}
                        placeholder="Add a communication note… (Ctrl+Enter to save)"
                        rows={2}
                        className="w-full text-sm text-slate-800 bg-white border border-amber-200 rounded-xl px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-400 placeholder:text-slate-400 transition"
                      />
                      {noteError && <p className="text-xs text-red-500 mt-1">{noteError}</p>}
                      <div className="flex justify-end mt-2">
                        <button
                          onClick={submitNote}
                          disabled={noteSubmitting || !noteBody.trim()}
                          className="text-xs font-semibold text-white bg-[#e88e2e] hover:bg-[#d07d20] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg px-4 py-1.5 transition-colors"
                        >
                          {noteSubmitting ? "Saving…" : "Add Note"}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Notes timeline */}
                  <div className="divide-y divide-slate-50 max-h-64 overflow-y-auto">
                    {notes.length === 0 ? (
                      <div className="flex items-center gap-2 px-5 py-3 text-slate-400">
                        <svg className="w-4 h-4 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 8h10M7 12h6m-6 4h10M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z" />
                        </svg>
                        <span className="text-xs">No notes yet{canWrite ? " — add one above" : ""}</span>
                      </div>
                    ) : (
                      notes.map((note) => {
                        const initials   = note.author_name ? note.author_name.split(" ").slice(0,2).map((w:string) => w[0]).join("").toUpperCase() : "?";
                        const colours    = ["bg-violet-500","bg-blue-500","bg-emerald-500","bg-amber-500","bg-pink-500","bg-cyan-500"];
                        const avatarBg   = colours[note.author_id.charCodeAt(0) % colours.length];
                        const noteDate   = new Date(note.created_at);
                        const dateStr    = noteDate.toLocaleDateString("en-AU", { day:"numeric", month:"short", year:"numeric" });
                        const timeStr    = noteDate.toLocaleTimeString("en-AU", { hour:"2-digit", minute:"2-digit" });
                        return (
                          <div key={note.id} className="flex gap-3 px-5 py-3 hover:bg-slate-50/60 transition-colors group">
                            <div className={`w-7 h-7 rounded-full ${avatarBg} flex items-center justify-center flex-shrink-0 mt-0.5`}>
                              <span className="text-[10px] font-bold text-white">{initials}</span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                                <span className="text-xs font-semibold text-slate-900">{note.author_name}</span>
                                <span className="text-[10px] text-slate-400">·</span>
                                <span className="text-[10px] text-slate-400">{dateStr}</span>
                                <span className="text-[10px] text-slate-400">{timeStr}</span>
                              </div>
                              <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">{note.body}</p>
                            </div>
                            {isAdmin && (
                              <button
                                onClick={() => { if (confirm("Delete this note?")) deleteNote.mutate(note.id); }}
                                className="opacity-0 group-hover:opacity-100 flex-shrink-0 text-slate-300 hover:text-red-500 transition-all mt-0.5"
                                title="Delete note"
                              >
                                <X size={12} />
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* ── Vacancies (inline) ─────────────────────────── */}
                <VacanciesTab
                  applications={candidate.applications ?? []}
                  candidateId={id ?? ""}
                  canWrite={canWrite}
                />

                {/* ── Application History — fills remaining height ── */}
                {(() => {
                  const historyApps = (candidate as any).application_history ?? candidate.applications ?? [];
                  const isDummy  = historyApps.length === 0;
                  const displayApps = isDummy ? [
                    { id: "_d1", job_title: "Customer Service Officer", stage: "interview" as ApplicationStage, applied_at: "2026-05-20", score: 7, source: "provider" },
                    { id: "_d2", job_title: "Administration Assistant",  stage: "interview" as ApplicationStage, applied_at: "2026-04-15", score: 5, source: "manual"   },
                    { id: "_d3", job_title: "Retail Sales Associate",    stage: "applied"  as ApplicationStage, applied_at: "2026-03-10", score: 0, source: "job_board" },
                  ] : historyApps;
                  return (
                    <div className="flex-1 min-h-0 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 6px 18px rgba(15,23,42,0.07)'}}>
                      {/* card header */}
                      <div className="flex items-center justify-between px-5 py-2 bg-sky-50 border-b border-sky-100 flex-shrink-0">
                        <h3 className="text-sm font-semibold text-sky-900">
                          Application History
                          {!isDummy && <span className="ml-1.5 text-xs font-normal text-sky-500">({historyApps.length})</span>}
                        </h3>
                        {isDummy && (
                          <span className="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full font-medium">Sample preview</span>
                        )}
                      </div>
                      {/* notice banner for dummy mode */}
                      {isDummy && (
                        <div className="px-5 py-1.5 bg-amber-50/60 border-b border-amber-100 flex-shrink-0">
                          <p className="text-[10px] text-amber-700">Applications will appear here once this candidate applies to a vacancy.</p>
                        </div>
                      )}
                      {/* scrollable row list */}
                      <div className="flex-1 overflow-auto divide-y divide-slate-100">
                        {displayApps.map((app: any) => (
                          <div key={app.id} className={`flex items-center justify-between px-5 py-2.5 hover:bg-blue-50/20 transition-colors ${isDummy ? "opacity-40" : ""}` }>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold text-slate-900 truncate">{app.job_title}</p>
                                {app.deleted_at && (
                                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                                    Removed
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-400 mt-0.5">
                                Applied {fmtDate(app.applied_at)}
                                {app.source && ` · ${app.source}`}
                                {app.deleted_at && ` · Removed ${fmtDate(app.deleted_at)}${app.deleted_by_name ? ` by ${app.deleted_by_name}` : ""}`}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0 ml-4">
                              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${STAGE_BADGE[app.stage as ApplicationStage] ?? "bg-slate-100 text-slate-600"}`}>
                                {stageLabel(app.stage as ApplicationStage)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* ── Right 30% ─────────────────────────── */}
              <div className="lg:col-span-3 flex flex-col gap-3">

                {/* Availability & Employment Support */}
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 6px 18px rgba(15,23,42,0.07)'}}>
                  <div className="px-5 py-2.5 bg-blue-50 border-b border-blue-100 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-blue-900">Availability</h3>
                    {canWrite && (
                      <button onClick={startEdit} className="text-blue-700 hover:text-blue-900 transition-colors" title="Edit Availability Schedule">
                        <Edit2 size={14} />
                      </button>
                    )}
                  </div>
                  <div className="px-5 py-3 space-y-2">
                    <div>
                      <span className="text-base font-bold text-slate-900 tracking-tight block">
                        {candidate.availability || "Monday to Friday"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`inline-flex text-xs font-semibold px-2.5 py-0.5 rounded-full ${statusCfg.bg} ${statusCfg.text}`}>
                          {statusCfg.label}
                        </span>
                        {(ext as any).intention_to_work === "not_suitable" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">Not Suitable</span>
                        )}
                        {(ext as any).intention_to_work === "remove_from_main_list" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">Removed</span>
                        )}
                        {(ext as any).intention_to_work === "suitable" && (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Suitable</span>
                        )}
                      </div>
                      {candidate.benchmark_hours && (
                        <span className="text-xs text-slate-500 font-medium">
                          Benchmark: <span className="font-semibold text-slate-800">{candidate.benchmark_hours}</span> hrs/wk
                        </span>
                      )}
                    </div>
                  </div>

                  {candidate.wage_subsidy && (
                    <div className="border-t border-slate-200/60 bg-slate-50/50 px-5 py-2.5">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Employment Support</p>
                      <div className="flex items-center gap-1.5 text-green-700 mb-1">
                        <CheckCircle size={12} />
                        <span className="text-xs font-semibold">Wage Subsidy Eligible</span>
                      </div>
                      {candidate.wage_subsidy_amount && (
                        <p className="text-lg font-bold text-slate-900 tracking-tight">
                          ${Number(candidate.wage_subsidy_amount).toLocaleString()}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Verification / Compliance */}
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 6px 18px rgba(15,23,42,0.07)'}}>
                  <div className="px-5 py-2.5 bg-green-50 border-b border-green-100 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-green-900">Other Requirements</h3>
                    <button onClick={startEdit} className="text-green-700 hover:text-green-900 transition-colors" title="Edit Other Requirements">
                      <Edit2 size={14} />
                    </button>
                  </div>
                  <div className="px-4 py-2 divide-y divide-slate-100">
                    {([
                      { field: "car"          as const, label: "Vehicle Available",     Icon: Car    },
                      { field: "police_check" as const, label: "Police Check",           Icon: Shield },
                      { field: "wwc"          as const, label: "Working With Children",  Icon: Users  },
                    ]).map(({ field, label, Icon }) => {
                      const val = ext[field];
                      const isYes = val === "yes";
                      const isNo  = val === "no";
                      return (
                        <div key={field} className="flex items-center justify-between py-2">
                          <div className="flex items-center gap-2.5">
                            <Icon size={14} className={isYes ? "text-green-600" : isNo ? "text-red-500" : "text-slate-400"} />
                            <span className="text-sm font-medium text-slate-700">{label}</span>
                          </div>
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                            isYes ? "bg-green-100 text-green-800 ring-1 ring-green-300" :
                            isNo  ? "bg-red-100 text-red-700 ring-1 ring-red-300" :
                            "bg-slate-200/80 text-slate-500"
                          }`}>
                            {isYes ? "Yes" : isNo ? "No" : "Unknown"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Industry Preferences */}
                {(ext.industry_preference ?? []).length > 0 && (
                  <div className="flex-shrink-0 bg-white border border-slate-200 rounded-2xl overflow-hidden" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.05), 0 4px 12px rgba(0,0,0,0.05)'}}>
                    <div className="px-5 py-2 bg-violet-50 border-b border-violet-100">
                      <h3 className="text-sm font-semibold text-violet-900">Industry Preferences</h3>
                    </div>
                    <div className="px-5 py-2 flex flex-wrap gap-1.5">
                      {(ext.industry_preference ?? []).map((ind) => (
                        <span key={ind}
                          className="text-xs font-semibold px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors">
                          {ind}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Documents — fills remaining height */}
                <div className="flex-1 min-h-0 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 6px 18px rgba(15,23,42,0.07)'}}>
                  <div className="flex items-center justify-between px-5 py-2 bg-indigo-50 border-b border-indigo-100 flex-shrink-0">
                    <h3 className="text-sm font-semibold text-indigo-900">
                      Documents{documents.length > 0 && <span className="ml-1.5 text-xs font-normal text-indigo-500">({documents.length})</span>}
                    </h3>
                    {canWrite && (
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => { setDocType("cv"); setShowUpload(true); }}
                          className="flex items-center gap-1 text-xs font-semibold text-white bg-[#e88e2e] hover:bg-[#d07d20] rounded-lg px-2.5 py-1 transition-colors">
                          <Upload size={11} /> Resume
                        </button>
                        <button onClick={() => { setDocType("other"); setShowUpload(true); }}
                          className="flex items-center gap-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg px-2.5 py-1 hover:bg-slate-50 transition-colors">
                          <Upload size={11} /> Document
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 overflow-auto">
                    {documents.length === 0 ? (
                      <div className="flex items-center gap-2.5 px-5 py-3 text-slate-400">
                        <FileText size={14} className="text-slate-300" />
                        <span className="text-xs">No documents uploaded yet{canWrite && " — upload using the buttons above"}.</span>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {documents.map((doc) => {
                          const mime     = (doc.mime_type ?? "").toLowerCase();
                          const isPdf    = mime.includes("pdf");
                          const isImg    = mime.startsWith("image/");
                          const isWord   = mime.includes("word") || mime.includes("officedocument");
                          const iconBg   = isPdf ? "bg-red-50 text-red-500" : isImg ? "bg-sky-50 text-sky-500" : isWord ? "bg-indigo-50 text-indigo-500" : "bg-slate-100 text-slate-500";
                          const token       = localStorage.getItem("token") ?? "";
                          const viewUrl     = `${BASE_URL}/api/candidates/${id}/documents/${doc.id}/view?token=${token}`;
                          const downloadUrl = `${BASE_URL}/api/candidates/${id}/documents/${doc.id}/download?token=${token}`;
                          return (
                            <div key={doc.id} className="flex items-center gap-3 px-5 py-1.5 hover:bg-blue-50/30 transition-colors">
                              <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${iconBg}`}>
                                <FileText size={13} />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-semibold text-slate-900 truncate">{doc.file_name}</p>
                                <p className="text-[10px] text-slate-400">
                                  {fmtDate(doc.created_at)}
                                  {doc.file_size && ` · ${Math.round(doc.file_size / 1024)} KB`}
                                </p>
                              </div>
                              <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${DOC_TYPE_BADGE[doc.document_type] ?? DOC_TYPE_BADGE.other}`}>
                                {DOC_TYPE_LABEL[doc.document_type] ?? doc.document_type}
                              </span>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                <a href={viewUrl} target="_blank" rel="noopener noreferrer"
                                  className="flex items-center gap-1 text-[10px] font-medium text-slate-600 border border-slate-200 hover:border-slate-300 rounded-md px-2 py-0.5 transition-colors">
                                  <Eye size={10} /> View
                                </a>
                                <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
                                  className="flex items-center gap-1 text-[10px] text-slate-500 border border-slate-200 rounded-md px-2 py-0.5 hover:bg-slate-50 transition-colors">
                                  <Download size={10} /> Download
                                </a>
                                {isAdmin && (
                                  <button onClick={() => { if (confirm("Delete this document?")) deleteDoc.mutate(doc.id); }}
                                    className="p-1 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-md transition-colors">
                                    <Trash2 size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

          )}

          {/* ══ TRAINING ═════════════════════════════════════ */}
          {activeTab === "training" && id && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 8px 24px rgba(15,23,42,0.07)'}}>
              <TrainingTab candidateId={id} canWrite={canWriteTraining} candidateName={candidate?.name ?? ""} />
            </div>
          )}

        </div>
        </div>


      {/* ── Upload Dialog ──────────────────────────────────── */}
      {showUpload && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-4">
              {docType === "cv" ? "Upload Resume / CV" : "Upload Document"}
            </h2>
            {uploadError && (
              <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 mb-4">{uploadError}</p>
            )}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Document Type</label>
                <select value={docType} onChange={(e) => setDocType(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/40 focus:border-[#e88e2e]">
                  <option value="cv">Resume / CV</option>
                  <option value="cover_letter">Cover Letter</option>
                  <option value="id">ID Document</option>
                  <option value="certificate">Certificate / Licence</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">File</label>
                <div onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-200 rounded-xl p-5 text-center cursor-pointer hover:border-[#e88e2e] hover:bg-orange-50/30 transition-colors">
                  {docFile ? (
                    <p className="text-sm font-medium text-slate-700">{docFile.name}</p>
                  ) : (
                    <>
                      <Upload size={20} className="text-slate-300 mx-auto mb-2" />
                      <p className="text-sm text-slate-500">Click to select file</p>
                      <p className="text-xs text-slate-400 mt-0.5">PDF, JPG, PNG, DOC — max 10 MB</p>
                    </>
                  )}
                </div>
                <input ref={fileInputRef} type="file" className="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                  onChange={(e) => setDocFile(e.target.files?.[0] ?? null)} />
              </div>
            </div>
            <div className="flex gap-2 justify-end mt-5">
              <button onClick={() => { setShowUpload(false); setDocFile(null); setUploadError(""); }}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors">Cancel</button>
              <button onClick={handleDocUpload}
                className="px-4 py-2 text-sm font-semibold bg-[#e88e2e] text-white rounded-xl hover:bg-[#d07d20] transition-colors">
                Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// VacanciesTab
// ──────────────────────────────────────────────────────────────────────────────
type AppWithDates = {
  id: string;
  job_id?: string;
  job_title?: string;
  stage: string;
  applied_at: string;
  interview_date?: string | null;
  ets_date?: string | null;
  placement_date?: string | null;
  placement_id?: string | null;
  placement_status?: string | null;
  placement_end_date?: string | null;
  placement_notes?: string | null;
  placement_termination_reason?: string | null;
  source?: string;
  employer_name?: string;
  score?: number;
};



const STAGE_BADGE2: Record<string, string> = {
  applied:   "bg-blue-100 text-blue-700",
  screening: "bg-purple-100 text-purple-700",
  interview: "bg-amber-100 text-amber-700",
  ets:       "bg-orange-100 text-orange-700",
  hired:     "bg-green-100 text-green-700",
  rejected:  "bg-red-100 text-red-500",
};

function InlineDateCellDetail({
  appId,
  field,
  value,
  onSaved,
  validate,
  allowClear,
  min,
  max,
}: {
  appId: string;
  field: "applied_at" | "interview_date" | "ets_date" | "placement_date";
  value?: string | null;
  onSaved: () => void;
  validate?: (newDate: string | null) => string | null;
  allowClear?: boolean;
  min?: string;
  max?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState<string | null>(null);

  async function clearValue() {
    setError(null);
    setSaving(true);
    try {
      await api.patch(`/applications/${appId}`, { [field]: null });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.error ?? e?.message ?? "Error");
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
    }
    finally { setSaving(false); setEditing(false); }
  }

  if (editing) {
    return (
      <div className="flex flex-col gap-1">
        <input
          type="date"
          autoFocus
          min={min}
          max={max}
          defaultValue={value ? (toYYYYMMDD(value) || "") : ""}
          onBlur={() => { setEditing(false); setError(null); }}
          onChange={handleChange}
          className="border border-[#e88e2e] rounded-lg px-2 py-1 text-xs focus:outline-none w-36"
        />
        {allowClear && <button type="button" onClick={clearValue} className="text-red-500 text-[10px] px-1.5 py-0.5 mt-1 border rounded bg-red-50 hover:bg-red-100 self-start">Clear</button>}
        {error && <span className="text-[10px] text-red-500 leading-tight max-w-[150px]">{error}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1">
        <button
          onClick={() => setEditing(true)}
          disabled={saving}
          className="group flex items-center gap-1 text-xs transition-colors hover:text-[#e88e2e] text-left"
        >
          {saving ? <span className="text-slate-400">Saving…</span>
            : value
              ? <><span className="font-medium text-slate-800">{fmtDate(value)}</span>
                  <Pencil size={9} className="ml-0.5 text-slate-300 group-hover:text-[#e88e2e] opacity-0 group-hover:opacity-100 transition-opacity" /></>
              : <span className="italic text-slate-300 group-hover:text-[#e88e2e]/60">+ set</span>}
        </button>
        {allowClear && value && !saving && (
          <button
            onClick={() => {
              const msg =
                field === "placement_date"
                  ? "Remove this placement date and its linked placement record?"
                  : "Clear this date?";
              if (confirm(msg)) clearValue();
            }}
            className="text-slate-300 hover:text-red-500 transition-colors"
            title={field === "placement_date" ? "Clear placement date" : "Clear date"}
          >
            <X size={10} />
          </button>
        )}
      </div>
      {error && <span className="text-[10px] text-red-500 leading-tight max-w-[150px]">{error}</span>}
    </div>
  );
}

export function VacanciesTab({
  applications,
  candidateId,
  canWrite,
}: {
  applications: AppWithDates[];
  candidateId: string;
  canWrite: boolean;
}) {
  const queryClient       = useQueryClient();
  const [adding, setAdding]         = useState(false);
  const [selectedJob, setSelectedJob] = useState("");
  const [editingPlacement, setEditingPlacement] = useState<any | null>(null);

  const { data: openJobs = [], isLoading: isLoadingJobs } = useQuery<{ id: string; title: string; job_number?: string; status?: string }[]>({
    queryKey: ["jobs-available-for-candidate"],
    queryFn: async () => {
      const res = await api.get<any>("/jobs?limit=200");
      const list: any[] = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
      return list.filter((j) => j && j.status !== "archived" && j.status !== "closed");
    },
  });

  const appliedJobIds = new Set(applications.map((a) => a.job_id).filter(Boolean));
  const availableJobs = openJobs.filter((j) => !appliedJobIds.has(j.id));

  const addToVacancy = useMutation({
    mutationFn: ({ job_id }: { job_id: string }) =>
      api.post("/applications", { job_id, candidate_id: candidateId, source: "manual" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] });
      setAdding(false);
      setSelectedJob("");
    },
  });

  const updateStage = useMutation({
    mutationFn: ({ appId, stage }: { appId: string; stage: string }) =>
      api.patch(`/applications/${appId}`, { stage }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] }),
  });

  const deleteApplication = useMutation({
    mutationFn: (appId: string) => api.delete(`/applications/${appId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] });
      queryClient.invalidateQueries({ queryKey: ["applications"] });
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  function handleAdd() {
    if (!selectedJob) return;
    addToVacancy.mutate({ job_id: selectedJob });
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl" style={{boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 8px 24px rgba(15,23,42,0.07)'}}>
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 bg-slate-50 border-b border-slate-200 rounded-t-2xl">
        <h3 className="text-sm font-semibold text-slate-900">
          Vacancies Applied
          <span className="ml-2 text-xs font-normal text-slate-400">({applications.length})</span>
        </h3>
        {canWrite && (
          <button
            onClick={() => setAdding((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold bg-[#e88e2e] hover:bg-[#d07d20] text-white px-3 py-1.5 rounded-lg transition-colors"
          >
            + Add to Vacancy
          </button>
        )}
      </div>

      {/* Add to vacancy inline form */}
      {adding && (
        <div className="flex items-center gap-3 px-5 py-3 border-b border-slate-100 bg-orange-50/40 relative z-30">
          <div className="flex-1 min-w-[240px]">
            <SearchableSelect
              options={availableJobs.map((j) => ({
                value: j.id,
                label: `${j.title}${j.job_number ? ` (#${j.job_number})` : ""}${j.status === "draft" ? " (Draft)" : ""}`,
              }))}
              value={selectedJob}
              onChange={setSelectedJob}
              placeholder={
                isLoadingJobs
                  ? "Loading vacancies…"
                  : availableJobs.length === 0
                    ? "No available vacancies"
                    : "Search and select a vacancy…"
              }
              hideAllOption
              className="w-full"
            />
          </div>
          <button
            onClick={handleAdd}
            disabled={!selectedJob || addToVacancy.isPending}
            className="px-4 py-2 text-sm font-semibold bg-[#e88e2e] text-white rounded-xl hover:bg-[#d07d20] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            {addToVacancy.isPending ? "Adding…" : "Add"}
          </button>
          <button
            onClick={() => { setAdding(false); setSelectedJob(""); }}
            className="px-3 py-2 text-sm text-slate-500 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Table */}
      {applications.length === 0 ? (
        <div className="py-10 text-center text-slate-400 text-sm">
          No vacancy applications yet{canWrite && " — use the button above to link one"}.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr>
                {["Vacancy / Job","Status","Applied","Interview Date","ETS Date","Placement Date",""].map((h) => (
                  <th key={h} className="text-left px-4 py-2.5 text-xs font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {applications.map((app) => (
                <tr key={app.id} className="border-b hover:bg-slate-50/60 transition-colors">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900 text-sm">{app.job_title ?? "(No title)"}</p>
                    {app.source && <p className="text-[10px] text-slate-400">{app.source}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${STAGE_BADGE2[app.stage] ?? "bg-slate-100 text-slate-600"}`}>
                      {stageLabel(app.stage)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {canWrite ? (
                      <InlineDateCellDetail
                        appId={app.id}
                        field="applied_at"
                        value={app.applied_at}
                        onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] })}
                        allowClear
                        max={toYYYYMMDD(app.placement_date || app.ets_date || app.interview_date) || undefined}
                        validate={(d) => {
                          if (app.placement_date) {
                            const err = validateNotAfterDate(d, app.placement_date, "Placement Date");
                            if (err) return err;
                          }
                          if (app.ets_date) {
                            const err = validateNotAfterDate(d, app.ets_date, "ETS Date");
                            if (err) return err;
                          }
                          if (app.interview_date) {
                            const err = validateNotAfterDate(d, app.interview_date, "Interview Date");
                            if (err) return err;
                          }
                          return null;
                        }}
                      />
                    ) : (
                      <span className="text-xs text-slate-500 whitespace-nowrap">{fmtDate(app.applied_at)}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canWrite ? (
                      <InlineDateCellDetail
                        appId={app.id}
                        field="interview_date"
                        value={app.interview_date}
                        onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] })}
                        allowClear
                        min={toYYYYMMDD(app.applied_at) || undefined}
                        validate={(d) => validateNotBeforeApplied(d, app.applied_at)}
                      />
                    ) : (
                      <span className="text-xs text-slate-600">{fmtDate(app.interview_date)}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canWrite ? (
                      <InlineDateCellDetail
                        appId={app.id}
                        field="ets_date"
                        value={app.ets_date}
                        onSaved={() => queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] })}
                        allowClear
                        min={toYYYYMMDD(app.applied_at) || undefined}
                        validate={(d) => validateNotBeforeApplied(d, app.applied_at)}
                      />
                    ) : (
                      <span className="text-xs text-slate-600">{fmtDate(app.ets_date)}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1">
                      {canWrite ? (
                        <InlineDateCellDetail
                          appId={app.id}
                          field="placement_date"
                          value={app.placement_date}
                          onSaved={() => {
                            queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] });
                            queryClient.invalidateQueries({ queryKey: ["placements"] });
                            queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
                            queryClient.invalidateQueries({ queryKey: ["dashboard"] });
                          }}
                          allowClear
                          min={toYYYYMMDD(app.applied_at) || undefined}
                          validate={(d) => validateNotBeforeApplied(d, app.applied_at)}
                        />
                      ) : (
                        <span className="text-xs text-slate-600">{fmtDate(app.placement_date)}</span>
                      )}

                      {app.placement_id && (
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          {(() => {
                            const st = app.placement_status || "active";
                            const isEnd = st === "terminated" || st === "resigned" || st === "completed" || !!app.placement_end_date;
                            return (
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full capitalize ${
                                st === "active" ? "bg-green-100 text-green-700" :
                                st === "resigned" ? "bg-orange-100 text-orange-700" :
                                st === "terminated" ? "bg-red-100 text-red-700" :
                                st === "completed" ? "bg-blue-100 text-blue-700" :
                                "bg-slate-100 text-slate-600"
                              }`}>
                                {st}
                              </span>
                            );
                          })()}
                          {canWrite && (
                            <button
                              onClick={() => setEditingPlacement(app)}
                              className="text-[10px] font-medium text-slate-400 hover:text-[#e88e2e] underline transition-colors"
                              title="Edit status, end date, or termination reason"
                            >
                              Edit / End
                            </button>
                          )}
                        </div>
                      )}
                      {app.placement_status !== "active" && app.placement_end_date && (
                        <span className="text-[10px] text-slate-400 leading-tight">
                          Ended: {fmtDate(app.placement_end_date)}
                        </span>
                      )}
                    </div>
                  </td>
                  {canWrite && (
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => { if (confirm(`Remove this vacancy application?`)) deleteApplication.mutate(app.id); }}
                        className="p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                        title="Remove application">
                        <Trash2 size={13} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingPlacement && (
        <EditCandidatePlacementModal
          app={editingPlacement}
          candidateId={candidateId}
          onClose={() => setEditingPlacement(null)}
          onSaved={() => {
            queryClient.invalidateQueries({ queryKey: ["candidate", candidateId] });
            queryClient.invalidateQueries({ queryKey: ["placements"] });
            queryClient.invalidateQueries({ queryKey: ["candidate-pool"] });
          }}
        />
      )}
    </div>
  );
}

function EditCandidatePlacementModal({
  app,
  candidateId,
  onClose,
  onSaved,
}: {
  app: any;
  candidateId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [status, setStatus]         = useState<string>(app.placement_status || "active");
  const [endDate, setEndDate]       = useState<string>(app.placement_end_date ? String(app.placement_end_date).slice(0, 10) : "");
  const [termReason, setTermReason] = useState<string>(app.placement_termination_reason || "");
  const [notes, setNotes]           = useState<string>(app.placement_notes || "");
  const [saving, setSaving]         = useState(false);
  const [error, setError]           = useState<string | null>(null);

  async function handleSave() {
    if (!app.placement_id) return;
    if (status === "active") {
      setSaving(true);
      setError(null);
      try {
        await api.patch(`/placements/${app.placement_id}`, {
          employment_status: "active",
          end_date: null,
          termination_reason: null,
          notes: notes || null,
        });
        onSaved();
        onClose();
      } catch (e: any) {
        setError(e?.response?.data?.error || e?.message || "Failed to update placement");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (endDate && app.placement_date) {
      const endIso = toYYYYMMDD(endDate);
      const startIso = toYYYYMMDD(app.placement_date);
      if (endIso && startIso && endIso < startIso) {
        setError(`End date (${fmtDate(endDate)}) cannot be earlier than placement start date (${fmtDate(app.placement_date)}).`);
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      await api.patch(`/placements/${app.placement_id}`, {
        employment_status: status,
        end_date: endDate || null,
        termination_reason: termReason || null,
        notes: notes || null,
      });
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || "Failed to update placement");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-semibold text-slate-900 text-base">Edit Placement Details</h3>
            <p className="text-xs text-slate-400 mt-0.5">{app.job_title ?? "Job Placement"}</p>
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

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Placement Status</label>
            <select
              value={status}
              onChange={(e) => {
                const newSt = e.target.value;
                setStatus(newSt);
                if (newSt === "active") {
                  setEndDate("");
                  setTermReason("");
                }
              }}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
            >
              <option value="active">Active</option>
              <option value="terminated">Terminated</option>
              <option value="resigned">Resigned</option>
              <option value="completed">Completed</option>
            </select>
          </div>

          {status !== "active" ? (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Date of Termination / End Date
                </label>
                <input
                  type="date"
                  min={toYYYYMMDD(app.placement_date) || undefined}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                />
                <p className="text-[11px] text-slate-400 mt-1">Set for resignations, terminations, or placement end</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Reason for Termination / Resignation</label>
                <input
                  type="text"
                  value={termReason}
                  onChange={(e) => setTermReason(e.target.value)}
                  placeholder="e.g. Resigned to move interstate, performance, medical..."
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
                />
              </div>
            </>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-500">
              Active placements do not have an end date. If the candidate has completed, resigned, or left this role, change status above.
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Additional Notes</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Add context or details..."
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]"
            />
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-3 border-t border-slate-100">
          <button onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold bg-[#e88e2e] text-white rounded-xl hover:bg-[#d07d20] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Details"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TrainingTab({ candidateId, canWrite, candidateName }: { candidateId: string; canWrite: boolean; candidateName: string }) {
  const { data: rawEnrolments = [], isLoading } = useCandidateTrainings(candidateId);
  const enrolments = [...rawEnrolments].sort((a, b) => {
    const aVal = a.created_at ?? a.id ?? "";
    const bVal = b.created_at ?? b.id ?? "";
    return bVal > aVal ? 1 : bVal < aVal ? -1 : 0;
  });
  const [showDialog, setShowDialog] = useState(false);
  const [editingEnrolment, setEditingEnrolment] = useState<CandidateTraining | null>(null);
  const [invoicingEnrolment, setInvoicingEnrolment] = useState<CandidateTraining | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-900 tracking-tight">
          Training history
          <span className="text-slate-400 font-normal ml-1">({enrolments.length})</span>
        </h2>
        {canWrite && (
          <button
            onClick={() => { setEditingEnrolment(null); setShowDialog(true); }}
            className="px-3 py-1.5 text-xs rounded-lg bg-[#e88e2e] text-white hover:bg-[#d07d20]"
          >
            + Enrol
          </button>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-500">Loading...</p>
      ) : enrolments.length === 0 ? (
        <p className="text-sm text-slate-400">No training records.</p>
      ) : (
        <div className="overflow-hidden border border-slate-100 rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="text-left px-4 py-2.5">Course</th>
                <th className="text-left px-4 py-2.5">Provider</th>
                <th className="text-left px-4 py-2.5">Status</th>
                <th className="text-left px-4 py-2.5">Start</th>
                <th className="text-left px-4 py-2.5">End</th>
                <th className="text-left px-4 py-2.5">Cert Received</th>
                <th className="px-4 py-2.5"></th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {enrolments.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5 text-slate-900">
                    {e.training_name}
                    {e.training_code && <span className="text-xs text-slate-400 ml-1">({e.training_code})</span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500">{e.provider_name || "—"}</td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs ${TRAINING_BADGE[e.status]}`}>
                      {e.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-500">{fmtDate(e.start_date)}</td>
                  <td className="px-4 py-2.5 text-slate-500">{fmtDate(e.end_date)}</td>
                  <td className="px-4 py-2.5 text-slate-500">{e.certificate_received === true ? "Yes" : e.certificate_received === false ? "No" : "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {canWrite && (
                      <button
                        onClick={() => { setEditingEnrolment(e); setShowDialog(true); }}
                        className="text-xs text-slate-500 hover:underline"
                      >
                        Edit
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <InvoiceCell enrolment={e} onGenerate={setInvoicingEnrolment} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showDialog && (
        <EnrolmentDialog
          candidateId={candidateId}
          enrolment={editingEnrolment}
          onClose={() => { setShowDialog(false); setEditingEnrolment(null); }}
        />
      )}

      {invoicingEnrolment && (
        <GenerateInvoiceDialog
          enrolment={invoicingEnrolment}
          candidateName={candidateName}
          defaultUnitPrice={null}
          onClose={() => setInvoicingEnrolment(null)}
          onSuccess={() => setInvoicingEnrolment(null)}
        />
      )}
    </div>
  );
}

function InvoiceCell({ enrolment, onGenerate }: { enrolment: CandidateTraining; onGenerate: (e: CandidateTraining) => void }) {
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
