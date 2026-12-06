"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  FilePlus2,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorState, LoadingState, RequestState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery, useSelection, useSession } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseWorkspaceShell } from "@/features/courses/course-workspace-shell";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { useCourseSetup } from "@/features/workspaces/course-access";
import { buildStudioLiveHref } from "@/features/runtime/standalone-studio-live";
import { Assignments } from "./screens";
import { type Assignment } from "./requirements";
import { lecturerCourseAccess } from "@/features/lecturer/application/course-access-policy";
import { LabRepositoryLink, type LabRepositorySelection } from "./lab-repository-link";
import { LabStudioSection } from "./lab-studio-section";

type LabWorkspaceSection = "create" | "library";

export function LabAuthoring() {
  const { t } = useLocale();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const selection = useSelection();
  const session = useSession();
  const workspaceId = params?.get("workspace") || selection.workspaceId;
  const flowMode = params?.get("flow") === "setup" ? "setup" : "content";
  const requestedSection = params?.get("section");
  const section: LabWorkspaceSection =
    requestedSection === "library"
      ? "library"
      : pathname === "/assignments"
          ? "library"
          : "create";
  const requestedAssignmentId = params?.get("assignment") || "";
  const startAtRepository = params?.get("start") === "repository";
  const activeAssignmentId = requestedAssignmentId;

  const workspaces = useApiQuery("workspaces", {});
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) },
  );
  const allLabs = assignments.data ?? [];
  const assignment = allLabs.find((item) => item.id === activeAssignmentId);
  const setup = useCourseSetup(workspaceId);
  const setupLab = setup.data?.labs?.find((item) => item.assignmentId === activeAssignmentId);
  const canManage = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const courseAccess = lecturerCourseAccess(workspace?.status);
  const isPublished = Boolean(setupLab?.published || assignment?.labOrder != null);
  const cache = useQueryClient();
  const createDraftLab = useApiMutation("createAssignment");
  const autoLaunchedRef = useRef(false);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const launchNewStudioLab = () => {
    if (!workspaceId || !courseAccess.canCreateLabs) return;
    const query = new URLSearchParams(params?.toString() ?? "");
    query.set("workspace", workspaceId);
    query.set("section", "create");
    query.set("start", "repository");
    query.delete("assignment");
    router.push(`/lab-authoring?${query.toString()}`);
  };

  const createLinkedStudioLab = (reference: LabRepositorySelection) => {
    if (!workspaceId || !courseAccess.canCreateLabs || createDraftLab.isPending) return;
    const nextNumber = String(allLabs.length + 1).padStart(2, "0");
    const payload: Record<string, unknown> = {
      workspaceId,
      title: `Studio Lab ${nextNumber}`,
      description: "",
      dueAt: null,
      requireRuntimeTrace: true,
      labMode: "THEORY_QUIZ_STUDIO",
      aiPolicy: {
        labTier: "THEORY_QUIZ_STUDIO",
        skipQuiz: false,
      },
      requiredDiagramTypes: [],
      clearReferenceSource: false,
      referenceModelId: reference.runtimeSourceModelId,
    };
    createDraftLab.mutate(payload as Parameters<typeof createDraftLab.mutate>[0], {
      onSuccess: (saved: Assignment) => {
        void cache.invalidateQueries({ queryKey: ["api", "assignments"] });
        void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
        router.push(
          buildStudioLiveHref({
            workspaceId,
            assignmentId: saved.id,
            mode: "author",
            returnTo: `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&section=library&flow=${flowMode}`,
          }),
        );
      },
    });
  };

  useEffect(() => {
    if (
      section !== "create" ||
      activeAssignmentId ||
      startAtRepository ||
      flowMode !== "setup" ||
      !canManage ||
      !courseAccess.canCreateLabs ||
      workspaces.isPending ||
      assignments.isPending ||
      session.isPending ||
      setup.isPending ||
      allLabs.length > 0 ||
      autoLaunchedRef.current ||
      createDraftLab.isPending
    ) {
      return;
    }
    autoLaunchedRef.current = true;
    launchNewStudioLab();
  });

  if (!workspaceId) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("Select a class first.", "Hãy chọn lớp trước.")}
      </p>
    );
  }

  if (workspaces.isPending || assignments.isPending || session.isPending) return <LoadingState />;
  if (assignments.isError) {
    return <ErrorState error={assignments.error} onRetry={() => void assignments.refetch()} />;
  }

  if (!canManage) {
    return (
      <section className="rounded-xl border bg-card p-5" role="alert">
        <p className="font-medium">
          {t("Lab Creation is available to lecturers.", "Chỉ giảng viên được tạo Lab.")}
        </p>
        <Button asChild className="mt-3" size="sm" variant="outline">
          <Link href={`/assignments?workspace=${encodeURIComponent(workspaceId)}`}>
            {t("Back to Lab Library", "Về Kho Lab")}
          </Link>
        </Button>
      </section>
    );
  }

  const sectionItems: Array<{
    id: LabWorkspaceSection;
    en: string;
    vi: string;
    icon: LucideIcon;
  }> = [
    { id: "create", en: "Lab Creation", vi: "Tạo Lab", icon: FilePlus2 },
    { id: "library", en: "Lab Library", vi: "Thư viện Lab", icon: FilePlus2 },
  ];
  const changeSection = (next: LabWorkspaceSection) => {
    const query = new URLSearchParams(params?.toString() ?? "");
    query.set("workspace", workspaceId);
    query.set("section", next);
    router.push("/lab-authoring?" + query.toString());
  };

  const content = (
    <div className="min-w-0">
      {startAtRepository && !assignment ? (
        <LabRepositoryLink
          workspaceId={workspaceId}
          submitting={createDraftLab.isPending}
          onContinue={createLinkedStudioLab}
          onBack={
            flowMode === "content"
              ? () => router.push(`/workspace-overview?workspace=${encodeURIComponent(workspaceId)}&view=content-actions`)
              : undefined
          }
        />
      ) : !assignment ? (
        <section className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-card px-6 py-14 text-center shadow-sm dark:border-border">
          <Button
            type="button"
            size="lg"
            disabled={createDraftLab.isPending || !courseAccess.canCreateLabs}
            onClick={launchNewStudioLab}
          >
            {t("Select repository for Studio Live", "Chọn repository cho Studio Live")}
            <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
          </Button>
          {createDraftLab.error && (
            <div className="mt-4 w-full max-w-md text-left">
              <ErrorState error={createDraftLab.error} onRetry={launchNewStudioLab} />
            </div>
          )}
        </section>
      ) : (
        <LabStudioSection
          key={assignment.id}
          workspaceId={workspaceId}
          assignment={assignment}
        />
      )}
    </div>
  );

  const hubContent = (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border border-slate-300 bg-card p-3 shadow-sm dark:border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav
            aria-label={t("Lab workspace", "Không gian Lab")}
            className="flex flex-wrap items-center gap-1.5"
          >
            {sectionItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <Button
                  key={item.id}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "ghost"}
                  className={
                    active
                      ? "px-2.5 text-xs font-semibold whitespace-nowrap"
                      : "px-2.5 text-xs font-semibold whitespace-nowrap text-foreground/80 hover:bg-primary/10 hover:text-primary"
                  }
                  aria-pressed={active}
                  onClick={() => {
                    if (item.id === "library") {
                      setLibraryOpen(true);
                      return;
                    }
                    changeSection(item.id);
                  }}
                >
                  <Icon className="mr-1.5 size-4" aria-hidden="true" />
                  {t(item.en, item.vi)}
                </Button>
              );
            })}
          </nav>

          {section === "create" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {assignment && courseAccess.canCreateLabs && (
                <Badge
                  variant={isPublished ? "success" : "secondary"}
                  className="shrink-0 font-semibold whitespace-nowrap"
                >
                  {isPublished ? t("Published", "Đã công bố") : t("Draft", "Bản nháp")}
                </Badge>
              )}
              {allLabs.length > 0 && (
                <select
                  aria-label={t("Switch Lab", "Chuyển nhanh bài Lab")}
                  value={activeAssignmentId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    if (!nextId) return;
                    router.push(
                      `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(nextId)}`,
                    );
                  }}
                  className="h-9 w-72 sm:w-96 xl:w-[440px] max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-lg border border-slate-300 bg-card px-2.5 text-xs font-semibold text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:border-border"
                >
                  <option value="">{t("Switch Lab…", "Chuyển nhanh bài Lab…")}</option>
                  {allLabs.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              )}
              {assignment && courseAccess.canCreateLabs && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0 px-2.5 text-xs whitespace-nowrap"
                  disabled={createDraftLab.isPending}
                  onClick={launchNewStudioLab}
                >
                  <Plus className="mr-1 size-3.5" aria-hidden="true" />
                  {t("New Lab", "Tạo Lab mới")}
                </Button>
              )}
            </div>
          )}
        </div>

      </div>
      {!courseAccess.isEditable && section === "create" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/75 px-4 py-3 text-xs text-slate-800 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-slate-100"
        >
          <p className="font-medium leading-relaxed">
            {t(
              "This class is currently ACTIVE — published Lab rules are locked to protect student submissions. You can still inspect the 3D Studio topology.",
              "Lớp học đang ở trạng thái Đang mở (ACTIVE) — cấu hình Lab đã công bố được khóa để bảo vệ bài nộp của sinh viên. Bạn vẫn có thể mở Studio 3D để kiểm tra topology.",
            )}
          </p>
          {assignment && (
            <Button asChild size="sm" variant="outline" className="shrink-0 text-xs">
              <Link
                href={`/studio-live?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignment.id)}&mode=author`}
              >
                <Activity className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Open Studio 3D", "Mở Studio 3D")}
              </Link>
            </Button>
          )}
        </div>
      )}
      {!courseAccess.isEditable ||
      (section === "create" && !assignment && !courseAccess.canCreateLabs) ? (
        <Assignments embedded />
      ) : section === "create" ? (
        content
      ) : (
        <Assignments embedded />
      )}
      <Dialog open={libraryOpen} onOpenChange={setLibraryOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-6xl flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>{t("Lab Library", "Thư viện Lab")}</DialogTitle>
            <DialogDescription>
              {t(
                "Review and edit Labs configured from a repository and MAVIS Studio Live.",
                "Xem và chỉnh sửa các Lab đã cấu hình từ repository và MAVIS Studio Live.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto pr-1">
            <Assignments embedded />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );

  const displayedContent = (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="lab" flowMode={flowMode}>
      {hubContent}
    </CourseSetupFlowFrame>
  );

  return (
    <RequestState query={workspaces} empty={!workspace}>
      {workspace ? (
        <CourseWorkspaceShell workspace={workspace} active="lab-authoring">
          {displayedContent}
        </CourseWorkspaceShell>
      ) : (
        displayedContent
      )}
    </RequestState>
  );
}
