"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  FileText,
  HelpCircle,
  List,
  Lock,
  Play,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/shared/data";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { ErrorState, RequestState } from "@/components/shared/request-state";
import { useApi, useApiQuery, useSession } from "@/hooks/use-api";
import { resolveSystemName } from "@/lib/architecture/system-name";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  formatCourseLabTitle,
  formatCoursePlainText,
  formatTenScaleScore,
} from "@/lib/format/course-display";
import {
  computeCourseProgressSummary,
  readCompletedTheoryIds,
  theoryCompletionStorageKey,
  toggleCompletedTheoryId,
} from "@/lib/coursera-ui-helpers";
import { useCourseRoadmap, usePublishedCourse } from "@/features/workspaces/course-access";
import { useCourseQuiz } from "./course-quiz";
import {
  ChapterQuizRunner,
  hasPassedInlineQuiz,
  parseInlineQuizPassPercent,
  parseInlineQuizQuestions,
} from "./chapter-quiz-runner";
import { CourseEssayItemPanel, type RubricRow } from "./course-essay-panel";
import {
  buildCourseraModulesWithLabLinks,
  matchQuizQuestionsForItem,
  type OutlineItemData,
  type OutlineModuleData,
} from "./java-coursera-curriculum-data";
import {
  expandModuleFlowItems,
  resolveLabStepForItem,
  resolveModuleFlowKind,
} from "./module-steps";
import { buildStudioLiveHref } from "@/lib/runtime/studio-links";
import { CurriculumLibrary } from "./curriculum";
import { SourceCodeViewerDialog } from "@/features/architecture/source-code-viewer-dialog";
import {
  LIST_RETURN_SCOPES,
  appendReturnTo,
  buildUrlWithParams,
  rememberListReturnUrl,
  resolveBackHrefFromScopes,
  safeInternalReturnTo,
} from "@/lib/list-return-state";
import { ArchitectureDiagrams } from "@/features/architecture/architecture-diagrams";
import type { ImpactHighlight } from "@/features/architecture/architecture-svg-viewer";
import { syncSelectionForDiagramKind } from "@/features/architecture/diagram-catalog";
import {
  ArchitectureGraph,
  ElementDetailsPanel,
  type InspectorTab,
} from "@/features/architecture/components";
import type { Response } from "@/lib/api/contracts";

function isStandaloneDiagramItem(
  item: Pick<OutlineItemData, "type" | "assignmentId"> & {
    content?: Record<string, unknown> | undefined;
  },
) {
  return (
    !item.assignmentId &&
    (item.type === "STATIC_LAB" ||
      (item.type === "THEORY" &&
        item.content?.["lessonKind"] === "ARCHITECTURE" &&
        typeof item.content?.["referenceModelId"] === "string"))
  );
}

function formatSyllabusItemTitle(
  item: Pick<OutlineItemData, "title">,
  t: (en: string, vi: string) => string,
) {
  return item.title
    .replace(/^Quiz Gate\s*·\s*/i, `${t("Quiz", "Bài kiểm tra")} · `)
    .replace(
      /^(?:Tổng hợp & Nộp bài|Summary & Submit)(\s*·\s*|$)/i,
      `${t("Written Assignment & Submission", "Bài tập tự luận & Nộp bài")}$1`,
    );
}

function stripModulePrefix(title: string) {
  return title.replace(/^(?:Module|Chương|Chặng)\s+\d+\s*[:–—·.-]\s*/i, "").trim() || title;
}

function formatModuleHeading(position: number, title: string) {
  return `Module ${position}: ${stripModulePrefix(title)}`;
}

function formatSyllabusItemDescription(
  description: string | null | undefined,
  t: (en: string, vi: string) => string,
) {
  if (!description) return description;
  if (/Vượt qua\s+Quiz\s*Gate\s*\(\s*>=\s*70%\s*\)/i.test(description)) {
    return t(
      "Complete the quiz (>= 70%) to unlock the next hands-on lab.",
      "Đạt từ 70% trở lên bài trắc nghiệm để mở khóa bài thực hành tiếp theo.",
    );
  }
  return description.replace(/Quiz\s*Gate/gi, t("Quiz", "bài kiểm tra"));
}

function itemBadgeMeta(
  item: Pick<OutlineItemData, "id" | "type"> & { content?: Record<string, unknown> | undefined },
  t: (en: string, vi: string) => string,
) {
  switch (resolveModuleFlowKind(item)) {
    case "THEORY":
      return {
        label: t("Reading", "Lý thuyết"),
        pillClass:
          "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800",
      };
    case "STATIC_DIAGRAM":
      return {
        label: t("Interactive diagrams", "Sơ đồ tương tác"),
        pillClass:
          "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800",
      };
    case "QUIZ":
      return {
        label: t("Quiz", "Trắc nghiệm"),
        pillClass:
          "bg-sky-50 text-sky-800 border-sky-200 dark:bg-teal-950/40 dark:text-sky-300 dark:border-sky-800",
      };
    case "STUDIO_RUNTIME":
      return {
        label: t("Hands-on lab", "Thực hành"),
        pillClass:
          "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
      };
    default:
      return {
        label: t("Written assignment", "Bài tập tự luận"),
        pillClass:
          "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
      };
  }
}

export function StudentCourseSyllabus({
  workspace,
}: {
  workspace: Response<"workspaces">[number];
}) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const client = useApi();
  const session = useSession();
  const workspaceId = workspace.id;
  const workspaceRefresh = useApiQuery("workspaces", {}, { refreshMs: 120_000 });
  const currentWorkspace = workspaceRefresh.data?.find((candidate) => candidate.id === workspaceId) ?? workspace;
  const courseIsPaused = currentWorkspace.status === "INACTIVE";
  const courseIsArchived = currentWorkspace.status === "ARCHIVED";
  const [lockedItemId, setLockedItemId] = useState<string | null>(null);
  const lastWorkspaceRefreshRef = useRef<number>(Date.now());
  useEffect(() => {
    const refreshWorkspace = () => {
      const now = Date.now();
      if (now - lastWorkspaceRefreshRef.current < 60_000) return;
      lastWorkspaceRefreshRef.current = now;
      void workspaceRefresh.refetch();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshWorkspace();
    };
    window.addEventListener("focus", refreshWorkspace);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", refreshWorkspace);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [workspaceRefresh.refetch]);
  const theoryStorageKey = theoryCompletionStorageKey(session.data?.user?.id, workspaceId);
  const [completedTheoryIds, setCompletedTheoryIds] = useState<string[]>([]);
  useEffect(() => {
    setCompletedTheoryIds(readCompletedTheoryIds(theoryStorageKey));
  }, [theoryStorageKey]);
  const isTheoryCompleted = (itemId: string) => completedTheoryIds.includes(itemId);
  const toggleTheoryCompleted = (itemId: string) =>
    setCompletedTheoryIds((prev) => toggleCompletedTheoryId(theoryStorageKey, prev, itemId));
  const roadmap = useCourseRoadmap(workspaceId);
  const publishedCourse = usePublishedCourse(workspaceId);
  const assignmentsQuery = useApiQuery("assignments", { workspaceId });
  const submissionsQuery = useApiQuery("submissions", { workspaceId });
  const [activeTab, setActiveTab] = useState<"player" | "submissions" | "library">("player");

  const rawLabs = roadmap.data?.labs ?? [];
  const passedSubmissionAssignmentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const sub of submissionsQuery.data ?? []) {
      const passedByScore =
        sub.reviewStatus === "GRADED" &&
        typeof sub.reviewScore === "number" &&
        sub.reviewScore > 50;
      if (sub.labOutcome === "PASSED" || passedByScore) {
        ids.add(sub.assignmentId);
      }
    }
    return ids;
  }, [submissionsQuery.data]);
  const labs = useMemo(
    () =>
      rawLabs.map((item) =>
        item.state !== "PASSED" && passedSubmissionAssignmentIds.has(item.assignmentId)
          ? { ...item, state: "PASSED" as const, reason: null }
          : item,
      ),
    [rawLabs, passedSubmissionAssignmentIds],
  );
  const summary = computeCourseProgressSummary(labs);
  const defaultLabId = summary.nextActiveLab?.assignmentId ?? labs[0]?.assignmentId ?? "";
  const [selectedLabId, setSelectedLabId] = useState<string>("");
  const currentLabId =
    selectedLabId && labs.some((l) => l.assignmentId === selectedLabId)
      ? selectedLabId
      : defaultLabId;
  const selectedLab = labs.find((l) => l.assignmentId === currentLabId) ?? labs[0] ?? null;
  const selectedAssignment = (assignmentsQuery.data ?? []).find(
    (a) => a.id === selectedLab?.assignmentId,
  );
  const classAssignmentIds = new Set((assignmentsQuery.data ?? []).map((a) => a.id));
  const classSubmissions = (submissionsQuery.data ?? []).filter(
    (sub) =>
      sub.workspaceId === workspaceId ||
      (!sub.workspaceId && classAssignmentIds.has(sub.assignmentId)),
  );

  const isJavaCourseraWorkspace = workspace.code?.toUpperCase() === "JAVA-MS-2026";
  const syllabusModules: OutlineModuleData[] = useMemo(() => {
    const rawModules = publishedCourse.data?.snapshot?.modules;
    if (Array.isArray(rawModules) && rawModules.length > 0) {
      return rawModules.map((mod) => {
        const mappedItems: OutlineItemData[] = (mod.items ?? [])
          .filter((item) => item.type !== "ESSAY")
          .map((item) => ({
            id: item.id,
            type: item.type as OutlineItemData["type"],
            title: formatCoursePlainText(item.title),
            description: item.description ? formatCoursePlainText(item.description) : null,
            position: item.position,
            assignmentId: item.assignmentId ?? null,
            required: item.required,
            content: item.content,
            ...(typeof item.content?.["curriculumCode"] === "string"
              ? { curriculumCode: String(item.content["curriculumCode"]) }
              : {}),
            quizQuestions: (() => {
              if (item.type !== "QUIZ") return undefined;
              const inline = parseInlineQuizQuestions(item.content);
              if (inline.length > 0) return inline;
              return isJavaCourseraWorkspace && !item.assignmentId
                ? matchQuizQuestionsForItem(mod.position, item.title)
                : undefined;
            })(),
          }));
        const labItem = mappedItems.find(
          (item) =>
            item.assignmentId && ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type),
        );
        const expandedItems = expandModuleFlowItems(
          mappedItems,
          assignmentsQuery.data ?? [],
          locale,
          {
            courseCode: workspace.code,
            modulePosition: mod.position,
          },
        );
        return {
          id: mod.id,
          title: formatCoursePlainText(mod.title),
          description: mod.description ? formatCoursePlainText(mod.description) : null,
          position: mod.position,
          prerequisiteModuleId: mod.prerequisiteModuleId ?? null,
          labTitle: formatCoursePlainText(labItem?.title ?? mod.title),
          items: expandedItems,
        };
      });
    }
    if (publishedCourse.isPending) {
      return [];
    }
    if (!isJavaCourseraWorkspace) {
      return [];
    }
    return buildCourseraModulesWithLabLinks(assignmentsQuery.data ?? [], labs).map((mod) => ({
      ...mod,
      items: expandModuleFlowItems(mod.items, assignmentsQuery.data ?? [], locale, {
        courseCode: workspace.code,
        modulePosition: mod.position,
      }),
    }));
  }, [
    publishedCourse.data?.snapshot?.modules,
    publishedCourse.isPending,
    isJavaCourseraWorkspace,
    assignmentsQuery.data,
    labs,
    locale,
    workspace.code,
  ]);

  const flattenedItems = useMemo(
    () => syllabusModules.flatMap((mod) => mod.items.map((item) => ({ module: mod, item }))),
    [syllabusModules],
  );
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [selectedModuleId, setSelectedModuleId] = useState<string>("");
  const [tocOpen, setTocOpen] = useState<boolean>(false);
  const [sourceViewerOpen, setSourceViewerOpen] = useState<boolean>(false);
  const [practicePanel, setPracticePanel] = useState<"none" | "quiz" | "essay">("none");
  const isLearningWorkspace = selectedItemId !== "";

  useEffect(() => {
    setSelectedItemId("");
    setSelectedModuleId("");
    setSelectedLabId("");
    setTocOpen(false);
    setActiveTab("player");
    setPracticePanel("none");
  }, [workspaceId]);

  useEffect(() => {
    const requestedItemId = searchParams.get("item");
    if (requestedItemId) {
      const entry = flattenedItems.find((candidate) => candidate.item.id === requestedItemId);
      if (!entry) return;
      if (isItemLocked(entry.item)) {
        setSelectedItemId("");
        setSelectedModuleId(entry.module.id);
        setLockedItemId(entry.item.id);
        return;
      }
      setLockedItemId(null);
      setSelectedItemId(entry.item.id);
      setSelectedModuleId(entry.module.id);
      setPracticePanel("none");
      if (entry.item.assignmentId) setSelectedLabId(entry.item.assignmentId);
      return;
    }
    const requestedModuleId = searchParams.get("module");
    if (requestedModuleId) {
      const targetMod = syllabusModules.find((candidate) => candidate.id === requestedModuleId);
      if (targetMod) {
        setSelectedItemId("");
        setSelectedModuleId(targetMod.id);
        setActiveTab("player");
        setPracticePanel("none");
      }
    }
  }, [flattenedItems, searchParams, syllabusModules]);

  useEffect(() => {
    if (isLearningWorkspace && typeof window !== "undefined") {
      window.scrollTo({ top: 0 });
    }
  }, [isLearningWorkspace, selectedItemId]);

  const activeEntry =
    flattenedItems.find((entry) => entry.item.id === selectedItemId) ?? flattenedItems[0] ?? null;
  const activeModule = activeEntry?.module ?? null;
  const activeItem = activeEntry?.item ?? null;
  const activeModuleItemIndex =
    activeModule?.items.findIndex((item) => item.id === activeItem?.id) ?? -1;
  const prevItem =
    activeModule && activeModuleItemIndex > 0
      ? activeModule.items[activeModuleItemIndex - 1]
      : undefined;
  const prevEntry = activeModule && prevItem ? { module: activeModule, item: prevItem } : null;
  const nextItem =
    activeModule &&
    activeModuleItemIndex >= 0 &&
    activeModuleItemIndex < activeModule.items.length - 1
      ? activeModule.items[activeModuleItemIndex + 1]
      : undefined;
  const nextEntry = activeModule && nextItem ? { module: activeModule, item: nextItem } : null;
  const courseContentModule =
    syllabusModules.find((module) => module.id === selectedModuleId) ?? activeModule;
  const chapterQuizItem = activeModule?.items.find((i) => i.type === "QUIZ") ?? null;
  const chapterEssayItem = activeModule?.items.find((i) => i.type === "ESSAY") ?? null;
  const chapterLabItem =
    activeModule?.items.find((i) => ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(i.type)) ??
    null;
  const chapterAssignmentId =
    activeItem?.assignmentId ??
    chapterLabItem?.assignmentId ??
    chapterQuizItem?.assignmentId ??
    selectedLab?.assignmentId ??
    null;
  const activeLabRecord =
    (chapterAssignmentId ? labs.find((l) => l.assignmentId === chapterAssignmentId) : undefined) ??
    selectedLab;
  const lockedLabForItem = (item: OutlineItemData) => {
    if (item.type === "THEORY") return undefined;
    if (item.assignmentId) {
      const matched = labs.find((l) => l.assignmentId === item.assignmentId);
      if (matched) return matched.state === "LOCKED" ? matched : undefined;
    }
    const owner = syllabusModules.find((mod) =>
      mod.items.some((candidate) => candidate.id === item.id),
    );
    if (owner) {
      const ownerLabItem = owner.items.find(
        (candidate) =>
          candidate.assignmentId &&
          ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(candidate.type),
      );
      if (ownerLabItem?.assignmentId) {
        const ownerLab = labs.find((l) => l.assignmentId === ownerLabItem.assignmentId);
        if (ownerLab?.state === "LOCKED") return ownerLab;
      }
    }
    return undefined;
  };
  const activeModuleBackendQuizItem = courseContentModule?.items.find(
    (candidate) =>
      candidate.type === "QUIZ" && Boolean(candidate.assignmentId) && candidate.required !== false,
  );
  const activeModuleBackendQuizLocked = activeModuleBackendQuizItem
    ? Boolean(lockedLabForItem(activeModuleBackendQuizItem))
    : false;
  const activeModuleBackendQuiz = useCourseQuiz(
    workspaceId,
    activeModuleBackendQuizItem?.assignmentId ?? "",
    Boolean(
      client.mode === "backend" &&
      activeModuleBackendQuizItem?.assignmentId &&
      !activeModuleBackendQuizLocked &&
      session.data?.user?.role === "student",
    ),
  );
  const isBackendQuizPassed = (itemAssignmentId: string | null | undefined): boolean => {
    if (!itemAssignmentId) return false;
    if (labs.find((l) => l.assignmentId === itemAssignmentId)?.state === "PASSED") return true;
    if (itemAssignmentId !== activeModuleBackendQuizItem?.assignmentId) return false;
    return Boolean(
      activeModuleBackendQuiz.data?.passed === true ||
      activeModuleBackendQuiz.data?.runtimeUnlocked === true,
    );
  };
  const [inlineQuizTick, setInlineQuizTick] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onQuizUpdated = () => setInlineQuizTick((v) => v + 1);
    window.addEventListener("mavis:inline-quiz-updated", onQuizUpdated);
    return () => window.removeEventListener("mavis:inline-quiz-updated", onQuizUpdated);
  }, []);

  const isStandaloneQuizItemPassed = (
    item: Pick<OutlineItemData, "id" | "type" | "assignmentId" | "title">,
  ) => {
    void inlineQuizTick;
    if (item.type !== "QUIZ" || item.assignmentId) return false;
    if (client.mode === "backend") {
      return publishedCourse.data?.passedInlineQuizItemIds?.includes(item.id) === true;
    }
    return hasPassedInlineQuiz(session.data?.user?.id, workspaceId, item.id, [
      formatSyllabusItemTitle(item, t),
      item.title,
    ]);
  };

  const inlineQuizGateItemFor = (item: OutlineItemData): OutlineItemData | undefined => {
    const flowKind = resolveModuleFlowKind(item);
    if (flowKind !== "STUDIO_RUNTIME" && flowKind !== "MODULE_SUBMIT") return undefined;
    const owner = syllabusModules.find((mod) =>
      mod.items.some((candidate) => candidate.id === item.id),
    );
    if (!owner) return undefined;
    const itemIdx = owner.items.findIndex((candidate) => candidate.id === item.id);
    const labCountInOwner = new Set(
      owner.items
        .filter(
          (c) => c.assignmentId && ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(c.type),
        )
        .map((c) => c.assignmentId),
    ).size;
    // Scope standalone module Quiz Gates strictly to Labs placed AFTER the Quiz (single-lab modules keep gating that lab).
    const inlineQuiz = owner.items.find((candidate, candidateIdx) => {
      if (candidate.type !== "QUIZ" || candidate.assignmentId || candidate.required === false) {
        return false;
      }
      if (labCountInOwner <= 1) return true;
      return candidateIdx < itemIdx;
    });
    if (inlineQuiz && !isStandaloneQuizItemPassed(inlineQuiz)) {
      return inlineQuiz;
    }
    const backendQuiz = owner.items.find(
      (candidate) =>
        candidate.type === "QUIZ" &&
        Boolean(candidate.assignmentId) &&
        candidate.assignmentId === item.assignmentId &&
        candidate.required !== false,
    );
    if (
      backendQuiz &&
      client.mode === "backend" &&
      session.data?.user?.role === "student" &&
      !activeModuleBackendQuizLocked
    ) {
      if (backendQuiz.assignmentId === activeModuleBackendQuizItem?.assignmentId) {
        if (
          activeModuleBackendQuiz.isLoading ||
          (activeModuleBackendQuiz.data != null &&
            !isBackendQuizPassed(backendQuiz.assignmentId))
        ) {
          return backendQuiz;
        }
      } else if (!isBackendQuizPassed(backendQuiz.assignmentId)) {
        return backendQuiz;
      }
    }
    return undefined;
  };

  const isItemLockedLab = (item: OutlineItemData) =>
    Boolean(
      item.assignmentId &&
      ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type) &&
      labs.find((l) => l.assignmentId === item.assignmentId)?.state === "LOCKED",
    );
  const isItemLocked = (item: OutlineItemData) => {
    if (item.type === "THEORY") return false;
    if (item.type === "STATIC_LAB" && !item.assignmentId) return false;
    const linkedState = item.assignmentId
      ? labs.find((l) => l.assignmentId === item.assignmentId)?.state
      : undefined;
    if (linkedState === "PASSED") return false;
    if (courseIsPaused || courseIsArchived) return true;
    if (isItemLockedLab(item)) return true;
    if (inlineQuizGateItemFor(item)) return true;
    return Boolean(lockedLabForItem(item));
  };
  const returnToParam = searchParams.get("returnTo");
  const safeCourseReturnTo = safeInternalReturnTo(returnToParam, [
    "/courses",
    "/all-courses",
    "/home",
  ]);
  const roadmapBackScope = `roadmap-back:${workspaceId}`;
  const [backToCoursesHref, setBackToCoursesHref] = useState(
    () => safeCourseReturnTo ?? "/courses",
  );
  useEffect(() => {
    if (safeCourseReturnTo) {
      rememberListReturnUrl(roadmapBackScope, safeCourseReturnTo);
    }
    setBackToCoursesHref(
      resolveBackHrefFromScopes({
        returnTo: safeCourseReturnTo,
        scopes: [
          roadmapBackScope,
          LIST_RETURN_SCOPES.COURSES,
          LIST_RETURN_SCOPES.ALL_COURSES,
          LIST_RETURN_SCOPES.HOME,
        ],
        fallback: "/courses",
        allowedPrefixes: ["/courses", "/all-courses", "/home"],
      }),
    );
  }, [safeCourseReturnTo, roadmapBackScope]);

  const clearSelectedItem = (nextModuleId?: string | null) => {
    setSelectedItemId("");
    setLockedItemId(null);
    setPracticePanel("none");
    setTocOpen(false);
    router.replace(
      buildUrlWithParams("/roadmap", searchParams, {
        workspace: workspaceId,
        module: nextModuleId !== undefined ? nextModuleId : (searchParams.get("module") ?? null),
        item: null,
      }),
      { scroll: false },
    );
  };

  const selectCurriculumItem = (item: OutlineItemData) => {
    if (isItemLocked(item)) {
      return;
    }
    if (item.assignmentId && ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type)) {
      const linkedAssignment = (assignmentsQuery.data ?? []).find(
        (candidate) => candidate.id === item.assignmentId,
      );
      const itemRequiresRuntime = linkedAssignment
        ? linkedAssignment.requireRuntimeTrace === true ||
          linkedAssignment.labMode === "THEORY_QUIZ_STUDIO"
        : item.type === "RUNTIME_LAB";
      const targetStep = resolveLabStepForItem(item, itemRequiresRuntime);
      if (targetStep === 2 && itemRequiresRuntime) {
        router.push(
          buildStudioLiveHref({
            workspaceId,
            assignmentId: item.assignmentId,
            mode: "student",
            returnTo: appendReturnTo(
              `/roadmap?workspace=${encodeURIComponent(workspaceId)}`,
              safeCourseReturnTo,
            ),
          }),
        );
        return;
      }
      router.push(
        `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(item.assignmentId)}&step=${targetStep}`,
      );
      return;
    }
    setLockedItemId(null);
    setSelectedItemId(item.id);
    const owningModule = syllabusModules.find((module) =>
      module.items.some((candidate) => candidate.id === item.id),
    );
    if (owningModule) {
      setSelectedModuleId(owningModule.id);
    }
    setPracticePanel("none");
    if (item.assignmentId) {
      setSelectedLabId(item.assignmentId);
    }
    router.replace(
      buildUrlWithParams("/roadmap", searchParams, {
        workspace: workspaceId,
        module: owningModule?.id ?? null,
        item: item.id,
      }),
      { scroll: false },
    );
  };

  const lecturerNames = Array.from(
    new Set(
      [
        workspace.createdByName?.trim(),
        ...(workspace.members ?? [])
          .filter((member) => member.role.toUpperCase() === "LECTURER")
          .map((member) => member.name?.trim()),
      ].filter(
        (name): name is string =>
          typeof name === "string" &&
          name.length > 0 &&
          !/^(lecture|lecturer|giảng viên)$/i.test(name),
      ),
    ),
  );

  const firstPassedLab = labs.find((item) => item.state === "PASSED");
  const resumeLabHref =
    !courseIsPaused && !courseIsArchived && summary.nextActiveLab
      ? `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(summary.nextActiveLab.assignmentId)}&step=1`
      : firstPassedLab
        ? `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(firstPassedLab.assignmentId)}&step=1`
        : null;

  return (
    <div
      className={
        isLearningWorkspace
          ? "w-full space-y-4"
          : "grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start"
      }
    >
      {!isLearningWorkspace && (
        <aside className="space-y-5 rounded-2xl border bg-card p-4 shadow-sm lg:sticky lg:top-6">
          <div className="border-b pb-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              {t("Course navigation", "Điều hướng khóa học")}
            </p>
            <h2 className="mt-1 text-base font-semibold">{workspace.name}</h2>
          </div>

          <nav
            data-tour="student-roadmap-modules"
            aria-label={t("Course material", "Nội dung khóa học")}
          >
            <p className="mb-2 text-sm font-semibold">
              {t("Course Material", "Nội dung khóa học")}
            </p>
            {syllabusModules.length > 0 ? (
              <div className="space-y-1">
                {syllabusModules.map((mod) => {
                  const isActive = mod.id === courseContentModule?.id;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      disabled={mod.items.length === 0}
                      onClick={() => {
                        setSelectedModuleId(mod.id);
                        clearSelectedItem(mod.id);
                        setActiveTab("player");
                      }}
                      className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                        isActive
                          ? "bg-primary/10 font-semibold text-primary"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <span className="block">
                        {t(`Module ${mod.position}`, `Module ${mod.position}`)}
                      </span>
                      <span className="mt-0.5 block line-clamp-1 text-xs font-normal text-muted-foreground">
                        {stripModulePrefix(mod.title)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                {publishedCourse.isPending
                  ? t("Loading curriculum…", "Đang tải nội dung khóa học…")
                  : t(
                      "No modules have been published for this class yet.",
                      "Giảng viên chưa công bố chương học tập nào cho lớp này.",
                    )}
              </p>
            )}
          </nav>

          <nav
            data-tour="student-roadmap-resources"
            className="border-t pt-4"
            aria-label={t("Course resources", "Tiện ích khóa học")}
          >
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setActiveTab("submissions")}
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {t("Grades", "Điểm số")}
              </button>
              {client.mode === "backend" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("library")}
                  className="w-full rounded-lg px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {t("Study Materials", "Tài liệu học tập")}
                </button>
              )}
            </div>
          </nav>
        </aside>
      )}

      <div className="min-w-0 space-y-6">
        {courseIsPaused && (
          <section
            role="status"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100"
          >
            <div className="font-semibold">
              {t("This course is temporarily paused by the lecturer.", "Khóa học hiện được giảng viên tạm ngưng.")}
            </div>
            <p className="mt-1 leading-6">
              {t(
                "You can continue reading published lessons and diagrams, but Quiz, Studio Lab, and submissions are locked.",
                "Bạn vẫn có thể xem bài học và sơ đồ đã công bố, nhưng Quiz, Studio Lab và bài nộp hiện đang bị khóa.",
              )}
            </p>
            {currentWorkspace.coursePauseReason && (
              <p className="mt-2 leading-6">
                <strong>{t("Reason", "Lý do")}:</strong> {currentWorkspace.coursePauseReason}
              </p>
            )}
            {currentWorkspace.courseResumeAt && (
              <p className="mt-1 leading-6">
                <strong>{t("Expected resume", "Dự kiến mở lại")}:</strong>{" "}
                {new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(currentWorkspace.courseResumeAt))}
              </p>
            )}
            {currentWorkspace.coursePauseNote && (
              <p className="mt-1 leading-6">{currentWorkspace.coursePauseNote}</p>
            )}
          </section>
        )}
        {courseIsArchived && (
          <section
            role="status"
            className="rounded-xl border border-slate-400/40 bg-slate-500/10 p-4 text-sm text-foreground"
          >
            <div className="font-semibold">
              {t("This course has ended and is archived.", "Lớp học này đã kết thúc và được lưu trữ.")}
            </div>
            <p className="mt-1 leading-6 text-muted-foreground">
              {t(
                "You can still review theory lessons and Labs you already passed, but Quizzes and new submissions are locked.",
                "Bạn vẫn có thể xem lại các bài lý thuyết và các bài Lab đã đạt, nhưng không thể làm Quiz mới hoặc nộp thêm bài.",
              )}
            </p>
          </section>
        )}
        {lockedItemId && (() => {
          const lockedEntry = flattenedItems.find((candidate) => candidate.item.id === lockedItemId);
          if (!lockedEntry) return null;
          const lockedTitle = formatSyllabusItemTitle(lockedEntry.item, t);
          return (
            <section
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100"
            >
              <div>
                <p className="font-semibold">
                  {t(
                    `Complete preceding lessons to unlock "${lockedTitle}".`,
                    `Hoàn thành bài trước để mở khóa "${lockedTitle}".`,
                  )}
                </p>
                <p className="mt-0.5 text-xs">
                  {t(
                    "Finish the prerequisite Lab or Quiz in the module list below.",
                    "Hoàn thành bài Lab hoặc Quiz tiên quyết trong danh sách bên dưới.",
                  )}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setLockedItemId(null)}>
                {t("Dismiss", "Đóng")}
              </Button>
            </section>
          );
        })()}
        {!isLearningWorkspace && (
          <div data-tour="student-roadmap-hero">
          <section className="mavis-hero-surface p-6 text-white">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <Button
                asChild
                size="sm"
                variant="outline"
                className="border-white/30 bg-white/12 text-white hover:bg-white/20 hover:text-white"
              >
                <Link href={backToCoursesHref}>← {t("Back to courses", "Danh sách khóa học")}</Link>
              </Button>
              {resumeLabHref && (
                <Button asChild className="bg-white text-slate-950 shadow-sm hover:bg-sky-50">
                  <Link href={resumeLabHref}>
                    <Play
                      className="mr-1.5 h-4 w-4 fill-current text-blue-700"
                      aria-hidden="true"
                    />
                    {t("Continue learning", "Tiếp tục học")}
                  </Link>
                </Button>
              )}
            </div>
            <div className="max-w-2xl space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums text-xs font-medium text-sky-100">
                  {summary.totalLabs > 0
                    ? `${summary.completedLabs}/${summary.totalLabs} ${t("completed", "bài đã xong")} (${summary.completionPercent}%)`
                    : t("Course Workspace", "Lớp học MAVIS")}
                </span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {workspace.name}
              </h1>
              <p className="text-sm leading-6 text-sky-100/90">
                {t(
                  "Read the core lessons, pass the knowledge check, and practice directly inside MAVIS Studio.",
                  "Đọc lý thuyết trọng tâm, hoàn thành bài trắc nghiệm và thực hành trực tiếp trong MAVIS Studio.",
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-sky-100">
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1">
                  <span className="shrink-0 whitespace-nowrap text-sky-100/85">
                    {t("Instructor", "Giảng viên")}:
                  </span>
                  <strong className="min-w-0 truncate font-semibold text-white">
                    {lecturerNames.length
                      ? lecturerNames.join(" · ")
                      : t("Assigned Lecturer", "Giảng viên phụ trách lớp")}
                  </strong>
                </span>
              </div>
            </div>

            {summary.totalLabs > 0 && (
              <div className="mt-5 max-w-lg space-y-1.5">
                <div className="flex justify-between text-xs text-sky-100">
                  <span>{t("Course progress", "Tiến độ khóa học")}</span>
                  <span className="tabular-nums font-semibold text-white">
                    {summary.completedLabs}/{summary.totalLabs} · {summary.completionPercent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t("Labs passed", "Lab đã đạt")}
                  aria-valuemin={0}
                  aria-valuemax={summary.totalLabs}
                  aria-valuenow={summary.completedLabs}
                  className="h-2 overflow-hidden rounded-full bg-white/20"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-300 to-emerald-300 transition-[width]"
                    style={{ width: `${summary.completionPercent}%` }}
                  />
                </div>
              </div>
            )}
          </section>
          </div>
        )}

        <div className="min-w-0 space-y-6">
          {activeTab === "player" &&
            !isLearningWorkspace &&
            (publishedCourse.isError || roadmap.isError) && (
              <ErrorState
                error={publishedCourse.error ?? roadmap.error}
                onRetry={() => {
                  void publishedCourse.refetch();
                  void roadmap.refetch();
                }}
              />
            )}
          {activeTab === "player" &&
            !isLearningWorkspace &&
            publishedCourse.isPending &&
            syllabusModules.length === 0 && (
              <section className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground shadow-sm">
                {t("Loading course curriculum…", "Đang tải nội dung khóa học…")}
              </section>
            )}
          {activeTab === "player" &&
            !isLearningWorkspace &&
            !publishedCourse.isPending &&
            !publishedCourse.isError &&
            !roadmap.isError &&
            syllabusModules.length === 0 &&
            !courseContentModule && (
              <section className="rounded-2xl border border-dashed bg-card p-6 text-sm text-muted-foreground shadow-sm">
                <p className="font-medium text-foreground">
                  {t("No published modules yet", "Chưa có chương học tập nào được công bố")}
                </p>
                <p className="mt-1">
                  {t(
                    "Your lecturer has not published course modules yet. Check Grades or Class Overview for updates.",
                    "Giảng viên chưa công bố lộ trình học tập cho lớp này. Bạn có thể kiểm tra Điểm số hoặc Tổng quan lớp học.",
                  )}
                </p>
              </section>
            )}
          {activeTab === "player" && !isLearningWorkspace && courseContentModule && (
            <section className="space-y-5 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
              <div className="border-b pb-4">
                <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                  {formatModuleHeading(courseContentModule.position, courseContentModule.title)}
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {courseContentModule.description ||
                    t(
                      "Select a lesson below to start reading, take the Quiz, or open MAVIS Studio.",
                      "Chọn một bài học bên dưới để đọc lý thuyết, làm Quiz hoặc mở MAVIS Studio.",
                    )}
                </p>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("Module lessons", "Danh sách bài học")}
                  </h3>
                  <span className="text-xs font-semibold text-primary">
                    {summary.completedLabs}/{summary.totalLabs || 0}{" "}
                    {t("Labs completed", "Lab đã hoàn thành")}
                  </span>
                </div>
                <div
                  data-tour="student-roadmap-lessons"
                  className="mt-3 divide-y divide-border overflow-hidden rounded-xl border bg-background"
                >
                  {courseContentModule.items
                    .filter((item) => resolveModuleFlowKind(item) !== "MODULE_SUBMIT")
                    .map((item) => {
                      const badgeMeta = itemBadgeMeta(item, t);
                      const isLabItem = ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(
                        item.type,
                      );
                      const hasAssignmentGate = isLabItem || item.type === "QUIZ";
                      const linkedLab =
                        hasAssignmentGate && item.assignmentId
                          ? labs.find((l) => l.assignmentId === item.assignmentId)
                          : undefined;
                      const isStandaloneQuizPassed = isStandaloneQuizItemPassed(item);
                      const isPassed =
                        linkedLab?.state === "PASSED" ||
                        isStandaloneQuizPassed ||
                        (item.type === "QUIZ" && isBackendQuizPassed(item.assignmentId));
                      const isTheoryDone =
                        (item.type === "THEORY" || isStandaloneDiagramItem(item)) &&
                        isTheoryCompleted(item.id);
                      const lockedLabRecord = lockedLabForItem(item);
                      const inlineQuizGate = inlineQuizGateItemFor(item);
                      const isLocked = isItemLocked(item);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={isLocked}
                          aria-disabled={isLocked || undefined}
                          onClick={() => {
                            if (!isLocked) selectCurriculumItem(item);
                          }}
                          className={`group flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors ${
                            isLocked ? "cursor-not-allowed opacity-70" : "hover:bg-accent/70"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <span
                              className={`block text-sm font-semibold ${
                                isLocked
                                  ? "text-muted-foreground"
                                  : "text-foreground group-hover:text-primary"
                              }`}
                            >
                              {formatSyllabusItemTitle(item, t)}
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {badgeMeta.label}
                            </span>
                            {isLocked && (
                              <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">
                                {lockedLabRecord?.reason === "COURSE_ARCHIVED"
                                  ? t(
                                      "This archived course is read-only",
                                      "Khóa học đã lưu trữ · chỉ xem",
                                    )
                                  : courseIsPaused || lockedLabRecord?.reason === "COURSE_INACTIVE"
                                    ? t(
                                        "This course is temporarily paused",
                                        "Khóa học đang tạm ngưng",
                                      )
                                  : inlineQuizGate
                                    ? (() => {
                                        const reqPct = parseInlineQuizPassPercent(
                                          inlineQuizGate.content,
                                        );
                                        const thresholdText = reqPct >= 100 ? "100%" : `>= ${reqPct}%`;
                                        return t(
                                          `Pass the Quiz (${thresholdText}) to unlock Studio Live`,
                                          `Đạt bài Quiz (${thresholdText}) để mở khóa MAVIS Studio`,
                                        );
                                      })()
                                    : t(
                                        "Pass previous Lab to unlock",
                                        "Hoàn thành Lab trước để mở khóa",
                                      )}
                              </span>
                            )}
                          </div>
                          <div className="shrink-0">
                            {isPassed ? (
                              <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                {t("Passed", "Đã đạt")}
                              </span>
                            ) : isTheoryDone ? (
                              <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                {t("Completed", "Đã hoàn thành")}
                              </span>
                            ) : isLocked ? (
                              <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                {t("Locked", "Đang khóa")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition-colors group-hover:bg-primary/90">
                                {t("Get started", "Bắt đầu")}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                </div>
                {courseContentModule.items
                  .filter((item) => resolveModuleFlowKind(item) === "MODULE_SUBMIT")
                  .map((submitItem) => {
                    const linkedLab = submitItem.assignmentId
                      ? labs.find((l) => l.assignmentId === submitItem.assignmentId)
                      : undefined;
                    const isPassed = linkedLab?.state === "PASSED";
                    const latestSubmissionForLab = submitItem.assignmentId
                      ? classSubmissions.find((sub) => sub.assignmentId === submitItem.assignmentId)
                      : undefined;
                    const hasSubmitted = isPassed || Boolean(latestSubmissionForLab);
                    const lockedLabRecord = lockedLabForItem(submitItem);
                    const submitQuizGate = inlineQuizGateItemFor(submitItem);
                    const isLocked = isItemLocked(submitItem);
                    return (
                      <div
                        key={submitItem.id}
                        data-tour="student-roadmap-submit"
                        className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-semibold text-foreground">
                            {formatSyllabusItemTitle(submitItem, t)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t(
                              "Review your written assignment for this module and submit it to your lecturer.",
                              "Xem lại bài tập tự luận của Module và nộp cho Giảng viên.",
                            )}
                          </p>
                          {isLocked && (
                            <p className="text-xs text-amber-700 dark:text-amber-300">
                              {lockedLabRecord?.reason === "COURSE_ARCHIVED"
                                ? t(
                                    "This archived course is read-only",
                                    "Khóa học đã lưu trữ · chỉ xem",
                                  )
                                : courseIsPaused || lockedLabRecord?.reason === "COURSE_INACTIVE"
                                  ? t(
                                      "This course is temporarily paused",
                                      "Khóa học đang tạm ngưng",
                                    )
                                : submitQuizGate
                                  ? (() => {
                                      const reqPct = parseInlineQuizPassPercent(
                                        submitQuizGate.content,
                                      );
                                      const thresholdText = reqPct >= 100 ? "100%" : `>= ${reqPct}%`;
                                      return t(
                                        `Pass the Quiz (${thresholdText}) to unlock submission`,
                                        `Đạt bài Quiz (${thresholdText}) để mở khóa nộp bài`,
                                      );
                                    })()
                                  : t(
                                      "Pass previous Lab to unlock",
                                      "Hoàn thành Lab trước để mở khóa",
                                    )}
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={hasSubmitted ? "outline" : "default"}
                          disabled={isLocked && !hasSubmitted}
                          onClick={() => {
                            if (hasSubmitted && latestSubmissionForLab?.id) {
                              router.push(
                                `/submissions/${encodeURIComponent(latestSubmissionForLab.id)}`,
                              );
                              return;
                            }
                            if (!isLocked) selectCurriculumItem(submitItem);
                          }}
                        >
                          {hasSubmitted
                            ? t("View submission", "Xem bài đã nộp")
                            : isLocked
                              ? t("Locked", "Đang khóa")
                              : t("Submit", "Nộp bài")}
                        </Button>
                      </div>
                    );
                  })}
              </div>
            </section>
          )}

          {activeTab === "player" &&
            isLearningWorkspace &&
            activeEntry &&
            activeModule &&
            activeItem && (
              <div className="min-w-0 space-y-4 pb-6">
                <div
                  data-tour="student-lesson-topbar"
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => clearSelectedItem()}
                  >
                    <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" />
                    {t("Back to course", "Quay lại khóa học")}
                  </Button>
                  <div className="flex flex-col items-end gap-1.5">
                    <Sheet open={tocOpen} onOpenChange={setTocOpen}>
                      <SheetTrigger asChild>
                        <Button type="button" variant="outline" size="sm">
                          <List className="mr-1.5 size-4" aria-hidden="true" />
                          {t("Contents", "Mục lục")}
                        </Button>
                      </SheetTrigger>
                    <SheetContent side="left" className="flex flex-col gap-4">
                      <SheetHeader>
                        <SheetTitle>{activeModule.title}</SheetTitle>
                      </SheetHeader>
                      <nav
                        aria-label={t("Module contents", "Mục lục Module")}
                        className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1"
                      >
                        {activeModule?.items.map((item) => {
                          const selected = item.id === activeItem.id;
                          const locked = isItemLocked(item);
                          const theoryDone =
                            (item.type === "THEORY" || isStandaloneDiagramItem(item)) &&
                            isTheoryCompleted(item.id);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              disabled={locked}
                              aria-disabled={locked || undefined}
                              onClick={() => {
                                selectCurriculumItem(item);
                                setTocOpen(false);
                              }}
                              className={`w-full rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                locked
                                  ? "cursor-not-allowed text-muted-foreground/60 opacity-75"
                                  : selected
                                    ? "bg-emerald-100 font-semibold text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100"
                                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                              }`}
                            >
                              <span className="flex items-start justify-between gap-1.5">
                                <span className="line-clamp-2 min-w-0 flex-1">
                                  {formatSyllabusItemTitle(item, t)}
                                </span>
                                {theoryDone && (
                                  <CheckCircle2
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                    aria-label={t("Completed", "Đã hoàn thành")}
                                  />
                                )}
                              </span>
                              <span className="mt-0.5 flex items-center gap-1 text-[10px] font-normal opacity-80">
                                <span>{itemBadgeMeta(item, t).label}</span>
                                {locked && (
                                  <>
                                    <Lock
                                      className="h-2.5 w-2.5 text-amber-600"
                                      aria-hidden="true"
                                    />
                                    <span>{t("Locked", "Đang khóa")}</span>
                                  </>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </nav>
                    </SheetContent>
                    </Sheet>
                    {isStandaloneDiagramItem(activeItem) &&
                      typeof activeItem.content?.["referenceModelId"] === "string" &&
                      String(activeItem.content["referenceModelId"]).trim().length > 0 && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setSourceViewerOpen(true)}
                          >
                            <Code2 className="mr-1.5 size-4" aria-hidden="true" />
                            {t("View source code", "Xem mã nguồn")}
                          </Button>
                          <SourceCodeViewerDialog
                            open={sourceViewerOpen}
                            onOpenChange={setSourceViewerOpen}
                            modelId={String(activeItem.content["referenceModelId"])}
                            title={formatSyllabusItemTitle(activeItem, t)}
                          />
                        </>
                      )}
                  </div>
                </div>
                <section
                  data-tour="student-lesson-body"
                  className="min-w-0 space-y-6 rounded-2xl border bg-card p-5 shadow-sm sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono">
                          {t(`Module ${activeModule.position}`, `Module ${activeModule.position}`)}
                        </Badge>
                        <Badge variant="outline" className={itemBadgeMeta(activeItem, t).pillClass}>
                          {itemBadgeMeta(activeItem, t).label}
                        </Badge>
                        {activeItem.type === "THEORY" && isTheoryCompleted(activeItem.id) && (
                          <Badge
                            variant="outline"
                            className="gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            {t("Completed", "Đã hoàn thành")}
                          </Badge>
                        )}
                      </div>
                      <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                        {formatSyllabusItemTitle(activeItem, t)}
                      </h2>
                      {activeItem.description &&
                        !(
                          activeItem.type === "THEORY" &&
                          typeof activeItem.content?.["body"] === "string" &&
                          (() => {
                            if (activeItem.description === "Theory from the workspace library") {
                              return true;
                            }
                            const normBody = String(activeItem.content["body"])
                              .replace(/[^\p{L}\p{N}]+/gu, "")
                              .toLowerCase();
                            const normDesc = activeItem.description
                              .replace(/[^\p{L}\p{N}]+/gu, "")
                              .toLowerCase();
                            return (
                              normDesc.length > 0 &&
                              normBody.includes(normDesc.slice(0, Math.min(40, normDesc.length)))
                            );
                          })()
                        ) && (
                          <p className="text-sm text-muted-foreground">
                            {formatSyllabusItemDescription(activeItem.description, t)}
                          </p>
                        )}
                    </div>
                  </div>

                  {/* Main Content Body per Activity Type */}
                  {isStandaloneDiagramItem(activeItem) && (
                    <StandaloneInteractiveDiagramPanel
                      modelId={
                        typeof activeItem.content?.["referenceModelId"] === "string"
                          ? String(activeItem.content["referenceModelId"])
                          : ""
                      }
                      courseTitle={workspace.name}
                      completed={isTheoryCompleted(activeItem.id)}
                      onToggleCompleted={
                        !session.data?.user?.role || session.data.user.role === "student"
                          ? () => toggleTheoryCompleted(activeItem.id)
                          : undefined
                      }
                      t={t}
                    />
                  )}

                  {activeItem.type === "THEORY" &&
                    !isStandaloneDiagramItem(activeItem) &&
                    typeof activeItem.content?.["body"] === "string" && (
                      <div className="space-y-6">
                        <div className="prose-sm max-w-none rounded-xl border bg-background p-4 sm:p-6">
                          <MarkdownPreview markdown={String(activeItem.content["body"])} />
                        </div>

                        {(!session.data?.user?.role || session.data.user.role === "student") && (
                          <div
                            data-tour="student-lesson-complete"
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3.5"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-foreground">
                                {isTheoryCompleted(activeItem.id)
                                  ? t("Lesson completed", "Đã hoàn thành bài lý thuyết")
                                  : t(
                                      "Finished reading this lesson?",
                                      "Bạn đã đọc xong bài lý thuyết này?",
                                    )}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {isTheoryCompleted(activeItem.id)
                                  ? t(
                                      "Marked as done in your course syllabus. You can continue to the next item.",
                                      "Đã đánh dấu hoàn thành trong lộ trình học của bạn. Bạn có thể chuyển sang bài tiếp theo.",
                                    )
                                  : t(
                                      "Mark as completed to track your reading progress.",
                                      "Bấm đánh dấu đã hoàn thành để lưu tiến độ đọc của bạn.",
                                    )}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant={isTheoryCompleted(activeItem.id) ? "outline" : "default"}
                              aria-pressed={isTheoryCompleted(activeItem.id)}
                              className={
                                isTheoryCompleted(activeItem.id)
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                                  : "bg-emerald-600 text-white hover:bg-emerald-700"
                              }
                              onClick={() => toggleTheoryCompleted(activeItem.id)}
                            >
                              <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                              {isTheoryCompleted(activeItem.id)
                                ? t("Completed", "Đã hoàn thành")
                                : t("Mark as completed", "Đánh dấu đã hoàn thành")}
                            </Button>
                          </div>
                        )}

                        {/* OLP-inspired Chapter Practice Box directly under Lesson */}
                        <div className="hidden space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800/60 dark:bg-emerald-950/20 sm:p-5">
                          <div>
                            <h3 className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                              📝{" "}
                              {t(
                                `Chapter ${activeModule.position} Practice & Assessment`,
                                `Bài Tập Thực Hành & Kiểm Tra Chương ${activeModule.position}`,
                              )}
                            </h3>
                            <p className="mt-0.5 text-xs text-emerald-900/80 dark:text-emerald-300/80">
                              {t(
                                "Test your understanding immediately with the 10-question Quiz, Case Study Essay, or Studio Live Lab.",
                                "Kiểm tra kiến thức ngay sau khi đọc lý thuyết với Quiz trắc nghiệm 10 câu, bài Tự luận Rubric hoặc phòng thực hành Studio Live.",
                              )}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2.5">
                            {chapterQuizItem && (
                              <Button
                                type="button"
                                size="sm"
                                variant={practicePanel === "quiz" ? "default" : "outline"}
                                className={
                                  practicePanel === "quiz"
                                    ? "bg-sky-600 text-white hover:bg-sky-700"
                                    : "border-sky-300 bg-background text-sky-900 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-200"
                                }
                                onClick={() =>
                                  setPracticePanel((cur) => (cur === "quiz" ? "none" : "quiz"))
                                }
                              >
                                <HelpCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                {t(
                                  "Take Quiz (10 Qs)",
                                  `Làm Trắc Nghiệm Chương ${activeModule.position}`,
                                )}
                              </Button>
                            )}
                            {chapterEssayItem && (
                              <Button
                                type="button"
                                size="sm"
                                variant={practicePanel === "essay" ? "default" : "outline"}
                                className={
                                  practicePanel === "essay"
                                    ? "bg-amber-600 text-white hover:bg-amber-700"
                                    : "border-amber-300 bg-background text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-200"
                                }
                                onClick={() =>
                                  setPracticePanel((cur) => (cur === "essay" ? "none" : "essay"))
                                }
                              >
                                <FileText className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                {t("Open Case Study Essay", "Làm Bài Tự Luận + Rubric")}
                              </Button>
                            )}
                            {chapterLabItem &&
                              chapterLabItem.assignmentId &&
                              !isItemLocked(chapterLabItem) && (
                                <Button
                                  asChild
                                  size="sm"
                                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                                >
                                  <Link
                                    href={`/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(chapterLabItem.assignmentId)}&step=1`}
                                  >
                                    <Play
                                      className="mr-1.5 h-3.5 w-3.5 fill-current"
                                      aria-hidden="true"
                                    />
                                    {t("Open Studio Live Lab", "Mở Phòng Lab Thực Hành")}
                                  </Link>
                                </Button>
                              )}
                          </div>

                          {practicePanel === "quiz" && chapterQuizItem && (
                            <ChapterQuizRunner
                              title={chapterQuizItem.title}
                              questions={
                                chapterQuizItem.quizQuestions?.length
                                  ? chapterQuizItem.quizQuestions
                                  : isJavaCourseraWorkspace && !chapterQuizItem.assignmentId
                                    ? matchQuizQuestionsForItem(
                                        activeModule.position,
                                        chapterQuizItem.title,
                                      )
                                    : []
                              }
                              canManage={false}
                              workspaceId={workspaceId}
                              assignmentId={chapterQuizItem.assignmentId}
                              courseItemId={chapterQuizItem.id}
                              inlinePassPercent={parseInlineQuizPassPercent(
                                chapterQuizItem.content,
                              )}
                            />
                          )}

                          {practicePanel === "essay" &&
                            chapterEssayItem &&
                            typeof chapterEssayItem.content?.["prompt"] === "string" && (
                              <CourseEssayItemPanel
                                workspaceId={workspaceId}
                                itemId={chapterEssayItem.id}
                                promptMarkdown={String(chapterEssayItem.content["prompt"])}
                                rubric={
                                  Array.isArray(chapterEssayItem.content["rubric"])
                                    ? (chapterEssayItem.content["rubric"] as RubricRow[])
                                    : undefined
                                }
                                canManage={false}
                                active={currentWorkspace.status === "ACTIVE"}
                              />
                            )}
                        </div>
                      </div>
                    )}

                  {activeItem.type === "THEORY" &&
                    !isStandaloneDiagramItem(activeItem) &&
                    typeof activeItem.content?.["body"] !== "string" && (
                      <div className="rounded-xl border border-dashed bg-muted/20 p-5 text-sm text-muted-foreground">
                        {t(
                          "No theory content has been published for this lesson yet.",
                          "Bài học này chưa có nội dung lý thuyết được công bố.",
                        )}
                      </div>
                    )}

                  {activeItem.type === "QUIZ" && (
                    <ChapterQuizRunner
                      title={formatSyllabusItemTitle(activeItem, t)}
                      hideTitle
                      questions={
                        activeItem.quizQuestions?.length
                          ? activeItem.quizQuestions
                          : isJavaCourseraWorkspace && !activeItem.assignmentId
                            ? matchQuizQuestionsForItem(activeModule.position, activeItem.title)
                            : []
                      }
                      canManage={false}
                      workspaceId={workspaceId}
                      assignmentId={activeItem.assignmentId}
                      courseItemId={activeItem.id}
                      inlinePassPercent={parseInlineQuizPassPercent(activeItem.content)}
                      paused={courseIsPaused}
                    />
                  )}

                  {activeItem.type === "ESSAY" &&
                    typeof activeItem.content?.["prompt"] === "string" && (
                      <CourseEssayItemPanel
                        workspaceId={workspaceId}
                        itemId={activeItem.id}
                        promptMarkdown={String(activeItem.content["prompt"])}
                        rubric={
                          Array.isArray(activeItem.content["rubric"])
                            ? (activeItem.content["rubric"] as RubricRow[])
                            : undefined
                        }
                        canManage={false}
                        active={currentWorkspace.status === "ACTIVE"}
                      />
                    )}

                  <div
                    data-tour="student-lesson-nav"
                    className="flex items-center justify-between gap-4 border-t pt-4"
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!prevEntry}
                      title={prevEntry?.item.title}
                      onClick={() => prevEntry && selectCurriculumItem(prevEntry.item)}
                    >
                      <ChevronLeft className="mr-1 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{t("Previous", "Trước")}</span>
                    </Button>
                    {nextEntry ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={!nextEntry || isItemLocked(nextEntry.item)}
                        title={
                          isItemLocked(nextEntry.item)
                            ? t(
                                "Pass the previous Lab to unlock this step",
                                "Hoàn thành bài Lab trước để mở khóa",
                              )
                            : nextEntry.item.title
                        }
                        onClick={() => selectCurriculumItem(nextEntry.item)}
                      >
                        <span>
                          {isItemLocked(nextEntry.item)
                            ? t("Locked", "Đang khóa")
                            : t("Next", "Tiếp theo")}
                        </span>
                        {!isItemLocked(nextEntry.item) && (
                          <ChevronRight className="ml-1 h-4 w-4 shrink-0" aria-hidden="true" />
                        )}
                      </Button>
                    ) : (
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("End of Module", "Đã hết nội dung Module")}
                      </span>
                    )}
                  </div>
                </section>

                {/* Left Sidebar Menu Column: OLP 6-Chapter Accordion */}
                <aside className="hidden space-y-4 rounded-2xl border bg-card p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b pb-3">
                    <div>
                      <h2 className="text-sm font-semibold">
                        📑 {t("Course Content", "Nội dung khóa học")}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {syllabusModules.length} {t("modules", "module")} · {flattenedItems.length}{" "}
                        {t("items", "nội dung")}
                      </p>
                    </div>
                    {summary.totalLabs > 0 && (
                      <Badge variant="outline" className="text-[11px]">
                        {summary.completedLabs}/{summary.totalLabs} Lab
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-2">
                    {syllabusModules.map((mod) => {
                      const isActiveModule = mod.id === activeModule.id;
                      return (
                        <details
                          key={mod.id}
                          open={isActiveModule}
                          className="group overflow-hidden rounded-xl border bg-background"
                        >
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-semibold hover:bg-muted/40">
                            <span className="line-clamp-2 min-w-0 flex-1">{mod.title}</span>
                            <ChevronDown
                              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                              aria-hidden="true"
                            />
                          </summary>
                          <ul className="divide-y border-t">
                            {mod.items.map((item) => {
                              const selected = item.id === activeItem.id;
                              const badgeMeta = itemBadgeMeta(item, t);
                              const linkedLab = item.assignmentId
                                ? labs.find((l) => l.assignmentId === item.assignmentId)
                                : undefined;
                              const isLabItem = [
                                "STATIC_LAB",
                                "IMPACT_LAB",
                                "RUNTIME_LAB",
                              ].includes(item.type);
                              const isLocked = isItemLocked(item);
                              const isPassed = isLabItem && linkedLab?.state === "PASSED";
                              return (
                                <li key={item.id}>
                                  <button
                                    type="button"
                                    onClick={() => selectCurriculumItem(item)}
                                    className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-xs transition-colors ${
                                      selected
                                        ? "bg-teal-50 font-semibold text-teal-900 dark:bg-teal-950/40 dark:text-teal-200"
                                        : "hover:bg-muted/50 text-foreground"
                                    }`}
                                  >
                                    <span className="min-w-0 flex-1">
                                      <span className="block leading-snug">{item.title}</span>
                                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-normal text-muted-foreground">
                                        <span>{badgeMeta.label}</span>
                                        {isPassed ? (
                                          <span className="inline-flex items-center gap-0.5 text-emerald-600">
                                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                            {t("Done", "Đạt")}
                                          </span>
                                        ) : isLocked ? (
                                          <span className="inline-flex items-center gap-0.5 text-amber-600">
                                            <Lock className="h-3 w-3" aria-hidden="true" />
                                            {t("Locked", "Khóa")}
                                          </span>
                                        ) : null}
                                      </span>
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      );
                    })}
                  </div>
                </aside>
              </div>
            )}

          {activeTab === "submissions" && (
            <section className="rounded-2xl border bg-card p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                <div>
                  <h2 className="text-base font-semibold">
                    {t("Your Submissions in This Class", "Bài Đã Nộp Trong Lớp Này")}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Track grading status, scores, and detailed lecturer comments.",
                      "Theo dõi trạng thái chấm bài, điểm số và nhận xét chi tiết từ Giảng viên.",
                    )}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/submissions?workspace=${encodeURIComponent(workspaceId)}`}>
                    {t("Open Full Submissions Page", "Mở Trang Bài Nộp Đầy Đủ")}
                  </Link>
                </Button>
              </div>

              <RequestState
                query={submissionsQuery}
                empty={!classSubmissions.length}
                emptyMessage={t(
                  "You have not submitted any Labs in this class yet. Open Written Assignment & Submission in a Module to submit.",
                  "Bạn chưa nộp bài nào trong lớp này. Hãy vào mục Bài tập tự luận & Nộp bài ở cuối Module để nộp bài.",
                )}
              >
                <div className="divide-y">
                  {classSubmissions.map((sub) => (
                    <div
                      key={sub.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div className="space-y-1">
                        <Link
                          href={`/submissions/${encodeURIComponent(sub.id)}`}
                          className="font-medium text-foreground hover:text-primary hover:underline"
                        >
                          {formatCourseLabTitle(
                            sub.assignmentTitle,
                            sub.labOrder,
                            sub.assignmentId,
                          )}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {new Date(sub.submittedAt).toLocaleString(
                            locale === "vi" ? "vi-VN" : "en-US",
                            locale === "vi" ? { hour12: false } : undefined,
                          )}
                          {sub.reviewScore != null
                            ? ` · ${formatTenScaleScore(sub.reviewScore, sub.reviewScoreTenScale)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge
                          status={
                            sub.labOutcome === "PASSED"
                              ? "PASSED"
                              : sub.labOutcome === "NEEDS_REVISION"
                                ? "NEEDS_REVISION"
                                : sub.reviewStatus || "PENDING"
                          }
                          variant={
                            sub.labOutcome === "PASSED"
                              ? "success"
                              : sub.labOutcome === "NEEDS_REVISION"
                                ? "warning"
                                : "secondary"
                          }
                        />
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/submissions/${encodeURIComponent(sub.id)}`}>
                            {t("View Details", "Xem Chi Tiết")}
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </RequestState>
            </section>
          )}

          {activeTab === "library" && client.mode === "backend" && (
            <section className="rounded-2xl border bg-card p-5 shadow-sm">
              <CurriculumLibrary />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function StandaloneInteractiveDiagramPanel({
  modelId,
  courseTitle,
  completed,
  onToggleCompleted,
  t,
}: {
  modelId: string;
  courseTitle?: string | undefined;
  completed: boolean;
  onToggleCompleted?: (() => void) | undefined;
  t: (en: string, vi: string) => string;
}) {
  const [view, setView] = useState<"CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH">("CONTAINER");
  const [c3Service, setC3Service] = useState<string | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [impactHighlight, setImpactHighlight] = useState<ImpactHighlight | null>(null);
  const [graphHighlightIds, setGraphHighlightIds] = useState<string[]>([]);
  const modelQuery = useApiQuery("model", { modelId }, { enabled: Boolean(modelId) });
  const activeModel = modelQuery.data;
  const retryModelLoad = () => void modelQuery.refetch();

  const handleViewChange = (nextView: "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH") => {
    if (activeModel) {
      const synced = syncSelectionForDiagramKind(activeModel, selectedId, nextView);
      if (synced !== selectedId) setSelectedId(synced);
    }
    setView(nextView);
  };

  useEffect(() => {
    if (!selectedId) {
      setImpactHighlight(null);
      setGraphHighlightIds([]);
    }
  }, [selectedId]);

  if (!modelId) {
    return (
      <div className="rounded-xl border border-dashed bg-muted/20 p-5 text-sm text-muted-foreground">
        {t(
          "No analyzed reference architecture model is linked to this interactive diagram yet.",
          "Chưa có mô hình kiến trúc tham chiếu nào được gắn cho sơ đồ tương tác này.",
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label={t("Architecture views", "Các góc nhìn kiến trúc")}
      >
        {(
          [
            ["CONTEXT", "C1 · System Context"],
            ["CONTAINER", "C2 · Containers"],
            ["COMPONENT", "C3 · Components"],
            ["GRAPH", t("Service Dependency Graph", "Đồ thị phụ thuộc Service")],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            size="sm"
            variant={view === id ? "default" : "outline"}
            onClick={() => handleViewChange(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {modelQuery.isPending ? (
        <p
          role="status"
          className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground"
        >
          {t("Loading interactive architecture model…", "Đang tải mô hình kiến trúc tương tác…")}
        </p>
      ) : modelQuery.isError ? (
        <ErrorState error={modelQuery.error} onRetry={retryModelLoad} />
      ) : !activeModel ? (
        <div role="status" className="space-y-2 rounded-xl border p-4 text-sm text-muted-foreground">
          <p>{t("No architecture model available.", "Chưa có mô hình kiến trúc cho bài này.")}</p>
          <Button type="button" size="sm" variant="outline" onClick={retryModelLoad}>
            {t("Retry", "Thử lại")}
          </Button>
        </div>
      ) : view !== "GRAPH" ? (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0">
            <ArchitectureDiagrams
              model={activeModel}
              guidedStatic
              controlledKind={view}
              controlledService={c3Service}
              onServiceChange={setC3Service}
              onKindChange={(nextKind, svcId) => {
                if (svcId) setC3Service(svcId);
                if (
                  nextKind === "CONTEXT" ||
                  nextKind === "CONTAINER" ||
                  nextKind === "COMPONENT"
                ) {
                  handleViewChange(nextKind);
                }
              }}
              hideKindSelector
              systemName={resolveSystemName({
                elements: activeModel.elements,
                modelSystemName: activeModel.systemName,
                repositoryUrl: activeModel.repositoryUrl,
                fallback: activeModel.label,
              })}
              selectedId={selectedId}
              onSelect={setSelectedId}
              impactHighlight={impactHighlight}
            />
          </div>
          <aside className="min-w-0 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
            <ElementDetailsPanel
              model={activeModel}
              selectedId={selectedId}
              diagramKind={view}
              systemName={resolveSystemName({
                elements: activeModel.elements,
                modelSystemName: activeModel.systemName,
                repositoryUrl: activeModel.repositoryUrl,
                fallback: activeModel.label,
              })}
              onSelect={setSelectedId}
              activeTab={inspectorTab}
              onTabChange={setInspectorTab}
              onHighlightImpact={setGraphHighlightIds}
              onClearHighlight={() => {
                setImpactHighlight(null);
                setGraphHighlightIds([]);
              }}
              onImpactHighlightChange={(hl) => {
                setImpactHighlight(hl);
                setGraphHighlightIds(hl ? [hl.targetId, ...hl.hop1Ids, ...hl.hop2Ids] : []);
              }}
              onInspectServiceC3={
                view === "CONTAINER"
                  ? (svcId) => {
                      setC3Service(svcId);
                      handleViewChange("COMPONENT");
                    }
                  : undefined
              }
            />
          </aside>
        </div>
      ) : (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 overflow-x-auto">
            <ArchitectureGraph
              model={activeModel}
              guidedStatic
              selectedId={selectedId}
              onSelect={setSelectedId}
              highlightIds={graphHighlightIds}
              onClearHighlight={() => {
                setImpactHighlight(null);
                setGraphHighlightIds([]);
              }}
            />
          </div>
          <aside className="min-w-0 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
            <ElementDetailsPanel
              model={activeModel}
              selectedId={selectedId}
              diagramKind="GRAPH"
              systemName={resolveSystemName({
                elements: activeModel.elements,
                modelSystemName: activeModel.systemName,
                repositoryUrl: activeModel.repositoryUrl,
                fallback: activeModel.label,
              })}
              onSelect={setSelectedId}
              activeTab={inspectorTab}
              onTabChange={setInspectorTab}
              onHighlightImpact={setGraphHighlightIds}
              onClearHighlight={() => {
                setImpactHighlight(null);
                setGraphHighlightIds([]);
              }}
              onImpactHighlightChange={(hl) => {
                setImpactHighlight(hl);
                setGraphHighlightIds(hl ? [hl.targetId, ...hl.hop1Ids, ...hl.hop2Ids] : []);
              }}
            />
          </aside>
        </div>
      )}

      {onToggleCompleted && (
        <div
          data-tour="student-lesson-complete"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3.5"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              {completed
                ? t("Interactive diagram reviewed", "Đã xem xong sơ đồ tương tác")
                : t(
                    "Finished exploring this architecture diagram?",
                    "Bạn đã xem xong sơ đồ kiến trúc này?",
                  )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "Mark as completed to save your progress in this module.",
                "Đánh dấu hoàn thành để lưu tiến độ học tập trong chương.",
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={completed ? "outline" : "default"}
            aria-pressed={completed}
            className={
              completed
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                : "bg-emerald-600 text-white hover:bg-emerald-700"
            }
            onClick={onToggleCompleted}
          >
            <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {completed
              ? t("Completed", "Đã hoàn thành")
              : t("Mark as completed", "Đánh dấu đã hoàn thành")}
          </Button>
        </div>
      )}
    </div>
  );
}
