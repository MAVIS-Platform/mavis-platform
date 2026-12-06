"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, Plus, Search, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/forms";
import { DetailPanel } from "@/components/shared/data";
import { Input } from "@/components/ui/input";
import { ErrorState, RequestState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery, usePermission, useSelection } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { isDeadlinePassed } from "@/features/submissions/submission-readiness";
import { useCourseAuthoring, useCourseRoadmap, useCourseSetup } from "@/features/workspaces/course-access";
import { CourseWorkspaceShell } from "@/features/courses/course-workspace-shell";
import { AssignmentInstructions } from "./assignment-instructions";
import { AssignmentSourceDetails } from "./source-picker";
import { resolveLabTier, type Assignment } from "./requirements";
import { lecturerCourseAccess } from "@/features/lecturer/application/course-access-policy";

function formatOptionalDate(value: string | undefined): string | null {
  if (!value || value === "No deadline") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function formatDeadline(value: string | undefined) {
  return formatOptionalDate(value) ?? "No deadline";
}

export function Assignments({ embedded = false }: { embedded?: boolean } = {}) {
  const canManage = usePermission("workspace:manage");
  return canManage ? <LecturerAssignments embedded={embedded} /> : <StudentAssignments />;
}

function courseItemTypeForLab(lab: Assignment): "STATIC_LAB" | "IMPACT_LAB" | "RUNTIME_LAB" {
  const tier = resolveLabTier(lab);
  if (tier === "THEORY_ONLY") return "STATIC_LAB";
  return tier === "THEORY_QUIZ_STUDIO" ? "RUNTIME_LAB" : "IMPACT_LAB";
}

function LecturerAssignments({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useLocale();
  const params = useSearchParams();
  const selection = useSelection();
  const workspaceId = params?.get("workspace") || selection.workspaceId;
  const workspacesQuery = useApiQuery("workspaces", {});
  const workspace = workspacesQuery.data?.find((item) => item.id === workspaceId);
  const courseAccess = lecturerCourseAccess(workspace?.status);
  const query = useApiQuery("assignments", { workspaceId }, { enabled: Boolean(workspaceId) });
  const setup = useCourseSetup(workspaceId);
  const course = useCourseAuthoring(workspaceId, Boolean(workspaceId));
  const remove = useApiMutation("deleteAssignment");
  const [search, setSearch] = useState("");
  const [labToAttach, setLabToAttach] = useState<Assignment | null>(null);
  const [targetModuleId, setTargetModuleId] = useState("");
  const [labToRemove, setLabToRemove] = useState<Assignment | null>(null);
  const labs = query.data ?? [];

  const rows = useMemo(() => {
    return labs.map((lab) => {
      const setupLab = setup.data?.labs.find((item) => item.assignmentId === lab.id) ?? null;
      const sourceReady = Boolean(lab.referenceSource?.modelId);
      const quizPublished = Boolean(setupLab?.quizPublished && (setupLab?.quizVersion ?? 0) > 0);
      const studioReady = Boolean(setupLab?.topologyFrozen || setupLab?.studioReady);
      return { lab, setupLab, sourceReady, quizPublished, studioReady };
    });
  }, [labs, setup.data?.labs]);

  const visible = rows.filter((row) => {
    const term = search.trim().toLowerCase();
    return !term || row.lab.title.toLowerCase().includes(term);
  });
  const modules = course.data?.modules ?? [];
  const linkedItemCount = (labId: string) =>
    modules.reduce(
      (total, module) => total + module.items.filter((item) => item.assignmentId === labId).length,
      0,
    );

  if (!workspaceId) return null;

  const content = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">
          {t("All Labs", "Tất cả Lab")}
          <span className="ml-1.5 text-sm font-normal text-muted-foreground">{rows.length}</span>
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {rows.length > 0 && (
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                className="h-9 pl-8"
                value={search}
                placeholder={t("Search labs by title", "Tìm Lab theo tên")}
                aria-label={t("Search labs", "Tìm Lab")}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          )}
        </div>
      </div>

      <RequestState
        query={query}
        empty={!labs.length}
        emptyMessage={t(
          "No Labs in this library yet. Create the first Lab to start authoring.",
          "Kho chưa có Lab. Hãy tạo Lab đầu tiên để bắt đầu soạn.",
        )}
      >
        {visible.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-card p-6 text-sm text-muted-foreground">
            {t("No Labs match this search.", "Không có Lab nào khớp tìm kiếm.")}
          </p>
        ) : (
          <ul className="grid gap-3">
            {visible.map(({ lab, setupLab, sourceReady, quizPublished, studioReady }) => {
              const formattedDue = formatOptionalDate(lab.dueAt);
              const linkedItems = linkedItemCount(lab.id);
              return (
                <li
                  key={lab.id}
                  className="flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">{lab.title}</span>
                      {sourceReady && (
                        <Badge variant="outline" className="text-[11px]">
                          C1–C3
                        </Badge>
                      )}
                      {quizPublished && (
                        <Badge variant="outline" className="text-[11px]">
                          {t("Quiz", "Trắc nghiệm")} v{setupLab?.quizVersion}
                        </Badge>
                      )}
                      {studioReady && (
                        <Badge variant="outline" className="text-[11px]">
                          {t("Studio Live", "Thực hành Studio Live")}
                        </Badge>
                      )}
                      {!sourceReady && !quizPublished && !studioReady && (
                        <Badge variant="outline" className="text-[11px]">
                          {t("Theory Only", "Chỉ lý thuyết")}
                        </Badge>
                      )}
                    </div>
                    {formattedDue && (
                      <p className="text-xs text-muted-foreground">
                        {t("Due", "Hạn")}: {formattedDue}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {courseAccess.isEditable && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={course.isPending || course.addItem.isPending || linkedItems > 0}
                        onClick={() => {
                          setLabToAttach(lab);
                          setTargetModuleId(modules[0]?.id ?? "");
                        }}
                      >
                        <Plus className="mr-1 size-3.5" aria-hidden="true" />
                        {linkedItems > 0
                          ? t("In Class List", "Đã có trong danh sách lớp")
                          : t("Add to Class List", "Thêm vào danh sách lớp")}
                      </Button>
                    )}
                    {courseAccess.isEditable && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        disabled={remove.isPending}
                        onClick={() => setLabToRemove(lab)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span className="sr-only">{t("Delete", "Xóa")}</span>
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {remove.error && <ErrorState error={remove.error} />}
      </RequestState>

      <Dialog
        open={Boolean(labToAttach)}
        onOpenChange={(open) => {
          if (!course.addItem.isPending && !open) setLabToAttach(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Add Lab to class list", "Thêm Lab vào danh sách lớp")}</DialogTitle>
            <DialogDescription>
              {t(
                "Choose the course module where this Lab should appear.",
                "Chọn học phần của khóa học nơi Lab này sẽ xuất hiện.",
              )}
            </DialogDescription>
          </DialogHeader>
          {modules.length > 0 ? (
            <label className="block space-y-1.5 text-sm font-medium">
              <span>{t("Course module", "Học phần")}</span>
              <select
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={targetModuleId}
                onChange={(event) => setTargetModuleId(event.target.value)}
              >
                {modules.map((module) => (
                  <option key={module.id} value={module.id}>
                    {t("Module", "Học phần")} {module.position} · {module.title}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              {t(
                "Create a course module in Update Course before adding this Lab to the class list.",
                "Hãy tạo học phần trong Cập nhật khóa học trước khi thêm Lab vào danh sách lớp.",
              )}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={course.addItem.isPending}
              onClick={() => setLabToAttach(null)}
            >
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              disabled={!labToAttach || !targetModuleId || course.addItem.isPending}
              onClick={() => {
                if (!labToAttach || !targetModuleId) return;
                const description = labToAttach.instructions?.split("\n")[0]?.slice(0, 160);
                course.addItem.mutate(
                  {
                    moduleId: targetModuleId,
                    type: courseItemTypeForLab(labToAttach),
                    title: labToAttach.title,
                    ...(description ? { description } : {}),
                    required: true,
                    content: {},
                    assignmentId: labToAttach.id,
                  },
                  { onSuccess: () => setLabToAttach(null) },
                );
              }}
            >
              {course.addItem.isPending ? t("Adding…", "Đang thêm…") : t("Add to class list", "Thêm vào danh sách lớp")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(labToRemove)}
        onOpenChange={(open) => {
          if (!remove.isPending && !open) setLabToRemove(null);
        }}
        title={t("Remove Lab from Library?", "Gỡ Lab khỏi thư viện?")}
        description={
          labToRemove && linkedItemCount(labToRemove.id) > 0
            ? t(
                `This Lab is used in ${linkedItemCount(labToRemove.id)} class list item(s). Remove it from every class list before deleting it from the Library.`,
                `Lab này đang được dùng ở ${linkedItemCount(labToRemove.id)} mục trong danh sách lớp. Hãy gỡ Lab khỏi toàn bộ danh sách lớp trước khi xóa khỏi Thư viện.`,
              )
            : t(
                "Removing this Lab deletes its configured repository and Studio setup. This cannot be undone.",
                "Gỡ Lab này sẽ xóa cấu hình repository và Studio của Lab. Thao tác này không thể hoàn tác.",
              )
        }
        confirmDisabled={!labToRemove || linkedItemCount(labToRemove.id) > 0}
        pending={remove.isPending}
        onConfirm={() => {
          if (!labToRemove) return;
          remove.mutate(
            { workspaceId, assignmentId: labToRemove.id },
            { onSuccess: () => setLabToRemove(null) },
          );
        }}
        error={remove.error ? <ErrorState error={remove.error} /> : undefined}
      />
    </div>
  );

  return workspace && !embedded ? (
    <CourseWorkspaceShell workspace={workspace} active="assignments">
      {content}
    </CourseWorkspaceShell>
  ) : (
    content
  );
}

function StudentAssignments() {
  const { t } = useLocale();
  const { workspaceId } = useSelection();
  const params = useSearchParams();
  const requestedAssignmentId = params?.get("assignment") || "";
  const query = useApiQuery("assignments", { workspaceId }, { enabled: Boolean(workspaceId) });
  const roadmap = useCourseRoadmap(workspaceId);
  const assignments = useMemo(() => {
    const rows = [...(query.data ?? [])];
    if (!requestedAssignmentId) return rows;
    return rows.sort((left, right) =>
      left.id === requestedAssignmentId ? -1 : right.id === requestedAssignmentId ? 1 : 0,
    );
  }, [query.data, requestedAssignmentId]);

  useEffect(() => {
    if (!requestedAssignmentId || !query.data?.some((item) => item.id === requestedAssignmentId))
      return;
    document
      .getElementById(`assignment-${requestedAssignmentId}`)
      ?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [query.data, requestedAssignmentId]);

  if (!workspaceId) return null;

  return (
    <RequestState
      query={query}
      empty={!query.data?.length}
      emptyMessage={t(
        "Your lecturer has not published a Lab in this class yet.",
        "Giảng viên chưa công bố Lab nào trong lớp này.",
      )}
    >
      <div className="space-y-4">
        {assignments.map((assignment) => {
          const published = roadmap.data?.labs.find((lab) => lab.assignmentId === assignment.id);
          const overdue = isDeadlinePassed(assignment.dueAt);
          const locked = published?.state === "LOCKED";
          const passed = published?.state === "PASSED";
          return (
            <div
              key={assignment.id}
              id={`assignment-${assignment.id}`}
              className={
                assignment.id === requestedAssignmentId
                  ? "scroll-mt-20 rounded-2xl ring-2 ring-primary/40 ring-offset-4 ring-offset-background"
                  : "scroll-mt-20"
              }
            >
              <DetailPanel
                title={assignment.title}
                actions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={overdue ? "destructive" : "outline"}>
                      {t("Due", "Hạn")} {formatDeadline(assignment.dueAt)}
                    </Badge>
                    <Badge variant={assignment.requireRuntimeTrace ? "warning" : "outline"}>
                      {assignment.requireRuntimeTrace
                        ? t("THEORY_QUIZ_STUDIO", "THEORY_QUIZ_STUDIO")
                        : t("THEORY_QUIZ", "THEORY_QUIZ")}
                    </Badge>
                  </div>
                }
              >
                <AssignmentInstructions>{assignment.instructions}</AssignmentInstructions>
                <AssignmentSourceDetails
                  source={assignment.referenceSource}
                  assignmentId={assignment.id}
                />
                <div className="flex flex-wrap items-center gap-2">
                  {!locked && (
                    <Button asChild>
                      <Link
                        href={`/lab?${new URLSearchParams({
                          workspace: workspaceId,
                          assignment: assignment.id,
                          step: "1",
                        })}`}
                      >
                        <BookOpen className="mr-1 size-4" aria-hidden="true" />
                        {passed ? t("Review Lab", "Xem lại Lab") : t("Enter Lab", "Vào làm Lab")}
                      </Link>
                    </Button>
                  )}
                  <Button asChild variant="outline">
                    <Link
                      href={`/submissions?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignment.id)}`}
                    >
                      {t("Submissions & Grades", "Bài nộp & Điểm")}
                    </Link>
                  </Button>
                  <Button asChild variant="ghost">
                    <Link href={`/roadmap?workspace=${encodeURIComponent(workspaceId)}`}>
                      {t("Back to Lab Roadmap", "Quay lại Lộ trình Lab")}
                    </Link>
                  </Button>
                </div>
                {passed && (
                  <p role="status" className="text-sm text-success">
                    {t(
                      "This Lab is complete. Your passing submission is in Submissions & Grades.",
                      "Lab đã hoàn thành. Bài đã đạt nằm trong Bài nộp & Điểm.",
                    )}
                  </p>
                )}
                {!passed && locked && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t(
                      "This Lab is locked until you pass the preceding Lab.",
                      "Lab này bị khóa cho tới khi bạn đạt Lab trước.",
                    )}
                  </p>
                )}
              </DetailPanel>
            </div>
          );
        })}
      </div>
    </RequestState>
  );
}
