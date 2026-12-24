"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  LIST_RETURN_SCOPES,
  appendReturnTo,
  buildUrlWithParams,
  parsePositiveIntParam,
  rememberListReturnUrl,
} from "@/lib/list-return-state";
import { useQueryClient } from "@tanstack/react-query";
import { useApi, useApiMutation, useApiQuery } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  Database,
  HardDrive,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  DetailPanel,
  StatusBadge,
  StatusLabel,
  SummaryCard,
  DataTable,
} from "@/components/shared/data";
import { ErrorState, RequestState } from "@/components/shared/request-state";
import { ConfirmDialog, Pagination } from "@/components/shared/forms";

function formatRunnerModeLabel(
  mode: string | null | undefined,
  t: (enText: string, viText?: string) => string,
): string {
  const norm = (mode ?? "").trim().toUpperCase();
  if (norm === "REMOTE_WORKER") return t("Remote Runner Worker", "Worker Runner từ xa");
  if (norm === "LOCAL_DOCKER") return t("Local Docker", "Docker nội bộ");
  if (norm === "SIMULATED") return t("Simulated", "Mô phỏng");
  if (!norm) return t("Standard", "Tiêu chuẩn");
  return norm.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function AdminToolbar({
  children,
  fetching,
  refresh,
  updatedAt,
  showRefresh = true,
}: {
  children?: ReactNode;
  fetching: boolean;
  refresh: () => void;
  updatedAt?: number;
  showRefresh?: boolean | undefined;
}) {
  const { locale, t } = useLocale();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        {updatedAt ? (
          <span className="mavis-tabular">
            {t("Updated", "Cập nhật lúc")}{" "}
            {new Date(updatedAt).toLocaleTimeString(
              locale === "vi" ? "vi-VN" : "en-US",
              locale === "vi" ? { hour12: false } : undefined,
            )}
          </span>
        ) : null}
        {showRefresh && (
          <Button size="sm" variant="outline" disabled={fetching} onClick={refresh}>
            <RefreshCw className={fetching ? "size-4 animate-spin" : "size-4"} />
            {fetching ? t("Refreshing…", "Đang tải lại…") : t("Refresh", "Làm mới")}
          </Button>
        )}
      </div>
    </div>
  );
}
export function PageResults({
  count,
  page,
  onPage,
}: {
  count: number;
  page: number;
  onPage: (page: number) => void;
}) {
  const { t } = useLocale();
  const pages = Math.max(1, Math.ceil(count / 10)),
    active = Math.min(page, pages);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="mavis-tabular text-xs text-muted-foreground">
        {count
          ? `${(active - 1) * 10 + 1}–${Math.min(active * 10, count)} ${t("of", "trên")} ${count}`
          : t("0 matching records", "0 bản ghi phù hợp")}
      </p>
      <Pagination page={active} pageCount={pages} onPageChange={onPage} />
    </div>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-xl border bg-muted/30 p-4 text-sm text-muted-foreground">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
const bytes = (n: number) => `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;

export function formatRuntimeWarning(
  warning: string,
  locale: string,
  t: (en: string, vi?: string) => string,
): string {
  const isVi = locale === "vi";
  if (/MAVIS_RUNNER_SANDBOX_REGISTRY|shared (container |image )?registry/i.test(warning)) {
    return isVi
      ? "Chế độ Worker từ xa chưa cấu hình kho chứa image dùng chung: các bài Lab dùng Dockerfile cần một Registry chung để Worker tải image."
      : "Remote worker mode is active without a shared container registry: custom Dockerfile labs require a shared image registry.";
  }
  if (/No remote worker poll received yet/i.test(warning)) {
    return isVi
      ? "Chưa nhận được tín hiệu hoạt động từ Worker từ xa."
      : "No remote worker poll received yet.";
  }
  const diskMatch = warning.match(/Host free disk space is low \((\d+)\s*MiB free;\s*threshold\s*(\d+)\s*MiB\)/i);
  if (diskMatch) {
    return isVi
      ? `Dung lượng ổ đĩa trống trên máy chủ đang thấp (còn ${diskMatch[1]} MiB; ngưỡng ${diskMatch[2]} MiB).`
      : warning;
  }
  const staleMatch = warning.match(/Remote worker heartbeat is stale \((\d+)s since last poll;\s*threshold\s*(\d+)s\)/i);
  if (staleMatch) {
    return isVi
      ? `Tín hiệu Worker từ xa bị chậm (${staleMatch[1]} giây chưa phản hồi; ngưỡng ${staleMatch[2]} giây).`
      : warning;
  }
  const waitMatch = warning.match(/Oldest queued Studio session has waited (\d+)s \(threshold (\d+)s\)/i);
  if (waitMatch) {
    return isVi
      ? `Phiên Studio chờ lâu nhất đã đợi ${waitMatch[1]} giây (ngưỡng ${waitMatch[2]} giây).`
      : warning;
  }
  return t(warning);
}

export function AdminCommandHeader({
  active,
  onRefresh,
  refreshing,
}: {
  active: "health" | "users" | "studio-setup" | "profiles" | "audit";
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const { t } = useLocale();
  const api = useApi();
  const queryClient = useQueryClient();
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const health = useApiQuery("adminHealth", {}, { refreshMs: 30000, staleTime: 30000 });
  const runtimeHealth = useApiQuery("adminRuntimeHealth", {}, { refreshMs: 30000, staleTime: 15000 });
  const counts = useApiQuery("platformSummary", {}, { staleTime: 60000 });
  const runtimeReady = runtimeHealth.data?.surveyReadiness;
  const runtimeAlert = runtimeReady === "BLOCKED" || runtimeReady === "DEGRADED";
  const isUp = health.data?.status === "UP" && !runtimeAlert;
  const isDegraded = health.data?.status === "DEGRADED" || runtimeAlert;
  const pendingOrLocked =
    (counts.data?.pendingVerificationUsers ?? 0) + (counts.data?.lockedUsers ?? 0);

  const tabs: Array<{
    id: "health" | "users" | "studio-setup" | "profiles";
    href: string;
    label: string;
    icon: typeof Activity;
  }> = [
    {
      id: "health",
      href: "/administration/health",
      label: t("Overview", "Tổng quan"),
      icon: Activity,
    },
    {
      id: "users",
      href: "/administration/users",
      label: t("Users & Roles", "Người dùng"),
      icon: Users,
    },
    {
      id: "studio-setup",
      href: "/administration/studio-setup",
      label: t("Studio Setup", "Studio"),
      icon: Boxes,
    },
    {
      id: "profiles",
      href: "/administration/profiles",
      label: t("Quotas & Audit", "Hạn mức & Nhật ký"),
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-4">
      <section className="mavis-hero-surface p-6 text-white">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-xs font-medium text-sky-100">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t("Enterprise Governance", "Quản Trị Hệ Thống Doanh Nghiệp")}
              </span>
              <Badge
                className={
                  isUp
                    ? "border-emerald-300/40 bg-emerald-500/25 text-emerald-100"
                    : isDegraded
                      ? "border-amber-300/40 bg-amber-500/25 text-amber-100"
                      : "border-white/25 bg-white/15 text-white"
                }
              >
                {isUp
                  ? t("System Healthy", "Hệ Thống Ổn Định")
                  : isDegraded
                    ? t("Attention Required", "Cần Kiểm Tra")
                    : t("Checking Status", "Đang Kiểm Tra")}
              </Badge>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {t("MAVIS Control Center", "Trung Tâm Quản Trị MAVIS")}
            </h1>
            <p className="text-sm text-sky-100/90">
              {t(
                "Monitor platform health, provision Lecturer & Student accounts, govern execution profiles, and audit security jobs.",
                "Giám sát sức khỏe hệ thống, cấp tài khoản Giảng viên/Sinh viên, cấu hình Runtime & hạn mức AI.",
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={Boolean(refreshing || manualRefreshing || health.isFetching)}
            onClick={() => {
              setManualRefreshing(true);
              void (async () => {
                try {
                  const fresh = await api.execute("adminHealth", { refresh: true });
                  queryClient.setQueryData(["api", "adminHealth", {}], fresh);
                } catch {
                  await health.refetch();
                } finally {
                  setManualRefreshing(false);
                }
              })();
              void runtimeHealth.refetch();
              void counts.refetch();
              onRefresh?.();
            }}
            className="border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
          >
            <RefreshCw
              className={`mr-1.5 h-4 w-4 ${refreshing || manualRefreshing || health.isFetching ? "animate-spin" : ""}`}
            />
            {t("Refresh", "Làm mới")}
          </Button>
        </div>

        <nav
          aria-label={t("Admin Control Center Sections", "Khu vực quản trị")}
          className="mt-5 flex flex-nowrap gap-1.5 overflow-x-auto rounded-xl bg-black/25 p-1.5 backdrop-blur-sm"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const current =
              active === tab.id || (tab.id === "profiles" && active === "audit");
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors lg:px-3 lg:py-2 lg:text-sm ${
                  current
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-white/85 hover:bg-white/15 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {tab.label}
              </Link>
            );
          })}
        </nav>

        {(active === "profiles" || active === "audit") && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/15 pt-3 text-xs">
            <span className="text-sky-100/80">{t("Governance view:", "Phân mục:")}</span>
            <Link
              href="/administration/profiles"
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                active === "profiles"
                  ? "bg-white/20 text-white"
                  : "text-sky-100 hover:bg-white/10"
              }`}
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              {t("Execution Profiles & Quotas", "Cấu hình Runtime & Hạn mức")}
            </Link>
            <Link
              href="/administration/audit"
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                active === "audit"
                  ? "bg-white/20 text-white"
                  : "text-sky-100 hover:bg-white/10"
              }`}
            >
              <ScrollText className="size-3.5" aria-hidden="true" />
              {t("Audit Logs & Background Jobs", "Nhật ký Hệ thống & Tác vụ")}
            </Link>
          </div>
        )}
      </section>

      {(health.isError || counts.isError) && (
        <ErrorState
          error={health.error ?? counts.error}
          onRetry={() => {
            if (health.isError) void health.refetch();
            if (counts.isError) void counts.refetch();
          }}
        />
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="mavis-card-hover rounded-2xl border border-t-4 border-t-primary bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Total Accounts", "Tổng tài khoản")}
          </p>
          <p className="mavis-tabular mt-1.5 text-2xl font-bold text-foreground">
            {counts.data?.users ?? "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.data
              ? `${counts.data.activeLecturers ?? 0} ${t("lecturers", "giảng viên")} · ${counts.data.activeStudents ?? 0} ${t("students", "sinh viên")}`
              : "—"}
          </p>
        </div>
        <div className="mavis-card-hover rounded-2xl border border-t-4 border-t-rose-500 bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Pending & Locked", "Chờ duyệt & Đang khóa")}
          </p>
          <p className="mavis-tabular mt-1.5 text-2xl font-bold text-foreground">
            {counts.data ? pendingOrLocked : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.data
              ? `${counts.data.pendingVerificationUsers ?? 0} ${t("pending", "chờ kích hoạt")} · ${counts.data.lockedUsers ?? 0} ${t("locked", "bị khóa")}`
              : "—"}
          </p>
        </div>
        <div className="mavis-card-hover rounded-2xl border border-t-4 border-t-sky-500 bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Guided Labs & Projects", "Bài Lab & Dự án")}
          </p>
          <p className="mavis-tabular mt-1.5 text-2xl font-bold text-foreground">
            {counts.data?.totalGuidedLabs ?? "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.data
              ? `${counts.data.projects ?? 0} ${t("registered repositories", "dự án trên nền tảng")}`
              : "—"}
          </p>
        </div>
        <div className="mavis-card-hover rounded-2xl border border-t-4 border-t-emerald-500 bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Running Sessions", "Phiên thực hành đang chạy")}
          </p>
          <p className="mavis-tabular mt-1.5 text-2xl font-bold text-foreground">
            {counts.data?.runningSessions ?? "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.data
              ? `${
                  (counts.data.queuedSessions ?? 0) > 0
                    ? `${counts.data.queuedSessions} ${t("queued", "đang xếp hàng")} · `
                    : ""
                }${counts.data.analysisJobs ?? 0} ${t("analysis jobs tracked", "tác vụ phân tích")}`
              : "—"}
          </p>
        </div>
      </section>
    </div>
  );
}

export function SystemHealth() {
  const { t } = useLocale();
  const { locale } = useLocale();
  const health = useApiQuery("adminHealth", {}, { refreshMs: 30000 });
  const runtimeHealth = useApiQuery("adminRuntimeHealth", {}, { refreshMs: 15000 });
  const sweepOrphans = useApiMutation("adminSweepOrphans", { suppressToast: true });
  const counts = useApiQuery("platformSummary", {});
  const data = health.data,
    issues = data?.checks.filter((c) => c.status !== "UP") ?? [];
  const rt = runtimeHealth.data;
  const icons: Record<string, typeof Server> = {
    backend: Server,
    database: Database,
    worker: Activity,
    storage: HardDrive,
  };
  return (
    <div className="space-y-6">
      <AdminCommandHeader
        active="health"
        refreshing={health.isFetching || runtimeHealth.isFetching}
        onRefresh={() => {
          void health.refetch();
          void runtimeHealth.refetch();
          void counts.refetch();
        }}
      />
      <AdminToolbar
        fetching={health.isFetching || runtimeHealth.isFetching}
        updatedAt={health.dataUpdatedAt}
        showRefresh={false}
        refresh={() => {
          void health.refetch();
          void runtimeHealth.refetch();
          void counts.refetch();
        }}
      >
        <span className="text-sm text-muted-foreground">
          {t(
            "Live infrastructure checks · refresh every 30 seconds",
            "Kiểm tra hạ tầng trực tiếp · tự động làm mới mỗi 30 giây",
          )}
        </span>
      </AdminToolbar>
      <RequestState query={health}>
        {data && (
          <div className="space-y-5">
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5">
              <div className="flex items-start gap-3">
                {data.status === "UP" ? (
                  <CheckCircle2 className="mt-1 size-6 text-emerald-500" />
                ) : (
                  <AlertTriangle className="mt-1 size-6 text-amber-500" />
                )}
                <div>
                  <h2 className="text-lg font-semibold">
                    {data.status === "UP"
                      ? t("Core services are responding", "Các dịch vụ cốt lõi đang hoạt động ổn định")
                      : data.status === "DEGRADED"
                        ? t("Attention required", "Cần kiểm tra hạ tầng")
                        : t("Some checks are unavailable", "Một số dịch vụ kiểm tra chưa khả dụng")}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {data.checks.filter((c) => c.status === "UP").length} / {data.checks.length}{" "}
                    {t("checks healthy · measured", "dịch vụ khỏe mạnh · đo lúc")}{" "}
                    {new Date(data.checkedAt).toLocaleTimeString(
                      locale === "vi" ? "vi-VN" : "en-US",
                      locale === "vi" ? { hour12: false } : undefined,
                    )}
                  </p>
                </div>
              </div>
              <StatusBadge
                status={
                  data.status === "UP"
                    ? t("Healthy", "Khỏe mạnh")
                    : data.status === "DEGRADED"
                      ? t("Degraded", "Suy giảm")
                      : t("Needs verification", "Cần xác minh")
                }
                variant={data.status === "UP" ? "success" : "warning"}
              />
            </section>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {data.checks.map((c) => {
                const Icon = icons[c.id] ?? Server;
                return (
                  <section key={c.id} className="mavis-card-hover flex flex-col gap-3 rounded-xl border bg-card p-5">
                    <div className="flex items-center justify-between gap-2">
                      <Icon className="size-5 text-muted-foreground" />
                      <StatusBadge
                        status={
                          c.status === "UP"
                            ? t("Healthy", "Khỏe mạnh")
                            : c.status === "WARNING"
                              ? t("Warning", "Cảnh báo")
                              : c.status === "DOWN"
                                ? t("Down", "Ngừng hoạt động")
                                : c.status === "DISABLED"
                                  ? t("Disabled", "Đang tắt")
                                  : t("Unknown", "Chưa xác định")
                        }
                        variant={
                          c.status === "UP"
                            ? "success"
                            : c.status === "DOWN"
                              ? "destructive"
                              : "warning"
                        }
                      />
                    </div>
                    <h3 className="font-semibold">{t(c.name)}</h3>
                    <p className="flex-1 text-sm text-muted-foreground">{t(c.message)}</p>
                    <p className="mavis-tabular text-xs text-muted-foreground">
                      {c.latencyMs === null
                        ? c.id === "backend"
                          ? t("Authenticated request served", "Đã phục vụ yêu cầu xác thực")
                          : t("Filesystem / configuration check", "Kiểm tra hệ thống tệp / cấu hình")
                        : `${c.latencyMs} ms ${t("response", "phản hồi")}`}
                    </p>
                  </section>
                );
              })}
            </div>
            {issues.length > 0 && (
              <DetailPanel title={t("Recommended actions", "Hành động khuyến nghị")}>
                <ul className="space-y-3">
                  {issues.map((c) => (
                    <li key={c.id} className="border-l-2 border-amber-500 pl-3 text-sm">
                      <strong>{t(c.name)}</strong>
                      <p className="mt-1 text-muted-foreground">{t(c.action ?? c.message)}</p>
                    </li>
                  ))}
                </ul>
              </DetailPanel>
            )}
            {data.jvm.maxBytes > 0 && (
              <div className="grid gap-4 sm:grid-cols-3">
                <SummaryCard
                  label={t("Backend JVM memory", "Bộ nhớ JVM máy chủ")}
                  value={`${Math.round(data.jvm.usedBytes / 1024 / 1024)} MB`}
                  description={`${t("Maximum", "Tối đa")} ${Math.round(data.jvm.maxBytes / 1024 / 1024)} MB · ${t("application process only", "chỉ tính tiến trình ứng dụng")}`}
                />
                <SummaryCard
                  label={t("Backend uptime", "Thời gian chạy máy chủ")}
                  value={`${Math.floor(data.jvm.uptimeSeconds / 3600)}h ${Math.floor((data.jvm.uptimeSeconds % 3600) / 60)}m`}
                  description={t(
                    "Since the application process started",
                    "Tính từ lúc khởi động tiến trình ứng dụng",
                  )}
                />
                <SummaryCard
                  label={t("Storage free", "Dung lượng lưu trữ còn trống")}
                  value={
                    data.storage.freeBytes !== undefined
                      ? bytes(data.storage.freeBytes)
                      : t("Not measured", "Chưa đo")
                  }
                  description={
                    data.storage.totalBytes !== undefined
                      ? `${bytes(data.storage.totalBytes)} ${t("volume capacity", "tổng dung lượng ổ")}`
                      : t("Upload volume", "Ổ lưu trữ tải lên")
                  }
                />
                {data.hikariPool && (
                  <SummaryCard
                    label={t("Database Pool (HikariCP)", "Pool kết nối DB (HikariCP)")}
                    value={`${data.hikariPool.activeConnections} / ${data.hikariPool.maximumPoolSize}`}
                    description={`${t("Idle", "Chờ")}: ${data.hikariPool.idleConnections} · ${t("Waiting", "Xếp hàng")}: ${data.hikariPool.threadsAwaitingConnection}`}
                  />
                )}
                {data.sseTelemetry && (
                  <SummaryCard
                    label={t("Live SSE Streams", "Luồng SSE trực tiếp")}
                    value={`${data.sseTelemetry.totalSubscribers} / ${data.sseTelemetry.maxGlobalSubscribers}`}
                    description={`${t("Active streams", "Phiên stream đang mở")}: ${data.sseTelemetry.activeStreams}`}
                  />
                )}
                {data.jvm.threadCount !== undefined && (
                  <SummaryCard
                    label={t("JVM Threads & GC", "Luồng JVM & GC")}
                    value={`${data.jvm.threadCount}`}
                    description={`${t("GC runs", "Lần GC")}: ${data.jvm.gcCount ?? 0} (${data.jvm.gcTimeMs ?? 0} ms)`}
                  />
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {t(data.scope)}{" "}
              {t(
                "An available Worker does not confirm workload Runner readiness.",
                "Worker sẵn sàng không đồng nghĩa Runner thực thi tải đã được kích hoạt.",
              )}
            </p>
          </div>
        )}
      </RequestState>
      <DetailPanel
        title={t("Studio Runtime Ops & Sandbox Queue", "Vận hành Studio Runtime & Hàng chờ Sandbox")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {rt && (
              <StatusBadge
                preserveCase
                status={`${
                  rt.surveyReadiness === "READY"
                    ? t("Ready", "Sẵn sàng")
                    : rt.surveyReadiness === "DEGRADED"
                      ? t("Degraded", "Suy giảm")
                      : t("Unavailable", "Không khả dụng")
                } · ${rt.effectiveOciRuntime}`}
                variant={
                  rt.surveyReadiness === "READY"
                    ? "success"
                    : rt.surveyReadiness === "DEGRADED"
                      ? "warning"
                      : "destructive"
                }
              />
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={sweepOrphans.isPending}
              onClick={() =>
                sweepOrphans.mutate(
                  {},
                  {
                    onSuccess: () => {
                      void runtimeHealth.refetch();
                    },
                  },
                )
              }
            >
              {sweepOrphans.isPending
                ? t("Sweeping…", "Đang dọn dẹp…")
                : t("Sweep Orphans & Cache", "Dọn container mồ côi")}
            </Button>
          </div>
        }
      >
        <RequestState query={runtimeHealth}>
          {rt && (
            <div className="space-y-4">
              {sweepOrphans.data && (
                <p
                  role={sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER" ? "alert" : "status"}
                  className={
                    sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER"
                      ? "rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                      : "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
                  }
                >
                  {sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER"
                    ? t(
                        "Remote Worker mode is active: local orphan sweep was skipped because containers run on a separate Runner host.",
                        "Hệ thống đang chạy chế độ Remote Worker: bỏ qua quét container cục bộ do Docker chạy trên máy chủ Runner riêng.",
                      )
                    : t(
                        `Sweep finished: ${sweepOrphans.data.orphansRemoved} orphan stack(s) removed${sweepOrphans.data.diskPruned ? " · stale cache pruned" : ""}.`,
                        `Đã dọn dẹp: xóa ${sweepOrphans.data.orphansRemoved} stack mồ côi${sweepOrphans.data.diskPruned ? " · đã giải phóng bộ đệm ổ đĩa" : ""}.`,
                      )}
                </p>
              )}
              {sweepOrphans.error && <ErrorState error={sweepOrphans.error} />}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <SummaryCard
                  label={
                    rt.maxActiveSessions <= 0
                      ? t("Active Studio Sessions", "Phiên Studio đang chạy")
                      : t("Active Sandbox Slots", "Slot Sandbox đang chạy")
                  }
                  value={
                    rt.maxActiveSessions <= 0
                      ? `${rt.activeSessions}`
                      : `${rt.activeSessions} / ${rt.maxActiveSessions}`
                  }
                  description={
                    rt.maxActiveSessions <= 0
                      ? rt.perUserCpuCores && rt.perUserRamMiB
                        ? `${t("Elastic", "Co giãn")} · ~${rt.perUserCpuCores.toFixed(2)} vCPU · ${
                            rt.perUserRamMiB >= 1024
                              ? `${(rt.perUserRamMiB / 1024).toFixed(1)} GB`
                              : `${rt.perUserRamMiB} MB`
                          }/${t("user", "người")}`
                        : `${t("Elastic (Uncapped)", "Co giãn (Không giới hạn)")} · ${formatRunnerModeLabel(rt.runnerMode, t)}`
                      : `${t("Mode", "Chế độ")}: ${formatRunnerModeLabel(rt.runnerMode, t)} · OCI: ${rt.effectiveOciRuntime}`
                  }
                />
                <SummaryCard
                  label={t("Estimated Capacity", "Dự kiến chịu tải")}
                  value={
                    rt.estimatedSmoothUsers && rt.estimatedSmoothUsers > 0
                      ? t(`~${rt.estimatedSmoothUsers} smooth`, `~${rt.estimatedSmoothUsers} mượt`)
                      : "—"
                  }
                  description={
                    rt.estimatedMaxUsers && rt.estimatedMaxUsers > 0
                      ? `${t("Max elastic", "Tối đa co giãn")}: ~${rt.estimatedMaxUsers} ${t("users", "người")} · ${rt.hostCpuCores ?? 0} vCPU`
                      : `${rt.hostCpuCores ?? 0} vCPU`
                  }
                />
                <SummaryCard
                  label={t("Runner Host RAM", "RAM máy chủ Runner")}
                  value={
                    rt.hostRamTotalMiB && rt.hostRamTotalMiB > 0
                      ? rt.hostRamAvailableMiB != null && rt.hostRamAvailableMiB >= 0
                        ? `${((rt.hostRamTotalMiB - rt.hostRamAvailableMiB) / 1024).toFixed(1)} / ${(rt.hostRamTotalMiB / 1024).toFixed(1)} GB`
                        : `${(rt.hostRamTotalMiB / 1024).toFixed(1)} GB`
                      : "—"
                  }
                  description={
                    rt.hostRamTotalMiB && rt.hostRamTotalMiB > 0
                      ? rt.hostRamAvailableMiB != null && rt.hostRamAvailableMiB >= 0
                        ? `${(rt.hostRamAvailableMiB / 1024).toFixed(1)} GB ${t("free", "trống")} · ${(rt.hostRamTotalMiB / 1024).toFixed(1)} GB ${t("total", "tổng")}`
                        : `${(rt.hostRamTotalMiB / 1024).toFixed(1)} GB ${t("total RAM", "tổng RAM")}`
                      : t("Awaiting host telemetry", "Đang chờ thông số máy chủ")
                  }
                />
                <SummaryCard
                  label={t("Runner Host Disk", "Dung lượng ổ đĩa Runner")}
                  value={
                    rt.diskFreeMiB >= 0
                      ? rt.diskTotalMiB > 0
                        ? `${(rt.diskFreeMiB / 1024).toFixed(1)} / ${(rt.diskTotalMiB / 1024).toFixed(1)} GB`
                        : `${(rt.diskFreeMiB / 1024).toFixed(1)} GB`
                      : "—"
                  }
                  description={
                    rt.diskTotalMiB > 0
                      ? `${(rt.diskFreeMiB / 1024).toFixed(1)} GB ${t("free", "trống")} · ${(rt.diskTotalMiB / 1024).toFixed(1)} GB ${t("total", "tổng")}${rt.diskLowWarning ? ` · ${t("LOW DISK", "Ổ ĐĨA THẤP")}` : ""}`
                      : t("Host volume", "Ổ đĩa máy chủ")
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <span>
                  {t("Mode", "Chế độ")}: <strong className="text-foreground">{formatRunnerModeLabel(rt.runnerMode, t)}</strong> ({rt.effectiveOciRuntime})
                </span>
                {typeof rt.workerNodeCount === "number" && (
                  <span>
                    {t("Workers", "Node Worker")}: <strong className="mavis-tabular text-foreground">{rt.workerNodeCount}</strong>
                  </span>
                )}
                <span>
                  {t("Queue", "Hàng chờ")}:{" "}
                  <strong className="mavis-tabular text-foreground">
                    {rt.maxQueuedSessions <= 0
                      ? `${rt.queuedSessions}`
                      : `${rt.queuedSessions} / ${rt.maxQueuedSessions}`}
                  </strong>
                  {rt.oldestQueuedWaitSeconds ? ` (${rt.oldestQueuedWaitSeconds}s)` : ""}
                </span>
                <span>
                  {t("Watchdog Reaped", "Watchdog thu hồi")}:{" "}
                  <strong className="mavis-tabular text-foreground">
                    {rt.orphansReapedTotal + rt.abandonedReapedTotal + rt.staleDispatchesReapedTotal}
                  </strong>{" "}
                  ({rt.orphansReapedTotal} {t("orphans", "mồ côi")} · {rt.abandonedReapedTotal} {t("idle", "nhàn rỗi")} ·{" "}
                  {rt.staleDispatchesReapedTotal} {t("stale", "quá hạn")})
                </span>
              </div>
              {rt.warnings.length > 0 && (
                <ul className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-200">
                  {rt.warnings.map((w) => (
                    <li key={w}>• {formatRuntimeWarning(w, locale, t)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </RequestState>
      </DetailPanel>
      <DetailPanel
        title={t("Platform inventory", "Tổng quan tài nguyên nền tảng")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/administration/users">
                {t("Manage accounts", "Quản lý tài khoản")} <ArrowUpRight className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/administration/jobs">
                {t("Review analysis jobs", "Xem tác vụ phân tích")} <ArrowUpRight className="size-4" />
              </Link>
            </Button>
          </div>
        }
      >
        <RequestState query={counts}>
          {counts.data && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <SummaryCard label={t("Projects", "Dự án")} value={counts.data.projects} />
              <SummaryCard label={t("Total Accounts", "Tổng tài khoản")} value={counts.data.users} />
              <SummaryCard label={t("Active Lecturers", "Giảng viên hoạt động")} value={counts.data.activeLecturers ?? "—"} />
              <SummaryCard label={t("Active Students", "Sinh viên hoạt động")} value={counts.data.activeStudents ?? "—"} />
              <SummaryCard
                label={t("Pending Verification", "Chờ kích hoạt")}
                value={counts.data.pendingVerificationUsers ?? "—"}
              />
              <SummaryCard label={t("Locked Accounts", "Tài khoản bị khóa")} value={counts.data.lockedUsers ?? "—"} />
              <SummaryCard label={t("Guided Labs", "Bài Lab hướng dẫn")} value={counts.data.totalGuidedLabs ?? "—"} />
              <SummaryCard
                label={t("Running Sessions", "Phiên đang chạy")}
                value={counts.data.runningSessions}
                description={`${
                  (counts.data.queuedSessions ?? 0) > 0
                    ? `${counts.data.queuedSessions} ${t("queued", "đang xếp hàng")} · `
                    : ""
                }${counts.data.analysisJobs} ${t("analysis jobs recorded", "tác vụ phân tích đã ghi nhận")}`}
              />
            </div>
          )}
        </RequestState>
      </DetailPanel>
    </div>
  );
}
export function AdminRuntimeSummary() {
  const { t } = useLocale();
  const router = useRouter();
  const pathname = usePathname() || "/administration/profiles";
  const searchParams = useSearchParams();
  const q = useApiQuery("runtimeReadSessions", { projectId: "*" }, { refreshMs: 30000 });
  const forceStop = useApiMutation("forceStopRuntimeSession", { suppressToast: true });
  const [confirmStopTarget, setConfirmStopTarget] = useState<{
    id: string;
    scenarioName?: string | null;
  } | null>(null);
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get("page"), 1));
  const syncRuntimeUrl = (nextPage: number) => {
    const nextUrl = buildUrlWithParams(pathname, searchParams, { page: nextPage }, { page: 1 });
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_RUNTIME_SUMMARY, nextUrl);
    router.replace(nextUrl, { scroll: false });
  };
  const rows = q.data ?? [],
    runtimePageCount = Math.max(1, Math.ceil(rows.length / 10)),
    activePage = q.isSuccess ? Math.min(page, runtimePageCount) : page,
    active = rows.filter((r) =>
      ["QUEUED", "READY_FOR_DISPATCH", "RUNNING", "ALLOCATED", "CANCELLING"].includes(
        r.executionStatus,
      ),
    );
  const currentRuntimeHref = buildUrlWithParams(
    pathname,
    searchParams,
    { page: activePage },
    { page: 1 },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_RUNTIME_SUMMARY, currentRuntimeHref);
  }, [currentRuntimeHref]);
  useEffect(() => {
    if (q.isSuccess && page > runtimePageCount) {
      setPage(runtimePageCount);
      syncRuntimeUrl(runtimePageCount);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isSuccess, runtimePageCount]);
  const stoppable = (status: string) =>
    [
      "NOT_STARTED",
      "PENDING",
      "QUEUED",
      "READY_FOR_DISPATCH",
      "APPROVED",
      "ALLOCATED",
      "RUNNING",
    ].includes(status);
  return (
    <div className="space-y-5">
      <AdminToolbar
        fetching={q.isFetching}
        updatedAt={q.dataUpdatedAt}
        refresh={() => void q.refetch()}
      >
        <Button asChild variant="outline" size="sm">
          <Link
            href={appendReturnTo("/administration/admin-sessions", currentRuntimeHref)}
            onClick={() =>
              rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_RUNTIME_SUMMARY, currentRuntimeHref)
            }
          >
            {t("Inspect session details", "Xem chi tiết phiên")} <ArrowUpRight className="size-4" />
          </Link>
        </Button>
      </AdminToolbar>
      {forceStop.error && !confirmStopTarget && <ErrorState error={forceStop.error} />}
      <RequestState query={q}>
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryCard
              label={t("Recent sessions", "Phiên gần đây")}
              value={rows.length}
              description={t(
                "Latest 50 sessions returned by the server",
                "50 phiên gần nhất máy chủ trả về",
              )}
            />
            <SummaryCard label={t("Active / stopping", "Đang chạy / đang dừng")} value={active.length} />
            <SummaryCard
              label={t("Failed / timed out", "Lỗi / hết thời gian")}
              value={rows.filter((r) => ["FAILED", "TIMED_OUT"].includes(r.executionStatus)).length}
            />
            <SummaryCard
              label={t("Cleanup needs review", "Cần kiểm tra dọn dẹp")}
              value={
                rows.filter((r) =>
                  ["FAILED", "PENDING", "INCOMPLETE", "UNCONFIRMED"].includes(r.cleanupStatus),
                ).length
              }
            />
          </div>
          <DetailPanel title={t("Recent execution history", "Lịch sử thực thi gần đây")}>
            <DataTable
              emptyDescription={t(
                "Try clearing the filters or refresh to check for new records.",
                "Hãy xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.",
              )}
              caption={t("Recent runtime sessions", "Các phiên Runtime gần đây")}
              rows={rows.slice(
                (Math.min(page, Math.max(1, Math.ceil(rows.length / 10))) - 1) * 10,
                Math.min(page, Math.max(1, Math.ceil(rows.length / 10))) * 10,
              )}
              rowKey={(r) => r.id}
              columns={[
                {
                  key: "session",
                  label: t("Session", "Phiên"),
                  render: (r) => (
                    <div className="max-w-72 break-words">
                      <p className="font-medium">{r.scenarioName ?? t("Runtime session", "Phiên Runtime")}</p>
                      <span className="break-all text-xs text-muted-foreground">{r.id}</span>
                    </div>
                  ),
                },
                {
                  key: "status",
                  label: t("Execution", "Thực thi"),
                  render: (r) => <StatusBadge status={r.executionStatus} />,
                },
                {
                  key: "evidence",
                  label: t("Evidence", "Bằng chứng"),
                  render: (r) => <StatusLabel status={r.evidenceStatus} />,
                },
                {
                  key: "cleanup",
                  label: t("Cleanup", "Dọn dẹp"),
                  render: (r) => <StatusLabel status={r.cleanupStatus} />,
                },
                {
                  key: "actions",
                  label: t("Actions", "Thao tác"),
                  render: (r) =>
                    stoppable(r.executionStatus) ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={forceStop.isPending}
                        onClick={() => {
                          forceStop.reset();
                          setConfirmStopTarget({ id: r.id, scenarioName: r.scenarioName });
                        }}
                      >
                        {t("Force Stop", "Dừng khẩn cấp")}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    ),
                },
              ]}
            />
            <PageResults
              count={rows.length}
              page={activePage}
              onPage={(nextPage) => {
                setPage(nextPage);
                syncRuntimeUrl(nextPage);
              }}
            />
          </DetailPanel>
          <Notice>
            {t(
              "Summary covers recent session records, not a live probe of the workload Runner. Open a session to inspect stop acknowledgements, evidence and cleanup.",
              "Bảng tổng hợp phản ánh bản ghi phiên gần đây. Mở từng phiên để xem xác nhận dừng, bằng chứng OTel và trạng thái dọn dẹp.",
            )}
          </Notice>
        </div>
      </RequestState>
      <ConfirmDialog
        open={Boolean(confirmStopTarget)}
        onOpenChange={(open) => {
          if (!open) setConfirmStopTarget(null);
        }}
        title={t("Force-stop runtime session?", "Dừng khẩn cấp phiên Runtime?")}
        description={t(
          `Session ${confirmStopTarget?.id.slice(0, 8) ?? ""} (${confirmStopTarget?.scenarioName ?? "session"}) will be terminated and its containers cleaned up.`,
          `Phiên Runtime ${confirmStopTarget?.id.slice(0, 8) ?? ""} (${confirmStopTarget?.scenarioName ?? "phiên"}) sẽ bị dừng ngay lập tức và dọn dẹp container.`,
        )}
        pending={forceStop.isPending}
        error={forceStop.error ? <ErrorState error={forceStop.error} /> : undefined}
        onConfirm={() => {
          if (confirmStopTarget) {
            forceStop.mutate(
              { sessionId: confirmStopTarget.id },
              {
                onSuccess: () => setConfirmStopTarget(null),
              },
            );
          }
        }}
      />
    </div>
  );
}
