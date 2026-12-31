"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Code2,
  ExternalLink,
  FileText,
  FolderInput,
  GitFork,
  GripVertical,
  HelpCircle,
  LibraryBig,
  Loader2,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2,
  TriangleAlert,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { DateTimePicker } from "@/components/shared/date-time-picker";
import { ConfirmDialog } from "@/components/shared/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { ApiError } from "@/lib/errors/api-error";
import {
  getLocalizedErrorMessage,
  resolveLocalizedMessage,
  type LocalizedMessage,
} from "@/lib/errors/error-messages";
import { api } from "@/lib/mainflow-api";
import { useCourseAuthoring } from "@/features/workspaces/course-access";
import { labTierMeta, resolveLabTier } from "@/features/assignments/requirements";
import { AssignmentSourcePicker } from "@/features/assignments/source-picker";
import {
  ArchitectureIllustration,
  InteractiveDiagramPreview,
} from "@/features/architecture/interactive-diagram-preview";
import { ArchitecturePresentationWithLecturerOverrides } from "@/features/architecture/architecture-presentation";
import { TheoryLibrary } from "@/features/workspaces/theory-library";
import { QuizLibrary } from "@/features/courses/quiz-library";
import { buildStudioLiveHref } from "@/features/runtime/standalone-studio-live";
import {
  questionErrors,
  quizErrors,
  type QuizQuestion,
  type QuizQuestionType,
} from "@/features/assignments/quiz-types";

const itemTypes = ["THEORY", "QUIZ", "ESSAY", "STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"] as const;
type ItemType = (typeof itemTypes)[number];

type InteractiveDiagramPreviewKind = "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";

type ReusableStudioLab = {
  id: string;
  sourceWorkspaceId: string;
  sourceWorkspaceName: string;
  title: string;
  description: string | null;
  labMode: string;
  requireRuntimeTrace: boolean;
  updatedAt: string;
};

function InteractiveDiagramItemPreview({
  modelId,
  t,
}: {
  modelId: string;
  t: (en: string, vi: string) => string;
}) {
  const [view, setView] = useState<InteractiveDiagramPreviewKind>("CONTEXT");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const modelQuery = useApiQuery("model", { modelId }, { enabled: Boolean(modelId) });

  if (modelQuery.isPending) {
    return (
      <p
        role="status"
        className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground"
      >
        {t("Loading edited diagram…", "Đang tải sơ đồ đã chỉnh sửa…")}
      </p>
    );
  }

  if (modelQuery.isError || !modelQuery.data) {
    return (
      <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
        {t(
          "The interactive diagram preview is unavailable.",
          "Không thể tải phần xem trước sơ đồ tương tác.",
        )}
      </div>
    );
  }

  const model = modelQuery.data;
  return (
    <section className="space-y-3 rounded-xl border bg-slate-50/70 p-3 dark:bg-muted/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("Edited diagram preview", "Xem trước sơ đồ đã chỉnh sửa")}
        </p>
        <div
          className="flex flex-wrap gap-1"
          role="tablist"
          aria-label={t("Diagram views", "Các góc nhìn sơ đồ")}
        >
          {(
            [
              ["CONTEXT", "C1"],
              ["CONTAINER", "C2"],
              ["COMPONENT", "C3"],
              ["GRAPH", "Graph"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={view === kind}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                view === kind
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-background hover:text-foreground"
              }`}
              onClick={() => setView(kind)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="h-[min(52svh,32rem)] min-h-[20rem] overflow-hidden rounded-lg border bg-background">
        <ArchitecturePresentationWithLecturerOverrides
          model={model}
          selectedId={selectedId}
          onSelect={setSelectedId}
          mode={view === "GRAPH" ? "graph" : "diagram"}
          guidedStatic
          controlledKind={view === "GRAPH" ? undefined : view}
          hideKindSelector
          systemName={model.systemName ?? model.label}
        />
      </div>
    </section>
  );
}

const TYPE_META: Record<
  ItemType,
  { en: string; vi: string; shortEn: string; shortVi: string; icon: LucideIcon }
> = {
  THEORY: {
    en: "Theory",
    vi: "Bài đọc Lý thuyết",
    shortEn: "Theory",
    shortVi: "Lý thuyết",
    icon: BookOpen,
  },
  QUIZ: {
    en: "Quiz",
    vi: "Bài trắc nghiệm (Quiz)",
    shortEn: "Quiz",
    shortVi: "Trắc nghiệm",
    icon: HelpCircle,
  },
  ESSAY: {
    en: "Essay",
    vi: "Tự luận",
    shortEn: "Essay",
    shortVi: "Tự luận",
    icon: FileText,
  },
  STATIC_LAB: {
    en: "Interactive Diagram",
    vi: "Sơ đồ tương tác",
    shortEn: "Interactive Diagram",
    shortVi: "Sơ đồ tương tác",
    icon: GitFork,
  },
  IMPACT_LAB: {
    en: "Theory + Quiz Lab",
    vi: "Lab Lý thuyết + Quiz",
    shortEn: "Theory + Quiz",
    shortVi: "Lý thuyết + Quiz",
    icon: GitFork,
  },
  RUNTIME_LAB: {
    en: "Practice",
    vi: "Thực hành",
    shortEn: "Practice",
    shortVi: "Thực hành",
    icon: Play,
  },
};

type Item = {
  id: string;
  type: ItemType;
  title: string;
  description: string | null;
  position: number;
  assignmentId: string | null;
  content: Record<string, unknown>;
  required: boolean;
};

type Module = {
  id: string;
  title: string;
  description: string | null;
  position: number;
  prerequisiteModuleId: string | null;
  items: Item[];
};

const moduleSortableId = (moduleId: string) => `module:${moduleId}`;
const itemSortableId = (moduleId: string, itemId: string) => `item:${moduleId}:${itemId}`;

function SortableListItem({
  id,
  disabled,
  dragLabel,
  activationArea = "handle",
  children,
}: {
  id: string;
  disabled: boolean;
  dragLabel: string;
  activationArea?: "handle" | "container";
  children: (dragHandle: ReactNode) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const dragHandle =
    disabled || activationArea === "container" ? null : (
      <button
        ref={setActivatorNodeRef}
        type="button"
        className="touch-none cursor-grab rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
        title={dragLabel}
        aria-label={dragLabel}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </button>
    );
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={[
        isDragging ? "relative z-10 opacity-45" : undefined,
        !disabled && activationArea === "container"
          ? "touch-none cursor-grab active:cursor-grabbing"
          : undefined,
      ]
        .filter(Boolean)
        .join(" ")}
      {...(!disabled && activationArea === "container" ? attributes : {})}
      {...(!disabled && activationArea === "container" ? listeners : {})}
    >
      {children(dragHandle)}
    </li>
  );
}

type AssignmentRow = {
  id: string;
  title: string;
  labOrder?: number | null | undefined;
  instructions?: string;
  labMode?: string | null;
  requireRuntimeTrace?: boolean;
  aiPolicy?: unknown;
  referenceSource?:
    | {
        projectId?: string | null | undefined;
        projectName?: string | null | undefined;
        revision?: number | null | undefined;
        modelId?: string | null | undefined;
        snapshotId?: string | null | undefined;
      }
    | null
    | undefined;
};

type InlineQuizQuestion = {
  prompt: string;
  options: string[];
  correctOption: number | null;
  correctOptions?: number[];
  type?: QuizQuestionType;
  explanation: string;
  points: number;
};

function toQuizQuestion(question: InlineQuizQuestion): QuizQuestion {
  const type = question.type ?? "SINGLE_CHOICE";
  return {
    prompt: question.prompt,
    type,
    options: question.options,
    ...(type === "MULTI_CHOICE"
      ? { correctOptions: question.correctOptions ?? [] }
      : { correctOption: question.correctOption }),
    explanation: question.explanation,
    points: question.points,
  };
}

function toInlineQuizQuestion(question: QuizQuestion): InlineQuizQuestion {
  return {
    prompt: question.prompt,
    options: question.options,
    correctOption: question.correctOption ?? null,
    ...(question.correctOptions ? { correctOptions: question.correctOptions } : {}),
    type: question.type,
    explanation: question.explanation ?? "",
    points: question.points ?? 1,
  };
}

type ItemDraft = {
  type: ItemType;
  title: string;
  description: string;
  body: string;
  prompt: string;
  rubric: string;
  quizQuestions: InlineQuizQuestion[];
  passPercent: number;
  assignmentId: string;
  required: boolean;
  lessonKind: "THEORY" | "ARCHITECTURE";
  theoryAssetId: string;
  saveToLibrary: boolean;
  sourceAssetId: string;
  referenceVersionId: string;
  referenceModelId: string;
  quizAssetId: string;
  dueAt: string;
};

type ContentKind = "LESSON" | "DIAGRAM" | "QUIZ" | "PRACTICE";

type ContentTypeStyle = {
  menu: string;
  iconContainer: string;
  indicator: string;
  label: string;
};

const CONTENT_KIND_TO_ITEM_TYPE: Record<ContentKind, ItemType> = {
  LESSON: "THEORY",
  DIAGRAM: "STATIC_LAB",
  QUIZ: "QUIZ",
  PRACTICE: "RUNTIME_LAB",
};

const CONTENT_TYPE_STYLES: Record<ItemType, ContentTypeStyle> = {
  THEORY: {
    menu: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:border-[#2563EB] hover:bg-[#2563EB] hover:text-white active:border-[#1D4ED8] active:bg-[#1D4ED8] focus-visible:ring-[#2563EB]",
    iconContainer:
      "border-[#BFDBFE] bg-[#DBEAFE] text-[#1D4ED8] group-hover:border-white/30 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
    label: "text-[#1D4ED8]",
  },
  STATIC_LAB: {
    menu: "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9] hover:border-[#7C3AED] hover:bg-[#7C3AED] hover:text-white active:border-[#6D28D9] active:bg-[#6D28D9] focus-visible:ring-[#7C3AED]",
    iconContainer:
      "border-[#DDD6FE] bg-[#EDE9FE] text-[#6D28D9] group-hover:border-white/30 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]",
    label: "text-[#6D28D9]",
  },
  QUIZ: {
    menu: "border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:border-[#C2410C] hover:bg-[#C2410C] hover:text-white active:border-[#9A3412] active:bg-[#9A3412] focus-visible:ring-[#C2410C]",
    iconContainer:
      "border-[#FED7AA] bg-[#FFEDD5] text-[#C2410C] group-hover:border-white/30 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]",
    label: "text-[#C2410C]",
  },
  RUNTIME_LAB: {
    menu: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:border-[#047857] hover:bg-[#047857] hover:text-white active:border-[#065F46] active:bg-[#065F46] focus-visible:ring-[#047857]",
    iconContainer:
      "border-[#A7F3D0] bg-[#D1FAE5] text-[#047857] group-hover:border-white/30 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
    label: "text-[#047857]",
  },
  ESSAY: {
    menu: "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-500 hover:bg-slate-600 hover:text-white active:border-slate-700 active:bg-slate-700 focus-visible:ring-slate-500",
    iconContainer:
      "border-slate-200 bg-slate-100 text-slate-700 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-slate-200 bg-slate-50 text-slate-700",
    label: "text-slate-700",
  },
  IMPACT_LAB: {
    menu: "border-indigo-200 bg-indigo-50 text-indigo-700 hover:border-indigo-600 hover:bg-indigo-600 hover:text-white active:border-indigo-700 active:bg-indigo-700 focus-visible:ring-indigo-600",
    iconContainer:
      "border-indigo-200 bg-indigo-100 text-indigo-700 group-hover:bg-white/15 group-hover:text-white",
    indicator: "border-indigo-200 bg-indigo-50 text-indigo-700",
    label: "text-indigo-700",
  },
};

const emptyDraft = (): ItemDraft => ({
  type: "THEORY",
  title: "",
  description: "",
  body: "",
  prompt: "",
  rubric: "",
  quizQuestions: [],
  passPercent: 70,
  assignmentId: "",
  required: true,
  lessonKind: "THEORY",
  theoryAssetId: "",
  saveToLibrary: false,
  sourceAssetId: "",
  referenceVersionId: "",
  referenceModelId: "",
  quizAssetId: "",
  dueAt: "",
});

function draftForContentKind(kind: ContentKind): ItemDraft {
  const draft = emptyDraft();
  if (kind === "LESSON") return { ...draft, type: "THEORY", lessonKind: "THEORY" };
  if (kind === "DIAGRAM") return { ...draft, type: "STATIC_LAB", lessonKind: "ARCHITECTURE" };
  if (kind === "QUIZ") return { ...draft, type: "QUIZ" };
  return { ...draft, type: "RUNTIME_LAB" };
}

function parseRubric(value: string) {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [criterion, score] = line.split("|").map((part) => part.trim());
      const parsed = score === undefined || score === "" ? 10 : Number(score);
      return {
        criterion: criterion || "Criterion",
        maxScore: Number.isFinite(parsed) ? parsed : 10,
      };
    });
}

function rubricText(rubric: unknown) {
  if (!Array.isArray(rubric)) return "";
  return rubric
    .map((entry) => {
      if (!entry || typeof entry !== "object") return "";
      const record = entry as Record<string, unknown>;
      return `${String(record["criterion"] ?? "")}|${String(record["maxScore"] ?? 10)}`;
    })
    .filter(Boolean)
    .join("\n");
}

function contentFromDraft(draft: ItemDraft): Record<string, unknown> {
  if (draft.type === "THEORY")
    return {
      body: draft.body.trim(),
      theoryAssetId: draft.theoryAssetId,
      lessonKind: draft.lessonKind,
      ...(draft.lessonKind === "ARCHITECTURE"
        ? {
            referenceVersionId: draft.referenceVersionId,
            referenceModelId: draft.referenceModelId,
          }
        : {}),
    };
  if (draft.type === "ESSAY")
    return { prompt: draft.prompt.trim(), rubric: parseRubric(draft.rubric) };
  if (draft.type === "QUIZ")
    return {
      quizAssetId: draft.quizAssetId,
      passPercent: draft.passPercent,
      questions: draft.quizQuestions,
    };
  const parsedDue = draft.dueAt ? new Date(draft.dueAt) : null;
  return {
    ...(draft.type === "STATIC_LAB" ? { interactiveDiagram: true } : {}),
    ...(draft.referenceVersionId ? { referenceVersionId: draft.referenceVersionId } : {}),
    ...(draft.referenceModelId ? { referenceModelId: draft.referenceModelId } : {}),
    ...(draft.body.trim() ? { body: draft.body.trim() } : {}),
    dueAt: parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue.toISOString() : null,
  };
}

function toDateTimeLocalValue(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

function draftFromItem(item: Item): ItemDraft {
  const content = item.content ?? {};
  return {
    type: item.type,
    title: item.title,
    description: item.description ?? "",
    body: typeof content["body"] === "string" ? content["body"] : "",
    prompt: typeof content["prompt"] === "string" ? content["prompt"] : "",
    rubric: rubricText(content["rubric"]),
    quizQuestions: Array.isArray(content["questions"])
      ? (content["questions"] as InlineQuizQuestion[])
      : [],
    passPercent: typeof content["passPercent"] === "number" ? Number(content["passPercent"]) : 70,
    assignmentId: item.assignmentId ?? "",
    required: item.required,
    lessonKind: content["lessonKind"] === "ARCHITECTURE" ? "ARCHITECTURE" : "THEORY",
    theoryAssetId: typeof content["theoryAssetId"] === "string" ? content["theoryAssetId"] : "",
    saveToLibrary: false,
    sourceAssetId: "",
    referenceVersionId:
      typeof content["referenceVersionId"] === "string" ? content["referenceVersionId"] : "",
    referenceModelId:
      typeof content["referenceModelId"] === "string" ? content["referenceModelId"] : "",
    quizAssetId: typeof content["quizAssetId"] === "string" ? content["quizAssetId"] : "",
    dueAt: toDateTimeLocalValue(content["dueAt"]),
  };
}

function draftValid(draft: ItemDraft) {
  if (!draft.title.trim()) return false;
  if (draft.type === "THEORY") {
    if (!draft.body.trim() && !(draft.lessonKind === "ARCHITECTURE" && draft.referenceModelId)) {
      return false;
    }
  }
  if (draft.type === "ESSAY" && !draft.prompt.trim()) return false;
  if (draft.type === "QUIZ") {
    if (!draft.assignmentId && !draft.quizAssetId && draft.quizQuestions.length < 1) {
      return false;
    }
    if (
      draft.quizQuestions.length > 0 &&
      draft.quizQuestions.some((question) => {
        const isMulti = question.type === "MULTI_CHOICE";
        const isTrueFalse = question.type === "TRUE_FALSE";
        const multi = question.correctOptions;
        const validMulti =
          Array.isArray(multi) &&
          multi.length > 0 &&
          new Set(multi).size === multi.length &&
          multi.every(
            (idx) =>
              typeof idx === "number" &&
              Number.isInteger(idx) &&
              idx >= 0 &&
              idx < question.options.length,
          );
        const validSingle =
          question.correctOption != null &&
          Number.isInteger(question.correctOption) &&
          question.correctOption >= 0 &&
          question.correctOption < question.options.length;
        const hasValidOptions =
          question.options.length >= 2 &&
          question.options.length <= 8 &&
          (!isTrueFalse || question.options.length === 2) &&
          question.options.every((option) => option.trim().length > 0);
        return !question.prompt.trim() || !hasValidOptions || !(isMulti ? validMulti : validSingle);
      })
    ) {
      return false;
    }
  }
  if (draft.type === "STATIC_LAB") {
    return Boolean(draft.assignmentId || draft.referenceModelId);
  }
  if (["IMPACT_LAB", "RUNTIME_LAB"].includes(draft.type) && !draft.assignmentId) {
    return false;
  }
  return true;
}

function itemTypeForAssignment(assignment: {
  labMode?: string | null | undefined;
  requireRuntimeTrace?: boolean | null | undefined;
  aiPolicy?: unknown;
}): ItemType {
  const tier = resolveLabTier(assignment);
  if (tier === "THEORY_QUIZ_STUDIO") return "RUNTIME_LAB";
  if (tier === "THEORY_ONLY") return "STATIC_LAB";
  return "IMPACT_LAB";
}

function collectPublishIssues(
  modules: Module[],
  assignments: AssignmentRow[],
  t: (en: string, vi: string) => string,
): string[] {
  if (modules.length === 0) {
    return [
      t(
        "Add at least one Module before publishing.",
        "Hãy thêm ít nhất một học phần trước khi công bố.",
      ),
    ];
  }
  const issues: string[] = [];
  for (const module of modules) {
    const moduleLabel = `${t("Module", "Học phần")} ${module.position} · ${module.title}`;
    if (module.items.length === 0) {
      issues.push(
        t(
          `${moduleLabel} has no learning content. Add a Lesson, Quiz, or Practice, or remove this Module.`,
          `${moduleLabel} chưa có nội dung học. Hãy thêm bài học, Quiz hoặc bài thực hành, hoặc xóa học phần này.`,
        ),
      );
      continue;
    }
    for (const item of module.items) {
      const itemLabel = `${moduleLabel} › ${item.title}`;
      if (
        item.type === "THEORY" &&
        (typeof item.content?.["body"] !== "string" || !item.content["body"].trim())
      ) {
        issues.push(
          t(`${itemLabel} is missing Theory content.`, `${itemLabel} chưa có nội dung Theory.`),
        );
      }
      if (item.type === "ESSAY") {
        const promptText =
          typeof item.content?.["prompt"] === "string" ? item.content["prompt"].trim() : "";
        const rawRubric = item.content?.["rubric"];
        const hasRubric =
          (Array.isArray(rawRubric) && rawRubric.length > 0) ||
          (typeof rawRubric === "string" && rawRubric.trim().length > 0) ||
          (typeof rawRubric === "object" &&
            rawRubric !== null &&
            !Array.isArray(rawRubric) &&
            Object.keys(rawRubric).length > 0);
        if (!promptText || !hasRubric) {
          issues.push(
            t(
              `${itemLabel} is missing the Essay prompt or grading rubric.`,
              `${itemLabel} chưa có đề bài hoặc tiêu chí chấm tự luận.`,
            ),
          );
        }
      }
      if (item.type === "QUIZ" && !item.assignmentId) {
        const questions = item.content?.["questions"];
        if (!Array.isArray(questions) || questions.length === 0) {
          issues.push(
            t(`${itemLabel} has no Quiz questions.`, `${itemLabel} chưa có câu hỏi Quiz.`),
          );
        } else {
          for (let qIndex = 0; qIndex < questions.length; qIndex += 1) {
            const raw = questions[qIndex] as Record<string, unknown> | null;
            const prompt = typeof raw?.["prompt"] === "string" ? raw["prompt"].trim() : "";
            const options = Array.isArray(raw?.["options"]) ? raw["options"] : [];
            const validOptions =
              options.length >= 2 &&
              options.every((opt) => typeof opt === "string" && opt.trim().length > 0);
            const qType = typeof raw?.["type"] === "string" ? raw["type"] : "SINGLE_CHOICE";
            const correctOption = raw?.["correctOption"];
            const correctOptions = raw?.["correctOptions"];
            const hasCorrect =
              qType === "MULTI_CHOICE"
                ? Array.isArray(correctOptions) &&
                  correctOptions.some(
                    (idx) => typeof idx === "number" && idx >= 0 && idx < options.length,
                  )
                : typeof correctOption === "number" &&
                  correctOption >= 0 &&
                  correctOption < options.length;
            if (!prompt || !validOptions || !hasCorrect) {
              issues.push(
                t(
                  `${itemLabel}: Question #${qIndex + 1} needs prompt, options, and a correct answer.`,
                  `${itemLabel}: Câu hỏi #${qIndex + 1} cần đầy đủ nội dung, lựa chọn và đáp án đúng.`,
                ),
              );
            }
          }
        }
      }
      if (["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type)) {
        const linked = item.assignmentId
          ? assignments.find((assignment) => assignment.id === item.assignmentId)
          : undefined;
        const hasStandaloneModel =
          item.type === "STATIC_LAB" &&
          typeof item.content?.["referenceModelId"] === "string" &&
          item.content["referenceModelId"].trim().length > 0;
        if (!linked && !hasStandaloneModel) {
          issues.push(
            t(
              item.type === "STATIC_LAB"
                ? `${itemLabel} needs a prepared Reference Repository diagram.`
                : `${itemLabel} is not linked to an available Lab in this class.`,
              item.type === "STATIC_LAB"
                ? `${itemLabel} cần chọn phiên bản Repository đã phân tích.`
                : `${itemLabel} chưa liên kết với Lab khả dụng trong lớp này.`,
            ),
          );
        } else if (item.type === "RUNTIME_LAB" && linked && !linked.requireRuntimeTrace) {
          issues.push(
            t(
              `${itemLabel} requires a Lab with Runtime/Studio configured.`,
              `${itemLabel} cần một Lab đã cấu hình Runtime/Studio.`,
            ),
          );
        }
      }
    }
  }
  return issues;
}

type PublishChecklistEntry = {
  code?: unknown;
  message?: unknown;
  itemTitle?: unknown;
  moduleTitle?: unknown;
};

function localizedPublishChecklistEntry(
  entry: PublishChecklistEntry,
  t: (en: string, vi: string) => string,
): string {
  const code = typeof entry.code === "string" ? entry.code : "";
  const rawMessage = typeof entry.message === "string" ? entry.message : "";
  const itemTitle = typeof entry.itemTitle === "string" ? entry.itemTitle.trim() : "";
  const prefix = itemTitle ? `${itemTitle}: ` : "";

  if (
    code === "STUDIO_READINESS_BLOCKED" ||
    code === "COURSE_STUDIO_TOPOLOGY" ||
    rawMessage.includes("Docker runtime topology is not ready")
  ) {
    return t(
      `${prefix}Docker runtime topology is not ready. Open this Studio Lab, run Prepare Docker runtime/Sync Docker in Step 5, save it, then publish again.`,
      `${prefix}Docker runtime topology chưa sẵn sàng. Hãy mở Studio Lab này, chạy Prepare Docker runtime/Sync Docker ở Step 5, lưu lại rồi công bố lại.`,
    );
  }
  if (
    code === "COURSE_RUNTIME_REQUIRED" ||
    rawMessage === "Runtime Lab must require a runtime trace"
  ) {
    return t(
      `${prefix}This Studio Lab must have Runtime/Studio configured before publishing.`,
      `${prefix}Studio Lab này phải được cấu hình Runtime/Studio trước khi công bố.`,
    );
  }
  if (
    code === "COURSE_LAB_LINK" ||
    rawMessage === "Lab item must link to a published Workspace Assignment"
  ) {
    return t(
      `${prefix}Link this Practice item to a Lab in the current class before publishing.`,
      `${prefix}Hãy liên kết mục Practice này với một bài Lab trong lớp trước khi công bố.`,
    );
  }
  return rawMessage || t("This item is not ready to publish.", "Mục này chưa sẵn sàng để công bố.");
}

function ItemFields({
  draft,
  onChange,
  assignments,
  t,
}: {
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  assignments: AssignmentRow[];
  t: (en: string, vi: string) => string;
}) {
  const isStandaloneContent = ["THEORY", "QUIZ", "ESSAY"].includes(draft.type);
  const labs =
    draft.type === "RUNTIME_LAB"
      ? assignments.filter((assignment) => assignment.requireRuntimeTrace)
      : assignments;
  const needsAssignment = !isStandaloneContent;
  return (
    <div className="space-y-3.5">
      {needsAssignment && (
        <label className="block space-y-1 text-xs font-medium">
          <span>{t("Select created Lab", "Chọn bài Lab đã tạo (từ tab Tạo Lab)")}</span>
          <select
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            value={draft.assignmentId}
            onChange={(event) => {
              const nextId = event.target.value;
              const picked = assignments.find((a) => a.id === nextId);
              if (picked) {
                onChange({
                  assignmentId: nextId,
                  type: itemTypeForAssignment(picked),
                  title: draft.title.trim() ? draft.title : picked.title,
                  description: draft.description.trim()
                    ? draft.description
                    : (picked.instructions
                        ?.split("\n")[0]
                        ?.replace(/^#+\s*/, "")
                        .slice(0, 160) ?? ""),
                });
              } else {
                onChange({ assignmentId: "" });
              }
            }}
          >
            <option value="">
              {t("Choose a Lab in this class…", "Chọn bài Lab trong lớp này…")}
            </option>
            {(labs.length > 0 ? labs : assignments).map((assignment) => {
              const tier = resolveLabTier(assignment);
              const meta = labTierMeta(tier);
              return (
                <option key={assignment.id} value={assignment.id}>
                  [{t(meta.shortEn, meta.shortVi)}] {assignment.title}
                </option>
              );
            })}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-xs font-medium">
          <span>{t("Learning item type", "Loại nội dung học")}</span>
          <select
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            value={draft.type}
            onChange={(event) => {
              const nextType = event.target.value as ItemType;
              onChange({
                type: nextType,
                ...(isStandaloneContent || ["THEORY", "QUIZ", "ESSAY"].includes(nextType)
                  ? { assignmentId: "" }
                  : {}),
              });
            }}
          >
            {(["THEORY", "QUIZ", "STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"] as const).map(
              (type) => (
                <option key={type} value={type}>
                  {t(TYPE_META[type].en, TYPE_META[type].vi)}
                </option>
              ),
            )}
          </select>
        </label>
        <label className="block space-y-1 text-xs font-medium">
          <span>{t("Display title in chapter", "Tên hiển thị trong chương")}</span>
          <Input
            required
            maxLength={255}
            value={draft.title}
            placeholder={t("Auto-filled when you pick a Lab", "Tự động điền khi chọn bài Lab")}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs font-medium">
        <span>{t("Short description", "Mô tả ngắn")}</span>
        <Input
          value={draft.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </label>
      {needsAssignment && (
        <label className="block space-y-1 text-xs font-medium">
          <span>{t("Due date (optional)", "Hạn nộp (tùy chọn)")}</span>
          <DateTimePicker value={draft.dueAt} onValueChange={(dueAt) => onChange({ dueAt })} />
        </label>
      )}
      {draft.type === "THEORY" && (
        <label className="block space-y-1 text-xs font-medium">
          <span>{t("Theory content", "Nội dung lý thuyết")}</span>
          <Textarea
            rows={9}
            value={draft.body}
            onChange={(event) => onChange({ body: event.target.value })}
          />
        </label>
      )}
      {draft.type === "QUIZ" && (
        <div className="space-y-3 rounded-xl border bg-muted/20 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Quiz questions", "Câu hỏi Quiz")}
            </p>
            <label className="flex items-center gap-2 text-xs font-medium">
              {t("Pass", "Điểm đạt")}
              <Input
                className="h-8 w-20"
                type="number"
                min={1}
                max={100}
                value={draft.passPercent}
                onChange={(event) => onChange({ passPercent: Number(event.target.value) })}
              />
              %
            </label>
          </div>
          {draft.quizQuestions.map((question, questionIndex) => (
            <div key={questionIndex} className="space-y-2 rounded-lg border bg-background p-3">
              <div className="flex items-center gap-2">
                <Input
                  aria-label={t(`Question ${questionIndex + 1}`, `Câu ${questionIndex + 1}`)}
                  placeholder={t("Question prompt", "Nội dung câu hỏi")}
                  value={question.prompt}
                  onChange={(event) =>
                    onChange({
                      quizQuestions: draft.quizQuestions.map((entry, index) =>
                        index === questionIndex ? { ...entry, prompt: event.target.value } : entry,
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t("Remove question", "Xóa câu hỏi")}
                  onClick={() =>
                    onChange({
                      quizQuestions: draft.quizQuestions.filter(
                        (_, index) => index !== questionIndex,
                      ),
                    })
                  }
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
              <Textarea
                rows={3}
                aria-label={t("Answer options", "Các phương án")}
                placeholder={t("One answer option per line", "Mỗi dòng là một phương án")}
                value={question.options.join("\n")}
                onChange={(event) =>
                  onChange({
                    quizQuestions: draft.quizQuestions.map((entry, index) =>
                      index === questionIndex
                        ? { ...entry, options: event.target.value.split("\n") }
                        : entry,
                    ),
                  })
                }
              />
              <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
                <label className="space-y-1 text-xs font-medium">
                  <span>{t("Correct option", "Đáp án đúng")}</span>
                  <select
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    value={question.correctOption ?? ""}
                    onChange={(event) =>
                      onChange({
                        quizQuestions: draft.quizQuestions.map((entry, index) =>
                          index === questionIndex
                            ? { ...entry, correctOption: Number(event.target.value) }
                            : entry,
                        ),
                      })
                    }
                  >
                    {question.options.map((option, optionIndex) => (
                      <option key={optionIndex} value={optionIndex}>
                        {optionIndex + 1}. {option || t("Option", "Phương án")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>{t("Explanation", "Giải thích")}</span>
                  <Input
                    value={question.explanation}
                    onChange={(event) =>
                      onChange({
                        quizQuestions: draft.quizQuestions.map((entry, index) =>
                          index === questionIndex
                            ? { ...entry, explanation: event.target.value }
                            : entry,
                        ),
                      })
                    }
                  />
                </label>
              </div>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onChange({
                quizQuestions: [
                  ...draft.quizQuestions,
                  { prompt: "", options: ["", ""], correctOption: 0, explanation: "", points: 1 },
                ],
              })
            }
          >
            <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
            {t("Add question", "Thêm câu hỏi")}
          </Button>
        </div>
      )}
      <label className="flex items-center gap-2 text-xs font-medium">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={draft.required}
          onChange={(event) => onChange({ required: event.target.checked })}
        />
        {t("Required learning item", "Nội dung học bắt buộc")}
      </label>
    </div>
  );
}

function ComposerTitleInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      <span>{label}</span>
      <Input
        required
        maxLength={255}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function StudioLabArchitecturePreview({
  modelId,
  t,
}: {
  modelId?: string | null | undefined;
  t: (en: string, vi: string) => string;
}) {
  const modelQuery = useApiQuery(
    "model",
    { modelId: modelId ?? "" },
    { enabled: Boolean(modelId) },
  );

  if (!modelId) {
    return (
      <div className="flex min-h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
        {t(
          "No architecture preview is available for this Lab.",
          "Lab này chưa có bản xem trước kiến trúc.",
        )}
      </div>
    );
  }
  if (modelQuery.isPending) {
    return (
      <div className="flex min-h-64 items-center justify-center rounded-xl border bg-slate-50 text-sm text-slate-500">
        {t("Loading architecture preview…", "Đang tải bản xem trước kiến trúc…")}
      </div>
    );
  }
  if (modelQuery.isError || !modelQuery.data) {
    return (
      <div className="flex min-h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
        {t("The architecture preview is unavailable.", "Không thể tải bản xem trước kiến trúc.")}
      </div>
    );
  }
  return (
    <div className="h-64 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <ArchitecturePresentationWithLecturerOverrides
        model={modelQuery.data}
        selectedId={null}
        onSelect={() => undefined}
        mode="diagram"
        guidedStatic
        hideKindSelector
        systemName={modelQuery.data.systemName ?? modelQuery.data.label}
      />
    </div>
  );
}

type IllustrationProps = { className?: string };

function IsometricServer({
  x,
  y,
  scale = 1,
  opacity = 1,
  className,
}: {
  x: number;
  y: number;
  scale?: number;
  opacity?: number;
  className?: string;
}) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${scale})`}
      opacity={opacity}
      className={className}
      stroke="#075BE8"
      strokeWidth="1.5"
      strokeLinejoin="round"
    >
      <ellipse cx="0" cy="11" rx="28" ry="6" fill="#3182F6" opacity="0.13" stroke="none" />
      {[0, -12, -24].map((offsetY) => (
        <g key={offsetY} transform={`translate(0 ${offsetY})`}>
          <path d="M-24 -8L0 3 24 -8 24 2 0 13 -24 2Z" fill="#fff" />
          <path d="M0 3L24 -8V2L0 13Z" fill="#83BCFF" />
          <path d="M-24 -8L0 -19 24 -8 0 3Z" fill="#E6F3FF" />
          <circle cx="-18" cy="0" r="1.65" fill="#00BFBB" stroke="none" />
          <path d="M-13 2l8 3.6" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

function CreateLabIllustration({ className }: IllustrationProps) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 360 200"
      className={`mavis-studio-create-illustration h-auto w-full ${className ?? ""}`}
      role="img"
      aria-label="Repository connected to service nodes"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-folder`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#A1F5EC" />
          <stop offset="1" stopColor="#62E8DF" />
        </linearGradient>
        <linearGradient id={`${id}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFF" />
          <stop offset="1" stopColor="#EAF4FF" />
        </linearGradient>
        <filter id={`${id}-shadow`} x="-20%" y="-50%" width="140%" height="220%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <ellipse
        cx="180"
        cy="190"
        rx="126"
        ry="7"
        fill="#3182F6"
        opacity=".12"
        filter={`url(#${id}-shadow)`}
      />
      <path
        d="M40 126 180 65l140 61-140 68Z"
        fill="#EAF4FF"
        stroke="#3182F6"
        strokeWidth="1.5"
        strokeDasharray="4 5"
        strokeLinejoin="round"
      />
      <g
        className="mavis-studio-create-connections"
        fill="none"
        stroke="#075BE8"
        strokeWidth="1.5"
        strokeDasharray="2 5"
        strokeLinecap="round"
      >
        <path d="M108 103h144M180 103v30" />
        <path d="M180 50v53" />
        <circle cx="180" cy="103" r="2" fill="#075BE8" stroke="none" />
      </g>
      <IsometricServer x={108} y={103} className="mavis-studio-create-server" />
      <IsometricServer x={252} y={103} className="mavis-studio-create-server" />
      <IsometricServer x={180} y={143} scale={1.08} className="mavis-studio-create-server" />
      <g transform="translate(148 17)">
        <g className="mavis-studio-create-folder">
          <path
            d="M5 18V5h25l8 9h25v39H5Z"
            fill={`url(#${id}-folder)`}
            stroke="#00A6AD"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <rect
            x="0"
            y="17"
            width="62"
            height="42"
            rx="6"
            fill={`url(#${id}-front)`}
            stroke="#075BE8"
            strokeWidth="2.2"
          />
          <path
            d="m16 30 8 8-8 8M46 30l-8 8 8 8M34 27l-8 22"
            fill="none"
            stroke="#075BE8"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
    </svg>
  );
}

function ExistingLabIllustration({ className }: IllustrationProps) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 360 200"
      className={`mavis-studio-existing-illustration h-auto w-full ${className ?? ""}`}
      role="img"
      aria-label="Saved Studio Lab cards"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <filter id={`${id}-shadow`} x="-20%" y="-50%" width="140%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <ellipse
        cx="180"
        cy="188"
        rx="128"
        ry="7"
        fill="#3182F6"
        opacity=".14"
        filter={`url(#${id}-shadow)`}
      />
      <g transform="translate(20 48) rotate(-10 58 58)" opacity=".5">
        <g className="mavis-studio-existing-rear-left">
          <rect
            width="110"
            height="120"
            rx="16"
            fill="#EAF4FF"
            stroke="#3182F6"
            strokeWidth="1.8"
          />
          <IsometricServer x={56} y={44} scale={0.42} />
          <path d="M18 88h72M18 103h56" stroke="#9EC8FA" strokeWidth="7" strokeLinecap="round" />
        </g>
      </g>
      <g transform="translate(230 48) rotate(10 58 58)" opacity=".5">
        <g className="mavis-studio-existing-rear-right">
          <rect
            width="110"
            height="120"
            rx="16"
            fill="#EAF4FF"
            stroke="#3182F6"
            strokeWidth="1.8"
          />
          <IsometricServer x={56} y={44} scale={0.42} />
          <path d="M18 88h72M18 103h56" stroke="#9EC8FA" strokeWidth="7" strokeLinecap="round" />
        </g>
      </g>
      <g transform="translate(94 39)">
        <g className="mavis-studio-existing-main">
          <rect width="172" height="140" rx="15" fill="#FFF" stroke="#075BE8" strokeWidth="2" />
          <path d="M0 137h172" stroke="#0066F5" strokeWidth="2.4" />
          <path
            d="M141 0v30l-11-7-11 7V0Z"
            fill="#62E8DF"
            stroke="#00A6AD"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <g
            className="mavis-studio-existing-diagram"
            fill="none"
            stroke="#075BE8"
            strokeWidth="1.3"
            strokeLinecap="round"
          >
            <path d="M85 26v24M85 50 48 69M85 50l38 19" />
          </g>
          <IsometricServer x={85} y={26} scale={0.56} />
          <IsometricServer x={48} y={69} scale={0.56} />
          <IsometricServer x={123} y={69} scale={0.56} />
          <path d="M24 119h124M24 132h82" stroke="#9EC8FA" strokeWidth="7" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function StudioLabReview({
  lab,
  savedFromStudio,
  onEdit,
  onChooseAnother,
  t,
}: {
  lab: AssignmentRow;
  savedFromStudio: boolean;
  onEdit: () => void;
  onChooseAnother: () => void;
  t: (en: string, vi: string) => string;
}) {
  const reference = lab.referenceSource;
  const description = lab.instructions?.split("\n")[0]?.replace(/^#+\s*/, "") ?? "";
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-10">
      {savedFromStudio && (
        <div
          className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-5 py-4 font-semibold text-emerald-800"
          role="status"
        >
          <CheckCircle2 className="size-6 shrink-0" aria-hidden="true" />
          {t(
            "Saved to Studio Lab Library. This lab is selected for this milestone.",
            "Đã lưu vào Thư viện Studio Lab. Lab này đang được chọn cho milestone này.",
          )}
        </div>
      )}
      <section className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h3 className="truncate text-3xl font-bold tracking-tight text-slate-950">
                {lab.title}
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
                <CheckCircle2 className="size-4" aria-hidden="true" />
                {t("Ready", "Sẵn sàng")}
              </span>
            </div>
            <p className="max-w-3xl text-base text-slate-600">
              {description || t("No description provided.", "Chưa có mô tả.")}
            </p>
          </div>
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(19rem,0.9fr)]">
          <StudioLabArchitecturePreview modelId={reference?.modelId} t={t} />
          <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 px-4">
            {[
              [
                t("Repository", "Repository"),
                reference?.projectName || t("Not available", "Chưa có"),
              ],
              [
                t("Revision", "Revision"),
                reference?.revision ? `rev ${reference.revision}` : t("Not available", "Chưa có"),
              ],
              [
                t("Exercise goal", "Mục tiêu bài tập"),
                description || t("Not specified", "Chưa xác định"),
              ],
              [
                t("Target service", "Service mục tiêu"),
                t("Configured in Studio Live", "Được cấu hình trong Studio Live"),
              ],
              [
                t("Scenario", "Kịch bản"),
                t("Configured in Studio Live", "Được cấu hình trong Studio Live"),
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="grid grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] gap-4 py-3 text-sm"
              >
                <dt className="font-semibold text-slate-800">{label}</dt>
                <dd className="min-w-0 truncate text-slate-600" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
          <Button type="button" variant="outline" onClick={onEdit}>
            <Pencil className="mr-1.5 size-4" aria-hidden="true" />
            {t("Edit in Studio Live", "Chỉnh sửa trong Studio Live")}
          </Button>
          <Button type="button" variant="ghost" onClick={onChooseAnother}>
            {t("Choose another lab", "Chọn Lab khác")}
          </Button>
        </div>
      </section>
    </div>
  );
}

function AddContentDialog({
  mode = "create",
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  moduleId,
  moduleTitle,
  studioLabReview = false,
  onStudioLabReviewChange,
  studioLabSaved = false,
  draft,
  onChange,
  assignments,
  loading,
  loadError,
  submitError,
  saving,
  onSubmit,
  t,
}: {
  mode?: "create" | "edit";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName?: string;
  moduleId?: string;
  moduleTitle?: string;
  studioLabReview?: boolean;
  onStudioLabReviewChange?: (review: boolean) => void;
  studioLabSaved?: boolean;
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  assignments: AssignmentRow[];
  loading: boolean;
  loadError: string | null;
  submitError: unknown;
  saving: boolean;
  onSubmit: (event: React.FormEvent) => void;
  t: (en: string, vi: string) => string;
}) {
  const { locale, t: translate } = useLocale();
  const activeLocale = locale === "vi" ? "vi" : "en";
  const resolvedSubmitError = (() => {
    if (!submitError) return "";
    if (typeof submitError === "string") return translate(submitError);
    if (
      typeof submitError === "object" &&
      submitError !== null &&
      ("en" in submitError || "vi" in submitError || "code" in submitError) &&
      !(submitError instanceof Error)
    ) {
      return resolveLocalizedMessage(submitError as LocalizedMessage, activeLocale, translate);
    }
    return getLocalizedErrorMessage(submitError, locale);
  })();
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [repositoryDialogMode, setRepositoryDialogMode] = useState<"library" | "github" | "zip">(
    "library",
  );
  const [repositorySetupError, setRepositorySetupError] = useState<string | null>(null);
  const [studioLabLibraryOpen, setStudioLabLibraryOpen] = useState(false);
  const [studioLabLibraryTab, setStudioLabLibraryTab] = useState<"current" | "other">("current");
  const [importingStudioLabId, setImportingStudioLabId] = useState<string | null>(null);
  const [discardChangesOpen, setDiscardChangesOpen] = useState(false);
  const initialLessonDraftRef = useRef({ title: draft.title, body: draft.body });
  const lessonDraftDirtyRef = useRef(false);
  const previousOpenRef = useRef(false);
  const studioLabCreationForModel = useRef<string | null>(null);
  const createStudioLab = useApiMutation("createAssignment");
  useEffect(() => {
    if (open && !previousOpenRef.current) {
      initialLessonDraftRef.current = { title: draft.title, body: draft.body };
      lessonDraftDirtyRef.current = false;
    }
    previousOpenRef.current = open;
  }, [draft.body, draft.title, open]);
  useEffect(() => {
    if (!repositoryDialogOpen) studioLabCreationForModel.current = null;
  }, [repositoryDialogOpen]);
  const openRepositoryPicker = (pickerMode: "library" | "github" | "zip" = "library") => {
    setRepositorySetupError(null);
    setRepositoryDialogMode(pickerMode);
    setRepositoryDialogOpen(true);
  };
  const contentKind =
    draft.type === "THEORY"
      ? "LESSON"
      : draft.type === "STATIC_LAB"
        ? "DIAGRAM"
        : draft.type === "QUIZ"
          ? "QUIZ"
          : "PRACTICE";
  const isDiagram = contentKind === "DIAGRAM";
  const isPractice = contentKind === "PRACTICE";
  const isLessonComposer = contentKind === "LESSON";
  const isFullBleedCanvas = isDiagram || isPractice;
  const usesFullscreenEditor = isFullBleedCanvas || isLessonComposer || contentKind === "QUIZ";
  const requestClose = () => {
    if (isLessonComposer && lessonDraftDirtyRef.current) {
      setDiscardChangesOpen(true);
      return;
    }
    onOpenChange(false);
  };
  const studioLabs = assignments.filter(
    (assignment) => assignment.requireRuntimeTrace || assignment.labMode === "THEORY_QUIZ_STUDIO",
  );
  const queryClient = useQueryClient();
  const reusableStudioLabs = useQuery({
    queryKey: ["api", "reusable-studio-labs", workspaceId],
    queryFn: ({ signal }) =>
      api<ReusableStudioLab[]>(`workspaces/${workspaceId}/course-labs/reusable`, { signal }),
    enabled: Boolean(workspaceId && studioLabLibraryOpen && studioLabLibraryTab === "other"),
    retry: false,
  });
  const selectedLab = (contentKind === "DIAGRAM" ? assignments : studioLabs).find(
    (assignment) => assignment.id === draft.assignmentId,
  );
  const importReusableStudioLab = async (lab: ReusableStudioLab) => {
    if (importingStudioLabId) return;
    setImportingStudioLabId(lab.id);
    try {
      const bundle = await api(`workspaces/${lab.sourceWorkspaceId}/course-labs/${lab.id}/export`);
      const imported = await api<{ assignmentId: string; title: string }>(
        `workspaces/${workspaceId}/course-labs/import`,
        { method: "POST", body: JSON.stringify(bundle) },
      );
      onChange({
        assignmentId: imported.assignmentId,
        title: imported.title,
        referenceModelId: "",
        description: lab.description ?? "",
      });
      onStudioLabReviewChange?.(true);
      setStudioLabLibraryOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["api", "assignments", workspaceId] });
    } finally {
      setImportingStudioLabId(null);
    }
  };
  const submitLabel =
    mode === "edit"
      ? t("Save changes", "Lưu thay đổi")
      : contentKind === "LESSON"
        ? t("Add Lesson", "Thêm bài học")
        : contentKind === "DIAGRAM"
          ? t("Add Interactive Diagram", "Thêm Sơ đồ tương tác")
          : contentKind === "QUIZ"
            ? t("Add Quiz", "Thêm Quiz")
            : t("Add Studio Lab", "Thêm Studio Lab");
  const openStudioLive = (assignmentId: string, savedFromStudio = false) => {
    const returnTo = `/workspace-overview?workspace=${encodeURIComponent(workspaceId)}&intent=studio-lab-review&assignment=${encodeURIComponent(assignmentId)}${moduleId ? `&module=${encodeURIComponent(moduleId)}` : ""}${savedFromStudio ? "&saved=1" : ""}`;
    window.location.assign(
      `${buildStudioLiveHref({ workspaceId, assignmentId, mode: "author", returnTo })}&studioFlow=curriculum&milestone=${encodeURIComponent(moduleTitle ?? "")}`,
    );
  };
  const attachStudioLabToRepository = (modelId: string) => {
    if (studioLabCreationForModel.current === modelId) return;
    setRepositoryDialogOpen(false);
    const existingLab = assignments.find(
      (assignment) =>
        assignment.referenceSource?.modelId === modelId &&
        (assignment.requireRuntimeTrace || assignment.labMode === "THEORY_QUIZ_STUDIO"),
    );

    if (existingLab) {
      onChange({
        referenceModelId: modelId,
        assignmentId: existingLab.id,
        title: draft.title.trim() || existingLab.title,
        description:
          existingLab.instructions
            ?.split("\n")[0]
            ?.replace(/^#+\s*/, "")
            .slice(0, 160) ?? "",
      });
      setRepositorySetupError(null);
      studioLabCreationForModel.current = modelId;
      openStudioLive(existingLab.id, false);
      return;
    }

    const title = draft.title.trim() || `Studio Lab ${assignments.length + 1}`;
    setRepositorySetupError(null);
    studioLabCreationForModel.current = modelId;
    createStudioLab.mutate(
      {
        workspaceId,
        title,
        description: "",
        dueAt: null,
        requireRuntimeTrace: true,
        labMode: "THEORY_QUIZ_STUDIO",
        aiPolicy: { labTier: "THEORY_QUIZ_STUDIO", skipQuiz: false },
        requiredDiagramTypes: [],
        clearReferenceSource: false,
        referenceModelId: modelId,
      },
      {
        onSuccess: (lab) => {
          onChange({ referenceModelId: modelId, assignmentId: lab.id, title: lab.title });
          openStudioLive(lab.id, true);
        },
        onError: (error) => {
          studioLabCreationForModel.current = null;
          setRepositorySetupError(getLocalizedErrorMessage(error, locale));
        },
      },
    );
  };

  const showStudioReview = contentKind === "PRACTICE" && studioLabReview && Boolean(selectedLab);
  const reviewLab = selectedLab;

  return (
    // prettier-ignore
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving || createStudioLab.isPending) return;
        if (next) {
          onOpenChange(true);
          return;
        }
        requestClose();
      }}
    >
      <DialogContent
        className={`flex h-[100svh] w-screen max-w-none flex-col overflow-hidden rounded-none border-0 p-0 [&>button:last-child]:hidden ${
          usesFullscreenEditor
            ? "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:slide-in-from-bottom-2 data-[state=closed]:slide-out-to-bottom-1 data-[state=open]:duration-[220ms] data-[state=closed]:duration-[150ms]"
            : ""
        }`}
      >
        {!usesFullscreenEditor ? (
          <DialogClose
            aria-label={t("Exit editor", "Thoát khỏi trình soạn thảo")}
            className="absolute top-4 right-6 z-20 inline-flex h-10 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-semibold text-foreground shadow-sm transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
          >
            <X className="size-4" aria-hidden="true" />
            <span>{t("Exit", "Thoát")}</span>
          </DialogClose>
        ) : null}
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
          <div
            className={`${
              usesFullscreenEditor
                ? "flex min-h-0 min-w-0 flex-1 overflow-hidden"
                : "min-h-0 min-w-0 flex-1 px-6 pt-20 pb-5 space-y-5 overflow-x-hidden overflow-y-auto"
            }`}
          >
            {isLessonComposer && loading && (
              <div
                role="status"
                className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground"
              >
                {t("Loading available content…", "Đang tải nội dung có sẵn…")}
              </div>
            )}
            {isLessonComposer && loadError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {loadError}
              </div>
            )}

            {contentKind === "LESSON" && (
              <TheoryLibrary
                embedded
                composer={{
                  workspaceId,
                  title: draft.title,
                  body: draft.body,
                  context: {
                    className: workspaceName || workspaceId,
                    ...(moduleTitle ? { moduleTitle } : {}),
                  },
                  onCancel: requestClose,
                  onChange: ({ title, body, theoryAssetId, saveToLibrary, sourceAssetId }) => {
                    lessonDraftDirtyRef.current =
                      title !== initialLessonDraftRef.current.title ||
                      body !== initialLessonDraftRef.current.body;
                    onChange({
                      title,
                      body,
                      theoryAssetId,
                      saveToLibrary: Boolean(saveToLibrary),
                      sourceAssetId: sourceAssetId ?? "",
                      lessonKind: "THEORY",
                      referenceVersionId: "",
                      referenceModelId: "",
                      description: body
                        .replace(/[#*_`>\n]/g, " ")
                        .trim()
                        .slice(0, 160),
                    });
                  },
                }}
              />
            )}

            {contentKind === "DIAGRAM" && (
              <InteractiveDiagramPreview
                embedded
                workspaceId={workspaceId}
                mode={contentKind === "DIAGRAM" ? "create" : mode}
                {...(mode === "edit" && draft.referenceModelId
                  ? { initialModelId: draft.referenceModelId }
                  : {})}
                onCancel={() => onOpenChange(false)}
                submitDisabled={
                  saving || loading || createStudioLab.isPending || !draftValid(draft)
                }
                onModelSelected={({ modelId, snapshotId, title }) =>
                  onChange({
                    referenceModelId: modelId,
                    referenceVersionId: snapshotId,
                    title: draft.title.trim() || title,
                  })
                }
              />
            )}

            {contentKind === "QUIZ" && (
              <QuizLibrary
                embedded
                workspaceId={workspaceId}
                {...(workspaceName ? { className: workspaceName } : {})}
                {...(moduleTitle ? { moduleTitle } : {})}
                {...(moduleId ? { currentModuleId: moduleId } : {})}
                composer={{
                  quizAssetId: draft.quizAssetId,
                  title: draft.title,
                  description: draft.description,
                  passPercent: draft.passPercent,
                  questions: draft.quizQuestions.map(toQuizQuestion),
                  validationRequested: Boolean(submitError),
                  onCancel: requestClose,
                  onChange: ({ quizAssetId, title, description, passPercent, questions }) =>
                    onChange({
                      quizAssetId,
                      title,
                      description,
                      passPercent,
                      quizQuestions: questions.map(toInlineQuizQuestion),
                    }),
                }}
              />
            )}

            {contentKind === "PRACTICE" && (
              <section
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
                aria-labelledby="studio-lab-dialog-title"
              >
                <header className="flex h-16 flex-none items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      disabled={saving || createStudioLab.isPending}
                      onClick={() => onOpenChange(false)}
                      className="group inline-flex shrink-0 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-sm font-semibold text-[#005FCC] transition-colors hover:bg-[#EFF6FF] hover:text-[#004EAD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:opacity-50"
                      aria-label={t("Back to Curriculum Builder", "Quay lại Curriculum Builder")}
                    >
                      <ArrowLeft
                        className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                      <span>{t("Curriculum Builder", "Curriculum Builder")}</span>
                    </button>
                    <span className="hidden h-8 w-px bg-slate-200 sm:block" aria-hidden="true" />
                    <div className="min-w-0">
                      <h2
                        id="studio-lab-dialog-title"
                        className="truncate text-sm font-semibold text-slate-900"
                      >
                        {isPractice
                          ? showStudioReview
                            ? t("Review Studio Lab", "Review Studio Lab")
                            : t("Create Studio Lab", "Create Studio Lab")
                          : t("Studio Lab", "Studio Lab")}
                      </h2>
                      {selectedLab ? (
                        <p className="truncate text-xs text-slate-500" title={selectedLab.title}>
                          {selectedLab.title}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={saving || createStudioLab.isPending}
                      onClick={() => onOpenChange(false)}
                    >
                      {t("Cancel", "Hủy")}
                    </Button>
                    {(!isPractice || showStudioReview) && (
                      <Button
                        type="submit"
                        disabled={
                          saving || loading || createStudioLab.isPending || !draftValid(draft)
                        }
                      >
                        {saving
                          ? mode === "edit"
                            ? t("Saving…", "Đang lưu…")
                            : t("Adding…", "Đang thêm…")
                          : submitLabel}
                      </Button>
                    )}
                  </div>
                </header>

                <main
                  className="relative min-h-0 flex-1 overflow-y-auto bg-[#FAFBFC]"
                  style={{
                    backgroundImage:
                      "radial-gradient(circle, rgba(148,163,184,0.32) 1px, transparent 1px)",
                    backgroundSize: "22px 22px",
                  }}
                  aria-label={t("Studio Lab workspace", "Không gian chuẩn bị Studio Lab")}
                >
                  {(loadError || repositorySetupError || resolvedSubmitError) && (
                    <div className="mx-auto max-w-xl space-y-2 px-6 pt-6">
                      {loadError && (
                        <div
                          role="alert"
                          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                        >
                          {loadError}
                        </div>
                      )}
                      {repositorySetupError && (
                        <p
                          role="alert"
                          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                        >
                          {repositorySetupError}
                        </p>
                      )}
                      {resolvedSubmitError && (
                        <div
                          role="alert"
                          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                        >
                          {resolvedSubmitError}
                        </div>
                      )}
                    </div>
                  )}

                  {loading || createStudioLab.isPending ? (
                    <div className="flex min-h-full items-center justify-center px-6 py-12">
                      <div className="flex max-w-[440px] flex-col items-center text-center">
                        <div
                          className="mb-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary p-3"
                          aria-hidden="true"
                        />
                        <h3 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
                          {t("Preparing Studio Lab…", "Đang chuẩn bị Studio Lab…")}
                        </h3>
                        <p className="mt-2 text-[15px] leading-[22px] text-slate-500">
                          {t(
                            "Linking the selected repository to MAVIS Studio.",
                            "Đang liên kết repository đã chọn với MAVIS Studio.",
                          )}
                        </p>
                      </div>
                    </div>
                  ) : showStudioReview && reviewLab ? (
                    <StudioLabReview
                      lab={reviewLab}
                      savedFromStudio={studioLabSaved}
                      onEdit={() => openStudioLive(reviewLab.id)}
                      onChooseAnother={() => {
                        onStudioLabReviewChange?.(false);
                        setStudioLabLibraryOpen(true);
                      }}
                      t={t}
                    />
                  ) : !selectedLab ? (
                    <div className="flex min-h-full items-center justify-center px-6 py-12">
                      <div className="w-full max-w-7xl py-6 text-center">
                        <div className="mt-10 grid gap-6 text-left lg:grid-cols-2">
                          {/* Choose a repository first, then build the exercise in Studio Live. */}
                          <section className="mavis-studio-lab-choice-card mavis-studio-create-card flex min-h-[32rem] flex-col rounded-2xl border-2 border-blue-200 bg-white p-8 shadow-sm">
                            <div className="flex flex-1 flex-col items-center justify-center text-center">
                              <CreateLabIllustration className="mx-auto max-w-[440px]" />
                              <h4 className="mt-7 text-3xl font-bold text-slate-950">
                                {t("Create a new lab", "Tạo Lab mới")}
                              </h4>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <Button
                                type="button"
                                className="h-14 border-[#005FCC] bg-[#005FCC] text-white shadow-sm hover:border-[#004EAD] hover:bg-[#004EAD] active:bg-[#003F8F]"
                                onClick={() => openRepositoryPicker("github")}
                              >
                                <FolderInput className="mr-2 size-5" aria-hidden="true" />
                                {t("Import repository", "Import repository")}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                className="h-14 border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:border-[#93C5FD] hover:bg-[#DBEAFE] hover:text-[#1E40AF] active:border-[#60A5FA] active:bg-[#BFDBFE] active:text-[#1E3A8A]"
                                onClick={() => openRepositoryPicker("library")}
                              >
                                <LibraryBig className="mr-2 size-5" aria-hidden="true" />
                                {t("Repository Library", "Repository Library")}
                              </Button>
                            </div>
                          </section>
                          <section className="mavis-studio-lab-choice-card mavis-studio-existing-card flex min-h-[32rem] flex-col rounded-2xl border-2 border-blue-200 bg-white p-8 shadow-sm">
                            <div className="flex flex-1 flex-col items-center justify-center text-center">
                              <ExistingLabIllustration className="mx-auto w-full max-w-[440px]" />
                              <h4 className="mt-7 text-3xl font-bold text-slate-950">
                                {t("Use an existing lab", "Dùng Lab có sẵn")}
                              </h4>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              className="h-14 w-full border-[#005FCC] bg-white text-[#005FCC] hover:bg-[#EFF6FF] hover:text-[#004EAD] active:bg-[#DBEAFE]"
                              onClick={() => setStudioLabLibraryOpen(true)}
                            >
                              <LibraryBig className="mr-2 size-5" aria-hidden="true" />
                              {t("Studio Lab Library", "Studio Lab Library")}
                            </Button>
                          </section>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex min-h-full items-center justify-center px-6 py-10">
                      <div className="w-full max-w-xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                              {t("Studio Lab", "Studio Lab")}
                            </p>
                            <h3 className="truncate text-lg font-semibold text-slate-900">
                              {selectedLab.title}
                            </h3>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openStudioLive(selectedLab.id)}
                            >
                              <ExternalLink className="mr-1.5 size-3.5" aria-hidden="true" />
                              {t("Open Studio Live", "Mở Studio Live")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openRepositoryPicker("library")}
                            >
                              <GitFork className="mr-1.5 size-3.5" aria-hidden="true" />
                              {t("Change repository", "Đổi repository")}
                            </Button>
                          </div>
                        </div>

                        <ComposerTitleInput
                          label={t("Studio Lab title", "Tên Studio Lab")}
                          value={draft.title}
                          onChange={(title) => onChange({ title })}
                        />

                        {studioLabs.length > 1 && (
                          <label className="block space-y-1.5 text-sm font-medium">
                            <span>{t("Studio Lab Library", "Thư viện Studio Lab")}</span>
                            <select
                              className="w-full rounded-md border bg-background px-3 py-2.5"
                              value={draft.assignmentId}
                              onChange={(event) => {
                                const lab = studioLabs.find(
                                  (entry) => entry.id === event.target.value,
                                );
                                onChange({
                                  assignmentId: event.target.value,
                                  title: lab?.title ?? "",
                                  referenceModelId:
                                    lab?.referenceSource?.modelId ?? draft.referenceModelId,
                                  description:
                                    lab?.instructions
                                      ?.split("\n")[0]
                                      ?.replace(/^#+\s*/, "")
                                      .slice(0, 160) ?? "",
                                });
                              }}
                            >
                              {studioLabs.map((lab) => (
                                <option key={lab.id} value={lab.id}>
                                  {lab.title}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <p className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">
                          {t(
                            "The student mission and completion criteria are managed in MAVIS Studio.",
                            "Nhiệm vụ sinh viên và tiêu chí hoàn thành được quản lý trong MAVIS Studio.",
                          )}
                        </p>
                      </div>
                    </div>
                  )}
                </main>

                {isPractice && showStudioReview && (
                  <footer className="flex min-h-[76px] items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4 lg:px-10">
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                      {t("Cancel", "Hủy")}
                    </Button>
                    <Button type="submit" disabled={saving || loading || !draftValid(draft)}>
                      {saving ? (
                        <>
                          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
                          {t("Adding…", "Đang thêm…")}
                        </>
                      ) : (
                        submitLabel
                      )}
                    </Button>
                  </footer>
                )}

                <Dialog open={repositoryDialogOpen} onOpenChange={setRepositoryDialogOpen}>
                  <DialogContent
                    className="flex max-h-[90svh] max-w-3xl flex-col gap-4 overflow-hidden"
                    onEscapeKeyDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setRepositoryDialogOpen(false);
                    }}
                  >
                    <DialogHeader>
                      <DialogTitle>
                        {repositoryDialogMode === "library"
                          ? t("Repository Library", "Thư viện Repository")
                          : t("Import Repository", "Nhập Repository")}
                      </DialogTitle>
                      <DialogDescription>
                        {repositoryDialogMode === "library"
                          ? t(
                              "Choose a repository to use in this lesson.",
                              "Chọn repository để sử dụng trong bài học này.",
                            )
                          : t(
                              "Choose GitHub or ZIP and add a repository source to use in this lesson.",
                              "Chọn GitHub hoặc tải tệp ZIP để thêm mã nguồn repository cho bài học này.",
                            )}
                      </DialogDescription>
                    </DialogHeader>
                    <AssignmentSourcePicker
                      key={`${repositoryDialogMode}-${repositoryDialogOpen ? "open" : "closed"}`}
                      workspaceId={workspaceId}
                      title={t("Repository for Studio Live", "Repository cho Studio Live")}
                      usageContext="lab"
                      variant={repositoryDialogMode === "library" ? "library" : "full"}
                      initialMode={
                        repositoryDialogMode === "library" ? "existing" : repositoryDialogMode
                      }
                      hideExistingMode={repositoryDialogMode !== "library"}
                      showImportModeTabs={repositoryDialogMode !== "library"}
                      onChange={() => undefined}
                      onLibraryCancel={() => setRepositoryDialogOpen(false)}
                      onLibraryConfirm={(version) => {
                        attachStudioLabToRepository(version.modelId);
                      }}
                      onVersionChange={(version, pending) => {
                        if (repositoryDialogMode === "library") return;
                        if (pending || !version.modelId) return;
                        attachStudioLabToRepository(version.modelId);
                      }}
                      onAnalysisComplete={(version) => {
                        attachStudioLabToRepository(version.modelId);
                      }}
                    />
                  </DialogContent>
                </Dialog>
                <Dialog open={studioLabLibraryOpen} onOpenChange={setStudioLabLibraryOpen}>
                  <DialogContent className="max-w-2xl">
                    <DialogHeader>
                      <DialogTitle>{t("Studio Lab Library", "Thư viện Studio Lab")}</DialogTitle>
                      <DialogDescription>
                        {t(
                          "Choose a saved Lab to review before adding it to this milestone.",
                          "Chọn Lab đã lưu để review trước khi thêm vào milestone này.",
                        )}
                      </DialogDescription>
                    </DialogHeader>
                    <div
                      className="flex border-b border-slate-200"
                      role="tablist"
                      aria-label={t("Studio Lab library scope", "Phạm vi thư viện Studio Lab")}
                    >
                      {(["current", "other"] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          role="tab"
                          aria-selected={studioLabLibraryTab === value}
                          className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                            studioLabLibraryTab === value
                              ? "border-primary text-primary"
                              : "border-transparent text-slate-500 hover:text-slate-900"
                          }`}
                          onClick={() => setStudioLabLibraryTab(value)}
                        >
                          {value === "current"
                            ? t("This Class", "Lớp này")
                            : t("Other Classes", "Lớp khác")}{" "}
                          (
                          {value === "current"
                            ? studioLabs.length
                            : (reusableStudioLabs.data?.length ?? 0)}
                          )
                        </button>
                      ))}
                    </div>
                    {studioLabLibraryTab === "current" && loading ? (
                      <p className="py-8 text-center text-sm text-slate-500">
                        {t("Loading Labs…", "Đang tải Lab…")}
                      </p>
                    ) : studioLabLibraryTab === "current" && studioLabs.length === 0 ? (
                      <div className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">
                        {t(
                          "No saved Studio Labs are available yet.",
                          "Chưa có Studio Lab nào được lưu.",
                        )}
                      </div>
                    ) : studioLabLibraryTab === "current" ? (
                      <div className="max-h-[55vh] space-y-2 overflow-y-auto">
                        {studioLabs.map((lab) => (
                          <button
                            key={lab.id}
                            type="button"
                            className="flex w-full items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            onClick={() => {
                              onChange({
                                assignmentId: lab.id,
                                title: lab.title,
                                referenceModelId: lab.referenceSource?.modelId ?? "",
                                description:
                                  lab.instructions
                                    ?.split("\n")[0]
                                    ?.replace(/^#+\s*/, "")
                                    .slice(0, 160) ?? "",
                              });
                              onStudioLabReviewChange?.(true);
                              setStudioLabLibraryOpen(false);
                            }}
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-semibold text-slate-950">
                                {lab.title}
                              </span>
                              <span className="mt-1 block text-xs text-slate-500">
                                {lab.referenceSource?.projectName ??
                                  t("Repository unavailable", "Chưa có Repository")}
                              </span>
                            </span>
                            <span className="shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                              {t("Ready", "Sẵn sàng")}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : reusableStudioLabs.isPending ? (
                      <p className="py-8 text-center text-sm text-slate-500">
                        {t("Loading Labs…", "Đang tải Lab…")}
                      </p>
                    ) : !(reusableStudioLabs.data ?? []).length ? (
                      <div className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">
                        {t(
                          "No Studio Labs from other classes yet.",
                          "Chưa có Studio Lab từ lớp khác.",
                        )}
                      </div>
                    ) : (
                      <div className="max-h-[55vh] space-y-2 overflow-y-auto">
                        {(reusableStudioLabs.data ?? []).map((lab) => (
                          <div
                            key={lab.id}
                            className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left"
                          >
                            <span className="min-w-0">
                              <span className="mb-1 inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                {lab.sourceWorkspaceName}
                              </span>
                              <span className="block truncate font-semibold text-slate-950">
                                {lab.title}
                              </span>
                              <span className="mt-1 block truncate text-xs text-slate-500">
                                {lab.description || t("Studio Lab", "Studio Lab")}
                              </span>
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              disabled={Boolean(importingStudioLabId)}
                              onClick={() => void importReusableStudioLab(lab)}
                            >
                              {importingStudioLabId === lab.id
                                ? t("Adding…", "Đang thêm…")
                                : t("Add", "Thêm")}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </DialogContent>
                </Dialog>
              </section>
            )}

            {!isFullBleedCanvas && resolvedSubmitError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {resolvedSubmitError}
              </div>
            )}
          </div>

          {!isPractice && (!isFullBleedCanvas || isLessonComposer) ? (
            <DialogFooter
              className={`border-t bg-white px-5 py-3 lg:px-8 ${
                isLessonComposer ? "min-h-[68px]" : ""
              } ${isLessonComposer ? "mavis-create-lesson-footer" : ""} ${contentKind === "QUIZ" ? "mavis-create-quiz-footer" : ""}`}
            >
              {contentKind === "QUIZ" && (
                <div className="mr-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                  <span>
                    {draft.quizQuestions.length} {t("questions", "câu hỏi")}
                  </span>
                  <span>
                    {draft.quizQuestions.reduce((sum, question) => sum + (question.points ?? 1), 0)}{" "}
                    {t("points", "điểm")}
                  </span>
                  {(() => {
                    if (!submitError) return null;
                    const incomplete = draft.quizQuestions.filter(
                      (question, index) =>
                        questionErrors(toQuizQuestion(question), index, activeLocale).length > 0,
                    ).length;
                    return incomplete > 0 ? (
                      <span
                        className="inline-flex items-center gap-1.5 font-medium text-amber-700"
                        role="status"
                      >
                        <TriangleAlert className="size-4" aria-hidden="true" />
                        {incomplete} {t("incomplete", "chưa hoàn tất")}
                      </span>
                    ) : null;
                  })()}
                </div>
              )}
              <Button
                type="button"
                variant="ghost"
                className={
                  isLessonComposer
                    ? "mavis-create-lesson-cancel"
                    : contentKind === "QUIZ"
                      ? "mavis-create-quiz-cancel"
                      : undefined
                }
                disabled={saving || createStudioLab.isPending}
                onClick={requestClose}
              >
                {t("Cancel", "Hủy")}
              </Button>
              <Button
                type="submit"
                className={
                  isLessonComposer
                    ? "mavis-create-lesson-primary"
                    : contentKind === "QUIZ"
                      ? "mavis-create-lesson-primary"
                      : undefined
                }
                disabled={
                  saving || createStudioLab.isPending || (contentKind !== "QUIZ" && loading)
                }
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
                    {mode === "edit" ? t("Saving…", "Đang lưu…") : t("Adding…", "Đang thêm…")}
                  </>
                ) : (
                  submitLabel
                )}
              </Button>
            </DialogFooter>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      open={discardChangesOpen}
      onOpenChange={setDiscardChangesOpen}
      title="Discard changes?"
      description="Your unsaved lesson content will be lost."
      onConfirm={() => {
        setDiscardChangesOpen(false);
        onOpenChange(false);
      }}
    />
    </>
  );
}

export function CourseBuilder({
  workspaceId,
  workspaceName,
  canCreateModules = true,
  onFooterActionChange,
}: {
  workspaceId: string;
  workspaceName?: string;
  canCreateModules?: boolean;
  onFooterActionChange?: (action: ReactNode | null) => void;
}) {
  const { t, locale } = useLocale();
  const params = useSearchParams();
  const intent = params?.get("intent") ?? null;
  const intentAssignmentId = params?.get("assignment") ?? "";
  const intentModuleId = params?.get("module") ?? "";
  const intentSaved = params?.get("saved") === "1";
  const course = useCourseAuthoring(workspaceId);
  const queryClient = useQueryClient();
  const activateCourse = useApiMutation("updateWorkspace", { suppressToast: true });
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) },
  );

  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});

  const [showAddModule, setShowAddModule] = useState(false);
  const [moduleTitle, setModuleTitle] = useState("");
  const [moduleDescription, setModuleDescription] = useState("");

  const [editingModule, setEditingModule] = useState<Module | null>(null);
  const [editModuleTitle, setEditModuleTitle] = useState("");
  const [editModuleDescription, setEditModuleDescription] = useState("");

  const [contentMenuModuleId, setContentMenuModuleId] = useState<string | null>(null);
  const [addingItemModuleId, setAddingItemModuleId] = useState<string | null>(null);
  const [studioLabReview, setStudioLabReview] = useState(false);
  const [studioLabSaved, setStudioLabSaved] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({});
  const [addContentError, setAddContentError] = useState<unknown>(null);
  const [savingTheoryAsset, setSavingTheoryAsset] = useState(false);
  const [editContentError, setEditContentError] = useState<unknown>(null);
  const [editingItem, setEditingItem] = useState<{
    moduleId: string;
    itemId: string;
    draft: ItemDraft;
  } | null>(null);
  const [publishIssues, setPublishIssues] = useState<string[]>([]);
  const [publishErrorOpen, setPublishErrorOpen] = useState(false);
  const [pendingDeleteModule, setPendingDeleteModule] = useState<Module | null>(null);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    moduleId: string;
    item: Item;
  } | null>(null);
  const [selectedItem, setSelectedItem] = useState<{ moduleId: string; itemId: string } | null>(
    null,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const inspectorRef = useRef<HTMLElement>(null);
  const inspectorBodyRef = useRef<HTMLDivElement>(null);
  const intentHandledRef = useRef(false);
  const publishChangesRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    setPublishIssues([]);
    setPublishErrorOpen(false);
  }, [course.data?.draftRevision]);

  // Publish snapshots the curriculum for learners; it never locks the lecturer's working copy.
  const isDraft = Boolean(course.data);

  const anyDrawerStateOpen = Boolean(
    drawerOpen ||
    showAddModule ||
    editingModule ||
    contentMenuModuleId ||
    addingItemModuleId ||
    editingItem,
  );
  useEffect(() => {
    if (!anyDrawerStateOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowAddModule(false);
        setEditingModule(null);
        setContentMenuModuleId(null);
        setAddingItemModuleId(null);
        setEditingItem(null);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyDrawerStateOpen]);

  useEffect(() => {
    if (!contentMenuModuleId) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-speed-dial-root]")) return;
      setContentMenuModuleId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setContentMenuModuleId(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [contentMenuModuleId]);

  const editingItemId = editingItem?.itemId ?? null;

  useEffect(() => {
    if (!editingItemId || !inspectorRef.current) return;
    inspectorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const firstInput = inspectorRef.current.querySelector<HTMLInputElement>(
      "input[type='text'], input:not([type])",
    );
    firstInput?.focus({ preventScroll: true });
  }, [editingItemId]);

  useEffect(() => {
    inspectorBodyRef.current?.scrollTo({ top: 0 });
  }, [
    selectedItem?.itemId,
    editingItem?.itemId,
    addingItemModuleId,
    editingModule?.id,
    showAddModule,
  ]);

  const data = course.data;
  const modules = useMemo(() => (data?.modules as Module[] | undefined) ?? [], [data?.modules]);
  const assignmentRows = useMemo(
    () => (assignments.data ?? []) as AssignmentRow[],
    [assignments.data],
  );
  const [quickAttaching, setQuickAttaching] = useState<{
    moduleId: string;
    done: number;
    total: number;
  } | null>(null);

  useEffect(() => {
    if (intentHandledRef.current || !isDraft || modules.length === 0) return;
    if (intent === "quiz") {
      const moduleId = modules[0]!.id;
      setDrafts((current) => ({
        ...current,
        [moduleId]: { ...emptyDraft(), type: "QUIZ", title: t("New Quiz", "Quiz mới") },
      }));
      setAddingItemModuleId(moduleId);
      setCollapsedModules((current) => ({ ...current, [moduleId]: false }));
      setDrawerOpen(true);
      intentHandledRef.current = true;
    }
    if (intent === "studio-lab") {
      if (assignments.isPending) return;
      const studioLab = assignmentRows.find((assignment) => assignment.id === intentAssignmentId);
      if (!studioLab) return;
      const moduleId = modules.find((module) => module.id === intentModuleId)?.id ?? modules[0]!.id;
      setDrafts((current) => ({
        ...current,
        [moduleId]: {
          ...emptyDraft(),
          type: "RUNTIME_LAB",
          title: studioLab.title,
          description:
            studioLab.instructions
              ?.split("\n")[0]
              ?.replace(/^#+\s*/, "")
              .slice(0, 160) ?? "",
          assignmentId: studioLab.id,
          referenceModelId: studioLab.referenceSource?.modelId ?? "",
        },
      }));
      setAddingItemModuleId(moduleId);
      setCollapsedModules((current) => ({ ...current, [moduleId]: false }));
      setDrawerOpen(true);
      intentHandledRef.current = true;
    }
    if (intent === "studio-lab-review") {
      if (assignments.isPending) return;
      const studioLab = assignmentRows.find((assignment) => assignment.id === intentAssignmentId);
      if (!studioLab) return;
      const moduleId = modules.find((module) => module.id === intentModuleId)?.id ?? modules[0]!.id;
      setDrafts((current) => ({
        ...current,
        [moduleId]: {
          ...emptyDraft(),
          type: "RUNTIME_LAB",
          title: studioLab.title,
          description:
            studioLab.instructions
              ?.split("\n")[0]
              ?.replace(/^#+\s*/, "")
              .slice(0, 160) ?? "",
          assignmentId: studioLab.id,
          referenceModelId: studioLab.referenceSource?.modelId ?? "",
        },
      }));
      setAddingItemModuleId(moduleId);
      setStudioLabReview(true);
      setStudioLabSaved(intentSaved);
      setCollapsedModules((current) => ({ ...current, [moduleId]: false }));
      setDrawerOpen(true);
      intentHandledRef.current = true;
    }
  }, [
    assignmentRows,
    assignments.isPending,
    intent,
    intentAssignmentId,
    intentModuleId,
    intentSaved,
    isDraft,
    modules,
    t,
  ]);

  const resolveBuilderItemType = (item: Item): ItemType => {
    if (item.type === "STATIC_LAB") {
      return item.type;
    }
    if (item.type === "THEORY" || item.type === "QUIZ" || item.type === "ESSAY") {
      return item.type;
    }
    const linked = item.assignmentId
      ? assignmentRows.find((a) => a.id === item.assignmentId)
      : undefined;
    if (linked) {
      return itemTypeForAssignment(linked);
    }
    return item.type;
  };

  const flatItems = useMemo(() => {
    const entries: Array<{ module: Module; item: Item }> = [];
    for (const mod of modules) {
      for (const item of mod.items) {
        if (item.type !== "ESSAY") entries.push({ module: mod, item });
      }
    }
    return entries;
  }, [modules]);

  const filteredModules = useMemo(() => {
    return modules.map((module) => ({
      module,
      visibleItems: module.items.filter((item) => item.type !== "ESSAY"),
    }));
  }, [modules]);

  const busy =
    course.addModule.isPending ||
    course.updateModule.isPending ||
    course.moveModule.isPending ||
    course.deleteModule.isPending ||
    course.addItem.isPending ||
    course.updateItem.isPending ||
    course.moveItem.isPending ||
    course.deleteItem.isPending;
  const showPublishAction = Boolean(
    isDraft && workspaceName && data?.modules.some((module) => module.items.length > 0),
  );

  useEffect(() => {
    if (!onFooterActionChange) return;
    if (!showPublishAction) {
      onFooterActionChange(null);
      return;
    }
    onFooterActionChange(
      <Button
        type="button"
        disabled={busy || activateCourse.isPending}
        onClick={() => publishChangesRef.current()}
      >
        <Send className="mr-1.5 size-4" aria-hidden="true" />
        {activateCourse.isPending
          ? t("Publishing…", "Đang công bố…")
          : t("Publish Changes", "Công bố khóa học")}
      </Button>,
    );
    return () => onFooterActionChange(null);
  }, [activateCourse.isPending, busy, onFooterActionChange, showPublishAction, t]);

  if (course.isPending) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        {t("Loading course builder…", "Đang tải trình tạo khóa học…")}
      </div>
    );
  }

  const inspectedItem = (() => {
    const targetId = editingItem?.itemId ?? selectedItem?.itemId;
    if (targetId) {
      const exact = flatItems.find((entry) => entry.item.id === targetId);
      if (exact) return exact;
    }
    return flatItems[0] ?? null;
  })();

  const activeFlatIndex = inspectedItem
    ? flatItems.findIndex((entry) => entry.item.id === inspectedItem.item.id)
    : -1;

  const allCollapsed = modules.length > 0 && modules.every((m) => collapsedModules[m.id]);

  const toggleAllModules = () => {
    if (allCollapsed) {
      setCollapsedModules({});
    } else {
      const next: Record<string, boolean> = {};
      for (const m of modules) next[m.id] = true;
      setCollapsedModules(next);
    }
  };

  const draftFor = (moduleId: string) => drafts[moduleId] ?? emptyDraft();
  const updateDraft = (moduleId: string, patch: Partial<ItemDraft>) =>
    setDrafts((current) => ({
      ...current,
      [moduleId]: { ...(current[moduleId] ?? emptyDraft()), ...patch },
    }));

  const clearRightEditors = () => {
    setShowAddModule(false);
    setEditingModule(null);
    setContentMenuModuleId(null);
    setAddingItemModuleId(null);
    setEditingItem(null);
    setStudioLabReview(false);
    setStudioLabSaved(false);
  };

  const closeDrawer = () => {
    clearRightEditors();
    setDrawerOpen(false);
  };

  const selectItem = (moduleId: string, itemId: string) => {
    clearRightEditors();
    setSelectedItem({ moduleId, itemId });
    setDrawerOpen(true);
  };

  const openAddModule = () => {
    if (!canCreateModules) return;
    clearRightEditors();
    setShowAddModule(true);
    setDrawerOpen(true);
  };

  const openEditModule = (mod: Module) => {
    clearRightEditors();
    setEditingModule(mod);
    setEditModuleTitle(mod.title);
    setEditModuleDescription(mod.description ?? "");
    setDrawerOpen(true);
  };

  const openAddItem = (moduleId: string, kind: ContentKind) => {
    clearRightEditors();
    setDrafts((current) => ({ ...current, [moduleId]: draftForContentKind(kind) }));
    setAddContentError(null);
    course.addItem.reset();
    setAddingItemModuleId(moduleId);
    setStudioLabReview(false);
    setStudioLabSaved(false);
    setCollapsedModules((prev) => ({ ...prev, [moduleId]: false }));
    setDrawerOpen(false);
  };

  const openEditItem = (moduleId: string, item: Item) => {
    if (item.type === "STATIC_LAB") return;
    clearRightEditors();
    setEditContentError(null);
    course.updateItem.reset();
    setSelectedItem({ moduleId, itemId: item.id });
    setEditingItem({ moduleId, itemId: item.id, draft: draftFromItem(item) });
    setDrawerOpen(false);
  };

  const publishChanges = () => {
    if (!workspaceName) return;
    const issues = collectPublishIssues(modules, assignmentRows, t);
    setPublishIssues(issues);
    if (issues.length > 0) {
      setPublishErrorOpen(true);
      const emptyModuleIds = modules
        .filter((module) => module.items.length === 0)
        .map((module) => module.id);
      if (emptyModuleIds.length > 0) {
        setCollapsedModules((current) => {
          const next = { ...current };
          for (const moduleId of emptyModuleIds) next[moduleId] = false;
          return next;
        });
      }
      return;
    }
    activateCourse.mutate(
      { workspaceId, name: workspaceName, status: "ACTIVE" },
      {
        onSuccess: () => {
          setPublishIssues([]);
          setPublishErrorOpen(false);
          window.location.assign(
            `/workspace-overview?workspace=${encodeURIComponent(workspaceId)}`,
          );
        },
        onError: (cause) => {
          const checklist =
            cause instanceof ApiError &&
            cause.details &&
            Array.isArray((cause.details as { checklist?: unknown }).checklist)
              ? ((cause.details as { checklist: unknown[] }).checklist
                  .map((entry) => {
                    if (typeof entry === "string") {
                      return localizedPublishChecklistEntry({ message: entry }, t);
                    }
                    if (entry && typeof entry === "object") {
                      return localizedPublishChecklistEntry(entry as PublishChecklistEntry, t);
                    }
                    return "";
                  })
                  .filter(Boolean) as string[])
              : [];
          const message =
            cause instanceof ApiError && cause.code === "COURSE_STUDIO_TOPOLOGY"
              ? localizedPublishChecklistEntry({ code: "COURSE_STUDIO_TOPOLOGY" }, t)
              : getLocalizedErrorMessage(cause, locale);
          if (checklist.length > 0) {
            setPublishIssues(checklist);
          } else {
            setPublishIssues([message]);
          }
          setPublishErrorOpen(true);
        },
      },
    );
  };
  publishChangesRef.current = publishChanges;

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!isDraft || !over || active.id === over.id) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    try {
      if (activeId.startsWith("module:")) {
        const sourceId = activeId.slice("module:".length);
        const targetItemMatch = /^item:([^:]+):/.exec(overId);
        const targetId = overId.startsWith("module:")
          ? overId.slice("module:".length)
          : targetItemMatch?.[1];
        if (!targetId) return;
        const sourceIndex = modules.findIndex((module) => module.id === sourceId);
        const targetIndex = modules.findIndex((module) => module.id === targetId);
        if (sourceIndex < 0 || targetIndex < 0) return;
        const direction = sourceIndex < targetIndex ? "DOWN" : "UP";
        for (let step = 0; step < Math.abs(targetIndex - sourceIndex); step += 1) {
          await course.moveModule.mutateAsync({ moduleId: sourceId, direction });
        }
        return;
      }

      const itemMatch = /^item:([^:]+):([^:]+)$/.exec(activeId);
      const targetMatch = /^item:([^:]+):([^:]+)$/.exec(overId);
      const moduleId = itemMatch?.[1];
      const itemId = itemMatch?.[2];
      const targetModuleId = targetMatch?.[1];
      const targetItemId = targetMatch?.[2];
      if (!moduleId || !itemId || !targetModuleId || !targetItemId || moduleId !== targetModuleId)
        return;
      const module = modules.find((candidate) => candidate.id === moduleId);
      if (!module) return;
      const sourceIndex = module.items.findIndex((item) => item.id === itemId);
      const targetIndex = module.items.findIndex((item) => item.id === targetItemId);
      if (sourceIndex < 0 || targetIndex < 0) return;
      const direction = sourceIndex < targetIndex ? "DOWN" : "UP";
      for (let step = 0; step < Math.abs(targetIndex - sourceIndex); step += 1) {
        await course.moveItem.mutateAsync({
          moduleId: module.id,
          itemId,
          direction,
        });
      }
    } catch {
      toast.error(
        t("Could not save the new order. Try again.", "Không thể lưu thứ tự mới. Hãy thử lại."),
      );
    }
  };

  const addModule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canCreateModules) return;
    if (!moduleTitle.trim()) return;
    const body: { title: string; description?: string } = {
      title: moduleTitle.trim(),
    };
    if (moduleDescription.trim()) body.description = moduleDescription.trim();
    course.addModule.mutate(body, {
      onSuccess: () => {
        setModuleTitle("");
        setModuleDescription("");
        closeDrawer();
      },
    });
  };

  const saveModule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingModule || !editModuleTitle.trim()) return;
    const body: { moduleId: string; title: string; description?: string } = {
      moduleId: editingModule.id,
      title: editModuleTitle.trim(),
    };
    if (editModuleDescription.trim()) body.description = editModuleDescription.trim();
    course.updateModule.mutate(body, { onSuccess: () => closeDrawer() });
  };

  const addItem = async (moduleId: string, event: React.FormEvent) => {
    event.preventDefault();
    const draft = draftFor(moduleId);
    setAddContentError(null);
    if (!draft.title.trim()) {
      setAddContentError({ en: "Enter a display title.", vi: "Hãy nhập tên hiển thị." });
      return;
    }
    if (draft.type === "THEORY" && !draft.theoryAssetId && !draft.body.trim()) {
      setAddContentError({
        en: "Select a Lesson or write its content.",
        vi: "Hãy chọn bài học hoặc soạn nội dung.",
      });
      return;
    }
    if (draft.type === "STATIC_LAB" && !draft.referenceModelId && !draft.assignmentId) {
      setAddContentError({
        en: "Select an analyzed Repository version.",
        vi: "Hãy chọn phiên bản Repository đã phân tích.",
      });
      return;
    }
    if (
      draft.type === "QUIZ" &&
      !draft.quizAssetId &&
      !draft.assignmentId &&
      draft.quizQuestions.length < 1
    ) {
      setAddContentError({
        en: "Select a Quiz from the library.",
        vi: "Hãy chọn Quiz từ thư viện.",
      });
      return;
    }
    if (draft.type === "RUNTIME_LAB" && !draft.assignmentId) {
      setAddContentError({
        en: "Select a Runtime/Studio Lab.",
        vi: "Hãy chọn Lab có Runtime/Studio.",
      });
      return;
    }
    if (!draftValid(draft)) {
      if (draft.type === "QUIZ" && draft.quizQuestions.length > 0) {
        const quizDraft = {
          lesson: draft.title,
          passPercent: draft.passPercent,
          questions: draft.quizQuestions.map(toQuizQuestion),
        };
        const enFirst = quizErrors(quizDraft, "en")[0];
        const viFirst = quizErrors(quizDraft, "vi")[0];
        if (enFirst && viFirst) {
          setAddContentError({ en: enFirst, vi: viFirst });
          return;
        }
      }
      setAddContentError({
        en: "Complete all required content fields.",
        vi: "Hãy hoàn thành các trường nội dung bắt buộc.",
      });
      return;
    }
    let itemDraft = draft;
    if (draft.type === "THEORY" && draft.saveToLibrary && !draft.theoryAssetId) {
      setSavingTheoryAsset(true);
      try {
        const currentAssets = await api<
          Array<{ id: string; title: string; sourceAssetId: string | null }>
        >(`workspaces/${workspaceId}/theory-assets`);
        const normalizedTitle = draft.title.trim().toLowerCase();
        const existingSourceAsset = draft.sourceAssetId
          ? currentAssets.find((asset) => asset.sourceAssetId === draft.sourceAssetId)
          : undefined;
        const existingTitleAsset = currentAssets.find(
          (asset) => asset.title.trim().toLowerCase() === normalizedTitle,
        );
        const existingAsset = existingSourceAsset ?? existingTitleAsset;

        if (existingAsset) {
          itemDraft = {
            ...draft,
            theoryAssetId: existingAsset.id,
            saveToLibrary: false,
            sourceAssetId: existingAsset.sourceAssetId ?? "",
          };
        } else {
          const asset = await api<{ id: string }>(`workspaces/${workspaceId}/theory-assets`, {
            method: "POST",
            body: JSON.stringify({
              title: draft.title.trim(),
              body: draft.body.trim(),
              language: locale,
              style: "CUSTOM",
              source: "IMPORT",
              sourceAssetId: draft.sourceAssetId || null,
            }),
          });
          itemDraft = {
            ...draft,
            theoryAssetId: asset.id,
            saveToLibrary: false,
          };
          void queryClient.invalidateQueries({ queryKey: ["api", "theory-assets", workspaceId] });
        }
      } catch (cause) {
        setSavingTheoryAsset(false);
        setAddContentError(cause);
        return;
      }
      setSavingTheoryAsset(false);
    }

    const body: {
      moduleId: string;
      type: ItemType;
      title: string;
      description?: string;
      required: boolean;
      content: Record<string, unknown>;
      assignmentId?: string;
    } = {
      moduleId,
      type: itemDraft.type,
      title: itemDraft.title.trim(),
      required: itemDraft.required,
      content: contentFromDraft(itemDraft),
    };
    if (itemDraft.description.trim()) body.description = itemDraft.description.trim();
    // The selector for new Interactive Diagrams is repository-only. Preserve a
    // pre-existing Lab relation when editing an older item so its student Lab
    // and submission flow are not disconnected by an unrelated title/content edit.
    if (itemDraft.assignmentId) body.assignmentId = itemDraft.assignmentId;
    course.addItem.mutate(body, {
      onSuccess: () => {
        setDrafts((current) => ({ ...current, [moduleId]: emptyDraft() }));
        setAddingItemModuleId(null);
        setAddContentError(null);
        const enLabel =
          draft.type === "THEORY"
            ? "Lesson"
            : draft.type === "STATIC_LAB"
              ? "Interactive Diagram"
              : draft.type === "QUIZ"
                ? "Quiz"
                : "Studio Lab";
        const viLabel =
          draft.type === "THEORY"
            ? "bài học"
            : draft.type === "STATIC_LAB"
              ? "sơ đồ tương tác"
              : draft.type === "QUIZ"
                ? "Quiz"
                : "Studio Lab";
        toast.success(t(`${enLabel} added to the milestone.`, `Đã thêm ${viLabel} vào mốc.`));
      },
      onError: (cause) => {
        setAddContentError(cause);
      },
    });
  };

  const saveItem = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingItem) return;
    const draft = editingItem.draft;
    setEditContentError(null);
    if (!draft.title.trim()) {
      setEditContentError({ en: "Enter a display title.", vi: "Hãy nhập tên hiển thị." });
      return;
    }
    if (draft.type === "THEORY" && !draft.body.trim() && !draft.theoryAssetId) {
      setEditContentError({
        en: "Select a Lesson from the library or enter lesson content.",
        vi: "Hãy chọn bài học từ thư viện hoặc nhập nội dung bài đọc.",
      });
      return;
    }
    if (draft.type === "STATIC_LAB" && !draft.referenceModelId && !draft.assignmentId) {
      setEditContentError({
        en: "Select an analyzed Repository version.",
        vi: "Hãy chọn phiên bản Repository đã phân tích.",
      });
      return;
    }
    if (
      draft.type === "QUIZ" &&
      !draft.quizAssetId &&
      !draft.assignmentId &&
      draft.quizQuestions.length < 1
    ) {
      setEditContentError({
        en: "Select a Quiz from the library.",
        vi: "Hãy chọn Quiz từ thư viện.",
      });
      return;
    }
    if (draft.type === "RUNTIME_LAB" && !draft.assignmentId) {
      setEditContentError({
        en: "Select a Runtime/Studio Lab.",
        vi: "Hãy chọn Lab có Runtime/Studio.",
      });
      return;
    }
    if (!draftValid(draft)) {
      if (draft.type === "QUIZ" && draft.quizQuestions.length > 0) {
        const quizDraft = {
          lesson: draft.title,
          passPercent: draft.passPercent,
          questions: draft.quizQuestions.map(toQuizQuestion),
        };
        const enFirst = quizErrors(quizDraft, "en")[0];
        const viFirst = quizErrors(quizDraft, "vi")[0];
        if (enFirst && viFirst) {
          setEditContentError({ en: enFirst, vi: viFirst });
          return;
        }
      }
      setEditContentError({
        en: "Complete all required content fields.",
        vi: "Hãy hoàn thành các trường nội dung bắt buộc.",
      });
      return;
    }
    const body: {
      moduleId: string;
      itemId: string;
      type: ItemType;
      title: string;
      description?: string;
      required: boolean;
      content: Record<string, unknown>;
      assignmentId?: string;
    } = {
      moduleId: editingItem.moduleId,
      itemId: editingItem.itemId,
      type: draft.type,
      title: draft.title.trim(),
      required: draft.required,
      content: contentFromDraft(draft),
    };
    if (draft.description.trim()) body.description = draft.description.trim();
    if (draft.assignmentId) body.assignmentId = draft.assignmentId;
    course.updateItem.mutate(body, {
      onSuccess: () => {
        setEditingItem(null);
        setEditContentError(null);
        toast.success(t("Learning content updated.", "Đã cập nhật nội dung học."));
      },
      onError: (cause) => {
        setEditContentError(cause);
      },
    });
  };

  const addingItemModule = addingItemModuleId
    ? (modules.find((mod) => mod.id === addingItemModuleId) ?? null)
    : null;
  const editingItemModule = editingItem
    ? (modules.find((mod) => mod.id === editingItem.moduleId) ?? null)
    : null;
  const contentLibraryError = assignments.isError
    ? t(
        "Some content libraries could not be loaded. Close the popup and try again.",
        "Không tải được một số thư viện nội dung. Hãy đóng popup và thử lại.",
      )
    : null;

  const isDrawerVisible = Boolean(
    (isDraft && canCreateModules && showAddModule) ||
    (isDraft && editingModule) ||
    (drawerOpen && inspectedItem),
  );

  const inspectedResolvedType = inspectedItem ? resolveBuilderItemType(inspectedItem.item) : null;
  const inspectedMeta = inspectedResolvedType
    ? (TYPE_META[inspectedResolvedType] ?? TYPE_META.THEORY)
    : null;
  const inspectedLinkedAssignment = inspectedItem?.item.assignmentId
    ? assignmentRows.find((a) => a.id === inspectedItem.item.assignmentId)
    : undefined;
  const inspectedBodyMarkdown =
    inspectedItem && typeof inspectedItem.item.content?.["body"] === "string"
      ? inspectedItem.item.content["body"].trim()
      : "";

  const activeError =
    (course.addModule.isError && t("Could not add the module.", "Không thêm được chương.")) ||
    (course.updateModule.isError &&
      t("Could not update the module.", "Không cập nhật được chương.")) ||
    (course.deleteModule.isError && t("Could not delete the module.", "Không xóa được chương.")) ||
    (course.addItem.isError &&
      t(
        "Could not add the learning item. Verify the selected source belongs to this class and required content is filled.",
        "Không thêm được nội dung. Kiểm tra nguồn đã chọn thuộc lớp này và nội dung bắt buộc đã nhập.",
      )) ||
    (course.updateItem.isError &&
      t("Could not update the learning item.", "Không cập nhật được nội dung.")) ||
    (course.deleteItem.isError &&
      t("Could not delete the learning item.", "Không xóa được nội dung.")) ||
    null;

  return (
    <section
      id="course-builder"
      aria-labelledby="course-builder-title"
      className="overflow-hidden rounded-2xl border border-slate-300 bg-card shadow-sm dark:border-border"
    >
      {/* Compact Unified Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-card px-5 py-3.5 dark:border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h2 id="course-builder-title" className="text-base font-bold text-foreground">
            {t("Curriculum Builder", "Trình tạo giáo trình")}
          </h2>
        </div>
        {showPublishAction && (
          <Button
            type="button"
            size="sm"
            disabled={busy || activateCourse.isPending}
            onClick={publishChanges}
          >
            <Send className="mr-1.5 size-4" aria-hidden="true" />
            {activateCourse.isPending
              ? t("Publishing…", "Đang công bố…")
              : t("Publish Changes", "Công bố khóa học")}
          </Button>
        )}
      </div>

      {/* Alerts (0px when idle) */}
      {activeError && (
        <div
          role="alert"
          className="border-b bg-destructive/10 px-4 py-2 text-xs font-medium text-destructive"
        >
          {activeError}
        </div>
      )}
      <Dialog open={publishErrorOpen} onOpenChange={setPublishErrorOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="text-left">
            <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <TriangleAlert className="size-5" aria-hidden="true" />
            </div>
            <DialogTitle>
              {t("Course is not ready to publish", "Khóa học chưa thể công bố")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Fix the items below, then publish the course again.",
                "Hãy hoàn tất các mục bên dưới rồi công bố lại khóa học.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-4">
            <p className="text-sm font-semibold text-foreground">
              {t(
                "Complete these items before publishing:",
                "Hoàn tất các mục sau trước khi công bố:",
              )}
            </p>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-5 text-foreground/85">
              {publishIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setPublishErrorOpen(false)}>
              {t("Review course", "Quay lại chỉnh sửa")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Single-Column 1-Scroll Curriculum Accordion + Slide-Over Inspector Drawer */}
      {data && (
        <div className="min-w-0 bg-[#F1F5F9]">
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center justify-end border-b bg-card/80 px-4 py-2.5">
              {modules.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 shrink-0 px-2 text-xs text-muted-foreground"
                  onClick={toggleAllModules}
                  title={
                    allCollapsed
                      ? t("Expand all modules", "Mở tất cả chương")
                      : t("Collapse all modules", "Thu gọn tất cả chương")
                  }
                >
                  {allCollapsed ? (
                    <ChevronsUpDown className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronsDownUp className="size-3.5" aria-hidden="true" />
                  )}
                  <span className="sr-only">
                    {allCollapsed
                      ? t("Expand all modules", "Mở tất cả chương")
                      : t("Collapse all modules", "Thu gọn tất cả chương")}
                  </span>
                </Button>
              )}
            </div>

            <div className="p-4">
              {modules.length === 0 ? (
                <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed p-6 text-center">
                  <p className="text-sm font-medium text-foreground">
                    {t("No modules yet", "Chưa có chương nào")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {isDraft
                      ? t(
                          "Create your first module to organize Labs and readings.",
                          "Tạo chương đầu tiên để sắp xếp các bài Lab và tài liệu học.",
                        )
                      : t(
                          "Start a new draft to add modules to this curriculum.",
                          "Tạo bản nháp mới để thêm chương vào giáo trình này.",
                        )}
                  </p>
                </div>
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={(event) => void handleDragEnd(event)}
                >
                  <SortableContext
                    items={filteredModules.map(({ module }) => moduleSortableId(module.id))}
                    strategy={verticalListSortingStrategy}
                  >
                    <ol className="space-y-2.5">
                      {filteredModules.map(({ module, visibleItems }) => {
                        const isCollapsed = Boolean(collapsedModules[module.id]);
                        const prereqTitle = module.prerequisiteModuleId
                          ? modules.find(
                              (candidate) => candidate.id === module.prerequisiteModuleId,
                            )?.title
                          : null;
                        const isModuleEditing =
                          editingModule?.id === module.id || addingItemModuleId === module.id;

                        return (
                          <SortableListItem
                            key={module.id}
                            id={moduleSortableId(module.id)}
                            activationArea="container"
                            disabled={!isDraft || !canCreateModules || busy}
                            dragLabel={t("Drag to reorder", "Kéo để sắp xếp")}
                          >
                            {(dragHandle) => (
                              <div
                                className={`${
                                  contentMenuModuleId === module.id
                                    ? "overflow-visible"
                                    : "overflow-hidden"
                                } rounded-xl border bg-card shadow-2xs transition-colors ${
                                  isModuleEditing
                                    ? "border-primary ring-1 ring-primary/25"
                                    : "border-slate-300/90 dark:border-border"
                                }`}
                              >
                                <div className="flex items-center gap-2 bg-[#EAF2FF] px-4 py-3.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCollapsedModules((prev) => ({
                                        ...prev,
                                        [module.id]: !prev[module.id],
                                      }))
                                    }
                                    onKeyDown={(event) => event.stopPropagation()}
                                    aria-expanded={!isCollapsed}
                                    title={
                                      prereqTitle
                                        ? `${t("Prerequisite", "Tiên quyết")}: ${prereqTitle}`
                                        : undefined
                                    }
                                    className="flex min-w-0 flex-1 touch-none cursor-grab items-center gap-3 text-left active:cursor-grabbing"
                                  >
                                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                                      {module.position}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-base font-bold leading-snug text-foreground">
                                        {module.title}
                                      </span>
                                    </span>
                                    <ChevronDown
                                      className={`size-4 shrink-0 text-foreground/70 transition-transform ${
                                        isCollapsed ? "-rotate-90" : ""
                                      }`}
                                      aria-hidden="true"
                                    />
                                  </button>

                                  {isDraft && (
                                    <div
                                      className="flex shrink-0 touch-auto items-center gap-0.5"
                                      onPointerDown={(event) => event.stopPropagation()}
                                      onKeyDown={(event) => event.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => openEditModule(module)}
                                        title={t("Edit module", "Sửa chương")}
                                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                      >
                                        <Pencil className="size-3.5" aria-hidden="true" />
                                        <span className="sr-only">
                                          {t("Edit module", "Sửa chương")}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          course.deleteModule.reset();
                                          setPendingDeleteModule(module);
                                        }}
                                        title={t("Delete module", "Xóa chương")}
                                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                      >
                                        <Trash2 className="size-3.5" aria-hidden="true" />
                                        <span className="sr-only">
                                          {t("Delete module", "Xóa chương")}
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {!isCollapsed && (
                                  <div
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onKeyDown={(event) => event.stopPropagation()}
                                  >
                                    {visibleItems.length > 0 ? (
                                      <SortableContext
                                        items={visibleItems.map((item) =>
                                          itemSortableId(module.id, item.id),
                                        )}
                                        strategy={verticalListSortingStrategy}
                                      >
                                        <ol className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-border dark:border-border">
                                          {visibleItems.map((item) => {
                                            const isInspected =
                                              drawerOpen &&
                                              !showAddModule &&
                                              !editingModule &&
                                              !addingItemModuleId &&
                                              inspectedItem?.item.id === item.id;
                                            const itemMeta = TYPE_META[item.type];
                                            const itemStyle = CONTENT_TYPE_STYLES[item.type];
                                            const ItemIcon = itemMeta.icon;

                                            return (
                                              <SortableListItem
                                                key={item.id}
                                                id={itemSortableId(module.id, item.id)}
                                                activationArea="container"
                                                disabled={!isDraft || !canCreateModules || busy}
                                                dragLabel={t("Drag to reorder", "Kéo để sắp xếp")}
                                              >
                                                {(dragHandle) => (
                                                  <div
                                                    className={`group flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                                                      isInspected
                                                        ? "border-l-[3px] border-l-primary bg-[#EEF4FF] pl-[13px] dark:bg-primary/12"
                                                        : "hover:bg-[#F1F5F9] dark:hover:bg-muted/35"
                                                    }`}
                                                  >
                                                    {dragHandle}
                                                    <button
                                                      type="button"
                                                      aria-current={
                                                        isInspected ? "true" : undefined
                                                      }
                                                      onClick={() => selectItem(module.id, item.id)}
                                                      onPointerDown={(event) =>
                                                        event.stopPropagation()
                                                      }
                                                      onKeyDown={(event) => event.stopPropagation()}
                                                      className="min-w-0 shrink touch-auto text-left"
                                                    >
                                                      <span className="flex min-w-0 items-center gap-2.5">
                                                        <span
                                                          className={`grid size-7 shrink-0 place-items-center rounded-md border ${itemStyle.indicator}`}
                                                        >
                                                          <ItemIcon
                                                            className="size-3.5"
                                                            aria-hidden="true"
                                                          />
                                                        </span>
                                                        <span className="min-w-0">
                                                          <span
                                                            className={`block text-[10px] font-semibold uppercase tracking-wide ${itemStyle.label}`}
                                                          >
                                                            {t(itemMeta.shortEn, itemMeta.shortVi)}
                                                          </span>
                                                          <span
                                                            className={`block min-w-0 text-sm font-semibold leading-snug ${
                                                              isInspected
                                                                ? "text-primary"
                                                                : "text-foreground group-hover:text-primary"
                                                            }`}
                                                          >
                                                            {item.title}
                                                          </span>
                                                        </span>
                                                      </span>
                                                    </button>
                                                    {isDraft && (
                                                      <div
                                                        className="flex shrink-0 touch-auto items-center gap-0.5 pt-0.5 opacity-80 transition-opacity group-hover:opacity-100"
                                                        onPointerDown={(event) =>
                                                          event.stopPropagation()
                                                        }
                                                        onKeyDown={(event) =>
                                                          event.stopPropagation()
                                                        }
                                                      >
                                                        {item.type !== "STATIC_LAB" && (
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              openEditItem(module.id, item)
                                                            }
                                                            title={t("Edit", "Sửa")}
                                                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                                          >
                                                            <Pencil
                                                              className="size-3.5"
                                                              aria-hidden="true"
                                                            />
                                                            <span className="sr-only">
                                                              {t("Edit", "Sửa")}
                                                            </span>
                                                          </button>
                                                        )}
                                                        <button
                                                          type="button"
                                                          disabled={busy}
                                                          onClick={() => {
                                                            course.deleteItem.reset();
                                                            setPendingDeleteItem({
                                                              moduleId: module.id,
                                                              item,
                                                            });
                                                          }}
                                                          title={t("Delete", "Xóa")}
                                                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                                        >
                                                          <Trash2
                                                            className="size-3.5"
                                                            aria-hidden="true"
                                                          />
                                                          <span className="sr-only">
                                                            {t("Delete", "Xóa")}
                                                          </span>
                                                        </button>
                                                      </div>
                                                    )}
                                                  </div>
                                                )}
                                              </SortableListItem>
                                            );
                                          })}
                                        </ol>
                                      </SortableContext>
                                    ) : (
                                      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
                                        <span>
                                          {t(
                                            "No Labs assigned to this milestone yet.",
                                            "Chương (Mốc) này chưa được gắn bài Lab nào.",
                                          )}
                                        </span>
                                        {isDraft && assignmentRows.length > 0 && (
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-7 text-xs"
                                            disabled={busy || Boolean(quickAttaching)}
                                            onClick={() => {
                                              void (async () => {
                                                const ordered = [...assignmentRows].sort((a, b) => {
                                                  const ao =
                                                    typeof a.labOrder === "number"
                                                      ? a.labOrder
                                                      : Number.MAX_SAFE_INTEGER;
                                                  const bo =
                                                    typeof b.labOrder === "number"
                                                      ? b.labOrder
                                                      : Number.MAX_SAFE_INTEGER;
                                                  if (ao !== bo) return ao - bo;
                                                  return a.title.localeCompare(b.title);
                                                });
                                                setQuickAttaching({
                                                  moduleId: module.id,
                                                  done: 0,
                                                  total: ordered.length,
                                                });
                                                try {
                                                  let done = 0;
                                                  for (const a of ordered) {
                                                    await course.addItem.mutateAsync({
                                                      moduleId: module.id,
                                                      type: itemTypeForAssignment(a),
                                                      title: a.title,
                                                      description:
                                                        a.instructions
                                                          ?.split("\n")[0]
                                                          ?.replace(/^#+\s*/, "")
                                                          .slice(0, 160) ?? "",
                                                      required: true,
                                                      content: {},
                                                      assignmentId: a.id,
                                                    });
                                                    done++;
                                                    setQuickAttaching({
                                                      moduleId: module.id,
                                                      done,
                                                      total: ordered.length,
                                                    });
                                                  }
                                                  toast.success(
                                                    t(
                                                      `Attached ${ordered.length} Labs in order.`,
                                                      `Đã gắn nhanh ${ordered.length} Lab đúng thứ tự.`,
                                                    ),
                                                  );
                                                } finally {
                                                  setQuickAttaching(null);
                                                }
                                              })();
                                            }}
                                          >
                                            {quickAttaching?.moduleId === module.id ? (
                                              <Loader2
                                                className="mr-1 size-3 animate-spin"
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              <Zap className="mr-1 size-3" aria-hidden="true" />
                                            )}
                                            {quickAttaching?.moduleId === module.id
                                              ? t(
                                                  `Attaching ${quickAttaching.done}/${quickAttaching.total}…`,
                                                  `Đang gắn ${quickAttaching.done}/${quickAttaching.total}…`,
                                                )
                                              : t(
                                                  `Assign all ${assignmentRows.length}`,
                                                  `Gắn nhanh ${assignmentRows.length} Lab`,
                                                )}
                                          </Button>
                                        )}
                                      </div>
                                    )}

                                    {quickAttaching?.moduleId === module.id && (
                                      <div className="flex items-center gap-2 border-t bg-primary/5 px-3 py-2 text-xs font-medium text-primary">
                                        <Loader2
                                          className="size-3.5 animate-spin"
                                          aria-hidden="true"
                                        />
                                        {t(
                                          `Attaching Labs in order (${quickAttaching.done}/${quickAttaching.total})…`,
                                          `Đang gắn các bài Lab theo đúng thứ tự (${quickAttaching.done}/${quickAttaching.total})…`,
                                        )}
                                      </div>
                                    )}

                                    {isDraft && canCreateModules && (
                                      <div
                                        data-speed-dial-root
                                        className="relative border-t bg-[#F8FAFC] p-2.5"
                                      >
                                        {contentMenuModuleId === module.id && (
                                          <div
                                            id={`content-speed-dial-${module.id}`}
                                            role="menu"
                                            aria-label={t(
                                              "Choose content type",
                                              "Chọn loại nội dung",
                                            )}
                                            className="absolute bottom-full left-5 z-20 mb-2 flex w-fit origin-bottom-left flex-col items-start gap-1.5 animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
                                          >
                                            {(
                                              [
                                                ["LESSON", BookOpen, t("Lesson", "Bài học")],
                                                [
                                                  "DIAGRAM",
                                                  GitFork,
                                                  t("Interactive Diagram", "Sơ đồ tương tác"),
                                                ],
                                                ["QUIZ", HelpCircle, t("Quiz", "Quiz")],
                                                ["PRACTICE", Play, t("Studio Lab", "Studio Lab")],
                                              ] as const
                                            ).map(([kind, Icon, label], index) => (
                                              <button
                                                key={kind}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => openAddItem(module.id, kind)}
                                                style={{
                                                  animationDelay: `${index * 45}ms`,
                                                  animationFillMode: "both",
                                                }}
                                                className={`group flex min-h-9 min-w-40 items-center gap-2 rounded-full border px-3 py-2 text-left text-xs font-semibold shadow-sm animate-in fade-in-0 slide-in-from-bottom-2 duration-200 transition-[background-color,border-color,color,box-shadow] ease-out hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 motion-reduce:animate-none ${CONTENT_TYPE_STYLES[CONTENT_KIND_TO_ITEM_TYPE[kind]].menu}`}
                                              >
                                                <span
                                                  className={`grid size-6 shrink-0 place-items-center rounded-full border transition-colors duration-150 ${CONTENT_TYPE_STYLES[CONTENT_KIND_TO_ITEM_TYPE[kind]].iconContainer}`}
                                                >
                                                  <Icon className="size-3.5" aria-hidden="true" />
                                                </span>
                                                <span>{label}</span>
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          aria-expanded={contentMenuModuleId === module.id}
                                          aria-controls={`content-speed-dial-${module.id}`}
                                          onClick={() =>
                                            setContentMenuModuleId((current) =>
                                              current === module.id ? null : module.id,
                                            )
                                          }
                                          className="flex w-full items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-[#F8FAFC] px-3 py-2.5 text-left text-sm font-semibold text-primary transition-colors duration-150 ease-out hover:border-[#BFDBFE] hover:bg-[#EFF6FF] dark:border-border dark:bg-muted/10 dark:hover:border-primary/50 dark:hover:bg-primary/10"
                                        >
                                          <span
                                            className={`grid size-7 shrink-0 place-items-center rounded-md border border-dashed border-current transition-transform duration-200 ${
                                              contentMenuModuleId === module.id
                                                ? "rotate-45"
                                                : "rotate-0"
                                            }`}
                                          >
                                            <Plus className="size-4" aria-hidden="true" />
                                          </span>
                                          {t(
                                            "Add content to this milestone",
                                            "Thêm nội dung vào Chương / Mốc này",
                                          )}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </SortableListItem>
                        );
                      })}
                    </ol>
                  </SortableContext>
                </DndContext>
              )}
              {isDraft && canCreateModules && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={openAddModule}
                  className="mt-3 flex w-full items-center gap-4 rounded-xl border border-dashed border-slate-300 bg-card/70 px-4 py-3 text-left text-sm font-semibold text-primary transition-all hover:border-primary/60 hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50 dark:border-border"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-current">
                    <Plus className="size-4" aria-hidden="true" />
                  </span>
                  {t("Add Module", "Thêm chương")}
                </button>
              )}
            </div>
          </div>

          {/* CENTERED CURRICULUM INSPECTOR & EDITOR DIALOG */}
          {isDrawerVisible && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-6"
              onClick={(event) => {
                if (event.target === event.currentTarget) closeDrawer();
              }}
            >
              <aside
                ref={inspectorRef}
                role="dialog"
                aria-modal="true"
                aria-label={t("Curriculum Inspector", "Trình xem & sửa học liệu")}
                className="flex max-h-[min(90svh,56rem)] min-h-0 w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
              >
                {isDraft && canCreateModules && showAddModule ? (
                  <form noValidate onSubmit={addModule} className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-2 border-b bg-card/60 px-5 py-3">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                          {t("New Module", "Chương mới")}
                        </p>
                        <h3 className="text-sm font-semibold">
                          {t(
                            "Add a chapter to the roadmap",
                            "Thêm một chương vào lộ trình khóa học",
                          )}
                        </h3>
                      </div>
                      <Button size="sm" type="button" variant="ghost" onClick={closeDrawer}>
                        <X className="size-4" aria-hidden="true" />
                        <span className="sr-only">{t("Close", "Đóng")}</span>
                      </Button>
                    </div>
                    <div
                      ref={inspectorBodyRef}
                      className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5"
                    >
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Title", "Tiêu đề")}</span>
                        <Input
                          required
                          maxLength={255}
                          placeholder={t(
                            "e.g., Module 1: Architecture Foundations",
                            "VD: Chương 1: Nền tảng kiến trúc",
                          )}
                          value={moduleTitle}
                          onChange={(event) => setModuleTitle(event.target.value)}
                        />
                      </label>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Description (optional)", "Mô tả (không bắt buộc)")}</span>
                        <Textarea
                          rows={3}
                          placeholder={t(
                            "Optional learning outcomes for this chapter…",
                            "Mục tiêu học tập của chương (không bắt buộc)…",
                          )}
                          value={moduleDescription}
                          onChange={(event) => setModuleDescription(event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2 border-t bg-muted/15 px-5 py-3">
                      <Button size="sm" type="button" variant="ghost" onClick={closeDrawer}>
                        {t("Cancel", "Hủy")}
                      </Button>
                      <Button size="sm" disabled={busy || !moduleTitle.trim()}>
                        <Plus className="mr-1 size-3.5" aria-hidden="true" />
                        {t("Add module", "Thêm chương")}
                      </Button>
                    </div>
                  </form>
                ) : isDraft && editingModule ? (
                  <form onSubmit={saveModule} className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-2 border-b bg-card/60 px-5 py-3">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                          {t(
                            `Editing Module ${editingModule.position}`,
                            `Chỉnh sửa Chương ${editingModule.position}`,
                          )}
                        </p>
                        <h3 className="text-sm font-semibold">{editingModule.title}</h3>
                      </div>
                      <Button size="sm" type="button" variant="ghost" onClick={closeDrawer}>
                        <X className="size-4" aria-hidden="true" />
                        <span className="sr-only">{t("Close", "Đóng")}</span>
                      </Button>
                    </div>
                    <div
                      ref={inspectorBodyRef}
                      className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5"
                    >
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Title", "Tiêu đề")}</span>
                        <Input
                          required
                          maxLength={255}
                          value={editModuleTitle}
                          onChange={(event) => setEditModuleTitle(event.target.value)}
                        />
                      </label>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Description (optional)", "Mô tả (không bắt buộc)")}</span>
                        <Textarea
                          rows={3}
                          value={editModuleDescription}
                          onChange={(event) => setEditModuleDescription(event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2 border-t bg-muted/15 px-5 py-3">
                      <Button size="sm" type="button" variant="ghost" onClick={closeDrawer}>
                        {t("Cancel", "Hủy")}
                      </Button>
                      <Button size="sm" disabled={busy || !editModuleTitle.trim()}>
                        {t("Save module", "Lưu chương")}
                      </Button>
                    </div>
                  </form>
                ) : inspectedItem ? (
                  <div className="flex min-h-0 flex-1 flex-col">
                    {/* Pinned Inspector Header with Immediate Actions & Prev/Next Stepper */}
                    <div className="border-b border-slate-200 bg-card px-6 py-4 dark:border-border">
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-semibold text-primary">
                          {/^(?:Module|Chương)\s*\d+/i.test(inspectedItem.module.title.trim())
                            ? inspectedItem.module.title
                            : `${t(
                                `Module ${inspectedItem.module.position}`,
                                `Chương ${inspectedItem.module.position}`,
                              )} · ${inspectedItem.module.title}`}
                        </p>
                        {flatItems.length > 1 && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="px-1 font-mono text-xs font-semibold text-foreground/75">
                              {activeFlatIndex + 1}/{flatItems.length}
                            </span>
                            <button
                              type="button"
                              disabled={activeFlatIndex <= 0}
                              onClick={() => {
                                const prev = flatItems[activeFlatIndex - 1];
                                if (prev) selectItem(prev.module.id, prev.item.id);
                              }}
                              title={t("Previous item", "Bài trước")}
                              className="rounded-md border border-slate-300 bg-card p-1.5 text-foreground hover:border-primary hover:text-primary disabled:opacity-35 dark:border-border"
                            >
                              <ChevronLeft className="size-3.5" aria-hidden="true" />
                              <span className="sr-only">{t("Previous item", "Bài trước")}</span>
                            </button>
                            <button
                              type="button"
                              disabled={
                                activeFlatIndex < 0 || activeFlatIndex >= flatItems.length - 1
                              }
                              onClick={() => {
                                const next = flatItems[activeFlatIndex + 1];
                                if (next) selectItem(next.module.id, next.item.id);
                              }}
                              title={t("Next item", "Bài tiếp theo")}
                              className="rounded-md border border-slate-300 bg-card p-1.5 text-foreground hover:border-primary hover:text-primary disabled:opacity-35 dark:border-border"
                            >
                              <ChevronRight className="size-3.5" aria-hidden="true" />
                              <span className="sr-only">{t("Next item", "Bài tiếp theo")}</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-lg font-bold leading-snug text-foreground sm:text-xl">
                            {inspectedItem.item.title}
                          </h3>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={closeDrawer}
                            aria-label={t("Close", "Đóng")}
                          >
                            <X className="size-4" aria-hidden="true" />
                          </Button>
                          {inspectedItem.item.assignmentId && (
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="border-primary/40 font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                            >
                              <Link
                                href={`/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(inspectedItem.item.assignmentId)}`}
                              >
                                <ExternalLink className="mr-1.5 size-3.5" aria-hidden="true" />
                                {t("Open in Lab Authoring Studio", "Mở trong trình soạn Lab")}
                              </Link>
                            </Button>
                          )}
                          {isDraft && inspectedItem.item.type !== "STATIC_LAB" && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() =>
                                openEditItem(inspectedItem.module.id, inspectedItem.item)
                              }
                            >
                              <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                              {t("Edit", "Sửa")}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Independently Scrollable Preview Body */}
                    <div
                      ref={inspectorBodyRef}
                      className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5"
                    >
                      {(inspectedLinkedAssignment || inspectedItem.item.description) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-[#F4F8FF] px-4 py-2.5 text-[13px] dark:bg-primary/5">
                          {inspectedLinkedAssignment && (
                            <div className="min-w-0">
                              <span className="font-semibold uppercase tracking-wide text-primary">
                                {t("Linked Lab", "Lab liên kết")}:
                              </span>{" "}
                              <span className="font-semibold text-foreground">
                                {inspectedLinkedAssignment.title}
                              </span>
                            </div>
                          )}
                          {inspectedItem.item.description && (
                            <span className="leading-5 text-foreground/85">
                              {inspectedItem.item.description}
                            </span>
                          )}
                        </div>
                      )}

                      {inspectedItem.item.type === "THEORY" && (
                        <div className="overflow-x-auto rounded-lg border bg-background p-4 border-slate-300/90 shadow-2xs dark:border-border [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
                          {inspectedBodyMarkdown ? (
                            <MarkdownPreview markdown={inspectedBodyMarkdown} />
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {t(
                                "No theory Markdown body written yet.",
                                "Chưa có nội dung Markdown lý thuyết.",
                              )}
                            </p>
                          )}
                        </div>
                      )}

                      {inspectedItem.item.type !== "THEORY" &&
                        inspectedItem.item.type !== "ESSAY" &&
                        inspectedLinkedAssignment?.instructions?.trim() && (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {t("Lab Overview & Instructions", "Tổng quan & Hướng dẫn bài Lab")}
                            </p>
                            <div className="overflow-x-auto rounded-lg border bg-background p-4 [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
                              <MarkdownPreview markdown={inspectedLinkedAssignment.instructions} />
                            </div>
                          </div>
                        )}

                      {inspectedResolvedType === "STATIC_LAB" &&
                        typeof inspectedItem.item.content?.["referenceModelId"] === "string" &&
                        inspectedItem.item.content["referenceModelId"].trim() && (
                          <InteractiveDiagramItemPreview
                            modelId={inspectedItem.item.content["referenceModelId"].trim()}
                            t={t}
                          />
                        )}

                      {inspectedItem.item.type === "ESSAY" && (
                        <div className="space-y-2 rounded-lg border bg-background p-4 text-sm">
                          <p className="font-medium">
                            {String(inspectedItem.item.content?.["prompt"] ?? "")}
                          </p>
                          {Array.isArray(inspectedItem.item.content?.["rubric"]) && (
                            <ul className="list-disc pl-5 text-xs text-muted-foreground">
                              {(
                                inspectedItem.item.content["rubric"] as Array<{
                                  criterion?: string;
                                  maxScore?: number;
                                }>
                              ).map((entry, idx) => (
                                <li key={idx}>
                                  {entry.criterion} · {entry.maxScore} pts
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center p-8 text-center">
                    <BookOpen className="size-8 text-muted-foreground/40" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium text-foreground">
                      {t("Select a lesson to inspect", "Chọn một bài học để xem trước")}
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                      {t(
                        "Add a module on the left or click an item to preview and edit its content here.",
                        "Thêm chương bên trái hoặc bấm vào một nội dung để xem trước và chỉnh sửa tại đây.",
                      )}
                    </p>
                  </div>
                )}
              </aside>
            </div>
          )}
        </div>
      )}

      <AddContentDialog
        open={Boolean(isDraft && addingItemModule)}
        onOpenChange={(open) => {
          if (!open) {
            setAddingItemModuleId(null);
            setStudioLabReview(false);
            setStudioLabSaved(false);
            setAddContentError(null);
            course.addItem.reset();
          }
        }}
        workspaceId={workspaceId}
        {...(workspaceName ? { workspaceName } : {})}
        {...(addingItemModule ? { moduleId: addingItemModule.id } : {})}
        {...(addingItemModule ? { moduleTitle: addingItemModule.title } : {})}
        studioLabReview={studioLabReview}
        studioLabSaved={studioLabSaved}
        onStudioLabReviewChange={(review) => {
          setStudioLabReview(review);
          if (!review) setStudioLabSaved(false);
        }}
        draft={addingItemModule ? draftFor(addingItemModule.id) : emptyDraft()}
        onChange={(patch) => {
          if (addingItemModule) {
            updateDraft(addingItemModule.id, patch);
            setAddContentError(null);
          }
        }}
        assignments={assignmentRows}
        loading={assignments.isPending}
        loadError={contentLibraryError}
        submitError={addContentError}
        saving={course.addItem.isPending || savingTheoryAsset}
        onSubmit={(event) => {
          if (addingItemModule) addItem(addingItemModule.id, event);
          else event.preventDefault();
        }}
        t={t}
      />

      <AddContentDialog
        mode="edit"
        open={Boolean(isDraft && editingItem)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingItem(null);
            setEditContentError(null);
            course.updateItem.reset();
          }
        }}
        workspaceId={workspaceId}
        {...(editingItem?.moduleId ? { moduleId: editingItem.moduleId } : {})}
        draft={editingItem?.draft ?? emptyDraft()}
        onChange={(patch) => {
          setEditingItem((current) =>
            current ? { ...current, draft: { ...current.draft, ...patch } } : current,
          );
          setEditContentError(null);
        }}
        assignments={assignmentRows}
        loading={assignments.isPending}
        loadError={contentLibraryError}
        submitError={editContentError}
        saving={course.updateItem.isPending}
        onSubmit={saveItem}
        t={t}
      />

      {/* Compact Immutable Version History Footer */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-card px-5 py-2.5 text-xs dark:border-border">
          <div
            className="truncate font-medium text-foreground/75"
            title={
              course.versions.data?.length
                ? course.versions.data
                    .map((version) => `v${version.version} (${version.snapshotDigest})`)
                    .join(" · ")
                : undefined
            }
          >
            {course.versions.data?.length
              ? t(
                  `Current version: v${data.publishedVersion} · ${course.versions.data.length} published versions`,
                  `Phiên bản hiện tại: v${data.publishedVersion} · ${course.versions.data.length} lần xuất bản`,
                )
              : t("No published version yet.", "Chưa có phiên bản được công bố.")}
          </div>
          {data.status === "PUBLISHED" && (
            <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">
              {t("Published", "Đã xuất bản")}
            </span>
          )}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(pendingDeleteModule)}
        onOpenChange={(open) => {
          if (!open && !course.deleteModule.isPending) {
            setPendingDeleteModule(null);
            course.deleteModule.reset();
          }
        }}
        title={t("Delete module?", "Xóa chương học?")}
        description={t(
          "This removes the module and all items inside it from this class draft.",
          "Thao tác này sẽ xóa chương học và toàn bộ nội dung bên trong khỏi bản nháp lớp.",
        )}
        pending={course.deleteModule.isPending}
        error={
          course.deleteModule.error ? (
            <p role="alert" className="text-sm text-destructive">
              {getLocalizedErrorMessage(course.deleteModule.error, locale)}
            </p>
          ) : undefined
        }
        onConfirm={() => {
          if (!pendingDeleteModule) return;
          course.deleteModule.mutate(
            { moduleId: pendingDeleteModule.id },
            { onSuccess: () => setPendingDeleteModule(null) },
          );
        }}
      >
        <p className="text-sm font-medium">{pendingDeleteModule?.title ?? ""}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(pendingDeleteItem)}
        onOpenChange={(open) => {
          if (!open && !course.deleteItem.isPending) {
            setPendingDeleteItem(null);
            course.deleteItem.reset();
          }
        }}
        title={t("Remove item?", "Gỡ nội dung khỏi lớp?")}
        description={t(
          "This item will be removed from the class list, while remaining available in its Library.",
          "Nội dung sẽ được gỡ khỏi danh sách lớp nhưng vẫn còn lưu trong Thư viện.",
        )}
        pending={course.deleteItem.isPending}
        error={
          course.deleteItem.error ? (
            <p role="alert" className="text-sm text-destructive">
              {getLocalizedErrorMessage(course.deleteItem.error, locale)}
            </p>
          ) : undefined
        }
        onConfirm={() => {
          if (!pendingDeleteItem) return;
          course.deleteItem.mutate(
            {
              moduleId: pendingDeleteItem.moduleId,
              itemId: pendingDeleteItem.item.id,
            },
            { onSuccess: () => setPendingDeleteItem(null) },
          );
        }}
      >
        <p className="text-sm font-medium">{pendingDeleteItem?.item.title ?? ""}</p>
      </ConfirmDialog>
    </section>
  );
}
