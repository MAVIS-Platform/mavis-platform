"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CoursePasskey } from "@/features/workspaces/course-access";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseOutline } from "./course-outline";

/**
 * Lecturer Curriculum Overview rendered on Tab 1 (`Overview & Setup`) and `/roadmap`.
 * Individual Labs are managed inside Lab Creation -> Lab Library.
 */
export function LecturerCurriculumManager({
  workspaceId,
  active = true,
  editable = false,
}: {
  workspaceId: string;
  active?: boolean | undefined;
  editable?: boolean;
}) {
  const { t } = useLocale();
  const workspaces = useApiQuery("workspaces", {});
  const updateWorkspace = useApiMutation("updateWorkspace");
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);

  const handleSwitchToDraft = () => {
    if (!workspace?.name || updateWorkspace.isPending) return;
    if (
      !window.confirm(
        t(
          "Switch this class back to Draft (Inactive) to edit modules and content?",
          "Chuyển lớp học về chế độ Nháp (Chưa hoạt động) để chỉnh sửa chương và nội dung?",
        ),
      )
    ) {
      return;
    }
    updateWorkspace.mutate(
      {
        workspaceId,
        name: workspace.name,
        status: "INACTIVE",
      },
      {
        onSuccess: () => {
          toast.success(
            t("Switched class to Draft mode for editing.", "Đã chuyển lớp về chế độ Nháp để chỉnh sửa."),
          );
        },
        onError: (cause) => {
          toast.error(
            cause instanceof Error
              ? cause.message
              : t("Could not switch class to Draft.", "Không thể chuyển lớp về chế độ Nháp."),
          );
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      {/* Active Class Passkeys: rendered when class is active */}
      {active && <CoursePasskey workspaceId={workspaceId} />}
      {active && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-900 dark:border-amber-700/40 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <span>
            {t(
              "Course is currently Active (read-only) to protect student learning progress.",
              "Khóa học đang ở trạng thái Đang hoạt động (chỉ đọc) để bảo vệ tiến độ sinh viên.",
            )}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!workspace?.name || updateWorkspace.isPending}
            onClick={handleSwitchToDraft}
          >
            {updateWorkspace.isPending
              ? t("Switching…", "Đang chuyển…")
              : t("Switch to Draft to edit", "Chuyển về Nháp để sửa")}
          </Button>
        </div>
      )}
      <CourseOutline
        workspaceId={workspaceId}
        canManage={editable}
        active={active}
        lecturerPreview={active}
      />
    </div>
  );
}
