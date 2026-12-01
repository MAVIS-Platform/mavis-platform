import type { OutlineItemData } from "./java-coursera-curriculum-data";
import {
  detectAuditTrack,
  resolveModuleAuditLens,
  resolveModuleIndex,
  type AuditTrack,
} from "../architecture/module-audit-lens";

export type ModuleFlowStepKind =
  | "THEORY"
  | "STATIC_DIAGRAM"
  | "QUIZ"
  | "STUDIO_RUNTIME"
  | "MODULE_SUBMIT";

export type AssignmentMetaLike = {
  id: string;
  title?: string | null | undefined;
  labMode?: string | null | undefined;
  requireRuntimeTrace?: boolean | null | undefined;
  referenceSource?:
    | {
        modelId?: string | null | undefined;
        snapshotId?: string | null | undefined;
      }
    | null
    | undefined;
  aiPolicy?: Record<string, unknown> | string | null | undefined;
};

export function resolveModuleFlowKind(
  item: Pick<OutlineItemData, "id" | "type"> & { content?: Record<string, unknown> | undefined },
): ModuleFlowStepKind {
  if (item.id.startsWith("module-submit:")) return "MODULE_SUBMIT";
  if (item.type === "THEORY") {
    return item.content?.["lessonKind"] === "ARCHITECTURE" ? "STATIC_DIAGRAM" : "THEORY";
  }
  if (item.type === "QUIZ") return "QUIZ";
  if (item.id.startsWith("static-view:") || item.type === "STATIC_LAB") return "STATIC_DIAGRAM";
  if (
    item.id.startsWith("runtime-studio:") ||
    item.type === "RUNTIME_LAB" ||
    item.type === "IMPACT_LAB"
  ) {
    return "STUDIO_RUNTIME";
  }
  return "STATIC_DIAGRAM";
}

export function resolveLabStepForItem(
  item: Pick<OutlineItemData, "id" | "type">,
  requiresRuntime = true,
): 1 | 2 | 3 {
  if (item.id.startsWith("module-submit:")) return 3;
  if (item.id.startsWith("static-view:") || item.type === "STATIC_LAB") return 1;
  if (
    item.id.startsWith("runtime-studio:") ||
    item.type === "RUNTIME_LAB" ||
    item.type === "IMPACT_LAB"
  ) {
    return requiresRuntime ? 2 : 3;
  }
  return 1;
}

export type ModuleFlowOptions = {
  courseCode?: string | null | undefined;
  modulePosition?: number | null | undefined;
  curriculumCode?: string | null | undefined;
  track?: AuditTrack | undefined;
};

/**
 * Idempotently maps any static diagram step title (including legacy saved titles)
 * to the module's dedicated Audit Lens title for either Java or C#.
 */
export function resolveStaticAuditStepTitle(
  rawTitle: string,
  options: {
    courseCode?: string | null | undefined;
    modulePosition?: number | null | undefined;
    curriculumCode?: string | null | undefined;
    locale?: "en" | "vi" | undefined;
    isStaticStep?: boolean | undefined;
  } = {},
): string {
  const trimmed = rawTitle.trim();
  const looksLegacyStatic =
    options.isStaticStep === true ||
    /khám phá sơ đồ tĩnh|explore static diagrams|static-view/i.test(trimmed);
  if (!looksLegacyStatic && trimmed.length > 0) {
    return rawTitle;
  }
  const track = detectAuditTrack({
    workspaceCode: options.courseCode,
    labTitle: trimmed,
  });
  const moduleIndex = resolveModuleIndex({
    modulePosition: options.modulePosition,
    labTitle: trimmed,
    curriculumCode: options.curriculumCode,
  });
  const lens = resolveModuleAuditLens(track, moduleIndex);
  return (options.locale ?? "vi") === "vi" ? lens.stepTitleVi : lens.stepTitleEn;
}

export function expandModuleFlowItems(
  items: ReadonlyArray<OutlineItemData>,
  assignments: ReadonlyArray<AssignmentMetaLike> = [],
  locale: "en" | "vi" = "vi",
  options?: ModuleFlowOptions,
): OutlineItemData[] {
  const isVi = locale === "vi";
  const sorted = items
    .filter((item) => item.type !== "ESSAY")
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  const ordered: OutlineItemData[] = [];
  const submitAssignmentIds: string[] = [];
  const seenSubmitAssignments = new Set<string>();

  for (const item of sorted) {
    const normalized =
      item.type === "STATIC_LAB"
        ? {
            ...item,
            title: resolveStaticAuditStepTitle(item.title, {
              courseCode: options?.courseCode,
              modulePosition: options?.modulePosition,
              curriculumCode: options?.curriculumCode ?? item.curriculumCode,
              locale,
            }),
          }
        : item;
    ordered.push({ ...normalized, position: ordered.length + 1 });

    if (
      item.assignmentId &&
      ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type) &&
      !seenSubmitAssignments.has(item.assignmentId)
    ) {
      seenSubmitAssignments.add(item.assignmentId);
      submitAssignmentIds.push(item.assignmentId);
    }
  }

  for (const assignmentId of submitAssignmentIds) {
    const linked = assignments.find((candidate) => candidate.id === assignmentId);
    const fallbackItem = sorted.find(
      (candidate) =>
        candidate.assignmentId === assignmentId &&
        ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(candidate.type),
    );
    const labLabel = (linked?.title ?? fallbackItem?.title ?? "").trim();
    ordered.push({
      id: `module-submit:${assignmentId}`,
      type: "IMPACT_LAB",
      title: isVi
        ? labLabel
          ? `Bài tập tự luận & Nộp bài · ${labLabel}`
          : "Bài tập tự luận & Nộp bài"
        : labLabel
          ? `Written Assignment & Submission · ${labLabel}`
          : "Written Assignment & Submission",
      description: isVi
        ? "Xem lại bài tập tự luận của Module và nộp cho Giảng viên."
        : "Review your written assignment for this module and submit it to your lecturer.",
      position: ordered.length + 1,
      assignmentId,
      required: true,
    });
  }

  return ordered;
}

/**
 * Resolves the exact previous and next items within a module's ordered flow for a given Lab step.
 * Falls back cleanly when a module omits an explicit STATIC_LAB entry so Quiz items are never skipped.
 */
export function resolveLabModuleNeighbors(
  expandedItems: ReadonlyArray<OutlineItemData>,
  options: {
    assignmentId?: string | null | undefined;
    displayedStep: 1 | 2 | 3;
    requiresRuntime?: boolean | undefined;
  },
): {
  activeFlowIndex: number;
  prevItem: OutlineItemData | undefined;
  nextItem: OutlineItemData | undefined;
} {
  const { assignmentId, displayedStep, requiresRuntime = true } = options;
  const targetFlowKind: ModuleFlowStepKind =
    displayedStep === 1
      ? "STATIC_DIAGRAM"
      : displayedStep === 2
        ? "STUDIO_RUNTIME"
        : "MODULE_SUBMIT";

  const matchesAssignment = (item: OutlineItemData) =>
    !assignmentId || !item.assignmentId || item.assignmentId === assignmentId;

  let activeFlowIndex = expandedItems.findIndex(
    (item) => resolveModuleFlowKind(item) === targetFlowKind && matchesAssignment(item),
  );
  if (activeFlowIndex < 0 && displayedStep === 3) {
    activeFlowIndex = expandedItems.findIndex(
      (item) =>
        matchesAssignment(item) &&
        resolveLabStepForItem(item, requiresRuntime) === 3,
    );
  }

  if (activeFlowIndex >= 0) {
    return {
      activeFlowIndex,
      prevItem: activeFlowIndex > 0 ? expandedItems[activeFlowIndex - 1] : undefined,
      nextItem:
        activeFlowIndex < expandedItems.length - 1 ? expandedItems[activeFlowIndex + 1] : undefined,
    };
  }

  if (displayedStep === 1) {
    const studioIndex = expandedItems.findIndex(
      (item) =>
        resolveModuleFlowKind(item) === "STUDIO_RUNTIME" && matchesAssignment(item),
    );
    const quizIndexBeforeStudio =
      studioIndex > 0
        ? expandedItems
            .slice(0, studioIndex)
            .findIndex((item) => resolveModuleFlowKind(item) === "QUIZ")
        : expandedItems.findIndex((item) => resolveModuleFlowKind(item) === "QUIZ");
    const nextItem =
      quizIndexBeforeStudio >= 0
        ? expandedItems[quizIndexBeforeStudio]
        : studioIndex >= 0
          ? expandedItems[studioIndex]
          : undefined;
    const prevBound = quizIndexBeforeStudio >= 0 ? quizIndexBeforeStudio : studioIndex;
    const prevCandidates =
      prevBound > 0
        ? expandedItems
            .slice(0, prevBound)
            .filter((item) => resolveModuleFlowKind(item) === "THEORY")
        : [];
    return {
      activeFlowIndex: -1,
      prevItem: prevCandidates[prevCandidates.length - 1],
      nextItem,
    };
  }

  return {
    activeFlowIndex: -1,
    prevItem: undefined,
    nextItem: undefined,
  };
}
