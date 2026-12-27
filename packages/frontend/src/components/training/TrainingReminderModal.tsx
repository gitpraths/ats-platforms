import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { Mail, Send, X, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "../../lib/api";
import type { CandidateTraining } from "../../types";

interface Props {
  enrolment: CandidateTraining;
  onClose: () => void;
}

export function TrainingReminderModal({ enrolment, onClose }: Props) {
  const defaultSubject = `Reminder: Complete Your Training Enrolment — ${enrolment.training_name || "WorkVision Training"}`;
  const defaultBody = `Hi ${enrolment.candidate_name || "there"},

This is a friendly reminder regarding your enrolment in ${enrolment.training_name || "your training course"}.

Our records show your enrolment is currently ${String(enrolment.status || "enrolled").replace("_", " ")}. Please complete any remaining steps or contact our team if you need any assistance getting started.

We are here to support you every step of the way!`;

  const [toEmail, setToEmail] = useState((enrolment as any).candidate_email || "");
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    // Load preview (and candidate email from backend if not in list row)
    api
      .post<{ to_email: string; subject: string; body: string }>(`/candidate-trainings/${enrolment.id}/remind`, {
        dry_run: true,
      })
      .then((res) => {
        if (res?.to_email) setToEmail(res.to_email);
      })
      .catch(() => {});
  }, [enrolment.id]);

  const sendMutation = useMutation({
    mutationFn: () =>
      api.post<{ sent: boolean; to_email: string }>(`/candidate-trainings/${enrolment.id}/remind`, {
        to_email: toEmail.trim(),
        subject: subject.trim(),
        body: body.trim(),
      }),
    onSuccess: (res) => {
      setErrorMsg("");
      setSentTo(res?.to_email || toEmail.trim());
    },
    onError: (err: any) => {
      setErrorMsg(err?.message || err?.error || "Failed to send reminder email");
    },
  });

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Mail size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Send Training Reminder</h2>
              <p className="text-xs text-slate-500">{enrolment.candidate_name} · {enrolment.training_name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3.5">
          {sentTo ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-center space-y-2">
              <CheckCircle2 size={30} className="text-emerald-600 mx-auto" />
              <p className="font-semibold text-emerald-900">Reminder Email Sent!</p>
              <p className="text-xs text-emerald-700">
                Delivered to <strong>{sentTo}</strong> from <code>noreply@workvision.com.au</code>.
              </p>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-3 py-2">
                  <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Candidate Email *</label>
                <input
                  type="email"
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  placeholder="candidate@example.com"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Subject</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Message</label>
                <textarea
                  rows={6}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
                />
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-slate-50 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70 rounded-lg"
          >
            {sentTo ? "Done" : "Cancel"}
          </button>
          {!sentTo && (
            <button
              type="button"
              disabled={!toEmail.trim() || !body.trim() || sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
              className="flex items-center gap-1.5 px-4 py-1.5 bg-[#e88e2e] hover:bg-[#d07d20] disabled:opacity-40 text-white rounded-lg text-xs font-semibold"
            >
              <Send size={13} /> {sendMutation.isPending ? "Sending..." : "Send Reminder"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
