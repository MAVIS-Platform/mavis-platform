"use client";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore } from "lucide-react";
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
import { useLocale } from "@/lib/i18n/locale-context";

function createInternalWorkspaceCode() {
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `course-${id}`.slice(0, 50);
}

export function CreateWorkspace({ onClose }: { onClose?: () => void } = {}) {
  const session = useSession(),
    create = useApiMutation("createWorkspace");
  const { t } = useLocale();
  const [classCode, setClassCode] = useState(""),
    [name, setName] = useState(""),
    [description, setDescription] = useState("");
  if (!["lecturer", "admin"].includes(session.data?.user?.role ?? "")) return null;
  const trimmedClassCode = classCode.trim();
  const classCodeInvalid = trimmedClassCode.length > 0 && !/^[A-Za-z0-9_-]{4,32}$/.test(trimmedClassCode);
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
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmedClassCode || classCodeInvalid) return;
            create.mutate(
              {
                code: createInternalWorkspaceCode(),
                passkey: trimmedClassCode,
                name: name.trim(),
                ...(description.trim() ? { description: description.trim() } : {}),
              },
              {
                onSuccess: () => {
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
              "4–32 characters (letters, digits, - or _). Students enter this code when joining the class.",
              "Từ 4–32 ký tự (chữ cái, số, - hoặc _). Sinh viên nhập mã này để vào lớp.",
            )}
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
                  aria-invalid={classCodeInvalid || undefined}
                  value={classCode}
                  onChange={(e) => {
                    setClassCode(e.target.value.replace(/\s+/g, "").slice(0, 32));
                  }}
                />
              </div>
            )}
          </FormField>
          {classCodeInvalid && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {t(
                "Class code must be 4–32 characters using only letters, numbers, hyphens (-), or underscores (_).",
                "Mã lớp phải gồm 4–32 ký tự và chỉ chứa chữ cái, chữ số, dấu gạch ngang (-) hoặc gạch dưới (_).",
              )}
            </p>
          )}
          <FormField label={t("Class name", "Tên lớp học")}>
            {(props) => (
              <Input
                {...props}
                aria-label="Workspace name"
                required
                maxLength={255}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t("Description", "Mô tả")}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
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
            <Button type="submit" disabled={create.isPending || !name.trim() || !trimmedClassCode || classCodeInvalid}>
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
    add = useApiMutation("addWorkspaceMember"),
    remove = useApiMutation("removeWorkspaceMember"),
    archive = useApiMutation("archiveWorkspace"),
    update = useApiMutation("updateWorkspace");
  const batch = useApiMutation("batchWorkspaceMembers");
  const [emails, setEmails] = useState("");
  const [description, setDescription] = useState(workspace.description ?? "");
  const [email, setEmail] = useState(""),
    [name, setName] = useState(workspace.name),
    [memberRole, setMemberRole] = useState<"STUDENT" | "LECTURER">("STUDENT");
  const [lifecycleAction, setLifecycleAction] = useState<"activate" | "archive" | "restore" | "deactivate" | null>(null);
  const [activationIssue, setActivationIssue] = useState<string | null>(null);
  const [pauseReason, setPauseReason] = useState("");
  const [pauseResumeAt, setPauseResumeAt] = useState("");
  const [pauseNote, setPauseNote] = useState("");
  const [pauseIssue, setPauseIssue] = useState<string | null>(null);
  const archived = workspace.status === "ARCHIVED";
  const activeClass = workspace.status === "ACTIVE";
  const inactiveClass = workspace.status === "INACTIVE";
  useEffect(() => {
    setName(workspace.name);
    setDescription(workspace.description ?? "");
  }, [workspace.description, workspace.name]);
  if (workspace.myRole !== "LECTURER" && session.data?.user?.role !== "admin") return null;
  const showOverview = mode === "overview" || mode === "all";
  const showMembers = mode === "members" || mode === "all";
  const showDetails = showOverview && section !== "lifecycle";
  const showLifecycle = showOverview && section !== "details";
  return (
    <div className="space-y-3 mt-4">
      {showDetails && (
        <section className="rounded-2xl border bg-card p-5 shadow-xs">
          <h2 className="text-base font-semibold">{t("Class details", "Thông tin lớp học")}</h2>
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate(
                { workspaceId: workspace.id, name, description },
                { onSuccess: () => onSaved?.() },
              );
            }}
          >
            <FormField label="Workspace name">
              {(props) => (
                <Input
                  {...props}
                  aria-label="Workspace name"
                  required
                  maxLength={255}
                  value={name}
                  disabled={archived}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Class description">
              {(props) => (
                <Textarea
                  {...props}
                  value={description}
                  disabled={archived}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={5000}
                />
              )}
            </FormField>
            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={update.isPending || archived}
                title="Rename and save class settings"
              >
                {update.isPending ? "Saving..." : "Save class settings"}
              </Button>
            </div>
          </form>
        </section>
      )}
      {showMembers && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate(
                { workspaceId: workspace.id, email, memberRole },
                { onSuccess: () => setEmail("") },
              );
            }}
            className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]"
          >
            <FormField label="Registered member email">
              {(props) => (
                <Input
                  {...props}
                  aria-label="Registered member email"
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}
            </FormField>
            <SelectField
              label="Class role"
              value={memberRole}
              onChange={(value) => setMemberRole(value as "STUDENT" | "LECTURER")}
              options={[
                { value: "STUDENT", label: "Student" },
                { value: "LECTURER", label: "Lecturer" },
              ]}
            />
            <Button disabled={add.isPending || workspace.status === "ARCHIVED"}>Add member</Button>
          </form>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">Add students in bulk</summary>
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                batch.mutate({
                  workspaceId: workspace.id,
                  emails: [...new Set(emails.split(/[\s,;]+/).filter(Boolean))],
                });
              }}
            >
              <Textarea
                aria-label="Student email list"
                placeholder="One registered email per line"
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
                required
              />
              <Button disabled={batch.isPending || workspace.status === "ARCHIVED"}>
                Add students
              </Button>
              {batch.data && (
                <div role="status" className="text-sm">
                  Added: {batch.data.addedCount}
                  <br />
                  Already members: {batch.data.alreadyMemberEmails.join(", ") || "none"}
                  <br />
                  Accounts not found: {batch.data.notFoundEmails.join(", ") || "none"}
                </div>
              )}
              {batch.error && <ErrorState error={batch.error} />}
            </form>
          </details>
        </>
      )}
      {showLifecycle && activeClass && (
        <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{t("Class status", "Trạng thái lớp học")}</h2>
            <span className="rounded-full border border-sky-500/30 bg-background/70 px-2.5 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
              {t("Active", "Đang hoạt động")}
            </span>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-semibold">
                {t("Switch to Inactive (Edit mode)", "Chuyển về Chưa hoạt động (Chế độ chỉnh sửa)")}
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 border-sky-500/50 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300"
              disabled={update.isPending}
              onClick={() => setLifecycleAction("deactivate")}
            >
              {t("Switch to Inactive", "Chuyển sang Chưa hoạt động")}
            </Button>
          </div>
        </section>
      )}
      {showLifecycle && inactiveClass && (
        <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{t("Class status", "Trạng thái lớp học")}</h2>
            <span className="rounded-full border border-emerald-500/30 bg-background/70 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {t("Inactive", "Chưa hoạt động")}
            </span>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-semibold">{t("Activate class", "Kích hoạt lớp học")}</div>
            </div>
            <Button type="button" className="shrink-0" disabled={update.isPending} onClick={() => setLifecycleAction("activate")}>
              {t("Activate class", "Kích hoạt lớp")}
            </Button>
          </div>
        </section>
      )}
      {activationIssue && <p role="alert" className="text-sm text-destructive">{activationIssue}</p>}
      {showLifecycle && !archived && (
        <section className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
          <h2 className="mb-3 text-base font-semibold text-destructive">{t("Danger zone", "Vùng thao tác nguy hiểm")}</h2>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-semibold">
                <Archive className="size-4 text-destructive" aria-hidden="true" />
                {t("Archive class", "Lưu trữ lớp học")}
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 border-destructive/50 text-destructive hover:bg-destructive/10"
              disabled={archive.isPending}
              onClick={() => setLifecycleAction("archive")}
            >
              <Archive className="mr-2 size-4" aria-hidden="true" />
              {t("Archive class", "Lưu trữ lớp")}
            </Button>
          </div>
        </section>
      )}
      {showLifecycle && archived && (
        <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4">
          <h2 className="mb-3 text-base font-semibold">{t("Class status", "Trạng thái lớp học")}</h2>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 font-semibold">
                <Archive className="size-4 text-sky-600" aria-hidden="true" />
                {t("This class is archived", "Lớp học đang được lưu trữ")}
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              disabled={update.isPending}
              onClick={() => setLifecycleAction("restore")}
            >
              <ArchiveRestore className="mr-2 size-4" aria-hidden="true" />
              {t("Restore class", "Khôi phục lớp")}
            </Button>
          </div>
        </section>
      )}
      {[add.error, remove.error, archive.error, update.error].filter(Boolean).map((e, i) => (
        <ErrorState key={i} error={e} />
      ))}
      <Dialog
        open={lifecycleAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setLifecycleAction(null);
            setPauseIssue(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {lifecycleAction === "archive"
                ? t("Archive this class?", "Lưu trữ lớp học này?")
                : lifecycleAction === "deactivate"
                  ? t("Pause this class?", "Tạm ngưng lớp học này?")
                  : lifecycleAction === "activate"
                    ? t("Activate this class?", "Kích hoạt lớp học này?")
                  : t("Restore this class?", "Khôi phục lớp học này?")}
            </DialogTitle>
            <DialogDescription>
              {lifecycleAction === "archive"
                ? t(
                    "Students will no longer be able to access this class. Course content, members, grades, and submission history will not be deleted.",
                    "Sinh viên sẽ không thể truy cập lớp học này. Nội dung, thành viên, điểm số và lịch sử bài nộp sẽ không bị xóa.",
                  )
                : lifecycleAction === "deactivate"
                  ? t(
                      "Editing for Labs, Studio exercises, and Course Builder will be unlocked. Existing student progress and submissions are preserved until you activate the class again.",
                      "Mở khóa chỉnh sửa Lab, bài tập Studio và Khung khóa học. Tiến độ và bài nộp hiện có của sinh viên vẫn được giữ nguyên cho tới khi bạn kích hoạt lại.",
                    )
                  : lifecycleAction === "activate"
                    ? t(
                        "The latest course draft will be published for students after its content is validated.",
                        "Bản nháp khóa học mới nhất sẽ được công bố cho sinh viên sau khi nội dung được kiểm tra.",
                      )
                    : t(
                      "The class will return as Inactive. Students will remain unable to access it until you review the content and activate it.",
                      "Lớp sẽ trở về trạng thái Chưa hoạt động. Sinh viên vẫn chưa thể truy cập cho đến khi bạn kiểm tra nội dung và kích hoạt lớp.",
                    )}
            </DialogDescription>
          </DialogHeader>
          {lifecycleAction === "deactivate" && (
            <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
              <div>
                <p className="text-sm font-semibold">{t("Pause details", "Thông tin tạm ngưng")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("Students receive the reason and expected reopening time.", "Sinh viên sẽ nhận được lý do và thời điểm dự kiến mở lại.")}
                </p>
              </div>
              <FormField label={t("Inactivation Reason", "Lý do chuyển sang chưa hoạt động")}>
                {(props) => (
                  <Textarea
                    {...props}
                    required
                    maxLength={500}
                    value={pauseReason}
                    placeholder={t("e.g. Updating the Studio Lab instructions", "Ví dụ: Đang cập nhật hướng dẫn Studio Lab")}
                    onChange={(event) => setPauseReason(event.target.value)}
                  />
                )}
              </FormField>
              <FormField
                label={t("Expected Time", "Thời điểm dự kiến mở lại")}
                hint={t("Choose the planned date and time the class will reopen.", "Chọn ngày và giờ dự kiến lớp sẽ mở lại.")}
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
              <FormField label={t("Message for students (optional)", "Thông báo cho sinh viên (tùy chọn)")}>
                {(props) => (
                  <Textarea
                    {...props}
                    maxLength={5000}
                    value={pauseNote}
                    placeholder={t("Add an optional message for enrolled students", "Thêm thông báo tùy chọn cho sinh viên trong lớp")}
                    onChange={(event) => setPauseNote(event.target.value)}
                  />
                )}
              </FormField>
              {pauseIssue && <p role="alert" className="text-sm text-destructive">{pauseIssue}</p>}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => { setLifecycleAction(null); setPauseIssue(null); }}>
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
                  const course = await api<AuthoringCourse>(`workspaces/${workspace.id}/course`).catch(() => null);
                  const incomplete = !course || course.modules.length === 0 || course.modules.some((module) => module.items.length === 0);
                  if (incomplete) {
                    setLifecycleAction(null);
                    setActivationIssue(t("Complete the Course content and place at least one item in every Module before activation.", "Hãy hoàn tất nội dung và xếp ít nhất một nội dung vào mỗi Module trước khi kích hoạt."));
                    return;
                  }
                }
                if (lifecycleAction === "deactivate") {
                  const expectedResume = pauseResumeAt ? new Date(pauseResumeAt) : null;
                  if (!pauseReason.trim() || !expectedResume || Number.isNaN(expectedResume.getTime()) || expectedResume <= new Date()) {
                    setPauseIssue(t("Enter a reason and a future expected resume time.", "Hãy nhập lý do và thời điểm dự kiến mở lại trong tương lai."));
                    return;
                  }
                }
                update.mutate(
                  {
                    workspaceId: workspace.id,
                    name: workspace.name,
                    status: lifecycleAction === "activate" ? "ACTIVE" : "INACTIVE",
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
                      ? t("Pause Class", "Tạm ngưng lớp")
                      : lifecycleAction === "activate"
                        ? t("Activate class", "Kích hoạt lớp")
                      : t("Restore as Inactive", "Khôi phục về Chưa hoạt động")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
