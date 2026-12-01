export {
  appendReturnTo,
  buildUrlWithParams,
  parsePositiveIntParam,
  readListReturnUrl,
  rememberListReturnUrl,
  replaceBrowserUrl,
  resolveBackHref,
  resolveBackHrefFromScopes,
  safeInternalReturnTo,
} from "./navigation/list-state.ts";

export const LIST_RETURN_SCOPES = {
  HOME: "home",
  COURSES: "courses",
  ALL_COURSES: "all-courses",
  SUBMISSIONS: "submissions",
  WORKSPACES: "workspaces",
  ADMIN_USERS: "admin-users",
  ADMIN_AUDIT: "admin-audit",
  ADMIN_JOBS: "admin-jobs",
  ADMIN_PROFILES: "admin-profiles",
  ADMIN_RUNTIME_SUMMARY: "admin-runtime-summary",
  ADMIN_SESSIONS: "admin-sessions",
  NOTIFICATIONS: "notifications",
} as const;
