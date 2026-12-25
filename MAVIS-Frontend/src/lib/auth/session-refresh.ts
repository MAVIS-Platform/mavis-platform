import type { NextResponse } from "next/server";
import { javaRequest } from "@/lib/api/java-client";
import type { AppRole } from "@/types/domain";
import { decodeJwtRoleHint, ROLE_HINT_COOKIE_NAME } from "./route-policy";

export const SESSION_COOKIE_NAME = "mavis_session";
export const REFRESH_COOKIE_NAME = "mavis_refresh";
export { ROLE_HINT_COOKIE_NAME };
export const SESSION_COOKIE_MAX_AGE = 3600;
export const REFRESH_COOKIE_MAX_AGE = 604800;

export function isSecureRequest(request: {
  nextUrl: { protocol: string };
  headers: { get(name: string): string | null };
}): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  return request.nextUrl.protocol === "https:";
}

export interface RefreshedTokens {
  token: string;
  refreshToken: string;
}

const RECENT_REFRESH_TTL_MS = 15_000;
const MAX_RECENT_REFRESHES = 2_000;

interface RefreshCoordinator {
  inflight: Map<string, Promise<RefreshedTokens>>;
  recent: Map<string, { tokens: RefreshedTokens; expiresAt: number }>;
}

const globalForRefresh = globalThis as typeof globalThis & {
  __mavisRefreshCoordinator?: RefreshCoordinator;
};

function getCoordinator(): RefreshCoordinator {
  if (!globalForRefresh.__mavisRefreshCoordinator) {
    globalForRefresh.__mavisRefreshCoordinator = {
      inflight: new Map<string, Promise<RefreshedTokens>>(),
      recent: new Map<string, { tokens: RefreshedTokens; expiresAt: number }>(),
    };
  }
  return globalForRefresh.__mavisRefreshCoordinator;
}

function pruneRecentRefreshes(coordinator: RefreshCoordinator, now: number) {
  for (const [key, entry] of coordinator.recent.entries()) {
    if (entry.expiresAt <= now) coordinator.recent.delete(key);
  }
  while (coordinator.recent.size >= MAX_RECENT_REFRESHES) {
    const oldest = coordinator.recent.keys().next().value;
    if (!oldest) break;
    coordinator.recent.delete(oldest);
  }
}

export function evictRefreshTokenCache(refreshToken?: string): void {
  if (!refreshToken) return;
  const coordinator = getCoordinator();
  coordinator.recent.delete(refreshToken);
  for (const [key, entry] of coordinator.recent.entries()) {
    if (entry.tokens.refreshToken === refreshToken) {
      coordinator.recent.delete(key);
    }
  }
}

export function extractForwardedClientHeaders(request: {
  headers: { get(name: string): string | null };
}): Record<string, string> {
  const fwdHeaders: Record<string, string> = {};
  const xff = request.headers.get("x-forwarded-for");
  const xri = request.headers.get("x-real-ip");
  if (xff) fwdHeaders["X-Forwarded-For"] = xff;
  if (xri) fwdHeaders["X-Real-IP"] = xri;
  return fwdHeaders;
}

/**
 * Deduplicates concurrent and closely-staggered refresh calls sharing the same refresh token
 * across all Next.js BFF route bundles so multi-tab / parallel request bursts do not race
 * single-use refresh rotation into a spurious 401 logout.
 */
export function refreshSessionToken(
  refreshToken: string,
  forwardHeaders?: Record<string, string>,
): Promise<RefreshedTokens> {
  const coordinator = getCoordinator();
  const now = Date.now();
  const cached = coordinator.recent.get(refreshToken);
  if (cached) {
    if (cached.expiresAt > now) {
      return Promise.resolve(cached.tokens);
    }
    coordinator.recent.delete(refreshToken);
  }
  const existing = coordinator.inflight.get(refreshToken);
  if (existing) return existing;
  const promise = (
    javaRequest("auth/refresh", undefined, {
      method: "POST",
      ...(forwardHeaders && Object.keys(forwardHeaders).length > 0 ? { headers: forwardHeaders } : {}),
      body: JSON.stringify({ refreshToken }),
      signal: AbortSignal.timeout(15000),
    }) as Promise<RefreshedTokens>
  )
    .then((tokens) => {
      const doneAt = Date.now();
      pruneRecentRefreshes(coordinator, doneAt);
      coordinator.recent.set(refreshToken, {
        tokens,
        expiresAt: doneAt + RECENT_REFRESH_TTL_MS,
      });
      return tokens;
    })
    .finally(() => {
      coordinator.inflight.delete(refreshToken);
    });
  coordinator.inflight.set(refreshToken, promise);
  return promise;
}

export function applyRoleHintCookie(
  response: NextResponse,
  role: AppRole,
  secure: boolean,
): void {
  response.cookies.set(ROLE_HINT_COOKIE_NAME, role, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
}

export function applySessionCookies(
  response: NextResponse,
  token: string,
  refreshToken: string | undefined,
  secure: boolean,
  roleHint?: AppRole | null,
) {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_COOKIE_MAX_AGE,
  });
  if (refreshToken) {
    response.cookies.set(REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: REFRESH_COOKIE_MAX_AGE,
    });
  }
  const resolvedRole = roleHint ?? decodeJwtRoleHint(token).role;
  if (resolvedRole) {
    applyRoleHintCookie(response, resolvedRole, secure);
  }
}

export function clearSessionCookies(
  response: NextResponse,
  options?: { keepRefresh?: boolean },
): void {
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.cookies.delete(ROLE_HINT_COOKIE_NAME);
  if (!options?.keepRefresh) {
    response.cookies.delete(REFRESH_COOKIE_NAME);
  }
}
