"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  ExternalLink,
  FileText,
  GitFork,
  HelpCircle,
  Loader2,
  Lock,
  Pencil,
  Play,
  Plus,
  Save,
  Send,
  Search,
  Settings2,
  Trash2,
  TriangleAlert,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { api } from "@/lib/mainflow-api";
import { AssignmentSourcePicker } from "@/features/assignments/source-picker";
import { useCourseAuthoring, useCourseSetup } from "@/features/workspaces/course-access";
import { labTierMeta, resolveLabTier } from "@/features/assignments/requirements";
import {
  ArchitectureItemDialog,
  CONTENT_MENU_OPTIONS,
  LabItemDialog,
  QuizItemDialog,
  TheoryItemDialog,
  defaultInlineQuestion,
  type AssignmentRow,
  type ContentDialogKind,
  type InlineQuizQuestion,
  type ItemDraft,
  type QuizAssetRow,
  type ReferenceVersionRow,
  type TheoryAssetRow,
} from "./dialogs/course-item-dialogs";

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
    en: "Theory Only Lab",
    vi: "Lab chỉ Lý thuyết",
    shortEn: "Theory Only",
    shortVi: "Chỉ Lý thuyết",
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
    en: "Theory + Quiz + Studio Lab",
    vi: "Lab Lý thuyết + Quiz + Studio",
    shortEn: "Full Studio",
    shortVi: "Có cả Studio",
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

function emptyDraftForKind(kind: ContentDialogKind): ItemDraft {
  if (kind === "lesson-arch") {
    return { ...emptyDraft(), sourceMode: "existing", type: "THEORY", lessonKind: "ARCHITECTURE" };
  }
  if (kind === "quiz") {
    return { ...emptyDraft(), sourceMode: "create", type: "QUIZ" };
  }
  if (kind === "lab") {
    return { ...emptyDraft(), sourceMode: "create", type: "RUNTIME_LAB", labKind: "STUDIO" };
  }
  return { ...emptyDraft(), sourceMode: "create", type: "THEORY", lessonKind: "THEORY" };
}

function resolveDialogKindForDraft(draft: ItemDraft): ContentDialogKind {
  if (draft.type === "THEORY") {
    return draft.lessonKind === "ARCHITECTURE" ? "lesson-arch" : "lesson-theory";
  }
  if (draft.type === "QUIZ") return "quiz";
  return "lab";
}

function AddContentMenu({
  disabled,
  onPick,
  t,
  triggerClassName,
}: {
  disabled?: boolean;
  onPick: (kind: ContentDialogKind) => void;
  t: (en: string, vi: string) => string;
  triggerClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          className={
            triggerClassName ?? "h-8 bg-background text-[13px] font-semibold"
          }
        >
          <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
          {t("Add content", "Thêm nội dung")}
          <ChevronDown className="ml-1.5 size-3.5 opacity-70" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 p-1.5">
        {CONTENT_MENU_OPTIONS.map(({ kind, Icon, iconColor, enTitle, viTitle, enDesc, viDesc }) => (
          <DropdownMenuItem
            key={kind}
            onSelect={() => onPick(kind)}
            className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2"
          >
            <Icon className={`mt-0.5 size-4 shrink-0 ${iconColor}`} aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[13px] font-semibold leading-tight text-foreground">
                {t(enTitle, viTitle)}
              </p>
              <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                {t(enDesc, viDesc)}
              </p>
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const emptyDraft = (): ItemDraft => ({
  sourceMode: "create",
  type: "THEORY",
  title: "",
  description: "",
  body: "",
  prompt: "",
  rubric: "",
  quizQuestions: [defaultInlineQuestion()],
  passPercent: 70,
  assignmentId: "",
  labInstructions: "",
  labKind: "STUDIO",
  estimatedMinutes: "",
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
  const mins = Number.parseInt(draft.estimatedMinutes, 10);
  const meta = Number.isFinite(mins) && mins > 0 && mins <= 600 ? { estimatedMinutes: mins } : {};
  if (draft.type === "THEORY")
    return {
      ...meta,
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
    return { ...meta, prompt: draft.prompt.trim(), rubric: parseRubric(draft.rubric) };
  if (draft.type === "QUIZ")
    return {
      ...meta,
      quizAssetId: draft.quizAssetId,
      passPercent: draft.passPercent,
      questions: draft.quizQuestions,
    };
  const parsedDue = draft.dueAt ? new Date(draft.dueAt) : null;
  return {
    ...meta,
    dueAt:
      parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue.toISOString() : null,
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
    sourceMode: "existing",
    type: item.type,
    title: item.title,
    description: item.description ?? "",
    body: typeof content["body"] === "string" ? content["body"] : "",
    prompt: typeof content["prompt"] === "string" ? content["prompt"] : "",
    rubric: rubricText(content["rubric"]),
    quizQuestions: Array.isArray(content["questions"])
      ? (content["questions"] as InlineQuizQuestion[])
      : [],
    passPercent:
      typeof content["passPercent"] === "number" ? Number(content["passPercent"]) : 70,
    assignmentId: item.assignmentId ?? "",
    labInstructions: "",
    labKind: item.type === "RUNTIME_LAB" ? "STUDIO" : "STATIC",
    estimatedMinutes:
      typeof content["estimatedMinutes"] === "number" && content["estimatedMinutes"] > 0
        ? String(content["estimatedMinutes"])
        : "",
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
  if (
    draft.type === "THEORY" &&
    (!draft.body.trim() ||
      (draft.lessonKind === "THEORY" ? !draft.theoryAssetId : !draft.referenceModelId))
  ) {
    return false;
  }
  if (draft.type === "ESSAY" && !draft.prompt.trim()) return false;
  if (
    draft.type === "QUIZ" &&
    (!draft.quizAssetId ||
      draft.quizQuestions.length < 1 ||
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
      }))
  ) {
    return false;
  }
  if (
    ["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(draft.type) &&
    !draft.assignmentId
  ) {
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

function itemEstimatedMinutes(item: Item): number | null {
  const raw = item.content?.["estimatedMinutes"];
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

function itemBadgeMeta(
  item: Item,
  resolvedType: ItemType,
  t: (en: string, vi: string) => string,
) {
  const isArchitecture =
    item.type === "THEORY" && item.content?.["lessonKind"] === "ARCHITECTURE";
  if (item.type === "THEORY") {
    return isArchitecture
      ? {
          Icon: GitFork,
          tone: "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
          borderClass: "border-l-indigo-600",
          label: t("C1–C3 Diagram", "Sơ đồ C1–C3"),
          metaText: t("Static C1–C3 Diagrams", "Sơ đồ tĩnh C1–C3"),
        }
      : {
          Icon: BookOpen,
          tone: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
          borderClass: "border-l-blue-600",
          label: t("Lesson", "Lý thuyết"),
          metaText: t("Theory reading", "Bài đọc lý thuyết"),
        };
  }
  if (item.type === "QUIZ") {
    const questions = Array.isArray(item.content?.["questions"])
      ? item.content["questions"].length
      : 0;
    const passPercent =
      typeof item.content?.["passPercent"] === "number"
        ? Number(item.content["passPercent"])
        : 70;
    return {
      Icon: HelpCircle,
      tone: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      borderClass: "border-l-amber-500",
      label: "Quiz",
      metaText:
        questions > 0
          ? t(
              `Quiz · ${questions} questions · Pass ${passPercent}%`,
              `Trắc nghiệm · ${questions} câu · Đạt ${passPercent}%`,
            )
          : t(`Quiz · Pass ${passPercent}%`, `Trắc nghiệm · Đạt ${passPercent}%`),
    };
  }
  const isStudio = resolvedType === "RUNTIME_LAB";
  return {
    Icon: Play,
    tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    borderClass: "border-l-emerald-600",
    label: isStudio ? "Studio Lab" : "Lab",
    metaText: isStudio
      ? t("MAVIS Studio Lab (Docker 3D)", "MAVIS Studio Lab (Docker 3D)")
      : t("Static analysis Lab", "Lab phân tích tĩnh"),
  };
}

function collectPublishIssues(
  modules: Module[],
  assignments: AssignmentRow[],
  t: (en: string, vi: string) => string,
): string[] {
  if (modules.length === 0) {
    return [t("Add at least one Module before publishing.", "Hãy thêm ít nhất một học phần trước khi công bố.")];
  }
  const issues: string[] = [];
  for (const module of modules) {
    const moduleLabel = `${t("Module", "Học phần")} ${module.position} · ${module.title}`;
    if (module.items.length === 0) {
      issues.push(
        t(
          `${moduleLabel} has no learning content. Add a Lesson, Quiz, or Practice, or remove this Module.`,
          `${moduleLabel} chưa có nội dung học. Hãy thêm Lesson, Quiz hoặc Practice, hoặc xóa học phần này.`,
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
        issues.push(t(`${itemLabel} is missing Theory content.`, `${itemLabel} chưa có nội dung Theory.`));
      }
      if (item.type === "QUIZ" && !item.assignmentId) {
        const questions = item.content?.["questions"];
        if (!Array.isArray(questions) || questions.length === 0) {
          issues.push(t(`${itemLabel} has no Quiz questions.`, `${itemLabel} chưa có câu hỏi Quiz.`));
        }
      }
      if (["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type)) {
        const linked = item.assignmentId
          ? assignments.find((assignment) => assignment.id === item.assignmentId)
          : undefined;
        if (!linked) {
          issues.push(
            t(
              `${itemLabel} is not linked to an available Lab in this class.`,
              `${itemLabel} chưa liên kết với Lab khả dụng trong lớp này.`,
            ),
          );
        } else if (item.type === "RUNTIME_LAB" && !linked.requireRuntimeTrace) {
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

function sanitizeInlineQuestions(
  questions: InlineQuizQuestion[],
): { sanitized: InlineQuizQuestion[]; error: string | null } {
  const sanitized: InlineQuizQuestion[] = [];
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i]!;
    const prompt = q.prompt.trim();
    if (!prompt) {
      return { sanitized: [], error: `Câu ${i + 1} chưa nhập nội dung câu hỏi.` };
    }
    const indexMap = new Map<number, number>();
    const cleanedOptions: string[] = [];
    q.options.forEach((opt, origIdx) => {
      const trimmed = opt.trim();
      if (trimmed) {
        indexMap.set(origIdx, cleanedOptions.length);
        cleanedOptions.push(trimmed);
      }
    });
    if (cleanedOptions.length < 2) {
      return {
        sanitized: [],
        error: `Câu ${i + 1} cần tối thiểu 2 đáp án không trống.`,
      };
    }
    const mappedCorrect = indexMap.get(q.correctOption);
    if (mappedCorrect === undefined) {
      return {
        sanitized: [],
        error: `Câu ${i + 1}: Đáp án được chọn đang bị bỏ trống.`,
      };
    }
    sanitized.push({
      prompt,
      options: cleanedOptions,
      correctOption: mappedCorrect,
      explanation: (q.explanation ?? "").trim(),
      points: typeof q.points === "number" && q.points > 0 ? q.points : 1,
    });
  }
  return { sanitized, error: null };
}

export function CourseBuilder({
  workspaceId,
  workspaceName,
  canCreateModules = true,
}: {
  workspaceId: string;
  workspaceName?: string;
  canCreateModules?: boolean;
}) {
  const { t } = useLocale();
  const params = useSearchParams();
  const intent = params?.get("intent") ?? null;
  const isPublishStep = params?.get("flowStep") === "publish";
  const cache = useQueryClient();
  const course = useCourseAuthoring(workspaceId);
  const setup = useCourseSetup(workspaceId);
  const publishReference = useApiMutation("publishReference");
  const createAssignment = useApiMutation("createAssignment");
  const updateAssignment = useApiMutation("updateAssignment");
  const activateCourse = useApiMutation("updateWorkspace");
  const [creatingInline, setCreatingInline] = useState(false);
  const [savingInlineEdit, setSavingInlineEdit] = useState(false);
  const [repoModalOpen, setRepoModalOpen] = useState(false);
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) },
  );

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [showCourseInfo, setShowCourseInfo] = useState(false);

  const [outlineQuery, setOutlineQuery] = useState("");
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});

  const [showAddModule, setShowAddModule] = useState(false);
  const [moduleTitle, setModuleTitle] = useState("");
  const [moduleDescription, setModuleDescription] = useState("");
  const [modulePrerequisite, setModulePrerequisite] = useState("");

  const [editingModule, setEditingModule] = useState<Module | null>(null);
  const [editModuleTitle, setEditModuleTitle] = useState("");
  const [editModuleDescription, setEditModuleDescription] = useState("");
  const [editModulePrerequisite, setEditModulePrerequisite] = useState("");
  const [returnModuleId, setReturnModuleId] = useState<string | null>(null);

  const [addingItem, setAddingItem] = useState<{ moduleId: string; kind: ContentDialogKind } | null>(null);
  const addingItemModuleId = addingItem?.moduleId ?? null;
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
    { enabled: Boolean(workspaceId) },
  );

  const theoryAssets = useQuery({
    queryKey: ["api", "theory-assets", workspaceId],
    queryFn: ({ signal }) =>
      api<TheoryAssetRow[]>(`workspaces/${workspaceId}/theory-assets`, { signal }),
    enabled: Boolean(workspaceId),
    retry: false,
  });
  const quizAssets = useQuery({
    queryKey: ["api", "quiz-assets", workspaceId],
    queryFn: ({ signal }) =>
      api<QuizAssetRow[]>(`workspaces/${workspaceId}/quiz-assets`, { signal }),
    enabled: Boolean(workspaceId),
    retry: false,
  });

  const [selectedItem, setSelectedItem] = useState<{ moduleId: string; itemId: string } | null>(
    null,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);

  const inspectorRef = useRef<HTMLElement>(null);
  const inspectorBodyRef = useRef<HTMLDivElement>(null);
  const intentHandledRef = useRef(false);

  useEffect(() => {
    setTitle(course.data ? (course.data.title ?? "") : (workspaceName || ""));
    setDescription(course.data?.description ?? "");
  }, [course.data, course.data?.id, course.data?.title, course.data?.description, workspaceName]);

  useEffect(() => {
    setPublishIssues([]);
    setPublishErrorOpen(false);
  }, [course.data?.draftRevision]);

  const isArchivedCourse = course.data?.status === "ARCHIVED";
  const canAuthorDraft = canCreateModules && !isArchivedCourse;
  const isDraft = canAuthorDraft;

  useEffect(() => {
    if (isArchivedCourse) {
      setShowAddModule(false);
      setEditingModule(null);
      setAddingItem(null);
      setEditingItem(null);
    }
  }, [isArchivedCourse]);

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
        setAddingItem(null);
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
      setAddingItem({ moduleId, kind: "quiz" });
      setCollapsedModules((current) => ({ ...current, [moduleId]: false }));
      setDrawerOpen(true);
      intentHandledRef.current = true;
    }
  }, [intent, isDraft, modules, t]);

  const resolveBuilderItemType = (item: Item): ItemType => {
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
  const builderStats = useMemo(() => {
    let lessons = 0;
    let quizzes = 0;
    let labs = 0;
    for (const mod of modules) {
      for (const item of mod.items) {
        if (item.type === "THEORY") lessons += 1;
        else if (item.type === "QUIZ") quizzes += 1;
        else if (["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type)) labs += 1;
      }
    }
    return { lessons, quizzes, labs };
  }, [modules]);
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

  if (course.isPending) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        {t("Loading course builder…", "Đang tải trình tạo khóa học…")}
      </div>
    );
  }

  const busy =
    course.save.isPending ||
    course.addModule.isPending ||
    course.updateModule.isPending ||
    course.moveModule.isPending ||
    course.deleteModule.isPending ||
    course.addItem.isPending ||
    course.updateItem.isPending ||
    course.moveItem.isPending ||
    course.deleteItem.isPending;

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
    setAddingItem(null);
    setEditingItem(null);
  };

  const closeDrawer = () => {
    clearRightEditors();
    setReturnModuleId(null);
    setDrawerOpen(false);
  };

  const selectItem = (moduleId: string, itemId: string) => {
    clearRightEditors();
    setReturnModuleId(null);
    setSelectedItem({ moduleId, itemId });
    setDrawerOpen(true);
  };

  const openAddModule = () => {
    if (!canCreateModules) return;
    clearRightEditors();
    setReturnModuleId(null);
    setShowAddModule(true);
    setDrawerOpen(true);
  };

  const openEditModule = (mod: Module) => {
    clearRightEditors();
    setReturnModuleId(null);
    setEditingModule(mod);
    setEditModuleTitle(mod.title);
    setEditModuleDescription(mod.description ?? "");
    setEditModulePrerequisite(mod.prerequisiteModuleId ?? "");
    setDrawerOpen(true);
  };

  const reopenReturnModule = (targetId: string | null) => {
    if (!targetId) return;
    setReturnModuleId(null);
    const mod = modules.find((candidate) => candidate.id === targetId);
    if (mod) {
      openEditModule(mod);
    }
  };

  const confirmAndDeleteItem = (moduleId: string, item: Item) => {
    const confirmText =
      item.type === "THEORY"
        ? t("Remove this Lesson from the module?", "Xóa bài học này khỏi chương?")
        : item.type === "QUIZ"
          ? t("Remove this Quiz from the module?", "Xóa bộ Quiz này khỏi chương?")
          : t("Remove this Lab from the module?", "Xóa bài Lab này khỏi chương?");
    if (!window.confirm(confirmText)) return;
    course.deleteItem.mutate(
      { moduleId, itemId: item.id },
      {
        onSuccess: () =>
          toast.success(t("Item removed from module.", "Đã xóa nội dung khỏi chương.")),
        onError: (cause) =>
          toast.error(
            cause instanceof Error
              ? cause.message
              : t("Could not delete this item.", "Không xóa được nội dung."),
          ),
      },
    );
  };

  const openAddItem = (
    moduleId: string,
    kind: ContentDialogKind = "lesson-theory",
    returnToModuleId?: string,
  ) => {
    clearRightEditors();
    setReturnModuleId(returnToModuleId ?? null);
    setDrafts((current) => ({ ...current, [moduleId]: emptyDraftForKind(kind) }));
    setAddContentError(null);
    course.addItem.reset();
    setAddingItem({ moduleId, kind });
    setCollapsedModules((prev) => ({ ...prev, [moduleId]: false }));
    setDrawerOpen(false);
  };

  const openEditItem = (moduleId: string, item: Item, returnToModuleId?: string) => {
    clearRightEditors();
    setReturnModuleId(returnToModuleId ?? null);
    setEditContentError(null);
    course.updateItem.reset();
    setSelectedItem({ moduleId, itemId: item.id });
    const baseDraft = draftFromItem(item);
    const linkedAssignment = item.assignmentId
      ? assignmentRows.find((entry) => entry.id === item.assignmentId)
      : undefined;
    const isArch = baseDraft.type === "THEORY" && baseDraft.lessonKind === "ARCHITECTURE";
    const nextDraft: ItemDraft = {
      ...baseDraft,
      sourceMode: isArch ? "existing" : "create",
      quizQuestions:
        baseDraft.type === "QUIZ" && baseDraft.quizQuestions.length === 0
          ? [defaultInlineQuestion()]
          : baseDraft.quizQuestions,
      labInstructions: linkedAssignment?.instructions ?? baseDraft.description ?? "",
      labKind: linkedAssignment
        ? linkedAssignment.requireRuntimeTrace
          ? "STUDIO"
          : "STATIC"
        : baseDraft.labKind,
    };
    setEditingItem({ moduleId, itemId: item.id, draft: nextDraft });
    setDrawerOpen(false);
  };

  const saveCourse = (event: React.FormEvent) => {
    event.preventDefault();
    course.save.mutate(
      { title, description },
      {
        onSuccess: () => {
          if (data) setShowCourseInfo(false);
        },
      },
    );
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
          const message =
            cause instanceof Error
              ? t(cause.message)
              : t(
                  "The Course could not be published. Review the highlighted issues and try again.",
                  "Không thể công bố khóa học. Hãy kiểm tra các lỗi được hiển thị và thử lại.",
                );
          setPublishIssues([message]);
          setPublishErrorOpen(true);
        },
      },
    );
  };

  const addModule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canCreateModules) return;
    if (!moduleTitle.trim()) return;
    const body: { title: string; description?: string; prerequisiteModuleId?: string } = {
      title: moduleTitle.trim(),
    };
    if (moduleDescription.trim()) body.description = moduleDescription.trim();
    if (modulePrerequisite) body.prerequisiteModuleId = modulePrerequisite;
    course.addModule.mutate(body, {
      onSuccess: () => {
        setModuleTitle("");
        setModuleDescription("");
        setModulePrerequisite("");
        closeDrawer();
        toast.success(t("Module created.", "Đã tạo chương mới."));
      },
      onError: (cause) => {
        toast.error(
          cause instanceof Error
            ? cause.message
            : t("Could not add the module.", "Không thêm được chương."),
        );
      },
    });
  };

  const saveModule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingModule || !editModuleTitle.trim()) return;
    const body: {
      moduleId: string;
      title: string;
      description?: string;
      prerequisiteModuleId?: string;
    } = { moduleId: editingModule.id, title: editModuleTitle.trim() };
    if (editModuleDescription.trim()) body.description = editModuleDescription.trim();
    if (editModulePrerequisite) body.prerequisiteModuleId = editModulePrerequisite;
    course.updateModule.mutate(body, {
      onSuccess: () => {
        closeDrawer();
        toast.success(t("Module updated.", "Đã cập nhật chương."));
      },
      onError: (cause) => {
        toast.error(
          cause instanceof Error
            ? cause.message
            : t("Could not update the module.", "Không cập nhật được chương."),
        );
      },
    });
  };

  const addItem = async (moduleId: string, event: React.FormEvent) => {
    event.preventDefault();
    const draft = draftFor(moduleId);
    setAddContentError(null);
    if (!draft.title.trim()) {
      setAddContentError(t("Enter a display title.", "Hãy nhập tên hiển thị."));
      return;
    }

    const isInlineCreate =
      draft.sourceMode === "create" &&
      !(draft.type === "THEORY" && draft.lessonKind === "ARCHITECTURE");

    if (isInlineCreate) {
      try {
        setCreatingInline(true);
        let effectiveDraft: ItemDraft = { ...draft };
        if (draft.type === "THEORY") {
          if (!draft.body.trim()) {
            setAddContentError(t("Enter lesson Markdown content.", "Hãy nhập nội dung bài học Markdown."));
            return;
          }
          const asset = await api<TheoryAssetRow>(`workspaces/${workspaceId}/theory-assets`, {
            method: "POST",
            body: JSON.stringify({
              title: draft.title.trim(),
              body: draft.body.trim(),
              language: "vi",
              style: "CONCEPT",
              source: "LECTURER",
            }),
          });
          void cache.invalidateQueries({ queryKey: ["api", "theory-assets", workspaceId] });
          effectiveDraft.theoryAssetId = asset.id;
        } else if (draft.type === "QUIZ") {
          if (draft.quizQuestions.length < 1) {
            setAddContentError(t("Add at least 1 question.", "Hãy nhập ít nhất 1 câu hỏi."));
            return;
          }
          const { sanitized, error: quizError } = sanitizeInlineQuestions(draft.quizQuestions);
          if (quizError) {
            setAddContentError(quizError);
            return;
          }
          const savedQuiz = await api<QuizAssetRow>(`workspaces/${workspaceId}/quiz-assets`, {
            method: "POST",
            body: JSON.stringify({
              title: draft.title.trim(),
              description: draft.description.trim(),
              passPercent: draft.passPercent,
              questions: sanitized,
            }),
          });
          void cache.invalidateQueries({ queryKey: ["api", "quiz-assets", workspaceId] });
          effectiveDraft.quizAssetId = savedQuiz.id;
          effectiveDraft.quizQuestions = savedQuiz.questions ?? sanitized;
          effectiveDraft.passPercent = savedQuiz.passPercent ?? draft.passPercent;
        } else {
          const isStudio = draft.labKind === "STUDIO";
          const referenceModelId = setup.data?.reference?.modelId;
          const savedLab = (await createAssignment.mutateAsync({
            workspaceId,
            title: draft.title.trim(),
            description: draft.labInstructions.trim() || draft.description.trim() || draft.title.trim(),
            dueAt: null,
            requireRuntimeTrace: isStudio,
            labMode: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
            aiPolicy: {
              labTier: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
              skipQuiz: false,
            },
            requiredDiagramTypes: [],
            clearReferenceSource: false,
            ...(referenceModelId ? { referenceModelId } : {}),
          } as Parameters<typeof createAssignment.mutateAsync>[0])) as AssignmentRow;
          void cache.invalidateQueries({ queryKey: ["api", "assignments"] });
          void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
          effectiveDraft.assignmentId = savedLab.id;
          effectiveDraft.type = itemTypeForAssignment(savedLab);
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
          type: effectiveDraft.type,
          title: effectiveDraft.title.trim(),
          required: effectiveDraft.required,
          content: contentFromDraft(effectiveDraft),
        };
        if (effectiveDraft.description.trim()) body.description = effectiveDraft.description.trim();
        if (effectiveDraft.assignmentId) body.assignmentId = effectiveDraft.assignmentId;
        await course.addItem.mutateAsync(body);
        setDrafts((current) => ({ ...current, [moduleId]: emptyDraft() }));
        setAddingItem(null);
        setAddContentError(null);
        const label = effectiveDraft.type === "THEORY" ? "Lesson" : effectiveDraft.type === "QUIZ" ? "Quiz" : "Practice";
        toast.success(t(`${label} created and added to module.`, `Đã tạo và thêm ${label} vào chương.`));
        reopenReturnModule(returnModuleId);
      } catch (cause) {
        const message =
          cause instanceof Error
            ? cause.message
            : t("Could not create and add content.", "Không thể tạo và thêm nội dung.");
        setAddContentError(message);
        toast.error(message);
      } finally {
        setCreatingInline(false);
      }
      return;
    }

    if (
      draft.type === "THEORY" &&
      (draft.lessonKind === "THEORY" ? !draft.theoryAssetId : !draft.referenceModelId)
    ) {
      setAddContentError(
        draft.lessonKind === "ARCHITECTURE"
          ? t(
              "Select an analyzed Repository version.",
              "Hãy chọn phiên bản Repository đã phân tích.",
            )
          : t("Select a Lesson from the library.", "Hãy chọn Lesson từ thư viện."),
      );
      return;
    }
    if (draft.type === "QUIZ" && !draft.quizAssetId) {
      setAddContentError(t("Select a Quiz from the library.", "Hãy chọn Quiz từ thư viện."));
      return;
    }
    if (["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(draft.type) && !draft.assignmentId) {
      setAddContentError(t("Select a Lab for this Practice item.", "Hãy chọn bài Lab cho mục thực hành này."));
      return;
    }
    if (!draftValid(draft)) {
      setAddContentError(t("Complete all required content fields.", "Hãy hoàn thành các trường nội dung bắt buộc."));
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
    if (draft.assignmentId) body.assignmentId = draft.assignmentId;
    course.addItem.mutate(body, {
      onSuccess: () => {
        setDrafts((current) => ({ ...current, [moduleId]: emptyDraft() }));
        setAddingItem(null);
        setAddContentError(null);
        const label = draft.type === "THEORY" ? "Lesson" : draft.type === "QUIZ" ? "Quiz" : "Practice";
        toast.success(t(`${label} added to the milestone.`, `Đã thêm ${label} vào mốc.`));
        reopenReturnModule(returnModuleId);
      },
      onError: (cause) => {
        const message =
          cause instanceof Error
            ? cause.message
            : t("Could not add this content. Try again.", "Không thể thêm nội dung. Hãy thử lại.");
        setAddContentError(message);
        toast.error(message);
      },
    });
  };

  const saveItem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingItem) return;
    const draft = editingItem.draft;
    setEditContentError(null);
    if (!draft.title.trim()) {
      setEditContentError(t("Enter a display title.", "Hãy nhập tên hiển thị."));
      return;
    }

    const isInlineEdit =
      draft.sourceMode === "create" &&
      !(draft.type === "THEORY" && draft.lessonKind === "ARCHITECTURE");

    if (isInlineEdit) {
      try {
        setSavingInlineEdit(true);
        let effectiveDraft: ItemDraft = { ...draft };
        if (draft.type === "THEORY") {
          if (!draft.body.trim()) {
            setEditContentError(t("Enter lesson Markdown content.", "Hãy nhập nội dung bài học Markdown."));
            return;
          }
          const savedAsset = draft.theoryAssetId
            ? await api<TheoryAssetRow>(`workspaces/${workspaceId}/theory-assets/${draft.theoryAssetId}`, {
                method: "PUT",
                body: JSON.stringify({
                  title: draft.title.trim(),
                  body: draft.body.trim(),
                  language: "vi",
                  style: "CONCEPT",
                  source: "LECTURER",
                }),
              })
            : await api<TheoryAssetRow>(`workspaces/${workspaceId}/theory-assets`, {
                method: "POST",
                body: JSON.stringify({
                  title: draft.title.trim(),
                  body: draft.body.trim(),
                  language: "vi",
                  style: "CONCEPT",
                  source: "LECTURER",
                }),
              });
          void cache.invalidateQueries({ queryKey: ["api", "theory-assets", workspaceId] });
          effectiveDraft.theoryAssetId = savedAsset.id;
        } else if (draft.type === "QUIZ") {
          if (draft.quizQuestions.length < 1) {
            setEditContentError(t("Add at least 1 question.", "Hãy nhập ít nhất 1 câu hỏi."));
            return;
          }
          const { sanitized, error: quizError } = sanitizeInlineQuestions(draft.quizQuestions);
          if (quizError) {
            setEditContentError(quizError);
            return;
          }
          const savedQuiz = draft.quizAssetId
            ? await api<QuizAssetRow>(`workspaces/${workspaceId}/quiz-assets/${draft.quizAssetId}`, {
                method: "PUT",
                body: JSON.stringify({
                  title: draft.title.trim(),
                  description: draft.description.trim(),
                  passPercent: draft.passPercent,
                  questions: sanitized,
                }),
              })
            : await api<QuizAssetRow>(`workspaces/${workspaceId}/quiz-assets`, {
                method: "POST",
                body: JSON.stringify({
                  title: draft.title.trim(),
                  description: draft.description.trim(),
                  passPercent: draft.passPercent,
                  questions: sanitized,
                }),
              });
          void cache.invalidateQueries({ queryKey: ["api", "quiz-assets", workspaceId] });
          effectiveDraft.quizAssetId = savedQuiz.id;
          effectiveDraft.quizQuestions = savedQuiz.questions ?? sanitized;
          effectiveDraft.passPercent = savedQuiz.passPercent ?? draft.passPercent;
        } else {
          const isStudio = draft.labKind === "STUDIO";
          const existingLab = draft.assignmentId
            ? assignmentRows.find((a) => a.id === draft.assignmentId)
            : undefined;
          const referenceModelId =
            existingLab?.referenceSource?.modelId ?? setup.data?.reference?.modelId;
          const parsedDraftDue = draft.dueAt ? new Date(draft.dueAt) : null;
          const preservedDueAt =
            parsedDraftDue && !Number.isNaN(parsedDraftDue.getTime())
              ? parsedDraftDue.toISOString()
              : existingLab?.dueAt && existingLab.dueAt !== "No deadline"
                ? existingLab.dueAt
                : null;
          const savedLab = (draft.assignmentId
            ? await updateAssignment.mutateAsync({
                workspaceId,
                assignmentId: draft.assignmentId,
                title: draft.title.trim(),
                description: draft.labInstructions.trim() || draft.description.trim() || draft.title.trim(),
                dueAt: preservedDueAt,
                requireRuntimeTrace: isStudio,
                labMode: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
                aiPolicy: {
                  labTier: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
                  skipQuiz: false,
                },
                requiredDiagramTypes: [],
                clearReferenceSource: false,
                ...(referenceModelId ? { referenceModelId } : {}),
              } as Parameters<typeof updateAssignment.mutateAsync>[0])
            : await createAssignment.mutateAsync({
                workspaceId,
                title: draft.title.trim(),
                description: draft.labInstructions.trim() || draft.description.trim() || draft.title.trim(),
                dueAt: null,
                requireRuntimeTrace: isStudio,
                labMode: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
                aiPolicy: {
                  labTier: isStudio ? "THEORY_QUIZ_STUDIO" : "THEORY_QUIZ",
                  skipQuiz: false,
                },
                requiredDiagramTypes: [],
                clearReferenceSource: false,
                ...(referenceModelId ? { referenceModelId } : {}),
              } as Parameters<typeof createAssignment.mutateAsync>[0])) as AssignmentRow;
          void cache.invalidateQueries({ queryKey: ["api", "assignments"] });
          void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
          effectiveDraft.assignmentId = savedLab.id;
          effectiveDraft.type = itemTypeForAssignment(savedLab);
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
          type: effectiveDraft.type,
          title: effectiveDraft.title.trim(),
          required: effectiveDraft.required,
          content: contentFromDraft(effectiveDraft),
        };
        if (effectiveDraft.description.trim()) body.description = effectiveDraft.description.trim();
        if (effectiveDraft.assignmentId) body.assignmentId = effectiveDraft.assignmentId;
        await course.updateItem.mutateAsync(body);
        setEditingItem(null);
        setEditContentError(null);
        toast.success(t("Learning content updated.", "Đã cập nhật nội dung học."));
        reopenReturnModule(returnModuleId);
      } catch (cause) {
        const message =
          cause instanceof Error
            ? cause.message
            : t("Could not update this content. Try again.", "Không thể cập nhật nội dung. Hãy thử lại.");
        setEditContentError(message);
        toast.error(message);
      } finally {
        setSavingInlineEdit(false);
      }
      return;
    }

    if (
      draft.type === "THEORY" &&
      (draft.lessonKind === "THEORY" ? !draft.theoryAssetId : !draft.referenceModelId)
    ) {
      setEditContentError(
        draft.lessonKind === "ARCHITECTURE"
          ? t("Select an analyzed Repository version.", "Hãy chọn phiên bản Repository đã phân tích.")
          : t("Select a Lesson from the library.", "Hãy chọn Lesson từ thư viện."),
      );
      return;
    }
    if (draft.type === "QUIZ" && !draft.quizAssetId) {
      setEditContentError(t("Select a Quiz from the library.", "Hãy chọn Quiz từ thư viện."));
      return;
    }
    if (["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(draft.type) && !draft.assignmentId) {
      setEditContentError(t("Select a Lab.", "Hãy chọn bài Lab."));
      return;
    }
    if (!draftValid(draft)) {
      setEditContentError(t("Complete all required content fields.", "Hãy hoàn thành các trường nội dung bắt buộc."));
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
        reopenReturnModule(returnModuleId);
      },
      onError: (cause) => {
        const message =
          cause instanceof Error
            ? cause.message
            : t("Could not update this content. Try again.", "Không thể cập nhật nội dung. Hãy thử lại.");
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
    (canAuthorDraft && showAddModule) ||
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
  const inspectedDuration = inspectedItem ? itemEstimatedMinutes(inspectedItem.item) : null;

  const activeError =
    (course.save.isError &&
      t("Could not save the course draft.", "Không lưu được bản nháp khóa học.")) ||
    (course.startDraft.isError &&
      t("Could not create a new draft.", "Không tạo được bản nháp mới.")) ||
    (course.addModule.isError && t("Could not add the module.", "Không thêm được chương.")) ||
    (course.updateModule.isError &&
      t("Could not update the module.", "Không cập nhật được chương.")) ||
    (course.deleteModule.isError && t("Could not delete the module.", "Không xóa được chương.")) ||
    (course.addItem.isError &&
      t(
        "Could not add the learning item. Verify the linked Lab belongs to this class and required content is filled.",
        "Không thêm được nội dung. Kiểm tra Lab liên kết thuộc lớp này và nội dung bắt buộc đã nhập.",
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-4">
        <div className="min-w-0">
          <h2 id="course-builder-title" className="text-lg font-bold tracking-tight text-foreground">
            {t("Course Curriculum", "Chương trình học")}
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {t(
              `${modules.length} modules · ${builderStats.lessons} lessons · ${builderStats.quizzes} quizzes · ${builderStats.labs} Lab exercises`,
              `${modules.length} chương · ${builderStats.lessons} bài học · ${builderStats.quizzes} quiz · ${builderStats.labs} bài thực hành Lab`,
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAuthorDraft && (
            <Button
              type="button"
              size="sm"
              variant={showCourseInfo ? "secondary" : "outline"}
              className="font-semibold"
              onClick={() => setShowCourseInfo((open) => !open)}
            >
              <Settings2 className="mr-1.5 size-3.5" aria-hidden="true" />
              {t("Course info", "Thông tin khóa")}
            </Button>
          )}
          {data?.status === "PUBLISHED" && (
            <Badge variant="outline" className="font-medium">
              <Lock className="mr-1.5 size-3.5" aria-hidden="true" />
              {t("Active · published", "Đang hoạt động · đã xuất bản")}
            </Badge>
          )}
          {canAuthorDraft &&
            workspaceName &&
            course.data?.status !== "PUBLISHED" && (
            <Button
              type="button"
              size="sm"
              className="bg-emerald-700 font-semibold text-white hover:bg-emerald-800"
              disabled={
                busy ||
                activateCourse.isPending ||
                modules.length === 0 ||
                !modules.every((module) => module.items.length > 0)
              }
              title={
                modules.length > 0 && modules.every((module) => module.items.length > 0)
                  ? t("Finalize curriculum and open for students", "Chốt giáo trình và mở cho sinh viên")
                  : t(
                      "Add at least 1 module and 1 item per module before publishing",
                      "Cần ít nhất 1 chương và mỗi chương có ít nhất 1 bài",
                    )
              }
              onClick={publishChanges}
            >
              <Send className="mr-1.5 size-3.5" aria-hidden="true" />
              {activateCourse.isPending
                ? t("Publishing…", "Đang công bố…")
                : t("Publish Changes", "Công bố khóa học")}
            </Button>
          )}
        </div>
      </div>

      {/* Compact Reference Repository Strip */}
      {canAuthorDraft && (() => {
        const latestRef = (referenceVersions.data ?? [])[0] as ReferenceVersionRow | undefined;
        const hasRepo = Boolean(setup.data?.reference?.modelId || latestRef);
        const repoLabel = latestRef?.model?.label ?? (setup.data?.reference as { label?: string } | undefined)?.label;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-[#F0F4F3] px-5 py-3.5 dark:bg-muted/25">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <GitFork className="size-3.5 shrink-0 text-[#0F5C54]" aria-hidden="true" />
                <span>
                  {t(
                    "Sample Repository for C1–C3 Diagrams & MAVIS Studio",
                    "Repository mẫu cho sơ đồ C1–C3 & MAVIS Studio",
                  )}
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {hasRepo ? (
                  <>
                    {t("Analyzed:", "Đã phân tích:")}{" "}
                    <strong className="text-foreground">
                      {repoLabel || t("Class repository", "Repo mẫu của lớp")}
                    </strong>
                    {latestRef?.model?.revision ? ` (r${latestRef.model.revision})` : ""} ·{" "}
                    {t("Ready for C1, C2, C3 & Docker Studio.", "Sẵn sàng C1, C2, C3 và Docker Compose.")}
                  </>
                ) : (
                  t(
                    "No sample repository attached. Attach once here to power architecture diagrams and all class Labs.",
                    "Chưa gắn Repository mẫu. Gắn 1 lần ở đây để dùng chung cho sơ đồ kiến trúc và mọi bài Lab trong lớp.",
                  )
                )}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 shrink-0 bg-background text-[13px] font-semibold"
              onClick={() => setRepoModalOpen(true)}
            >
              {hasRepo ? t("Change Repo", "Đổi Repo mẫu") : t("Import Sample Repo", "Import Repo mẫu")}
            </Button>
          </div>
        );
      })()}

      {/* Collapsible Course Metadata Strip (when Course Info toggled) */}
      {showCourseInfo && (
        <div className="border-b bg-muted/20 px-4 py-3">
          <form
            onSubmit={saveCourse}
            className="grid gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]"
          >
            <Input
              aria-label={t("Course title", "Tên khóa học")}
              required
              maxLength={255}
              disabled={data?.status === "PUBLISHED"}
              placeholder={t("Course title", "Tên khóa học")}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <Input
              aria-label={t("Course description", "Mô tả khóa học")}
              disabled={data?.status === "PUBLISHED"}
              placeholder={t("Description", "Mô tả")}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
            <div className="flex items-center gap-1.5">
              <Button size="sm" disabled={busy || data?.status === "PUBLISHED"}>
                <Save className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Save info", "Lưu thông tin")}
              </Button>
              {data && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowCourseInfo(false)}
                  aria-label={t("Close", "Đóng")}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          </form>
          {data?.status === "PUBLISHED" && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t(
                "This course is published (read-only). Switch the class to Inactive to edit.",
                "Khóa học đã công bố (chỉ đọc). Chuyển lớp về Chưa hoạt động nếu muốn chỉnh sửa.",
              )}
            </p>
          )}
          {!data && (
            <div className="mt-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
              {t(
                "You can click Add Module below directly to start building your syllabus, or customize the course title above.",
                "Bạn có thể bấm Thêm chương ngay bên dưới để bắt đầu soạn khung chương trình học, hoặc chỉnh sửa tên khóa học ở trên.",
              )}
            </div>
          )}
        </div>
      )}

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
            <DialogTitle>{t("Course is not ready to publish", "Khóa học chưa thể công bố")}</DialogTitle>
            <DialogDescription>
              {t(
                "Fix the items below, then publish the course again.",
                "Hãy hoàn tất các mục bên dưới rồi công bố lại khóa học.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-4">
            <p className="text-sm font-semibold text-foreground">
              {t("Complete these items before publishing:", "Hoàn tất các mục sau trước khi công bố:")}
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
      {(data || canCreateModules) && (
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
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-5 py-9 text-center">
                  <p className="text-[15px] text-muted-foreground">
                    {t(
                      "No modules yet. Create your first module then add Lessons, Quizzes, and Labs right inside.",
                      "Lớp học chưa có chương nào. Hãy tạo chương đầu tiên rồi thêm Bài học, Quiz và Lab ngay bên trong.",
                    )}
                  </p>
                  {canCreateModules && (
                    <Button
                      type="button"
                      size="sm"
                      className="mt-4 bg-[#0F5C54] font-semibold text-white hover:bg-[#0B4943]"
                      disabled={busy}
                      onClick={openAddModule}
                    >
                      <Plus className="mr-1.5 size-4" aria-hidden="true" />
                      {t("Create first module", "Tạo chương đầu tiên")}
                    </Button>
                  )}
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
                <ol className="space-y-3">
                  {filteredModules.map(({ module, visibleItems }) => {
                    const isCollapsed = Boolean(collapsedModules[module.id]) && !normalizedQuery;
                    const prereqTitle = module.prerequisiteModuleId
                      ? modules.find((candidate) => candidate.id === module.prerequisiteModuleId)
                          ?.title
                      : null;
                    const isModuleEditing =
                      editingModule?.id === module.id || addingItemModuleId === module.id;

                    return (
                      <li
                        key={module.id}
                        className={`overflow-hidden rounded-xl border bg-card transition-colors ${
                          isModuleEditing
                            ? "border-[#0F5C54] ring-1 ring-[#0F5C54]/25"
                            : "border-border hover:border-[#0F5C54]/40"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5 hover:bg-[#F0F4F3]/50 dark:hover:bg-muted/25">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedModules((prev) => ({
                                ...prev,
                                [module.id]: !prev[module.id],
                              }))
                            }
                            aria-expanded={!isCollapsed}
                            title={
                              prereqTitle
                                ? `${t("Prerequisite", "Tiên quyết")}: ${prereqTitle}`
                                : undefined
                            }
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[#0F5C54] text-[13px] font-bold tabular-nums text-white">
                              {module.position}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-baseline gap-2">
                                <span className="text-[15px] font-bold leading-snug text-foreground">
                                  {module.title}
                                </span>
                                <span className="text-[13px] font-normal text-muted-foreground">
                                  ({visibleItems.length} {t("items", "mục")})
                                </span>
                              </span>
                              {module.description && (
                                <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                                  {module.description}
                                </span>
                              )}
                            </span>
                            <ChevronDown
                              className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                                isCollapsed ? "-rotate-90" : ""
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          {isDraft && (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                disabled={busy || module.position <= 1}
                                onClick={() =>
                                  course.moveModule.mutate({ moduleId: module.id, direction: "UP" })
                                }
                                title={t("Move module up", "Chuyển chương lên")}
                                className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                              >
                                <ChevronUp className="size-3.5" aria-hidden="true" />
                                <span className="sr-only">{t("Move up", "Lên")}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || module.position >= modules.length}
                                onClick={() =>
                                  course.moveModule.mutate({
                                    moduleId: module.id,
                                    direction: "DOWN",
                                  })
                                }
                                title={t("Move module down", "Chuyển chương xuống")}
                                className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                              >
                                <ChevronDown className="size-3.5" aria-hidden="true" />
                                <span className="sr-only">{t("Move down", "Xuống")}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModule(module)}
                                title={t("Edit module & its content", "Sửa chương & nội dung")}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                              >
                                <Pencil className="size-3.5" aria-hidden="true" />
                                <span>{t("Edit module", "Sửa chương")}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      t(
                                        `Delete module "${module.title}" along with its linked lessons, Quizzes, and Labs?`,
                                        `Xóa chương "${module.title}" cùng toàn bộ bài học, Quiz và Lab gắn với chương này?`,
                                      ),
                                    )
                                  ) {
                                    course.deleteModule.mutate(
                                      { moduleId: module.id },
                                      {
                                        onSuccess: () =>
                                          toast.success(t("Module deleted.", "Đã xóa chương.")),
                                        onError: (cause) =>
                                          toast.error(
                                            cause instanceof Error
                                              ? cause.message
                                              : t("Could not delete the module.", "Không xóa được chương."),
                                          ),
                                      },
                                    );
                                  }
                                }}
                                title={t("Delete module", "Xóa chương")}
                                className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                                <span className="sr-only">{t("Delete module", "Xóa chương")}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        {!isCollapsed && (
                          <>
                            {visibleItems.length > 0 ? (
                              <ol className="divide-y divide-border border-t border-border">
                                {visibleItems.map((item) => {
                                  const mins = itemEstimatedMinutes(item);
                                  const { borderClass, metaText } = itemBadgeMeta(
                                    item,
                                    resolveBuilderItemType(item),
                                    t,
                                  );
                                  const isInspected =
                                    drawerOpen &&
                                    !showAddModule &&
                                    !editingModule &&
                                    !addingItemModuleId &&
                                    inspectedItem?.item.id === item.id;

                                  return (
                                    <li key={item.id}>
                                      <div
                                        className={`group flex items-center justify-between gap-3 border-l-[3px] px-4 py-3 transition-colors ${borderClass} ${
                                          isInspected
                                            ? "bg-[#EEF4FF] dark:bg-primary/12"
                                            : "hover:bg-[#F0F4F3]/70 dark:hover:bg-muted/35"
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          aria-current={isInspected ? "true" : undefined}
                                          onClick={() => selectItem(module.id, item.id)}
                                          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                                        >
                                          <span className="min-w-0 flex-1">
                                            <span
                                              className={`block truncate text-[15px] font-semibold leading-snug ${
                                                isInspected
                                                  ? "text-[#0F5C54] dark:text-primary"
                                                  : "text-foreground group-hover:text-[#0F5C54]"
                                              }`}
                                            >
                                              {item.title}
                                            </span>
                                            <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                                              {metaText}
                                              {mins ? ` · ${mins} ${t("min", "phút")}` : ""}
                                            </span>
                                          </span>
                                        </button>

                                        {isDraft && (
                                          <div className="flex shrink-0 items-center gap-0.5 pt-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                                            {["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(item.type) && item.assignmentId && (
                                              <Link
                                                href={`/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(item.assignmentId)}&tab=studio`}
                                                className="mr-1 inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/20"
                                              >
                                                <ExternalLink className="size-3" aria-hidden="true" />
                                                {t("Open Studio 3D", "Mở Studio 3D")}
                                              </Link>
                                            )}
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() =>
                                                course.moveItem.mutate({
                                                  moduleId: module.id,
                                                  itemId: item.id,
                                                  direction: "UP",
                                                })
                                              }
                                              title={t("Move up", "Lên")}
                                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                                            >
                                              <ChevronUp className="size-3.5" aria-hidden="true" />
                                              <span className="sr-only">{t("Move up", "Lên")}</span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() =>
                                                course.moveItem.mutate({
                                                  moduleId: module.id,
                                                  itemId: item.id,
                                                  direction: "DOWN",
                                                })
                                              }
                                              title={t("Move down", "Xuống")}
                                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                                            >
                                              <ChevronDown
                                                className="size-3.5"
                                                aria-hidden="true"
                                              />
                                              <span className="sr-only">
                                                {t("Move down", "Xuống")}
                                              </span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => openEditItem(module.id, item)}
                                              title={t("Edit", "Sửa")}
                                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                            >
                                              <Pencil className="size-3.5" aria-hidden="true" />
                                              <span className="sr-only">{t("Edit", "Sửa")}</span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() => confirmAndDeleteItem(module.id, item)}
                                              title={t("Delete", "Xóa")}
                                              className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                            >
                                              <Trash2 className="size-3.5" aria-hidden="true" />
                                              <span className="sr-only">{t("Delete", "Xóa")}</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </li>
                                  );
                                })}
                              </ol>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
                                <span>
                                  {t(
                                    "No content in this module yet. Click Add content below to create a Lesson, Quiz, or Lab.",
                                    "Chương này chưa có nội dung nào. Bấm Thêm nội dung bên dưới để tạo Bài học, Quiz hoặc Lab.",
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
                                          const ao = typeof a.labOrder === "number" ? a.labOrder : Number.MAX_SAFE_INTEGER;
                                          const bo = typeof b.labOrder === "number" ? b.labOrder : Number.MAX_SAFE_INTEGER;
                                          if (ao !== bo) return ao - bo;
                                          return a.title.localeCompare(b.title);
                                        });
                                        setQuickAttaching({ moduleId: module.id, done: 0, total: ordered.length });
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
                                            setQuickAttaching({ moduleId: module.id, done, total: ordered.length });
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
                                      <Loader2 className="mr-1 size-3 animate-spin" aria-hidden="true" />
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
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                {t(
                                  `Attaching Labs in order (${quickAttaching.done}/${quickAttaching.total})…`,
                                  `Đang gắn các bài Lab theo đúng thứ tự (${quickAttaching.done}/${quickAttaching.total})…`,
                                )}
                              </div>
                            )}

                            {isDraft && canCreateModules && (
                              <div className="flex items-center justify-between gap-2 border-t border-border bg-[#F0F4F3] px-4 py-2.5 dark:bg-muted/25">
                                <AddContentMenu
                                  disabled={busy}
                                  onPick={(kind) => openAddItem(module.id, kind)}
                                  t={t}
                                />
                              </div>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
              {(!data || isDraft) && canCreateModules && !normalizedQuery && (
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
                {(!data || isDraft) && canCreateModules && showAddModule ? (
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
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={closeDrawer}
                      >
                        <X className="size-4" aria-hidden="true" />
                        <span className="sr-only">{t("Close", "Đóng")}</span>
                      </Button>
                    </div>
                    <div
                      ref={inspectorBodyRef}
                      className="min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto p-5"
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
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Prerequisite module", "Chương tiên quyết")}</span>
                        <select
                          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                          value={modulePrerequisite}
                          onChange={(event) => setModulePrerequisite(event.target.value)}
                        >
                          <option value="">
                            {t("No module prerequisite", "Không có chương tiên quyết")}
                          </option>
                          {modules.map((mod) => (
                            <option key={mod.id} value={mod.id}>
                              {mod.position}. {mod.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2 border-t bg-muted/15 px-5 py-3">
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={closeDrawer}
                      >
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
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={closeDrawer}
                      >
                        <X className="size-4" aria-hidden="true" />
                        <span className="sr-only">{t("Close", "Đóng")}</span>
                      </Button>
                    </div>
                    <div
                      ref={inspectorBodyRef}
                      className="min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto p-5"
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
                      <label className="block space-y-1 text-xs font-medium">
                        <span>{t("Prerequisite module", "Chương tiên quyết")}</span>
                        <select
                          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                          value={editModulePrerequisite}
                          onChange={(event) => setEditModulePrerequisite(event.target.value)}
                        >
                          <option value="">
                            {t("No module prerequisite", "Không có chương tiên quyết")}
                          </option>
                          {modules
                            .filter((candidate) => candidate.position < editingModule.position)
                            .map((candidate) => (
                              <option key={candidate.id} value={candidate.id}>
                                {candidate.position}. {candidate.title}
                              </option>
                            ))}
                        </select>
                      </label>

                      {(() => {
                        const liveModule =
                          modules.find((candidate) => candidate.id === editingModule.id) ??
                          editingModule;
                        const moduleItems = liveModule.items.filter(
                          (entry) => entry.type !== "ESSAY",
                        );
                        return (
                          <div className="space-y-2.5 border-t pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-semibold text-foreground">
                                  {t(
                                    `Learning items in this module (${moduleItems.length})`,
                                    `Nội dung trong chương (${moduleItems.length})`,
                                  )}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {t(
                                    "Edit, reorder, delete, or add Lessons, C1–C3 Diagrams, Quizzes, and Labs directly here.",
                                    "Sửa, sắp xếp thứ tự, xóa hoặc thêm Bài học, Sơ đồ C1–C3, Quiz và Lab ngay trong chương.",
                                  )}
                                </p>
                              </div>
                              <AddContentMenu
                                disabled={busy}
                                triggerClassName="h-8 border-primary/40 text-xs font-semibold text-primary hover:bg-primary/5"
                                onPick={(kind) =>
                                  openAddItem(liveModule.id, kind, liveModule.id)
                                }
                                t={t}
                              />
                            </div>

                            {moduleItems.length === 0 ? (
                              <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                                {t(
                                  "No learning items in this module yet. Click Add content to create one.",
                                  "Chương này chưa có nội dung nào. Bấm Thêm nội dung để tạo mới.",
                                )}
                              </p>
                            ) : (
                              <ol className="divide-y rounded-xl border bg-muted/15">
                                {moduleItems.map((item, idx) => {
                                  const {
                                    Icon: BadgeIcon,
                                    tone,
                                    label,
                                  } = itemBadgeMeta(item, resolveBuilderItemType(item), t);
                                  const mins = itemEstimatedMinutes(item);
                                  return (
                                    <li
                                      key={item.id}
                                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                                    >
                                      <div className="flex min-w-0 flex-1 items-center gap-2">
                                        <span
                                          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${tone}`}
                                        >
                                          <BadgeIcon className="size-3" aria-hidden="true" />
                                          {label}
                                        </span>
                                        <span className="min-w-0 truncate text-sm font-medium text-foreground">
                                          {item.title}
                                        </span>
                                        {mins && (
                                          <span className="shrink-0 text-xs text-muted-foreground">
                                            · {mins} {t("min", "phút")}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex shrink-0 items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={busy || idx === 0}
                                          onClick={() =>
                                            course.moveItem.mutate({
                                              moduleId: liveModule.id,
                                              itemId: item.id,
                                              direction: "UP",
                                            })
                                          }
                                          title={t("Move up", "Lên")}
                                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                                        >
                                          <ChevronUp className="size-3.5" aria-hidden="true" />
                                          <span className="sr-only">{t("Move up", "Lên")}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy || idx === moduleItems.length - 1}
                                          onClick={() =>
                                            course.moveItem.mutate({
                                              moduleId: liveModule.id,
                                              itemId: item.id,
                                              direction: "DOWN",
                                            })
                                          }
                                          title={t("Move down", "Xuống")}
                                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                                        >
                                          <ChevronDown className="size-3.5" aria-hidden="true" />
                                          <span className="sr-only">{t("Move down", "Xuống")}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openEditItem(liveModule.id, item, liveModule.id)
                                          }
                                          className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:border-primary/40 hover:text-primary"
                                        >
                                          <Pencil className="size-3" aria-hidden="true" />
                                          <span>{t("Edit", "Sửa")}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => confirmAndDeleteItem(liveModule.id, item)}
                                          title={t("Delete", "Xóa")}
                                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                        >
                                          <Trash2 className="size-3.5" aria-hidden="true" />
                                          <span className="sr-only">{t("Delete", "Xóa")}</span>
                                        </button>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ol>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="flex items-center justify-end gap-2 border-t bg-muted/15 px-5 py-3">
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={closeDrawer}
                      >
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
                          {inspectedDuration && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {inspectedDuration} {t("min", "phút")}
                            </p>
                          )}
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
                      className="min-h-[180px] flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-6 py-5"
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
                        <div className="overflow-x-auto rounded-lg border bg-background p-4 break-words border-slate-300/90 shadow-2xs dark:border-border [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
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

                      {inspectedItem.item.type === "QUIZ" && (() => {
                        const quizQuestions = Array.isArray(inspectedItem.item.content?.["questions"])
                          ? (inspectedItem.item.content["questions"] as Array<{
                              prompt?: string;
                              options?: string[];
                              correctOption?: number;
                              correctOptions?: number[];
                              explanation?: string;
                            }>)
                          : [];
                        const passPercent =
                          typeof inspectedItem.item.content?.["passPercent"] === "number"
                            ? Number(inspectedItem.item.content["passPercent"])
                            : 70;
                        return (
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-4 py-2.5 text-xs font-medium text-muted-foreground">
                              <span>
                                {t(
                                  `${quizQuestions.length} multiple-choice questions`,
                                  `${quizQuestions.length} câu hỏi trắc nghiệm`,
                                )}
                              </span>
                              <span>
                                {t(`Pass score: ${passPercent}%`, `Điểm đạt: ${passPercent}%`)}
                              </span>
                            </div>
                            {quizQuestions.length === 0 ? (
                              <p className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                                {t(
                                  "No quiz questions yet. Click Edit above to add questions.",
                                  "Chưa có câu hỏi trắc nghiệm nào. Bấm Sửa ở góc trên để thêm câu hỏi.",
                                )}
                              </p>
                            ) : (
                              <ol className="space-y-3">
                                {quizQuestions.map((question, qIndex) => {
                                  const options = Array.isArray(question.options)
                                    ? question.options
                                    : [];
                                  const correctSet = new Set<number>(
                                    Array.isArray(question.correctOptions) &&
                                      question.correctOptions.length > 0
                                      ? question.correctOptions
                                      : typeof question.correctOption === "number"
                                        ? [question.correctOption]
                                        : [],
                                  );
                                  return (
                                    <li
                                      key={qIndex}
                                      className="space-y-2 rounded-xl border bg-background p-4 shadow-2xs"
                                    >
                                      <p className="text-sm font-semibold text-foreground">
                                        {t(`Question ${qIndex + 1}`, `Câu ${qIndex + 1}`)}:{" "}
                                        {question.prompt || "—"}
                                      </p>
                                      <ul className="grid gap-1.5 sm:grid-cols-2">
                                        {options.map((opt, optIdx) => {
                                          const isCorrect = correctSet.has(optIdx);
                                          return (
                                            <li
                                              key={optIdx}
                                              className={`rounded-lg border px-3 py-1.5 text-xs ${
                                                isCorrect
                                                  ? "border-emerald-500/40 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300"
                                                  : "border-border bg-muted/15 text-muted-foreground"
                                              }`}
                                            >
                                              {String.fromCharCode(65 + optIdx)}. {opt}
                                              {isCorrect ? " ✓" : ""}
                                            </li>
                                          );
                                        })}
                                      </ul>
                                      {question.explanation && (
                                        <p className="text-xs text-muted-foreground">
                                          <strong className="text-foreground">
                                            {t("Explanation", "Giải thích")}:
                                          </strong>{" "}
                                          {question.explanation}
                                        </p>
                                      )}
                                    </li>
                                  );
                                })}
                              </ol>
                            )}
                          </div>
                        );
                      })()}

                      {["STATIC_LAB", "IMPACT_LAB", "RUNTIME_LAB"].includes(
                        inspectedItem.item.type,
                      ) && (
                        <div className="space-y-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {t("Lab Overview & Instructions", "Tổng quan & Hướng dẫn bài Lab")}
                          </p>
                          {inspectedLinkedAssignment?.instructions?.trim() ? (
                            <div className="overflow-x-auto rounded-lg border bg-background p-4 break-words [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
                              <MarkdownPreview markdown={inspectedLinkedAssignment.instructions} />
                            </div>
                          ) : (
                            <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
                              {t(
                                "No detailed instructions yet. Click Edit or Open in Lab Authoring Studio to add instructions.",
                                "Bài Lab chưa có hướng dẫn chi tiết. Bấm Sửa hoặc Mở trong trình soạn Lab để bổ sung.",
                              )}
                            </p>
                          )}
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

      {(() => {
        const dialogMode: "create" | "edit" = editingItem ? "edit" : "create";
        const dialogOpen = Boolean(isDraft && (editingItem || addingItemModule));
        const dialogKind: ContentDialogKind | null = editingItem
          ? resolveDialogKindForDraft(editingItem.draft)
          : addingItem?.kind ?? null;
        const dialogModule = editingItem ? editingItemModule : addingItemModule;
        const dialogDraft = editingItem
          ? editingItem.draft
          : addingItemModule
            ? draftFor(addingItemModule.id)
            : emptyDraft();
        const handleOpenChange = (open: boolean) => {
          if (open) return;
          if (editingItem) {
            setEditingItem(null);
            setEditContentError(null);
            course.updateItem.reset();
          } else {
            setAddingItem(null);
            setAddContentError(null);
            course.addItem.reset();
          }
          reopenReturnModule(returnModuleId);
        };
        const handleChange = (patch: Partial<ItemDraft>) => {
          if (editingItem) {
            setEditingItem((current) =>
              current ? { ...current, draft: { ...current.draft, ...patch } } : current,
            );
            setEditContentError(null);
          } else if (addingItemModule) {
            updateDraft(addingItemModule.id, patch);
            setAddContentError(null);
          }
        };
        const handleOpenRepo = () => {
          setReturnModuleId(null);
          if (editingItem) setEditingItem(null);
          else setAddingItem(null);
          setRepoModalOpen(true);
        };
        const handleSubmit = (event: React.FormEvent) => {
          if (editingItem) void saveItem(event);
          else if (addingItemModule) void addItem(addingItemModule.id, event);
          else event.preventDefault();
        };
        const sharedDialogProps = {
          mode: dialogMode,
          onOpenChange: handleOpenChange,
          module: dialogModule,
          draft: dialogDraft,
          onChange: handleChange,
          loading:
            theoryAssets.isPending ||
            quizAssets.isPending ||
            assignments.isPending ||
            referenceVersions.isPending,
          loadError: contentLibraryError,
          submitError: editingItem ? editContentError : addContentError,
          saving: editingItem
            ? course.updateItem.isPending || savingInlineEdit
            : course.addItem.isPending || creatingInline,
          onSubmit: handleSubmit,
          t,
        };
        const hasRepoFlag = Boolean(
          setup.data?.reference?.modelId || (referenceVersions.data?.length ?? 0) > 0,
        );
        return (
          <>
            <TheoryItemDialog
              {...sharedDialogProps}
              open={dialogOpen && dialogKind === "lesson-theory"}
              theoryAssets={theoryAssets.data ?? []}
            />
            <ArchitectureItemDialog
              {...sharedDialogProps}
              open={dialogOpen && dialogKind === "lesson-arch"}
              referenceVersions={(referenceVersions.data ?? []) as ReferenceVersionRow[]}
              onOpenRepoModal={handleOpenRepo}
            />
            <QuizItemDialog
              {...sharedDialogProps}
              open={dialogOpen && dialogKind === "quiz"}
              quizAssets={quizAssets.data ?? []}
            />
            <LabItemDialog
              {...sharedDialogProps}
              open={dialogOpen && dialogKind === "lab"}
              assignments={assignmentRows}
              hasRepo={hasRepoFlag}
            />
          </>
        );
      })()}

      <Dialog open={repoModalOpen} onOpenChange={setRepoModalOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {t("Reference Repository for C1–C3 & MAVIS Studio", "Repository tham chiếu cho C1–C3 & MAVIS Studio")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Import or select a sample repository for this class. Once analyzed, it attaches automatically without leaving this page.",
                "Import hoặc chọn repository mẫu cho lớp. Sau khi phân tích xong, hệ thống tự động gắn vào lớp mà không rời trang.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[70svh] overflow-y-auto pr-1">
            <AssignmentSourcePicker
              workspaceId={workspaceId}
              title={t("Course repository", "Repository khóa học")}
              usageContext="repository"
              onChange={() => {}}
              onAnalysisComplete={({ projectId, snapshotId }) => {
                publishReference.mutate(
                  { workspaceId, projectId, snapshotId },
                  {
                    onSuccess: () => {
                      void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
                      void cache.invalidateQueries({ queryKey: ["api", "referenceVersions"] });
                      toast.success(
                        t(
                          "Repository analyzed and attached to this class!",
                          "Đã phân tích & gắn Repository vào lớp!",
                        ),
                      );
                      setRepoModalOpen(false);
                    },
                    onError: (cause) => {
                      toast.error(
                        cause instanceof Error
                          ? cause.message
                          : t("Could not attach repository.", "Không thể gắn Repository."),
                      );
                    },
                  },
                );
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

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
