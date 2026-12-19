import type { NextRequest } from "next/server";

export const githubStateCookieName = "mavis_oauth_state";

const TRUSTED_HOSTS = new Set(["localhost", "127.0.0.1", "maviss.site", "www.maviss.site"]);

function isTrustedHost(rawHost: string) {
  const hostname = rawHost.split(":")[0]?.trim().toLowerCase() ?? "";
  return TRUSTED_HOSTS.has(hostname);
}

export function publicOrigin(request: NextRequest) {
  const configured = process.env["MAVIS_PUBLIC_URL"]?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const protoHeader = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto =
    protoHeader === "https" || protoHeader === "http"
      ? protoHeader
      : request.nextUrl.protocol.replace(/:$/, "");
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const directHost = request.headers.get("host")?.trim();
  const host =
    forwardedHost && isTrustedHost(forwardedHost)
      ? forwardedHost
      : directHost && isTrustedHost(directHost)
        ? directHost
        : request.nextUrl.host;
  return `${proto}://${host}`;
}
