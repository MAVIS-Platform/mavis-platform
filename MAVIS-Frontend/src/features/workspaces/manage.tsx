"use client";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, CheckCircle2, ChevronDown, CirclePause, Pencil } from "lucide-react";
import { useApiMutation, useSession } from "@/hooks/use-api";
import { api } from "@/lib/mainflow-api";
import type { AuthoringCourse } from "./course-access";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared/request-state";
import { FormField, SelectField } from "@/components/shared/forms";
import { DateTimePicker } from "@/components/shared/date-time-picker";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/lib/i18n/locale-context";

function createInternalWorkspaceCode() {
  const id =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `course-${id}`.slice(0, 50);
}

export function CreateWorkspace({ onClose }: { onClose?: () => void } = {}) {
  const session = useSession(),
    create = useApiMutation("createWorkspace", { suppressToast: true });
  const { t } = useLocale();
  const [classCode, setClassCode] = useState(""),
    [name, setName] = useState(""),
    [description, setDescription] = useState(""),
    [submitted, setSubmitted] = useState(false);
  if (!["lecturer", "admin"].includes(session.data?.user?.role ?? "")) return null;
  const trimmedClassCode = classCode.trim();
  const trimmedName = name.trim();
  const classCodeEmptyError = submitted && !trimmedClassCode;
  const classCodeInvalid =
    trimmedClassCode.length > 0 && !/^[A-Za-z0-9_-]{4,32}$/.test(trimmedClassCode);
  const nameEmptyError = submitted && !trimmedName;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle id="create-class-title">
            {t("Create a class", "Tạo lớp học mới")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("Create a class", "Tạo lớp học mới")}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (!trimmedClassCode || classCodeInvalid || !trimmedName) {
              create.reset();
              return;
            }
            create.mutate(
              {
                code: createInternalWorkspaceCode(),
                passkey: trimmedClassCode,
                name: trimmedName,
                ...(description.trim() ? { description: description.trim() } : {}),
              },
              {
                onSuccess: () => {
                  setSubmitted(false);
                  setClassCode("");
                  setName("");
                  setDescription("");
                  onClose?.();
                },
              },
            );
          }}
        >
          <FormField
            label={t("Class code", "Mã lớp học")}
            hint={t(
              "4–32 characters (letters, digits, - or _). Students enter this Passkey when joining the class.",
              "Từ 4–32 ký tự (chữ cái, số, - hoặc _). Sinh viên dùng mã này (Passkey) để tham gia lớp học.",
            )}
            error={
              classCodeEmptyError
                ? t("Enter a class passkey.", "Vui lòng nhập mã lớp học.")
                : classCodeInvalid
                  ? t(
                      "Class code must be 4–32 characters using only letters, numbers, hyphens (-), or underscores (_).",
                      "Mã lớp phải gồm 4–32 ký tự chữ cái, số, '-' hoặc '_'.",
                    )
                  : undefined
            }
          >
            {(props) => (
              <div className="flex flex-wrap gap-2">
                <Input
                  {...props}
                  autoFocus
                  aria-label="Class code"
                  className="min-w-0 flex-1 font-mono tracking-wider"
                  placeholder={t("e.g. SWD392-SE1801", "VD: SWD392-SE1801")}
                  maxLength={32}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  aria-invalid={classCodeEmptyError || classCodeInvalid || undefined}
                  value={classCode}
                  onChange={(e) => {
                    setClassCode(e.target.value.replace(/\s+/g, "").slice(0, 32));
                    if (create.error) create.reset();
                  }}
                />
              </div>
            )}
          </FormField>
          <FormField
            label={t("Class name", "Tên lớp học")}
            error={nameEmptyError ? t("Enter the class name.", "Vui lòng nhập tên lớp học.") : undefined}
          >
            {(props) => (
              <Input
                {...props}
                aria-label="Workspace name"
                required
                maxLength={255}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (create.error) create.reset();
                }}
              />
            )}
          </FormField>
          <FormField label={t("Description (Optional)", "Mô tả (tùy chọn)")}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (create.error) create.reset();
                }}
              />
            )}
          </FormField>
          {create.error && <ErrorState error={create.error} />}
          <DialogFooter className="gap-2 pt-2">
            {onClose && (
              <Button type="button" variant="outline" onClick={onClose}>
                {t("Cancel", "Hủy")}
              </Button>
            )}
            <Button
              type="submit"
              disabled={create.isPending || classCodeInvalid}
            >
              {create.isPending
                ? t("Creating class…", "Đang tạo lớp…")
                : t("Create class", "Tạo lớp")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function WorkspaceControls({
  workspace,
  mode = "all",
  section = "all",
  onSaved,
}: {
  workspace: import("@/lib/api/contracts").Response<"workspaces">[number];
  mode?: "overview" | "members" | "all";
  section?: "all" | "details" | "lifecycle";
  onSaved?: () => void;
}) {
  const { t } = useLocale();
  const session = useSession(),
    add = useApiMutation("addWorkspaceMember", { suppressToast: true }),
    remove = useApiMutation("removeWorkspaceMember", { suppressToast: true }),
    archive = useApiMutation("archiveWorkspace", { suppressToast: true }),
    update = useApiMutation("updateWorkspace", { suppressToast: true });
  const batch = useApiMutation("batchWorkspaceMembers", { suppressToast: true });
  const [emails, setEmails] = useState("");
  const [batchInvalidEmails, setBatchInvalidEmails] = useState<string[]>([]);
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [description, setDescription] = useState(workspace.description ?? "");
  const [email, setEmail] = useState(""),
    [name, setName] = useState(workspace.name),
    [memberRole, setMemberRole] = useState<"STUDENT" | "LECTURER">("STUDENT");
  const [lifecycleAction, setLifecycleAction] = useState<
    "activate" | "archive" | "restore" | "deactivate" | null
  >(null);
  const [activationIssue, setActivationIssue] = useState<{ en: string; vi: string } | null>(null);
  const [pauseReason, setPauseReason] = useState("");
  const [pauseResumeAt, setPauseResumeAt] = useState("");
  const [pauseNote, setPauseNote] = useState("");
  const [pauseIssue, setPauseIssue] = useState<{ en: string; vi: string } | null>(null);
  const classStatus = workspace.status ?? "ACTIVE";
  const archived = classStatus === "ARCHIVED";
  const activeClass = classStatus === "ACTIVE";
  const inactiveClass = classStatus === "INACTIVE";
  useEffect(() => {
    setName(workspace.name);
    setDescription(workspace.description ?? "");
    setIsEditingDetails(false);
  }, [workspace.description, workspace.name]);
  if (workspace.myRole !== "LECTURER" && session.data?.user?.role !== "admin") return null;
  const showOverview = mode === "overview" || mode === "all";
  const showMembers = mode === "members" || mode === "all";
  const showDetails = showOverview && section !== "lifecycle";
  const showLifecycle = showOverview && section !== "details";
  const detailsChanged = name !== workspace.name || description !== (workspace.description ?? "");
  return (
    <div className="space-y-3 mt-4">
      {showDetails && (
        <section className="rounded-2xl border bg-card p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="text-base font-semibold">
              {t("General Information", "Thông tin chung")}
            </h2>
            {!isEditingDetails && !archived && (
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => setIsEditingDetails(true)}
              >
                <Pencil className="mr-2 size-3.5" aria-hidden="true" />
                {t("Edit", "Chỉnh sửa")}
              </Button>
            )}
          </div>
          {isEditingDetails ? (
            <form
              className="mt-4 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!detailsChanged) return;
                update.mutate(
                  { workspaceId: workspace.id, name, description },
                  {
                    onSuccess: () => {
                      setIsEditingDetails(false);
                      onSaved?.();
                    },
                  },
                );
              }}
            >
              <FormField label={t("Class name", "Tên lớp học")}>
                {(props) => (
                  <Input
                    {...props}
                    aria-label="Workspace name"
                    required
                    maxLength={255}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (update.error) update.reset();
                    }}
                  />
                )}
              </FormField>
              <FormField label={t("Description", "Mô tả")}>
                {(props) => (
                  <Textarea
                    {...props}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      if (update.error) update.reset();
                    }}
                    maxLength={5000}
                  />
                )}
              </FormField>
              <div className="flex flex-wrap justify-end gap-2">
                {update.error && isEditingDetails && <ErrorState error={update.error} />}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setName(workspace.name);
                    setDescription(workspace.description ?? "");
                    update.reset();
                    setIsEditingDetails(false);
                  }}
                >
                  {t("Cancel", "Hủy")}
                </Button>
                {detailsChanged && (
                  <Button type="submit" disabled={update.isPending}>
                    {update.isPending
                      ? t("Saving…", "Đang lưu…")
                      : t("Save Changes", "Lưu thay đổi")}
                  </Button>
                )}
              </div>
            </form>
          ) : (
            <dl className="mt-4 space-y-4 text-sm">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {t("Class name", "Tên lớp học")}
                </dt>
                <dd className="mt-1 font-medium">{workspace.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {t("Description", "Mô tả")}
                </dt>
                <dd className="mt-1 whitespace-pre-wrap text-foreground">
                  {workspace.description || t("No description", "Chưa có mô tả")}
                </dd>
              </div>
            </dl>
          )}
        </section>
      )}
      {showMembers && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate(
                { workspaceId: workspace.id, email: email.trim(), memberRole },
                { onSuccess: () => setEmail("") },
              );
            }}
            className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]"
          >
            <FormField
              label={t("Registered member email", "Email tài khoản thành viên")}
              error={
                add.error && (add.error as { fieldErrors?: Record<string, string> })?.fieldErrors?.["email"]
                  ? (add.error as { fieldErrors?: Record<string, string> }).fieldErrors!["email"]
                  : undefined
              }
            >
              {(props) => (
                <Input
                  {...props}
                  aria-label="Registered member email"
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (add.error) add.reset();
                  }}
                />
              )}
            </FormField>
            <SelectField
              label={t("Class role", "Vai trò trong lớp")}
              value={memberRole}
              onChange={(value) => setMemberRole(value as "STUDENT" | "LECTURER")}
              options={[
                { value: "STUDENT", label: t("Student", "Sinh viên") },
                { value: "LECTURER", label: t("Lecturer", "Giảng viên") },
              ]}
            />
            <Button disabled={add.isPending || workspace.status === "ARCHIVED"}>
              {add.isPending ? t("Adding…", "Đang thêm…") : t("Add member", "Thêm thành viên")}
            </Button>
          </form>
          {add.error && <ErrorState error={add.error} />}
          {remove.error && <ErrorState error={remove.error} />}
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              {t("Add students in bulk", "Thêm nhiều sinh viên hàng loạt")}
            </summary>
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = [...new Set(emails.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
                const emailRegex = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
                const invalid = parsed.filter((x) => !emailRegex.test(x));
                const valid = parsed.filter((x) => emailRegex.test(x));
                setBatchInvalidEmails(invalid);
                if (valid.length === 0) {
                  batch.reset();
                  return;
                }
                batch.mutate({
                  workspaceId: workspace.id,
                  emails: valid,
                });
              }}
            >
              <Textarea
                aria-label="Student email list"
                placeholder={t("One registered email per line", "Mỗi dòng một địa chỉ email đã đăng ký")}
                value={emails}
                aria-invalid={batchInvalidEmails.length > 0 || undefined}
                onChange={(e) => {
                  setEmails(e.target.value);
                  if (batchInvalidEmails.length > 0) setBatchInvalidEmails([]);
                }}
                required
              />
              <Button disabled={batch.isPending || workspace.status === "ARCHIVED"}>
                {batch.isPending ? t("Adding…", "Đang thêm…") : t("Add students", "Thêm sinh viên")}
              </Button>
              {batchInvalidEmails.length > 0 && !batch.data && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {t(
                    `Invalid email format: ${batchInvalidEmails.join(", ")}. Please enter valid emails.`,
                    `Các email chưa đúng định dạng: ${batchInvalidEmails.join(", ")}. Vui lòng kiểm tra lại.`,
                  )}
                </p>
              )}
              {batch.data && (
                <div role="status" className="space-y-1.5 rounded-lg border bg-muted/20 p-3 text-xs">
                  <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {t("Added:", "Đã thêm thành công:")} {batch.data.addedCount}
                    {batch.data.addedEmails.length > 0 ? ` (${batch.data.addedEmails.join(", ")})` : ""}
                  </p>
                  <p className="text-amber-700 dark:text-amber-300">
                    {t("Already in class:", "Đã có trong lớp:")}{" "}
                    {batch.data.alreadyMemberEmails.join(", ") || t("none", "không có")}
                  </p>
                  <p className="text-destructive">
                    {t("Not found or invalid format:", "Không tìm thấy tài khoản hoặc sai định dạng:")}{" "}
                    {[
                      ...batch.data.notFoundEmails,
                      ...(batch.data.invalidFormatEmails ?? []),
                      ...batchInvalidEmails,
                    ].join(", ") || t("none", "không có")}
                  </p>
                </div>
              )}
              {batch.error && <ErrorState error={batch.error} />}
            </form>
          </details>
        </>
      )}
      {showLifecycle && (
        <section className="rounded-2xl border bg-card p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">
                  {t("Class Status", "Trạng thái lớp học")}
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    activeClass
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : inactiveClass
                        ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300"
                        : "bg-muted/50 text-muted-foreground"
                  }`}
                >
                  {activeClass ? (
                    <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : inactiveClass ? (
                    <CirclePause className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Archive className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {activeClass
                    ? t("Active", "Đang hoạt động")
                    : inactiveClass
                      ? t("Inactive", "Chưa hoạt động")
                      : t("Archived", "Đã lưu trữ")}
                </span>
              </div>
              <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                {activeClass
                  ? t(
                      "This class is available for normal teaching and learning activities.",
                      "Lớp đang sẵn sàng cho các hoạt động dạy và học bình thường.",
                    )
                  : inactiveClass
                    ? t(
                        "This class is temporarily inactive. Students cannot continue restricted course activities until it is activated again.",
                        "Lớp đang tạm ngưng. Sinh viên chưa thể tiếp tục các hoạt động khóa học bị hạn chế cho đến khi lớp được kích hoạt lại.",
                      )
                    : t(
                        "This class is archived and is no longer shown in regular class management. You can restore it when needed.",
                        "Lớp đã được lưu trữ và không còn hiển thị trong khu vực quản lý lớp thông thường. Bạn có thể khôi phục khi cần.",
                      )}
              </p>
            </div>
            {archived ? (
              <Button
                type="button"
                variant="outline"
                disabled={update.isPending}
                onClick={() => setLifecycleAction("restore")}
              >
                <ArchiveRestore className="mr-2 size-4" aria-hidden="true" />
                {t("Restore Class", "Khôi phục lớp")}
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="default"
                    disabled={archive.isPending || update.isPending}
                  >
                    {t("Available Actions", "Các thao tác khả dụng")}
                    <ChevronDown className="ml-2 size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {activeClass ? (
                    <DropdownMenuItem onSelect={() => setLifecycleAction("deactivate")}>
                      <CirclePause className="mr-2 size-4" aria-hidden="true" />
                      {t("Deactivate Class", "Tạm ngưng lớp")}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => setLifecycleAction("activate")}>
                      <CheckCircle2 className="mr-2 size-4" aria-hidden="true" />
                      {t("Activate Class", "Kích hoạt lớp")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => setLifecycleAction("archive")}
                  >
                    <Archive className="mr-2 size-4" aria-hidden="true" />
                    {t("Archive Class", "Lưu trữ lớp")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </section>
      )}
      {activationIssue && (
        <p role="alert" className="text-sm text-destructive">
          {t(activationIssue.en, activationIssue.vi)}
        </p>
      )}
      <Dialog
        open={lifecycleAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setLifecycleAction(null);
            setPauseIssue(null);
            archive.reset();
            update.reset();
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {lifecycleAction === "archive"
                ? t("Confirm Class Archiving", "Xác nhận lưu trữ lớp học")
                : lifecycleAction === "deactivate"
                  ? t("Confirm Class Deactivation", "Tạm ngưng lớp học này?")
                  : lifecycleAction === "activate"
                    ? t("Confirm Class Activation", "Xác nhận kích hoạt lớp học")
                    : t("Restore this class?", "Khôi phục lớp học này?")}
            </DialogTitle>
            {lifecycleAction !== "deactivate" && (
              <DialogDescription>
                {lifecycleAction === "archive"
                  ? t(
                      "Students will no longer be able to access this class. Course content, members, grades, and submission history will not be deleted.",
                      "Sinh viên sẽ không thể truy cập lớp học này. Nội dung, thành viên, điểm số và lịch sử bài nộp sẽ không bị xóa.",
                    )
                  : lifecycleAction === "activate"
                    ? t(
                        "The latest course draft will be published for students after its content is validated.",
                        "Bản nháp khóa học mới nhất sẽ được công bố cho sinh viên sau khi nội dung được kiểm tra.",
                      )
                    : t(
                        "The archived class will return to Active status and normal activities can resume.",
                        "Lớp đã lưu trữ sẽ trở về trạng thái Đang hoạt động và các hoạt động bình thường có thể tiếp tục.",
                      )}
              </DialogDescription>
            )}
          </DialogHeader>
          {lifecycleAction === "deactivate" && (
            <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
              <div>
                <p className="text-sm font-semibold">{t("Pause details", "Thông tin tạm ngưng")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "Students receive the reason and expected reopening time.",
                    "Sinh viên sẽ nhận được lý do và thời điểm dự kiến mở lại.",
                  )}
                </p>
              </div>
              <FormField label={t("Inactivation Reason", "Lý do chuyển sang chưa hoạt động")}>
                {(props) => (
                  <Textarea
                    {...props}
                    required
                    maxLength={500}
                    value={pauseReason}
                    placeholder={t(
                      "e.g. Updating the Studio Lab instructions",
                      "Ví dụ: Đang cập nhật hướng dẫn Studio Lab",
                    )}
                    onChange={(event) => {
                      setPauseReason(event.target.value);
                      setPauseIssue(null);
                    }}
                  />
                )}
              </FormField>
              <FormField
                label={t("Expected Time", "Thời điểm dự kiến mở lại")}
                hint={t(
                  "Choose the planned date and time the class will reopen.",
                  "Chọn ngày và giờ dự kiến lớp sẽ mở lại.",
                )}
              >
                {(props) => (
                  <DateTimePicker
                    {...props}
                    value={pauseResumeAt}
                    onValueChange={(value) => {
                      setPauseResumeAt(value);
                      setPauseIssue(null);
                    }}
                  />
                )}
              </FormField>
              <FormField
                label={t("Message for students (optional)", "Thông báo cho sinh viên (tùy chọn)")}
              >
                {(props) => (
                  <Textarea
                    {...props}
                    maxLength={5000}
                    value={pauseNote}
                    placeholder={t(
                      "Add an optional message for enrolled students",
                      "Thêm thông báo tùy chọn cho sinh viên trong lớp",
                    )}
                    onChange={(event) => setPauseNote(event.target.value)}
                  />
                )}
              </FormField>
              {pauseIssue && (
                <p role="alert" className="text-sm text-destructive">
                  {t(pauseIssue.en, pauseIssue.vi)}
                </p>
              )}
            </div>
          )}
          {(archive.error || update.error) && (
            <ErrorState error={archive.error ?? update.error} />
          )}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setLifecycleAction(null);
                setPauseIssue(null);
                archive.reset();
                update.reset();
              }}
            >
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              variant={lifecycleAction === "archive" ? "destructive" : "default"}
              disabled={archive.isPending || update.isPending}
              onClick={async () => {
                if (lifecycleAction === "archive") {
                  archive.mutate(
                    { workspaceId: workspace.id },
                    {
                      onSuccess: () => {
                        setLifecycleAction(null);
                        onSaved?.();
                      },
                    },
                  );
                  return;
                }
                if (lifecycleAction === "activate") {
                  setActivationIssue(null);
                  const course = await api<AuthoringCourse>(
                    `workspaces/${workspace.id}/course`,
                  ).catch(() => null);
                  const incomplete =
                    !course ||
                    course.modules.length === 0 ||
                    course.modules.some((module) => module.items.length === 0);
                  if (incomplete) {
                    setLifecycleAction(null);
                    setActivationIssue({
                      en: "Complete the Course content and place at least one item in every Module before activation.",
                      vi: "Hãy hoàn tất nội dung và xếp ít nhất một mục vào mỗi học phần trước khi kích hoạt.",
                    });
                    return;
                  }
                }
                if (lifecycleAction === "deactivate") {
                  const expectedResume = pauseResumeAt ? new Date(pauseResumeAt) : null;
                  if (!pauseReason.trim()) {
                    setPauseIssue({
                      en: "Inactivation Reason is required.",
                      vi: "Cần nhập lý do tạm ngưng.",
                    });
                    return;
                  }
                  if (!expectedResume || Number.isNaN(expectedResume.getTime())) {
                    setPauseIssue({
                      en: "Expected Time is required.",
                      vi: "Cần chọn thời điểm dự kiến.",
                    });
                    return;
                  }
                  if (expectedResume <= new Date()) {
                    setPauseIssue({
                      en: "Expected Time must be later than the current time.",
                      vi: "Thời điểm dự kiến phải sau thời điểm hiện tại.",
                    });
                    return;
                  }
                }
                update.mutate(
                  {
                    workspaceId: workspace.id,
                    name: workspace.name,
                    status:
                      lifecycleAction === "activate" || lifecycleAction === "restore"
                        ? "ACTIVE"
                        : "INACTIVE",
                    ...(lifecycleAction === "deactivate"
                      ? {
                          coursePauseReason: pauseReason.trim(),
                          courseResumeAt: new Date(pauseResumeAt).toISOString(),
                          ...(pauseNote.trim() ? { coursePauseNote: pauseNote.trim() } : {}),
                        }
                      : {}),
                  },
                  {
                    onSuccess: () => {
                      setLifecycleAction(null);
                      setPauseReason("");
                      setPauseResumeAt("");
                      setPauseNote("");
                      setPauseIssue(null);
                      onSaved?.();
                    },
                  },
                );
              }}
            >
              {archive.isPending || update.isPending
                ? t("Updating…", "Đang cập nhật…")
                : lifecycleAction === "archive"
                  ? t("Archive class", "Lưu trữ lớp")
                  : lifecycleAction === "deactivate"
                    ? t("Confirm", "Xác nhận")
                    : lifecycleAction === "activate"
                      ? t("Activate Class", "Kích hoạt lớp")
                      : t("Restore Class", "Khôi phục lớp")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
