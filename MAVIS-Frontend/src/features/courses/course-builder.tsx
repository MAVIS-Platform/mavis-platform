"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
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
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Code2,
  ExternalLink,
  FileText,
  GitFork,
  GripVertical,
  HelpCircle,
  Loader2,
  Pencil,
  Play,
  Plus,
  Send,
  Search,
  Trash2,
  TriangleAlert,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { DateTimePicker } from "@/components/shared/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { ApiError } from "@/lib/errors/api-error";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { api } from "@/lib/mainflow-api";
import { useCourseAuthoring } from "@/features/workspaces/course-access";
import { labTierMeta, resolveLabTier } from "@/features/assignments/requirements";
import { AssignmentSourcePicker } from "@/features/assignments/source-picker";

const itemTypes = ["THEORY", "QUIZ", "ESSAY", "STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"] as const;
type ItemType = (typeof itemTypes)[number];

const TYPE_META: Record<
  ItemType,
  { en: string; vi: string; shortEn: string; shortVi: string; icon: LucideIcon; tone: string }
> = {
  THEORY: {
    en: "Theory",
    vi: "Bài đọc Lý thuyết",
    shortEn: "Theory",
    shortVi: "Lý thuyết",
    icon: BookOpen,
    tone: "text-teal-700 bg-teal-500/10 border-teal-500/25 dark:text-teal-300",
  },
  QUIZ: {
    en: "Quiz",
    vi: "Bài trắc nghiệm (Quiz)",
    shortEn: "Quiz",
    shortVi: "Trắc nghiệm",
    icon: HelpCircle,
    tone: "text-indigo-700 bg-indigo-500/10 border-indigo-500/25 dark:text-indigo-300",
  },
  ESSAY: {
    en: "Essay",
    vi: "Tự luận",
    shortEn: "Essay",
    shortVi: "Tự luận",
    icon: FileText,
    tone: "text-amber-700 bg-amber-500/10 border-amber-500/25 dark:text-amber-300",
  },
  STATIC_LAB: {
    en: "Interactive Diagram",
    vi: "Sơ đồ tương tác",
    shortEn: "Interactive Diagram",
    shortVi: "Sơ đồ tương tác",
    icon: Code2,
    tone: "text-teal-700 bg-teal-500/10 border-teal-500/25 dark:text-teal-300",
  },
  IMPACT_LAB: {
    en: "Theory + Quiz Lab",
    vi: "Lab Lý thuyết + Quiz",
    shortEn: "Theory + Quiz",
    shortVi: "Lý thuyết + Quiz",
    icon: GitFork,
    tone: "text-indigo-700 bg-indigo-500/10 border-indigo-500/25 dark:text-indigo-300",
  },
  RUNTIME_LAB: {
    en: "Practice",
    vi: "Thực hành",
    shortEn: "Practice",
    shortVi: "Thực hành",
    icon: Play,
    tone: "text-emerald-700 bg-emerald-500/10 border-emerald-500/25 dark:text-emerald-300",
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
        modelId?: string | null | undefined;
        snapshotId?: string | null | undefined;
      }
    | null
    | undefined;
};

type TheoryAssetRow = {
  id: string;
  title: string;
  body: string;
  source: string;
  version: number;
};

type QuizAssetRow = {
  id: string;
  title: string;
  description: string | null;
  passPercent: number;
  questions: InlineQuizQuestion[];
};

type ReferenceVersionRow = {
  id: string;
  snapshot: {
    id: string;
    name: string;
    branchName?: string | null;
    commitSha?: string | null;
  };
  model: {
    id: string;
    label: string;
    revision: number;
    elements: Array<{ id: string; name: string; description: string }>;
    edges: Array<{ id: string; from: string; to: string; protocol: string }>;
  };
};

type InlineQuizQuestion = {
  prompt: string;
  options: string[];
  correctOption: number;
  explanation: string;
  points: number;
};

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
  referenceVersionId: string;
  referenceModelId: string;
  quizAssetId: string;
  dueAt: string;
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
  referenceVersionId: "",
  referenceModelId: "",
  quizAssetId: "",
  dueAt: "",
});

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
        const multi = (question as { correctOptions?: unknown }).correctOptions;
        const validMulti =
          Array.isArray(multi) &&
          multi.length > 0 &&
          multi.every(
            (idx) => typeof idx === "number" && idx >= 0 && idx < question.options.length,
          );
        const validSingle =
          question.correctOption >= 0 && question.correctOption < question.options.length;
        return (
          !question.prompt.trim() ||
          question.options.filter((option) => option.trim()).length < 2 ||
          (!validSingle && !validMulti)
        );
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
      if (
        item.type === "ESSAY" &&
        (typeof item.content?.["prompt"] !== "string" ||
          !item.content["prompt"].trim() ||
          typeof item.content?.["rubric"] !== "string" ||
          !item.content["rubric"].trim())
      ) {
        issues.push(
          t(
            `${itemLabel} is missing the Essay prompt or grading rubric.`,
            `${itemLabel} chưa có đề bài hoặc tiêu chí chấm tự luận.`,
          ),
        );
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
                    value={question.correctOption}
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

function ComposerModeSwitch({
  value,
  onChange,
  libraryLabel,
  createLabel,
}: {
  value: "library" | "compose";
  onChange: (value: "library" | "compose") => void;
  libraryLabel: string;
  createLabel: string;
}) {
  return (
    <div className="inline-flex rounded-lg border bg-muted/30 p-1 text-xs font-semibold">
      <button
        type="button"
        onClick={() => onChange("library")}
        className={`rounded-md px-3 py-1.5 ${value === "library" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
      >
        {libraryLabel}
      </button>
      <button
        type="button"
        onClick={() => onChange("compose")}
        className={`rounded-md px-3 py-1.5 ${value === "compose" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
      >
        {createLabel}
      </button>
    </div>
  );
}

function ComposerStep({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-muted/[0.12] p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function LessonPreview({ body, t }: { body: string; t: (en: string, vi: string) => string }) {
  return (
    <div className="flex min-h-72 flex-col gap-1.5 text-sm font-medium">
      <span>{t("Student Preview", "Xem trước như sinh viên")}</span>
      <div className="min-h-64 flex-1 overflow-y-auto rounded-xl border bg-muted/15 p-4 text-sm font-normal">
        {body.trim() ? (
          <MarkdownPreview markdown={body} />
        ) : (
          <p className="text-muted-foreground">
            {t("Markdown preview appears here.", "Bản xem trước Markdown hiện ở đây.")}
          </p>
        )}
      </div>
    </div>
  );
}

function InlineQuizComposer({
  draft,
  onChange,
  t,
}: {
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  t: (en: string, vi: string) => string;
}) {
  const questions = draft.quizQuestions;
  const updateQuestion = (index: number, patch: Partial<InlineQuizQuestion>) =>
    onChange({
      quizAssetId: "",
      quizQuestions: questions.map((question, current) =>
        current === index ? { ...question, ...patch } : question,
      ),
    });
  return (
    <div className="space-y-3 rounded-xl border bg-muted/15 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t("Quiz questions", "Câu hỏi Quiz")}</p>
        <label className="flex items-center gap-2 text-xs font-medium">
          {t("Pass", "Điểm đạt")}
          <Input
            className="h-8 w-20"
            type="number"
            min={1}
            max={100}
            value={draft.passPercent}
            onChange={(event) =>
              onChange({ quizAssetId: "", passPercent: Number(event.target.value) })
            }
          />
          %
        </label>
      </div>
      {questions.map((question, index) => (
        <div key={index} className="space-y-2 rounded-lg border bg-background p-3">
          <div className="flex gap-2">
            <Input
              value={question.prompt}
              placeholder={t("Question prompt", "Nội dung câu hỏi")}
              onChange={(event) => updateQuestion(index, { prompt: event.target.value })}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t("Remove question", "Xóa câu hỏi")}
              onClick={() =>
                onChange({ quizQuestions: questions.filter((_, current) => current !== index) })
              }
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          <Textarea
            rows={3}
            value={question.options.join("\n")}
            placeholder={t("One answer option per line", "Mỗi dòng là một phương án")}
            onChange={(event) => updateQuestion(index, { options: event.target.value.split("\n") })}
          />
          <label className="block space-y-1 text-xs font-medium">
            <span>{t("Correct option", "Đáp án đúng")}</span>
            <select
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={question.correctOption}
              onChange={(event) =>
                updateQuestion(index, { correctOption: Number(event.target.value) })
              }
            >
              {question.options.map((option, optionIndex) => (
                <option key={optionIndex} value={optionIndex}>
                  {optionIndex + 1}. {option || t("Option", "Phương án")}
                </option>
              ))}
            </select>
          </label>
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          onChange({
            quizAssetId: "",
            quizQuestions: [
              ...questions,
              { prompt: "", options: ["", ""], correctOption: 0, explanation: "", points: 1 },
            ],
          })
        }
      >
        <Plus className="mr-1.5 size-3.5" />
        {t("Add question", "Thêm câu hỏi")}
      </Button>
    </div>
  );
}

function AddContentDialog({
  mode = "create",
  open,
  onOpenChange,
  workspaceId,
  module,
  draft,
  onChange,
  theoryAssets,
  quizAssets,
  referenceVersions,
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
  module: Module | null;
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  theoryAssets: TheoryAssetRow[];
  quizAssets: QuizAssetRow[];
  referenceVersions: ReferenceVersionRow[];
  assignments: AssignmentRow[];
  loading: boolean;
  loadError: string | null;
  submitError: string | null;
  saving: boolean;
  onSubmit: (event: React.FormEvent) => void;
  t: (en: string, vi: string) => string;
}) {
  const [lessonMode, setLessonMode] = useState<"library" | "compose">("library");
  const [quizMode, setQuizMode] = useState<"library" | "compose">("library");
  const [showRepositoryPicker, setShowRepositoryPicker] = useState(false);
  const contentKind =
    draft.type === "THEORY"
      ? "LESSON"
      : draft.type === "STATIC_LAB"
        ? "DIAGRAM"
        : draft.type === "QUIZ"
          ? "QUIZ"
          : "PRACTICE";
  const studioLabs = assignments.filter((assignment) => assignment.requireRuntimeTrace);
  const selectedTheory = theoryAssets.find((asset) => asset.id === draft.theoryAssetId);
  const selectedReference = referenceVersions.find(
    (version) =>
      version.id === draft.referenceVersionId || version.model.id === draft.referenceModelId,
  );
  const selectedQuiz = quizAssets.find((asset) => asset.id === draft.quizAssetId);
  const selectedLab = (contentKind === "DIAGRAM" ? assignments : studioLabs).find(
    (assignment) => assignment.id === draft.assignmentId,
  );
  const submitLabel =
    mode === "edit"
      ? t("Save changes", "Lưu thay đổi")
      : contentKind === "LESSON"
        ? t("Add Lesson to milestone", "Thêm bài học vào mốc")
        : contentKind === "DIAGRAM"
          ? t("Add Interactive Diagram", "Thêm Sơ đồ tương tác")
          : contentKind === "QUIZ"
            ? t("Add Quiz to milestone", "Thêm Quiz vào mốc")
            : t("Add Practice to milestone", "Thêm bài thực hành vào mốc");

  const selectKind = (kind: "LESSON" | "DIAGRAM" | "QUIZ" | "PRACTICE") => {
    setShowRepositoryPicker(kind === "DIAGRAM" || kind === "PRACTICE");
    if (kind === "LESSON") {
      setLessonMode("library");
      onChange({ ...emptyDraft(), type: "THEORY", lessonKind: "THEORY" });
    } else if (kind === "DIAGRAM") {
      onChange({ ...emptyDraft(), type: "STATIC_LAB", lessonKind: "ARCHITECTURE" });
    } else if (kind === "QUIZ") {
      setQuizMode("library");
      onChange({ ...emptyDraft(), type: "QUIZ" });
    } else {
      onChange({ ...emptyDraft(), type: "RUNTIME_LAB" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="flex h-[min(94svh,64rem)] w-[min(96vw,88rem)] max-w-none flex-col overflow-hidden p-0">
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
          <DialogHeader className="border-b px-6 py-5">
            <DialogTitle>
              {mode === "edit"
                ? t("Update learning content", "Cập nhật nội dung học")
                : t("Add content to this milestone", "Thêm nội dung vào mốc")}
            </DialogTitle>
            <DialogDescription>
              {module
                ? `${t("Module", "Chương")} ${module.position} · ${module.title}`
                : t("Select content for this Module.", "Chọn nội dung cho Chương này.")}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 min-w-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto px-6 py-5">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">
                {t("Content type", "Loại nội dung")}
              </legend>
              <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                {(
                  [
                    ["LESSON", BookOpen, t("Lesson", "Bài đọc Lý thuyết")],
                    ["DIAGRAM", GitFork, t("Interactive Diagram", "Sơ đồ tương tác")],
                    ["QUIZ", HelpCircle, t("Quiz", "Trắc nghiệm (Quiz)")],
                    ["PRACTICE", Play, t("Studio Lab", "Studio Lab")],
                  ] as const
                ).map(([kind, Icon, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => selectKind(kind)}
                    className={`flex min-h-12 min-w-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                      contentKind === kind
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:border-primary/50 hover:bg-muted/40"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 whitespace-normal leading-tight">{label}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            {loading && (
              <div
                role="status"
                className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground"
              >
                {t("Loading available content…", "Đang tải nội dung có sẵn…")}
              </div>
            )}
            {loadError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {loadError}
              </div>
            )}

            {contentKind === "LESSON" && (
              <div className="space-y-4">
                <ComposerModeSwitch
                  value={lessonMode}
                  onChange={setLessonMode}
                  libraryLabel={t("Choose from Library", "Chọn từ Thư viện")}
                  createLabel={t("Write in Composer", "Soạn ngay tại đây")}
                />
                {lessonMode === "library" ? (
                  <>
                    <label className="block space-y-1.5 text-sm font-medium">
                      <span>{t("Select Lesson", "Chọn bài đọc từ thư viện")}</span>
                      <select
                        className="w-full rounded-md border bg-background px-3 py-2.5"
                        value={draft.theoryAssetId}
                        onChange={(event) => {
                          const asset = theoryAssets.find(
                            (entry) => entry.id === event.target.value,
                          );
                          onChange({
                            theoryAssetId: event.target.value,
                            lessonKind: "THEORY",
                            referenceVersionId: "",
                            referenceModelId: "",
                            title: asset?.title ?? draft.title,
                            body: asset?.body ?? draft.body,
                            description: asset
                              ? asset.body
                                  .replace(/[#*_`>\n]/g, " ")
                                  .trim()
                                  .slice(0, 160)
                              : draft.description,
                          });
                        }}
                      >
                        <option value="">
                          {t("Choose a Lesson…", "Chọn một bài đọc Lý thuyết…")}
                        </option>
                        {theoryAssets.map((asset) => (
                          <option key={asset.id} value={asset.id}>
                            {asset.title} · v{asset.version}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedTheory && <LessonPreview body={draft.body} t={t} />}
                  </>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    <label className="flex min-h-72 flex-col gap-1.5 text-sm font-medium">
                      <span>{t("Lesson body (Markdown)", "Nội dung bài học (Markdown)")}</span>
                      <Textarea
                        className="min-h-64 flex-1 resize-none font-mono text-sm leading-6"
                        maxLength={50000}
                        value={draft.body}
                        placeholder={t(
                          "Write or paste Markdown…",
                          "Nhập hoặc dán nội dung Markdown…",
                        )}
                        onChange={(event) =>
                          onChange({
                            theoryAssetId: "",
                            body: event.target.value,
                            lessonKind: "THEORY",
                          })
                        }
                      />
                    </label>
                    <LessonPreview body={draft.body} t={t} />
                  </div>
                )}
              </div>
            )}

            {contentKind === "DIAGRAM" && (
              <div className="space-y-4">
                <ComposerStep title={t("1. Source repository", "1. Repository nguồn")}>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t(
                      "Choose an analyzed repository or add one here. It stays available for this Class after you close the Composer.",
                      "Chọn repository đã phân tích hoặc thêm mới ngay tại đây. Repository sẽ vẫn dùng được cho cả Class sau khi đóng Composer.",
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowRepositoryPicker((open) => !open)}
                  >
                    <GitFork className="mr-1.5 size-3.5" aria-hidden="true" />
                    {showRepositoryPicker
                      ? t("Use prepared repository", "Dùng repository đã chuẩn bị")
                      : t("Add repository", "Thêm repository")}
                  </Button>
                  {showRepositoryPicker && (
                    <div className="rounded-xl border bg-muted/15 p-3">
                      <AssignmentSourcePicker
                        workspaceId={workspaceId}
                        title={t(
                          "Repository for Interactive Diagram",
                          "Repository cho Sơ đồ tương tác",
                        )}
                        usageContext="repository"
                        onChange={(modelId, pending) => {
                          if (!pending && modelId) onChange({ referenceModelId: modelId });
                        }}
                        onVersionChange={(version, pending) => {
                          if (!pending) onChange({ referenceModelId: version.modelId });
                        }}
                        onAnalysisComplete={(version) =>
                          onChange({
                            referenceModelId: version.modelId,
                            title: draft.title || "Interactive Diagram",
                          })
                        }
                      />
                    </div>
                  )}
                </ComposerStep>
                <ComposerStep title={t("2. Interactive model", "2. Mô hình tương tác")}>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>{t("Select prepared Repository", "Chọn Repository đã chuẩn bị")}</span>
                    <select
                      className="w-full rounded-md border bg-background px-3 py-2.5"
                      value={draft.referenceVersionId || selectedReference?.id || ""}
                      onChange={(event) => {
                        const version = referenceVersions.find(
                          (entry) => entry.id === event.target.value,
                        );
                        const model = version?.model;
                        onChange({
                          referenceVersionId: event.target.value,
                          referenceModelId: model?.id ?? "",
                          title: draft.title.trim() ? draft.title : (model?.label ?? ""),
                          description: draft.description.trim()
                            ? draft.description
                            : model
                              ? t(
                                  `Interactive C1–C3 architecture & dependency graph · revision ${model.revision}`,
                                  `Sơ đồ kiến trúc C1–C3 & đồ thị phụ thuộc · bản ${model.revision}`,
                                )
                              : "",
                        });
                      }}
                    >
                      <option value="">
                        {t("Choose a prepared repository…", "Chọn repository đã chuẩn bị…")}
                      </option>
                      {referenceVersions.map((version) => (
                        <option key={version.id} value={version.id}>
                          {version.model.label} · {t("Revision", "Revision")}{" "}
                          {version.model.revision}
                        </option>
                      ))}
                    </select>
                  </label>

                  {!loading && referenceVersions.length === 0 && (
                    <p
                      role="alert"
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
                    >
                      {t(
                        "No prepared C1–C3 model is available yet. Review a Reference Repository in Interactive Diagram Preview first.",
                        "Chưa có mô hình C1–C3 đã chuẩn bị. Hãy xem Repository tham chiếu ở phần Xem trước sơ đồ tương tác trước.",
                      )}
                    </p>
                  )}
                  {selectedReference && (
                    <div className="rounded-xl border bg-muted/20 p-3.5 text-xs text-muted-foreground">
                      {t(
                        `Interactive model ready: ${selectedReference.model.label} (${selectedReference.model.elements.length} elements, ${selectedReference.model.edges.length} links).`,
                        `Sẵn sàng sơ đồ tương tác: ${selectedReference.model.label} (${selectedReference.model.elements.length} thành phần, ${selectedReference.model.edges.length} kết nối).`,
                      )}
                    </div>
                  )}
                </ComposerStep>
              </div>
            )}

            {contentKind === "QUIZ" && (
              <div className="space-y-4">
                <ComposerModeSwitch
                  value={quizMode}
                  onChange={setQuizMode}
                  libraryLabel={t("Choose from Library", "Chọn từ Thư viện")}
                  createLabel={t("Create in Composer", "Tạo ngay tại đây")}
                />
                {quizMode === "library" ? (
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>{t("Select Quiz", "Chọn Quiz")}</span>
                    <select
                      className="w-full rounded-md border bg-background px-3 py-2.5"
                      value={draft.quizAssetId}
                      onChange={(event) => {
                        const asset = quizAssets.find((entry) => entry.id === event.target.value);
                        onChange({
                          quizAssetId: event.target.value,
                          title: asset?.title ?? draft.title,
                          description: asset?.description ?? draft.description,
                          passPercent: asset?.passPercent ?? draft.passPercent,
                          quizQuestions: asset?.questions ?? draft.quizQuestions,
                        });
                      }}
                    >
                      <option value="">{t("Choose a Quiz…", "Chọn một Quiz…")}</option>
                      {quizAssets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.title}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <InlineQuizComposer draft={draft} onChange={onChange} t={t} />
                )}
                {draft.assignmentId && !draft.quizAssetId && (
                  <p className="rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
                    {t(
                      "This Quiz uses the questions published for its linked Lab module. You can update its display title or required setting directly.",
                      "Bài Quiz này dùng bộ câu hỏi đã xuất bản theo Lab của chương. Bạn có thể cập nhật tên hiển thị hoặc tùy chọn bắt buộc.",
                    )}
                  </p>
                )}
                {selectedQuiz && (
                  <div className="grid gap-3 rounded-xl border bg-muted/20 p-4 sm:grid-cols-2">
                    <p className="text-sm">
                      <strong>{t("Questions", "Số câu hỏi")}:</strong>{" "}
                      {selectedQuiz.questions.length}
                    </p>
                    <p className="text-sm">
                      <strong>{t("Pass percentage", "Điểm đạt")}:</strong>{" "}
                      {selectedQuiz.passPercent}%
                    </p>
                  </div>
                )}
              </div>
            )}

            {contentKind === "PRACTICE" && (
              <div className="space-y-4">
                <ComposerStep title={t("1. Source repository", "1. Repository nguồn")}>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t(
                      "Select or add the repository that this Studio Lab will use. Existing Labs keep their own Studio configuration.",
                      "Chọn hoặc thêm repository mà Studio Lab sẽ dùng. Lab có sẵn vẫn giữ cấu hình Studio riêng.",
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowRepositoryPicker((open) => !open)}
                  >
                    <GitFork className="mr-1.5 size-3.5" aria-hidden="true" />
                    {showRepositoryPicker
                      ? t("Use prepared repository", "Dùng repository đã chuẩn bị")
                      : t("Add repository", "Thêm repository")}
                  </Button>
                  {showRepositoryPicker && (
                    <div className="rounded-xl border bg-muted/15 p-3">
                      <AssignmentSourcePicker
                        workspaceId={workspaceId}
                        title={t("Repository for Studio Live", "Repository cho Studio Live")}
                        usageContext="lab"
                        onChange={(modelId, pending) => {
                          if (!pending && modelId) onChange({ referenceModelId: modelId });
                        }}
                        onVersionChange={(version, pending) => {
                          if (!pending) onChange({ referenceModelId: version.modelId });
                        }}
                        onAnalysisComplete={(version) =>
                          onChange({ referenceModelId: version.modelId })
                        }
                      />
                    </div>
                  )}
                </ComposerStep>
                <ComposerStep title={t("2. Studio Lab", "2. Studio Lab")}>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>{t("Select Studio Lab", "Chọn Studio Lab")}</span>
                    <select
                      className="w-full rounded-md border bg-background px-3 py-2.5"
                      value={draft.assignmentId}
                      onChange={(event) => {
                        const lab = studioLabs.find((entry) => entry.id === event.target.value);
                        onChange({
                          assignmentId: event.target.value,
                          title: lab?.title ?? "",
                          referenceModelId: lab?.referenceSource?.modelId ?? draft.referenceModelId,
                          description:
                            lab?.instructions
                              ?.split("\n")[0]
                              ?.replace(/^#+\s*/, "")
                              .slice(0, 160) ?? "",
                        });
                      }}
                    >
                      <option value="">
                        {t("Choose a Runtime/Studio Lab…", "Chọn Lab có Runtime/Studio…")}
                      </option>
                      {studioLabs.map((lab) => (
                        <option key={lab.id} value={lab.id}>
                          {lab.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!loading && studioLabs.length === 0 && (
                    <p
                      role="alert"
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
                    >
                      {t(
                        "No Runtime/Studio Lab is ready. Configure Studio Live first.",
                        "Chưa có Lab Runtime/Studio. Hãy cấu hình Studio Live trước.",
                      )}
                    </p>
                  )}
                  {selectedLab && (
                    <p className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">
                      {t(
                        "The student mission and completion criteria are managed in MAVIS Studio.",
                        "Nhiệm vụ sinh viên và tiêu chí hoàn thành được quản lý trong MAVIS Studio.",
                      )}
                    </p>
                  )}
                </ComposerStep>
              </div>
            )}

            <label className="block space-y-1 text-sm font-medium">
              <span>{t("Display title", "Tên hiển thị")}</span>
              <Input
                required
                maxLength={255}
                value={draft.title}
                onChange={(event) => onChange({ title: event.target.value })}
              />
            </label>
            {contentKind === "PRACTICE" && (
              <label className="block space-y-1 text-sm font-medium">
                <span>{t("Due date (optional)", "Hạn nộp (tùy chọn)")}</span>
                <DateTimePicker
                  value={draft.dueAt}
                  onValueChange={(dueAt) => onChange({ dueAt })}
                />
              </label>
            )}
            <label className="block space-y-1 text-sm font-medium">
              <span>{t("Short description (optional)", "Mô tả ngắn (tùy chọn)")}</span>
              <Input
                value={draft.description}
                onChange={(event) => onChange({ description: event.target.value })}
              />
            </label>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={draft.required}
                onChange={(event) => onChange({ required: event.target.checked })}
              />
              {t("Required learning item", "Nội dung học bắt buộc")}
            </label>

            {submitError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {submitError}
              </div>
            )}
          </div>

          <DialogFooter className="border-t px-6 py-4">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t("Cancel", "Hủy")}
            </Button>
            <Button disabled={saving || loading}>
              {saving
                ? mode === "edit"
                  ? t("Saving…", "Đang lưu…")
                  : t("Adding…", "Đang thêm…")
                : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
  const isArrangeStep = params?.get("flowStep") === "arrange";
  const course = useCourseAuthoring(workspaceId);
  const activateCourse = useApiMutation("updateWorkspace");
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) },
  );

  const [outlineQuery, setOutlineQuery] = useState("");
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});

  const [showAddModule, setShowAddModule] = useState(false);
  const [moduleTitle, setModuleTitle] = useState("");
  const [moduleDescription, setModuleDescription] = useState("");

  const [editingModule, setEditingModule] = useState<Module | null>(null);
  const [editModuleTitle, setEditModuleTitle] = useState("");
  const [editModuleDescription, setEditModuleDescription] = useState("");

  const [addingItemModuleId, setAddingItemModuleId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({});
  const [addContentError, setAddContentError] = useState<string | null>(null);
  const [editContentError, setEditContentError] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<{
    moduleId: string;
    itemId: string;
    draft: ItemDraft;
  } | null>(null);
  const [publishIssues, setPublishIssues] = useState<string[]>([]);
  const [publishErrorOpen, setPublishErrorOpen] = useState(false);
  const referenceVersions = useApiQuery(
    "referenceVersions",
    { workspaceId },
    { enabled: Boolean(workspaceId && (addingItemModuleId || editingItem)) },
  );

  const theoryAssets = useQuery({
    queryKey: ["api", "theory-assets", workspaceId],
    queryFn: ({ signal }) =>
      api<TheoryAssetRow[]>(`workspaces/${workspaceId}/theory-assets`, { signal }),
    enabled: Boolean(workspaceId && (addingItemModuleId || editingItem)),
    retry: false,
  });
  const quizAssets = useQuery({
    queryKey: ["api", "quiz-assets", workspaceId],
    queryFn: ({ signal }) =>
      api<QuizAssetRow[]>(`workspaces/${workspaceId}/quiz-assets`, { signal }),
    enabled: Boolean(workspaceId && (addingItemModuleId || editingItem)),
    retry: false,
  });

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
    drawerOpen || showAddModule || editingModule || addingItemModuleId || editingItem,
  );
  useEffect(() => {
    if (!anyDrawerStateOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowAddModule(false);
        setEditingModule(null);
        setAddingItemModuleId(null);
        setEditingItem(null);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyDrawerStateOpen]);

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
  }, [intent, isDraft, modules, t]);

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

  const normalizedQuery = outlineQuery.trim().toLowerCase();
  const filteredModules = useMemo(() => {
    if (!normalizedQuery) {
      return modules.map((mod) => ({
        module: mod,
        visibleItems: mod.items.filter((item) => item.type !== "ESSAY"),
      }));
    }
    return modules
      .map((mod) => {
        const allVisible = mod.items.filter((item) => item.type !== "ESSAY");
        const moduleMatches =
          mod.title.toLowerCase().includes(normalizedQuery) ||
          (mod.description?.toLowerCase().includes(normalizedQuery) ?? false);
        if (moduleMatches) return { module: mod, visibleItems: allVisible };
        const matchedItems = allVisible.filter((item) => {
          const linked = item.assignmentId
            ? assignmentRows.find((a) => a.id === item.assignmentId)
            : undefined;
          return (
            item.title.toLowerCase().includes(normalizedQuery) ||
            (linked?.title.toLowerCase().includes(normalizedQuery) ?? false)
          );
        });
        return { module: mod, visibleItems: matchedItems };
      })
      .filter(({ module, visibleItems }) => {
        const moduleMatches =
          module.title.toLowerCase().includes(normalizedQuery) ||
          (module.description?.toLowerCase().includes(normalizedQuery) ?? false);
        return moduleMatches || visibleItems.length > 0;
      });
  }, [modules, normalizedQuery, assignmentRows]);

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
    isDraft &&
    isArrangeStep &&
    workspaceName &&
    data?.modules.some((module) => module.items.length > 0),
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
    setAddingItemModuleId(null);
    setEditingItem(null);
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

  const openAddItem = (moduleId: string) => {
    clearRightEditors();
    setDrafts((current) => ({ ...current, [moduleId]: emptyDraft() }));
    setAddContentError(null);
    course.addItem.reset();
    setAddingItemModuleId(moduleId);
    setCollapsedModules((prev) => ({ ...prev, [moduleId]: false }));
    setDrawerOpen(false);
  };

  const openEditItem = (moduleId: string, item: Item) => {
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
                    if (typeof entry === "string") return entry;
                    if (entry && typeof entry === "object" && "message" in entry) {
                      return String((entry as { message: unknown }).message);
                    }
                    return "";
                  })
                  .filter(Boolean) as string[])
              : [];
          const message = getLocalizedErrorMessage(cause, locale);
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
    if (!isDraft || normalizedQuery || !over || active.id === over.id) return;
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

  const addItem = (moduleId: string, event: React.FormEvent) => {
    event.preventDefault();
    const draft = draftFor(moduleId);
    setAddContentError(null);
    if (!draft.title.trim()) {
      setAddContentError(t("Enter a display title.", "Hãy nhập tên hiển thị."));
      return;
    }
    if (draft.type === "THEORY" && !draft.theoryAssetId && !draft.body.trim()) {
      setAddContentError(
        t("Select a Lesson or write its content.", "Hãy chọn bài học hoặc soạn nội dung."),
      );
      return;
    }
    if (draft.type === "STATIC_LAB" && !draft.referenceModelId && !draft.assignmentId) {
      setAddContentError(
        t("Select an analyzed Repository version.", "Hãy chọn phiên bản Repository đã phân tích."),
      );
      return;
    }
    if (
      draft.type === "QUIZ" &&
      !draft.quizAssetId &&
      !draft.assignmentId &&
      draft.quizQuestions.length < 1
    ) {
      setAddContentError(t("Select a Quiz from the library.", "Hãy chọn Quiz từ thư viện."));
      return;
    }
    if (draft.type === "RUNTIME_LAB" && !draft.assignmentId) {
      setAddContentError(t("Select a Runtime/Studio Lab.", "Hãy chọn Lab có Runtime/Studio."));
      return;
    }
    if (!draftValid(draft)) {
      setAddContentError(
        t("Complete all required content fields.", "Hãy hoàn thành các trường nội dung bắt buộc."),
      );
      return;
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
      type: draft.type,
      title: draft.title.trim(),
      required: draft.required,
      content: contentFromDraft(draft),
    };
    if (draft.description.trim()) body.description = draft.description.trim();
    // The selector for new Interactive Diagrams is repository-only. Preserve a
    // pre-existing Lab relation when editing an older item so its student Lab
    // and submission flow are not disconnected by an unrelated title/content edit.
    if (draft.assignmentId) body.assignmentId = draft.assignmentId;
    course.addItem.mutate(body, {
      onSuccess: () => {
        setDrafts((current) => ({ ...current, [moduleId]: emptyDraft() }));
        setAddingItemModuleId(null);
        setAddContentError(null);
        const label =
          draft.type === "THEORY" ? "Lesson" : draft.type === "QUIZ" ? "Quiz" : "Practice";
        toast.success(t(`${label} added to the milestone.`, `Đã thêm ${label} vào mốc.`));
      },
      onError: (cause) => {
        const message = getLocalizedErrorMessage(cause, locale);
        setAddContentError(message);
        toast.error(message);
      },
    });
  };

  const saveItem = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingItem) return;
    const draft = editingItem.draft;
    setEditContentError(null);
    if (!draft.title.trim()) {
      setEditContentError(t("Enter a display title.", "Hãy nhập tên hiển thị."));
      return;
    }
    if (draft.type === "THEORY" && !draft.body.trim() && !draft.theoryAssetId) {
      setEditContentError(
        t(
          "Select a Lesson from the library or enter lesson content.",
          "Hãy chọn bài học từ thư viện hoặc nhập nội dung bài đọc.",
        ),
      );
      return;
    }
    if (draft.type === "STATIC_LAB" && !draft.referenceModelId && !draft.assignmentId) {
      setEditContentError(
        t("Select an analyzed Repository version.", "Hãy chọn phiên bản Repository đã phân tích."),
      );
      return;
    }
    if (
      draft.type === "QUIZ" &&
      !draft.quizAssetId &&
      !draft.assignmentId &&
      draft.quizQuestions.length < 1
    ) {
      setEditContentError(t("Select a Quiz from the library.", "Hãy chọn Quiz từ thư viện."));
      return;
    }
    if (draft.type === "RUNTIME_LAB" && !draft.assignmentId) {
      setEditContentError(t("Select a Runtime/Studio Lab.", "Hãy chọn Lab có Runtime/Studio."));
      return;
    }
    if (!draftValid(draft)) {
      setEditContentError(
        t("Complete all required content fields.", "Hãy hoàn thành các trường nội dung bắt buộc."),
      );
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
        const message = getLocalizedErrorMessage(cause, locale);
        setEditContentError(message);
        toast.error(message);
      },
    });
  };

  const addingItemModule = addingItemModuleId
    ? (modules.find((mod) => mod.id === addingItemModuleId) ?? null)
    : null;
  const editingItemModule = editingItem
    ? (modules.find((mod) => mod.id === editingItem.moduleId) ?? null)
    : null;
  const contentLibraryError =
    theoryAssets.isError || quizAssets.isError || assignments.isError || referenceVersions.isError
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
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-card px-5 py-3.5 dark:border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h2 id="course-builder-title" className="text-base font-bold text-foreground">
            {t("Course", "Khóa học")}
          </h2>
        </div>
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
        <div className="min-w-0 bg-muted/10">
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-2 border-b bg-card/80 px-4 py-2.5">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label={t("Filter modules or labs", "Tìm chương hoặc bài Lab")}
                  placeholder={t("Filter modules or labs…", "Tìm chương hoặc bài Lab…")}
                  value={outlineQuery}
                  onChange={(event) => setOutlineQuery(event.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-card pr-7 pl-8 text-[13px] text-foreground placeholder:text-foreground/50 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-border"
                />
                {outlineQuery && (
                  <button
                    type="button"
                    onClick={() => setOutlineQuery("")}
                    aria-label={t("Clear filter", "Xóa bộ lọc")}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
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
              ) : filteredModules.length === 0 ? (
                <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                  <p>
                    {t(
                      "No matching modules or Labs.",
                      "Không tìm thấy chương hoặc bài Lab phù hợp.",
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="mt-2 h-7 text-xs"
                    onClick={() => setOutlineQuery("")}
                  >
                    {t("Clear filter", "Xóa bộ lọc")}
                  </Button>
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
                        const isCollapsed =
                          Boolean(collapsedModules[module.id]) && !normalizedQuery;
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
                            disabled={
                              !isDraft || !canCreateModules || busy || Boolean(normalizedQuery)
                            }
                            dragLabel={t("Drag to reorder", "Kéo để sắp xếp")}
                          >
                            {(dragHandle) => (
                              <div
                                className={`overflow-hidden rounded-xl border bg-card shadow-2xs transition-colors ${
                                  isModuleEditing
                                    ? "border-primary ring-1 ring-primary/25"
                                    : "border-slate-300/90 dark:border-border"
                                }`}
                              >
                                <div className="flex items-center gap-2 px-4 py-3.5">
                                  <span
                                    className="touch-none cursor-grab rounded-md p-1 text-muted-foreground active:cursor-grabbing"
                                    title={t("Drag to reorder", "Kéo để sắp xếp")}
                                    aria-hidden="true"
                                  >
                                    <GripVertical className="size-4" />
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCollapsedModules((prev) => ({
                                        ...prev,
                                        [module.id]: !prev[module.id],
                                      }))
                                    }
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onKeyDown={(event) => event.stopPropagation()}
                                    aria-expanded={!isCollapsed}
                                    title={
                                      prereqTitle
                                        ? `${t("Prerequisite", "Tiên quyết")}: ${prereqTitle}`
                                        : undefined
                                    }
                                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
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
                                          if (
                                            window.confirm(
                                              t(
                                                `Delete module "${module.title}" and all its items?`,
                                                `Xóa chương "${module.title}" và toàn bộ nội dung bên trong?`,
                                              ),
                                            )
                                          ) {
                                            course.deleteModule.mutate({ moduleId: module.id });
                                          }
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

                                            return (
                                              <SortableListItem
                                                key={item.id}
                                                id={itemSortableId(module.id, item.id)}
                                                activationArea="container"
                                                disabled={
                                                  !isDraft ||
                                                  !canCreateModules ||
                                                  busy ||
                                                  Boolean(normalizedQuery)
                                                }
                                                dragLabel={t("Drag to reorder", "Kéo để sắp xếp")}
                                              >
                                                {(dragHandle) => (
                                                  <div
                                                    className={`group flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                                                      isInspected
                                                        ? "border-l-[3px] border-l-primary bg-[#EEF4FF] pl-[13px] dark:bg-primary/12"
                                                        : "hover:bg-slate-50 dark:hover:bg-muted/35"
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
                                                      <span
                                                        className={`block min-w-0 text-sm font-semibold leading-snug ${
                                                          isInspected
                                                            ? "text-primary"
                                                            : "text-foreground group-hover:text-primary"
                                                        }`}
                                                      >
                                                        {item.title}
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
                                                        <button
                                                          type="button"
                                                          disabled={busy}
                                                          onClick={() => {
                                                            if (
                                                              window.confirm(
                                                                t(
                                                                  "Remove this item from the class list? It will remain available in its Library.",
                                                                  "Gỡ nội dung này khỏi danh sách lớp? Nội dung vẫn còn trong Thư viện.",
                                                                ),
                                                              )
                                                            ) {
                                                              course.deleteItem.mutate({
                                                                moduleId: module.id,
                                                                itemId: item.id,
                                                              });
                                                            }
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
                                      <div className="border-t p-2.5">
                                        <button
                                          type="button"
                                          onClick={() => openAddItem(module.id)}
                                          className="flex w-full items-center gap-3 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-left text-sm font-semibold text-primary transition-colors hover:border-primary/60 hover:bg-primary/5 dark:border-border"
                                        >
                                          <span className="grid size-7 shrink-0 place-items-center rounded-md border border-dashed border-current">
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
              {isDraft && canCreateModules && !normalizedQuery && (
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
                  <form onSubmit={addModule} className="flex min-h-0 flex-1 flex-col">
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
                        <span>{t("Module title", "Tên chương")}</span>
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
                        <span>{t("Module description", "Mô tả chương")}</span>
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
                        <span>{t("Module title", "Tên chương")}</span>
                        <Input
                          required
                          maxLength={255}
                          value={editModuleTitle}
                          onChange={(event) => setEditModuleTitle(event.target.value)}
                        />
                      </label>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Module description", "Mô tả chương")}</span>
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
                          {isDraft && (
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
            setAddContentError(null);
            course.addItem.reset();
          }
        }}
        workspaceId={workspaceId}
        module={addingItemModule}
        draft={addingItemModule ? draftFor(addingItemModule.id) : emptyDraft()}
        onChange={(patch) => {
          if (addingItemModule) {
            updateDraft(addingItemModule.id, patch);
            setAddContentError(null);
          }
        }}
        theoryAssets={theoryAssets.data ?? []}
        quizAssets={quizAssets.data ?? []}
        referenceVersions={(referenceVersions.data ?? []) as ReferenceVersionRow[]}
        assignments={assignmentRows}
        loading={
          theoryAssets.isPending ||
          quizAssets.isPending ||
          assignments.isPending ||
          referenceVersions.isPending
        }
        loadError={contentLibraryError}
        submitError={addContentError}
        saving={course.addItem.isPending}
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
        module={editingItemModule}
        draft={editingItem?.draft ?? emptyDraft()}
        onChange={(patch) => {
          setEditingItem((current) =>
            current ? { ...current, draft: { ...current.draft, ...patch } } : current,
          );
          setEditContentError(null);
        }}
        theoryAssets={theoryAssets.data ?? []}
        quizAssets={quizAssets.data ?? []}
        referenceVersions={(referenceVersions.data ?? []) as ReferenceVersionRow[]}
        assignments={assignmentRows}
        loading={
          theoryAssets.isPending ||
          quizAssets.isPending ||
          assignments.isPending ||
          referenceVersions.isPending
        }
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
              {t("Published · Read-only", "Đã xuất bản · Chỉ đọc")}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
