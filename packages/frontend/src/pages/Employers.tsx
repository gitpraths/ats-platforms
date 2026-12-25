import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Edit2, Briefcase, Lock, Trash2, Download } from "lucide-react";
import { api } from "../lib/api";
import { exportToExcel } from "../lib/excelExport";
import type { Employer } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import Pagination from "../components/Pagination";
import DeleteConfirmDialog from "../components/DeleteConfirmDialog";
import CreateJobDialog from "../components/CreateJobDialog";

export default function Employers() {
  const { user } = useAuth();
  const { hasPermission, isSuperAdmin } = usePermissions();
  const canView = hasPermission("employers:view");
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [industry, setIndustry] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [jobDialogOpen, setJobDialogOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["employers", search, industry, stateFilter, page],
    queryFn: () =>
      api.list<Employer>(
        `/employers?page=${page}&limit=20&search=${encodeURIComponent(search)}&industry=${encodeURIComponent(industry)}${stateFilter !== "all" ? `&state=${encodeURIComponent(stateFilter)}` : ""}`
      ),
    enabled: canView,
  });

  async function handleExportExcel() {
    setExporting(true);
    try {
      const res = await api.list<Employer>(
        `/employers?page=1&limit=1000&search=${encodeURIComponent(search)}&industry=${encodeURIComponent(industry)}${stateFilter !== "all" ? `&state=${encodeURIComponent(stateFilter)}` : ""}`
      );
      exportToExcel(
        res.data ?? [],
        [
          { header: "Company", accessor: (e) => e.name },
          { header: "Industry", accessor: (e) => e.industry || "" },
          { header: "State", accessor: (e) => e.state || "" },
          { header: "Suburb", accessor: (e) => e.suburb || "" },
          { header: "Contact Name", accessor: (e) => e.contact_name || "" },
          { header: "Contact Email", accessor: (e) => e.contact_email || "" },
          { header: "Contact Phone", accessor: (e) => e.contact_phone || "" },
          { header: "Open Vacancies", accessor: (e) => e.open_jobs_count ?? 0 },
          { header: "Total Vacancies", accessor: (e) => e.total_jobs_count ?? 0 },
          { header: "Status", accessor: (e) => (e.is_active ? "Active" : "Inactive") },
        ],
        "WorkVision_Employers",
        "Employers"
      );
    } finally {
      setExporting(false);
    }
  }

  const deactivate = useMutation({
    mutationFn: (id: string) => api.delete(`/employers/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["employers"] }),
    onError: (err: any) => alert(err?.message || err?.error || "Failed to deactivate employer"),
  });

  const activate = useMutation({
    mutationFn: (id: string) => api.post(`/employers/${id}/activate`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["employers"] }),
    onError: (err: any) => alert(err?.message || err?.error || "Failed to activate employer"),
  });

  const deletePermanent = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api.delete(`/employers/${id}?permanent=true`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employers"] });
      setSelectedIds(new Set());
      setDeleteTarget(null);
      setDeleteError("");
    },
    onError: (err: any) => setDeleteError(err?.message || err?.error || "Failed to delete employer"),
  });

  const employers = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  const allSelected = employers.length > 0 && employers.every((e) => selectedIds.has(e.id));
  function toggleAll() {
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        employers.forEach((e) => next.delete(e.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        employers.forEach((e) => next.add(e.id));
        return next;
      });
    }
  }
  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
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
            You do not have permission to view the employer directory. Please contact your system administrator if you require access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-3 sm:p-4 flex flex-col overflow-hidden">
      <div className="w-full max-w-7xl xl:max-w-[1400px] mx-auto h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-4 sm:p-5 flex flex-col min-h-0 overflow-hidden gap-3">
        <div className="flex-none space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">Employers</h1>
          <p className="text-sm text-slate-500 mt-0.5">Companies that post vacancies</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5">
            {[
              { value: "all", label: "All" },
              { value: "VIC", label: "VIC" },
              { value: "NSW", label: "NSW" },
            ].map((st) => (
              <button
                key={st.value}
                type="button"
                onClick={() => { setStateFilter(st.value); setPage(1); }}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition ${
                  stateFilter === st.value
                    ? "bg-slate-900 text-white"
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
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 text-sm font-medium disabled:opacity-50"
          >
            <Download size={14} /> {exporting ? "Exporting..." : "Export Excel"}
          </button>
          {isSuperAdmin && selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                setDeleteError("");
                setDeleteTarget({
                  ids: Array.from(selectedIds),
                  label: `${selectedIds.size} selected employer${selectedIds.size > 1 ? "s" : ""}`,
                });
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 text-sm font-medium"
            >
              <Trash2 size={14} /> Delete Selected ({selectedIds.size})
            </button>
          )}
          {hasPermission("jobs:create") && (
            <button
              type="button"
              onClick={() => setJobDialogOpen(true)}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 text-sm font-medium"
            >
              <Briefcase size={14} /> Add Vacancy
            </button>
          )}
          {hasPermission("employers:create") && (
            <button
              onClick={() => navigate("/employers/new")}
              className="flex items-center gap-2 px-4 py-2 bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] text-sm font-medium"
            >
              <Plus size={15} /> Add Employer
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex gap-3 mb-4">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search employers..."
            className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
          />
        </div>
        <input
          value={industry}
          onChange={(e) => { setIndustry(e.target.value); setPage(1); }}
          placeholder="Filter by industry..."
          className="w-48 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
        />
      </div>

      {/* Top Pagination */}
      <Pagination page={page} totalPages={Math.ceil((total || 1) / 20)}
        total={total} perPage={20} onChange={setPage} label="employers" />
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 sticky-table-container flex-1 min-h-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b">
            <tr>
              {isSuperAdmin && (
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all employers"
                    className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                  />
                </th>
              )}
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider w-[70px] min-w-[70px] whitespace-nowrap">SR #</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Company</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Industry</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Contact</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Open Vacancies</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Total Vacancies</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Status</th>
              <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={isSuperAdmin ? 9 : 8} className="px-4 py-8 text-center text-slate-400">Loading...</td></tr>
            ) : employers.length === 0 ? (
              <tr><td colSpan={isSuperAdmin ? 9 : 8} className="px-4 py-8 text-center text-slate-400">No employers found.</td></tr>
            ) : (
              employers.map((e, idx) => (
                <tr key={e.id} className="hover:bg-slate-50">
                  {isSuperAdmin && (
                    <td className="px-3 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(e.id)}
                        onChange={() => toggleOne(e.id)}
                        aria-label={`Select ${e.name}`}
                        className="rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 w-[70px] min-w-[70px] whitespace-nowrap">
                    <span className="inline-flex items-center bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-xs font-mono font-semibold text-slate-700 select-none">
                      {(page - 1) * 20 + idx + 1}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    <Link to={`/employers/${e.id}`} className="text-slate-900 hover:text-[#e88e2e] hover:underline font-semibold transition-colors">
                      {e.name}
                    </Link>
                    {e.state && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold uppercase">
                        {e.state}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{e.industry || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{e.contact_name || "—"}</td>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-1 text-slate-700">
                      <Briefcase size={13} />{e.open_jobs_count ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{e.total_jobs_count ?? 0}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      e.is_active
                        ? "border border-green-500 text-green-700 bg-transparent"
                        : "border border-slate-400 text-slate-600 bg-transparent"
                    }`}>
                      {e.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5 justify-end whitespace-nowrap">
                      {hasPermission("employers:edit") && (
                        <Link to={`/employers/${e.id}/edit`}
                          className="inline-flex items-center gap-1 text-xs text-slate-600 border border-slate-200 rounded px-2 py-1 hover:bg-slate-50 whitespace-nowrap">
                          <Edit2 size={12} /> Edit
                        </Link>
                      )}
                      {hasPermission("employers:edit") && !e.is_active && (
                        <button
                          onClick={() => {
                            if (confirm(`Activate "${e.name}"?`)) activate.mutate(e.id);
                          }}
                          className="inline-flex items-center text-xs text-green-700 border border-green-300 rounded px-2 py-1 hover:bg-green-50 whitespace-nowrap"
                        >
                          Activate
                        </button>
                      )}
                      {isSuperAdmin && e.is_active && (
                        <button
                          onClick={() => {
                            if (confirm(`Deactivate "${e.name}"?`)) deactivate.mutate(e.id);
                          }}
                          className="inline-flex items-center text-xs text-amber-700 border border-amber-300 rounded px-2 py-1 hover:bg-amber-50 whitespace-nowrap"
                        >
                          Deactivate
                        </button>
                      )}
                      {isSuperAdmin && (
                        <button
                          onClick={() => {
                            setDeleteError("");
                            setDeleteTarget({ ids: [e.id], label: `employer "${e.name}"` });
                          }}
                          className="inline-flex items-center gap-1 text-xs text-red-600 border border-red-200 rounded px-2 py-1 hover:bg-red-50 whitespace-nowrap"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex-none">
        <Pagination page={page} totalPages={Math.ceil((total || 1) / 20)}
          total={total} perPage={20} onChange={setPage} label="employers" />
      </div>

      <DeleteConfirmDialog
        open={!!deleteTarget}
        itemLabel={deleteTarget?.label ?? ""}
        isPending={deletePermanent.isPending}
        error={deleteError}
        onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => { if (deleteTarget) deletePermanent.mutate(deleteTarget.ids); }}
      />
      <CreateJobDialog isOpen={jobDialogOpen} onClose={() => setJobDialogOpen(false)} />
      </div>
    </div>
  );
}
