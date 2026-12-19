import { NextRequest, NextResponse } from "next/server";
import {
  allowedRolesForPath,
  decodeJwtRoleHint,
  defaultHomeForRole,
  isPublicRoute,
  normalizeRoleClaim,
  ROLE_HINT_COOKIE_NAME,
} from "@/lib/auth/route-policy";
import { safeLoginRedirect } from "@/lib/auth/safe-login-redirect";

export function middleware(request: NextRequest) {
  if ((process.env["MAVIS_API_MODE"] ?? "mock") !== "backend") {
    return NextResponse.next();
  }
  const pathname = request.nextUrl.pathname;
  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }
  const allowed = allowedRolesForPath(pathname, { mode: "backend" });
  if (!allowed) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get("mavis_session")?.value;
  const refreshCookie = request.cookies.get("mavis_refresh")?.value;
  const roleHintCookie = request.cookies.get(ROLE_HINT_COOKIE_NAME)?.value;

  if (!sessionCookie && !refreshCookie) {
    const loginUrl = new URL("/login", request.url);
    const next = safeLoginRedirect(`${pathname}${request.nextUrl.search}`);
    if (next) loginUrl.searchParams.set("next", next);
    return NextResponse.redirect(loginUrl, {
      status: 307,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const jwtHint = decodeJwtRoleHint(sessionCookie);
  const effectiveRole =
    !jwtHint.expired && jwtHint.role ? jwtHint.role : normalizeRoleClaim(roleHintCookie);

  if (effectiveRole && !allowed.includes(effectiveRole)) {
    return NextResponse.redirect(new URL(defaultHomeForRole(effectiveRole), request.url), {
      status: 307,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // If mavis_session is absent/expired while mavis_refresh is present, let the page load
  // so Node BFF can execute single-flight refresh instead of spuriously redirecting to /login.
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|homepage|fonts|icons|.*\\..*).*)"],
};
