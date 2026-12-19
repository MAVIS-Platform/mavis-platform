import type { AppRole } from "@/types/domain";

export const ROLE_HINT_COOKIE_NAME = "mavis_role_hint";

export function normalizeRoleClaim(raw: unknown): AppRole | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "STUDENT") return "student";
  if (upper === "LECTURER") return "lecturer";
  if (upper === "SYSTEM_ADMIN" || upper === "ADMIN") return "admin";
  return null;
}

export function decodeJwtRoleHint(token: string | undefined): {
  role: AppRole | null;
  expired: boolean;
} {
  if (!token) return { role: null, expired: true };
  try {
    const parts = token.split(".");
    if (parts.length < 2 || !parts[1]) return { role: null, expired: true };
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (normalized.length % 4)) % 4;
    const base64 = normalized + "=".repeat(padLength);
    const json = atob(base64);
    const payload = JSON.parse(json) as { role?: unknown; exp?: unknown };
    const role = normalizeRoleClaim(payload.role);
    const expired = typeof payload.exp === "number" && payload.exp * 1000 <= Date.now();
    return { role, expired };
  } catch {
    return { role: null, expired: true };
  }
}

export function defaultHomeForRole(role: AppRole): string {
  if (role === "admin") return "/administration/health";
  if (role === "lecturer") return "/workspaces";
  return "/home";
}

export function normalizeRoutePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

export function isPublicRoute(pathname: string): boolean {
  const path = normalizeRoutePath(pathname);
  return path === "/" || path === "/login" || path === "/auth" || path.startsWith("/auth/");
}

const STUDENT_ONLY_PATHS = new Set(["/home", "/courses", "/all-courses"]);

const STAFF_ONLY_PATHS = new Set([
  "/workspaces",
  "/workspace-overview",
  "/members",
  "/lab-authoring",
  "/theory-library",
  "/references",
  "/interactive-diagrams",
  "/studio",
]);

const SHARED_AUTHENTICATED_PATHS = new Set([
  "/roadmap",
  "/lab",
  "/assignments",
  "/submissions",
  "/studio-live",
  "/architecture",
  "/impact",
  "/explain",
  "/import",
  "/project-overview",
  "/snapshots",
  "/analysis-history",
  "/model",
  "/diagrams",
  "/compare",
  "/runtime-config",
  "/scenarios",
  "/sessions",
  "/profile",
  "/notifications",
]);

const ALL_ROLES: readonly AppRole[] = ["student", "lecturer", "admin"];
const STUDENT_ROLES: readonly AppRole[] = ["student"];
const STAFF_ROLES: readonly AppRole[] = ["lecturer", "admin"];
const ADMIN_ROLES: readonly AppRole[] = ["admin"];

export function allowedRolesForPath(
  pathname: string,
  options?: { mode?: "mock" | "backend" },
): readonly AppRole[] | null {
  const path = normalizeRoutePath(pathname);
  if (isPublicRoute(path)) return null;
  if (STUDENT_ONLY_PATHS.has(path)) return STUDENT_ROLES;
  if (STAFF_ONLY_PATHS.has(path)) return STAFF_ROLES;
  if (path === "/administration" || path.startsWith("/administration/")) return ADMIN_ROLES;
  if (path === "/design-system") return options?.mode === "backend" ? ADMIN_ROLES : null;
  if (SHARED_AUTHENTICATED_PATHS.has(path) || /^\/submissions\/[^/]+$/.test(path)) {
    return ALL_ROLES;
  }
  return null;
}

export function isRouteAllowedForRole(
  pathname: string,
  role: AppRole,
  options?: { mode?: "mock" | "backend" },
): boolean {
  const allowed = allowedRolesForPath(pathname, options);
  return allowed === null || allowed.includes(role);
}
