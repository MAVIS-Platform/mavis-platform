"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useApiMutation } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import type { Response } from "@/lib/api/contracts";
import { useCourseAuthoring, useCourseSetup } from "@/features/workspaces/course-access";

export function LecturerSetupSidebar({
  workspace,
  canEdit,
}: {
  workspace: Response<"workspaces">[number];
  canEdit: boolean;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const setup = useCourseSetup(workspace.id);
  const course = useCourseAuthoring(workspace.id, true);
  const updateWorkspace = useApiMutation("updateWorkspace");
  const deleteWorkspace = useApiMutation("deleteWorkspace");

  const [name, setName] = useState(workspace.name);
  const [description, setDescription] = useState(workspace.description ?? "");

  useEffect(() => {
    setName(workspace.name);
    setDescription(workspace.description ?? "");
  }, [workspace.id, workspace.name, workspace.description]);

  const modules = course.data?.modules ?? [];
  const hasRepo = Boolean(setup.data?.reference?.modelId);
  const hasModules = modules.length > 0;
  const allModulesHaveItems = hasModules && modules.every((mod) => mod.items.length > 0);
  const isPublished = workspace.status === "ACTIVE";
  const formLocked = !canEdit || workspace.status === "ARCHIVED" || updateWorkspace.isPending;

  const steps = [
    {
      done: hasRepo,
      label: t(
        "Attach & analyze a sample Repository (C1–C3 & Studio)",
        "Gắn và phân tích Repository mẫu (C1–C3 & Studio)",
      ),
    },
    {
      done: hasModules,
      label: t("Create at least 1 Module", "Tạo ít nhất 1 Chương (Module)"),
    },
    {
      done: allModulesHaveItems,
      label: t(
        "Add a Lesson, Quiz, or Lab into each Module",
        "Thêm Bài học, Quiz hoặc Lab vào từng Chương",
      ),
    },
    {
      done: isPublished,
      label: t(
        "Publish the course and share the Passkey with students",
        "Công bố khóa học và gửi mã Passkey cho sinh viên",
      ),
    },
  ];

  const handleSaveInfo = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || formLocked) return;
    updateWorkspace.mutate(
      {
        workspaceId: workspace.id,
        name: trimmedName,
        description: description.trim(),
      },
      {
        onSuccess: () => {
          toast.success(t("Class details updated.", "Đã cập nhật thông tin lớp học."));
        },
        onError: (cause) => {
          toast.error(
            cause instanceof Error
              ? cause.message
              : t("Could not update class details.", "Không thể cập nhật thông tin lớp học."),
          );
        },
      },
    );
  };

  const handleDeleteClass = () => {
    if (
      !window.confirm(
        t(
          `Permanently delete "${workspace.name}" and all related courses, Quizzes, Labs, Repositories, and student submissions?`,
          `Xóa vĩnh viễn lớp "${workspace.name}" cùng toàn bộ chương trình học, Quiz, Lab, Repo và bài nộp liên quan?`,
        ),
      )
    ) {
      return;
    }
    deleteWorkspace.mutate(
      { workspaceId: workspace.id },
      {
        onSuccess: () => {
          toast.success(
            t("Class permanently deleted.", "Đã xóa cứng lớp học khỏi hệ thống."),
          );
          router.push("/workspaces");
        },
        onError: (cause) => {
          toast.error(
            cause instanceof Error
              ? cause.message
              : t("Could not delete this class.", "Không thể xóa cứng lớp học này."),
          );
        },
      },
    );
  };

  const mutationError = updateWorkspace.error ?? deleteWorkspace.error;

  return (
    <aside
      aria-label={t("Class setup and settings", "Tiến độ thiết lập và quản lý lớp")}
      className="space-y-4"
    >
      <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
        <h3 className="text-[15px] font-bold text-foreground">
          {t("Class setup progress", "Tiến độ thiết lập lớp")}
        </h3>
        <ul className="mt-3 space-y-2.5">
          {steps.map((step, index) => (
            <li
              key={index}
              className={`flex items-start gap-2.5 text-[13px] leading-snug ${
                step.done ? "font-medium text-foreground" : "text-muted-foreground"
              }`}
            >
              <span
                className={`mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full border text-[11px] font-bold ${
                  step.done
                    ? "border-[#0F5C54] bg-[#0F5C54] text-white"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {step.done ? <Check className="size-3 stroke-[2.5]" aria-hidden="true" /> : index + 1}
              </span>
              <span>{step.label}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
        <h3 className="text-[15px] font-bold text-foreground">
          {t("Class info & CRUD", "Thông tin & CRUD lớp học")}
        </h3>
        <form onSubmit={handleSaveInfo} className="mt-3 space-y-3">
          <label className="block space-y-1.5 text-[13px] font-semibold text-foreground">
            <span>{t("Class name", "Tên lớp")}</span>
            <Input
              required
              maxLength={255}
              disabled={formLocked}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block space-y-1.5 text-[13px] font-semibold text-foreground">
            <span>{t("Class description", "Mô tả lớp")}</span>
            <Textarea
              rows={3}
              maxLength={5000}
              disabled={formLocked}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={formLocked || !name.trim()}
          >
            {updateWorkspace.isPending
              ? t("Saving…", "Đang lưu…")
              : t("Save class details", "Lưu thông tin lớp")}
          </Button>
        </form>

        <hr className="my-4 border-border" />

        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-destructive">
            {t("Delete class permanently", "Xóa vĩnh viễn lớp học")}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              "Hard-delete this class along with all modules, lessons, Quizzes, Labs, Repositories, and student data.",
              "Xóa cứng lớp này cùng toàn bộ chương, bài học, Quiz, Lab, Repo và dữ liệu liên quan.",
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            className="w-full"
            disabled={deleteWorkspace.isPending}
            onClick={handleDeleteClass}
          >
            <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
            {deleteWorkspace.isPending
              ? t("Deleting class…", "Đang xóa lớp…")
              : t("Hard-delete this class", "Xóa cứng lớp này")}
          </Button>
        </div>

        {mutationError && (
          <p role="alert" className="mt-3 text-xs font-medium text-destructive">
            {mutationError instanceof Error
              ? mutationError.message
              : t("Operation failed.", "Thao tác thất bại.")}
          </p>
        )}
      </section>
    </aside>
  );
}
