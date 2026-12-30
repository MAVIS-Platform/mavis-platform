"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Copy,
  Eye,
  History,
  Info,
  Library,
  ListChecks,
  Search,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatLocalizedDateTime } from "@/lib/format/date-time";
import { useLocale } from "@/lib/i18n/locale-context";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { api, ApiError } from "@/lib/mainflow-api";
import {
  DEFAULT_PASS_PERCENT,
  emptyQuestion,
  questionErrors,
  quizErrors,
  type QuizDraft,
  type QuizQuestion,
  type QuizQuestionType,
} from "./quiz-types";
import {
  hasTheoryContent,
  theorySourcesFromModules,
  type TheorySourceModule,
} from "./quiz-theory-sources";

type Version = { version: number; lesson: string; passPercent: number; publishedAt: string };
type Tab = "questions" | "preview" | "versions";

const TYPE_LABELS: Record<QuizQuestionType, { en: string; vi: string }> = {
  SINGLE_CHOICE: { en: "Single choice", vi: "Một đáp án" },
  MULTI_CHOICE: { en: "Multiple choice", vi: "Nhiều đáp án" },
  TRUE_FALSE: { en: "True / False", vi: "Đúng / Sai" },
};

function localizeQuizGenerationError(
  message: string,
  t: (en: string, vi: string) => string,
): string {
  if (/add theory content or attach a reference architecture model/i.test(message)) {
    return t(
      "Add theory content or attach a reference architecture model before generating Quiz questions.",
      "Vui lòng thêm nội dung lý thuyết hoặc gắn sơ đồ kiến trúc tham chiếu trước khi dùng AI tạo câu hỏi Quiz.",
    );
  }
  if (/select at least one source/i.test(message)) {
    return t(
      "Select at least one source (theory chapters or static diagrams).",
      "Vui lòng chọn ít nhất một nguồn học liệu (Lý thuyết các Chương hoặc Sơ đồ tĩnh).",
    );
  }
  if (/not configured|api key|provider/i.test(message)) {
    return t(
      "AI Quiz generation is not configured yet. Configure an AI provider in Administration or import from NotebookLM.",
      "Chưa cấu hình nhà cung cấp AI. Hãy cấu hình AI trong Quản trị hoặc dùng tính năng Nhập từ NotebookLM.",
    );
  }
  return "";
}

function ChapterCheckbox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

export function QuizBuilder({
  workspaceId,
  assignmentId,
  defaultTitle,
  footerAction,
  asset,
  onSaveAsset,
  onCancel,
  onImportQuiz,
  onDraftChange,
  hideSaveActions = false,
  fullscreen = false,
  hideToolbar = false,
  validationRequested = false,
  openGenerationRequest = 0,
  currentModuleId,
  courseModules,
  courseSourcesLoading = false,
}: {
  workspaceId: string;
  assignmentId?: string | undefined;
  defaultTitle?: string | undefined;
  footerAction?: React.ReactNode | undefined;
  asset?:
    { id?: string; title: string; passPercent: number; questions: QuizQuestion[] } | undefined;
  onSaveAsset?: ((draft: QuizDraft) => Promise<unknown>) | undefined;
  onCancel?: (() => void) | undefined;
  onImportQuiz?: (() => void) | undefined;
  onDraftChange?: ((draft: QuizDraft) => void) | undefined;
  hideSaveActions?: boolean | undefined;
  fullscreen?: boolean | undefined;
  hideToolbar?: boolean | undefined;
  validationRequested?: boolean | undefined;
  openGenerationRequest?: number | undefined;
  currentModuleId?: string | undefined;
  courseModules?: TheorySourceModule[] | undefined;
  courseSourcesLoading?: boolean | undefined;
}) {
  const { t, locale } = useLocale();
  const cache = useQueryClient();
  const assetMode = Boolean(onSaveAsset);
  const draftPath = `workspaces/${workspaceId}/course-labs/${assignmentId ?? "asset"}/quiz/draft`;
  const publishPath = `workspaces/${workspaceId}/course-labs/${assignmentId ?? "asset"}/quiz/publish`;
  const draft = useQuery({
    queryKey: ["api", "quiz-draft", workspaceId, assignmentId],
    queryFn: ({ signal }) => api<QuizDraft>(draftPath, { signal }),
    enabled: !assetMode && Boolean(assignmentId),
    retry: false,
  });
  const versions = useQuery({
    queryKey: ["api", "quiz-versions", workspaceId, assignmentId],
    queryFn: ({ signal }) =>
      api<Version[]>(`workspaces/${workspaceId}/course-labs/${assignmentId}/quiz/versions`, {
        signal,
      }),
    enabled: !assetMode && Boolean(assignmentId),
    retry: false,
  });

  const [lesson, setLesson] = useState(defaultTitle ?? "");
  const [passPercent, setPassPercent] = useState(asset?.passPercent ?? DEFAULT_PASS_PERCENT);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [selected, setSelected] = useState(0);
  const [tab, setTab] = useState<Tab>("questions");
  const [message, setMessage] = useState<{ en: string; vi: string } | null>(null);
  const [showValidation, setShowValidation] = useState(false);
  const [hasEditedQuestions, setHasEditedQuestions] = useState(false);
  const [sourceScope, setSourceScope] = useState<"current" | "course">("current");
  const [selectedTheoryIds, setSelectedTheoryIds] = useState<string[]>([]);
  const [sourceSearch, setSourceSearch] = useState("");
  const [expandedModuleIds, setExpandedModuleIds] = useState<string[]>([]);
  const [aiCountInput, setAiCountInput] = useState("5");
  const [generationOpen, setGenerationOpen] = useState(false);
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, number[]>>({});
  const hydrated = useRef(false);
  const draftChangeRef = useRef(onDraftChange);
  const theorySelectionMode = Boolean(currentModuleId);
  const theorySources = useMemo(
    () => theorySourcesFromModules(courseModules ?? []),
    [courseModules],
  );
  const eligibleTheorySources = useMemo(
    () => theorySources.filter(hasTheoryContent),
    [theorySources],
  );
  const currentModuleSources = useMemo(
    () => eligibleTheorySources.filter((source) => source.moduleId === currentModuleId),
    [currentModuleId, eligibleTheorySources],
  );
  const selectedTheorySet = useMemo(() => new Set(selectedTheoryIds), [selectedTheoryIds]);
  const aiCount = Number(aiCountInput);
  const validAiCount = Number.isInteger(aiCount) && aiCount >= 1 && aiCount <= 20;

  useEffect(() => {
    if (!generationOpen || !theorySelectionMode) return;
    setSourceScope("current");
    setSourceSearch("");
    setSelectedTheoryIds(currentModuleSources.map((source) => source.id));
    setExpandedModuleIds(currentModuleId ? [currentModuleId] : []);
  }, [generationOpen, theorySelectionMode, currentModuleId, currentModuleSources]);

  useEffect(() => {
    draftChangeRef.current = onDraftChange;
  }, [onDraftChange]);

  useEffect(() => {
    if (openGenerationRequest > 0) setGenerationOpen(true);
  }, [openGenerationRequest]);

  useEffect(() => {
    hydrated.current = false;
  }, [assignmentId, asset?.id]);

  useEffect(() => {
    if (hydrated.current) return;
    if (assetMode && asset) {
      setLesson(asset.title);
      setPassPercent(asset.passPercent ?? DEFAULT_PASS_PERCENT);
      setQuestions(asset.questions?.length ? asset.questions : [emptyQuestion()]);
      hydrated.current = true;
    } else if (draft.data) {
      setLesson(draft.data.lesson || defaultTitle || "");
      setPassPercent(draft.data.passPercent ?? DEFAULT_PASS_PERCENT);
      setQuestions(draft.data.questions ?? []);
      hydrated.current = true;
    } else if (draft.isError && draft.error instanceof ApiError && draft.error.status === 404) {
      setLesson((current) => current || defaultTitle || "");
      setPassPercent(DEFAULT_PASS_PERCENT);
      setQuestions([emptyQuestion()]);
      hydrated.current = true;
    }
  }, [asset, assetMode, defaultTitle, draft.data, draft.error, draft.isError]);

  useEffect(() => {
    if (!draftChangeRef.current || !hydrated.current) return;
    draftChangeRef.current({ lesson, passPercent, questions });
  }, [lesson, passPercent, questions]);

  const saveDraft = useMutation({
    mutationFn: () => {
      const payload = {
        lesson: lesson.trim() || defaultTitle?.trim() || "Quiz",
        passPercent,
        questions,
      };
      return onSaveAsset
        ? onSaveAsset(payload)
        : api<QuizDraft>(draftPath, { method: "PUT", body: JSON.stringify(payload) });
    },
    onSuccess: () => {
      setShowValidation(false);
      setMessage({ en: "Quiz draft saved.", vi: "Đã lưu bản nháp Quiz." });
      if (assetMode) onCancel?.();
      else
        void cache.invalidateQueries({
          queryKey: ["api", "quiz-draft", workspaceId, assignmentId],
        });
    },
  });
  const publish = useMutation({
    mutationFn: () => api<{ version: number }>(publishPath, { method: "POST" }),
    onSuccess: (result) => {
      setMessage({
        en: `Quiz version ${result.version} published.`,
        vi: `Đã công bố Quiz phiên bản ${result.version}.`,
      });
      void cache.invalidateQueries({ queryKey: ["api", "quiz-draft", workspaceId, assignmentId] });
      void cache.invalidateQueries({
        queryKey: ["api", "quiz-versions", workspaceId, assignmentId],
      });
      void cache.invalidateQueries({ queryKey: ["api", "course-quiz", workspaceId, assignmentId] });
      void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
    },
  });
  const generateFromTheory = useMutation({
    mutationFn: () =>
      api<{
        providerMode: string;
        sourceTheoryItems: number;
        sourceDiagramElements?: number;
        sourcesUsed?: string[];
        questions: QuizQuestion[];
      }>(
        assetMode
          ? `workspaces/${workspaceId}/quiz-assets/generate`
          : `workspaces/${workspaceId}/course-labs/${assignmentId}/quiz/generate`,
        {
          method: "POST",
          body: JSON.stringify({
            count: aiCount,
            locale,
            ...(theorySelectionMode
              ? {
                  includeTheory: true,
                  includeStaticDiagrams: false,
                  theoryItemIds: selectedTheoryIds,
                }
              : {
                  includeTheory: true,
                  includeStaticDiagrams: true,
                }),
          }),
        },
      ),
    onSuccess: (result) => {
      const incoming = result.questions ?? [];
      const kept = questions.filter((question) => question.prompt.trim());
      setQuestions([...kept, ...incoming]);
      setSelected(kept.length);
      setTab("questions");
      setShowValidation(false);
      setHasEditedQuestions(false);
      setGenerationOpen(false);
      const diagramCount = result.sourceDiagramElements ?? 0;
      setMessage({
        en: theorySelectionMode
          ? `Generated ${incoming.length} question(s) from ${selectedTheoryIds.length} selected theory lesson(s). Review before saving or publishing.`
          : `Generated ${incoming.length} source-grounded question(s) (${result.sourceTheoryItems} theory item(s), ${diagramCount} C1–C3 architecture element(s)). Review before saving or publishing.`,
        vi: theorySelectionMode
          ? `Đã tạo ${incoming.length} câu hỏi từ ${selectedTheoryIds.length} bài lý thuyết đã chọn. Hãy rà soát trước khi lưu hoặc công bố.`
          : `Đã tạo ${incoming.length} câu hỏi bám sát học liệu (${result.sourceTheoryItems} mục lý thuyết, ${diagramCount} thành phần sơ đồ C1–C3). Hãy rà soát trước khi lưu hoặc công bố.`,
      });
    },
  });

  const effectiveLesson = lesson.trim() || defaultTitle?.trim() || "Quiz";
  const errors = quizErrors({ lesson: effectiveLesson, passPercent, questions }, locale);
  const active = questions[selected];
  const activeErrors = active ? questionErrors(active, selected, locale) : [];
  const shouldShowQuestionStatus = showValidation || validationRequested || hasEditedQuestions;
  const questionStatuses = questions.map((question, index) =>
    questionErrors(question, index, locale),
  );
  const previewQuestionKey = (question: QuizQuestion, index: number) =>
    question.id ?? `question-${index}`;
  const togglePreviewAnswer = (
    question: QuizQuestion,
    questionIndex: number,
    optionIndex: number,
  ) => {
    const key = previewQuestionKey(question, questionIndex);
    setPreviewAnswers((current) => {
      const selectedOptions = current[key] ?? [];
      const nextOptions =
        question.type === "MULTI_CHOICE"
          ? selectedOptions.includes(optionIndex)
            ? selectedOptions.filter((value) => value !== optionIndex)
            : [...selectedOptions, optionIndex]
          : selectedOptions.includes(optionIndex)
            ? []
            : [optionIndex];
      return { ...current, [key]: nextOptions };
    });
  };

  const saveDraftNow = () => {
    setShowValidation(true);
    if (errors.length) {
      setMessage(null);
      return;
    }
    if (!lesson.trim()) setLesson(effectiveLesson);
    saveDraft.mutate();
  };
  const publishNow = async () => {
    setShowValidation(true);
    if (errors.length) {
      setMessage(null);
      return;
    }
    if (!lesson.trim()) setLesson(effectiveLesson);
    try {
      await saveDraft.mutateAsync();
      await publish.mutateAsync();
    } catch {
      // Mutation errors render below.
    }
  };

  const update = (index: number, patch: Partial<QuizQuestion>) => {
    setMessage(null);
    setHasEditedQuestions(true);
    setQuestions((current) =>
      current.map((question, position) =>
        position === index ? { ...question, ...patch } : question,
      ),
    );
  };
  const add = (type: QuizQuestionType) => {
    setMessage(null);
    setHasEditedQuestions(true);
    setQuestions((current) => [...current, emptyQuestion(type)]);
    setSelected(questions.length);
  };
  const remove = (index: number) => {
    setMessage(null);
    setHasEditedQuestions(true);
    setQuestions((current) => current.filter((_, position) => position !== index));
    setSelected((current) => Math.max(0, Math.min(current, questions.length - 2)));
  };
  const duplicate = (index: number) => {
    setMessage(null);
    setHasEditedQuestions(true);
    const copy = { ...questions[index]!, options: [...questions[index]!.options] };
    setQuestions((current) => [...current.slice(0, index + 1), copy, ...current.slice(index + 1)]);
    setSelected(index + 1);
  };
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setMessage(null);
    setHasEditedQuestions(true);
    setQuestions((current) => {
      const copy = [...current];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });
    setSelected(target);
  };
  const changeType = (type: QuizQuestionType) => {
    if (!active) return;
    if (type === "TRUE_FALSE") {
      const base = emptyQuestion(type);
      update(selected, {
        ...base,
        prompt: active.prompt,
        explanation: active.explanation ?? "",
        points: active.points ?? 1,
      });
      return;
    }
    const existingOptions = active.options.length >= 2 ? [...active.options] : ["", ""];
    if (type === "MULTI_CHOICE") {
      const firstCorrect =
        active.correctOption != null && active.correctOption < existingOptions.length
          ? active.correctOption
          : null;
      update(selected, {
        type,
        options: existingOptions,
        correctOptions: active.correctOptions?.length
          ? active.correctOptions
          : firstCorrect == null
            ? []
            : [firstCorrect],
        correctOption: null,
      });
    } else {
      const firstCorrect =
        active.correctOptions?.[0] ??
        (active.correctOption != null && active.correctOption < existingOptions.length
          ? active.correctOption
          : null);
      update(selected, {
        type,
        options: existingOptions,
        correctOption: firstCorrect,
        correctOptions: null,
      });
    }
  };
  const setCorrect = (optionIndex: number, checked: boolean) => {
    if (!active) return;
    if (active.type === "MULTI_CHOICE") {
      const current = active.correctOptions ?? [];
      update(selected, {
        correctOptions: checked
          ? [...new Set([...current, optionIndex])].sort((left, right) => left - right)
          : current.filter((value) => value !== optionIndex),
      });
    } else {
      update(selected, { correctOption: optionIndex });
    }
  };
  if (!assetMode && draft.isPending) {
    return <p className="text-sm text-muted-foreground">{t("Loading Quiz…", "Đang tải Quiz…")}</p>;
  }

  return (
    <section
      className={
        fullscreen
          ? "mavis-create-quiz-editor min-h-0 min-w-0 flex-1 overflow-hidden rounded-none border-0 bg-transparent p-5 lg:p-6"
          : "min-w-0 space-y-4 overflow-x-hidden rounded-xl border bg-card p-5"
      }
    >
      {!hideToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Library className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold">{t("Quiz", "Quiz")}</h2>
            <Badge variant={!assetMode && versions.data?.length ? "success" : "secondary"}>
              {!assetMode && versions.data?.length
                ? `v${versions.data[0]!.version}`
                : t("Draft", "Bản nháp")}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onImportQuiz && (
              <Button type="button" size="sm" variant="default" onClick={onImportQuiz}>
                {t("Import Quiz", "Nhập Quiz")}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={generateFromTheory.isPending}
              onClick={() => setGenerationOpen(true)}
            >
              <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
              {generateFromTheory.isPending
                ? t("Generating…", "Đang tạo…")
                : t("Generate from materials", "AI tạo từ học liệu")}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={generationOpen}
        onOpenChange={(open) => {
          setGenerationOpen(open);
          if (!open) generateFromTheory.reset();
        }}
      >
        <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Generate Quiz from materials", "Tạo Quiz từ học liệu")}</DialogTitle>
            <DialogDescription>
              {t(
                "Choose the learning materials used to ground the generated questions.",
                "Chọn học liệu dùng làm căn cứ để tạo câu hỏi.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
            {theorySelectionMode ? (
              <>
                {courseSourcesLoading && (
                  <p className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
                    {t("Loading theory lessons…", "Đang tải các bài lý thuyết…")}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 rounded-lg border bg-muted/30 p-2">
                  {(
                    [
                      ["current", t("Current chapter", "Chapter hiện tại")],
                      ["course", t("Entire course", "Toàn bộ khóa học")],
                    ] as const
                  ).map(([scope, label]) => (
                    <Button
                      key={scope}
                      type="button"
                      size="sm"
                      variant={sourceScope === scope ? "default" : "outline"}
                      onClick={() => setSourceScope(scope)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>

                {sourceScope === "course" && (
                  <label className="relative block">
                    <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                    <Input
                      className="pl-9"
                      value={sourceSearch}
                      onChange={(event) => setSourceSearch(event.target.value)}
                      placeholder={t(
                        "Search theory lessons or chapters…",
                        "Tìm bài lý thuyết hoặc chapter…",
                      )}
                      aria-label={t("Search theory lessons", "Tìm bài lý thuyết")}
                    />
                  </label>
                )}

                {(() => {
                  const normalizedSearch = sourceSearch.trim().toLowerCase();
                  const modules = (courseModules ?? [])
                    .slice()
                    .sort((left, right) => left.position - right.position)
                    .map((module) => {
                      const moduleSources = eligibleTheorySources.filter(
                        (source) => source.moduleId === module.id,
                      );
                      const visibleSources = moduleSources.filter((source) =>
                        sourceScope === "current"
                          ? source.moduleId === currentModuleId
                          : !normalizedSearch ||
                            source.title.toLowerCase().includes(normalizedSearch) ||
                            module.title.toLowerCase().includes(normalizedSearch),
                      );
                      return { module, moduleSources, visibleSources };
                    })
                    .filter(({ visibleSources }) => visibleSources.length > 0);
                  const visibleIds = modules.flatMap(({ visibleSources }) =>
                    visibleSources.map((source) => source.id),
                  );
                  const allVisibleSelected =
                    visibleIds.length > 0 && visibleIds.every((id) => selectedTheorySet.has(id));
                  const someVisibleSelected = visibleIds.some((id) => selectedTheorySet.has(id));
                  const toggleIds = (ids: string[], checked: boolean) => {
                    setSelectedTheoryIds((current) => {
                      const next = new Set(current);
                      ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
                      return [...next];
                    });
                    if (generateFromTheory.error) generateFromTheory.reset();
                  };
                  return (
                    <div className="space-y-2 rounded-lg border p-2 text-sm">
                      <div className="flex items-center justify-between gap-3 border-b px-2 pb-2">
                        <label className="flex items-center gap-2 font-medium">
                          <ChapterCheckbox
                            checked={allVisibleSelected}
                            indeterminate={!allVisibleSelected && someVisibleSelected}
                            label={t(
                              "Select all visible theory lessons",
                              "Chọn tất cả bài lý thuyết đang hiển thị",
                            )}
                            onChange={(checked) => toggleIds(visibleIds, checked)}
                          />
                          <span>{t("Select all", "Chọn tất cả")}</span>
                        </label>
                        <span className="text-xs text-muted-foreground">
                          {selectedTheoryIds.length} {t("selected", "đã chọn")}
                        </span>
                      </div>
                      {modules.map(({ module, moduleSources, visibleSources }) => {
                        const expanded =
                          expandedModuleIds.includes(module.id) || sourceScope === "current";
                        const ids = visibleSources.map((source) => source.id);
                        const selectedCount = ids.filter((id) => selectedTheorySet.has(id)).length;
                        return (
                          <div key={module.id} className="rounded-md border bg-muted/20">
                            <div className="flex items-center gap-2 px-2 py-2">
                              <button
                                type="button"
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                                aria-label={
                                  expanded
                                    ? t("Collapse chapter", "Thu gọn chapter")
                                    : t("Expand chapter", "Mở chapter")
                                }
                                onClick={() =>
                                  setExpandedModuleIds((current) =>
                                    current.includes(module.id)
                                      ? current.filter((id) => id !== module.id)
                                      : [...current, module.id],
                                  )
                                }
                              >
                                {expanded ? (
                                  <ChevronDown className="size-4" />
                                ) : (
                                  <ChevronRight className="size-4" />
                                )}
                              </button>
                              <ChapterCheckbox
                                checked={ids.length > 0 && selectedCount === ids.length}
                                indeterminate={selectedCount > 0 && selectedCount < ids.length}
                                label={t(
                                  `Select all theory lessons in ${module.title}`,
                                  `Chọn tất cả bài lý thuyết trong ${module.title}`,
                                )}
                                onChange={(checked) => toggleIds(ids, checked)}
                              />
                              <span className="font-medium">{module.title}</span>
                              {module.id === currentModuleId && (
                                <Badge variant="secondary">{t("Current", "Hiện tại")}</Badge>
                              )}
                              <span className="ml-auto text-xs text-muted-foreground">
                                {selectedCount}/{moduleSources.length}
                              </span>
                            </div>
                            {expanded && (
                              <div className="space-y-1 border-t px-2 py-1">
                                {visibleSources.map((source) => (
                                  <label
                                    key={source.id}
                                    className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selectedTheorySet.has(source.id)}
                                      onChange={(event) =>
                                        toggleIds([source.id], event.target.checked)
                                      }
                                    />
                                    <span className="min-w-0 flex-1 truncate">{source.title}</span>
                                  </label>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {!modules.length && (
                        <p className="px-2 py-3 text-sm text-muted-foreground">
                          {sourceScope === "current"
                            ? t(
                                "This chapter has no theory lessons with content. Choose Entire course to select another chapter.",
                                "Chapter này chưa có bài lý thuyết có nội dung. Hãy chọn Toàn bộ khóa học để chọn chapter khác.",
                              )
                            : t(
                                "No theory lessons match your search.",
                                "Không có bài lý thuyết phù hợp với tìm kiếm.",
                              )}
                        </p>
                      )}
                      {sourceScope === "course" &&
                        selectedTheoryIds.some((id) => !visibleIds.includes(id)) && (
                          <p className="px-2 py-1 text-xs text-muted-foreground">
                            {t(
                              "Selections from other chapters are preserved.",
                              "Các lựa chọn ở chapter khác vẫn được giữ lại.",
                            )}
                          </p>
                        )}
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
                {t(
                  "Select theory lessons or static diagrams to ground the generated questions.",
                  "Chọn bài lý thuyết hoặc sơ đồ tĩnh làm căn cứ tạo câu hỏi.",
                )}
              </div>
            )}
            <label className="flex items-center justify-between gap-3 text-sm font-medium">
              <span>{t("Questions", "Số câu")}</span>
              <Input
                aria-label={t("AI question count", "Số câu AI tạo")}
                className="w-20 text-center"
                type="number"
                min={1}
                max={20}
                value={aiCountInput}
                onChange={(event) => setAiCountInput(event.target.value)}
              />
            </label>
            {!validAiCount && (
              <p className="text-xs text-destructive">
                {t("Enter a whole number from 1 to 20.", "Nhập số nguyên từ 1 đến 20.")}
              </p>
            )}
            {generateFromTheory.error && (
              <p role="alert" className="text-xs text-destructive">
                {localizeQuizGenerationError(generateFromTheory.error.message, t) ||
                  getLocalizedErrorMessage(generateFromTheory.error, locale)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setGenerationOpen(false)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              disabled={
                generateFromTheory.isPending ||
                courseSourcesLoading ||
                !validAiCount ||
                (theorySelectionMode && selectedTheoryIds.length === 0)
              }
              onClick={() => generateFromTheory.mutate()}
            >
              <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
              {generateFromTheory.isPending
                ? t("Generating…", "Đang tạo…")
                : t("Generate Quiz", "Tạo Quiz")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {!generationOpen && generateFromTheory.error && (
        <p role="alert" className="text-xs text-destructive">
          {localizeQuizGenerationError(generateFromTheory.error.message, t) ||
            getLocalizedErrorMessage(generateFromTheory.error, locale)}
        </p>
      )}
      {!assetMode &&
        draft.isError &&
        !(draft.error instanceof ApiError && draft.error.status === 404) && (
          <p role="alert" className="text-xs text-destructive">
            {getLocalizedErrorMessage(draft.error, locale)}
          </p>
        )}

      {tab !== "preview" && (
        <div className="mavis-create-quiz-title-field min-w-0">
          <label className="block space-y-1 text-xs font-medium">
            <span>{t("Quiz title", "Tiêu đề Quiz")}</span>
            <Input
              value={lesson}
              onChange={(event) => {
                setLesson(event.target.value);
                setMessage(null);
              }}
            />
          </label>
        </div>
      )}

      <div className="mavis-create-quiz-tabs flex flex-wrap gap-1 border-b pb-2" role="tablist">
        {(
          [
            ["questions", t("Quiz editor", "Trình soạn Quiz"), ListChecks],
            ["preview", t("Student preview", "Xem trước như sinh viên"), Eye],
            ...(!assetMode ? [["versions", t("Versions", "Phiên bản"), History]] : []),
          ] as Array<[Tab, string, typeof ListChecks]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`relative inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${
              tab === id
                ? "bg-primary/10 text-primary after:absolute after:inset-x-2 after:-bottom-[0.55rem] after:h-0.5 after:rounded-full after:bg-primary"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {tab === "questions" && (
        <div className="mavis-create-quiz-question-workspace grid min-w-0 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <div className="mavis-create-quiz-question-list min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <h3 className="text-base font-bold">{t("Questions", "Câu hỏi")}</h3>
              <Badge variant="secondary">{questions.length}</Badge>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full justify-center"
              onClick={() => add("SINGLE_CHOICE")}
            >
              <Plus className="mr-1 size-3.5" aria-hidden="true" />
              {t("Add question", "Thêm câu hỏi")}
            </Button>
            <ol className="mavis-create-quiz-question-list-items space-y-1">
              {questions.map((question, index) => {
                const hasQuestionError =
                  shouldShowQuestionStatus && questionStatuses[index]!.length > 0;
                return (
                  <li key={index}>
                    <button
                      type="button"
                      onClick={() => setSelected(index)}
                      className={`min-w-0 w-full rounded-md border px-2 py-2 text-left text-xs ${
                        hasQuestionError
                          ? "border-amber-300 bg-amber-50/60"
                          : selected === index
                            ? "border-primary bg-primary/5"
                            : "hover:bg-muted/50"
                      }`}
                    >
                      <span className="flex items-start gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-semibold">
                            {index + 1}.{" "}
                            {question.prompt || t("Untitled question", "Câu hỏi chưa có tiêu đề")}
                          </span>
                          <span className="block text-muted-foreground">
                            {t(TYPE_LABELS[question.type].en, TYPE_LABELS[question.type].vi)} ·{" "}
                            {question.points ?? 1} {t("pt", "điểm")}
                          </span>
                        </span>
                        {hasQuestionError ? (
                          <CircleAlert
                            className="mt-0.5 size-4 shrink-0 text-amber-600"
                            aria-label={t("Incomplete", "Chưa hoàn tất")}
                          />
                        ) : (
                          <CircleCheck
                            className="mt-0.5 size-4 shrink-0 text-emerald-600"
                            aria-label={t("Complete", "Đã hoàn tất")}
                          />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          {active ? (
            <div
              className={`mavis-create-quiz-question-editor min-w-0 space-y-3 rounded-lg border p-4 ${
                showValidation && activeErrors.length > 0 ? "border-destructive" : ""
              }`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-slate-950">
                  {t("Question", "Câu hỏi")} {selected + 1}
                </h3>
                <select
                  aria-label={t("Question type", "Loại câu hỏi")}
                  className="rounded-md border bg-background px-2 py-1 text-sm"
                  value={active.type}
                  onChange={(event) => changeType(event.target.value as QuizQuestionType)}
                >
                  {(["SINGLE_CHOICE", "MULTI_CHOICE", "TRUE_FALSE"] as const).map((type) => (
                    <option key={type} value={type}>
                      {t(TYPE_LABELS[type].en, TYPE_LABELS[type].vi)}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-2 text-sm font-medium">
                  <span>{t("Points", "Điểm")}</span>
                  <Input
                    className="h-9 w-20"
                    type="number"
                    min={1}
                    max={100}
                    value={active.points ?? 1}
                    aria-label={t("Question points", "Điểm câu hỏi")}
                    onChange={(event) =>
                      update(selected, {
                        points: Math.min(
                          100,
                          Math.max(1, Math.round(Number(event.target.value) || 1)),
                        ),
                      })
                    }
                  />
                </label>
                <div className="ml-auto flex flex-wrap gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={selected === 0}
                    aria-label={t("Move question up", "Chuyển câu lên")}
                    title={t("Move up", "Chuyển lên")}
                    onClick={() => move(selected, -1)}
                  >
                    <ChevronUp className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={selected >= questions.length - 1}
                    aria-label={t("Move question down", "Chuyển câu xuống")}
                    title={t("Move down", "Chuyển xuống")}
                    onClick={() => move(selected, 1)}
                  >
                    <ChevronDown className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t("Duplicate question", "Nhân bản câu hỏi")}
                    title={t("Duplicate", "Nhân bản")}
                    onClick={() => duplicate(selected)}
                  >
                    <Copy className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={questions.length <= 1}
                    aria-label={t("Delete question", "Xóa câu hỏi")}
                    title={t("Delete", "Xóa")}
                    onClick={() => remove(selected)}
                  >
                    <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <label className="space-y-1 text-xs font-medium">
                <span>{t("Question prompt", "Nội dung câu hỏi")}</span>
                <Textarea
                  rows={2}
                  placeholder={t("Enter question prompt…", "Nhập nội dung câu hỏi…")}
                  value={active.prompt}
                  onChange={(event) => update(selected, { prompt: event.target.value })}
                />
              </label>

              <div className="space-y-2">
                <p className="text-xs font-medium">
                  {t("Options and correct answer", "Đáp án và đáp án đúng")}
                </p>
                {active.options.map((option, optionIndex) => {
                  const correct =
                    active.type === "MULTI_CHOICE"
                      ? (active.correctOptions ?? []).includes(optionIndex)
                      : active.correctOption === optionIndex;
                  return (
                    <div
                      key={optionIndex}
                      className={`flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 transition-colors ${
                        correct ? "border-emerald-400 bg-emerald-50" : "border-transparent"
                      }`}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-slate-100 text-sm font-bold text-slate-700">
                        {String.fromCharCode(65 + optionIndex)}
                      </span>
                      <input
                        type={active.type === "MULTI_CHOICE" ? "checkbox" : "radio"}
                        name={`correct-${selected}`}
                        aria-label={t("Correct option", "Đáp án đúng")}
                        checked={correct}
                        onChange={(event) => setCorrect(optionIndex, event.target.checked)}
                      />
                      <Input
                        className="min-w-0 flex-1"
                        value={option}
                        placeholder={`${t("Option", "Đáp án")} ${optionIndex + 1}`}
                        aria-label={`${t("Option", "Đáp án")} ${optionIndex + 1}`}
                        onChange={(event) => {
                          const options = [...active.options];
                          options[optionIndex] = event.target.value;
                          update(selected, { options });
                        }}
                      />
                      {active.type !== "TRUE_FALSE" && active.options.length > 2 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`${t("Remove option", "Xóa đáp án")} ${optionIndex + 1}`}
                          title={t("Remove option", "Xóa đáp án")}
                          onClick={() => {
                            update(selected, {
                              options: active.options.filter(
                                (_, position) => position !== optionIndex,
                              ),
                              ...(active.type === "MULTI_CHOICE"
                                ? {
                                    correctOptions: (active.correctOptions ?? [])
                                      .filter((value) => value !== optionIndex)
                                      .map((value) => (value > optionIndex ? value - 1 : value)),
                                  }
                                : {
                                    correctOption:
                                      active.correctOption === optionIndex
                                        ? 0
                                        : (active.correctOption ?? 0) > optionIndex
                                          ? (active.correctOption ?? 0) - 1
                                          : (active.correctOption ?? 0),
                                  }),
                            });
                          }}
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  );
                })}
                {active.type !== "TRUE_FALSE" && active.options.length < 8 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-primary hover:bg-primary/10 hover:text-primary"
                    onClick={() => update(selected, { options: [...active.options, ""] })}
                  >
                    <Plus className="mr-1 size-3.5" aria-hidden="true" />
                    {t("Add option", "Thêm đáp án")}
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                <label className="space-y-1 text-xs font-medium">
                  <span>{t("Explanation (optional)", "Giải thích (tùy chọn)")}</span>
                  <Textarea
                    rows={3}
                    placeholder={t("Why this answer is correct…", "Giải thích ngắn cho đáp án…")}
                    value={active.explanation ?? ""}
                    onChange={(event) => update(selected, { explanation: event.target.value })}
                  />
                </label>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("Add a question to start.", "Thêm câu hỏi để bắt đầu.")}
            </p>
          )}
        </div>
      )}

      {tab === "preview" && (
        <div className="mavis-create-quiz-preview min-h-0 flex-1 overflow-y-auto">
          <div className="mavis-create-quiz-preview-container">
            <header className="mavis-create-quiz-preview-info">
              <div className="min-w-0">
                <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-blue-700">
                  {t("Student preview", "Xem trước như sinh viên")}
                </p>
                <h3 className="mavis-create-quiz-preview-title">
                  {lesson.trim() || t("Untitled quiz", "Quiz chưa có tiêu đề")}
                </h3>
                <div
                  className="mavis-create-quiz-preview-meta"
                  aria-label={t("Quiz information", "Thông tin Quiz")}
                >
                  <span>
                    {questions.length} {t("questions", "câu hỏi")}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {questions.reduce((sum, question) => sum + (question.points ?? 1), 0)}{" "}
                    {t("points", "điểm")}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t("Passing score", "Điểm đạt")}: {passPercent}%
                  </span>
                </div>
              </div>
              <label className="mavis-create-quiz-answer-key">
                <span>{t("Show answer key", "Hiện đáp án đúng")}</span>
                <Switch
                  checked={showAnswerKey}
                  onCheckedChange={setShowAnswerKey}
                  aria-label={t("Show answer key", "Hiện đáp án đúng")}
                />
              </label>
            </header>

            <ol className="mavis-create-quiz-preview-questions">
              {questions.map((question, index) => {
                const questionKey = previewQuestionKey(question, index);
                const selectedOptions = previewAnswers[questionKey] ?? [];
                return (
                  <li
                    key={question.id ?? `preview-${index}`}
                    className="mavis-create-quiz-preview-card"
                  >
                    <div className="mavis-create-quiz-preview-question-header">
                      <span>
                        {t("Question", "Câu hỏi")} {index + 1}
                      </span>
                      <span>
                        {question.points ?? 1} {t("point", "điểm")}
                      </span>
                    </div>
                    <h4 className="mavis-create-quiz-preview-prompt">
                      {question.prompt || t("Untitled question", "Câu hỏi chưa có tiêu đề")}
                    </h4>
                    <div
                      className="mavis-create-quiz-preview-options"
                      role="group"
                      aria-label={`${t("Question", "Câu hỏi")} ${index + 1}`}
                    >
                      {question.options.map((option, optionIndex) => {
                        const correct =
                          question.type === "MULTI_CHOICE"
                            ? (question.correctOptions ?? []).includes(optionIndex)
                            : question.correctOption === optionIndex;
                        const selectedOption = selectedOptions.includes(optionIndex);
                        const incorrectSelected = showAnswerKey && selectedOption && !correct;
                        const stateClass =
                          showAnswerKey && correct
                            ? "mavis-create-quiz-preview-option-correct"
                            : incorrectSelected
                              ? "mavis-create-quiz-preview-option-incorrect"
                              : selectedOption
                                ? "mavis-create-quiz-preview-option-selected"
                                : "";
                        const OptionControl =
                          question.type === "MULTI_CHOICE" ? "checkbox" : "radio";
                        return (
                          <label
                            key={`${questionKey}-${optionIndex}`}
                            className={`mavis-create-quiz-preview-option ${stateClass}`}
                          >
                            <input
                              type={OptionControl}
                              name={`preview-${questionKey}`}
                              checked={selectedOption}
                              onChange={() => togglePreviewAnswer(question, index, optionIndex)}
                              aria-label={`${String.fromCharCode(65 + optionIndex)}. ${option || t("Empty option", "Lựa chọn trống")}`}
                            />
                            <span
                              className="mavis-create-quiz-preview-option-letter"
                              aria-hidden="true"
                            >
                              {String.fromCharCode(65 + optionIndex)}
                            </span>
                            <span className="min-w-0 flex-1 break-words">
                              {option || t("Empty option", "Lựa chọn trống")}
                            </span>
                            {showAnswerKey && correct && (
                              <CircleCheck
                                className="size-4 shrink-0 text-emerald-700"
                                aria-label={t("Correct", "Đúng")}
                              />
                            )}
                            {incorrectSelected && (
                              <X
                                className="size-4 shrink-0 text-red-700"
                                aria-label={t("Incorrect", "Sai")}
                              />
                            )}
                          </label>
                        );
                      })}
                    </div>
                    {showAnswerKey && question.explanation?.trim() && (
                      <div className="mavis-create-quiz-preview-explanation">
                        <Info className="mt-0.5 size-4 shrink-0 text-blue-700" aria-hidden="true" />
                        <p>
                          <span className="font-semibold">{t("Explanation", "Giải thích")}:</span>{" "}
                          {question.explanation}
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}

      {!assetMode && tab === "versions" && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <History className="size-4 text-primary" aria-hidden="true" />
            <h3 className="font-semibold">{t("Published versions", "Phiên bản đã công bố")}</h3>
          </div>
          {versions.isPending && (
            <p className="text-sm text-muted-foreground">
              {t("Loading versions…", "Đang tải phiên bản…")}
            </p>
          )}
          {versions.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getLocalizedErrorMessage(versions.error, locale)}
            </p>
          )}
          {!versions.isPending && !versions.isError && !versions.data?.length && (
            <p className="text-sm text-muted-foreground">
              {t("No published Quiz yet.", "Chưa công bố Quiz.")}
            </p>
          )}
          <ul className="divide-y rounded-lg border">
            {versions.data?.map((version) => (
              <li key={version.version} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <Badge variant="outline">v{version.version}</Badge>
                <span className="min-w-0 flex-1 truncate">{version.lesson}</span>
                <span className="text-xs text-muted-foreground">
                  {version.passPercent}% · {formatLocalizedDateTime(version.publishedAt, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showValidation && errors.length > 0 && (
        <ul
          role="alert"
          className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
        >
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      {message && (
        <p role="status" className="break-words text-sm text-success">
          {t(message.en, message.vi)}
        </p>
      )}
      {saveDraft.error && (
        <p role="alert" className="text-sm text-destructive">
          {getLocalizedErrorMessage(saveDraft.error, locale)}
        </p>
      )}
      {!assetMode && publish.error && (
        <p role="alert" className="text-sm text-destructive">
          {getLocalizedErrorMessage(publish.error, locale)}
        </p>
      )}

      {!hideSaveActions && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          {assetMode && onCancel && (
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              {t("Cancel", "Hủy")}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={saveDraft.isPending}
            onClick={saveDraftNow}
          >
            <Save className="mr-1 size-4" aria-hidden="true" />
            {saveDraft.isPending
              ? t("Saving…", "Đang lưu…")
              : assetMode
                ? t("Save quiz", "Lưu Quiz")
                : t("Save draft", "Lưu nháp")}
          </Button>
          {!assetMode && (
            <Button
              type="button"
              size="sm"
              disabled={publish.isPending || saveDraft.isPending}
              onClick={() => void publishNow()}
            >
              {publish.isPending
                ? t("Publishing…", "Đang công bố…")
                : t("Publish version", "Công bố phiên bản")}
            </Button>
          )}
          {footerAction}
        </div>
      )}
    </section>
  );
}
