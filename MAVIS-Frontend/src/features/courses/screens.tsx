"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  List,
  Network,
  SendHorizontal,
  ShieldCheck,
} from "lucide-react";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { SourceCodeViewerDialog } from "@/features/architecture/source-code-viewer-dialog";
import { resolveSystemName } from "@/lib/architecture/system-name";
import { SearchInput } from "@/components/shared/forms";
import { useApi, useApiMutation, useApiQuery, useSelection, useSession } from "@/hooks/use-api";
import {
  ErrorState,
  EmptyState,
  LoadingState,
  RequestState,
} from "@/components/shared/request-state";
import {
  isUuidSegment,
  useCourseRoadmap,
  usePublishedCourse,
  useStudentLabContext,
  useStudentLabStudioSessions,
  type StudentLabContext,
  type StudentLabReferenceArchitecture,
  type StudentLabStudioSession,
} from "@/features/workspaces/course-access";
import { DetailPanel } from "@/components/shared/data";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

import { ApiError } from "@/lib/errors/api-error";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { useLocale } from "@/lib/i18n/locale-context";
import { LIST_RETURN_SCOPES, resolveBackHrefFromScopes } from "@/lib/list-return-state";
import {
  buildDeterministicThreeESimplified,
  buildThreeEAiContext,
  buildThreeESubjectContext,
  checkThreeEScopeGuardrail,
  collectConcreteThreeEEvidences,
} from "@/features/architecture/three-e-content";
import { Input } from "@/components/ui/input";
import { ArchitectureGraph, ElementDetailsPanel, type InspectorTab } from "@/features/architecture/components";
import { ArchitectureDiagrams } from "@/features/architecture/architecture-diagrams";
import type { ImpactHighlight } from "@/features/architecture/architecture-svg-viewer";
import { syncSelectionForDiagramKind } from "@/features/architecture/diagram-catalog";
import type { GraphCategory } from "@/features/architecture/graph-projection";
import {
  adaptAuditLensToModel,
  computeActiveLensFocus,
  detectAuditTrack,
  resolveModelElementByName,
  resolveModuleAuditLens,
  resolveModuleIndex,
  type AuditLensQuickChip,
  type ModuleAuditLens,
} from "@/features/architecture/module-audit-lens";
import { ModuleAuditLensBar } from "@/features/architecture/module-audit-lens-bar";
import { DiagramPreview } from "@/features/architecture/diagram-preview";
import { buildStudioLiveHref } from "@/lib/runtime/studio-links";
import type { ArchitecturalModel, Evidence } from "@/types/domain";
import { CourseBuilder } from "./course-builder";
import { useCourseQuiz } from "./course-quiz";
import { CourseSetupPanel } from "./course-setup";
import { CurriculumLibrary } from "./curriculum";
import { Step2StaticImpact } from "./step2-static-impact";
import { LabSubmissionV2 } from "./lab-submission-v2";
import {
  expandModuleFlowItems,
  resolveLabModuleNeighbors,
  resolveLabStepForItem,
} from "./module-steps";
import type { OutlineItemData } from "./java-coursera-curriculum-data";
import { TeacherDashboard } from "@/features/workspaces/teacher-dashboard";
import {
  PasskeyEnrollmentModal,
  StudentCourseProgressCard,
  StudentCoursesHero,
  StudentKpiStrip,
} from "./student-courses-dashboard";
import { StudentCourseSyllabus } from "./student-course-syllabus";
import { LecturerCurriculumManager } from "./lecturer-curriculum-manager";
import { resolveLabTier } from "@/features/assignments/requirements";

type LearningStep = {
  id: 1 | 2 | 3;
  title: string;
  shortTitle: string;
  description: string;
  titleVi: string;
  shortTitleVi: string;
  descriptionVi: string;
  icon: typeof Code2;
};

type InlineC4View = "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";

type LabPhaseIssueKind =
  | "static-guidance"
  | "static-data"
  | "runtime-guidance"
  | "runtime-configuration"
  | "runtime-failed"
  | "evidence-missing"
  | "submission-explanation"
  | "submission-runtime"
  | "submission-failed";

const learningSteps: LearningStep[] = [
  {
    id: 1,
    title: "Static Studio",
    shortTitle: "Static Studio",
    description:
      "Inspect the curated snapshot, C1–C3 architecture, dependency graph, and source evidence before the runtime exercise.",
    titleVi: "Static Studio",
    shortTitleVi: "Static Studio",
    descriptionVi:
      "Khảo sát snapshot chuẩn, kiến trúc C1–C3, đồ thị phụ thuộc và bằng chứng mã nguồn trước khi thực hành runtime.",
    icon: Network,
  },
  {
    id: 2,
    title: "MAVIS Runtime Studio",
    shortTitle: "Runtime Studio",
    description:
      "Run the scenario in MAVIS Studio, operate the allowed services, and compare predicted and observed impact.",
    titleVi: "MAVIS Runtime Studio",
    shortTitleVi: "Runtime Studio",
    descriptionVi:
      "Chạy kịch bản trong MAVIS Studio, thao tác các dịch vụ được phép và đối chiếu tác động dự đoán với quan sát thực tế.",
    icon: BookOpen,
  },
  {
    id: 3,
    title: "Written Assignment & Submission",
    shortTitle: "Written Assignment",
    description:
      "Review your written assignment for this module and submit it to your lecturer.",
    titleVi: "Bài tập tự luận & Nộp bài",
    shortTitleVi: "Bài tập tự luận",
    descriptionVi: "Xem lại bài tập tự luận của Module và nộp cho Giảng viên.",
    icon: ShieldCheck,
  },
];

function resolveStepMeta(
  step: 1 | 2 | 3,
  options: { hasReferenceArch: boolean; isTheoryOnlyLab: boolean; requiresRuntime: boolean },
): LearningStep {
  const base = learningSteps.find((s) => s.id === step) ?? learningSteps[0]!;
  if (step === 1 && !options.hasReferenceArch) {
    return {
      ...base,
      title: "Static Studio",
      shortTitle: "Static Studio",
      description:
        "Review the Lab objective and required evidence before continuing to the next phase.",
      titleVi: "Static Studio",
      shortTitleVi: "Static Studio",
      descriptionVi:
        "Xem mục tiêu Lab và nội dung cần hoàn thành trước khi chuyển sang bước tiếp theo.",
    };
  }
  if (step === 1 && !options.requiresRuntime) {
    return {
      ...base,
      description:
        "Inspect the curated snapshot, C1–C3 architecture, dependency graph, and source evidence before submitting.",
      descriptionVi:
        "Khảo sát snapshot chuẩn, kiến trúc C1–C3, đồ thị phụ thuộc và bằng chứng mã nguồn trước khi nộp bài.",
    };
  }
  if (step === 3 && !options.requiresRuntime) {
    return {
      ...base,
      description:
        "Review your written assignment for this module and submit it to your lecturer.",
      descriptionVi:
        "Xem lại bài tập tự luận của Module và nộp cho Giảng viên.",
    };
  }
  return base;
}

function mapLayer(scope: string): ArchitecturalModel["elements"][number]["layer"] {
  const s = scope.toUpperCase();
  if (s.includes("EDGE") || s.includes("GATEWAY") || s.includes("FRONTEND")) return "edge";
  if (s.includes("DATA") || s.includes("DB")) return "data";
  if (s.includes("PLATFORM") || s.includes("INFRA") || s.includes("BROKER")) return "platform";
  if (s.includes("DOMAIN") || s.includes("SERVICE") || s.includes("INTERNAL")) return "domain";
  return "unclassified";
}

function toInlineArchitecturalModel(
  refArch: StudentLabReferenceArchitecture | null | undefined,
  label: string,
): ArchitecturalModel | undefined {
  if (!refArch || !refArch.modelVersionId) return undefined;
  const evidencesByRel = new Map<string, StudentLabReferenceArchitecture["evidences"]>();
  const evidencesByEl = new Map<string, StudentLabReferenceArchitecture["evidences"]>();
  for (const ev of refArch.evidences) {
    if (ev.relationshipId) {
      const arr = evidencesByRel.get(ev.relationshipId) ?? [];
      arr.push(ev);
      evidencesByRel.set(ev.relationshipId, arr);
    }
    if (ev.elementId) {
      const arr = evidencesByEl.get(ev.elementId) ?? [];
      arr.push(ev);
      evidencesByEl.set(ev.elementId, arr);
    }
  }
  const toEvidenceItems = (items: StudentLabReferenceArchitecture["evidences"]) =>
    items.map((ev) => ({
      id: ev.id,
      kind: "source" as const,
      sourceType: ev.sourceType ?? undefined,
      location: ev.locator ?? "Source",
      snippet: ev.excerpt ?? "",
      complete: true,
    }));
  const elements: ArchitecturalModel["elements"] = refArch.elements.map((el) => ({
    id: el.id,
    name: el.name,
    layer: mapLayer(el.scope || el.elementType),
    elementType: el.elementType,
    parentId: el.parentElementId ?? null,
    technology: el.languageStack ?? null,
    ...(el.properties ? { properties: el.properties } : {}),
    description: el.scope && el.scope !== "null" ? el.scope.trim() : "",
    evidence: toEvidenceItems(evidencesByEl.get(el.id) ?? []),
  }));
  const nodeIds = new Set(elements.map((el) => el.id));
  const edges: ArchitecturalModel["edges"] = refArch.relationships
    .filter((rel) => nodeIds.has(rel.sourceElementId) && nodeIds.has(rel.targetElementId))
    .map((rel) => ({
      id: rel.id,
      from: rel.sourceElementId,
      to: rel.targetElementId,
      protocol: rel.relationType,
      originLayer: rel.originLayer ?? undefined,
      uncertain: false,
      ...(rel.properties ? { properties: rel.properties } : {}),
      evidence: toEvidenceItems(evidencesByRel.get(rel.id) ?? []),
    }));
  return {
    id: refArch.modelVersionId,
    projectId: refArch.projectId,
    snapshotId: refArch.snapshotId,
    revision: refArch.revision ?? 1,
    ...(refArch.systemName ? { systemName: refArch.systemName } : {}),
    label,
    elements,
    edges,
  };
}

function cleanDisplaySourceLocator(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/^\/?data\/uploads\/[^/\s]+(?:\/|_source_extracted\/)?/i, "")
    .replace(/^[^/]*_source_extracted\//i, "")
    .replace(/^[a-z0-9._-]+-[a-f0-9]{40}\//i, "")
    .trim();
}

function sanitizeMermaidId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_]/g, "_");
}

function synthesizeFallbackMermaid(
  model: ArchitecturalModel | undefined,
  view: "CONTEXT" | "CONTAINER" | "COMPONENT",
): string | null {
  if (!model || model.elements.length === 0) return null;
  const filtered =
    view === "CONTEXT"
      ? model.elements.filter(
          (e) =>
            !e.parentId &&
            [
              "PERSON",
              "EXTERNAL_SYSTEM",
              "FRONTEND_APP",
              "API_GATEWAY",
              "SERVICE_CONTAINER",
            ].includes(e.elementType ?? ""),
        )
      : view === "CONTAINER"
        ? model.elements.filter(
            (e) =>
              !e.parentId ||
              [
                "SERVICE_CONTAINER",
                "DATABASE",
                "MESSAGE_BROKER",
                "API_GATEWAY",
                "FRONTEND_APP",
                "EXTERNAL_SYSTEM",
              ].includes(e.elementType ?? ""),
          )
        : model.elements;
  const visible = filtered.length > 0 ? filtered.slice(0, 18) : model.elements.slice(0, 18);
  const visibleIds = new Set(visible.map((e) => e.id));
  const lines = ["flowchart TB"];
  for (const el of visible) {
    const safeLabel = el.name.replace(/"/g, "'");
    lines.push(`  n_${sanitizeMermaidId(el.id)}["${safeLabel}"]`);
  }
  for (const edge of model.edges) {
    if (visibleIds.has(edge.from) && visibleIds.has(edge.to)) {
      const proto = edge.protocol.replace(/"/g, "'").replace(/_/g, " ");
      lines.push(
        `  n_${sanitizeMermaidId(edge.from)} -->|${proto}| n_${sanitizeMermaidId(edge.to)}`,
      );
    }
  }
  return lines.join("\n");
}

function workspaceHref(workspaceId: string, extra = "") {
  return `?workspace=${encodeURIComponent(workspaceId)}${extra}`;
}

function stepForItemType(type: string): 1 | 2 | 3 {
  if (type === "RUNTIME_LAB") return 2;
  if (type === "ESSAY") return 3;
  return 1;
}

export function Courses() {
  const { t } = useLocale();
  const client = useApi();
  const session = useSession();
  const selection = useSelection();
  const query = useApiQuery("workspaces", {});
  const submissions = useApiQuery("submissions", {});
  const userRole = session.data?.user?.role;
  const isStudent = userRole === "student";
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (isStudent && window.location.hash === "#course-passkey") {
      setPasskeyOpen(true);
      requestAnimationFrame(() => {
        const form = document.getElementById("course-passkey");
        form?.focus();
        form?.scrollIntoView({ block: "center" });
      });
    } else if (isStudent && query.isSuccess && (query.data?.length ?? 0) === 0) {
      setPasskeyOpen(true);
    }
  }, [isStudent, query.isSuccess, query.data?.length]);

  const workspaces = query.data ?? [];
  const filteredWorkspaces = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return workspaces;
    return workspaces.filter((ws) => {
      const lecturers = (ws.members ?? [])
        .filter((m) => m.role.toUpperCase() === "LECTURER")
        .map((m) => m.name)
        .join(" ")
        .toLowerCase();
      return (
        ws.name.toLowerCase().includes(q) ||
        (ws.code ?? "").toLowerCase().includes(q) ||
        lecturers.includes(q)
      );
    });
  }, [search, workspaces]);

  const studentSubStats = useMemo(() => {
    const list = submissions.data ?? [];
    const passedCount = list.filter((s) => {
      const score = s.reviewScore;
      return s.labOutcome === "PASSED" || (s.labOutcome == null && typeof score === "number" && score > 50);
    }).length;
    const scored = list.map((s) => s.reviewScore).filter((v): v is number => typeof v === "number");
    const avgScore = scored.length
      ? Math.round(scored.reduce((sum, v) => sum + v, 0) / scored.length)
      : null;
    return { total: list.length, passedCount, avgScore };
  }, [submissions.data]);

  if (userRole === "lecturer" || userRole === "admin") return <TeacherDashboard />;

  const firstWorkspaceId = workspaces[0]?.id ?? null;
  const overallPct = studentSubStats.total
    ? Math.round((studentSubStats.passedCount / studentSubStats.total) * 100)
    : 0;

  return (
    <div className="space-y-6">
      <StudentCoursesHero
        studentName={session.data?.user?.name}
        firstWorkspaceId={firstWorkspaceId}
        passkeyOpen={passkeyOpen}
        onTogglePasskey={() => setPasskeyOpen((open) => !open)}
      />

      {isStudent && (
        <PasskeyEnrollmentModal open={passkeyOpen} onClose={() => setPasskeyOpen(false)} />
      )}

      {workspaces.length > 0 && (
        <StudentKpiStrip
          enrolledCount={workspaces.length}
          passedLabsCount={studentSubStats.passedCount}
          submittedCount={studentSubStats.total}
          completionPercent={overallPct}
          avgScore={studentSubStats.avgScore}
        />
      )}

      <RequestState query={query} empty={false}>
        {!workspaces.length ? (
          <EmptyState
            title={t("No classes yet", "Chưa có lớp học")}
            description={t(
              "Ask your lecturer for a Passkey, then join the class to see its lessons and Labs here.",
              "Hãy xin Passkey từ giảng viên và tham gia lớp để xem bài học cùng Lab tại đây.",
            )}
            action={
              isStudent ? (
                <Button type="button" onClick={() => setPasskeyOpen(true)}>
                  {t("Join a class", "Tham gia lớp")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-full max-w-sm">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  label={t(
                    "Search classes by name, code or lecturer...",
                    "Tìm lớp theo tên, mã lớp hoặc giảng viên...",
                  )}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {filteredWorkspaces.length} / {workspaces.length} {t("classes", "lớp học")}
              </p>
            </div>

            {filteredWorkspaces.length === 0 ? (
              <EmptyState
                title={t("No matching classes", "Không tìm thấy lớp phù hợp")}
                description={t(
                  "Try clearing the search query or join a new class via Passkey.",
                  "Thử xóa từ khóa tìm kiếm hoặc tham gia lớp mới bằng Passkey.",
                )}
              />
            ) : (
              <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                {filteredWorkspaces.map((workspace) => {
                  const memberCount = workspace.members.length;
                  const isLecturer =
                    workspace.myRole === "LECTURER" || session.data?.user?.role === "admin";
                  const lecturerNames = Array.from(
                    new Set(
                      [
                        workspace.createdByName?.trim(),
                        ...workspace.members
                          .filter((member) => member.role.toUpperCase() === "LECTURER")
                          .map((member) => member.name?.trim()),
                      ].filter((name): name is string => Boolean(name)),
                    ),
                  );
                  return (
                    <StudentCourseProgressCard
                      key={workspace.id}
                      workspace={workspace}
                      memberCount={memberCount}
                      lecturerNames={lecturerNames}
                      isLecturer={isLecturer}
                      onOpen={() => selection.setWorkspaceId(workspace.id)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </RequestState>

      {client.mode === "backend" && (
        <details className="rounded-2xl border bg-card px-5 py-4 shadow-sm">
          <summary className="w-fit cursor-pointer text-sm font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("Reference materials: Java and C#", "Tài liệu tham khảo: Java và C#")}
          </summary>
          <div className="mt-4">
            <CurriculumLibrary />
          </div>
        </details>
      )}
    </div>
  );
}

export function CourseRoadmap() {
  const { t } = useLocale();
  const params = useSearchParams();
  const client = useApi();
  const selection = useSelection();
  const session = useSession();
  const workspaceId = params.get("workspace") || selection.workspaceId;
  const workspaces = useApiQuery("workspaces", {});
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  const canManage = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const [studentPreview, setStudentPreview] = useState(false);
  const returnToParam = params.get("returnTo");
  const [backToCoursesHref, setBackToCoursesHref] = useState(() =>
    resolveBackHrefFromScopes({
      returnTo: returnToParam,
      scopes: [],
      fallback: "/courses",
      allowedPrefixes: ["/courses", "/all-courses", "/home"],
    }),
  );
  useEffect(() => {
    setBackToCoursesHref(
      resolveBackHrefFromScopes({
        returnTo: returnToParam,
        scopes: [
          LIST_RETURN_SCOPES.COURSES,
          LIST_RETURN_SCOPES.ALL_COURSES,
          LIST_RETURN_SCOPES.HOME,
        ],
        fallback: "/courses",
        allowedPrefixes: ["/courses", "/all-courses", "/home"],
      }),
    );
  }, [returnToParam]);

  useEffect(() => {
    if (workspaceId && workspaceId !== selection.workspaceId) selection.setWorkspaceId(workspaceId);
  }, [selection, workspaceId]);

  return (
    <RequestState
      query={workspaces}
      empty={!workspace}
      emptyMessage={t("Select a course to view its roadmap.", "Chọn một khóa học để xem lộ trình.")}
    >
      {workspace &&
        (canManage ? (
          <div className="space-y-6">
            <div className="rounded-2xl border border-teal-200/80 bg-gradient-to-r from-teal-900 via-teal-800 to-emerald-700 p-6 text-white shadow-sm">
              <div className="mb-3">
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                >
                  <Link href={backToCoursesHref}>
                    ← {t("Back to courses", "Quay lại khóa học")}
                  </Link>
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-100">
                    {workspace.code || t("Course", "Khóa học")} ·{" "}
                    {t("Curriculum & Learning Roadmap", "Giáo trình & Lộ trình học tập")}
                  </p>
                  <h1 className="mt-1.5 text-2xl font-bold tracking-tight">{workspace.name}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStudentPreview((open) => !open)}
                    className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                  >
                    {studentPreview
                      ? t("← Back to Curriculum Manager", "← Quay lại Trình Quản lý Giáo trình")
                      : t(
                          "👁️ Preview Student Syllabus View",
                          "👁️ Xem Giao diện Lộ trình của Sinh viên",
                        )}
                  </Button>
                </div>
              </div>
            </div>

            {studentPreview ? (
              <StudentCourseSyllabus workspace={workspace} />
            ) : (
              <>
                <LecturerCurriculumManager
                  workspaceId={workspaceId}
                  active={workspace.status !== "ARCHIVED"}
                />

                {client.mode === "backend" && (
                  <details className="rounded-2xl border bg-card p-5">
                    <summary className="cursor-pointer text-sm font-semibold text-foreground">
                      {t(
                        "Advanced Course Modules & Setup Checklist",
                        "Cấu trúc Chương Nâng cao & Checklist Thiết lập Khóa học",
                      )}
                    </summary>
                    <div className="mt-4 space-y-5">
                      <CourseBuilder workspaceId={workspaceId} workspaceName={workspace.name} />
                      <CourseSetupPanel workspaceId={workspaceId} />
                    </div>
                  </details>
                )}
              </>
            )}
          </div>
        ) : (
          <StudentCourseSyllabus workspace={workspace} />
        ))}
    </RequestState>
  );
}

export function LabWorkspace() {
  const { t, locale } = useLocale();
  const params = useSearchParams();
  const router = useRouter();
  const selection = useSelection();
  const session = useSession();
  const workspaceId = params.get("workspace") || selection.workspaceId;
  const requestedAssignmentId = params.get("assignment") || "";
  const stepValue = Number(params.get("step") || "1");
  const activeStep = ([1, 2, 3].includes(stepValue) ? stepValue : 1) as 1 | 2 | 3;
  const viewParam = params.get("view");
  const initialView: InlineC4View =
    viewParam === "CONTEXT" ||
    viewParam === "CONTAINER" ||
    viewParam === "COMPONENT" ||
    viewParam === "GRAPH"
      ? viewParam
      : "CONTAINER";
  const [inlineC4View, setInlineC4View] = useState<InlineC4View>(initialView);
  const userSelectedViewRef = useRef<boolean>(Boolean(viewParam));
  const lastAssignmentViewRef = useRef<string>(requestedAssignmentId);
  const handleSelectInlineC4View = (view: InlineC4View) => {
    userSelectedViewRef.current = true;
    setInlineC4View(view);
  };
  const [tocOpen, setTocOpen] = useState(false);
  const [sourceViewerOpen, setSourceViewerOpen] = useState(false);
  const client = useApi();
  const workspaces = useApiQuery("workspaces", {});
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) && (client.mode !== "backend" || isUuidSegment(workspaceId)) },
  );
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  const roadmap = useCourseRoadmap(workspaceId);
  const assignmentId =
    requestedAssignmentId ||
    roadmap.data?.labs.find((item) => item.state !== "LOCKED")?.assignmentId ||
    roadmap.data?.labs[0]?.assignmentId ||
    assignments.data?.[0]?.id ||
    "";
  const isLecturer = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const preview = Boolean(isLecturer && params.get("preview") !== "0");
  const publishedCourse = usePublishedCourse(workspaceId);
  const courseModules = publishedCourse.data?.snapshot.modules ?? [];
  const currentModuleIndex = courseModules.findIndex((module) =>
    module.items.some((item) => item.assignmentId === assignmentId),
  );
  const currentModule = currentModuleIndex >= 0 ? courseModules[currentModuleIndex] : undefined;
  const nextModule =
    currentModuleIndex >= 0 && currentModuleIndex < courseModules.length - 1
      ? courseModules[currentModuleIndex + 1]
      : undefined;
  const nextModuleHref = nextModule
    ? `/roadmap?workspace=${encodeURIComponent(workspaceId)}&module=${encodeURIComponent(nextModule.id)}`
    : `/roadmap?workspace=${encodeURIComponent(workspaceId)}`;
  const moduleItems = currentModule?.items ?? [];
  const moduleQuizItem = moduleItems.find((item) => item.type === "QUIZ") ?? null;
  const lab = assignments.data?.find((item) => item.id === assignmentId);
  const labTier = resolveLabTier(lab);
  const isTheoryOnlyLab = labTier === "THEORY_ONLY";
  const studentContext = useStudentLabContext(
    workspaceId,
    assignmentId,
    client.mode === "backend" && Boolean(workspaceId && assignmentId),
  );
  const quiz = useCourseQuiz(
    workspaceId,
    assignmentId,
    Boolean(
      lab &&
      !isTheoryOnlyLab &&
      roadmap.data?.guided &&
      (session.data?.user?.role === "student" || isLecturer) &&
      (client.mode !== "backend" ||
        (studentContext.isSuccess && studentContext.data?.quiz != null)),
    ),
  );
  const quizNotPublished =
    quiz.isError &&
    typeof quiz.error === "object" &&
    quiz.error !== null &&
    "status" in quiz.error &&
    (quiz.error as { status?: number }).status === 404;
  const hasNoPublishedLabQuiz =
    quizNotPublished || (studentContext.isSuccess && studentContext.data?.quiz == null);
  const runtimeReady =
    isTheoryOnlyLab ||
    isLecturer ||
    hasNoPublishedLabQuiz ||
    (!quiz.isError && quiz.data?.runtimeUnlocked === true) ||
    studentContext.data?.quiz?.runtimeUnlocked === true;
  const requiresRuntime =
    lab?.requireRuntimeTrace === true ||
    lab?.labMode === "THEORY_QUIZ_STUDIO" ||
    studentContext.data?.studioExercise != null;
  const displayedStep: 1 | 2 | 3 = !requiresRuntime && activeStep === 2 ? 3 : activeStep;
  const refArch = studentContext.data?.referenceArchitecture ?? null;
  const studentStudioSessions = useStudentLabStudioSessions(
    workspaceId,
    assignmentId,
    client.mode === "backend" &&
      requiresRuntime &&
      runtimeReady &&
      !preview &&
      Boolean(workspaceId && assignmentId),
  );
  const studioSessionsList: StudentLabStudioSession[] = useMemo(
    () => studentStudioSessions.data ?? studentContext.data?.studioSessions ?? [],
    [studentStudioSessions.data, studentContext.data?.studioSessions],
  );
  const referenceSnapshotId = refArch?.snapshotId ?? lab?.referenceSource?.snapshotId;
  const referenceProjectId = refArch?.projectId ?? lab?.referenceSource?.projectId ?? "";
  const projects = useApiQuery("projects", {}, { enabled: Boolean(referenceSnapshotId) });
  const project = referenceSnapshotId
    ? projects.data?.find(
        (item) =>
          item.workspaceId === workspaceId &&
          item.assignmentId === assignmentId &&
          item.projectType === "STUDENT_WORKING" &&
          item.referenceSnapshotId === referenceSnapshotId,
      )
    : undefined;
  const projectId = project?.id ?? referenceProjectId;
  const models = useApiQuery(
    "modelVersions",
    { projectId },
    {
      enabled: client.mode === "backend" && !refArch && Boolean(projectId),
    },
  );
  const jobs = useApiQuery(
    "analysisJobs",
    { projectId },
    {
      enabled: client.mode === "backend" && !refArch && Boolean(projectId),
      poll: true,
    },
  );
  const completeModelIds = new Set(
    jobs.data
      ?.filter((job) => job.status === "completed" && job.analysisState !== "PARTIAL")
      .map((job) => job.modelId),
  );
  const model = models.data
    ?.filter(
      (item) => item.origin === "GENERATED" && (item.latest || completeModelIds.has(item.id)),
    )
    .sort((left, right) => right.revision - left.revision)[0];
  const inlineReferenceModel = useMemo(
    () => toInlineArchitecturalModel(refArch, lab?.title || "Reference model"),
    [refArch, lab?.title],
  );
  const activeTrack = detectAuditTrack({
    workspaceCode: workspace?.code,
    projectName: refArch?.projectName,
    labTitle: lab?.title,
    model: inlineReferenceModel,
  });
  const activeModuleNumber = resolveModuleIndex({
    modulePosition: currentModule?.position,
    labOrder: lab?.labOrder,
    labTitle: lab?.title,
    curriculumCode: currentModule?.title,
  });
  const activeLens = useMemo(
    () => resolveModuleAuditLens(activeTrack, activeModuleNumber),
    [activeTrack, activeModuleNumber],
  );
  useEffect(() => {
    if (lastAssignmentViewRef.current !== assignmentId) {
      lastAssignmentViewRef.current = assignmentId;
      userSelectedViewRef.current = Boolean(viewParam);
    }
    if (viewParam) {
      userSelectedViewRef.current = true;
      return;
    }
    if (!assignmentId || !lab || userSelectedViewRef.current) return;
    if (client.mode === "backend" && !workspace?.code && studentContext.isLoading) return;
    setInlineC4View(activeLens.defaultView);
  }, [
    assignmentId,
    viewParam,
    lab,
    client.mode,
    workspace?.code,
    studentContext.isLoading,
    activeLens.defaultView,
  ]);
  const activeModelId = inlineReferenceModel?.id ?? model?.id ?? lab?.referenceSource?.modelId;
  const activeModelRevision =
    inlineReferenceModel?.revision ?? model?.revision ?? lab?.referenceSource?.revision;
  const runtimeSessions = useApiQuery(
    "runtimeReadSessions",
    { projectId },
    {
      enabled:
        client.mode === "backend" &&
        requiresRuntime &&
        runtimeReady &&
        Boolean(projectId && model && !refArch),
      poll: displayedStep >= 2,
    },
  );
  const labSessions =
    runtimeSessions.data?.filter(
      (item) => item.projectId === projectId && item.modelId === model?.id,
    ) ?? [];
  const verifiedStudioSession =
    studioSessionsList.find((item) => item.studioVerified) ??
    labSessions.find((item) => item.studioVerified);
  const runtimeLink = (sessionId?: string) =>
    `/sessions?${new URLSearchParams({
      project: projectId,
      ...(sessionId ? { session: sessionId } : {}),
    })}`;
  const modelQuery =
    project && model
      ? new URLSearchParams({ project: project.id, model: model.id }).toString()
      : null;
  const referenceModelQuery =
    refArch?.projectId && refArch?.modelVersionId
      ? new URLSearchParams({
          project: refArch.projectId,
          model: refArch.modelVersionId,
        }).toString()
      : lab?.referenceSource?.projectId && lab?.referenceSource?.modelId
        ? new URLSearchParams({
            project: lab.referenceSource.projectId,
            model: lab.referenceSource.modelId,
          }).toString()
        : null;

  const hasReferenceArch = Boolean(activeModelId || referenceSnapshotId);
  const hasSubmitted = Boolean(studentContext.data?.latestSubmission);
  // A frozen submission belongs to this Lab and already passed the runtime-receipt
  // validation on the server. Session history may be pruned afterwards, so do not
  // re-lock a learner who can already view their submitted dossier.
  const runtimeEvidenceSatisfied = Boolean(verifiedStudioSession) || hasSubmitted;
  const visibleSteps = requiresRuntime
    ? learningSteps
    : learningSteps.filter((step) => step.id !== 2);
  const stepAvailable = (id: 1 | 2 | 3) => {
    if (preview || id === 1) return true;
    if (id === 2) return runtimeReady && requiresRuntime;
    return !requiresRuntime || runtimeEvidenceSatisfied;
  };
  const stepReason = (id: 1 | 2 | 3) => {
    if (id === 2 && !runtimeReady)
      return t("Runtime Studio is not available yet.", "Runtime Studio hiện chưa sẵn sàng.");
    if (id === 3 && requiresRuntime && !runtimeEvidenceSatisfied)
      return t(
        "Finish MAVIS Runtime Studio and create a verified receipt before submitting.",
        "Hoàn tất MAVIS Runtime Studio và tạo receipt đã xác minh trước khi nộp bài.",
      );
    return undefined;
  };
  const labHref = (step: 1 | 2 | 3, extraView?: InlineC4View) =>
    `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignmentId)}&step=${step}${extraView ? `&view=${extraView}` : ""}${preview ? "&preview=1" : ""}`;
  const rawSidebarItems: OutlineItemData[] =
    moduleItems.length > 0
      ? moduleItems.map((item) => ({
          id: item.id,
          type: item.type as OutlineItemData["type"],
          title: item.title,
          description: item.description,
          position: item.position,
          assignmentId: item.assignmentId,
          required: item.required,
          content: item.content,
        }))
      : lab
        ? [
            {
              id: `fallback-${lab.id}`,
              type: requiresRuntime ? "RUNTIME_LAB" : "STATIC_LAB",
              title: lab.title,
              position: 1,
              assignmentId: lab.id,
              required: true,
            },
          ]
        : [];
  const expandedModuleItems = expandModuleFlowItems(
    rawSidebarItems,
    assignments.data ?? [],
    locale,
    {
      courseCode: workspace?.code,
      modulePosition: currentModule?.position ?? lab?.labOrder,
    },
  );
  const flowItemHref = (item: OutlineItemData): string => {
    if (item.assignmentId && ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type)) {
      const targetAssignmentId = item.assignmentId;
      const isSameAssignment = targetAssignmentId === assignmentId;
      const resolvedStep = resolveLabStepForItem(item, requiresRuntime);
      const targetStepHref = (targetStep: 1 | 2 | 3) =>
        isSameAssignment
          ? labHref(targetStep)
          : `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(targetAssignmentId)}&step=${targetStep}${preview ? "&preview=1" : ""}`;
      if (resolvedStep === 2 && requiresRuntime && !preview) {
        return buildStudioLiveHref({
          workspaceId,
          assignmentId: targetAssignmentId,
          mode: "student",
          returnTo: `/roadmap?workspace=${encodeURIComponent(workspaceId)}`,
          sessionId: isSameAssignment ? verifiedStudioSession?.id || undefined : undefined,
        });
      }
      return targetStepHref(resolvedStep);
    }
    return `/roadmap?workspace=${encodeURIComponent(workspaceId)}&item=${encodeURIComponent(item.id)}`;
  };
  const { prevItem: prevFlowItem, nextItem: nextFlowItem } = resolveLabModuleNeighbors(
    expandedModuleItems,
    {
      assignmentId,
      displayedStep,
      requiresRuntime,
    },
  );
  const modulePrevNav = prevFlowItem
    ? { label: prevFlowItem.title, href: flowItemHref(prevFlowItem) }
    : {
        label: t("Course Syllabus", "Lộ trình khóa học"),
        href: `/roadmap?workspace=${encodeURIComponent(workspaceId)}`,
      };
  const moduleNextNav = nextFlowItem
    ? { label: nextFlowItem.title, href: flowItemHref(nextFlowItem) }
    : null;
  const activeStepMeta = resolveStepMeta(displayedStep, {
    hasReferenceArch,
    isTheoryOnlyLab,
    requiresRuntime,
  });

  useEffect(() => {
    if (workspaceId && workspaceId !== selection.workspaceId) selection.setWorkspaceId(workspaceId);
  }, [selection, workspaceId]);

  if (!workspaceId)
    return (
      <p className="text-sm text-muted-foreground">
        {t("Select a course first.", "Hãy chọn khóa học trước.")}
      </p>
    );

  if (
    client.mode === "backend" &&
    (!isUuidSegment(workspaceId) || (assignmentId && !isUuidSegment(assignmentId)))
  ) {
    return (
      <div
        role="alert"
        className="mx-auto max-w-lg space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm"
      >
        <p className="font-semibold text-foreground">
          {t("Invalid Lab link", "Đường dẫn bài Lab không hợp lệ")}
        </p>
        <p className="text-muted-foreground">
          {t(
            "The workspace or Lab identifier in this URL is invalid. Return to My Courses to open an enrolled Lab.",
            "Mã lớp học hoặc mã bài Lab trong đường dẫn không hợp lệ. Hãy quay lại Khóa học của tôi để mở bài Lab.",
          )}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link
            href={resolveBackHrefFromScopes({
              returnTo: params.get("returnTo"),
              scopes: [
                LIST_RETURN_SCOPES.COURSES,
                LIST_RETURN_SCOPES.ALL_COURSES,
                LIST_RETURN_SCOPES.HOME,
              ],
              fallback: "/courses",
              allowedPrefixes: ["/courses", "/all-courses", "/home"],
            })}
          >
            {t("Back to My Courses", "Quay lại Khóa học của tôi")}
          </Link>
        </Button>
      </div>
    );
  }

  if (client.mode === "backend") {
    if (roadmap.isError)
      return <ErrorState error={roadmap.error} onRetry={() => void roadmap.refetch()} />;
    if (assignments.isError)
      return <ErrorState error={assignments.error} onRetry={() => void assignments.refetch()} />;
    if (!roadmap.data) return <LoadingState />;
    const lockedRoadmapItem = roadmap.data.labs.find((item) => item.assignmentId === assignmentId);
    if (
      !preview &&
      roadmap.data.guided &&
      (!lockedRoadmapItem || lockedRoadmapItem.state === "LOCKED")
    ) {
      const priorLab = lockedRoadmapItem
        ? roadmap.data.labs.find((item) => item.position === lockedRoadmapItem.position - 1)
        : undefined;
      return (
        <div role="alert" className="mx-auto max-w-lg space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-5 text-sm">
          <p className="font-semibold text-foreground">
            {lockedRoadmapItem?.reason === "COURSE_ARCHIVED"
              ? t("This course has been archived", "Khóa học đã kết thúc và lưu trữ")
              : lockedRoadmapItem?.reason === "COURSE_INACTIVE"
                ? t("This course is temporarily paused", "Lớp học đang tạm ngưng hoạt động")
                : t("This Lab is currently locked", "Bài Lab này hiện đang bị khóa")}
          </p>
          <p className="text-muted-foreground">
            {lockedRoadmapItem?.reason === "COURSE_ARCHIVED"
              ? t(
                  "This archived course only allows reviewing Labs you have already passed.",
                  "Lớp học đã lưu trữ nên bạn chỉ có thể xem lại các bài Lab đã đạt.",
                )
              : lockedRoadmapItem?.reason === "COURSE_INACTIVE"
                ? t(
                    "Your lecturer temporarily paused this class. New Labs cannot be opened until the class is reactivated.",
                    "Giảng viên đang tạm ngưng lớp học. Bạn chỉ có thể xem lại bài đã đạt và chưa thể mở bài mới lúc này.",
                  )
                : priorLab
                  ? t(
                      `Complete and pass "${priorLab.title}" first to unlock this Lab.`,
                      `Bạn cần hoàn thành và đạt bài "${priorLab.title}" trước để mở khóa bài Lab này.`,
                    )
                  : t(
                      "Complete the preceding Lab in your roadmap first to unlock this Lab.",
                      "Bạn cần hoàn thành bài Lab trước trong lộ trình khóa học để mở khóa bài này.",
                    )}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href={`/roadmap${workspaceHref(workspaceId)}`}>
              {t("Back to course roadmap", "Quay về lộ trình khóa học")}
            </Link>
          </Button>
        </div>
      );
    }
    if (studentContext.isError) {
      const ctxErr = studentContext.error;
      if (ctxErr instanceof ApiError && ctxErr.status === 403) {
        const prereqTitle =
          ctxErr.details && typeof ctxErr.details["prerequisiteLabTitle"] === "string"
            ? ctxErr.details["prerequisiteLabTitle"]
            : undefined;
        return (
          <div role="alert" className="mx-auto max-w-lg space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-5 text-sm">
            <p className="font-semibold text-foreground">
              {prereqTitle
                ? t(
                    `Locked until you pass "${prereqTitle}"`,
                    `Đang khóa — cần hoàn thành "${prereqTitle}" trước`,
                  )
                : getLocalizedErrorMessage(ctxErr, locale)}
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href={`/roadmap${workspaceHref(workspaceId)}`}>
                {t("Back to course roadmap", "Quay về lộ trình khóa học")}
              </Link>
            </Button>
          </div>
        );
      }
      return <ErrorState error={ctxErr} onRetry={() => void studentContext.refetch()} />;
    }
  }

  return (
    <RequestState
      query={assignments}
      empty={!lab}
      emptyMessage={t(
        "Select a published Lab from the roadmap.",
        "Chọn một Lab đã công bố từ lộ trình.",
      )}
    >
      {workspace && lab && (
        <div className="space-y-3">
          <header className="mavis-hero-surface space-y-3 px-4 py-3.5 text-white sm:px-5" data-tour="student-lab-header">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs text-sky-100">
                <Link
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-white/25 bg-white/15 px-2.5 py-0.5 font-medium text-white transition-colors hover:bg-white/25"
                  href={`/roadmap?workspace=${encodeURIComponent(workspaceId)}`}
                >
                  ← {t("Back to course", "Quay lại khóa học")}
                </Link>
                <span className="hidden shrink-0 text-white/50 sm:inline">/</span>
                <span className="hidden max-w-[42%] truncate font-medium text-white/90 sm:inline">{workspace.name}</span>
                {currentModule && (
                  <>
                    <span className="hidden shrink-0 text-white/50 md:inline">/</span>
                    <span className="hidden min-w-0 flex-1 truncate text-sky-100 md:inline">
                      {/^(?:Module|Chương)\s+\d+/i.test(currentModule.title.trim())
                        ? currentModule.title
                        : `${t("Module", "Chương")} ${currentModule.position}: ${currentModule.title}`}
                    </span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <Sheet open={tocOpen} onOpenChange={setTocOpen}>
                  <SheetTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 whitespace-nowrap border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
                    >
                      <List className="mr-1.5 size-4" aria-hidden="true" />
                      {t("Contents", "Mục lục")}
                    </Button>
                  </SheetTrigger>
                <SheetContent side="left" className="flex flex-col gap-4">
                  <SheetHeader>
                    <SheetTitle>
                      {currentModule
                        ? currentModule.title
                        : t("Module contents", "Mục lục Module")}
                    </SheetTitle>
                  </SheetHeader>
                  <nav
                    aria-label={t("Module steps", "Nội dung Module")}
                    className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1"
                  >
                    {expandedModuleItems.map((item) => {
                      const isLabFlowItem = ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(
                        item.type,
                      );
                      const itemStep = isLabFlowItem
                        ? resolveLabStepForItem(item, requiresRuntime)
                        : null;
                      const isSameLabItem = !item.assignmentId || item.assignmentId === assignmentId;
                      const isCurrent =
                        isSameLabItem && itemStep !== null && itemStep === displayedStep;
                      const lockHint =
                        isSameLabItem && itemStep !== null && !stepAvailable(itemStep)
                          ? stepReason(itemStep)
                          : undefined;
                      const itemComplete =
                        isSameLabItem &&
                        ((itemStep === 1 && hasReferenceArch && Boolean(activeModelId)) ||
                          (itemStep === 2 && runtimeEvidenceSatisfied) ||
                          (itemStep === 3 && hasSubmitted));
                      return lockHint ? (
                        <button
                          key={item.id}
                          type="button"
                          disabled
                          aria-disabled="true"
                          title={lockHint}
                          className="block w-full cursor-not-allowed rounded-lg px-2.5 py-2 text-left text-xs text-muted-foreground/60 opacity-70"
                        >
                          <span className="flex items-start justify-between gap-1.5">
                            <span className="line-clamp-2 min-w-0 flex-1">{item.title}</span>
                          </span>
                        </button>
                      ) : (
                        <Link
                          key={item.id}
                          href={flowItemHref(item)}
                          title={lockHint}
                          aria-current={isCurrent ? "step" : undefined}
                          onClick={() => setTocOpen(false)}
                          className={`block rounded-lg px-2.5 py-2 text-xs transition-colors ${
                            isCurrent
                              ? "bg-emerald-100 font-semibold text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          }`}
                        >
                          <span className="flex items-start justify-between gap-1.5">
                            <span className="line-clamp-2 min-w-0 flex-1">{item.title}</span>
                            {itemComplete && (
                              <CheckCircle2
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </Link>
                      );
                    })}
                  </nav>
                  <Button asChild variant="outline" size="sm" className="w-full shrink-0">
                    <Link
                      href={`/roadmap?workspace=${encodeURIComponent(workspaceId)}`}
                      onClick={() => setTocOpen(false)}
                    >
                      {t("Back to course", "Quay lại khóa học")}
                    </Link>
                  </Button>
                </SheetContent>
                </Sheet>
                {activeModelId && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSourceViewerOpen(true)}
                      className="shrink-0 whitespace-nowrap border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
                    >
                      <Code2 className="mr-1.5 size-4" aria-hidden="true" />
                      {t("View source code", "Xem mã nguồn")}
                    </Button>
                    <SourceCodeViewerDialog
                      open={sourceViewerOpen}
                      onOpenChange={setSourceViewerOpen}
                      modelId={activeModelId}
                      title={lab.title}
                    />
                  </>
                )}
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {lab.title}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge
                  variant="outline"
                  className="border-white/30 bg-white/15 font-mono text-[11px] text-white"
                >
                  {t("Class", "Lớp")} {workspace.code || "—"}
                </Badge>
                <Badge className="border-teal-300/35 bg-teal-400/20 text-[11px] font-medium text-teal-50">
                  {requiresRuntime
                    ? t("Studio Live Practice Lab", "Lab thực hành Studio Live")
                    : isTheoryOnlyLab
                      ? t("Theory Only Lab", "Lab lý thuyết")
                      : t("Theory & Quiz Lab", "Lab lý thuyết & Quiz")}
                </Badge>
                {preview && <Badge variant="warning">{t("Preview", "Xem trước")}</Badge>}
              </div>
            </div>
            <div
              aria-label={t("Lab actions", "Thao tác Lab")}
              className="flex flex-wrap items-center justify-between gap-2.5"
            >
              {(roadmap.data?.labs.length ?? 0) > 1 ? (
                <div className="w-full min-w-0 sm:w-auto">
                  <label className="sr-only" htmlFor="lab-switcher">
                    {t("Switch Lab", "Chuyển bài Lab")}
                  </label>
                  <select
                    id="lab-switcher"
                    value={lab.id}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      if (nextId) {
                        router.push(
                          `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(nextId)}&step=1${preview ? "&preview=1" : ""}`,
                        );
                      }
                    }}
                    className="h-8 w-full max-w-full truncate rounded-lg border border-white/30 bg-white/15 px-2.5 text-xs leading-tight text-white outline-none hover:bg-white/25 sm:w-auto sm:min-w-[240px] sm:max-w-[380px] md:max-w-[440px]"
                  >
                    {(roadmap.data?.labs ?? []).map((item) => {
                      const icon =
                        item.state === "PASSED" ? "✅" : item.state === "LOCKED" ? "🔒" : "▶️";
                      const optionTitle = /^Lab\s+\d+/i.test(item.title.trim())
                        ? item.title
                        : `Lab ${item.position}: ${item.title}`;
                      return (
                        <option
                          key={item.assignmentId}
                          value={item.assignmentId}
                          disabled={item.state === "LOCKED" && !preview}
                          className="bg-slate-900 text-white"
                        >
                          {icon} {optionTitle}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
                >
                  <Link
                    href={`/submissions?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(lab.id)}`}
                  >
                    {t("Submissions & Grades", "Bài nộp & Điểm")}
                  </Link>
                </Button>
                {isLecturer && (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
                  >
                    <Link
                      href={`/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignmentId)}&step=${displayedStep}${preview ? "&preview=0" : "&preview=1"}`}
                    >
                      {preview
                        ? t("Exit preview", "Thoát xem trước")
                        : t("Preview as student", "Xem trước như sinh viên")}
                    </Link>
                  </Button>
                )}
                {isLecturer && (
                  <Button asChild size="sm" className="bg-white text-slate-950 hover:bg-sky-50">
                    <Link
                      href={`/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(lab.id)}`}
                    >
                      {t("Edit Lab", "Chỉnh sửa Lab")}
                    </Link>
                  </Button>
                )}
              </div>
            </div>
            {preview && (
              <p
                role="status"
                className="mt-3 rounded-md border border-amber-300/40 bg-amber-500/20 px-3 py-2 text-xs leading-5 text-amber-100"
              >
                {t(
                  "Preview mode is read-only. Quiz attempts, runtime sessions and submissions are not created.",
                  "Chế độ xem trước chỉ đọc. Không tạo lượt Quiz, phiên runtime hay bài nộp.",
                )}
              </p>
            )}
          </header>

          <div className="w-full min-w-0">
            <div className="min-w-0 space-y-5">
              {displayedStep !== 3 && (
                <div className="rounded-xl border bg-card px-4 py-3 shadow-xs">
                  <h2 className="text-base font-semibold text-foreground">
                    {t(activeStepMeta.title, activeStepMeta.titleVi)}
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t(activeStepMeta.description, activeStepMeta.descriptionVi)}
                  </p>
                </div>
              )}
              <StepContent
                requiresRuntime={requiresRuntime}
                hasReferenceArch={hasReferenceArch}
                isTheoryOnlyLab={isTheoryOnlyLab}
                runtimeReady={runtimeReady}
                runtimeSessionHref={labSessions[0] ? runtimeLink(labSessions[0].id) : null}
                studioHref={
                  verifiedStudioSession ? runtimeLink(verifiedStudioSession.id) + "&studio=1" : null
                }
                studioVerified={Boolean(verifiedStudioSession)}
                studioSessionId={verifiedStudioSession?.id}
                studioSessions={studioSessionsList}
                labMode={lab.labMode ?? (requiresRuntime ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ")}
                isStudent={!isLecturer}
                preview={preview}
                hasActiveAnalysisJob={Boolean(
                  jobs.data?.some((job) =>
                    ["queued", "processing", "running"].includes(String(job.status)),
                  ),
                )}
                step={displayedStep}
                workspaceId={workspaceId}
                labId={lab.id}
                labOrder={lab.labOrder}
                labTitle={lab.title}
                labInstructions={
                  moduleItems.find(
                    (item) =>
                      item.type === "ESSAY" &&
                      typeof item.content?.["prompt"] === "string" &&
                      String(item.content["prompt"]).trim().length > 0,
                  )?.content?.["prompt"]
                    ? String(
                        moduleItems.find(
                          (item) =>
                            item.type === "ESSAY" &&
                            typeof item.content?.["prompt"] === "string" &&
                            String(item.content["prompt"]).trim().length > 0,
                        )?.content?.["prompt"],
                      ).trim()
                    : lab.instructions || studentContext.data?.assignment?.description || ""
                }
                moduleTheoryItems={moduleItems
                  .filter((item) => item.type === "THEORY")
                  .map((item) => ({
                    id: item.id,
                    title: item.title,
                    body: typeof item.content?.["body"] === "string" ? item.content["body"] : "",
                  }))
                  .filter((item) => item.body.trim().length > 0)}
                moduleQuizHref={
                  moduleQuizItem
                    ? `/roadmap?workspace=${encodeURIComponent(workspaceId)}&item=${encodeURIComponent(moduleQuizItem.id)}`
                    : `/roadmap?workspace=${encodeURIComponent(workspaceId)}&item=${encodeURIComponent(`lab-quiz:${lab.id}`)}`
                }
                modulePrevNav={modulePrevNav}
                moduleNextNav={moduleNextNav}
                moduleId={currentModule?.id}
                nextModuleHref={nextModuleHref}
                nextModuleTitle={nextModule?.title}
                projectId={projectId}
                referenceProjectId={referenceProjectId}
                modelQuery={modelQuery}
                referenceModelQuery={referenceModelQuery}
                snapshotId={referenceSnapshotId}
                modelId={activeModelId}
                modelRevision={activeModelRevision}
                referenceArchitecture={refArch}
                inlineReferenceModel={inlineReferenceModel}
                activeLens={activeLens}
                inlineC4View={inlineC4View}
                onSelectInlineC4View={handleSelectInlineC4View}
                onOpenC1C3View={(view) => {
                  handleSelectInlineC4View(view);
                  router.push(labHref(1, view));
                }}
                studentContext={studentContext.data}
                studentContextLoading={
                  studentContext.isLoading ||
                  studentContext.isFetching ||
                  studentStudioSessions.isLoading ||
                  studentStudioSessions.isFetching
                }
              />
            </div>
          </div>
        </div>
      )}
    </RequestState>
  );
}

function RuntimeEvidenceStatus({
  complete,
  label,
  detail,
}: {
  complete: boolean;
  label: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border bg-muted/20 p-3">
      <div className="flex items-center gap-2 font-medium">
        <span
          className={
            complete
              ? "flex size-5 items-center justify-center rounded-full bg-emerald-500 text-white"
              : "flex size-5 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
          }
          aria-hidden="true"
        >
          {complete ? <Check className="size-3" /> : "!"}
        </span>
        {label}
      </div>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{detail}</p>
    </div>
  );
}

function StepContent({
  step,
  workspaceId,
  labId,
  labOrder,
  labTitle,
  labInstructions,
  moduleTheoryItems,
  moduleQuizHref,
  modulePrevNav,
  moduleNextNav,
  moduleId,
  nextModuleHref,
  nextModuleTitle,
  projectId,
  referenceProjectId,
  modelQuery,
  referenceModelQuery,
  snapshotId,
  modelId,
  modelRevision,
  isStudent,
  preview,
  runtimeReady,
  studioVerified,
  studioSessionId,
  studioSessions,
  labMode,
  requiresRuntime,
  hasReferenceArch,
  isTheoryOnlyLab,
  referenceArchitecture,
  inlineReferenceModel,
  activeLens,
  inlineC4View,
  onSelectInlineC4View,
  onOpenC1C3View,
  studentContext,
  studentContextLoading,
}: {
  step: 1 | 2 | 3;
  workspaceId: string;
  labId: string;
  labOrder?: number | null | undefined;
  labTitle?: string | undefined;
  labInstructions?: string | undefined;
  moduleTheoryItems?: Array<{ id: string; title: string; body: string }> | undefined;
  moduleQuizHref: string;
  modulePrevNav: { label: string; href: string };
  moduleNextNav: { label: string; href: string } | null;
  moduleId?: string | undefined;
  nextModuleHref?: string | undefined;
  nextModuleTitle?: string | undefined;
  projectId: string;
  referenceProjectId?: string | undefined;
  modelQuery: string | null;
  referenceModelQuery?: string | null | undefined;
  snapshotId?: string | undefined;
  modelId?: string | undefined;
  modelRevision?: number | undefined;
  isStudent?: boolean | undefined;
  preview?: boolean | undefined;
  hasActiveAnalysisJob?: boolean | undefined;
  runtimeReady: boolean;
  runtimeSessionHref: string | null;
  studioHref: string | null;
  studioVerified: boolean;
  studioSessionId?: string | undefined;
  studioSessions: StudentLabStudioSession[];
  labMode: string;
  requiresRuntime: boolean;
  hasReferenceArch: boolean;
  isTheoryOnlyLab: boolean;
  referenceArchitecture: StudentLabReferenceArchitecture | null;
  inlineReferenceModel?: ArchitecturalModel | undefined;
  activeLens: ModuleAuditLens;
  inlineC4View: InlineC4View;
  onSelectInlineC4View: (view: InlineC4View) => void;
  onOpenC1C3View: (view: InlineC4View) => void;
  studentContext?: StudentLabContext | undefined;
  studentContextLoading?: boolean | undefined;
}) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const client = useApi();
  const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null);
  const [inlineC3Service, setInlineC3Service] = useState<string | undefined>(undefined);
  const [lensFocusEnabled, setLensFocusEnabled] = useState<boolean>(false);
  const [activeLensChipId, setActiveLensChipId] = useState<string | null>(null);
  const [graphHiddenCategories, setGraphHiddenCategories] = useState<GraphCategory[]>([]);
  const initializedLensModelKeyRef = useRef<string | null>(null);
  const [impactAnalysisOpen, setImpactAnalysisOpen] = useState(false);
  const [impactHighlightIds, setImpactHighlightIds] = useState<string[]>([]);
  const [svgImpactHighlight, setSvgImpactHighlight] = useState<ImpactHighlight | null>(null);
  const [tutorInput, setTutorInput] = useState("");
  const [tutorLoading, setTutorLoading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [tutorHistory, setTutorHistory] = useState<
    Array<{ role: "user" | "assistant"; content: string }>
  >([]);
  const [tutorReply, setTutorReply] = useState<{
    question: string;
    answer: string;
    blocked?: boolean;
    provider?: string;
    citations?: string[];
  } | null>(null);
  const runtimeConfigurationMissing = step === 2 && !requiresRuntime;
  const runtimePrerequisiteMissing =
    step === 2 && requiresRuntime && !runtimeReady && !preview && !studentContextLoading;
  const runtimeUnavailable = runtimeConfigurationMissing || runtimePrerequisiteMissing;
  const [runtimeConfigurationDialogOpen, setRuntimeConfigurationDialogOpen] = useState(false);
  const [phaseIssue, setPhaseIssue] = useState<LabPhaseIssueKind | null>(null);
  const [phaseIssueDialogOpen, setPhaseIssueDialogOpen] = useState(false);
  const shownAutomaticIssueKeys = useRef(new Set<string>());

  useEffect(() => {
    setRuntimeConfigurationDialogOpen(runtimeUnavailable);
  }, [runtimeUnavailable]);

  const activeStudioSessionId = studioSessionId ?? studioSessions[0]?.id ?? "";
  const studioStateQuery = useApiQuery(
    "studioState",
    { sessionId: activeStudioSessionId },
    {
      enabled:
        client.mode === "backend" &&
        (step === 2 || step === 3) &&
        requiresRuntime &&
        !preview &&
        Boolean(activeStudioSessionId),
      poll: step === 2 && requiresRuntime && Boolean(activeStudioSessionId),
    },
  );

  const liveStudioVerified =
    studioVerified ||
    // Keep Evidence Review available for an existing frozen WF-04 submission
    // even when the original runtime session is no longer present in the list.
    Boolean(studentContext?.latestSubmission) ||
    Boolean(
      studioStateQuery.data?.receiptDigest ||
      studioStateQuery.data?.executionStatus === "COMPLETED",
    ) ||
    studioSessions.some((s) => s.id === activeStudioSessionId && s.studioVerified);
  const verifiedSessionForSubmit =
    studioSessionId ?? (liveStudioVerified ? activeStudioSessionId : undefined);
  const previewParam = preview ? "&preview=1" : "";
  const runtimeEvidence = activeStudioSessionId ? studioStateQuery.data : undefined;
  const isStudioEvidenceLoading = Boolean(activeStudioSessionId) && studioStateQuery.isLoading;
  const quizTotalQuestions =
    studentContext?.quiz?.questions?.length ??
    studentContext?.latestSubmission?.courseQuizEvidence?.questionCount ??
    studentContext?.latestSubmission?.frozenQuizTotalQuestions ??
    null;
  const quizPassed =
    studentContext?.quiz?.passed === true ||
    studentContext?.quiz?.latestStatus === "PASSED";
  const rawQuizCorrect = studentContext?.quiz?.latestCorrectCount ?? null;
  const bestPassedQuizCorrect = studentContext?.quiz?.bestPassedCorrectCount ?? null;
  const frozenQuizCorrect =
    studentContext?.latestSubmission?.courseQuizEvidence?.correctCount ??
    studentContext?.latestSubmission?.frozenQuizCorrectCount ??
    null;
  const quizCorrectCount = quizPassed
    ? bestPassedQuizCorrect != null && bestPassedQuizCorrect > 0
      ? bestPassedQuizCorrect
      : studentContext?.quiz?.latestStatus === "PASSED" &&
          rawQuizCorrect != null &&
          rawQuizCorrect > 0
        ? rawQuizCorrect
        : frozenQuizCorrect != null && frozenQuizCorrect > 0
          ? frozenQuizCorrect
          : null
    : rawQuizCorrect;
  const quizSummary = studentContext?.quiz
    ? {
        passed: quizPassed,
        passPercent: studentContext.quiz.passPercent ?? 70,
        latestStatus: studentContext.quiz.latestStatus,
        correctCount: quizCorrectCount,
        totalQuestions: quizTotalQuestions,
      }
    : undefined;
  const submitHref = `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&step=3${previewParam}#lab-submit`;
  const standaloneStudioHref = buildStudioLiveHref({
    workspaceId,
    assignmentId: labId,
    mode: "student",
    returnTo: `/roadmap?workspace=${encodeURIComponent(workspaceId)}`,
    sessionId: activeStudioSessionId || undefined,
  });
  const runtimeEvidenceHref =
    requiresRuntime && !preview
      ? standaloneStudioHref
      : `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&step=2${previewParam}`;
  const shouldAutoOpenStudio =
    step === 2 && requiresRuntime && runtimeReady && !preview && client.mode === "backend";
  useEffect(() => {
    if (!shouldAutoOpenStudio) return;
    router.replace(standaloneStudioHref);
  }, [router, shouldAutoOpenStudio, standaloneStudioHref]);

  const resolvedModelProjectId =
    referenceArchitecture?.projectId ??
    studentContext?.assignment?.referenceSource?.projectId ??
    (referenceProjectId || projectId);
  const fallbackModelQuery = useApiQuery(
    "model",
    {
      modelId: modelId ?? "",
      ...(resolvedModelProjectId ? { projectId: resolvedModelProjectId } : {}),
    },
    { enabled: !inlineReferenceModel && Boolean(modelId) && Boolean(studentContext) && step === 1 },
  );
  const activeModel = inlineReferenceModel ?? fallbackModelQuery.data;
  const adaptedLens = useMemo(
    () => adaptAuditLensToModel(activeLens, activeModel),
    [activeLens, activeModel],
  );

  const lensFocus = useMemo(
    () => computeActiveLensFocus(adaptedLens, activeModel),
    [adaptedLens, activeModel],
  );
  const diagramFocusFilter = useMemo(
    () => ({
      active: lensFocusEnabled && adaptedLens.dimOthersByDefault,
      focusNodeIds: lensFocus.focusNodeIds,
      focusEdgeIds: lensFocus.focusEdgeIds,
    }),
    [lensFocusEnabled, adaptedLens.dimOthersByDefault, lensFocus],
  );
  const lensFocusNodeIdList = useMemo(
    () => Array.from(lensFocus.focusNodeIds),
    [lensFocus.focusNodeIds],
  );
  const lensFocusEdgeIdList = useMemo(
    () => Array.from(lensFocus.focusEdgeIds),
    [lensFocus.focusEdgeIds],
  );

  useEffect(() => {
    const lensKey = `${labId}:${adaptedLens.track}:${adaptedLens.moduleIndex}:${activeModel?.id ?? "none"}`;
    if (initializedLensModelKeyRef.current === lensKey) return;
    initializedLensModelKeyRef.current = lensKey;

    setLensFocusEnabled(false);
    setActiveLensChipId(null);
    setTutorReply(null);
    setTutorHistory([]);
    setTutorInput("");
    setImpactAnalysisOpen(false);
    setImpactHighlightIds([]);
    setSvgImpactHighlight(null);
    setInspectorTab("overview");
    setGraphHiddenCategories([]);

    if (!activeModel) {
      setInlineC3Service(undefined);
      setSelectedGraphId(null);
      return;
    }

    const targetService = resolveModelElementByName(
      activeModel,
      adaptedLens.defaultC3ServiceName,
    );
    setInlineC3Service(targetService?.id);
    setSelectedGraphId(null);
  }, [labId, adaptedLens, activeModel]);

  const handleSelectLensChip = (chip: AuditLensQuickChip) => {
    setActiveLensChipId(chip.id);
    onSelectInlineC4View(chip.targetView);

    if (chip.graphHiddenCategories) {
      setGraphHiddenCategories(chip.graphHiddenCategories);
    } else if (chip.targetView === "GRAPH" && adaptedLens.defaultGraphHiddenCategories) {
      setGraphHiddenCategories(adaptedLens.defaultGraphHiddenCategories);
    }

    if (activeModel && chip.targetServiceName) {
      const svc = resolveModelElementByName(activeModel, chip.targetServiceName);
      if (svc) {
        setInlineC3Service(svc.id);
      }
    }

    if (activeModel && chip.targetNodeName) {
      const node = resolveModelElementByName(activeModel, chip.targetNodeName);
      if (node) {
        setSelectedGraphId(node.id);
        setInspectorTab("overview");
      }
    }

    if (adaptedLens.dimOthersByDefault) {
      setLensFocusEnabled(true);
    }
  };

  const activeDiagramMermaid = useMemo(() => {
    if (inlineC4View === "GRAPH") return null;
    const match = referenceArchitecture?.diagrams.find(
      (d) =>
        d.level?.toUpperCase() === inlineC4View ||
        d.notation?.toUpperCase() === `C4_${inlineC4View}`,
    );
    if (match?.mermaidDsl?.trim()) return match.mermaidDsl;
    return synthesizeFallbackMermaid(activeModel, inlineC4View);
  }, [activeModel, inlineC4View, referenceArchitecture?.diagrams]);

  const hasSubmittedLab = Boolean(studentContext?.latestSubmission?.id);
  const jumpToSubmissionBox = () => {
    const submissionBox = document.getElementById("lab-submit");
    if (!submissionBox) return;
    submissionBox.scrollIntoView({ behavior: "smooth", block: "start" });
    submissionBox.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    window.history.replaceState(null, "", submitHref);
  };
  const next = step < 3 ? ((step + 1) as 2 | 3) : undefined;
  const nextStep = step === 1 && !requiresRuntime ? 3 : next;
  const prevStep: 1 | 2 = step === 3 && !requiresRuntime ? 1 : ((step - 1) as 1 | 2);
  const nextAvailable =
    nextStep !== undefined && !(step === 2 && requiresRuntime && !liveStudioVerified && !preview);
  const needsSandboxBootstrap = Boolean(
    !preview &&
    activeStudioSessionId &&
    studioStateQuery.isSuccess &&
    (studioStateQuery.data.executionStatus === "FAILED" ||
      (studioStateQuery.data.services.length === 0 &&
        !studioStateQuery.data.telemetry &&
        !(studioStateQuery.data as Record<string, unknown>)["simulatedSandbox"])),
  );
  const normalizedSelectedId = selectedGraphId?.replace(/^projection:/, "") ?? selectedGraphId;
  const selectedElement =
    activeModel?.elements.find((item) => item.id === selectedGraphId) ??
    activeModel?.elements.find((item) => item.id === normalizedSelectedId) ??
    (activeModel && normalizedSelectedId
      ? resolveModelElementByName(activeModel, normalizedSelectedId)
      : undefined);
  const step1FocusedName =
    selectedElement?.name ??
    activeModel?.elements.find((item) => item.id === inlineC3Service)?.name;
  useEffect(() => {
    if (!step1FocusedName) return;
    try {
      sessionStorage.setItem("mavis.studio.step1-focus", step1FocusedName);
    } catch {
      // ignore storage restrictions
    }
  }, [step1FocusedName]);
  const selectedConnection =
    activeModel?.edges.find((item) => item.id === selectedGraphId) ??
    activeModel?.edges.find((item) => item.id === normalizedSelectedId) ??
    activeModel?.edges.find((item) =>
      selectedGraphId ? item.underlyingEdgeIds?.includes(selectedGraphId) : false,
    );
  const selectedArchitectureLabel =
    selectedElement?.name ??
    (selectedConnection
      ? `${activeModel?.elements.find((item) => item.id === selectedConnection.from)?.name ?? selectedConnection.from} → ${activeModel?.elements.find((item) => item.id === selectedConnection.to)?.name ?? selectedConnection.to}`
      : null);
  const selectedTutorElement = selectedElement ?? activeModel?.elements[0];
  const closeImpactAnalysis = () => {
    setImpactAnalysisOpen(false);
    setImpactHighlightIds([]);
    setSvgImpactHighlight(null);
  };
  useEffect(() => {
    if (inlineC4View !== "GRAPH" && impactAnalysisOpen) {
      setImpactAnalysisOpen(false);
      setImpactHighlightIds([]);
    }
  }, [impactAnalysisOpen, inlineC4View]);
  useEffect(() => {
    if (!selectedGraphId) {
      setSvgImpactHighlight(null);
      setImpactHighlightIds([]);
    }
  }, [selectedGraphId]);
  const askAiTutor = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || tutorLoading) return;
    const targetId =
      selectedElement?.id ??
      selectedConnection?.id ??
      normalizedSelectedId ??
      activeModel?.elements[0]?.id ??
      activeModel?.edges[0]?.id ??
      "";
    if (!activeModel || !targetId) {
      setTutorReply({
        question: q,
        answer: t(
          "Static architecture model is still loading. Try again once C1–C3 elements appear.",
          "Mô hình kiến trúc tĩnh đang tải. Hãy thử lại sau khi các phần tử C1–C3 hiển thị.",
        ),
        blocked: false,
        provider: "model-pending",
      });
      return;
    }
    const ctx = buildThreeESubjectContext({ model: activeModel, selectedId: targetId });
    const refEvidences: Evidence[] = (referenceArchitecture?.evidences ?? []).map((ev) => ({
      id: ev.id,
      origin: "persisted" as const,
      kind: "source" as const,
      sourceType: ev.sourceType ?? undefined,
      location: ev.locator ?? "Source",
      snippet: ev.excerpt ?? "",
      complete: true,
    }));
    const concreteEvidences = collectConcreteThreeEEvidences(activeModel, ctx, refEvidences);
    const deterministic3E = buildDeterministicThreeESimplified(
      activeModel,
      ctx,
      concreteEvidences,
      [],
      locale,
    );
    const threeEAiCtx = buildThreeEAiContext(activeModel, ctx, concreteEvidences, []);
    const citations = threeEAiCtx.codeSnippets
      .map((snippet) => cleanDisplaySourceLocator(snippet.locator))
      .filter(Boolean)
      .slice(0, 3);
    const guard = checkThreeEScopeGuardrail(q, threeEAiCtx, locale);
    if (!guard.allowed && guard.refusalMessage) {
      setTutorReply({
        question: q,
        answer: guard.refusalMessage,
        blocked: true,
        provider: "scope-guardrail",
      });
      return;
    }
    setTutorLoading(true);
    try {
      const res = await fetch("/api/ai-diagram-semantics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelVersionId: activeModel.id,
          projectId: activeModel.projectId,
          scopeKey: `lab:${labId}`,
          threeEChat: {
            threeEContext: threeEAiCtx,
            currentExplanation: {
              explainSimple: deterministic3E.explainSimple,
              exploreSimple: deterministic3E.exploreSimple,
              evaluateSimple: deterministic3E.evaluateSimple,
            },
            history: tutorHistory.slice(-4),
            question: q,
            locale,
          },
        }),
      });
      const data = (res.ok ? await res.json() : null) as {
        answer?: string;
        blocked?: boolean;
        provider?: string;
      } | null;
      const fallbackSummary = [deterministic3E.explainSimple, deterministic3E.exploreSimple]
        .filter(Boolean)
        .join(" ");
      const answer = data?.answer?.trim() || fallbackSummary;
      const blocked = Boolean(data?.blocked);
      setTutorReply({
        question: q,
        answer,
        blocked,
        provider: data?.provider ?? "ast-skeleton",
        citations,
      });
      if (!blocked) {
        setTutorHistory((prev) => [
          ...prev.slice(-4),
          { role: "user", content: q },
          { role: "assistant", content: answer },
        ]);
      }
    } catch {
      const fallbackSummary = [deterministic3E.explainSimple, deterministic3E.evaluateSimple]
        .filter(Boolean)
        .join(" ");
      setTutorReply({
        question: q,
        answer: fallbackSummary,
        blocked: false,
        provider: "ast-skeleton",
        citations,
      });
    } finally {
      setTutorLoading(false);
    }
  };

  const tutorAssistantPanel = (
    <div id="lab-ai-tutor" aria-label={t("MAVIS AI Assistant", "Trợ lý MAVIS AI")} className="space-y-3">
      <div className="rounded-xl bg-primary/5 px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-primary">
          {t("Current context", "Ngữ cảnh hiện tại")}
        </p>
        <p className="mt-1 text-sm font-medium">
          {selectedArchitectureLabel ??
            selectedTutorElement?.name ??
            t("Architecture overview", "Tổng quan kiến trúc")}
        </p>
      </div>
      <div className="space-y-3">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void askAiTutor(tutorInput);
          }}
        >
          <Input
            value={tutorInput}
            onChange={(event) => setTutorInput(event.target.value)}
            disabled={tutorLoading}
            className="h-10 rounded-full text-xs"
            aria-label={t("Ask the AI Architecture Tutor", "Đặt câu hỏi cho Trợ lý AI Kiến trúc")}
            placeholder={t(
              `Ask about ${selectedArchitectureLabel ?? selectedTutorElement?.name ?? "this service"} coupling or source…`,
              `Hỏi về phụ thuộc, vai trò hoặc mã nguồn của ${selectedArchitectureLabel ?? selectedTutorElement?.name ?? "dịch vụ này"}…`,
            )}
          />
          <Button
            type="submit"
            size="icon"
            className="size-10 shrink-0 rounded-full"
            disabled={tutorLoading || !tutorInput.trim()}
            aria-label={t("Send question", "Gửi câu hỏi")}
          >
            <SendHorizontal className="size-4" aria-hidden="true" />
          </Button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto px-2.5 py-1 text-left text-[11px] leading-4"
            disabled={tutorLoading}
            onClick={() => {
              const subjectName =
                selectedArchitectureLabel ?? selectedTutorElement?.name ?? "this architecture";
              const promptText = t(
                `Explain the architectural role, dependencies, and source evidence of ${subjectName}.`,
                `Giải thích vai trò kiến trúc, các phụ thuộc và bằng chứng mã nguồn của ${subjectName}.`,
              );
              setTutorInput(promptText);
              void askAiTutor(promptText);
            }}
          >
            {t("Role & dependencies", "Vai trò & phụ thuộc")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto px-2.5 py-1 text-left text-[11px] leading-4"
            disabled={tutorLoading}
            onClick={() => {
              const subjectName =
                selectedArchitectureLabel ?? selectedTutorElement?.name ?? "this component";
              const promptText = t(
                `What breaks or gets impacted if ${subjectName} becomes unavailable?`,
                `Nếu ${subjectName} ngừng hoạt động thì các thành phần nào bị ảnh hưởng?`,
              );
              setTutorInput(promptText);
              void askAiTutor(promptText);
            }}
          >
            {t("Failure impact", "Ảnh hưởng nếu gián đoạn")}
          </Button>
        </div>
        {tutorReply &&
          (tutorReply.blocked ? (
            <div
              role="alert"
              className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <p className="font-semibold">
                {t("Outside Diagram Scope", "Ngoài phạm vi sơ đồ kiến trúc")}
              </p>
              <p className="leading-5">{tutorReply.answer}</p>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs dark:border-teal-800 dark:bg-teal-950/20">
              <p className="flex items-center gap-1.5 font-semibold text-teal-950 dark:text-teal-200">
                <Bot className="size-4" aria-hidden="true" /> MAVIS AI
              </p>
              <MarkdownPreview markdown={tutorReply.answer} compact />
              {tutorReply.citations && tutorReply.citations.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("Cited source evidence:", "Bằng chứng mã nguồn tham chiếu:")}{" "}
                  <span className="break-all font-mono">{tutorReply.citations.join(" · ")}</span>
                </p>
              )}
            </div>
          ))}
      </div>
    </div>
  );

  const openPhaseIssue = (issue: LabPhaseIssueKind) => {
    setPhaseIssue(issue);
    setPhaseIssueDialogOpen(true);
  };
  const phaseIssueContent = (() => {
    switch (phaseIssue) {
      case "static-data":
        return {
          title: t("Static Studio data could not load", "Không tải được dữ liệu Static Studio"),
          description: t(
            "The curated architecture data is unavailable, so C1–C3 evidence cannot be reviewed safely.",
            "Dữ liệu kiến trúc đã chọn lọc hiện không tải được nên chưa thể kiểm tra evidence C1–C3 an toàn.",
          ),
          recovery: t(
            "Refresh the Lab first. If this persists, copy the report for your lecturer to check the reference snapshot.",
            "Hãy tải lại Lab trước. Nếu lỗi vẫn còn, sao chép báo cáo để giảng viên kiểm tra snapshot tham chiếu.",
          ),
          actionLabel: t("Review Static Studio", "Xem lại Static Studio"),
          action: () =>
            document
              .getElementById("lab-static-workspace")
              ?.scrollIntoView({ behavior: "smooth", block: "start" }),
        };
      case "runtime-configuration":
        return {
          title: t("Runtime Studio configuration is missing", "Runtime Studio chưa được cấu hình"),
          description: t(
            "This Lab has no ready Runtime Studio topology, so the practical exercise cannot start.",
            "Lab này chưa có topology Runtime Studio sẵn sàng nên chưa thể bắt đầu phần thực hành.",
          ),
          recovery: t(
            "This needs lecturer configuration. Copy the report and send it to your lecturer, then return after the Studio exercise is prepared.",
            "Trường hợp này cần giảng viên cấu hình. Hãy sao chép báo cáo gửi giảng viên rồi quay lại sau khi Studio exercise sẵn sàng.",
          ),
          actionLabel: t("Back to Lab", "Quay lại Lab"),
          action: () => undefined,
        };
      case "runtime-guidance":
      case "runtime-failed":
        return {
          title:
            phaseIssue === "runtime-failed"
              ? t(
                  "Runtime Studio session needs attention",
                  "Phiên Runtime Studio cần được kiểm tra",
                )
              : t("Need help with Runtime Studio?", "Cần hỗ trợ với Runtime Studio?"),
          description:
            phaseIssue === "runtime-failed"
              ? t(
                  "The current Studio Live session did not start or finish cleanly, so its session results are not ready yet.",
                  "Phiên Studio Live chưa khởi chạy hoặc hoàn tất đúng, nên dữ liệu thực hành chưa được lưu.",
                )
              : t(
                  "Studio Live is where you run the scenario, interact with services, and save your session results.",
                  "Studio Live là nơi bạn thao tác trực tiếp trên kịch bản và lưu lại kết quả thực hành.",
                ),
          recovery: t(
            "Open Studio Live, run the allowed Stop, Start, or Scale actions, capture a snapshot, and click Finish Studio.",
            "Mở Studio Live, kiểm tra phiên, dùng các thao tác Stop, Start hoặc Scale, chụp một snapshot rồi nhấn Hoàn tất Studio.",
          ),
          actionLabel: t("Open Runtime Studio", "Mở Runtime Studio"),
          action: () => router.push(standaloneStudioHref),
        };
      case "evidence-missing":
      case "submission-runtime":
        return {
          title: t("Runtime evidence is incomplete", "Chưa đủ dữ liệu thực hành Studio"),
          description: t(
            "Complete a MAVIS Studio Live session before submitting this Module.",
            "Bạn cần hoàn thành một phiên Studio Live trước khi nộp bài.",
          ),
          recovery: t(
            "Return to Studio Live, finish your scenario, capture at least one snapshot, and click Finish Studio.",
            "Quay lại Studio Live, chạy xong kịch bản, chụp ít nhất một ảnh minh họa rồi nhấn Hoàn tất Studio.",
          ),
          actionLabel: t("Return to Runtime Studio", "Quay lại Runtime Studio"),
          action: () => router.push(runtimeEvidenceHref),
        };
      case "submission-failed":
        return {
          title: t("Lab submission could not be saved", "Không thể lưu bài nộp Lab"),
          description: t(
            "Your draft remains saved in this browser so you can retry safely.",
            "Bản nháp vẫn được giữ trong trình duyệt này để bạn có thể thử lại an toàn.",
          ),
          recovery: t(
            "Check your summary reflection and attached Studio session, then try submitting again.",
            "Kiểm tra lại nội dung tổng hợp và phiên Studio đính kèm, rồi thử nộp lại.",
          ),
          actionLabel: t("Retry submission", "Thử nộp lại"),
          action: jumpToSubmissionBox,
        };
      case "submission-explanation":
        return {
          title: t("Your Lab explanation is required", "Bạn cần nhập nội dung tổng hợp"),
          description: t(
            "Please write a concise summary of your observations and key takeaways before submitting.",
            "Hãy viết phần tổng hợp kiến thức và những gì bạn quan sát được trước khi nộp bài.",
          ),
          recovery: t(
            "Write your summary in the submission box and click Submit Module.",
            "Nhập nội dung tổng hợp vào khung bài nộp rồi nhấn Nộp bài.",
          ),
          actionLabel: t("Go to submission", "Đi tới phần nộp bài"),
          action: jumpToSubmissionBox,
        };
      default:
        return {
          title: t("Need help with Static Studio?", "Cần hỗ trợ với Static Studio?"),
          description: t(
            "Static Studio is for reviewing C1–C3 architecture, source evidence, and your Reverse BFS impact hypothesis.",
            "Static Studio dùng để xem kiến trúc C1–C3, mã nguồn liên quan và giả thuyết tác động Reverse BFS.",
          ),
          recovery: t(
            "Inspect the selected node or connection, read its evidence, then compare Reverse BFS with the dependency graph before moving on.",
            "Hãy kiểm tra node hoặc kết nối đã chọn, đọc mã nguồn đối chiếu rồi so sánh Reverse BFS với đồ thị phụ thuộc trước khi chuyển bước.",
          ),
          actionLabel: t("Open impact hypothesis", "Mở giả thuyết tác động"),
          action: () => {
            if (!selectedGraphId && activeModel?.elements.length) {
              const firstSvc =
                activeModel.elements.find((e) => e.elementType === "SERVICE_CONTAINER") ??
                activeModel.elements[0];
              if (firstSvc) setSelectedGraphId(firstSvc.id);
            }
            setInspectorTab("relationships");
            onSelectInlineC4View("GRAPH");
            setImpactAnalysisOpen(true);
            requestAnimationFrame(() => {
              document
                .getElementById("lab-static-impact")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          },
        };
    }
  })();
  useEffect(() => {
    if (
      phaseIssueDialogOpen &&
      liveStudioVerified &&
      (phaseIssue === "evidence-missing" || phaseIssue === "submission-runtime")
    ) {
      setPhaseIssueDialogOpen(false);
    }
  }, [phaseIssueDialogOpen, liveStudioVerified, phaseIssue]);

  useEffect(() => {
    // Step 3 already displays an inline Studio recovery card when runtime evidence is missing,
    // so avoid stacking a redundant blocking dialog on top of it.
    const automaticIssue =
      step === 1 && fallbackModelQuery.isError
        ? "static-data"
        : step === 2 && needsSandboxBootstrap
          ? "runtime-failed"
          : null;
    if (!automaticIssue || shownAutomaticIssueKeys.current.has(`${step}:${automaticIssue}`)) return;
    shownAutomaticIssueKeys.current.add(`${step}:${automaticIssue}`);
    openPhaseIssue(automaticIssue);
  }, [
    fallbackModelQuery.isError,
    needsSandboxBootstrap,
    step,
  ]);

  return (
    <>
      <Dialog
        open={runtimeConfigurationDialogOpen}
        onOpenChange={setRuntimeConfigurationDialogOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {runtimeConfigurationMissing
                ? t("Runtime Studio is not configured", "Runtime Studio chưa được cấu hình")
                : t("Complete the Module Quiz first", "Hãy hoàn thành Quiz Module trước")}
            </DialogTitle>
            <DialogDescription>
              {runtimeConfigurationMissing
                ? t(
                    "Runtime Studio is not ready for this Lab yet. Please contact your lecturer.",
                    "Runtime Studio chưa sẵn sàng cho Lab này. Hãy liên hệ giảng viên.",
                  )
                : t(
                    "Pass the Module Quiz to unlock Runtime Studio.",
                    "Đạt Quiz của Module để mở khóa Runtime Studio.",
                  )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {runtimeConfigurationMissing && !isStudent && (
              <Button asChild>
                <Link
                  href={`/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&tab=studio`}
                >
                  {t("Configure Runtime Studio", "Cấu hình Runtime Studio")}
                </Link>
              </Button>
            )}
            {runtimePrerequisiteMissing && (
              <Button asChild>
                <Link href={moduleQuizHref}>
                  {t("Go to Module Quiz", "Đi tới Quiz của Module")}
                </Link>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => setRuntimeConfigurationDialogOpen(false)}
            >
              {t("Close", "Đóng")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={phaseIssueDialogOpen} onOpenChange={setPhaseIssueDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{phaseIssueContent.title}</DialogTitle>
            <DialogDescription>{phaseIssueContent.recovery}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setPhaseIssueDialogOpen(false);
                phaseIssueContent.action();
              }}
            >
              {phaseIssueContent.actionLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {step === 1 && (
        <div className="space-y-5">
          {hasReferenceArch ? (
            <>
              <section
                id="lab-static-workspace"
                data-tour="student-lab-workspace"
                className="scroll-mt-36 space-y-4 rounded-xl border bg-card p-4 sm:p-5"
                aria-label={t("Architecture workspace", "Không gian kiến trúc")}
              >
                <div data-tour="student-lab-lens">
                  <ModuleAuditLensBar
                    lens={adaptedLens}
                    activeView={inlineC4View}
                    activeChipId={activeLensChipId}
                    focusEnabled={lensFocusEnabled}
                    onToggleFocus={() => setLensFocusEnabled((prev) => !prev)}
                    onSelectChip={handleSelectLensChip}
                  />
                </div>
                <div
                  data-tour="student-lab-views"
                  className="flex flex-wrap gap-2"
                  role="tablist"
                  aria-label={t("Architecture views", "Góc nhìn kiến trúc")}
                >
                  {(
                    [
                      { id: "CONTEXT", label: "C1 System Context" },
                      { id: "CONTAINER", label: "C2 Container" },
                      { id: "COMPONENT", label: "C3 Component" },
                      {
                        id: "GRAPH",
                        label: t("Service Dependency Graph", "Đồ thị phụ thuộc Service"),
                      },
                    ] as const
                  ).map((tab) => (
                    <Button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={inlineC4View === tab.id}
                      size="sm"
                      variant={inlineC4View === tab.id ? "default" : "outline"}
                      onClick={() => {
                        setActiveLensChipId(null);
                        if (activeModel) {
                          const synced = syncSelectionForDiagramKind(
                            activeModel,
                            selectedGraphId,
                            tab.id,
                          );
                          if (synced !== selectedGraphId) setSelectedGraphId(synced);
                        }
                        onSelectInlineC4View(tab.id);
                      }}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>

                {inlineC4View !== "GRAPH" ? (
                  activeModel && activeModel.elements.length > 0 ? (
                    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
                      <div className="min-w-0">
                        <ArchitectureDiagrams
                          model={activeModel}
                          guidedStatic
                          controlledKind={inlineC4View}
                          controlledService={inlineC3Service}
                          onServiceChange={(svcId) => {
                            setActiveLensChipId(null);
                            setInlineC3Service(svcId);
                          }}
                          onKindChange={(nextKind, svcId) => {
                            if (svcId) setInlineC3Service(svcId);
                            if (
                              nextKind === "CONTEXT" ||
                              nextKind === "CONTAINER" ||
                              nextKind === "COMPONENT"
                            ) {
                              if (activeModel) {
                                const synced = syncSelectionForDiagramKind(
                                  activeModel,
                                  selectedGraphId,
                                  nextKind,
                                );
                                if (synced !== selectedGraphId) setSelectedGraphId(synced);
                              }
                              onSelectInlineC4View(nextKind);
                            }
                          }}
                          hideKindSelector
                          systemName={resolveSystemName({
                            elements: activeModel.elements,
                            modelSystemName: activeModel.systemName ?? referenceArchitecture?.systemName,
                            repositoryUrl: activeModel.repositoryUrl,
                            explicitSystemName: referenceArchitecture?.projectName || undefined,
                            fallback: activeModel.label || "Analyzed system",
                          })}
                          selectedId={selectedGraphId}
                          onSelect={setSelectedGraphId}
                          focusFilter={diagramFocusFilter}
                          impactHighlight={svgImpactHighlight}
                        />
                      </div>
                      <aside
                        data-tour="student-lab-inspector"
                        className="min-w-0 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto"
                      >
                        <div className="space-y-3">
                          <ElementDetailsPanel
                            model={activeModel}
                            selectedId={selectedGraphId}
                            diagramKind={inlineC4View}
                            systemName={resolveSystemName({
                              elements: activeModel.elements,
                              modelSystemName: activeModel.systemName ?? referenceArchitecture?.systemName,
                              repositoryUrl: activeModel.repositoryUrl,
                              explicitSystemName: referenceArchitecture?.projectName || undefined,
                              fallback: activeModel.label || "Analyzed system",
                            })}
                            onSelect={setSelectedGraphId}
                            aiPanel={tutorAssistantPanel}
                            activeTab={inspectorTab}
                            onTabChange={setInspectorTab}
                            onExplainWithAi={() => setInspectorTab("ai")}
                            onHighlightImpact={setImpactHighlightIds}
                            onClearHighlight={() => {
                              setSvgImpactHighlight(null);
                              setImpactHighlightIds([]);
                            }}
                            onImpactHighlightChange={(hl) => {
                              setSvgImpactHighlight(hl);
                              setImpactHighlightIds(
                                hl ? [hl.targetId, ...hl.hop1Ids, ...hl.hop2Ids] : [],
                              );
                            }}
                            onInspectServiceC3={
                              inlineC4View === "CONTAINER"
                                ? (svcId) => {
                                    setInlineC3Service(svcId);
                                    onSelectInlineC4View("COMPONENT");
                                  }
                                : undefined
                            }
                          />
                        </div>
                      </aside>
                    </div>
                  ) : activeDiagramMermaid ? (
                    <div className="space-y-4">
                      <DiagramPreview
                        title={`C4 ${inlineC4View}`}
                        content={activeDiagramMermaid}
                        format="MERMAID"
                        style="clean"
                      />
                    </div>
                  ) : studentContextLoading || fallbackModelQuery.isPending ? (
                    <div className="space-y-4">
                      <p
                        role="status"
                        className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground"
                      >
                        {t("Loading architecture diagram…", "Đang tải sơ đồ kiến trúc…")}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                        {t(
                          "Diagram projection is loading or unavailable for this view; switch to Dependency Graph to inspect elements.",
                          "Chưa có dữ liệu sơ đồ cho góc nhìn này; hãy chuyển sang Đồ thị phụ thuộc để kiểm tra.",
                        )}
                      </p>
                    </div>
                  )
                ) : activeModel ? (
                  <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
                    <div className="min-w-0 overflow-x-auto">
                      <ArchitectureGraph
                        model={activeModel}
                        guidedStatic
                        selectedId={selectedGraphId}
                        onSelect={setSelectedGraphId}
                        highlightIds={impactHighlightIds}
                        onClearHighlight={() => setImpactHighlightIds([])}
                        hiddenCategories={graphHiddenCategories}
                        onHiddenCategoriesChange={setGraphHiddenCategories}
                        lensFocusActive={lensFocusEnabled && activeLens.dimOthersByDefault}
                        lensFocusNodeIds={lensFocusNodeIdList}
                        lensFocusEdgeIds={lensFocusEdgeIdList}
                      />
                    </div>
                    <aside
                      data-tour="student-lab-inspector"
                      className="min-w-0 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto"
                    >
                      <div className="space-y-3">
                        <ElementDetailsPanel
                          model={activeModel}
                          selectedId={selectedGraphId}
                          diagramKind="GRAPH"
                          systemName={resolveSystemName({
                            elements: activeModel.elements,
                            modelSystemName: activeModel.systemName ?? referenceArchitecture?.systemName,
                            repositoryUrl: activeModel.repositoryUrl,
                            explicitSystemName: referenceArchitecture?.projectName || undefined,
                            fallback: activeModel.label || "Analyzed system",
                          })}
                          onSelect={setSelectedGraphId}
                          aiPanel={tutorAssistantPanel}
                          activeTab={inspectorTab}
                          onTabChange={setInspectorTab}
                          onExplainWithAi={() => setInspectorTab("ai")}
                          onHighlightImpact={setImpactHighlightIds}
                          onClearHighlight={() => {
                            setSvgImpactHighlight(null);
                            setImpactHighlightIds([]);
                          }}
                          onImpactHighlightChange={(hl) => {
                            setSvgImpactHighlight(hl);
                            setImpactHighlightIds(
                              hl ? [hl.targetId, ...hl.hop1Ids, ...hl.hop2Ids] : [],
                            );
                          }}
                        />
                      </div>
                    </aside>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("Loading architectural model…", "Đang tải mô hình kiến trúc…")}
                  </p>
                )}
              </section>

              {impactAnalysisOpen && selectedElement && (
                <section
                  id="lab-static-impact"
                  className="rounded-xl border bg-card p-4 sm:p-5"
                  aria-label={t("Static impact analysis", "Phân tích tác động tĩnh")}
                >
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold">
                        {t("Impact analysis", "Phân tích tác động")}
                      </h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {t(
                          `Potential dependency impact for ${selectedElement.name}. Results are static, not verified runtime behavior.`,
                          `Tác động phụ thuộc tiềm năng của ${selectedElement.name}. Đây là kết quả tĩnh, chưa phải hành vi runtime đã xác minh.`,
                        )}
                      </p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={closeImpactAnalysis}>
                      {t("Close analysis", "Đóng phân tích")}
                    </Button>
                  </div>
                  <Step2StaticImpact
                    key={selectedElement.id}
                    projectId={resolvedModelProjectId}
                    modelId={modelId}
                    modelQuery={modelQuery}
                    sourceLink={`/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&step=1${previewParam}`}
                    inlineModel={activeModel}
                    waitForContext={studentContextLoading}
                    onOpenC1C3View={onOpenC1C3View}
                    initialTargetId={selectedElement.id}
                    onImpactChange={setImpactHighlightIds}
                    onFocusElement={(elementId) => setSelectedGraphId(elementId)}
                  />
                </section>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {labInstructions?.trim() || (moduleTheoryItems && moduleTheoryItems.length > 0) ? (
                <DetailPanel
                  title={t("Lesson & Reading Material", "Nội dung Lý thuyết & Tài liệu đọc")}
                >
                  <div className="space-y-5">
                    {labInstructions?.trim() && (
                      <div className="rounded-xl border bg-background p-4 sm:p-5">
                        <MarkdownPreview markdown={labInstructions} />
                      </div>
                    )}
                    {moduleTheoryItems?.map((item) => (
                      <article
                        key={item.id}
                        className="space-y-2 rounded-xl border bg-background p-4 sm:p-5"
                      >
                        <h4 className="text-sm font-semibold text-foreground">{item.title}</h4>
                        <MarkdownPreview markdown={item.body} />
                      </article>
                    ))}
                  </div>
                </DetailPanel>
              ) : (
                <div className="rounded-xl border border-dashed bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
                  {t(
                    "Theory-focused Lab — no reference repository or static C1–C3 diagrams are attached to this Lab.",
                    "Lab tập trung vào lý thuyết — không yêu cầu mã nguồn tham chiếu hay sơ đồ C1–C3.",
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {step === 3 && (
        <div
          className="space-y-4"
          aria-label={t("Summary and submission", "Xem lại và xác nhận nộp bài")}
        >
          {requiresRuntime && !liveStudioVerified && !preview && studentContextLoading ? (
            <LoadingState label={t("Loading submission status…", "Đang tải trạng thái bài nộp…")} />
          ) : requiresRuntime && !liveStudioVerified && !preview ? (
            <div data-tour="student-submit-gate">
            <DetailPanel
              title={t("Studio practice required", "Hoàn thành phiên thực hành MAVIS Studio")}
            >
              <p className="text-sm leading-6 text-muted-foreground">
                {t(
                  "Complete the MAVIS Studio Live session and capture a snapshot or video before submitting.",
                  "Hãy hoàn tất phiên thực hành MAVIS Studio Live và chụp ảnh hoặc quay video minh chứng trước khi nộp bài.",
                )}
              </p>
              <Button asChild size="sm" variant="outline" className="mt-4">
                <Link href={runtimeEvidenceHref}>
                  {t("Open MAVIS Studio", "Mở MAVIS Studio")}
                </Link>
              </Button>
            </DetailPanel>
            </div>
          ) : !preview && labMode !== "LEGACY" ? (
            <LabSubmissionV2
              workspaceId={workspaceId}
              assignmentId={labId}
              labOrder={labOrder}
              labTitle={labTitle}
              labMode={labMode}
              dueAt={studentContext?.assignment?.dueAt}
              essayPrompt={labInstructions}
              studioInstructions={studentContext?.studioExercise?.instructions ?? undefined}
              studioSessionData={requiresRuntime ? runtimeEvidence : undefined}
              capturedSnapshots={requiresRuntime ? (runtimeEvidence?.snapshots ?? []) : []}
              runtimeSessionId={verifiedSessionForSubmit}
              capturedSnapshotCount={
                requiresRuntime ? (runtimeEvidence?.snapshots?.length ?? 0) : undefined
              }
              studioStateLoading={requiresRuntime && isStudioEvidenceLoading}
              runtimeEvidenceHref={requiresRuntime ? runtimeEvidenceHref : undefined}
              initialSubmission={studentContext?.latestSubmission}
              initialReview={studentContext?.latestReview}
              hasReferenceArch={hasReferenceArch}
              quizSummary={quizSummary}
              nextModuleHref={nextModuleHref}
              nextModuleTitle={nextModuleTitle}
              onRequestHelp={(reason) => openPhaseIssue(reason)}
            />
          ) : (
            <DetailPanel title={t("Review & Submit Lab", "Xem lại & Xác nhận nộp bài")}>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Preview mode does not create submissions.",
                  "Chế độ xem trước không tạo bài nộp.",
                )}
              </p>
            </DetailPanel>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          {!runtimeReady && !preview ? (
            <DetailPanel
              title={t("Runtime Studio is not available", "Runtime Studio chưa sẵn sàng")}
            >
              <p className="text-sm text-muted-foreground">
                {t(
                  "Complete the required course work, then return here to start MAVIS Runtime Studio.",
                  "Hoàn tất các yêu cầu của khóa học, sau đó quay lại đây để bắt đầu MAVIS Runtime Studio.",
                )}
              </p>
            </DetailPanel>
          ) : (
            <>
              {requiresRuntime && (
                <DetailPanel title={t("MAVIS Studio Live", "MAVIS Studio Live")}>
                  {preview ? (
                    <p className="text-sm text-muted-foreground">
                      {t(
                        "Preview shows the Studio Live launchpad & Submission step. Starting student runtime sessions is disabled in preview mode.",
                        "Chế độ xem trước hiển thị khu vực mở Studio Live & Nộp bài. Khởi chạy phiên runtime của sinh viên bị tắt khi xem trước.",
                      )}
                    </p>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {shouldAutoOpenStudio
                                ? t("Opening MAVIS Studio Live…", "Đang chuyển vào MAVIS Studio Live…")
                                : t("Interactive Studio Live", "Thực hành MAVIS Studio Live")}
                            </span>
                            {liveStudioVerified ? (
                              <Badge variant="success">
                                {t("Studio completed", "Đã hoàn thành Studio")}
                              </Badge>
                            ) : (
                              <Badge variant="warning">
                                {t("Ready to launch", "Sẵn sàng thực hành")}
                              </Badge>
                            )}
                            {activeStudioSessionId && (
                              <code className="rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                                {activeStudioSessionId.slice(0, 10)}
                              </code>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {t(
                              "Open Studio Live to interact with the running services and finish your lab activity before submitting.",
                              "Mở MAVIS Studio Live để thao tác trực tiếp trên hệ thống và hoàn tất thực hành trước khi sang bước Nộp bài.",
                            )}
                          </p>
                        </div>
                        <Button
                          asChild
                          size="lg"
                          className="shrink-0 bg-emerald-600 px-5 text-white hover:bg-emerald-500"
                        >
                          <Link href={standaloneStudioHref}>
                            {liveStudioVerified
                              ? t("Re-open Studio Live", "Mở lại Studio Live")
                              : t("Open Studio Live", "Mở Studio Live")}
                            <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
                          </Link>
                        </Button>
                      </div>

                      {studentContext?.studioExercise && (
                        <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">
                          <h3 className="font-semibold">{t("Studio exercise", "Đề Studio")}</h3>
                          {studentContext.studioExercise.instructions && (
                            <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                              {studentContext.studioExercise.instructions}
                            </p>
                          )}
                        </section>
                      )}
                    </div>
                  )}
                </DetailPanel>
              )}
            </>
          )}
        </div>
      )}

      <div
        data-tour="student-lab-footer"
        className="mt-6 flex items-center justify-between gap-4 rounded-xl border bg-card p-3 shadow-xs sm:p-4"
      >
        <Button asChild size="sm" variant="outline" title={modulePrevNav.label}>
          <Link href={modulePrevNav.href}>
            <ChevronLeft className="mr-1 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("Previous", "Trước")}</span>
          </Link>
        </Button>
        {step === 3 ? (
          hasSubmittedLab || preview ? (
            <Button
              asChild
              size="sm"
              title={moduleNextNav?.label ?? nextModuleTitle ?? t("Course Syllabus", "Lộ trình khóa học")}
            >
              <Link
                href={
                  moduleNextNav?.href ??
                  nextModuleHref ??
                  `/roadmap?workspace=${encodeURIComponent(workspaceId)}`
                }
              >
                <span>{t("Next", "Tiếp theo")}</span>
                <ChevronRight className="ml-1 h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            </Button>
          ) : null
        ) : (
          <Button
            asChild={nextAvailable}
            size="sm"
            disabled={!nextAvailable}
            title={moduleNextNav?.label}
          >
            {nextAvailable ? (
              <Link
                href={
                  moduleNextNav?.href ??
                  (step === 1 && requiresRuntime && !preview
                    ? standaloneStudioHref
                    : `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&step=${nextStep}${previewParam}`)
                }
              >
                <span>{t("Next", "Tiếp theo")}</span>
                <ChevronRight className="ml-1 h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            ) : (
              <span>
                {t("Finish Studio to continue", "Hoàn tất Studio để tiếp tục")}
              </span>
            )}
          </Button>
        )}
      </div>
    </>
  );
}
