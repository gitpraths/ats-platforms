import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Users, Eye, Edit2, Download } from "lucide-react";
import { api } from "../lib/api";
import { exportToExcel } from "../lib/excelExport";
import type { Provider } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import Pagination from "../components/Pagination";

export default function Providers() {
  const { user } = useAuth();
  const { hasPermission, isAdmin } = usePermissions();
  const canCreate = isAdmin || hasPermission("providers:create");
  const canEdit = isAdmin || hasPermission("providers:edit");
  const canDelete = isAdmin || hasPermission("providers:delete");
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["providers", search, page],
    queryFn:  () => api.list<Provider>(`/providers?page=${page}&limit=20&search=${encodeURIComponent(search)}`),
  });

  async function handleExportExcel() {
    setExporting(true);
    try {
      const res = await api.list<Provider>(`/providers?page=1&limit=1000&search=${encodeURIComponent(search)}`);
      exportToExcel(
        res.data ?? [],
        [
          { header: "Provider Name", accessor: (p) => p.name },
          { header: "Contact Name", accessor: (p) => p.contact_name || "" },
          { header: "Email", accessor: (p) => p.email || "" },
          { header: "Phone", accessor: (p) => p.phone || "" },
          { header: "Address", accessor: (p) => p.address || "" },
          { header: "Candidates", accessor: (p) => p.candidate_count ?? 0 },
          { header: "Status", accessor: (p) => (p.is_active ? "Active" : "Inactive") },
        ],
        "WorkVision_Providers",
        "Providers"
      );
    } finally {
      setExporting(false);
    }
  }

  const deactivate = useMutation({
    mutationFn: (id: string) => api.delete(`/providers/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["providers"] }),
  });

  const providers = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-3 sm:p-4 flex flex-col overflow-hidden">
      <div className="w-full max-w-7xl xl:max-w-[1440px] mx-auto h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-4 sm:p-5 flex flex-col min-h-0 overflow-hidden gap-3">
        <div className="flex-none space-y-3">
        <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">Providers</h1>
          <p className="text-sm text-slate-500 mt-0.5">Organisations that refer candidates</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 text-sm font-medium disabled:opacity-50"
          >
            <Download size={14} /> {exporting ? "Exporting..." : "Export Excel"}
          </button>
          {canCreate && (
            <button
              onClick={() => navigate("/providers/new")}
              className="flex items-center gap-2 px-4 py-2 bg-[#e88e2e] text-white rounded-lg hover:bg-[#d07d20] text-sm font-medium"
            >
              <Plus size={15} /> Add Provider
            </button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="relative mb-4">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Search providers..."
          className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
        />
      </div>

      {/* Top Pagination */}
      <Pagination page={page} totalPages={Math.ceil((total || 1) / 20)}
        total={total} perPage={20} onChange={setPage} label="providers" />
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 sticky-table-container flex-1 min-h-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Name</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Contact</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Email</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Phone</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Candidates</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Loading...</td></tr>
            ) : providers.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No providers found.</td></tr>
            ) : (
              providers.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                  <td className="px-4 py-3 text-slate-600">{p.contact_name || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{p.email || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{p.phone || "—"}</td>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-1 text-slate-700">
                      <Users size={13} />{p.candidate_count ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      p.is_active
                        ? "border border-green-500 text-green-700 bg-transparent"
                        : "border border-slate-400 text-slate-600 bg-transparent"
                    }`}>
                      {p.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 justify-end">
                      <Link to={`/providers/${p.id}`}
                        className="flex items-center gap-1 text-xs text-slate-500 border rounded px-2 py-1 hover:bg-slate-50">
                        <Eye size={12} /> View
                      </Link>
                      {canEdit && (
                        <Link to={`/providers/${p.id}/edit`}
                          className="flex items-center gap-1 text-xs text-slate-600 border border-slate-200 rounded px-2 py-1 hover:bg-slate-50">
                          <Edit2 size={12} /> Edit
                        </Link>
                      )}
                      {canDelete && p.is_active && (
                        <button
                          onClick={() => {
                            if (confirm(`Deactivate "${p.name}"?`)) deactivate.mutate(p.id);
                          }}
                          className="text-xs text-red-600 border border-red-200 rounded px-2 py-1 hover:bg-red-50"
                        >
                          Deactivate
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
          total={total} perPage={20} onChange={setPage} label="providers" />
      </div>
      </div>
    </div>
  );
}
