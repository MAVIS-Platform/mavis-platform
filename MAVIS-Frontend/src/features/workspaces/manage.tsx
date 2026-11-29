"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { useApiMutation, useSession } from "@/hooks/use-api";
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
import { toast } from "sonner";
import { useLocale } from "@/lib/i18n/locale-context";

export function CreateWorkspace({ onClose }: { onClose?: () => void } = {}) {
  const session = useSession(),
    create = useApiMutation("createWorkspace");
  const { t } = useLocale();
  const [code, setCode] = useState(""),
    [name, setName] = useState(""),
    [description, setDescription] = useState("");
  if (!["lecturer", "admin"].includes(session.data?.user?.role ?? "")) return null;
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
            create.mutate(
              {
                code: code.trim(),
                name: name.trim(),
                ...(description.trim() ? { description: description.trim() } : {}),
              },
              {
                onSuccess: () => {
                  setCode("");
                  setName("");
                  setDescription("");
                  onClose?.();
                },
              },
            );
          }}
        >
          <FormField label={t("Class code", "Mã lớp")}>
            {(props) => (
              <Input
                {...props}
                autoFocus
                aria-label="Workspace code"
                required
                maxLength={50}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
          </FormField>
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
            <Button type="submit" disabled={create.isPending || !code.trim() || !name.trim()}>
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
  const router = useRouter();
  const session = useSession(),
    add = useApiMutation("addWorkspaceMember"),
    remove = useApiMutation("removeWorkspaceMember"),
    archive = useApiMutation("archiveWorkspace"),
    removeWorkspace = useApiMutation("deleteWorkspace"),
    update = useApiMutation("updateWorkspace");
  const batch = useApiMutation("batchWorkspaceMembers");
  const [emails, setEmails] = useState("");
  const [description, setDescription] = useState(workspace.description ?? "");
  const [email, setEmail] = useState(""),
    [name, setName] = useState(workspace.name),
    [memberRole, setMemberRole] = useState<"STUDENT" | "LECTURER">("STUDENT");
  const [lifecycleAction, setLifecycleAction] = useState<"archive" | "restore" | "deactivate" | "delete" | null>(null);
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
      {showOverview && (
        <section className="rounded-xl border border-destructive/40 bg-destructive/5 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-semibold text-destructive">
                <Trash2 className="size-4" aria-hidden="true" />
                {t("Delete class permanently", "Xóa vĩnh viễn lớp học")}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(
                  "Permanently delete this class along with all curriculum modules, lessons, Quizzes, Labs, repositories, and submissions. This action cannot be undone.",
                  "Xóa hoàn toàn lớp này cùng toàn bộ chương trình học, bài giảng, Quiz, Lab, Repo và bài nộp. Hành động này không thể hoàn tác.",
                )}
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              className="shrink-0"
              disabled={removeWorkspace.isPending}
              onClick={() => setLifecycleAction("delete")}
            >
              <Trash2 className="mr-2 size-4" aria-hidden="true" />
              {t("Delete class", "Xóa lớp")}
            </Button>
          </div>
        </section>
      )}
      {[add.error, remove.error, archive.error, update.error, removeWorkspace.error].filter(Boolean).map((e, i) => (
        <ErrorState key={i} error={e} />
      ))}
      <Dialog
        open={lifecycleAction !== null}
        onOpenChange={(open) => !open && setLifecycleAction(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {lifecycleAction === "delete"
                ? t("Delete this class permanently?", "Xóa vĩnh viễn lớp học này?")
                : lifecycleAction === "archive"
                  ? t("Archive this class?", "Lưu trữ lớp học này?")
                  : lifecycleAction === "deactivate"
                    ? t("Switch this class to Inactive?", "Chuyển lớp về Chưa hoạt động?")
                    : t("Restore this class?", "Khôi phục lớp học này?")}
            </DialogTitle>
            <DialogDescription>
              {lifecycleAction === "delete"
                ? t(
                    "This class and all related curriculum, Labs, repositories, and student submissions will be permanently deleted and cannot be recovered.",
                    "Lớp học này cùng toàn bộ chương trình, Lab, Repo và bài nộp của sinh viên sẽ bị xóa vĩnh viễn và không thể khôi phục.",
                  )
                : lifecycleAction === "archive"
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
          {lifecycleAction === "delete" && removeWorkspace.error && (
            <ErrorState error={removeWorkspace.error} />
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setLifecycleAction(null)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              variant={lifecycleAction === "archive" || lifecycleAction === "delete" ? "destructive" : "default"}
              disabled={archive.isPending || update.isPending || removeWorkspace.isPending}
              onClick={() => {
                if (lifecycleAction === "delete") {
                  removeWorkspace.mutate(
                    { workspaceId: workspace.id },
                    {
                      onSuccess: () => {
                        setLifecycleAction(null);
                        toast.success(t("Class deleted permanently.", "Đã xóa vĩnh viễn lớp học."));
                        router.push("/workspaces");
                      },
                      onError: (cause) => {
                        toast.error(
                          cause instanceof Error
                            ? cause.message
                            : t("Could not delete this class.", "Không thể xóa lớp học này."),
                        );
                      },
                    },
                  );
                  return;
                }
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
              {archive.isPending || update.isPending || removeWorkspace.isPending
                ? t("Updating…", "Đang cập nhật…")
                : lifecycleAction === "delete"
                  ? t("Delete class permanently", "Xóa vĩnh viễn lớp")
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
