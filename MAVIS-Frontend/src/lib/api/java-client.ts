import { ApiError, fromStatus, backendErrorCode, publicErrorCode } from "@/lib/errors/api-error";
import { authBackendCode, isPublicAuthPath, retryAfterSeconds } from "@/lib/auth/auth-errors";
export async function javaRequest(
  path: string,
  token: string | undefined,
  init: RequestInit = {},
): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const base =
    process.env["MAVIS_JAVA_URL"] ?? process.env["MAVIS_BACKEND_URL"] ?? "http://127.0.0.1:8081";
  const isIdempotentGet = !init.method || init.method.toUpperCase() === "GET";
  const maxAttempts = isIdempotentGet ? 2 : 1;
  const timeoutMs = path.endsWith("/runtime-plan/build-images") ? 600000 : 120000;
  let response!: globalThis.Response;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      response = await fetch(`${base.replace(/\/$/, "")}/api/v1/${path}`, {
        ...init,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError")
        throw new ApiError("timeout", 504);
      if (error instanceof DOMException && error.name === "AbortError") {
        if (init.signal?.aborted) throw new ApiError("cancelled");
        throw new ApiError("timeout", 504);
      }
      if (attempt + 1 < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      throw new ApiError("network", 502, isPublicAuthPath(path) ? "AUTH_NETWORK" : undefined);
    }
    if ((response.status === 502 || response.status === 503) && attempt + 1 < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    break;
  }
  if (!response.ok) {
    const rawError: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    const errObj =
      rawError && typeof rawError === "object" ? (rawError as Record<string, unknown>) : undefined;
    const fieldErrors = parseFieldErrors(errObj?.["fieldErrors"]);
    const rawDetails = errObj?.["details"];
    const details =
      rawDetails && typeof rawDetails === "object" && !Array.isArray(rawDetails)
        ? (rawDetails as Record<string, unknown>)
        : undefined;
    const traceId = typeof errObj?.["traceId"] === "string" ? errObj["traceId"] : undefined;
    const rawRetryAfter = details?.["retryAfterSeconds"];
    const retryAfter =
      retryAfterSeconds(response.headers.get("retry-after")) ??
      (typeof rawRetryAfter === "number" && rawRetryAfter > 0
        ? Math.ceil(rawRetryAfter)
        : undefined);
    if (isPublicAuthPath(path)) {
      throw new ApiError(
        fromStatus(response.status).kind,
        response.status,
        authBackendCode(path, response.status, rawError),
        retryAfter,
        fieldErrors,
        details,
        traceId,
      );
    }
    const code =
      publicErrorCode(errObj?.["errorCode"]) ??
      backendErrorCode(path, response.status, errObj?.["message"]);
    if (code)
      throw new ApiError(
        fromStatus(response.status).kind,
        response.status,
        code,
        retryAfter,
        fieldErrors,
        details,
        traceId,
      );
    // Only expose this exact, known profile error; never forward arbitrary
    // upstream messages or validation bodies that could contain credentials.
    if (
      path === "auth/me" &&
      ["PATCH", "PUT"].includes(init.method ?? "") &&
      response.status === 400
    ) {
      const error: unknown = await response.json().catch(() => null);
      if (
        error &&
        typeof error === "object" &&
        "message" in error &&
        error.message === "Current password is incorrect"
      )
        throw new ApiError("invalid", 400, "PROFILE_CURRENT_PASSWORD", retryAfter, fieldErrors, details, traceId);
    }
    const fallback = fromStatus(response.status);
    throw new ApiError(
      fallback.kind,
      fallback.status,
      fallback.code,
      retryAfter,
      fieldErrors,
      details,
      traceId,
    );
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new ApiError("contract", 502);
  }
  if (!raw || typeof raw !== "object" || !("code" in raw)) throw new ApiError("contract", 502);
  if (typeof raw.code !== "number" || raw.code >= 400) throw new ApiError("contract", 502);
  return "data" in raw ? raw.data : undefined;
}

function parseFieldErrors(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, string] => typeof entry[0] === "string" && typeof entry[1] === "string",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
