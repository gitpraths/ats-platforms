import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Mail, Send, X, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "../lib/api";
import type { Employer, User } from "../types";

interface Props {
  employer: Pick<Employer, "id" | "name" | "contact_name" | "contact_email">;
  open: boolean;
  onClose: () => void;
  title?: string;
  skipLabel?: string;
}

export default function EmployerWelcomeLetterModal({
  employer,
  open,
  onClose,
  title = "Send Employer Welcome Letter",
  skipLabel = "Close",
}: Props) {
  const { data: me } = useQuery<User>({
    queryKey: ["me"],
    queryFn: () => api.get<User>("/users/me"),
    enabled: open,
  });

  const defaultSubject = `Welcome to WorkVision Australia — ${employer.name}`;
  const defaultBody = `Dear ${employer.contact_name || employer.name},

Welcome to WorkVision Australia! We are delighted to partner with ${employer.name} to support your hiring and workforce needs.

Our recruitment team works closely with employers across Australia to connect you with job-ready, pre-screened candidates tailored to your roles, along with ongoing post-placement support and wage subsidy guidance where eligible.

Whenever you have a new vacancy or workforce requirement, simply reach out to our team and we will take care of the rest.

We look forward to a successful partnership with you.`;

  const [toEmail, setToEmail] = useState(employer.contact_email || "");
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (open) {
      setToEmail(employer.contact_email || "");
      setSubject(`Welcome to WorkVision Australia — ${employer.name}`);
      setBody(defaultBody);
      setSentTo(null);
      setErrorMsg("");
    }
  }, [open, employer.id, employer.name, employer.contact_name, employer.contact_email]);

  const sendMutation = useMutation({
    mutationFn: () =>
      api.post<{ sent: boolean; to_email: string }>(`/employers/${employer.id}/welcome-letter`, {
        to_email: toEmail.trim(),
        subject: subject.trim(),
        body: body.trim(),
      }),
    onSuccess: (res) => {
      setErrorMsg("");
      setSentTo(res?.to_email || toEmail.trim());
    },
    onError: (err: any) => {
      setErrorMsg(err?.message || err?.error || "Failed to send welcome letter");
    },
  });

  if (!open) return null;

  const signaturePreview =
    me?.email_signature?.trim() ||
    `Kind regards,\n${me?.name || "WorkVision Recruitment Team"}\nWorkVision Australia\nwww.workvision.com.au`;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-100 text-[#e88e2e] flex items-center justify-center">
              <Mail size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <p className="text-xs text-slate-500">Sent from noreply@workvision.com.au with your staff email signature</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {sentTo ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-center space-y-2">
              <CheckCircle2 size={32} className="text-emerald-600 mx-auto" />
              <p className="font-semibold text-emerald-900">Welcome Letter Sent!</p>
              <p className="text-sm text-emerald-700">
                Delivered to <strong>{sentTo}</strong> from <code>noreply@workvision.com.au</code>.
              </p>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-3.5 py-2.5">
                  <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">To (Employer Email) *</label>
                  <input
                    type="email"
                    value={toEmail}
                    onChange={(e) => setToEmail(e.target.value)}
                    placeholder="employer@company.com.au"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">From</label>
                  <input
                    type="text"
                    readOnly
                    value="WorkVision Australia <noreply@workvision.com.au>"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-slate-50 text-slate-500 cursor-not-allowed"
                  />
                </div>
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
                <label className="block text-xs font-medium text-slate-600 mb-1">Welcome Letter Message</label>
                <textarea
                  rows={8}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30 font-sans leading-relaxed"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Appended Staff Signature
                  </span>
                  <a href="/profile" className="text-[11px] text-[#e88e2e] hover:underline font-medium">
                    Edit in Profile
                  </a>
                </div>
                <pre className="text-xs text-slate-600 whitespace-pre-wrap font-sans">{signaturePreview}</pre>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/70 rounded-lg font-medium transition"
          >
            {sentTo ? "Done" : skipLabel}
          </button>
          {!sentTo && (
            <button
              type="button"
              disabled={!toEmail.trim() || !body.trim() || sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#e88e2e] hover:bg-[#d07d20] disabled:opacity-40 text-white rounded-lg text-sm font-semibold transition"
            >
              <Send size={14} /> {sendMutation.isPending ? "Sending..." : "Send Welcome Letter"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
