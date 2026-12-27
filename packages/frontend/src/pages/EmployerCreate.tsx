import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Save, ExternalLink } from "lucide-react";
import { api } from "../lib/api";
import { toTitleCase } from "../lib/utils";
import type { Employer } from "../types";
import EmployerWelcomeLetterModal from "../components/EmployerWelcomeLetterModal";

export default function EmployerCreate() {
  const { id } = useParams<{ id?: string }>();
  const isEdit = !!id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [form, setForm] = useState({
    name: "", industry: "", website: "", description: "",
    contact_name: "", contact_email: "", contact_phone: "", address: "", postcode: "", suburb: "", state: "", abn: "", is_active: true,
  });
  const [error, setError] = useState("");
  const [createdEmployer, setCreatedEmployer] = useState<Employer | null>(null);
  const [postcodeLoading, setPostcodeLoading] = useState(false);
  const [suburbOptions, setSuburbOptions] = useState<{ suburb: string; state: string }[]>([]);

  const { data: existing } = useQuery<Employer & { postcode?: string; suburb?: string; state?: string }>({
    queryKey: ["employer", id],
    queryFn: () => api.get<Employer>(`/employers/${id}`),
    enabled: isEdit,
  });

  const lookupPostcode = useCallback(async (postcode: string) => {
    if (postcode.length !== 4) return;
    setPostcodeLoading(true);
    try {
      const res = await api.get<{ suburb: string; state: string }[]>(`/postcodes/${postcode}`);
      if (res && res.length === 1) {
        setForm((f) => ({ ...f, suburb: res[0].suburb, state: res[0].state }));
        setSuburbOptions([]);
      } else if (res && res.length > 1) {
        setSuburbOptions(res);
        setForm((f) => ({ ...f, suburb: "", state: res[0].state }));
      }
    } catch {
      // Ignore errors for now
    } finally {
      setPostcodeLoading(false);
    }
  }, []);

  // Pre-fill form when existing data loads
  useEffect(() => {
    if (existing) {
      setForm({
        name:          existing.name          ?? "",
        industry:      existing.industry      ?? "",
        website:       existing.website       ?? "",
        description:   existing.description   ?? "",
        contact_name:  existing.contact_name  ?? "",
        contact_email: existing.contact_email ?? "",
        contact_phone: existing.contact_phone ?? "",
        address:       existing.address       ?? "",
        postcode:      existing.postcode      ?? "",
        suburb:        existing.suburb        ?? "",
        state:         existing.state         ?? "",
        abn:           existing.abn           ?? "",
        is_active:     existing.is_active     ?? true,
      });
    }
  }, [existing]);

  const save = useMutation({
    mutationFn: (body: typeof form) =>
      isEdit
        ? api.put<Employer>(`/employers/${id}`, body)
        : api.post<Employer>("/employers", body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["employers"] });
      if (isEdit) {
        navigate(`/employers/${data.id}`);
      } else {
        setCreatedEmployer(data);
      }
    },
    onError: (err: Error) => setError(err.message),
  });

  function set(field: keyof typeof form, value: string | boolean) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError("Company name is required."); return; }
    setError("");
    const cleanName = toTitleCase(form.name.trim());
    const cleanContact = form.contact_name ? toTitleCase(form.contact_name.trim()) : "";
    const cleanSuburb = form.suburb ? toTitleCase(form.suburb.trim()) : "";
    save.mutate({ ...form, name: cleanName, contact_name: cleanContact, suburb: cleanSuburb });
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <Link to={isEdit ? `/employers/${id}` : "/employers"}
        className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 mb-6">
        <ArrowLeft size={15} /> {isEdit ? "Back to Employer" : "Back to Employers"}
      </Link>

      <h1 className="text-3xl font-semibold text-slate-900 tracking-tight mb-6">
        {isEdit ? "Edit Employer" : "Add Employer"}
      </h1>

      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm p-6 space-y-4">
        {error && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Company Name *</label>
            <input value={form.name} onChange={(e) => set("name", e.target.value)}
              onBlur={() => set("name", toTitleCase(form.name))}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Industry</label>
            <input value={form.industry} onChange={(e) => set("industry", e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Website</label>
            <input type="url" value={form.website} onChange={(e) => set("website", e.target.value)}
              placeholder="https://"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
          <textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={3}
            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
        </div>

        <div className="border-t pt-4">
          <p className="text-xs font-semibold text-slate-500 uppercase mb-3">Contact Details</p>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Contact Name</label>
              <input value={form.contact_name} onChange={(e) => set("contact_name", e.target.value)}
                onBlur={() => set("contact_name", toTitleCase(form.contact_name))}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Contact Email</label>
              <input type="email" value={form.contact_email} onChange={(e) => set("contact_email", e.target.value)}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Contact Phone</label>
              <input type="tel" value={form.contact_phone} onChange={(e) => {
                const val = e.target.value.replace(/\D/g, "");
                e.target.value = val;
                set("contact_phone", val);
              }}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 mb-1">
                <label className="block text-xs font-medium text-slate-600">ABN</label>
                <a href="https://abr.business.gov.au" target="_blank" rel="noopener noreferrer"
                  className="text-[#e88e2e] hover:text-[#d07d20] flex items-center gap-0.5 text-[10px] font-medium"
                  title="Lookup ABN">
                  <ExternalLink size={10} /> Lookup
                </a>
              </div>
              <input value={form.abn} onChange={(e) => set("abn", e.target.value)}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
            </div>
          </div>
        </div>

        <div className="border-t pt-4">
          <p className="text-xs font-semibold text-slate-500 uppercase mb-3">Location</p>
          <div className="grid sm:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Postcode</label>
              <div className="relative">
                <input
                  type="text"
                  maxLength={4}
                  value={form.postcode}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "");
                    set("postcode", val);
                    if (val.length === 4) lookupPostcode(val);
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400 pr-8"
                  placeholder="e.g. 2000"
                />
                {postcodeLoading && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-[#e88e2e] border-t-transparent rounded-full animate-spin" />
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Suburb</label>
              {suburbOptions.length > 0 ? (
                <select
                  value={form.suburb}
                  onChange={(e) => set("suburb", e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
                >
                  <option value="" disabled>Select suburb...</option>
                  {suburbOptions.map((opt) => (
                    <option key={opt.suburb} value={opt.suburb}>{opt.suburb}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={form.suburb}
                  onChange={(e) => set("suburb", e.target.value)}
                  onBlur={() => set("suburb", toTitleCase(form.suburb))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400 bg-slate-50"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">State</label>
              <input
                type="text"
                value={form.state}
                onChange={(e) => set("state", e.target.value.toUpperCase())}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400 bg-slate-50"
                placeholder="e.g. NSW"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Street Address</label>
            <textarea value={form.address} onChange={(e) => set("address", e.target.value)} rows={2}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400" />
          </div>
        </div>

        {isEdit && (
          <div className="flex items-center gap-3">
            <label className="text-sm font-medium text-slate-700">Active</label>
            <button type="button" onClick={() => set("is_active", !form.is_active)}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                form.is_active ? "bg-[#e88e2e]" : "bg-slate-200"
              }`}>
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                form.is_active ? "translate-x-5" : "translate-x-1"
              }`} />
            </button>
          </div>
        )}

        <div className="flex gap-3 justify-end pt-2">
          <Link to={isEdit ? `/employers/${id}` : "/employers"}
            className="px-4 py-2 text-sm text-slate-600 border rounded-lg hover:bg-slate-50">
            Cancel
          </Link>
          <button type="submit" disabled={save.isPending}
            className="flex items-center gap-1.5 px-4 py-2 text-sm bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] disabled:opacity-50">
            <Save size={14} /> {save.isPending ? "Saving..." : "Save Employer"}
          </button>
        </div>
      </form>
      {createdEmployer && (
        <EmployerWelcomeLetterModal
          employer={createdEmployer}
          open={true}
          title={`Employer Created — Send Welcome Letter to ${createdEmployer.name}?`}
          skipLabel="Skip & View Employer"
          onClose={() => {
            const targetId = createdEmployer.id;
            setCreatedEmployer(null);
            navigate(`/employers/${targetId}`);
          }}
        />
      )}
    </div>
  );
}
