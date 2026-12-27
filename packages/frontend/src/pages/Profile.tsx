import { useState, useRef, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Shield } from "lucide-react";
import { format } from "date-fns";
import { fmtDate } from "../lib/utils";
import { api } from "../lib/api";
import { useAuth } from "../contexts/AuthContext";
import type { User } from "../types";

const BASE_URL = import.meta.env.VITE_API_URL?.replace("/api", "") || "http://localhost:3001";

const ROLE_BADGE: Record<string, string> = {
  admin:           "border border-red-400 text-red-500 bg-transparent",
  recruiter_admin: "border border-orange-400 text-orange-600 bg-transparent",
  hiring_manager:  "border border-purple-400 text-purple-600 bg-transparent",
  recruiter:       "border border-blue-400 text-blue-600 bg-transparent",
  user:            "border border-slate-400 text-slate-600 bg-transparent",
};

export default function Profile() {
  const { user: authUser, setUser } = useAuth();
  const queryClient        = useQueryClient();
  const fileRef            = useRef<HTMLInputElement>(null);

  const { data: user } = useQuery<User>({
    queryKey: ["me"],
    queryFn:  () => api.get<User>("/users/me"),
  });

  const [name, setName]       = useState(user?.name ?? "");
  const [emailSignature, setEmailSignature] = useState(user?.email_signature ?? "");
  const [saved, setSaved]     = useState(false);
  const [error, setError]     = useState("");
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setName(user.name ?? "");
      setEmailSignature(user.email_signature ?? "");
    }
  }, [user]);

  const updateProfile = useMutation({
    mutationFn: () => api.put("/users/me", { name: name || user?.name || "", email_signature: emailSignature }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
    onError: (err: Error) => setError(err.message),
  });

  const uploadAvatar = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("avatar", file);
      const res = await fetch(`${BASE_URL}/api/users/${authUser!.id}/avatar`, {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to upload avatar");
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      if (data?.data?.avatar_url && authUser) {
        setUser({ ...authUser, avatar_url: data.data.avatar_url });
      }
      setPreview(null);
    },
    onError: (err: Error) => {
      setError(err.message);
      setPreview(null);
    },
  });

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    uploadAvatar.mutate(file);
  }

  const displayName  = user?.name ?? authUser?.name ?? "";
  const avatarTimestamp = user?.updated_at ? new Date(user.updated_at).getTime() : "";
  const avatarSrc    = preview ?? (user?.avatar_url ? `${BASE_URL}${user.avatar_url}${avatarTimestamp ? `?t=${avatarTimestamp}` : ""}` : null);
  const initials     = displayName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);

  return (
    <div className="p-6 max-w-xl mx-auto">
      <h1 className="text-3xl font-semibold text-slate-900 tracking-tight mb-6">My Profile</h1>

      {/* Avatar */}
      <div className="bg-white rounded-xl shadow-sm p-6 mb-4 flex items-center gap-5">
        <div className="relative">
          {avatarSrc ? (
            <img src={avatarSrc} alt="avatar" className="w-20 h-20 rounded-full object-cover" />
          ) : (
            <div className="w-20 h-20 rounded-full border border-blue-400 text-blue-600 bg-transparent flex items-center justify-center text-2xl font-bold">
              {initials}
            </div>
          )}
          <button
            onClick={() => fileRef.current?.click()}
            className="absolute bottom-0 right-0 bg-white border rounded-full p-1.5 shadow hover:bg-slate-50"
          >
            <Camera size={14} />
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden" onChange={onFileChange} />
        </div>
        <div>
          <p className="font-semibold text-slate-900 text-lg">{displayName}</p>
          <p className="text-sm text-slate-500">{user?.email}</p>
          <span className={`inline-block mt-2 text-xs px-2 py-0.5 rounded-full font-medium ${ROLE_BADGE[user?.role ?? "user"]}`}>
            {user?.role?.replace("_", " ")}
          </span>
        </div>
      </div>

      {/* Edit form */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="font-semibold text-slate-900 tracking-tight mb-4">Personal Info</h2>
        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
        {saved && <p className="mb-3 text-sm text-green-600">Changes saved.</p>}

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
            <input
              value={name || user?.name || ""}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
            <input value={user?.email ?? ""} readOnly
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 text-slate-400 cursor-not-allowed" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Role</label>
            <input value={user?.role?.replace("_", " ") ?? ""} readOnly
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 text-slate-400 cursor-not-allowed" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Email Signature
              <span className="ml-1.5 text-xs font-normal text-slate-400">(Appended to Employer Welcome Letters & Reminders)</span>
            </label>
            <textarea
              rows={4}
              value={emailSignature}
              onChange={(e) => setEmailSignature(e.target.value)}
              placeholder={`Kind regards,\n${displayName || "Your Name"}\nRecruitment Consultant | WorkVision Australia\nPhone: 04XX XXX XXX\nwww.workvision.com.au`}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e88e2e]/30"
            />
          </div>

          <button
            onClick={() => updateProfile.mutate()}
            disabled={updateProfile.isPending}
            className="w-full bg-[#e88e2e] hover:bg-[#d07d20] text-white font-medium py-2 rounded-lg transition disabled:opacity-50"
          >
            {updateProfile.isPending ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>

      {/* Account Info */}
      <div className="bg-white rounded-xl shadow-sm p-6 mt-4">
        <div className="flex items-center gap-2 mb-4">
          <Shield size={15} className="text-slate-400" />
          <h2 className="font-semibold text-slate-900 tracking-tight">Account Info</h2>
        </div>
        <div className="space-y-3 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-500">Member since</span>
            <span className="text-slate-800 font-medium">
              {user?.created_at ? fmtDate(user.created_at) : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Role</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${ROLE_BADGE[user?.role ?? "user"]}`}>
              {user?.role?.replace("_", " ") ?? "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">User ID</span>
            <span className="text-slate-400 font-mono text-xs truncate max-w-[220px]">{user?.id ?? "—"}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
