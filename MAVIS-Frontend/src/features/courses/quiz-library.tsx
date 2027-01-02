"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  FileText,
  FileQuestion,
  FileUp,
  Library,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/forms";
import { ErrorState } from "@/components/shared/request-state";
import { QuizBuilder } from "@/features/assignments/quiz-builder";
import {
  detectQuizImportFormat,
  emptyQuestion,
  parseNotebookLmQuiz,
  parseQuizCsv,
  parseQuizJson,
  type QuizDraft,
  type QuizImportFormat,
  type QuizQuestion,
} from "@/features/assignments/quiz-types";
import { api } from "@/lib/mainflow-api";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseSetupFlowFrame } from "./course-setup-flow-navigation";
import { useCourseAuthoring } from "@/features/workspaces/course-access";

type QuizAsset = {
  id: string;
  sourceAssetId?: string | null;
  title: string;
  description: string | null;
  passPercent: number;
  questions: QuizQuestion[];
  updatedAt: string;
};
type QuizCatalog = {
  reusableQuizzes: Array<{
    id: string;
    sourceWorkspaceId: string;
    sourceWorkspaceName: string;
    title: string;
    description: string | null;
    passPercent: number;
    questions: QuizQuestion[];
    updatedAt: string;
  }>;
};
const NEW_ASSET: QuizAsset = {
  id: "new",
  title: "",
  description: "",
  passPercent: 80,
  questions: [emptyQuestion()],
  updatedAt: "",
};

type QuizLibraryProps = {
  workspaceId: string;
  embedded?: boolean;
  className?: string;
  moduleTitle?: string;
  currentModuleId?: string;
  composer?: {
    quizAssetId: string;
    title: string;
    description: string;
    passPercent: number;
    questions: QuizQuestion[];
    validationRequested?: boolean;
    onCancel?: () => void;
    onChange: (draft: {
      quizAssetId: string;
      title: string;
      description: string;
      passPercent: number;
      questions: QuizQuestion[];
    }) => void;
  };
};

export function QuizLibrary({
  workspaceId,
  embedded = false,
  className,
  moduleTitle,
  currentModuleId,
  composer,
}: QuizLibraryProps) {
  const params = useSearchParams();
  const flowMode = params?.get("flow") === "setup" ? "setup" : "content";
  const { locale, t } = useLocale();
  const cache = useQueryClient();
  const [editing, setEditing] = useState<QuizAsset | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogTab, setCatalogTab] = useState<"current" | "other">("current");
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<QuizImportFormat | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importText, setImportText] = useState("");
  const [importErrors, setImportErrors] = useState<Array<{ en: string; vi: string } | unknown>>([]);
  const importFileInput = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [deleteTarget, setDeleteTarget] = useState<QuizAsset | null>(null);
  const [generateRequest, setGenerateRequest] = useState(0);
  const courseAuthoring = useCourseAuthoring(workspaceId, Boolean(currentModuleId));

  const hasComposer = Boolean(composer);
  const composerQuizAssetId = composer?.quizAssetId ?? "";
  const composerTitle = composer?.title ?? "";
  const composerDescription = composer?.description ?? "";
  const composerPassPercent = composer?.passPercent ?? 70;
  const composerQuestionsJson = JSON.stringify(composer?.questions ?? []);

  useEffect(() => {
    if (!hasComposer) return;
    const parsedQuestions = JSON.parse(composerQuestionsJson) as QuizQuestion[];
    setEditing((current) => {
      const next = {
        id: composerQuizAssetId || "composer",
        title: composerTitle,
        description: composerDescription,
        passPercent: composerPassPercent,
        questions: parsedQuestions.length ? parsedQuestions : [emptyQuestion()],
        updatedAt: "",
      };
      return current &&
        current.id === next.id &&
        current.title === next.title &&
        current.description === next.description &&
        current.passPercent === next.passPercent &&
        JSON.stringify(current.questions) === JSON.stringify(next.questions)
        ? current
        : next;
    });
  }, [
    hasComposer,
    composerQuizAssetId,
    composerTitle,
    composerDescription,
    composerPassPercent,
    composerQuestionsJson,
  ]);

  const assets = useQuery({
    queryKey: ["api", "quiz-assets", workspaceId],
    queryFn: ({ signal }) => api<QuizAsset[]>(`workspaces/${workspaceId}/quiz-assets`, { signal }),
  });
  const catalog = useQuery({
    queryKey: ["api", "quiz-catalog", workspaceId],
    queryFn: ({ signal }) =>
      api<QuizCatalog>(`workspaces/${workspaceId}/quiz-assets/catalog`, { signal }),
    enabled: Boolean(workspaceId && catalogOpen),
    retry: false,
  });
  const existingTitles = useMemo(
    () => new Set((assets.data ?? []).map((item) => item.sourceAssetId).filter(Boolean)),
    [assets.data],
  );
  const invalidate = async () =>
    cache.invalidateQueries({ queryKey: ["api", "quiz-assets", workspaceId] });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api<null>(`workspaces/${workspaceId}/quiz-assets/${id}`, { method: "DELETE" }),
    onSuccess: () => void invalidate(),
  });
  const importPreset = useMutation({
    mutationFn: (preset: Omit<QuizAsset, "id" | "updatedAt">) =>
      api<QuizAsset>(`workspaces/${workspaceId}/quiz-assets`, {
        method: "POST",
        body: JSON.stringify(preset),
      }),
    onSuccess: (asset) => {
      void invalidate();
      if (composer) {
        setEditing(asset);
        composer.onChange({
          quizAssetId: asset.id,
          title: asset.title,
          description: asset.description ?? "",
          passPercent: asset.passPercent,
          questions: asset.questions,
        });
        setCatalogOpen(false);
      }
      setError(null);
    },
    onError: (cause) => setError(cause),
  });
  const saveAsset = async (draft: QuizDraft) => {
    const isUpdate = Boolean(editing && editing.id !== "new");
    const saved = await api<QuizAsset>(
      isUpdate
        ? `workspaces/${workspaceId}/quiz-assets/${editing!.id}`
        : `workspaces/${workspaceId}/quiz-assets`,
      {
        method: isUpdate ? "PUT" : "POST",
        body: JSON.stringify({
          title: draft.lesson,
          description: editing?.description ?? "",
          passPercent: draft.passPercent,
          questions: draft.questions,
          sourceAssetId: editing?.sourceAssetId ?? null,
        }),
      },
    );
    await invalidate();
    setError(null);
    return saved;
  };
  const resetImportDialog = () => {
    setImportFile(null);
    setImportText("");
    setImportFormat(null);
    setImportErrors([]);
    if (importFileInput.current) importFileInput.current.value = "";
  };

  const readImportFile = (file: File | undefined) => {
    if (!file) return;
    setImportFile(file);
    setImportErrors([]);
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (!extension || !["json", "csv", "md", "markdown", "txt"].includes(extension)) {
      setImportText("");
      setImportFormat(null);
      setImportErrors([
        {
          en: "Unsupported file format.",
          vi: "Định dạng tệp không được hỗ trợ.",
        },
      ]);
      return;
    }
    void file.text().then((text) => {
      setImportText(text);
      setImportFormat(detectQuizImportFormat(text));
    });
  };

  const submitImportedQuiz = () => {
    setImportErrors([]);
    if (!importFormat) {
      setImportErrors([
        {
          en: "Unable to detect the quiz format. Please select a format.",
          vi: "Không thể xác định định dạng Quiz. Vui lòng chọn định dạng.",
        },
      ]);
      return;
    }
    try {
      const parseWithLocale = (targetLocale: "en" | "vi") =>
        importFormat === "json"
          ? parseQuizJson(importText, targetLocale)
          : importFormat === "csv"
            ? parseQuizCsv(importText, targetLocale)
            : parseNotebookLmQuiz(importText, targetLocale);
      const parsedEn = parseWithLocale("en");
      const parsedVi = parseWithLocale("vi");
      const fileTitle = importFile?.name.replace(/\.[^.]+$/, "").trim();
      const title = parsedEn.draft.lesson.trim() || fileTitle || "Untitled Quiz";
      const errors: Array<{ en: string; vi: string }> = parsedEn.errors.map((enMsg, index) => ({
        en: enMsg,
        vi: parsedVi.errors[index] ?? enMsg,
      }));
      if (!title) {
        errors.unshift({
          en: "Quiz title is required for this import.",
          vi: "Cần có tiêu đề Quiz khi nhập.",
        });
      }
      if (errors.length) {
        setImportErrors(errors);
        return;
      }
      if (composer) {
        const nextEditing = {
          ...NEW_ASSET,
          id: composer.quizAssetId || "composer",
          title,
          description: composer.description,
          passPercent: parsedEn.draft.passPercent,
          questions: parsedEn.draft.questions,
        };
        setEditing(nextEditing);
        composer.onChange({
          quizAssetId: composer.quizAssetId,
          title,
          description: composer.description,
          passPercent: parsedEn.draft.passPercent,
          questions: parsedEn.draft.questions,
        });
      } else {
        setEditing({
          ...NEW_ASSET,
          title,
          passPercent: parsedEn.draft.passPercent,
          questions: parsedEn.draft.questions,
        });
      }
      setEditorRevision((revision) => revision + 1);
      setImportOpen(false);
      resetImportDialog();
    } catch (cause) {
      setImportErrors([cause]);
    }
  };

  const isFullscreenComposer = embedded && hasComposer;
  const content = (
    <section
      className={
        isFullscreenComposer
          ? "mavis-create-quiz-root flex h-full min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden"
          : "space-y-5"
      }
      aria-labelledby="quiz-library-title"
    >
      {isFullscreenComposer ? (
        <header className="mavis-create-quiz-header flex min-h-[72px] shrink-0 items-center justify-between gap-4 px-5 py-3 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="mavis-create-quiz-back group inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-sm font-semibold"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                composer?.onCancel?.();
              }}
              aria-label={t("Back to Curriculum Builder", "Quay lại Curriculum Builder")}
              title={t("Back to Curriculum Builder", "Quay lại Curriculum Builder")}
            >
              <ArrowLeft
                className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">
                {t("Curriculum Builder", "Curriculum Builder")}
              </span>
            </button>
            <span className="hidden h-8 w-px bg-slate-200 sm:block" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="quiz-library-title"
                  className="truncate text-xl font-bold tracking-tight text-slate-950"
                >
                  {t("Create quiz", "Tạo Quiz")}
                </h2>
              </div>
              <p className="truncate text-xs text-slate-500">
                {[className, moduleTitle].filter(Boolean).join(" / ") ||
                  t(
                    "Create and review a quiz for this milestone.",
                    "Tạo và rà soát Quiz cho mốc này.",
                  )}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="mavis-create-quiz-secondary"
              onClick={() => setCatalogOpen(true)}
            >
              <Library className="mr-1.5 size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("Quiz Library", "Thư viện Quiz")}</span>
              <span className="sm:hidden">{t("Library", "Thư viện")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="mavis-create-quiz-secondary"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="mr-1.5 size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("Import quiz", "Nhập Quiz")}</span>
              <span className="sm:hidden">{t("Import", "Nhập")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="mavis-create-quiz-ai"
              onClick={() => setGenerateRequest((current) => current + 1)}
            >
              <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
              <span className="hidden sm:inline">
                {t("Generate from lessons", "Tạo từ bài học")}
              </span>
              <span className="sm:hidden">{t("Generate", "Tạo")}</span>
            </Button>
          </div>
        </header>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="quiz-library-title" className="text-2xl font-bold">
            {t("Quizzes", "Danh sách Quiz")}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="default" onClick={() => setCatalogOpen(true)}>
              <Library className="mr-1.5 size-4" aria-hidden="true" />
              {t("Quiz Library", "Thư viện Quiz")}
            </Button>
          </div>
        </div>
      )}

      <Dialog open={catalogOpen} onOpenChange={setCatalogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Quiz Library", "Thư viện Quiz")}</DialogTitle>
            <DialogDescription>
              {t(
                "Reuse Quizzes created earlier in your other classes.",
                "Dùng lại các Quiz đã tạo trước đó ở lớp khác.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div
            className="flex border-b border-border"
            role="tablist"
            aria-label={t("Quiz library scope", "Phạm vi thư viện Quiz")}
          >
            {(["current", "other"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={catalogTab === value}
                className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                  catalogTab === value
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setCatalogTab(value);
                  setCatalogSearch("");
                }}
              >
                {value === "current" ? t("This Class", "Lớp này") : t("Other Classes", "Lớp khác")}{" "}
                (
                {value === "current"
                  ? (assets.data?.length ?? 0)
                  : (catalog.data?.reusableQuizzes.length ?? 0)}
                )
              </button>
            ))}
          </div>
          <Input
            value={catalogSearch}
            onChange={(event) => setCatalogSearch(event.target.value)}
            placeholder={t("Search quizzes…", "Tìm kiếm Quiz…")}
          />
          <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {catalogTab === "current" &&
              (assets.data ?? []).length > 0 &&
              (assets.data ?? [])
                .filter((item) => {
                  const term = catalogSearch.trim().toLowerCase();
                  return !term || item.title.toLowerCase().includes(term);
                })
                .map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="truncate font-semibold">{item.title}</span>
                      <p className="text-xs text-muted-foreground">
                        {item.questions.length} {t("questions", "câu hỏi")} · {item.passPercent}%
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setEditing(item);
                        setCatalogOpen(false);
                      }}
                    >
                      {t("Use", "Dùng")}
                    </Button>
                  </div>
                ))}
            {catalogTab === "current" && !(assets.data ?? []).length && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {t("No Quizzes in this class yet.", "Lớp này chưa có Quiz.")}
              </p>
            )}
            {catalogTab === "other" &&
              (catalog.data?.reusableQuizzes ?? [])
                .filter((item) => {
                  const term = catalogSearch.trim().toLowerCase();
                  return (
                    !term ||
                    item.title.toLowerCase().includes(term) ||
                    item.sourceWorkspaceName.toLowerCase().includes(term)
                  );
                })
                .map((item) => {
                  const alreadyAdded = existingTitles.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3 text-sm"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="text-[10px]">
                            {item.sourceWorkspaceName}
                          </Badge>
                          <span className="truncate font-semibold">{item.title}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {item.questions.length} {t("questions", "câu hỏi")} · {item.passPercent}%
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={alreadyAdded ? "secondary" : "default"}
                        disabled={importPreset.isPending || alreadyAdded}
                        onClick={() =>
                          importPreset.mutate({
                            sourceAssetId: item.id,
                            title: item.title,
                            description: item.description,
                            passPercent: item.passPercent,
                            questions: item.questions,
                          })
                        }
                      >
                        {alreadyAdded ? t("Added", "Đã có") : t("Add", "Thêm")}
                      </Button>
                    </div>
                  );
                })}
            {catalogTab === "other" &&
              !catalog.isPending &&
              !(catalog.data?.reusableQuizzes ?? []).length && (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  {t("No reusable Quizzes yet.", "Chưa có Quiz nào để dùng lại.")}
                </p>
              )}
          </div>
        </DialogContent>
      </Dialog>

      {!composer && !editing && (
        <button
          type="button"
          onClick={() => setEditing({ ...NEW_ASSET, questions: [emptyQuestion()] })}
          className="flex min-h-32 w-full flex-col items-center justify-center rounded-xl border border-dashed border-primary/45 bg-primary/[0.03] p-5 text-center transition-colors hover:border-primary hover:bg-primary/[0.06]"
        >
          <span className="mb-2 grid size-9 place-items-center rounded-full border border-dashed border-primary/60 text-primary">
            <Plus className="size-5" aria-hidden="true" />
          </span>
          <span className="font-semibold">{t("Add Quiz", "Thêm Quiz")}</span>
          <span className="mt-1 text-xs text-muted-foreground">
            {t("Create a new Quiz.", "Tạo một Quiz mới.")}
          </span>
        </button>
      )}
      {editing && (
        <QuizBuilder
          key={`${editing.id}-${editorRevision}`}
          workspaceId={workspaceId}
          {...(currentModuleId
            ? {
                currentModuleId,
                courseModules: courseAuthoring.data?.modules,
                courseSourcesLoading: courseAuthoring.isPending,
              }
            : {})}
          asset={editing}
          onSaveAsset={composer ? async () => undefined : saveAsset}
          onCancel={composer ? undefined : () => setEditing(null)}
          onImportQuiz={() => setImportOpen(true)}
          fullscreen={isFullscreenComposer}
          hideToolbar={isFullscreenComposer}
          validationRequested={Boolean(composer?.validationRequested)}
          openGenerationRequest={generateRequest}
          hideSaveActions={Boolean(composer)}
          onDraftChange={
            composer
              ? (draft) =>
                  composer.onChange({
                    quizAssetId: composer.quizAssetId,
                    title: draft.lesson,
                    description: composer.description,
                    passPercent: draft.passPercent,
                    questions: draft.questions,
                  })
              : undefined
          }
        />
      )}
      {Boolean(error) && <ErrorState error={error} />}
      {!composer && (
        <div className="grid gap-3">
          {(assets.data ?? []).map((asset) => (
            <article
              key={asset.id}
              className="flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-4"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <FileQuestion className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-48 flex-1">
                <h3 className="font-bold">{asset.title}</h3>
                <p className="text-sm text-muted-foreground">
                  {asset.questions.length} {t("questions", "câu hỏi")} · {asset.passPercent}%
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("Edit Quiz", "Sửa Quiz")}
                onClick={() => setEditing(asset)}
              >
                <Pencil className="size-4" aria-hidden="true" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("Delete Quiz", "Xóa Quiz")}
                onClick={() => {
                  remove.reset();
                  setDeleteTarget(asset);
                }}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </article>
          ))}
          {!assets.isLoading && !assets.data?.length && (
            <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              {t("No Quizzes yet.", "Chưa có Quiz nào.")}
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) {
            setDeleteTarget(null);
            remove.reset();
          }
        }}
        title={t("Delete Quiz?", "Xóa bài Quiz?")}
        description={t(
          "This permanently removes this Quiz from the library.",
          "Thao tác này sẽ xóa vĩnh viễn bài Quiz khỏi thư viện.",
        )}
        pending={remove.isPending}
        error={remove.error ? <ErrorState error={remove.error} /> : undefined}
        onConfirm={() => {
          if (!deleteTarget) return;
          remove.mutate(deleteTarget.id, {
            onSuccess: () => setDeleteTarget(null),
          });
        }}
      >
        <p className="text-sm font-medium">{deleteTarget?.title ?? ""}</p>
      </ConfirmDialog>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) resetImportDialog();
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Import Quiz", "Nhập Quiz")}</DialogTitle>
            <DialogDescription>
              {t(
                "Supports JSON, CSV, and NotebookLM Markdown/JSON.",
                "Hỗ trợ JSON, CSV và NotebookLM Markdown/JSON.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 lg:grid-cols-2">
            <div
              className={`relative flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center transition-colors ${importText.trim() && !importFile ? "pointer-events-none border-muted bg-muted/20 opacity-60" : "cursor-pointer hover:border-primary/50 hover:bg-primary/[0.02]"}`}
              onDragOver={(event) => {
                if (!importText.trim() || importFile) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (!importText.trim() || importFile) readImportFile(event.dataTransfer.files?.[0]);
              }}
              aria-disabled={Boolean(importText.trim() && !importFile)}
            >
              {importFile ? (
                <>
                  <FileText className="mb-2 size-5 text-primary" aria-hidden="true" />
                  <span className="max-w-full truncate text-sm font-medium">{importFile.name}</span>
                  <span className="mt-1 text-xs text-muted-foreground">
                    {(importFile.size / 1024).toFixed(1)} KB
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="relative z-10 mt-2 h-7 px-2 text-xs"
                    onClick={(event) => {
                      event.stopPropagation();
                      setImportFile(null);
                      setImportText("");
                      setImportFormat(null);
                      setImportErrors([]);
                      if (importFileInput.current) importFileInput.current.value = "";
                    }}
                  >
                    {t("Remove file", "Xóa tệp")}
                  </Button>
                </>
              ) : (
                <>
                  <FileUp className="mb-2 size-5 text-primary" aria-hidden="true" />
                  <span className="text-sm font-medium">{t("Choose a file", "Chọn tệp")}</span>
                  <span className="mt-1 text-xs text-muted-foreground">
                    {t("JSON, CSV, Markdown", "JSON, CSV, Markdown")}
                  </span>
                </>
              )}
              <input
                ref={importFileInput}
                className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                type="file"
                disabled={Boolean(importText.trim() && !importFile)}
                accept=".json,.csv,.md,.markdown,.txt,application/json,text/csv,text/markdown,text/plain"
                onChange={(event) => readImportFile(event.target.files?.[0])}
              />
            </div>
            <label className="space-y-2 text-xs font-medium">
              <span>{t("Paste quiz content", "Dán nội dung Quiz")}</span>
              <Textarea
                rows={6}
                value={importText}
                disabled={Boolean(importFile)}
                className="max-h-40 resize-none overflow-y-auto"
                onChange={(event) => {
                  const text = event.target.value;
                  setImportText(text);
                  setImportFormat(detectQuizImportFormat(text));
                  setImportErrors([]);
                }}
                placeholder={t(
                  "Paste JSON, CSV, or NotebookLM content…",
                  "Dán nội dung JSON, CSV hoặc NotebookLM…",
                )}
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("Choose a file or paste quiz content.", "Chọn một tệp hoặc dán nội dung Quiz.")}
          </p>
          {importText.trim() && !importFormat && (
            <label className="space-y-1 text-sm font-medium">
              <span>{t("Select format", "Chọn định dạng")}</span>
              <select
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value=""
                onChange={(event) => {
                  setImportFormat(event.target.value as QuizImportFormat);
                  setImportErrors([]);
                }}
              >
                <option value="" disabled>
                  {t("Select format", "Chọn định dạng")}
                </option>
                <option value="notebooklm">NotebookLM Markdown / JSON</option>
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
              </select>
            </label>
          )}
          {importErrors.length > 0 && (
            <ul
              role="alert"
              className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive"
            >
              {importErrors.map((item, index) => {
                const text =
                  item &&
                  typeof item === "object" &&
                  "en" in item &&
                  "vi" in item &&
                  typeof (item as { en: unknown }).en === "string" &&
                  typeof (item as { vi: unknown }).vi === "string"
                    ? t((item as { en: string }).en, (item as { vi: string }).vi)
                    : getLocalizedErrorMessage(item, locale);
                return <li key={`${text}-${index}`}>{text}</li>;
              })}
            </ul>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setImportOpen(false)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              disabled={!importText.trim() || !importFormat}
              onClick={submitImportedQuiz}
            >
              {t("Import Quiz", "Nhập Quiz")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
  return embedded ? (
    content
  ) : (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="quiz" flowMode={flowMode}>
      {content}
    </CourseSetupFlowFrame>
  );
}
