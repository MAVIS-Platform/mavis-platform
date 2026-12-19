"use client";
import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { safeLoginRedirect } from "@/lib/auth/safe-login-redirect";
import { defaultLoginDestination } from "@/lib/auth/login-destination";
import { useApi, useSession } from "@/hooks/use-api";
import { hasPermission, type Permission } from "@/lib/auth/permissions";
import type { AppRole } from "@/types/domain";
import { LoadingState, ErrorState } from "@/components/shared/request-state";
import { Button } from "@/components/ui/button";
import { LocaleSwitchButton, useLocale } from "@/lib/i18n/locale-context";

function LoginRedirect() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const query = params.toString();
    const next = safeLoginRedirect(`${pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    let expired = false;
    try {
      if (window.sessionStorage?.getItem("mavis.sessionExpired") === "1") {
        expired = true;
        window.sessionStorage.removeItem("mavis.sessionExpired");
      }
    } catch {
      // ignore storage errors
    }
    const qs = new URLSearchParams();
    if (expired) qs.set("expired", "1");
    if (next) qs.set("next", next);
    const suffix = qs.toString();
    router.replace(suffix ? `/login?${suffix}` : "/login");
  }, [pathname, params, router]);
  return (
    <div className="mx-auto max-w-lg p-8">
      <LoadingState label="Returning to sign in…" />
    </div>
  );
}

function RoleRedirect({ to }: { to: string }) {
  const router = useRouter();
  const { t } = useLocale();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return (
    <div className="mx-auto max-w-lg p-8">
      <LoadingState label={t("Redirecting to your workspace…", "Đang chuyển về không gian làm việc…")} />
    </div>
  );
}

export function RequireSession({
  children,
  permission,
  allowedRoles,
  redirectOnForbidden = false,
}: {
  children: ReactNode;
  permission?: Permission;
  allowedRoles?: readonly AppRole[];
  redirectOnForbidden?: boolean;
}) {
  const session = useSession();
  const api = useApi();
  const { t } = useLocale();
  if (session.isPending)
    return (
      <div className="mx-auto max-w-lg p-8">
        <LoadingState label={t("Checking session…", "Đang kiểm tra phiên làm việc…")} />
      </div>
    );
  if (session.isError)
    return (
      <div className="mx-auto max-w-lg p-8">
        <ErrorState
          error={session.error}
          onRetry={() => {
            void session.refetch();
          }}
        />
        <Button asChild className="mt-4" variant="outline">
          <Link href="/login">{t("Sign in options", "Về trang đăng nhập")}</Link>
        </Button>
      </div>
    );
  if (!session.data.user) return <LoginRedirect />;
  if (allowedRoles && !allowedRoles.includes(session.data.user.role)) {
    if (redirectOnForbidden) {
      return <RoleRedirect to={defaultLoginDestination(session.data.user.role)} />;
    }
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8" role="alert">
        <div className="flex justify-end">
          <LocaleSwitchButton />
        </div>
        <h1 className="text-xl font-semibold">{t("Access unavailable", "Không có quyền truy cập")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Your account does not have permission to view this page.",
            "Tài khoản của bạn không có quyền xem trang này.",
          )}
        </p>
        <Button asChild variant="outline">
          <Link href={defaultLoginDestination(session.data.user.role)}>
            {t("Return to your workspace", "Quay lại trang chính")}
          </Link>
        </Button>
      </div>
    );
  }
  if (
    permission &&
    !hasPermission(session.data.user.role, permission) &&
    !(api.mode === "backend" && permission.startsWith("project:"))
  )
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8" role="alert">
        <div className="flex justify-end">
          <LocaleSwitchButton />
        </div>
        <h1 className="text-xl font-semibold">{t("Access unavailable", "Không có quyền truy cập")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Your account does not have permission to view this page.",
            "Tài khoản của bạn không có quyền xem trang này.",
          )}
        </p>
        <Button asChild variant="outline">
          <Link href={defaultLoginDestination(session.data.user.role)}>
            {t("Return to your workspace", "Quay lại trang chính")}
          </Link>
        </Button>
      </div>
    );
  return children;
}
