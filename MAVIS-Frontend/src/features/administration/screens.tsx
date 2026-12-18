"use client";
import Link from "next/link";
import { AdminCommandHeader, AdminRuntimeSummary, AdminToolbar, PageResults, Notice } from "./operations";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  LIST_RETURN_SCOPES,
  buildUrlWithParams,
  parsePositiveIntParam,
  rememberListReturnUrl,
} from "@/lib/list-return-state";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  HardDrive,
  Info,
  Plus,
  RotateCcw,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { summarizeJobModel } from "@/lib/navigation/admin-job-review";
import { useApiMutation, useApiQuery, useSession } from "@/hooks/use-api";
import { ApiError } from "@/lib/errors/api-error";
import {
  focusFirstInvalidField,
  resolveLocalizedMessage,
  translateFieldMessage,
  type LocalizedMessage,
} from "@/lib/errors/error-messages";
import { contracts, type Response } from "@/lib/api/contracts";
import { DataTable, DetailPanel, StatusBadge, SummaryCard } from "@/components/shared/data";
import { UserAvatar } from "@/components/shared/user-avatar";
import { RequestState, ErrorState } from "@/components/shared/request-state";
import { ConfirmDialog, SearchInput, SelectField } from "@/components/shared/forms";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AnalysisStatusIndicator,
  analysisStatusBadgeProps,
} from "@/features/source-analysis/components";
import { formatLocalizedDate, formatLocalizedDateTime, formatLocalizedTime } from "@/lib/format/date-time";
import { useLocale } from "@/lib/i18n/locale-context";
export function Accounts() {
  const { locale, t } = useLocale();
  const session = useSession();
  const currentUser = session.data?.user;
  const query = useApiQuery("accounts", {});
  const lock = useApiMutation("setAccountLock", { suppressToast: true });
  const updateRole = useApiMutation("setAccountRole", { suppressToast: true });
  const createAcc = useApiMutation("createAccount", { suppressToast: true });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    fullName?: LocalizedMessage | undefined;
    email?: LocalizedMessage | undefined;
    password?: LocalizedMessage | undefined;
  }>({});
  const [confirmAction, setConfirmAction] = useState<
    | { type: "lock"; id: string; name: string; locked: boolean }
    | { type: "role"; id: string; name: string; role: "student" | "lecturer" | "admin" }
    | null
  >(null);
  const createFormRef = useRef<HTMLDivElement>(null);
  const createNameRef = useRef<HTMLInputElement>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newRole, setNewRole] = useState<"student" | "lecturer" | "admin">("lecturer");

  useEffect(() => {
    if (!showCreate) return;
    requestAnimationFrame(() => {
      createFormRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      createNameRef.current?.focus({ preventScroll: true });
    });
  }, [showCreate]);

  const runLock = async (accountId: string, locked: boolean) => {
    setBusyId(accountId);
    lock.reset();
    try {
      await lock.mutateAsync({ accountId, locked });
      setConfirmAction(null);
    } catch {
      /* Shown below */
    } finally {
      setBusyId(null);
    }
  };
  const runRole = async (accountId: string, role: "student" | "lecturer" | "admin") => {
    setBusyId(accountId);
    updateRole.reset();
    try {
      await updateRole.mutateAsync({ accountId, role });
      setConfirmAction(null);
    } catch {
      /* Shown below */
    } finally {
      setBusyId(null);
    }
  };
  const serverFieldErrors =
    createAcc.error instanceof ApiError && createAcc.error.fieldErrors
      ? createAcc.error.fieldErrors
      : {};
  const resolveAccountFieldError = (field: "fullName" | "email" | "password") => {
    const clientMsg = fieldErrors[field];
    if (clientMsg) return resolveLocalizedMessage(clientMsg, locale);
    const serverMsg = serverFieldErrors[field];
    return serverMsg ? translateFieldMessage(serverMsg, locale) : "";
  };
  const fullNameError = resolveAccountFieldError("fullName");
  const emailError = resolveAccountFieldError("email");
  const passwordError = resolveAccountFieldError("password");
  const hasFieldError = Boolean(fullNameError || emailError || passwordError);

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    createAcc.reset();
    const nextErrors: {
      fullName?: LocalizedMessage;
      email?: LocalizedMessage;
      password?: LocalizedMessage;
    } = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      nextErrors.fullName = { en: "Enter the user's full name.", vi: "Vui lòng nhập họ và tên." };
    } else if (trimmedName.length > 255) {
      nextErrors.fullName = {
        en: "Full name must be 255 characters or fewer.",
        vi: "Họ và tên tối đa 255 ký tự.",
      };
    }
    if (!trimmedEmail) {
      nextErrors.email = { en: "Enter an email address.", vi: "Vui lòng nhập email." };
    } else if (
      trimmedEmail.length > 255 ||
      !contracts.signIn.input.shape.email.safeParse(trimmedEmail).success
    ) {
      nextErrors.email = { en: "Enter a valid email address.", vi: "Email không đúng định dạng." };
    }
    const trimmedPassword = password.trim();
    if (!trimmedPassword) {
      nextErrors.password = { en: "Enter an initial password.", vi: "Vui lòng nhập mật khẩu." };
    } else if (trimmedPassword.length < 8 || trimmedPassword.length > 100) {
      nextErrors.password = {
        en: "Password must be 8–100 characters.",
        vi: "Mật khẩu cần từ 8 đến 100 ký tự.",
      };
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      requestAnimationFrame(() =>
        focusFirstInvalidField([
          "admin-create-fullname",
          "admin-create-email",
          "admin-create-password",
        ]),
      );
      return;
    }
    setFieldErrors({});
    try {
      await createAcc.mutateAsync({
        fullName: trimmedName,
        email: trimmedEmail,
        role: newRole,
        password: trimmedPassword,
      });
      setFullName("");
      setEmail("");
      setPassword("");
      setFieldErrors({});
      setShowCreate(false);
    } catch {
      /* ErrorState displays message */
    }
  };

  const router = useRouter();
  const pathname = usePathname() || "/administration/users";
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const [role, setRole] = useState(() => searchParams.get("role") ?? "all"),
    [state, setState] = useState(() => searchParams.get("status") ?? "all"),
    [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get("page"), 1));
  const syncAccountsUrl = (nextPage: number, nextSearch: string, nextRole: string, nextStatus: string) => {
    const nextUrl = buildUrlWithParams(
      pathname,
      searchParams,
      { page: nextPage, q: nextSearch.trim(), role: nextRole, status: nextStatus },
      { page: 1, q: "", role: "all", status: "all" },
    );
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_USERS, nextUrl);
    router.replace(nextUrl, { scroll: false });
  };
  const rows = (query.data ?? []).filter(
    (a) =>
      (a.name + " " + (a.email ?? "")).toLowerCase().includes(search.toLowerCase()) &&
      (role === "all" || a.role === role) &&
      (state === "all" || (a.status ?? (a.locked ? "LOCKED" : "ACTIVE")) === state),
  );
  const pageCount = Math.max(1, Math.ceil(rows.length / 10));
  const activePage = query.isSuccess ? Math.min(page, pageCount) : page;
  const currentAccountsHref = buildUrlWithParams(
    pathname,
    searchParams,
    { page: activePage, q: search.trim(), role, status: state },
    { page: 1, q: "", role: "all", status: "all" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_USERS, currentAccountsHref);
  }, [currentAccountsHref]);
  useEffect(() => {
    if (query.isSuccess && page > pageCount) {
      setPage(pageCount);
      syncAccountsUrl(pageCount, search, role, state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.isSuccess, pageCount]);
  return (
    <div className="space-y-5">
      <AdminCommandHeader
        active="users"
        refreshing={query.isFetching}
        onRefresh={() => void query.refetch()}
      />
      <AdminToolbar
        fetching={query.isFetching}
        updatedAt={query.dataUpdatedAt}
        showRefresh={false}
        refresh={() => void query.refetch()}
      >
        <p className="text-sm text-muted-foreground">
          {t(
            "Manage access, pending activations, and teaching roles with 1-click updates.",
            "Quản lý quyền truy cập, tài khoản chờ kích hoạt và vai trò giảng dạy chỉ với 1 chạm.",
          )}
        </p>
        <Button
          size="sm"
          variant={showCreate ? "outline" : "default"}
          className={showCreate ? undefined : "bg-emerald-600 text-white hover:bg-emerald-700"}
          onClick={() => {
            createAcc.reset();
            setFieldErrors({});
            setShowCreate((open) => !open);
          }}
        >
          {showCreate ? (
            <X className="mr-1 size-4" aria-hidden="true" />
          ) : (
            <Plus className="mr-1 size-4" aria-hidden="true" />
          )}
          {showCreate ? t("Close form", "Đóng biểu mẫu") : t("Create Account", "Tạo tài khoản")}
        </Button>
      </AdminToolbar>
      {showCreate && (
        <div ref={createFormRef}>
          <DetailPanel title={t("Provision Active User Account", "Cấp tài khoản người dùng mới")}>
            <form noValidate onSubmit={(e) => void submitCreate(e)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Input
                  id="admin-create-fullname"
                  ref={createNameRef}
                  required
                  maxLength={255}
                  aria-invalid={fullNameError ? true : undefined}
                  aria-label={t("Full name", "Họ và tên")}
                  placeholder={t("Full name", "Họ và tên")}
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                    if (createAcc.error) createAcc.reset();
                  }}
                />
                {fullNameError && (
                  <p role="alert" className="text-xs text-destructive">
                    {fullNameError}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <Input
                  id="admin-create-email"
                  required
                  type="email"
                  maxLength={255}
                  aria-invalid={emailError ? true : undefined}
                  aria-label={t("Email address", "Địa chỉ email")}
                  placeholder={t("Email address", "Địa chỉ email")}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    if (createAcc.error) createAcc.reset();
                  }}
                />
                {emailError && (
                  <p role="alert" className="text-xs text-destructive">
                    {emailError}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <Input
                  id="admin-create-password"
                  required
                  type="password"
                  minLength={8}
                  maxLength={100}
                  aria-invalid={passwordError ? true : undefined}
                  aria-label={t("Initial password", "Mật khẩu ban đầu")}
                  placeholder={t("Password (min 8 chars)", "Mật khẩu (từ 8 ký tự)")}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    if (createAcc.error) createAcc.reset();
                  }}
                />
                {passwordError && (
                  <p role="alert" className="text-xs text-destructive">
                    {passwordError}
                  </p>
                )}
              </div>
              <div className="flex items-start gap-2">
                <select
                  aria-label={t("Account role", "Vai trò tài khoản")}
                  className="h-9 min-w-0 flex-1 whitespace-nowrap rounded-md border bg-card px-2.5 text-sm"
                  value={newRole}
                  onChange={(e) =>
                    setNewRole(e.target.value as "student" | "lecturer" | "admin")
                  }
                >
                  <option value="lecturer">{t("Lecturer", "Giảng viên")}</option>
                  <option value="student">{t("Student", "Sinh viên")}</option>
                  <option value="admin">{t("System Admin", "Quản trị viên")}</option>
                </select>
                <Button size="sm" className="shrink-0 whitespace-nowrap" disabled={createAcc.isPending}>
                  {createAcc.isPending ? t("Creating…", "Đang tạo…") : t("Create", "Tạo")}
                </Button>
              </div>
            </form>
            {createAcc.error && !hasFieldError && (
              <div className="mt-2">
                <ErrorState error={createAcc.error} />
              </div>
            )}
          </DetailPanel>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 rounded-xl border bg-muted/30 p-1.5">
        {[
          { key: "all", label: t("All Users", "Tất cả người dùng"), r: "all", s: "all" },
          { key: "lecturer", label: t("Lecturers", "Giảng viên"), r: "lecturer", s: "all" },
          { key: "student", label: t("Students", "Sinh viên"), r: "student", s: "all" },
          {
            key: "pending",
            label: t("Pending Activation", "Chờ kích hoạt"),
            r: "all",
            s: "PENDING_VERIFICATION",
          },
          { key: "locked", label: t("Locked", "Đang khóa"), r: "all", s: "LOCKED" },
        ].map((pill) => {
          const activePill = role === pill.r && state === pill.s;
          return (
            <Button
              key={pill.key}
              type="button"
              size="sm"
              variant={activePill ? "default" : "outline"}
              onClick={() => {
                setRole(pill.r);
                setState(pill.s);
                setPage(1);
                syncAccountsUrl(1, search, pill.r, pill.s);
              }}
            >
              {pill.label}
            </Button>
          );
        })}
      </div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[2fr_1fr_1fr]">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
            syncAccountsUrl(1, v, role, state);
          }}
          label={t("Search name or email", "Tìm kiếm theo tên hoặc email")}
        />
        <SelectField
          label={t("Role", "Vai trò")}
          value={role}
          onChange={(v) => {
            setRole(v);
            setPage(1);
            syncAccountsUrl(1, search, v, state);
          }}
          options={[
            { value: "all", label: t("All roles", "Tất cả vai trò") },
            { value: "admin", label: t("System Administrator", "Quản trị viên hệ thống") },
            { value: "lecturer", label: t("Lecturer", "Giảng viên") },
            { value: "student", label: t("Student", "Sinh viên") },
          ]}
        />
        <SelectField
          label={t("Account status", "Trạng thái tài khoản")}
          value={state}
          onChange={(v) => {
            setState(v);
            setPage(1);
            syncAccountsUrl(1, search, role, v);
          }}
          options={[
            { value: "all", label: t("All statuses", "Tất cả trạng thái") },
            { value: "ACTIVE", label: t("Active", "Đang hoạt động") },
            { value: "LOCKED", label: t("Locked", "Đang khóa") },
            { value: "PENDING_VERIFICATION", label: t("Pending verification", "Chờ kích hoạt") },
          ]}
        />
      </div>
      <RequestState query={query}>
        <div className="min-w-0 space-y-4 [&_thead]:bg-muted/50 [&_th]:whitespace-nowrap [&_th]:px-2 [&_th]:py-2.5 [&_th]:font-semibold [&_td]:px-2 [&_td]:py-2.5">
          <DataTable
            emptyDescription={t(
              "Try clearing the filters or refresh to check for new records.",
              "Hãy xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.",
            )}
            rows={rows.slice((activePage - 1) * 10, activePage * 10)}
            rowKey={(a) => a.id}
            caption={t("User accounts", "Danh sách tài khoản người dùng")}
            columns={[
              {
                key: "name",
                label: t("Account", "Tài khoản"),
                render: (a) => (
                  <div className="flex min-w-0 max-w-[260px] items-center gap-2">
                    <UserAvatar name={a.name} avatarUrl={a.avatarUrl} size="sm" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate font-semibold text-foreground">{a.name}</p>
                      {a.email && <p className="truncate text-xs text-muted-foreground">{a.email}</p>}
                    </div>
                  </div>
                ),
              },
              {
                key: "role",
                label: t("Role", "Vai trò"),
                render: (a) =>
                  a.role === "admin" ? (
                    <StatusBadge status={t("Administrator", "Quản trị viên")} />
                  ) : (
                    <select
                      aria-label={t(`Role for ${a.name}`, `Vai trò của ${a.name}`)}
                      className="h-8 w-28 rounded-md border bg-card px-2 text-xs disabled:opacity-50"
                      value={a.role}
                      disabled={busyId !== null}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (
                          (value === "student" || value === "lecturer" || value === "admin") &&
                          value !== a.role
                        ) {
                          if (value === "admin") {
                            updateRole.reset();
                            setConfirmAction({ type: "role", id: a.id, name: a.name, role: value });
                          } else {
                            void runRole(a.id, value);
                          }
                        }
                      }}
                    >
                      <option value="student">{t("Student", "Sinh viên")}</option>
                      <option value="lecturer">{t("Lecturer", "Giảng viên")}</option>
                      <option value="admin">{t("System administrator", "Quản trị viên hệ thống")}</option>
                    </select>
                  ),
              },
              {
                key: "status",
                label: t("Status", "Trạng thái"),
                render: (a) => (
                  <StatusBadge
                    status={a.status ?? (a.locked ? "Locked" : "Active")}
                    variant={
                      a.locked
                        ? "warning"
                        : a.status && a.status !== "ACTIVE"
                          ? "outline"
                          : "success"
                    }
                  />
                ),
              },
              {
                key: "createdAt",
                label: t("Created at", "Ngày tạo"),
                render: (a) => {
                  const date = a.createdAt ? new Date(a.createdAt) : null;
                  if (!date || Number.isNaN(date.getTime()))
                    return <span className="text-muted-foreground">—</span>;
                  return (
                    <time
                      dateTime={a.createdAt ?? undefined}
                      className="block whitespace-nowrap space-y-0.5 text-xs tabular-nums"
                    >
                      <span className="block font-medium">{formatLocalizedDate(date, locale)}</span>{" "}
                      <span className="block text-muted-foreground">
                        {formatLocalizedTime(date, locale, { seconds: false })}
                      </span>
                    </time>
                  );
                },
              },
              {
                key: "action",
                label: t("Quick Action", "Thao tác nhanh"),
                render: (a) => {
                  const isPending = a.status === "PENDING_VERIFICATION";
                  const isSelf = Boolean(
                    currentUser &&
                      (currentUser.id === a.id ||
                        (currentUser.email &&
                          a.email &&
                          currentUser.email.toLowerCase() === a.email.toLowerCase())),
                  );
                  return (
                    <div className="flex items-center justify-end gap-2">
                      {isPending ? (
                        <Button
                          size="sm"
                          className="whitespace-nowrap"
                          disabled={busyId !== null}
                          onClick={() => void runLock(a.id, false)}
                        >
                          {busyId === a.id
                            ? t("Activating…", "Đang kích hoạt…")
                            : t("Activate", "Kích hoạt")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="whitespace-nowrap"
                          disabled={busyId !== null || (isSelf && !a.locked)}
                          title={
                            isSelf && !a.locked
                              ? t("You cannot lock your own account", "Không thể tự khóa tài khoản của chính bạn")
                              : undefined
                          }
                          onClick={() => {
                            if (!a.locked) {
                              lock.reset();
                              setConfirmAction({ type: "lock", id: a.id, name: a.name, locked: true });
                            } else {
                              void runLock(a.id, false);
                            }
                          }}
                        >
                          {busyId === a.id
                            ? t("Updating…", "Đang cập nhật…")
                            : isSelf && !a.locked
                              ? t("Current account", "Tài khoản hiện tại")
                              : a.locked
                                ? t("Unlock", "Mở khóa")
                                : t("Lock", "Khóa")}
                        </Button>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
          {lock.isError && !confirmAction && <ErrorState error={lock.error} />}
          {updateRole.isError && !confirmAction && <ErrorState error={updateRole.error} />}
          <PageResults
            count={rows.length}
            page={activePage}
            onPage={(nextPage) => {
              setPage(nextPage);
              syncAccountsUrl(nextPage, search, role, state);
            }}
          />
        </div>
      </RequestState>
      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.type === "role"
            ? t("Promote account to System Admin?", "Cấp quyền Quản trị viên cho tài khoản này?")
            : t("Lock user account?", "Khóa tài khoản người dùng này?")
        }
        description={
          confirmAction?.type === "role"
            ? t(
                `${confirmAction.name} will gain full system administration access.`,
                `${confirmAction.name} sẽ có toàn quyền quản trị hệ thống.`,
              )
            : t(
                `${confirmAction?.name ?? ""} will immediately lose access until unlocked.`,
                `${confirmAction?.name ?? ""} sẽ không thể đăng nhập cho đến khi được mở khóa lại.`,
              )
        }
        pending={busyId !== null}
        error={
          confirmAction?.type === "role" && updateRole.isError ? (
            <ErrorState error={updateRole.error} />
          ) : confirmAction?.type === "lock" && lock.isError ? (
            <ErrorState error={lock.error} />
          ) : undefined
        }
        onConfirm={() => {
          if (!confirmAction) return;
          if (confirmAction.type === "role") {
            void runRole(confirmAction.id, confirmAction.role);
          } else {
            void runLock(confirmAction.id, confirmAction.locked);
          }
        }}
      />
    </div>
  );
}
export function Integrations() {
  const { t } = useLocale();
  const query = useApiQuery("integrations", {});
  const mutation = useApiMutation("configureIntegration", { suppressToast: true });
  const probe = useApiMutation("testIntegration", { suppressToast: true });
  const [selected, setSelected] = useState<Response<"integrations">[number] | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<
    Record<string, Response<"testIntegration">>
  >({});

  const runProbe = async (integrationId: string) => {
    setProbingId(integrationId);
    probe.reset();
    try {
      const result = await probe.mutateAsync({ integrationId });
      setProbeResults((prev) => ({ ...prev, [integrationId]: result }));
    } catch {
      /* Error rendered below */
    } finally {
      setProbingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <AdminToolbar
        fetching={query.isFetching}
        updatedAt={query.dataUpdatedAt}
        refresh={() => void query.refetch()}
      >
        <Button asChild size="sm" variant="outline">
          <Link href="/administration/usage">{t("View AI usage", "Xem mức sử dụng AI")}</Link>
        </Button>
      </AdminToolbar>
      <Notice>
        {t(
          "Enabled does not mean connected. Use Test connection to probe live provider status; toggle changes currently reset when the server restarts.",
          "Đang bật không đồng nghĩa đã kết nối thành công. Bấm Kiểm tra kết nối để đo trạng thái trực tiếp; các thay đổi bật/tắt sẽ đặt lại khi khởi động lại máy chủ.",
        )}
      </Notice>
      {probe.isError && <ErrorState error={probe.error} />}
      <RequestState query={query} empty={!query.data?.length}>
        <div className="grid gap-4 lg:grid-cols-2">
          {query.data?.map((item) => {
            const tested = probeResults[item.id];
            const verified = tested ? tested.reachable : item.connectionVerified;
            return (
              <DetailPanel key={item.id} title={t(item.name)}>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={item.enabled ? t("Enabled", "Đang bật") : t("Disabled", "Đang tắt")} />
                  {tested && (() => {
                    const pCode = (tested.probeCode ?? tested.status ?? "").toUpperCase();
                    const isAuthFail = pCode === "AUTH_INVALID_KEY" || pCode === "AUTH_FORBIDDEN";
                    const isQuotaFail = pCode === "QUOTA_EXCEEDED";
                    const isRateLimit = pCode === "RATE_LIMITED";
                    const isDockerBlocked = pCode === "DOCKER_BLOCKED";
                    const isNotConfig = pCode === "NOT_CONFIGURED";
                    const isDegraded =
                      pCode === "DEGRADED" || tested.status?.toUpperCase() === "DEGRADED";
                    const label = tested.reachable
                      ? `${t("Connected", "Kết nối tốt")} · ${tested.latencyMs}ms`
                      : pCode === "AUTH_FORBIDDEN"
                        ? t("Permission denied", "Từ chối quyền truy cập")
                        : isAuthFail
                          ? t("Invalid API key", "Sai khóa xác thực")
                          : isQuotaFail
                            ? t("Quota exceeded", "Hết hạn mức")
                            : isRateLimit
                              ? t("Rate limited", "Giới hạn tần suất")
                              : isDockerBlocked
                                ? t("Docker blocked", "Docker đang dừng")
                                : isNotConfig
                                  ? t("Not configured", "Chưa cấu hình khóa")
                                  : isDegraded
                                    ? `${t("Degraded", "Suy giảm")} · ${tested.latencyMs}ms`
                                    : t("Unreachable", "Mất kết nối");
                    const variant = tested.reachable
                      ? "success"
                      : isAuthFail || isQuotaFail || isDockerBlocked
                        ? "destructive"
                        : "warning";
                    return <StatusBadge status={label} variant={variant} />;
                  })()}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("Revision", "Phiên bản")} {item.revision} ·{" "}
                  {item.status === "CONFIGURED"
                    ? t("Credentials configured.", "Đã cấu hình khóa xác thực.")
                    : item.status === "PUBLIC_ONLY"
                      ? t("Public repositories only.", "Chỉ truy cập repository công khai.")
                      : item.status === "UNVERIFIED"
                        ? t("Runtime probe integration.", "Tích hợp giám sát Runtime.")
                        : t("Configuration unavailable.", "Chưa có cấu hình.")}{" "}
                  {tested?.status?.toUpperCase() === "DEGRADED"
                    ? t("Connection degraded.", "Kết nối đang suy giảm.")
                    : verified
                      ? t("Connection verified.", "Đã xác minh kết nối.")
                      : t("Connection not verified.", "Chưa xác minh kết nối.")}
                </p>
                {tested && (
                  <p role={tested.reachable ? "status" : "alert"} className="rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs text-foreground">
                    {tested.reachable
                      ? t(tested.message)
                      : tested.probeCode === "AUTH_INVALID_KEY"
                        ? t(
                            "The configured API key or token is invalid or revoked. Update credentials and re-test.",
                            "Khóa API không hợp lệ hoặc đã bị thu hồi. Hãy cập nhật khóa mới rồi kiểm tra lại.",
                          )
                        : tested.probeCode === "AUTH_FORBIDDEN"
                          ? t(
                              "The configured key does not have permission for this service.",
                              "Khóa cấu hình không đủ quyền truy cập dịch vụ này.",
                            )
                          : tested.probeCode === "QUOTA_EXCEEDED"
                            ? t(
                                "Provider quota is exhausted. Check billing or plan limits.",
                                "Tài khoản tích hợp đã hết hạn mức sử dụng. Hãy kiểm tra gói cước.",
                              )
                            : tested.probeCode === "RATE_LIMITED"
                              ? t(
                                  "Provider temporarily rate-limited requests. Wait a moment and retry.",
                                  "Nhà cung cấp đang giới hạn tần suất yêu cầu. Vui lòng đợi vài giây rồi thử lại.",
                                )
                              : tested.probeCode === "DOCKER_BLOCKED"
                                ? t(
                                    "Docker runtime is stopped or unreachable on the Runner host.",
                                    "Dịch vụ Docker trên máy chủ Runner đang ngừng hoặc không phản hồi.",
                                  )
                                : tested.probeCode === "NOT_CONFIGURED"
                                  ? t(
                                      "Service credentials are not configured on this server yet.",
                                      "Chưa cấu hình khóa kết nối cho dịch vụ này trên máy chủ.",
                                    )
                                  : tested.probeCode === "DEGRADED" || tested.status?.toUpperCase() === "DEGRADED"
                                    ? t(
                                        "Service responded with warnings or degraded readiness.",
                                        "Dịch vụ đang hoạt động ở trạng thái suy giảm hoặc thiếu cấu hình tối ưu.",
                                      )
                                    : t(
                                        "Service or Runner host is temporarily unreachable. Verify connectivity and retry.",
                                        "Dịch vụ ngoài hoặc máy chủ Runner hiện mất kết nối. Hãy thử kiểm tra lại.",
                                      )}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={probingId !== null}
                    onClick={() => void runProbe(item.id)}
                  >
                    {probingId === item.id
                      ? t("Testing…", "Đang kiểm tra…")
                      : tested && !tested.reachable
                        ? t("Re-test", "Kiểm tra lại")
                        : t("Test connection", "Kiểm tra kết nối")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      mutation.reset();
                      setSelected(item);
                    }}
                  >
                    {item.enabled
                      ? t("Disable integration", "Tắt tích hợp")
                      : t("Enable integration", "Bật tích hợp")}
                  </Button>
                </div>
              </DetailPanel>
            );
          })}
        </div>
        <ConfirmDialog
          open={Boolean(selected)}
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          title={t("Change integration configuration?", "Thay đổi cấu hình tích hợp?")}
          description={t(
            `${selected?.name} will be ${selected?.enabled ? "disabled" : "enabled"}. Based on revision ${selected?.revision}.`,
            `${selected?.name} sẽ được ${selected?.enabled ? "tắt" : "bật"}. Dựa trên phiên bản ${selected?.revision}.`,
          )}
          pending={mutation.isPending}
          error={mutation.isError ? <ErrorState error={mutation.error} /> : undefined}
          onConfirm={() => {
            if (selected)
              mutation.mutate(
                {
                  integrationId: selected.id,
                  enabled: !selected.enabled,
                  expectedRevision: selected.revision,
                },
                { onSuccess: () => setSelected(null) },
              );
          }}
        />
      </RequestState>
    </div>
  );
}
const PROFILE_METADATA: Record<
  string,
  {
    titleEn: string;
    titleVi: string;
    descEn: string;
    descVi: string;
  }
> = {
  SPRING_BOOT_DOTNET_COMPOSE_V1: {
    titleEn: "Polyglot Docker Compose",
    titleVi: "Docker Compose đa dịch vụ",
    descEn: "Multi-container Java + .NET sandbox with automatic OTel tracing.",
    descVi: "Sandbox đa container Java + .NET tích hợp sẵn trace OTel.",
  },
  JAVA_SPRING_OTEL_V1: {
    titleEn: "Java Spring Boot (OTel)",
    titleVi: "Java Spring Boot (OTel)",
    descEn: "JVM container runtime with OpenTelemetry Java agent.",
    descVi: "Runtime JVM kèm OpenTelemetry Java agent.",
  },
  DOTNET8_LINUX_OTEL_V1: {
    titleEn: "ASP.NET Core .NET 8 (OTel)",
    titleVi: "ASP.NET Core .NET 8 (OTel)",
    descEn: ".NET 8 Linux runtime with zero-code OTel instrumentation.",
    descVi: "Runtime .NET 8 Linux tự động đo đạc OTel.",
  },
};

const PROFILE_PRESETS = [
  { id: "light", labelEn: "Light", labelVi: "Nhẹ", memoryMiB: 256, cpus: 0.25, timeoutSeconds: 180 },
  { id: "standard", labelEn: "Standard", labelVi: "Chuẩn", memoryMiB: 512, cpus: 0.5, timeoutSeconds: 300 },
  { id: "heavy", labelEn: "Heavy", labelVi: "Cao", memoryMiB: 1024, cpus: 1, timeoutSeconds: 300 },
] as const;

function prettifyProfileName(raw: string): string {
  return raw
    .replace(/_V\d+$/i, "")
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function AdminStudioSetup() {
  const { locale, t } = useLocale();
  const q = useApiQuery("profiles", {});
  const runtimeHealth = useApiQuery("adminRuntimeHealth", {}, { refreshMs: 30000 });
  const sweepOrphans = useApiMutation("adminSweepOrphans", { suppressToast: true });
  const [tab, setTab] = useState<"profiles" | "sessions">("profiles");
  const [savedProfileId, setSavedProfileId] = useState<string | null>(null);

  const rt = runtimeHealth.data;
  const readiness = rt?.surveyReadiness;
  const onlyRegistryAdvisory =
    readiness === "DEGRADED" &&
    Boolean(rt?.dockerReachable) &&
    (rt?.warnings?.length ?? 0) > 0 &&
    (rt?.warnings ?? []).every((w) =>
      /shared (container |image )?registry|MAVIS_RUNNER_SANDBOX_REGISTRY/i.test(w),
    );
  const runnerHealthy = readiness === "READY" || onlyRegistryAdvisory;
  const runnerDegraded = readiness === "DEGRADED" && !onlyRegistryAdvisory;

  const profiles = q.data ?? [];
  const enabledCount = profiles.filter((p) => p.enabled).length;
  const ramTotalGb = rt?.hostRamTotalMiB && rt.hostRamTotalMiB > 0 ? rt.hostRamTotalMiB / 1024 : null;
  const ramUsedGb =
    ramTotalGb !== null && rt?.hostRamAvailableMiB != null && rt.hostRamAvailableMiB >= 0
      ? Math.max(0, (rt.hostRamTotalMiB! - rt.hostRamAvailableMiB) / 1024)
      : null;
  const diskFreeGb = rt && rt.diskFreeMiB >= 0 ? rt.diskFreeMiB / 1024 : null;
  const updatedTime = q.dataUpdatedAt
    ? new Date(q.dataUpdatedAt).toLocaleTimeString(
        locale === "vi" ? "vi-VN" : "en-US",
        locale === "vi" ? { hour12: false } : undefined,
      )
    : null;

  return (
    <div className="space-y-4">
      <AdminCommandHeader
        active="studio-setup"
        refreshing={q.isFetching || runtimeHealth.isFetching}
        onRefresh={() => {
          void q.refetch();
          void runtimeHealth.refetch();
        }}
      />

      {/* Compact Single-Line Runner Telemetry & Ops Bar */}
      <section
        aria-label={t("Studio Runner & Quick Launch", "Runner Studio & Mở nhanh Canvas")}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-4 py-3 shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-2" title={rt?.warnings?.[0]}>
            <span
              className={`size-2 shrink-0 rounded-full ${
                runtimeHealth.isLoading
                  ? "bg-muted-foreground/50"
                  : runnerHealthy
                    ? "bg-emerald-500"
                    : runnerDegraded
                      ? "bg-amber-500"
                      : "bg-rose-500"
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-foreground">{t("Runner", "Runner")}</span>
            <Badge
              variant={runnerHealthy ? "success" : runnerDegraded ? "warning" : "destructive"}
              className="px-2 py-0 text-[11px]"
            >
              {runtimeHealth.isLoading
                ? t("Checking…", "Đang kiểm tra…")
                : readiness === "READY"
                  ? t("Ready", "Sẵn sàng")
                  : onlyRegistryAdvisory
                    ? t("Self-hosted", "Tự vận hành")
                    : runnerDegraded
                      ? t("Degraded", "Suy giảm")
                      : t("Attention", "Cần kiểm tra")}
            </Badge>
            {rt?.effectiveOciRuntime && (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                {rt.effectiveOciRuntime}
              </code>
            )}
          </div>

          <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />

          <span className="inline-flex items-center gap-1.5">
            <Activity className="size-3.5 text-muted-foreground/80" aria-hidden="true" />
            {t("Active", "Đang chạy")}:{" "}
            <strong className="mavis-tabular text-foreground">
              {rt
                ? rt.maxActiveSessions <= 0
                  ? rt.activeSessions
                  : `${rt.activeSessions}/${rt.maxActiveSessions}`
                : "—"}
            </strong>
            <span className="text-muted-foreground/80">
              (
              {rt && rt.maxActiveSessions <= 0
                ? rt.estimatedSmoothUsers
                  ? `${t("Elastic", "Co giãn")} ~${rt.estimatedSmoothUsers}–${rt.estimatedMaxUsers ?? rt.estimatedSmoothUsers}`
                  : t("Elastic", "Co giãn")
                : `${t("Queue", "Chờ")}: ${rt?.queuedSessions ?? 0}`}
              )
            </span>
          </span>

          {ramTotalGb !== null && (
            <>
              <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5">
                <Server className="size-3.5 text-muted-foreground/80" aria-hidden="true" />
                RAM:{" "}
                <strong className="mavis-tabular text-foreground">
                  {ramUsedGb !== null
                    ? `${ramUsedGb.toFixed(1)}/${ramTotalGb.toFixed(1)} GB`
                    : `${ramTotalGb.toFixed(1)} GB`}
                </strong>
              </span>
            </>
          )}

          {diskFreeGb !== null && (
            <>
              <span className="hidden h-3.5 w-px bg-border md:inline-block" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5">
                <HardDrive className="size-3.5 text-muted-foreground/80" aria-hidden="true" />
                {t("Disk free", "Đĩa trống")}:{" "}
                <strong className="mavis-tabular text-foreground">{diskFreeGb.toFixed(1)} GB</strong>
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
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
            <Trash2 className="mr-1.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            {sweepOrphans.isPending
              ? t("Sweeping…", "Đang dọn…")
              : t("Sweep Orphans", "Dọn container mồ côi")}
          </Button>
          <Button asChild size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground hover:text-foreground">
            <Link
              href="/workspaces"
              title={t("Open Studio Live (choose a lab)", "Mở Studio Live (chọn Lab)")}
            >
              <span>{t("Open Studio Live", "Mở Studio Live")}</span>
              <ArrowUpRight className="ml-1 size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </section>

      {sweepOrphans.data && (
        <div
          role={sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER" ? (
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {sweepOrphans.data.status === "SKIPPED_REMOTE_WORKER"
              ? t(
                  "Remote Worker mode is active: local orphan sweep was skipped because containers run on a separate Runner host.",
                  "Hệ thống đang chạy chế độ Remote Worker: bỏ qua quét container cục bộ do Docker đang chạy trên máy chủ Runner riêng.",
                )
              : t(
                  `Sweep completed: ${sweepOrphans.data.orphansRemoved} orphan stack(s) removed${sweepOrphans.data.diskPruned ? " · stale cache pruned" : ""}.`,
                  `Đã dọn dẹp xong: xóa ${sweepOrphans.data.orphansRemoved} stack mồ côi${sweepOrphans.data.diskPruned ? " · đã giải phóng bộ đệm ổ đĩa" : ""}.`,
                )}
          </span>
        </div>
      )}
      {sweepOrphans.error && <ErrorState error={sweepOrphans.error} />}
      {runtimeHealth.isError && (
        <ErrorState error={runtimeHealth.error} onRetry={() => void runtimeHealth.refetch()} />
      )}

      {/* Clean Minimal Tab Bar & Inline Timestamp */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/80 bg-muted/40 p-1"
          role="tablist"
          aria-label={t("Studio Setup Sections", "Các mục cấu hình Studio")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "profiles"}
            onClick={() => setTab("profiles")}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === "profiles"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>{t("Execution Profiles", "Hồ sơ thực thi Runtime")}</span>
            {profiles.length > 0 && (
              <span className="mavis-tabular rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {enabledCount}/{profiles.length}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sessions"}
            onClick={() => setTab("sessions")}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === "sessions"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>{t("Live Sessions & Force-Stop", "Phiên chạy thực tế & Dừng khẩn cấp")}</span>
            <span
              className={`mavis-tabular rounded px-1.5 py-0.5 text-[10px] font-medium ${
                (rt?.activeSessions ?? 0) > 0
                  ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {rt?.activeSessions ?? 0}
            </span>
          </button>
        </div>

        {tab === "profiles" && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
            <span>
              {t(
                "Changes apply immediately to new Studio Live sessions.",
                "Thay đổi áp dụng ngay cho các phiên Studio Live mới.",
              )}
            </span>
            {updatedTime && (
              <span className="mavis-tabular text-[11px] opacity-80">· {updatedTime}</span>
            )}
          </div>
        )}
      </div>

      {tab === "sessions" ? (
        <AdminRuntimeSummary />
      ) : (
        <RequestState query={q} empty={!profiles.length}>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs">
            {profiles.map((p) => (
              <ProfileForm
                key={p.id + ":" + p.revision}
                item={p}
                savedRecently={savedProfileId === p.id}
                onSaved={() => setSavedProfileId(p.id)}
                onReload={() => void q.refetch()}
              />
            ))}
          </div>
        </RequestState>
      )}
    </div>
  );
}
export function RuntimeProfiles() {
  const { t } = useLocale();
  const params = useSearchParams();
  const requestedTab = params?.get("tab");
  const legacyTab =
    requestedTab === "profiles" || requestedTab === "sessions" ? requestedTab : null;
  const q = useApiQuery("profiles", {}, { enabled: legacyTab === "profiles" });
  const runtimeHealth = useApiQuery("adminRuntimeHealth", {}, { refreshMs: 30000 });
  const [savedProfileId, setSavedProfileId] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <AdminCommandHeader
        active="profiles"
        refreshing={q.isFetching || runtimeHealth.isFetching}
        onRefresh={() => {
          if (legacyTab === "profiles") void q.refetch();
          void runtimeHealth.refetch();
        }}
      />
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-xs">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">
            {t("AI Quotas & Integrations", "Hạn mức AI & Tích hợp")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "Studio Docker execution profiles and live container force-stop are consolidated in Studio Setup.",
              "Hồ sơ thực thi Studio Docker và quản lý dừng khẩn cấp phiên chạy đã được gom gọn tại mục Cấu hình Studio.",
            )}
            {runtimeHealth.data && (
              <>
                {" · "}
                <strong className="mavis-tabular text-foreground">
                  {runtimeHealth.data.maxActiveSessions <= 0
                    ? `${runtimeHealth.data.activeSessions} ${t("active (elastic)", "đang chạy (co giãn)")}`
                    : `${runtimeHealth.data.activeSessions}/${runtimeHealth.data.maxActiveSessions} ${t("active slots", "slot đang chạy")}`}
                </strong>
              </>
            )}
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/administration/studio-setup">
            {t("Open Studio Setup", "Mở Cấu hình Studio")}
            <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
          </Link>
        </Button>
      </section>
      {legacyTab === "sessions" ? (
        <AdminRuntimeSummary />
      ) : legacyTab === "profiles" ? (
        <div className="space-y-4">
          <AdminToolbar
            fetching={q.isFetching}
            updatedAt={q.dataUpdatedAt}
            showRefresh={false}
            refresh={() => void q.refetch()}
          />
          <RequestState query={q} empty={!q.data?.length}>
            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs">
              {q.data?.map((p) => (
                <ProfileForm
                  key={p.id + ":" + p.revision}
                  item={p}
                  savedRecently={savedProfileId === p.id}
                  onSaved={() => setSavedProfileId(p.id)}
                  onReload={() => void q.refetch()}
                />
              ))}
            </div>
          </RequestState>
        </div>
      ) : (
        <div className="space-y-8">
          <PlatformUsage />
          <Integrations />
        </div>
      )}
    </div>
  );
}
function ProfileForm({
  item,
  savedRecently = false,
  onSaved,
  onReload,
}: {
  item: Response<"profiles">[number];
  savedRecently?: boolean;
  onSaved?: () => void;
  onReload?: () => void;
}) {
  const { locale, t } = useLocale();
  const save = useApiMutation("configureProfile", { suppressToast: true });
  const formRef = useRef<HTMLFormElement>(null);
  const initialMemory = item.memoryMiB ?? 256;
  const initialCpus = item.cpus ?? 1;
  const initialTimeout = item.timeoutSeconds ?? 120;
  const [enabled, setEnabled] = useState(item.enabled);
  const [memoryInput, setMemoryInput] = useState(String(initialMemory));
  const [cpusInput, setCpusInput] = useState(String(initialCpus));
  const [timeoutInput, setTimeoutInput] = useState(String(initialTimeout));
  const [fieldErrors, setFieldErrors] = useState<{
    memoryMiB?: LocalizedMessage | undefined;
    cpus?: LocalizedMessage | undefined;
    timeoutSeconds?: LocalizedMessage | undefined;
  }>({});

  const meta = PROFILE_METADATA[item.id] ?? PROFILE_METADATA[item.name];
  const displayTitle = meta ? t(meta.titleEn, meta.titleVi) : prettifyProfileName(item.name);
  const displayDesc = meta
    ? t(meta.descEn, meta.descVi)
    : t(
        "Container execution limits for Studio Live sandbox sessions.",
        "Giới hạn tài nguyên container cho các phiên Studio Live.",
      );
  const parsedMemory = Number(memoryInput);
  const parsedCpus = Number(cpusInput);
  const parsedTimeout = Number(timeoutInput);
  const dirty =
    enabled !== item.enabled ||
    memoryInput !== String(initialMemory) ||
    cpusInput !== String(initialCpus) ||
    timeoutInput !== String(initialTimeout);

  const serverFieldErrors =
    save.error instanceof ApiError && save.error.fieldErrors ? save.error.fieldErrors : {};
  const resolveProfileFieldError = (field: "memoryMiB" | "cpus" | "timeoutSeconds") => {
    const clientMsg = fieldErrors[field];
    if (clientMsg) return resolveLocalizedMessage(clientMsg, locale);
    const serverMsg = serverFieldErrors[field];
    return serverMsg ? translateFieldMessage(serverMsg, locale) : "";
  };
  const memoryError = resolveProfileFieldError("memoryMiB");
  const cpusError = resolveProfileFieldError("cpus");
  const timeoutError = resolveProfileFieldError("timeoutSeconds");
  const hasFieldErrors = Boolean(memoryError || cpusError || timeoutError);
  const isConflict =
    save.error instanceof ApiError &&
    (save.error.status === 409 || save.error.code === "RUNTIME_PROFILE_CONFLICT");

  return (
    <form
      ref={formRef}
      noValidate
      className={`px-5 py-4 transition-colors hover:bg-muted/20 ${!enabled ? "opacity-75" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        save.reset();
        const nextErrors: {
          memoryMiB?: LocalizedMessage;
          cpus?: LocalizedMessage;
          timeoutSeconds?: LocalizedMessage;
        } = {};
        if (!memoryInput.trim() || !Number.isInteger(parsedMemory) || parsedMemory < 64 || parsedMemory > 2048) {
          nextErrors.memoryMiB = {
            en: "RAM must be 64–2048 MiB.",
            vi: "RAM phải từ 64–2048 MiB.",
          };
        }
        if (!cpusInput.trim() || !Number.isFinite(parsedCpus) || parsedCpus < 0.01 || parsedCpus > 4) {
          nextErrors.cpus = {
            en: "CPU must be 0.01–4 cores.",
            vi: "CPU phải từ 0.01–4 nhân.",
          };
        }
        if (!timeoutInput.trim() || !Number.isInteger(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 300) {
          nextErrors.timeoutSeconds = {
            en: "Timeout must be 1–300s.",
            vi: "Thời gian chờ từ 1–300s.",
          };
        }
        if (Object.keys(nextErrors).length > 0) {
          setFieldErrors(nextErrors);
          requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
          return;
        }
        setFieldErrors({});
        save.mutate(
          {
            profileId: item.id,
            expectedRevision: item.revision,
            enabled,
            memoryMiB: parsedMemory,
            cpus: parsedCpus,
            timeoutSeconds: parsedTimeout,
          },
          { onSuccess: () => onSaved?.() },
        );
      }}
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_auto_auto] lg:items-center">
        {/* Left: Switch + Profile Identity */}
        <div className="flex min-w-0 items-start gap-3.5">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={t(`Toggle ${displayTitle}`, `Bật/tắt ${displayTitle}`)}
            onClick={() => setEnabled((prev) => !prev)}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              enabled ? "bg-emerald-500" : "bg-muted-foreground/30"
            }`}
          >
            <span
              className={`pointer-events-none block size-4 rounded-full bg-white shadow-xs transition-transform ${
                enabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">{displayTitle}</h3>
              <span className="mavis-tabular rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                v{item.revision}
              </span>
              {!enabled && (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {t("Disabled", "Đang tắt")}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{displayDesc}</p>
            <p className="font-mono text-[11px] text-muted-foreground/75">{item.name}</p>
          </div>
        </div>

        {/* Middle: Compact 3-Input Limits + Subtle Preset Selector */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start lg:flex-col lg:items-end xl:flex-row xl:items-start">
          <div className="flex items-start gap-2">
            <label className="w-[104px] space-y-1">
              <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <HardDrive className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                RAM (MiB)
              </span>
              <Input
                type="number"
                min={64}
                max={2048}
                required
                aria-invalid={memoryError ? true : undefined}
                className="h-8 font-mono text-xs tabular-nums"
                value={memoryInput}
                onChange={(e) => {
                  setMemoryInput(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, memoryMiB: undefined }));
                  if (save.error) save.reset();
                }}
              />
              {memoryError && (
                <span role="alert" className="block text-[11px] leading-tight text-destructive">
                  {memoryError}
                </span>
              )}
            </label>

            <label className="w-[96px] space-y-1">
              <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Cpu className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                CPU
              </span>
              <Input
                type="number"
                min={0.01}
                max={4}
                step={0.01}
                required
                aria-invalid={cpusError ? true : undefined}
                className="h-8 font-mono text-xs tabular-nums"
                value={cpusInput}
                onChange={(e) => {
                  setCpusInput(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, cpus: undefined }));
                  if (save.error) save.reset();
                }}
              />
              {cpusError && (
                <span role="alert" className="block text-[11px] leading-tight text-destructive">
                  {cpusError}
                </span>
              )}
            </label>

            <label className="w-[116px] space-y-1">
              <span className="flex items-center gap-1 whitespace-nowrap text-[11px] font-medium text-muted-foreground">
                <Clock className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                {t("Timeout", "Thời gian chờ")} (s)
              </span>
              <Input
                type="number"
                min={1}
                max={300}
                required
                aria-invalid={timeoutError ? true : undefined}
                className="h-8 font-mono text-xs tabular-nums"
                value={timeoutInput}
                onChange={(e) => {
                  setTimeoutInput(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, timeoutSeconds: undefined }));
                  if (save.error) save.reset();
                }}
              />
              {timeoutError && (
                <span role="alert" className="block text-[11px] leading-tight text-destructive">
                  {timeoutError}
                </span>
              )}
            </label>
          </div>

          <div
            className="inline-flex items-center rounded-md border border-border/70 bg-muted/30 p-0.5 sm:mt-5 lg:mt-0 xl:mt-5"
            aria-label={t("Quick presets", "Cấu hình nhanh")}
          >
            {PROFILE_PRESETS.map((preset) => {
              const active =
                parsedMemory === preset.memoryMiB &&
                parsedCpus === preset.cpus &&
                parsedTimeout === preset.timeoutSeconds;
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={`${preset.memoryMiB} MiB · ${preset.cpus} vCPU · ${preset.timeoutSeconds}s`}
                  onClick={() => {
                    setMemoryInput(String(preset.memoryMiB));
                    setCpusInput(String(preset.cpus));
                    setTimeoutInput(String(preset.timeoutSeconds));
                    setFieldErrors({});
                    if (save.error) save.reset();
                  }}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t(preset.labelEn, preset.labelVi)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Save / Reset Controls */}
        <div className="flex items-center justify-end gap-1.5">
          {dirty ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
              title={t("Reset changes", "Hoàn tác thay đổi")}
              aria-label={t("Reset", "Hoàn tác")}
              disabled={save.isPending}
              onClick={() => {
                setEnabled(item.enabled);
                setMemoryInput(String(initialMemory));
                setCpusInput(String(initialCpus));
                setTimeoutInput(String(initialTimeout));
                setFieldErrors({});
                save.reset();
              }}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </Button>
          ) : save.isSuccess || savedRecently ? (
            <span
              role="status"
              className="inline-flex items-center gap-1 pr-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
            >
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
              {t("Saved", "Đã lưu")}
            </span>
          ) : null}

          <Button
            type="submit"
            size="sm"
            variant={dirty ? "default" : "outline"}
            className="h-8 px-3 text-xs"
            disabled={save.isPending || !dirty}
          >
            {save.isPending ? t("Saving…", "Đang lưu…") : t("Save changes", "Lưu thay đổi")}
          </Button>
        </div>
      </div>

      {save.error && (!hasFieldErrors || isConflict) && (
        <div className="mt-3">
          <ErrorState
            error={save.error}
            onRetry={isConflict && onReload ? onReload : undefined}
          />
        </div>
      )}
    </form>
  );
}
export function PlatformUsage() {
  const { locale, t } = useLocale();
  const [logSearch, setLogSearch] = useState("");
  const [logPage, setLogPage] = useState(1);
  const q = useApiQuery("adminAiUsage", {}, { refreshMs: 60000 });
  const rows = q.data?.providers ?? [],
    measured = rows.filter((r) => r.usage);
  const events = (q.data?.events ?? []).filter((event) =>
    [
      event.userName,
      event.userEmail,
      event.userId,
      event.provider,
      event.model,
      event.source,
      event.requestId,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(logSearch.trim().toLowerCase()),
  );
  const activeLogPage = Math.min(logPage, Math.max(1, Math.ceil(events.length / 10)));
  const providers = rows.filter((r, i) => rows.findIndex((x) => x.provider === r.provider) === i);
  return (
    <div className="space-y-5">
      <AdminToolbar
        fetching={q.isFetching}
        updatedAt={q.dataUpdatedAt}
        refresh={() => void q.refetch()}
      >
        <span className="text-sm text-muted-foreground">
          {t(
            "Recorded MAVIS requests · all time since tracking began",
            "Các yêu cầu AI đã ghi nhận qua MAVIS · toàn thời gian",
          )}
        </span>
      </AdminToolbar>
      <RequestState query={q}>
        <div className="space-y-5">
          {(q.data?.status === "UNAVAILABLE" ||
            providers.some(
              (p) =>
                p.providerStatusCode === "AUTH_FAILED" ||
                p.providerStatusCode === "QUOTA_EXCEEDED" ||
                p.providerStatusCode === "RATE_LIMITED" ||
                p.providerStatusCode === "UNAVAILABLE",
            )) && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  {q.data?.status === "UNAVAILABLE"
                    ? t(
                        "Usage telemetry storage is temporarily unavailable. Check backend storage and retry.",
                        "Không thể đọc dữ liệu thống kê AI từ cơ sở dữ liệu lúc này. Vui lòng kiểm tra lưu trữ và bấm Thử đồng bộ lại.",
                      )
                    : t(
                        "Could not sync live quota from OpenAI/Gemini (invalid key, quota limit, or upstream outage). Locally recorded MAVIS token usage below remains available.",
                        "Không thể đồng bộ hạn mức trực tiếp từ OpenAI/Gemini do khóa quản trị không hợp lệ hoặc dịch vụ tạm gián đoạn. Số liệu token ghi nhận cục bộ vẫn đang hiển thị bình thường.",
                      )}
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void q.refetch()}
              >
                {t("Retry sync", "Thử đồng bộ lại")}
              </Button>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryCard
              label={t("Input tokens", "Token đầu vào")}
              value={
                measured.length
                  ? measured.reduce((n, r) => n + r.usage!.inputTokens, 0).toLocaleString()
                  : t("Not recorded", "Chưa ghi nhận")
              }
            />
            <SummaryCard
              label={t("Output tokens", "Token đầu ra")}
              value={
                measured.length
                  ? measured.reduce((n, r) => n + r.usage!.outputTokens, 0).toLocaleString()
                  : t("Not recorded", "Chưa ghi nhận")
              }
            />
            <SummaryCard
              label={t("Recorded requests", "Số lượt gọi đã ghi nhận")}
              value={
                measured.length
                  ? measured.reduce((n, r) => n + r.usage!.requestCount, 0).toLocaleString()
                  : t("Not recorded", "Chưa ghi nhận")
              }
            />
          </div>
          <Notice>
            {t(
              "Only requests with provider-reported token counts saved by MAVIS are included. Earlier usage and requests made outside MAVIS are not included. Missing data is not zero.",
              "Chỉ tính các yêu cầu do MAVIS lưu lại có số liệu token từ nhà cung cấp. Các lượt gọi ngoài hệ thống không được tính.",
            )}
          </Notice>
          <DetailPanel title={t("Usage by model", "Mức sử dụng theo mô hình AI")}>
            <DataTable
              emptyDescription={t(
                "Try clearing the filters or refresh to check for new records.",
                "Hãy xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.",
              )}
              caption={t("Recorded model usage", "Thống kê sử dụng mô hình")}
              rows={rows}
              rowKey={(r) => r.provider + ":" + (r.model ?? "unknown")}
              columns={[
                {
                  key: "model",
                  label: t("Provider / model", "Nhà cung cấp / mô hình"),
                  render: (r) => (
                    <div>
                      <p className="font-medium">{r.provider === "openai" ? "OpenAI" : "Gemini"}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.model ?? t("No recorded model", "Chưa ghi nhận mô hình")}
                      </p>
                    </div>
                  ),
                },
                {
                  key: "in",
                  label: t("Input tokens", "Token đầu vào"),
                  render: (r) => r.usage?.inputTokens.toLocaleString() ?? t("Not recorded", "Chưa ghi nhận"),
                },
                {
                  key: "out",
                  label: t("Output tokens", "Token đầu ra"),
                  render: (r) => r.usage?.outputTokens.toLocaleString() ?? t("Not recorded", "Chưa ghi nhận"),
                },
                {
                  key: "req",
                  label: t("Requests", "Số lượt gọi"),
                  render: (r) => r.usage?.requestCount.toLocaleString() ?? t("Not recorded", "Chưa ghi nhận"),
                },
                {
                  key: "coverage",
                  label: t("Observed sources", "Nguồn ghi nhận"),
                  render: (r) => (
                    <span className="text-xs">
                      {[
                        r.coverage?.java === "OBSERVED" ? "Java" : null,
                        r.coverage?.next === "OBSERVED" ? "Next.js" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || t("Not observed", "Chưa ghi nhận")}
                    </span>
                  ),
                },
              ]}
            />
          </DetailPanel>
          <DetailPanel title={t("Usage logs", "Nhật ký sử dụng AI")}>
            <p className="text-sm text-muted-foreground">
              {t(
                "Latest 200 recorded requests, newest first. Times use your local timezone. Earlier records may not have a user attached.",
                "200 lượt gọi AI gần nhất, mới nhất trước. Thời gian theo múi giờ hiện tại.",
              )}
            </p>
            <SearchInput
              label={t("Search user, email, provider or model", "Tìm người dùng, email, nhà cung cấp hoặc mô hình")}
              value={logSearch}
              onChange={(value) => {
                setLogSearch(value);
                setLogPage(1);
              }}
            />
            {q.data?.eventsAvailable ? (
              <>
                <DataTable
                  caption={t("AI usage request logs", "Nhật ký yêu cầu sử dụng AI")}
                  emptyDescription={t("No recorded requests match this search.", "Không có yêu cầu nào khớp tìm kiếm này.")}
                  rows={events.slice((activeLogPage - 1) * 10, activeLogPage * 10)}
                  rowKey={(event) => event.requestId}
                  columns={[
                    {
                      key: "user",
                      label: t("User", "Người dùng"),
                      render: (event) => (
                        <div className="min-w-44 space-y-1">
                          <p className="font-medium">{event.userName ?? t("User not recorded", "Chưa ghi nhận người dùng")}</p>
                          <p className="text-xs text-muted-foreground">
                            {event.userEmail ?? event.userId ?? t("Historical or background request", "Yêu cầu cũ hoặc tác vụ nền")}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: "time",
                      label: t("Time", "Thời gian"),
                      render: (event) => (
                        <time
                          dateTime={event.recordedAt}
                          className="whitespace-nowrap tabular-nums"
                        >
                          {new Date(event.recordedAt).toLocaleString(
                            locale === "vi" ? "vi-VN" : "en-US",
                            locale === "vi" ? { hour12: false } : undefined,
                          )}
                        </time>
                      ),
                    },
                    {
                      key: "model",
                      label: t("Provider / model", "Nhà cung cấp / mô hình"),
                      render: (event) => (
                        <div>
                          <p className="font-medium">
                            {event.provider === "openai" ? "OpenAI" : "Gemini"}
                          </p>
                          <p className="text-xs text-muted-foreground">{event.model}</p>
                        </div>
                      ),
                    },
                    {
                      key: "input",
                      label: t("Input tokens", "Token đầu vào"),
                      render: (event) => event.inputTokens.toLocaleString(),
                    },
                    {
                      key: "output",
                      label: t("Output tokens", "Token đầu ra"),
                      render: (event) => event.outputTokens.toLocaleString(),
                    },
                    {
                      key: "source",
                      label: t("Source", "Nguồn"),
                      render: (event) => (event.source === "next" ? "Next.js" : "Java"),
                    },
                    {
                      key: "request",
                      label: t("Request ID", "Mã yêu cầu"),
                      render: (event) => (
                        <code className="text-xs" title={event.requestId}>
                          {event.requestId.slice(0, 8)}
                        </code>
                      ),
                    },
                  ]}
                />
                <PageResults count={events.length} page={activeLogPage} onPage={setLogPage} />
              </>
            ) : (
              <Notice>
                {t(
                  "Usage logs are currently unavailable. Check telemetry storage and retry.",
                  "Nhật ký sử dụng hiện tạm thời không khả dụng. Hãy kiểm tra lưu trữ thống kê và thử lại.",
                )}
              </Notice>
            )}
          </DetailPanel>
          <DetailPanel
            title={t("Provider account data", "Dữ liệu tài khoản nhà cung cấp")}
            actions={
              <Button asChild size="sm" variant="ghost">
                <Link href="/administration/integrations">{t("Manage integrations", "Quản lý tích hợp")}</Link>
              </Button>
            }
          >
            <p className="text-sm text-muted-foreground">
              {t(
                "Optional project-wide usage and limits are separate from MAVIS token tracking.",
                "Mức sử dụng và giới hạn toàn dự án tùy chọn được tách biệt với theo dõi token của MAVIS.",
              )}
            </p>
            <div className="space-y-3">
              {providers.map((r) => {
                const syncFailed =
                  r.providerStatusCode === "AUTH_FAILED" ||
                  r.providerStatusCode === "QUOTA_EXCEEDED" ||
                  r.providerStatusCode === "RATE_LIMITED" ||
                  r.providerStatusCode === "UNAVAILABLE";
                const hasProviderData = Boolean(
                  r.providerUsage || r.cost || r.limits || r.geminiQuota,
                );
                const statusLabel = hasProviderData
                  ? t("Project data connected", "Đã kết nối dữ liệu dự án")
                  : syncFailed
                    ? t("Sync failed", "Đồng bộ thất bại")
                    : t("Project data not connected", "Chưa kết nối dữ liệu dự án");
                const failureDescription =
                  r.providerStatusCode === "AUTH_FAILED"
                    ? t(
                        "Provider admin credentials were rejected. Update the admin key in Integrations.",
                        "Khóa quản trị của nhà cung cấp bị từ chối. Hãy kiểm tra lại khóa trong mục Tích hợp.",
                      )
                    : r.providerStatusCode === "QUOTA_EXCEEDED"
                      ? t(
                          "Provider quota is exhausted. Check your billing or plan limits.",
                          "Tài khoản nhà cung cấp đã hết hạn mức sử dụng. Hãy kiểm tra gói cước.",
                        )
                      : r.providerStatusCode === "RATE_LIMITED"
                        ? t(
                            "Provider temporarily rate-limited quota sync requests. Wait and retry.",
                            "Nhà cung cấp đang giới hạn tần suất đồng bộ. Vui lòng đợi và thử lại.",
                          )
                        : t(
                            "Could not reach the provider usage API. Recorded MAVIS token usage above remains available.",
                            "Không thể kết nối API thống kê của nhà cung cấp. Số liệu token ghi nhận ở trên vẫn hoạt động bình thường.",
                          );
                return (
                <details key={r.provider} className="rounded-lg border p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    {r.provider === "openai" ? "OpenAI" : "Gemini"} · {statusLabel}
                  </summary>
                  <div className="mt-4 space-y-4 text-sm">
                    {r.providerDataUpdatedAt && (
                      <p className="text-xs text-muted-foreground">
                        {t("Checked", "Đã kiểm tra")}{" "}
                        {new Date(r.providerDataUpdatedAt).toLocaleString(
                          locale === "vi" ? "vi-VN" : "en-US",
                          locale === "vi" ? { hour12: false } : undefined,
                        )}
                      </p>
                    )}
                    {!hasProviderData && (
                      <p className={syncFailed ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}>
                        {syncFailed
                          ? failureDescription
                          : t(
                              "Account-level access has not been connected. Recorded token usage above remains available independently.",
                              "Quyền truy cập cấp tài khoản chưa được kết nối. Dữ liệu token đã ghi ở trên vẫn khả dụng độc lập.",
                            )}
                      </p>
                    )}
                    {r.providerUsage && (
                      <p>
                        {t("Current UTC month:", "Tháng UTC hiện tại:")}{" "}
                        {r.providerUsage.inputTokens.toLocaleString()} {t("input tokens", "token đầu vào")} ·{" "}
                        {r.providerUsage.outputTokens.toLocaleString()} {t("output tokens", "token đầu ra")} ·{" "}
                        {r.providerUsage.requestCount.toLocaleString()} {t("requests across this provider project.", "lượt gọi trên dự án nhà cung cấp này.")}
                      </p>
                    )}
                    {r.cost && (
                      <p>
                        {t("Project spend:", "Chi phí dự án:")}{" "}
                        {r.cost.amount.toLocaleString(undefined, { maximumFractionDigits: 6 })}{" "}
                        {r.cost.currency.toUpperCase()} ·{" "}
                        {new Date(r.cost.startTime).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-US")} –{" "}
                        {new Date(r.cost.endTime).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-US")}
                      </p>
                    )}
                    {r.limits && (
                      <DataTable
                        emptyDescription={t("Try clearing the filters or refresh to check for new records.", "Thử xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.")}
                        caption={t("Project model rate limits", "Giới hạn tần suất mô hình của dự án")}
                        rows={r.limits.models}
                        rowKey={(x) => x.model}
                        columns={[
                          { key: "m", label: t("Model", "Mô hình"), render: (x) => x.model },
                          {
                            key: "r",
                            label: t("Requests / minute", "Yêu cầu / phút"),
                            render: (x) => x.requestsPerMinute ?? t("Unknown", "Không rõ"),
                          },
                          {
                            key: "t",
                            label: t("Tokens / minute", "Token / phút"),
                            render: (x) => x.tokensPerMinute ?? t("Unknown", "Không rõ"),
                          },
                        ]}
                      />
                    )}
                    {r.geminiQuota && (
                      <>
                        <p className="text-muted-foreground">
                          {t(
                            "Cloud Monitoring samples may be delayed. Usage samples are interval deltas, not a remaining balance.",
                            "Mẫu Cloud Monitoring có thể bị trễ. Mẫu sử dụng là mức chênh lệch theo khoảng, không phải số dư còn lại.",
                          )}{" "}
                          {r.geminiQuota.partial ? t("Some measurements are unavailable.", "Một số phép đo hiện không khả dụng.") : ""}
                        </p>
                        <DataTable
                          emptyDescription={t("Try clearing the filters or refresh to check for new records.", "Thử xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.")}
                          caption={t("Google quota measurements", "Các phép đo hạn mức Google")}
                          rows={r.geminiQuota.samples}
                          rowKey={(x) => x.model + x.metric + x.limitName + x.measuredAt}
                          columns={[
                            { key: "m", label: t("Model", "Mô hình"), render: (x) => x.model },
                            {
                              key: "n",
                              label: t("Limit", "Giới hạn"),
                              render: (x) => <span className="break-all">{x.limitName}</span>,
                            },
                            { key: "k", label: t("Measurement", "Phép đo"), render: (x) => x.kind },
                            { key: "v", label: t("Value", "Giá trị"), render: (x) => x.value.toLocaleString() },
                            {
                              key: "d",
                              label: t("Observed", "Thời điểm đo"),
                              render: (x) =>
                                new Date(x.measuredAt).toLocaleString(
                                  locale === "vi" ? "vi-VN" : "en-US",
                                  locale === "vi" ? { hour12: false } : undefined,
                                ),
                            },
                          ]}
                        />
                      </>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t("No verified remaining credit balance is available.", "Không có số dư credit còn lại nào được xác minh.")}
                    </p>
                  </div>
                </details>
                );
              })}
            </div>
          </DetailPanel>
        </div>
      </RequestState>
    </div>
  );
}
function AdminJobDetails({ job, returnTo }: { job: Response<"adminJobs">[number]; returnTo: string }) {
  const { t } = useLocale();
  const project = useApiQuery("project", { projectId: job.projectId });
  const model = useApiQuery("model", { projectId: job.projectId, modelId: job.modelId ?? "" },
    { enabled: !!job.modelId });
  const summary = model.data ? summarizeJobModel(model.data) : null;
  return (
    <DetailPanel title={t("Selected job", "Tác vụ đã chọn")}>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-muted-foreground">{t("Project", "Dự án")}</dt><dd>{project.data?.name ?? job.projectId}</dd></div>
        <div><dt className="text-muted-foreground">{t("Job ID", "Mã tác vụ")}</dt><dd className="break-all font-mono text-xs">{job.id}</dd></div>
        <div><dt className="text-muted-foreground">{t("Source snapshot", "Snapshot mã nguồn")}</dt><dd className="break-all font-mono text-xs">{job.snapshotId}</dd></div>
        <div><dt className="text-muted-foreground">{t("Architecture revision", "Phiên bản kiến trúc")}</dt><dd>{model.data?.revision ?? "—"}</dd></div>
      </dl>
      {project.isError && <ErrorState error={project.error} onRetry={() => void project.refetch()} />}
      <AnalysisStatusIndicator job={job} />
      {job.modelId ? <RequestState query={model}>
        {summary && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label={t("Analysis result summary", "Tóm tắt kết quả phân tích")}>
          <SummaryCard label={t("Services", "Dịch vụ")} value={summary.services} />
          <SummaryCard label={t("Elements", "Phần tử")} value={summary.elements} />
          <SummaryCard label={t("Relationships", "Quan hệ")} value={summary.relationships} />
          <SummaryCard label={t("Evidence records", "Bằng chứng")} value={summary.evidence} />
          <SummaryCard label={t("Uncertain relationships", "Quan hệ chưa chắc chắn")} value={summary.uncertain} />
        </div>}
      </RequestState> : <p className="text-sm text-muted-foreground">{t("No architecture model is available for this job.", "Chưa có mô hình kiến trúc cho tác vụ này.")}</p>}
      {job.modelId && <Button asChild variant="outline" size="sm">
        <Link
          href={`/architecture?${new URLSearchParams({ project: job.projectId, model: job.modelId, returnTo })}`}
          onClick={() => rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_JOBS, returnTo)}
        >
          {t("Open architecture", "Mở sơ đồ kiến trúc")}
        </Link>
      </Button>}
    </DetailPanel>
  );
}

function formatAdminProjectName(
  projectName: string | null | undefined,
  fallbackId: string,
  locale: "en" | "vi",
  t: (en: string, vi?: string) => string,
): string {
  if (!projectName) return `${t("Project", "Dự án")} ${fallbackId.slice(0, 8)}`;
  if (/^Repository khóa học\s*·\s*reference$/i.test(projectName.trim())) {
    return locale === "en"
      ? "Course repository · reference"
      : "Kho mã nguồn khóa học · tham chiếu";
  }
  return projectName;
}

export function AdminAnalysisJobs() {
  const { locale, t } = useLocale();
  const q = useApiQuery("adminJobs", {}, { refreshMs: 30000 });
  const params = useSearchParams();
  const pathname = usePathname() || "/administration/jobs";
  const router = useRouter();
  const [search, setSearch] = useState(params.get("search") ?? ""),
    [status, setStatus] = useState(params.get("status") ?? "all"),
    [page, setPage] = useState(Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1));
  const selected = params.get("job") ?? "";
  const syncJobsUrl = (nextPage: number, nextSearch: string, nextStatus: string) => {
    const nextUrl = buildUrlWithParams(
      pathname,
      params,
      { page: nextPage, search: nextSearch.trim(), status: nextStatus },
      { page: 1, search: "", status: "all" },
    );
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_JOBS, nextUrl);
    router.replace(nextUrl, { scroll: false });
  };
  useEffect(() => {
    setSearch(params.get("search") ?? "");
    setStatus(params.get("status") ?? "all");
    setPage(Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1));
  }, [params]);
  const detailsHref = (jobId: string) => {
    const next = new URLSearchParams();
    if (jobId) next.set("job", jobId);
    if (search) next.set("search", search);
    if (status !== "all") next.set("status", status);
    next.set("page", String(activePage));
    return `/administration/jobs?${next}`;
  };
  const rows = (q.data ?? []).filter(
    (j) =>
      [j.id, j.projectId, j.projectName, j.workspaceName, j.message]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()) && (status === "all" || j.status === status),
  );
  const activePage = Math.min(page, Math.max(1, Math.ceil(rows.length / 10)));
  const currentJobsHref = buildUrlWithParams(
    pathname,
    params,
    { page: activePage, search: search.trim(), status },
    { page: 1, search: "", status: "all" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_JOBS, currentJobsHref);
  }, [currentJobsHref]);
  return (
    <div className="space-y-5">
      <AdminToolbar
        fetching={q.isFetching}
        updatedAt={q.dataUpdatedAt}
        refresh={() => void q.refetch()}
      >
        <span className="text-sm text-muted-foreground">
          {t("Latest 50 analysis jobs · refresh every 30 seconds", "50 tác vụ phân tích gần nhất · làm mới mỗi 30 giây")}
        </span>
      </AdminToolbar>
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard
          label={t("In progress", "Đang xử lý")}
          value={
            q.data?.filter((j) => ["queued", "processing", "cancelling"].includes(j.status))
              .length ?? "—"
          }
        />
        <SummaryCard
          label={t("Failed / timed out", "Thất bại / Quá thời gian chờ")}
          value={q.data?.filter((j) => ["failed", "timed-out"].includes(j.status)).length ?? "—"}
        />
        <SummaryCard
          label={t("Completed", "Hoàn tất")}
          value={q.data?.filter((j) => j.status === "completed").length ?? "—"}
        />
      </div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[2fr_1fr]">
        <SearchInput
          label={t("Search job, project or message", "Tìm tác vụ, dự án hoặc thông báo")}
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
            syncJobsUrl(1, v, status);
          }}
        />
        <SelectField
          label={t("Job status", "Trạng thái tác vụ")}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
            syncJobsUrl(1, search, v);
          }}
          options={[
            { value: "all", label: t("All statuses", "Tất cả trạng thái") },
            { value: "queued", label: t("Queued", "Đang chờ") },
            { value: "processing", label: t("Processing", "Đang chạy") },
            { value: "completed", label: t("Completed", "Hoàn tất") },
            { value: "failed", label: t("Failed", "Thất bại") },
            { value: "partial", label: t("Partial", "Hoàn tất một phần") },
            { value: "cancelling", label: t("Cancelling", "Đang hủy") },
            { value: "cancelled", label: t("Cancelled", "Đã hủy") },
            { value: "timed-out", label: t("Timed out", "Quá thời gian chờ") },
          ]}
        />
      </div>
      <RequestState query={q}>
        <div className="space-y-5">
          <DataTable
            emptyDescription={t("Try clearing the filters or refresh to check for new records.", "Hãy xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.")}
            caption={t("Recent analysis jobs", "Tác vụ phân tích gần đây")}
            renderExpandedRow={(job) =>
              job.id === selected ? (
                <AdminJobDetails job={job} returnTo={detailsHref(job.id)} />
              ) : null
            }
            rows={rows.slice((activePage - 1) * 10, activePage * 10)}
            rowKey={(j) => j.id}
            columns={[
              {
                key: "id",
                label: t("Project / Job", "Dự án / Tác vụ"),
                render: (j) => (
                  <div className="max-w-72">
                    <p className="font-medium text-foreground">
                      {formatAdminProjectName(j.projectName, j.projectId, locale, t)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {j.workspaceName ? `${j.workspaceName} · ` : ""}
                      <span className="font-mono">{t("Job", "Tác vụ")} {j.id.slice(0, 8)}</span>
                    </p>
                  </div>
                ),
              },
              {
                key: "state",
                label: t("Status", "Trạng thái"),
                render: (j) => {
                  const badge = analysisStatusBadgeProps(j);
                  return <StatusBadge status={badge.status} variant={badge.variant} />;
                },
              },
              {
                key: "progress",
                label: t("Progress", "Tiến độ"),
                render: (j) => (j.progress === null ? t("Not reported", "Chưa báo cáo") : `${j.progress}%`),
              },
              {
                key: "action",
                label: t("Inspect", "Kiểm tra"),
                render: (j) => (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-expanded={selected === j.id}
                    onClick={() => router.replace(detailsHref(selected === j.id ? "" : j.id), { scroll: false })}
                  >
                    {selected === j.id ? t("Hide details", "Ẩn chi tiết") : t("View details", "Xem chi tiết")}
                  </Button>
                ),
              },
            ]}
          />
          <PageResults
            count={rows.length}
            page={activePage}
            onPage={(nextPage) => {
              setPage(nextPage);
              syncJobsUrl(nextPage, search, status);
            }}
          />
        </div>
      </RequestState>
    </div>
  );
}
const AUDIT_ACTION_LABELS: Record<string, { en: string; vi: string }> = {
  USER_LOGIN: { en: "User sign-in", vi: "Đăng nhập tài khoản" },
  USER_LOGOUT: { en: "User sign-out", vi: "Đăng xuất" },
  USER_CREATE: { en: "Create account", vi: "Tạo tài khoản" },
  ADMIN_CREATE_USER: { en: "Admin create account", vi: "Quản trị viên tạo tài khoản" },
  CREATE_USER: { en: "Admin create account", vi: "Quản trị viên tạo tài khoản" },
  USER_REGISTER: { en: "User register", vi: "Đăng ký tài khoản" },
  AUTH_SUCCESS: { en: "Sign-in succeeded", vi: "Đăng nhập thành công" },
  AUTH_FAILURE: { en: "Sign-in failed", vi: "Đăng nhập thất bại" },
  USER_LOCK: { en: "Lock account", vi: "Khóa tài khoản" },
  USER_UNLOCK: { en: "Unlock account", vi: "Mở khóa tài khoản" },
  CHANGE_USER_STATUS: { en: "Change user status", vi: "Đổi trạng thái tài khoản" },
  USER_ROLE_UPDATE: { en: "Update role", vi: "Cập nhật vai trò" },
  CHANGE_USER_ROLE: { en: "Change user role", vi: "Đổi vai trò tài khoản" },
  PASSWORD_CHANGE: { en: "Change password", vi: "Đổi mật khẩu" },
  CONFIGURE_INTEGRATION: { en: "Configure integration", vi: "Cấu hình tích hợp" },
  TEST_INTEGRATION: { en: "Test integration", vi: "Kiểm tra tích hợp" },
  CONFIGURE_RUNNER_PROFILE: { en: "Configure runtime profile", vi: "Cấu hình Runtime Profile" },
  WORKSPACE_CREATE: { en: "Create class", vi: "Tạo lớp học" },
  WORKSPACE_UPDATE: { en: "Update class", vi: "Cập nhật lớp học" },
  WORKSPACE_ARCHIVE: { en: "Archive class", vi: "Lưu trữ lớp học" },
  WORKSPACE_STATUS_UPDATED: { en: "Update class status", vi: "Cập nhật trạng thái lớp" },
  WORKSPACE_MEMBER_ADDED: { en: "Add class member", vi: "Thêm thành viên lớp" },
  WORKSPACE_MEMBER_REMOVED: { en: "Remove class member", vi: "Xóa thành viên lớp" },
  COURSE_ENROLLED: { en: "Enrolled in course", vi: "Ghi danh khóa học" },
  COURSE_LAB_PUBLISHED: { en: "Publish Lab", vi: "Công bố bài Lab" },
  COURSE_PUBLISHED: { en: "Publish course", vi: "Công bố khóa học" },
  COURSE_QUIZ_PUBLISHED: { en: "Publish Quiz", vi: "Công bố bài Quiz" },
  COURSE_QUIZ_SUBMITTED: { en: "Course Quiz Submitted", vi: "Nộp bài trắc nghiệm" },
  PROJECT_CREATED: { en: "Create project", vi: "Tạo dự án" },
  PROJECT_DELETED: { en: "Project Deleted", vi: "Xóa dự án" },
  SOURCE_IMPORTED: { en: "Import repository", vi: "Nhập mã nguồn" },
  ANALYSIS_STARTED: { en: "Start analysis", vi: "Bắt đầu phân tích" },
  ANALYSIS_COMPLETED: { en: "Analysis completed", vi: "Phân tích hoàn tất" },
  ANALYSIS_FAILED: { en: "Analysis failed", vi: "Phân tích thất bại" },
  COURSE_PASSKEY_CREATED: { en: "Create Passkey", vi: "Tạo Passkey lớp học" },
  COURSE_PASSKEY_UPDATED: { en: "Update Passkey", vi: "Cập nhật Passkey" },
  COURSE_PASSKEY_DELETED: { en: "Delete Passkey", vi: "Xóa Passkey" },
  COURSE_PASSKEY_ISSUED: { en: "Issue Passkey", vi: "Cấp phát Passkey" },
  COURSE_PASSKEY_REVOKED: { en: "Revoke Passkey", vi: "Thu hồi Passkey" },
  COURSE_JAVA_COURSERA_SEEDED: { en: "Seed Java Microservices course", vi: "Khởi tạo khóa Java Microservices" },
  COURSE_CSHARP_COURSERA_SEEDED: { en: "Seed C# Microservices course", vi: "Khởi tạo khóa C# Microservices" },
  ASSIGNMENT_CREATE: { en: "Create Lab", vi: "Tạo bài Lab" },
  ASSIGNMENT_UPDATE: { en: "Update Lab", vi: "Cập nhật bài Lab" },
  SUBMISSION_CREATE: { en: "Submit Lab", vi: "Nộp bài Lab" },
  SUBMISSION_REVIEW: { en: "Grade submission", vi: "Chấm điểm bài nộp" },
  RUNTIME_START: { en: "Start runtime session", vi: "Khởi chạy phiên Runtime" },
  RUNTIME_STOP: { en: "Stop runtime session", vi: "Dừng phiên Runtime" },
  RUNTIME_FORCE_STOP: { en: "Force-stop runtime session", vi: "Dừng khẩn cấp phiên Runtime" },
  ADMIN_FORCE_STOP_RUNTIME_SESSION: {
    en: "Admin force-stop runtime session",
    vi: "Quản trị viên dừng khẩn cấp phiên Runtime",
  },
  ANNOUNCEMENT_CREATE: { en: "Create announcement", vi: "Tạo thông báo" },
  ANNOUNCEMENT_PUBLISH: { en: "Publish announcement", vi: "Công bố thông báo" },
};

function formatAuditActionLabel(
  action: string,
  t: (en: string, vi?: string) => string,
): string {
  const known = AUDIT_ACTION_LABELS[action];
  if (known) return t(known.en, known.vi);
  const words = action
    .trim()
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
  return t(words || action);
}

export function AuditRecords() {
  const { locale, t } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const q = useApiQuery("audit", {});
  const [tab, setTab] = useState<"audit" | "jobs">(() =>
    searchParams.get("tab") === "jobs" ? "jobs" : "audit",
  );
  const [search, setSearch] = useState(() => searchParams.get("q") ?? ""),
    [action, setAction] = useState(() => searchParams.get("action") ?? "all"),
    [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get("page"), 1));
  const syncAuditUrl = (
    nextTab: "audit" | "jobs",
    nextPage: number,
    nextSearch: string,
    nextAction: string,
  ) => {
    const nextUrl = buildUrlWithParams(
      "/administration/audit",
      searchParams,
      {
        tab: nextTab,
        page: nextTab === "jobs" ? 1 : nextPage,
        q: nextSearch.trim(),
        action: nextAction,
      },
      { tab: "audit", page: 1, q: "", action: "all" },
    );
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_AUDIT, nextUrl);
    router.replace(nextUrl, { scroll: false });
  };
  const rows = (q.data ?? []).filter(
    (a) =>
      [a.action, a.actorName, a.actorEmail, a.actorId, a.details, a.resourceId]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()) && (action === "all" || a.action === action),
  );
  const activePage = q.isSuccess ? Math.min(page, Math.max(1, Math.ceil(rows.length / 10))) : page;
  const currentAuditHref = buildUrlWithParams(
    "/administration/audit",
    searchParams,
    {
      tab,
      page: tab === "jobs" ? 1 : activePage,
      q: search.trim(),
      action,
    },
    { tab: "audit", page: 1, q: "", action: "all" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.ADMIN_AUDIT, currentAuditHref);
  }, [currentAuditHref]);
  return (
    <div className="space-y-5">
      <AdminCommandHeader
        active="audit"
        refreshing={q.isFetching}
        onRefresh={() => void q.refetch()}
      />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("Audit and Jobs Views", "Nhật ký và tác vụ nền")}>
        <Button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          size="sm"
          variant={tab === "audit" ? "default" : "outline"}
          onClick={() => {
            setTab("audit");
            syncAuditUrl("audit", page, search, action);
          }}
        >
          {t("Audit Trail", "Nhật ký hệ thống")}
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={tab === "jobs"}
          size="sm"
          variant={tab === "jobs" ? "default" : "outline"}
          onClick={() => {
            setTab("jobs");
            syncAuditUrl("jobs", page, search, action);
          }}
        >
          {t("Background Analysis Jobs", "Tác vụ phân tích nền")}
        </Button>
      </div>
      {tab === "jobs" ? (
        <AdminAnalysisJobs />
      ) : (
        <>
          <AdminToolbar
            fetching={q.isFetching}
            updatedAt={q.dataUpdatedAt}
            showRefresh={false}
            refresh={() => void q.refetch()}
          >
            <span className="text-sm text-muted-foreground">
              {t("Read-only · latest 100 audit records", "Chỉ đọc · 100 bản ghi nhật ký gần nhất")}
            </span>
          </AdminToolbar>
          <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[2fr_1fr]">
            <SearchInput
              label={t("Search action, actor or resource", "Tìm hành động, người thực hiện hoặc đối tượng")}
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
                syncAuditUrl(tab, 1, v, action);
              }}
            />
            <SelectField
              label={t("Action", "Hành động")}
              value={action}
              onChange={(v) => {
                setAction(v);
                setPage(1);
                syncAuditUrl(tab, 1, search, v);
              }}
              options={[
                { value: "all", label: t("All actions", "Tất cả hành động") },
                ...Array.from(new Set((q.data ?? []).map((a) => a.action)))
                  .sort()
                  .map((value) => ({ value, label: formatAuditActionLabel(value, t) })),
              ]}
            />
          </div>
          <RequestState query={q}>
            <div className="space-y-5">
              <DataTable
                emptyDescription={t("Try clearing the filters or refresh to check for new records.", "Hãy xóa bộ lọc hoặc làm mới để kiểm tra bản ghi mới.")}
                caption={t("Administrative audit trail", "Nhật ký thao tác quản trị")}
                rows={rows.slice((activePage - 1) * 10, activePage * 10)}
                rowKey={(a) => a.id}
                columns={[
                  {
                    key: "at",
                    label: t("Time", "Thời gian"),
                    render: (a) => (
                      <span className="whitespace-nowrap text-xs tabular-nums" title={a.at}>
                        {formatLocalizedDateTime(a.at, locale)}
                      </span>
                    ),
                  },
                  {
                    key: "action",
                    label: t("Action", "Hành động"),
                    render: (a) => (
                      <Badge
                        variant={
                          a.action.includes("LOCK") || a.action.includes("STOP")
                            ? "warning"
                            : "outline"
                        }
                      >
                        {formatAuditActionLabel(a.action, t)}
                      </Badge>
                    ),
                  },
                  {
                    key: "actor",
                    label: t("Actor", "Người thực hiện"),
                    render: (a) => (
                      <div className="max-w-60">
                        <p className="text-xs font-medium text-foreground">
                          {a.actorName || a.actorId || t("System", "Hệ thống")}
                        </p>
                        {a.actorEmail && (
                          <p className="text-[11px] text-muted-foreground">{a.actorEmail}</p>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: "resource",
                    label: t("Target / Details", "Đối tượng / Chi tiết"),
                    render: (a) => (
                      <div className="max-w-64">
                        <p className="truncate font-mono text-xs">{a.resourceId || "—"}</p>
                        {a.details && (
                          <p className="truncate text-[11px] text-muted-foreground">{a.details}</p>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
              <PageResults
                count={rows.length}
                page={activePage}
                onPage={(nextPage) => {
                  setPage(nextPage);
                  syncAuditUrl(tab, nextPage, search, action);
                }}
              />
            </div>
          </RequestState>
        </>
      )}
    </div>
  );
}
