import { javaRequest } from "@/lib/api/java-client";
import { currentSession } from "@/lib/api/java-operations";
import { NextRequest, NextResponse } from "next/server";
import { githubImportRequest } from "@/lib/mainflow-api";
import { cookies } from "next/headers";
import { allowedBackendPath } from "@/lib/api/backend-path";
import { ApiError } from "@/lib/errors/api-error";
import { normalizeRoleClaim } from "@/lib/auth/route-policy";
import {
  applyRoleHintCookie,
  applySessionCookies,
  clearSessionCookies,
  evictRefreshTokenCache,
  extractForwardedClientHeaders,
  isSecureRequest,
  REFRESH_COOKIE_NAME,
  refreshSessionToken,
  ROLE_HINT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session-refresh";

export const runtime = "nodejs";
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

async function handler(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join("/");
  const jar = await cookies();
  const fwdHeaders = extractForwardedClientHeaders(request);
  if (request.method !== "GET" && !isSameOriginMutation(request))
    return NextResponse.json({ errorCode: "ACCESS_DENIED", message: "Cross-origin request denied" }, { status: 403 });
  if (path === "logout" && request.method === "POST") {
    try {
      const token = jar.get(cookieName)?.value;
      const refreshToken = jar.get(refreshCookieName)?.value;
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
        { data: null },
        { headers: { "Cache-Control": "no-store" } },
      );
      clearSessionCookies(response);
      return response;
    } catch {
      return NextResponse.json(
        { errorCode: "SERVICE_UNAVAILABLE", message: "Sign out unavailable. Please retry." },
        { status: 503 },
      );
    }
  }
  if (path === "session" && request.method === "GET") {
    try {
      const secure = isSecureRequest(request);
      let activeToken = jar.get(cookieName)?.value;
      const refreshToken = jar.get(refreshCookieName)?.value;
      let rotatedRefresh: string | undefined;
      let refreshRevoked = false;
      if (!activeToken && refreshToken) {
        try {
          const refreshed = await refreshSessionToken(refreshToken, fwdHeaders);
          activeToken = refreshed.token;
          rotatedRefresh = refreshed.refreshToken;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) refreshRevoked = true;
          else throw err;
        }
      }
      let value = activeToken ? await currentSession(activeToken, request.signal) : { user: null };
      if (!value.user && refreshToken && !rotatedRefresh && !refreshRevoked) {
        try {
          const refreshed = await refreshSessionToken(refreshToken, fwdHeaders);
          activeToken = refreshed.token;
          rotatedRefresh = refreshed.refreshToken;
          value = await currentSession(activeToken, request.signal);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) refreshRevoked = true;
          else throw err;
        }
      }
      const response = NextResponse.json(
        { data: { authenticated: !!value.user } },
        { headers: { "Cache-Control": "no-store" } },
      );
      if (!value.user) {
        if (refreshRevoked) evictRefreshTokenCache(refreshToken);
        clearSessionCookies(response, { keepRefresh: !refreshRevoked });
      } else if (rotatedRefresh && activeToken) {
        applySessionCookies(response, activeToken, rotatedRefresh, secure, value.user.role);
      } else if (jar.get(ROLE_HINT_COOKIE_NAME)?.value !== value.user.role) {
        applyRoleHintCookie(response, value.user.role, secure);
      }
      return response;
    } catch {
      return NextResponse.json(
        { errorCode: "SERVICE_UNAVAILABLE", message: "Session service unavailable" },
        { status: 503 },
      );
    }
  }
  if (!allowedBackendPath(path))
    return NextResponse.json({ errorCode: "NOT_FOUND", message: "Unsupported API path" }, { status: 404 });
  const login = path === "auth/login" && request.method === "POST";
  const secure = isSecureRequest(request);
  let token = jar.get(cookieName)?.value;
  const refreshToken = jar.get(refreshCookieName)?.value;
  if (!login && !token && !refreshToken)
    return NextResponse.json({ errorCode: "AUTH_UNAUTHORIZED", message: "Please sign in" }, { status: 401 });
  try {
    let rotatedRefresh: string | undefined;
    if (!login && !token && refreshToken) {
      const refreshed = await refreshSessionToken(refreshToken, fwdHeaders);
      token = refreshed.token;
      rotatedRefresh = refreshed.refreshToken;
    }
    const headers = new Headers();
    for (const key of ["content-type", "idempotency-key", "x-forwarded-for", "x-real-ip"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (!login && token) headers.set("Authorization", `Bearer ${token}`);
    if (Number(request.headers.get("content-length") ?? "0") > 101 * 1024 * 1024)
      return NextResponse.json({ errorCode: "PAYLOAD_TOO_LARGE", message: "Archive exceeds 100 MB" }, { status: 413 });
    let body = request.method === "GET" ? undefined : await request.arrayBuffer();
    if (body && body.byteLength > 101 * 1024 * 1024)
      return NextResponse.json({ errorCode: "PAYLOAD_TOO_LARGE", message: "Archive exceeds 100 MB" }, { status: 413 });
    if (path === "analyzer/import/github" && request.method === "POST") {
      try {
        const input = JSON.parse(new TextDecoder().decode(body ?? new ArrayBuffer(0)));
        if (
          typeof input.projectId !== "string" ||
          typeof input.repositoryUrl !== "string" ||
          (input.branchName != null && typeof input.branchName !== "string") ||
          (input.commitSha != null && typeof input.commitSha !== "string")
        )
          throw new Error("Invalid GitHub import request");
        body = new TextEncoder().encode(
          JSON.stringify(
            githubImportRequest(
              input.projectId,
              input.repositoryUrl,
              input.branchName ?? "main",
              input.commitSha ?? "",
            ),
          ),
        ).buffer as ArrayBuffer;
        headers.set("Content-Type", "application/json");
      } catch {
        return NextResponse.json(
          { errorCode: "GITHUB_URL", message: "Invalid GitHub import request" },
          { status: 400 },
        );
      }
    }
    const base = process.env["MAVIS_JAVA_URL"] ?? "http://127.0.0.1:8081";
    const isSseStream = request.method === "GET" && path.endsWith("/studio/stream");
    if (isSseStream) headers.set("Accept", "text/event-stream");
    const targetUrl = `${base.replace(/\/$/, "")}/api/v1/${path}${request.nextUrl.search}`;
    // Idempotent GETs and idempotent studio-sessions start can safely retry once if Tomcat drops an idle keep-alive socket.
    const canRetrySocketReset =
      !isSseStream &&
      (request.method === "GET" ||
        (request.method === "POST" && path.endsWith("/studio-sessions")));
    const fetchUpstream = async (): Promise<Response> => {
      const maxAttempts = canRetrySocketReset ? 2 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          return await fetch(targetUrl, {
            method: request.method,
            headers,
            body: body ?? null,
            cache: "no-store",
            redirect: "error",
            signal: isSseStream ? request.signal : AbortSignal.timeout(120000),
          });
        } catch (err) {
          const isTimeout =
            err instanceof DOMException && ["AbortError", "TimeoutError"].includes(err.name);
          if (isTimeout || attempt + 1 >= maxAttempts) throw err;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
      throw new Error("Upstream fetch exhausted");
    };
    let upstream = await fetchUpstream();
    if (upstream.status === 401 && !login && refreshToken && !rotatedRefresh) {
      const refreshed = await refreshSessionToken(refreshToken, fwdHeaders);
      token = refreshed.token;
      rotatedRefresh = refreshed.refreshToken;
      headers.set("Authorization", `Bearer ${token}`);
      upstream = await fetchUpstream();
    }
    if (isSseStream && upstream.ok && upstream.body) {
      const streamResponse = new NextResponse(upstream.body, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
      if (rotatedRefresh && token) {
        applySessionCookies(streamResponse, token, rotatedRefresh, secure);
      }
      return streamResponse;
    }
    if (login && upstream.ok) {
      const result = await upstream.json();
      const { token: jwt, refreshToken: issuedRefresh, ...user } = result.data ?? {};
      if (!jwt)
        return NextResponse.json(
          { errorCode: "BAD_GATEWAY", message: "Invalid login response" },
          { status: 502 },
        );
      const response = NextResponse.json({ ...result, data: user });
      applySessionCookies(response, jwt, issuedRefresh, secure, normalizeRoleClaim(user.role));
      return response;
    }
    const isAvatarAsset = request.method === "GET" && path.startsWith("auth/avatars/");
    const isEmptyBodyResponse =
      request.method === "HEAD" ||
      upstream.status === 204 ||
      upstream.status === 205 ||
      upstream.status === 304;
    const shouldStreamBody =
      !isEmptyBodyResponse &&
      upstream.body != null &&
      (request.method === "GET" || upstream.ok);
    const responseBody = isEmptyBodyResponse
      ? null
      : shouldStreamBody
        ? upstream.body
        : await upstream.arrayBuffer();
    const response = new NextResponse(responseBody, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "application/json",
        "Cache-Control": isAvatarAsset && upstream.ok ? "private, max-age=86400" : "no-store",
        ...(isAvatarAsset ? { "X-Content-Type-Options": "nosniff" } : {}),
        ...(upstream.headers.get("content-disposition")
          ? { "Content-Disposition": upstream.headers.get("content-disposition")! }
          : {}),
        ...(upstream.headers.get("retry-after")
          ? { "Retry-After": upstream.headers.get("retry-after")! }
          : {}),
        ...(upstream.headers.get("x-request-id")
          ? { "X-Request-Id": upstream.headers.get("x-request-id")! }
          : {}),
      },
    });
    if (rotatedRefresh && token && upstream.status !== 401) {
      applySessionCookies(response, token, rotatedRefresh, secure);
    }
    if (!login && upstream.status === 401) {
      evictRefreshTokenCache(refreshToken);
      clearSessionCookies(response);
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      evictRefreshTokenCache(refreshToken);
      const response = NextResponse.json(
        { errorCode: "AUTH_UNAUTHORIZED", message: "Please sign in" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
      clearSessionCookies(response);
      return response;
    }
    const isTimeout =
      error instanceof DOMException && ["TimeoutError", "AbortError"].includes(error.name);
    if (isTimeout) {
      return NextResponse.json(
        { errorCode: "GATEWAY_TIMEOUT", message: "The backend service took too long to respond." },
        { status: 504, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(
      {
        errorCode: "BAD_GATEWAY",
        message: "Unable to reach the backend processing service. Please try again.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
export {
  handler as GET,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
};
