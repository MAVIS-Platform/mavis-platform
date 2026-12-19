import { readAppConfiguration } from "@/lib/api/config";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { contracts, isOperation } from "@/lib/api/contracts";
import { validateResponse } from "@/lib/api/validate-response";
import { currentSession, signIn, executeJava } from "@/lib/api/java-operations";
import { javaRequest } from "@/lib/api/java-client";
import { ApiError } from "@/lib/errors/api-error";
import {
  applyRoleHintCookie,
  applySessionCookies,
  clearSessionCookies,
  evictRefreshTokenCache,
  isSecureRequest,
  REFRESH_COOKIE_NAME,
  refreshSessionToken,
  ROLE_HINT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session-refresh";
export const dynamic = "force-dynamic";
const cookieName = SESSION_COOKIE_NAME;
const refreshCookieName = REFRESH_COOKIE_NAME;
function isSameOriginMutation(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("host");
  if (host && origin === `${request.nextUrl.protocol}//${host}`) return true;
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProtoRaw = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedProto = forwardedProtoRaw
    ? `${forwardedProtoRaw.replace(/:$/, "")}:`
    : request.nextUrl.protocol;
  return Boolean(forwardedHost && origin === `${forwardedProto}//${forwardedHost}`);
}

async function handle(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  const failCodeByStatus: Record<number, string> = {
    400: "BAD_REQUEST",
    401: "AUTH_UNAUTHORIZED",
    403: "ACCESS_DENIED",
    405: "METHOD_NOT_ALLOWED",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
    501: "SERVICE_UNAVAILABLE",
    502: "BAD_GATEWAY",
  };
  const fail = (status: number) =>
    NextResponse.json(
      { error: "Request unavailable", code: failCodeByStatus[status] ?? "SERVICE_UNAVAILABLE" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  if (
    readAppConfiguration(process.env).mode !== "backend" ||
    !isOperation(operation) ||
    operation === "mockLogin"
  )
    return fail(501);
  const contract = contracts[operation];
  if (request.method !== (contract.mutation ? "POST" : "GET")) return fail(405);
  if (contract.mutation && !isSameOriginMutation(request))
    return fail(403);
  const token = request.cookies.get(cookieName)?.value;
  const refreshToken = request.cookies.get(refreshCookieName)?.value;
  const secure = isSecureRequest(request);
  if (
    !token &&
    !refreshToken &&
    ![
      "session",
      "signIn",
      "signOut",
      "register",
      "verifyEmail",
      "resendOtp",
      "forgotPassword",
      "resetPassword",
      "googleSignIn",
    ].includes(operation)
  )
    return fail(401);
  if (Number(request.headers.get("content-length") ?? "0") > 101 * 1024 * 1024) return fail(413);
  try {
    let raw: unknown;
    if (operation === "importSource") {
      const form = await request.formData();
      const metadata: unknown = JSON.parse(String(form.get("input")));
      if (!metadata || typeof metadata !== "object") return fail(400);
      raw = { ...metadata, archive: form.get("file") };
    } else
      raw =
        operation === "signOut"
          ? {}
          : contract.mutation
            ? await request.json()
            : JSON.parse(request.nextUrl.searchParams.get("input") ?? "{}");
    const parsed = contract.input.safeParse(raw);
    if (!parsed.success)
      return fail(
        ["notifications", "readNotification", "readAllNotifications"].includes(operation) ? 400 : 422,
      );
    if (operation === "importSource") {
      const upload = contracts.importSource.input.parse(parsed.data);
      if (upload.archive.size !== upload.size) return fail(422);
    }
    if (operation === "session") {
      let activeToken = token;
      let rotatedRefresh: string | undefined;
      let refreshRevoked = false;
      if (!activeToken && refreshToken) {
        try {
          const refreshed = await refreshSessionToken(refreshToken);
          activeToken = refreshed.token;
          rotatedRefresh = refreshed.refreshToken;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) refreshRevoked = true;
          else throw err;
        }
      }
      let session = activeToken ? await currentSession(activeToken, request.signal) : { user: null };
      if (!session.user && refreshToken && !rotatedRefresh && !refreshRevoked) {
        try {
          const refreshed = await refreshSessionToken(refreshToken);
          activeToken = refreshed.token;
          rotatedRefresh = refreshed.refreshToken;
          session = await currentSession(activeToken, request.signal);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) refreshRevoked = true;
          else throw err;
        }
      }
      const response = NextResponse.json(session, { headers: { "Cache-Control": "no-store" } });
      if (!session.user) {
        if (refreshRevoked) evictRefreshTokenCache(refreshToken);
        clearSessionCookies(response, { keepRefresh: !refreshRevoked });
      } else if (activeToken && activeToken !== token) {
        applySessionCookies(response, activeToken, rotatedRefresh, secure, session.user.role);
      } else if (request.cookies.get(ROLE_HINT_COOKIE_NAME)?.value !== session.user.role) {
        applyRoleHintCookie(response, session.user.role, secure);
      }
      return response;
    }
    const authPaths: Record<string, string> = {
      register: "register",
      verifyEmail: "verify-email",
      resendOtp: "resend-otp",
      forgotPassword: "forgot-password",
      resetPassword: "reset-password",
    };
    const authPath = authPaths[operation];
    if (authPath) {
      const fwdHeaders: Record<string, string> = {};
      const xff = request.headers.get("x-forwarded-for");
      const xri = request.headers.get("x-real-ip");
      if (xff) fwdHeaders["X-Forwarded-For"] = xff;
      if (xri) fwdHeaders["X-Real-IP"] = xri;
      const result = await javaRequest(`auth/${authPath}`, undefined, {
        method: "POST",
        headers: fwdHeaders,
        body: JSON.stringify(parsed.data),
        signal: request.signal,
      });
      return NextResponse.json(
        validateResponse(operation, parsed.data, operation === "register" ? result : { ok: true }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (operation === "signIn" || operation === "googleSignIn") {
      const auth = await signIn(parsed.data, request.signal, operation === "googleSignIn");
      const response = NextResponse.json(auth.session, {
        headers: { "Cache-Control": "no-store" },
      });
      applySessionCookies(response, auth.token, auth.refreshToken, secure, auth.session.user?.role);
      return response;
    }
    if (operation === "signOut") {
      if (token || refreshToken) {
        try {
          await javaRequest("auth/logout", token, {
            method: "POST",
            headers: { "X-Refresh-Token": refreshToken ?? "" },
            signal: request.signal,
          });
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 401)) {
            throw err;
          }
        }
      }
      evictRefreshTokenCache(refreshToken);
      const response = NextResponse.json(
        { ok: true },
        { headers: { "Cache-Control": "no-store" } },
      );
      clearSessionCookies(response);
      return response;
    }
    let activeToken = token;
    let rotatedRefresh: string | undefined;
    if (!activeToken && refreshToken) {
      try {
        const refreshed = await refreshSessionToken(refreshToken);
        activeToken = refreshed.token;
        rotatedRefresh = refreshed.refreshToken;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          evictRefreshTokenCache(refreshToken);
          const response = fail(401);
          clearSessionCookies(response);
          return response;
        }
        throw err;
      }
    }
    if (!activeToken) return fail(401);
    let result: unknown;
    try {
      result = await executeJava(
        operation,
        parsed.data as Record<string, unknown>,
        activeToken,
        request.signal,
        rotatedRefresh ?? refreshToken,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && refreshToken && !rotatedRefresh) {
        try {
          const refreshed = await refreshSessionToken(refreshToken);
          activeToken = refreshed.token;
          rotatedRefresh = refreshed.refreshToken;
        } catch (refreshErr) {
          if (refreshErr instanceof ApiError && refreshErr.status === 401) {
            evictRefreshTokenCache(refreshToken);
            const response = fail(401);
            clearSessionCookies(response);
            return response;
          }
          throw refreshErr;
        }
        result = await executeJava(
          operation,
          parsed.data as Record<string, unknown>,
          activeToken,
          request.signal,
          rotatedRefresh ?? refreshToken,
        );
      } else {
        throw err;
      }
    }
    const response = NextResponse.json(validateResponse(operation, parsed.data, result), {
      headers: { "Cache-Control": "no-store" },
    });
    if (rotatedRefresh && activeToken) {
      applySessionCookies(response, activeToken, rotatedRefresh, secure);
    }
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) return fail(502);
    if (error instanceof SyntaxError) return fail(400);
    if (error instanceof ApiError) {
      if (error.code || error.fieldErrors || error.details || error.traceId || error.retryAfter) {
        return NextResponse.json(
          {
            error: "Request unavailable",
            ...(error.code ? { code: error.code } : {}),
            ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
            ...(error.details ? { details: error.details } : {}),
            ...(error.traceId ? { traceId: error.traceId } : {}),
          },
          {
            status: error.status ?? 502,
            headers: {
              "Cache-Control": "no-store",
              ...(error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {}),
              ...(error.traceId ? { "X-Request-Id": error.traceId } : {}),
            },
          },
        );
      }
      return fail(error.status ?? 502);
    }
    return fail(502);
  }
}
export const GET = handle;
export const POST = handle;
