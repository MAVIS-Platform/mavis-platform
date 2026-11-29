"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  FilePlus2,
  Info,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/mainflow-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState, RequestState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery, useSelection, useSession } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseWorkspaceShell } from "@/features/courses/course-workspace-shell";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { useCourseAuthoring, useCourseSetup } from "@/features/workspaces/course-access";
import { buildStudioLiveHref } from "@/features/runtime/standalone-studio-live";
import { Assignments } from "./screens";
import { type Assignment } from "./requirements";
import { lecturerCourseAccess } from "@/features/lecturer/application/course-access-policy";
import { LabInfoForm } from "./lab-info-form";
import { LabStudioSection } from "./lab-studio-section";

type Tab = "info" | "studio";
type LabWorkspaceSection = "create" | "library";

const TAB_LABELS: Record<Tab, { en: string; vi: string; icon: LucideIcon }> = {
  info: { en: "Lab information", vi: "Thông tin Lab", icon: Info },
  studio: { en: "Studio Live", vi: "Studio Live", icon: Activity },
};

function isTab(value: string | null): value is Tab {
  return (
    value === "info" ||
    value === "studio"
  );
}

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
  const [createdAssignmentId, setCreatedAssignmentId] = useState("");
  const prevRequestedAssignmentIdRef = useRef(requestedAssignmentId);
  useEffect(() => {
    if (prevRequestedAssignmentIdRef.current && !requestedAssignmentId) {
      setCreatedAssignmentId("");
    }
    prevRequestedAssignmentIdRef.current = requestedAssignmentId;
  }, [requestedAssignmentId]);
  const requestedTab = params?.get("tab") ?? params?.get("step") ?? null;
  const activeAssignmentId = requestedAssignmentId || createdAssignmentId;
  const [tab, setTab] = useState<Tab>(
    activeAssignmentId && isTab(requestedTab) ? requestedTab : "info",
  );
  const [infoDirty, setInfoDirty] = useState(false);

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
  const course = useCourseAuthoring(workspaceId, Boolean(workspace));
  const canManage = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const courseAccess = lecturerCourseAccess(workspace?.status);
  const isPublished = Boolean(setupLab?.published || assignment?.labOrder != null);
  const cache = useQueryClient();
  const createDraftLab = useApiMutation("createAssignment");
  const [showManualForm, setShowManualForm] = useState(false);

  const launchNewStudioLab = () => {
    if (!workspaceId || !courseAccess.canCreateLabs || createDraftLab.isPending) return;
    const nextNumber = String(allLabs.length + 1).padStart(2, "0");
    const referenceModelId = setup.data?.reference?.modelId;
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
      ...(referenceModelId ? { referenceModelId } : {}),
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
    if (!activeAssignmentId) {
      if (tab !== "info") setTab("info");
      return;
    }
    if (isTab(requestedTab) && requestedTab !== tab) {
      setTab(requestedTab);
    }
  }, [activeAssignmentId, requestedTab, tab]);

  const navigate = (next: Tab) => {
    if (
      tab === "info" &&
      next !== "info" &&
      infoDirty &&
      !window.confirm(
        t(
          "You have unsaved changes to Lab information. Discard them and switch tabs?",
          "Bạn có thay đổi chưa lưu ở Thông tin Lab. Bỏ thay đổi và chuyển tab?",
        ),
      )
    ) {
      return;
    }
    setTab(next);
    const query = new URLSearchParams(params?.toString() ?? "");
    if (activeAssignmentId) query.set("assignment", activeAssignmentId);
    query.delete("step");
    query.set("tab", next);
    router.replace(`/lab-authoring?${query.toString()}`);
  };

  const onSaved = (saved: Assignment) => {
    const nextTab: Tab = "studio";
    setCreatedAssignmentId(saved.id);
    setTab(nextTab);
    const query = new URLSearchParams(params?.toString() ?? "");
    query.set("assignment", saved.id);
    query.delete("step");
    query.set("tab", nextTab);
    router.replace(`/lab-authoring?${query.toString()}`);
  };

  const navItems: Array<{ id: Tab; done: boolean; enabled: boolean; skipped?: boolean }> = [
    { id: "info", done: Boolean(assignment), enabled: true },
    {
      id: "studio",
      done: Boolean(assignment && (setupLab?.topologyFrozen || setupLab?.studioReady)),
      enabled: Boolean(assignment),
    },
  ];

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
      {!assignment ? (
        showManualForm ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setShowManualForm(false)}
              >
                <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" />
                {t("Back to creation options", "Quay lại lựa chọn tạo Lab")}
              </Button>
            </div>
            <LabInfoForm
              workspaceId={workspaceId}
              onSaved={onSaved}
              onDirtyChange={setInfoDirty}
            />
          </div>
        ) : (
          <section className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-slate-300 bg-card px-6 py-14 text-center shadow-sm dark:border-border">
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                size="lg"
                disabled={!courseAccess.canCreateLabs}
                onClick={() => setShowManualForm(true)}
              >
                {t("Create new Lab (enter details)", "Tạo Lab mới (nhập thông tin)")}
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={createDraftLab.isPending || !courseAccess.canCreateLabs}
                onClick={launchNewStudioLab}
              >
                {createDraftLab.isPending
                  ? t("Opening Studio 3D…", "Đang mở Studio 3D…")
                  : t("Quick create & Open Studio 3D", "Tạo nhanh & Mở Studio 3D")}
                <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
              </Button>
            </div>
            {createDraftLab.error && (
              <div className="mt-2 w-full max-w-md text-left">
                <ErrorState error={createDraftLab.error} onRetry={launchNewStudioLab} />
              </div>
            )}
          </section>
        )
      ) : tab === "info" ? (
        <LabInfoForm
          key={assignment.id}
          workspaceId={workspaceId}
          assignment={assignment}
          onSaved={onSaved}
          onDirtyChange={setInfoDirty}
        />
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
                  onClick={() => changeSection(item.id)}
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
                      `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(nextId)}&tab=info`,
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
              {assignment && (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="shrink-0 px-2.5 text-xs whitespace-nowrap"
                >
                  <Link
                    href={`/lab?${new URLSearchParams({
                      workspace: workspaceId,
                      assignment: assignment.id,
                      step: "1",
                      preview: "1",
                    })}`}
                  >
                    <Eye className="mr-1 size-3.5" aria-hidden="true" />
                    {t("Preview as student", "Xem trước như sinh viên")}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </div>

        {section === "create" && courseAccess.isEditable && assignment && (
          <nav
            aria-label={t("Lab creation steps", "Các bước tạo Lab")}
            className="flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2.5 dark:border-border"
          >
            {navItems.map((item, index) => {
              const meta = TAB_LABELS[item.id];
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.enabled}
                  title={
                    !item.enabled
                      ? t("Save Lab information first", "Hãy lưu thông tin Lab trước")
                      : undefined
                  }
                  onClick={() => navigate(item.id)}
                  aria-current={active ? "step" : undefined}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-xs font-semibold transition-colors ${
                    active
                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                      : !item.enabled
                        ? "border-slate-200 bg-slate-50 text-foreground/65 dark:border-border dark:bg-muted/30"
                        : item.skipped
                          ? "border-slate-200 bg-card text-foreground/75 hover:border-primary/40 hover:text-primary dark:border-border"
                          : "border-slate-300 bg-card text-foreground hover:border-primary/50 hover:bg-primary/5 hover:text-primary dark:border-border"
                  } disabled:cursor-not-allowed`}
                >
                  {item.done ? (
                    <CheckCircle2
                      className={`size-4 shrink-0 ${
                        active
                          ? "text-primary-foreground"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                        active
                          ? "bg-white/20 text-primary-foreground"
                          : "bg-slate-200/80 text-foreground dark:bg-muted"
                      }`}
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                  )}
                  <span className="truncate">
                    {t(meta.en, meta.vi)}
                    {item.skipped && !item.done ? ` (${t("Optional", "Tùy chọn")})` : ""}
                  </span>
                </button>
              );
            })}
          </nav>
        )}
      </div>
      {!courseAccess.isEditable && section === "create" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/75 px-4 py-3 text-xs text-slate-800 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-slate-100"
        >
          <p className="font-medium leading-relaxed">
            {t(
              "This class is currently ACTIVE — published Lab rules are locked to protect student submissions. You can still inspect the 3D Studio topology and preview as a student.",
              "Lớp học đang ở trạng thái Đang mở (ACTIVE) — cấu hình Lab đã công bố được khóa để bảo vệ bài nộp của sinh viên. Bạn vẫn có thể mở Studio 3D hoặc xem trước như sinh viên.",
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
