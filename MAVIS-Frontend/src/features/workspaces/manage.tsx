"use client";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Dices } from "lucide-react";
import { useApiMutation, useSession } from "@/hooks/use-api";
import { generateStructuredPasskey } from "./course-access";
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
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/lib/i18n/locale-context";

export function CreateWorkspace({ onClose }: { onClose?: () => void } = {}) {
  const session = useSession(),
    create = useApiMutation("createWorkspace");
  const { t } = useLocale();
  const [code, setCode] = useState(""),
    [passkey, setPasskey] = useState(""),
    [passkeyEdited, setPasskeyEdited] = useState(false),
    [name, setName] = useState(""),
    [description, setDescription] = useState("");
  if (!["lecturer", "admin"].includes(session.data?.user?.role ?? "")) return null;
  const trimmedPasskey = passkey.trim();
  const passkeyInvalid = trimmedPasskey.length > 0 && !/^[A-Za-z0-9_-]{4,32}$/.test(trimmedPasskey);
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
            if (passkeyInvalid) return;
            create.mutate(
              {
                code: code.trim(),
                ...(trimmedPasskey ? { passkey: trimmedPasskey } : {}),
                name: name.trim(),
                ...(description.trim() ? { description: description.trim() } : {}),
              },
              {
                onSuccess: () => {
                  setCode("");
                  setPasskey("");
                  setPasskeyEdited(false);
                  setName("");
                  setDescription("");
                  onClose?.();
                },
              },
            );
          }}
        >
          <FormField
            label={t("Class code", "Mã lớp")}
            hint={t("Short class identifier (e.g. SWD392-SE1801).", "Mã định danh lớp học (VD: SWD392-SE1801).")}
          >
            {(props) => (
              <Input
                {...props}
                autoFocus
                aria-label="Workspace code"
                required
                maxLength={50}
                value={code}
                onChange={(e) => {
                  const nextCode = e.target.value;
                  setCode(nextCode);
                  if (!passkeyEdited) {
                    const candidate = nextCode.trim();
                    if (/^[A-Za-z0-9_-]{4,32}$/.test(candidate)) {
                      setPasskey(candidate);
                    } else if (!candidate) {
                      setPasskey("");
                    }
                  }
                }}
              />
            )}
          </FormField>
          <FormField
            label={t("Class join code (Passkey)", "Mã tham gia lớp (Passkey)")}
            hint={t(
              "4–32 characters (letters, digits, - or _). Students enter this code when joining the class.",
              "Từ 4–32 ký tự (chữ cái, số, - hoặc _). Sinh viên nhập mã này để vào lớp.",
            )}
          >
            {(props) => (
              <div className="flex flex-wrap gap-2">
                <Input
                  {...props}
                  aria-label="Class passkey"
                  className="min-w-0 flex-1 font-mono tracking-wider"
                  placeholder={t("e.g. SWD392-SE1801", "VD: SWD392-SE1801")}
                  maxLength={32}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={passkeyInvalid || undefined}
                  value={passkey}
                  onChange={(e) => {
                    setPasskey(e.target.value.replace(/\s+/g, "").slice(0, 32));
                    setPasskeyEdited(true);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setPasskey(generateStructuredPasskey());
                    setPasskeyEdited(true);
                  }}
                >
                  <Dices className="mr-1.5 size-4" aria-hidden="true" />
                  {t("Generate random", "Tạo mã ngẫu nhiên")}
                </Button>
              </div>
            )}
          </FormField>
          {passkeyInvalid && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {t(
                "Passkey must be 4–32 characters using only letters, numbers, hyphens (-), or underscores (_).",
                "Mã Passkey phải gồm 4–32 ký tự và chỉ chứa chữ cái, chữ số, dấu gạch ngang (-) hoặc gạch dưới (_).",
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
            <Button type="submit" disabled={create.isPending || !code.trim() || !name.trim() || passkeyInvalid}>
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
  onSaved,
}: {
  workspace: import("@/lib/api/contracts").Response<"workspaces">[number];
  mode?: "overview" | "members" | "all";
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
  const [lifecycleAction, setLifecycleAction] = useState<"archive" | "restore" | "deactivate" | null>(null);
  const archived = workspace.status === "ARCHIVED";
  const activeClass = workspace.status === "ACTIVE";
  useEffect(() => {
    setName(workspace.name);
    setDescription(workspace.description ?? "");
  }, [workspace.description, workspace.name]);
  if (workspace.myRole !== "LECTURER" && session.data?.user?.role !== "admin") return null;
  const showOverview = mode === "overview" || mode === "all";
  const showMembers = mode === "members" || mode === "all";
  return (
    <div className="space-y-3 mt-4">
      {showOverview && (
        <>
          <form
            className="space-y-4"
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
        </>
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
      {showOverview && activeClass && (
        <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-semibold">
                {t("Switch to Inactive (Edit mode)", "Chuyển về Chưa hoạt động (Chế độ chỉnh sửa)")}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(
                  "Temporarily pause student access so you can edit Labs, Studio exercises, Quizzes, or Course modules, then publish again.",
                  "Tạm dừng truy cập sinh viên để chỉnh sửa Lab, bài tập Studio, Quiz hoặc các chương, sau đó công bố lại.",
                )}
              </p>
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
      {showOverview && !archived && (
        <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-semibold">
                <Archive className="size-4 text-amber-600" aria-hidden="true" />
                {t("Archive class", "Lưu trữ lớp học")}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(
                  "Move a completed class out of the active workspace list. Its content and history are preserved, and you can restore it later.",
                  "Đưa lớp đã kết thúc khỏi danh sách đang sử dụng. Nội dung và lịch sử vẫn được giữ nguyên, và bạn có thể khôi phục sau.",
                )}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 border-amber-500/50 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
              disabled={archive.isPending}
              onClick={() => setLifecycleAction("archive")}
            >
              <Archive className="mr-2 size-4" aria-hidden="true" />
              {t("Archive class", "Lưu trữ lớp")}
            </Button>
          </div>
        </section>
      )}
      {showOverview && archived && (
        <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 font-semibold">
                <Archive className="size-4 text-sky-600" aria-hidden="true" />
                {t("This class is archived", "Lớp học đang được lưu trữ")}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(
                  "Restore it as Inactive to review and update the content before making it available to students again.",
                  "Khôi phục lớp về trạng thái Chưa hoạt động để kiểm tra và cập nhật nội dung trước khi mở lại cho sinh viên.",
                )}
              </p>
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
        onOpenChange={(open) => !open && setLifecycleAction(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {lifecycleAction === "archive"
                ? t("Archive this class?", "Lưu trữ lớp học này?")
                : lifecycleAction === "deactivate"
                  ? t("Switch this class to Inactive?", "Chuyển lớp về Chưa hoạt động?")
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
                  : t(
                      "The class will return as Inactive. Students will remain unable to access it until you review the content and activate it.",
                      "Lớp sẽ trở về trạng thái Chưa hoạt động. Sinh viên vẫn chưa thể truy cập cho đến khi bạn kiểm tra nội dung và kích hoạt lớp.",
                    )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setLifecycleAction(null)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              variant={lifecycleAction === "archive" ? "destructive" : "default"}
              disabled={archive.isPending || update.isPending}
              onClick={() => {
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
                update.mutate(
                  { workspaceId: workspace.id, name: workspace.name, status: "INACTIVE" },
                  {
                    onSuccess: () => {
                      setLifecycleAction(null);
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
                    ? t("Switch to Inactive", "Chuyển về Chưa hoạt động")
                    : t("Restore as Inactive", "Khôi phục về Chưa hoạt động")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
