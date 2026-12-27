import { useAuth } from "../contexts/AuthContext";

const SUPER_ADMIN_ONLY_PERMS = new Set([
  "candidates:delete",
  "employers:delete",
  "jobs:delete",
  "placements:delete",
  "training:delete",
]);

export function usePermissions() {
  const { user } = useAuth();

  const isSuperAdmin = user?.role === "super_admin";
  const isAdmin = user?.role === "super_admin" || user?.role === "admin";

  function hasPermission(permission: string): boolean {
    if (!user) return false;

    // Only Super Admin has unrestricted access (including permanent delete)
    if (user.role === "super_admin") {
      return true;
    }

    // Permanent delete permissions are strictly Super Admin only
    if (SUPER_ADMIN_ONLY_PERMS.has(permission)) {
      return false;
    }

    if (Array.isArray(user.permissions)) {
      return user.permissions.includes(permission);
    }

    return false;
  }

  function hasAnyPermission(...permissions: string[]): boolean {
    if (!user) return false;
    if (user.role === "super_admin") return true;
    return permissions.some((p) => hasPermission(p));
  }

  function hasAllPermissions(...permissions: string[]): boolean {
    if (!user) return false;
    if (user.role === "super_admin") return true;
    return permissions.every((p) => hasPermission(p));
  }

  return {
    user,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    isSuperAdmin,
    isAdmin,
    permissions: user?.permissions ?? [],
  };
}
