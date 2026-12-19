import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { readAppConfiguration } from "@/lib/api/config";
import { signIn } from "@/lib/api/java-operations";
import { defaultLoginDestination } from "@/lib/auth/login-destination";
import { isRouteAllowedForRole } from "@/lib/auth/route-policy";
import { safeLoginRedirect } from "@/lib/auth/safe-login-redirect";
import { ApiError } from "@/lib/errors/api-error";
import { githubStateCookieName, publicOrigin } from "@/lib/auth/oauth-origin";
import { applySessionCookies, isSecureRequest } from "@/lib/auth/session-refresh";

export const dynamic = "force-dynamic";

function statesMatch(expected: string, actual: string) {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readStoredStateCookie(raw: string | undefined): { state?: unknown; next?: unknown } | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { state?: unknown; next?: unknown };
  } catch {
    return null;
  }
}

function redirectToLoginError(origin: string, code: string, nextPath?: string | null) {
  const safeNext = nextPath ? safeLoginRedirect(nextPath) : null;
  const qs = new URLSearchParams({ oauthError: code });
  if (safeNext) qs.set("next", safeNext);
  const response = NextResponse.redirect(`${origin}/login?${qs.toString()}`, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.delete(githubStateCookieName);
  return response;
}

export async function GET(request: NextRequest) {
  const origin = publicOrigin(request);
  if (readAppConfiguration(process.env).mode !== "backend") {
    return redirectToLoginError(origin, "AUTH_OAUTH_UNCONFIGURED");
  }

  const rawStateCookie = request.cookies.get(githubStateCookieName)?.value;
  const stored = readStoredStateCookie(rawStateCookie);
  const safeNext = typeof stored?.next === "string" ? safeLoginRedirect(stored.next) : null;

  const providerError = request.nextUrl.searchParams.get("error");
  if (providerError) {
    return redirectToLoginError(
      origin,
      providerError === "access_denied" ? "AUTH_OAUTH_CANCELLED" : "AUTH_OAUTH_FAILED",
      safeNext,
    );
  }

  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  const state = request.nextUrl.searchParams.get("state")?.trim() ?? "";

  if (!code || !state || !stored || typeof stored.state !== "string" || !statesMatch(stored.state, state)) {
    return redirectToLoginError(origin, "AUTH_OAUTH_FAILED", safeNext);
  }

  try {
    const redirectUri = `${origin}/api/auth/github/callback`;
    const auth = await signIn({ code, redirectUri }, request.signal, "github");
    const role = auth.session.user.role;
    const roleAllowedNext =
      safeNext &&
      isRouteAllowedForRole(new URL(safeNext, "https://mavis.invalid").pathname, role, {
        mode: "backend",
      })
        ? safeNext
        : null;
    const destination = roleAllowedNext ?? defaultLoginDestination(role);

    const response = NextResponse.redirect(`${origin}${destination}`, {
      status: 302,
      headers: { "Cache-Control": "no-store" },
    });
    const secure = origin.startsWith("https://") || isSecureRequest(request);
    response.cookies.delete(githubStateCookieName);
    applySessionCookies(response, auth.token, auth.refreshToken, secure, role);
    return response;
  } catch (error) {
    const errorCode = error instanceof ApiError && error.code ? error.code : "AUTH_OAUTH_FAILED";
    return redirectToLoginError(origin, errorCode, safeNext);
  }
}
