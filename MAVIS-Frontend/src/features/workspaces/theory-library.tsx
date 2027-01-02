"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Code2,
  Eye,
  FileUp,
  Globe,
  Library,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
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
import {
  MARKDOWN_THEMES,
  MarkdownPreview,
  applyMarkdownTheme,
  extractMarkdownTheme,
  type MarkdownTheme,
} from "@/components/shared/markdown-preview";
import { usePermission, useSelection } from "@/hooks/use-api";
import { api } from "@/lib/mainflow-api";
import { ApiError } from "@/lib/errors/api-error";
import { useLocale } from "@/lib/i18n/locale-context";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { ConfirmDialog } from "@/components/shared/forms";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { smartFormatTheoryMarkdown } from "./theory-markdown";

type TheoryAsset = {
  id: string;
  sourceAssetId: string | null;
  title: string;
  body: string;
  language: string;
  style: string;
  source: string;
  sourceUrl: string | null;
  licenseNote: string | null;
  version: number;
  updatedAt: string;
  createdByName: string | null;
};

type Draft = {
  title: string;
  body: string;
  language: string;
  style: string;
  source: string;
  sourceUrl: string;
  licenseNote: string;
  sourceAssetId: string;
};

type ImportResponse = {
  title: string;
  body: string;
  sourceType: string;
  sourceUrl: string | null;
  aiFormatted: boolean;
  pageCount: number;
  extractedPages: number;
  warnings: string[];
};

type ReusableTheoryAsset = {
  id: string;
  sourceWorkspaceId: string;
  sourceWorkspaceName: string;
  title: string;
  body: string;
  language: string;
  style: string;
  source: string;
  updatedAt: string;
};

const EMPTY_DRAFT: Draft = {
  title: "",
  body: "",
  language: "vi",
  style: "CUSTOM",
  source: "LECTURER",
  sourceUrl: "",
  licenseNote: "",
  sourceAssetId: "",
};

function shortDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
    dateStyle: "medium",
  }).format(date);
}

type TheoryLibraryProps = {
  embedded?: boolean;
  composer?: {
    workspaceId: string;
    title: string;
    body: string;
    context?: {
      className?: string;
      moduleTitle?: string;
      milestoneTitle?: string;
    };
    onCancel?: () => void;
    validationRequested?: boolean;
    onChange: (draft: {
      title: string;
      body: string;
      theoryAssetId: string;
      saveToLibrary?: boolean;
      sourceAssetId?: string;
    }) => void;
  };
};

export function TheoryLibrary({ embedded = false, composer }: TheoryLibraryProps) {
  const { t, locale } = useLocale();
  const canManage = usePermission("workspace:manage");
  const params = useSearchParams();
  const selection = useSelection();
  const workspaceId = composer?.workspaceId || params?.get("workspace") || selection.workspaceId;
  const flowMode = params?.get("flow") === "setup" ? "setup" : "content";
  const cache = useQueryClient();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogTab, setCatalogTab] = useState<"current" | "other">("current");
  const [editorId, setEditorId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editTheme, setEditTheme] = useState<MarkdownTheme>("coursera");
  const [error, setError] = useState<unknown>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [aiFormat, setAiFormat] = useState(true);
  const [importError, setImportError] = useState<unknown>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [assetToDelete, setAssetToDelete] = useState<TheoryAsset | null>(null);
  const [composerPane, setComposerPane] = useState<"editor" | "preview">("editor");
  const [smartFormatNotice, setSmartFormatNotice] = useState("");
  const [smartFormatFlash, setSmartFormatFlash] = useState(false);
  const [saveReusableToLibrary, setSaveReusableToLibrary] = useState(false);
  const smartFormatFlashTimeout = useRef<number | null>(null);

  const updateDraft = (
    next: Draft,
    theoryAssetId = "",
    saveToLibrary = saveReusableToLibrary,
    sourceAssetId?: string,
  ) => {
    setDraft(next);
    composer?.onChange({
      title: next.title,
      body: next.body,
      theoryAssetId,
      saveToLibrary,
      ...(sourceAssetId || next.sourceAssetId
        ? { sourceAssetId: sourceAssetId || next.sourceAssetId }
        : {}),
    });
  };

  const isComposerMode = Boolean(composer);
  const composerTitle = composer?.title ?? "";
  const composerBody = composer?.body ?? "";
  const titleInvalid = Boolean(composer?.validationRequested && !draft.title.trim());
  const bodyInvalid = Boolean(
    composer?.validationRequested && draft.title.trim() && !draft.body.trim(),
  );
  const smartFormatSource = draft.body || composerBody;
  const handleSmartFormat = () => {
    const formatted = smartFormatTheoryMarkdown(smartFormatSource);
    updateDraft({ ...draft, body: formatted });
    if (smartFormatFlashTimeout.current !== null) {
      window.clearTimeout(smartFormatFlashTimeout.current);
    }
    setSmartFormatFlash(true);
    smartFormatFlashTimeout.current = window.setTimeout(() => {
      setSmartFormatFlash(false);
      smartFormatFlashTimeout.current = null;
    }, 800);
    setSmartFormatNotice(
      formatted === smartFormatSource
        ? t("Content is already formatted.", "Nội dung đã được định dạng.")
        : t("Content formatted.", "Đã định dạng nội dung."),
    );
  };

  useEffect(
    () => () => {
      if (smartFormatFlashTimeout.current !== null) {
        window.clearTimeout(smartFormatFlashTimeout.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!isComposerMode) return;
    setEditorId((current) => current ?? "new");
    setDraft((current) =>
      current.title === composerTitle && current.body === composerBody
        ? current
        : { ...current, title: composerTitle, body: composerBody, language: locale },
    );
  }, [isComposerMode, composerTitle, composerBody, locale]);

  const assets = useQuery({
    queryKey: ["api", "theory-assets", workspaceId],
    queryFn: ({ signal }) =>
      api<TheoryAsset[]>(`workspaces/${workspaceId}/theory-assets`, { signal }),
    enabled: canManage && Boolean(workspaceId),
    retry: false,
  });

  const reusableCatalog = useQuery({
    queryKey: ["api", "theory-assets-reusable", workspaceId],
    queryFn: ({ signal }) =>
      api<ReusableTheoryAsset[]>(`workspaces/${workspaceId}/theory-assets/reusable`, { signal }),
    enabled: Boolean(workspaceId && catalogOpen),
    retry: false,
  });

  const importedSourceIds = useMemo(
    () => new Set((assets.data ?? []).map((item) => item.sourceAssetId).filter(Boolean)),
    [assets.data],
  );

  const invalidate = () => {
    void cache.invalidateQueries({ queryKey: ["api", "theory-assets", workspaceId] });
    void cache.invalidateQueries({ queryKey: ["api", "course-authoring", workspaceId] });
    void cache.invalidateQueries({ queryKey: ["api", "course-published", workspaceId] });
    void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
  };

  const save = useMutation({
    mutationFn: () => {
      const { sourceAssetId, ...draftPayload } = draft;
      const payload = {
        ...draftPayload,
        body: applyMarkdownTheme(draft.body.trim(), editTheme),
        ...(sourceAssetId ? { sourceAssetId } : {}),
      };
      return editorId && editorId !== "new"
        ? api<TheoryAsset>(`workspaces/${workspaceId}/theory-assets/${editorId}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          })
        : api<TheoryAsset>(`workspaces/${workspaceId}/theory-assets`, {
            method: "POST",
            body: JSON.stringify({ ...payload, language: locale }),
          });
    },
    onSuccess: () => {
      invalidate();
      setEditorId(null);
      setDraft(EMPTY_DRAFT);
      setEditTheme("coursera");
      setError(null);
    },
    onError: (cause) => setError(cause),
  });

  const remove = useMutation({
    mutationFn: (assetId: string) =>
      api<null>(`workspaces/${workspaceId}/theory-assets/${assetId}`, { method: "DELETE" }),
    onSuccess: () => invalidate(),
  });

  const useImportedDraft = (result: ImportResponse) => {
    const parsed = extractMarkdownTheme(result.body);
    setEditorId("new");
    setEditTheme(parsed.theme);
    updateDraft({
      ...EMPTY_DRAFT,
      title: result.title,
      body: parsed.body,
      language: locale,
      source: "IMPORT",
      sourceUrl: result.sourceUrl ?? "",
    });
    setImportOpen(false);
    setImportFile(null);
    setImportUrl("");
    setImportError(null);
    setError(null);
    setImportWarnings(result.warnings ?? []);
  };
  const importDocument = useMutation({
    mutationFn: async () => {
      setImportError(null);
      if (importFile) {
        if (importFile.size <= 0 || importFile.size > 20 * 1024 * 1024)
          throw new ApiError("validation", 400, "THEORY_FILE_INVALID");
        const form = new FormData();
        form.append("file", importFile);
        form.append("aiFormat", String(aiFormat));
        form.append("language", locale);
        return api<ImportResponse>(`workspaces/${workspaceId}/theory-assets/import-file`, {
          method: "POST",
          body: form,
        });
      }
      if (!/^https:\/\//i.test(importUrl.trim()))
        throw new ApiError("validation", 400, "THEORY_URL_INVALID");
      return api<ImportResponse>(`workspaces/${workspaceId}/theory-assets/import-url`, {
        method: "POST",
        body: JSON.stringify({ url: importUrl.trim(), aiFormat, language: locale }),
      });
    },
    onSuccess: useImportedDraft,
    onError: (cause) => setImportError(cause),
  });

  if (!workspaceId) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("Select a class first.", "Hãy chọn lớp trước.")}
      </p>
    );
  }

  const startNew = () => {
    setSaveReusableToLibrary(false);
    setEditorId("new");
    updateDraft({ ...EMPTY_DRAFT, language: locale });
    setEditTheme("coursera");
    setError(null);
  };
  const startEdit = (asset: TheoryAsset) => {
    setSaveReusableToLibrary(false);
    const parsed = extractMarkdownTheme(asset.body);
    setEditorId(asset.id);
    setEditTheme(parsed.theme);
    const nextDraft = {
      title: asset.title,
      body: parsed.body,
      language: asset.language,
      style: asset.style,
      source: asset.source,
      sourceUrl: asset.sourceUrl ?? "",
      licenseNote: asset.licenseNote ?? "",
      sourceAssetId: asset.sourceAssetId ?? "",
    };
    updateDraft(nextDraft, composer ? asset.id : "", false);
    setError(null);
  };
  const handleReusableLesson = (asset: ReusableTheoryAsset) => {
    const parsed = extractMarkdownTheme(asset.body);
    setSaveReusableToLibrary(true);
    setEditorId("new");
    setEditTheme(parsed.theme);
    updateDraft(
      {
        ...EMPTY_DRAFT,
        title: asset.title,
        body: parsed.body,
        language: asset.language || locale,
        style: asset.style || "CUSTOM",
        source: "IMPORT",
        sourceAssetId: asset.id,
      },
      "",
      true,
      asset.id,
    );
    setCatalogOpen(false);
    setError(null);
  };
  const editing = Boolean(composer) || editorId !== null;

  if (!canManage) {
    return (
      <div
        className="mx-auto max-w-lg space-y-3 rounded-xl border bg-card p-6 text-center"
        role="alert"
      >
        <h2 className="text-base font-semibold">{t("Access unavailable", "Không thể truy cập")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Only Lecturers can manage the Theory Library for this class.",
            "Chỉ Giảng viên mới có quyền quản lý Thư viện lý thuyết của lớp học này.",
          )}
        </p>
      </div>
    );
  }

  const embeddedComposer = embedded && Boolean(composer);
  const composerContext = composer?.context;
  const contextParts = [
    composerContext?.className,
    composerContext?.moduleTitle,
    composerContext?.milestoneTitle,
  ].filter((part): part is string => Boolean(part?.trim()));
  const content = (
    <div
      className={
        embeddedComposer
          ? "mavis-create-lesson-root flex h-full min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden"
          : embedded
            ? "flex h-full min-h-0 flex-col gap-4 overflow-hidden"
            : "space-y-4"
      }
    >
      {embeddedComposer ? (
        <header className="mavis-create-lesson-header flex min-h-[72px] shrink-0 items-center justify-between gap-4 px-5 py-3 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                composer?.onCancel?.();
              }}
              className="mavis-create-lesson-back group z-10 inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-sm font-semibold"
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
              <h2 className="truncate text-xl font-bold tracking-tight text-slate-950">
                {t("Create lesson", "Tạo bài học")}
              </h2>
              <p
                className="truncate text-xs text-slate-500"
                title={contextParts.join(" / ") || undefined}
              >
                {contextParts.length > 0
                  ? contextParts.join(" / ")
                  : t("New lesson", "Bài học mới")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="mavis-create-lesson-secondary"
              onClick={() => setCatalogOpen(true)}
            >
              <Library className="mr-1.5 size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("Lesson Library", "Thư viện bài học")}</span>
              <span className="sm:hidden">{t("Library", "Thư viện")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="mavis-create-lesson-secondary"
              onClick={() => setImportOpen(true)}
            >
              <FileUp className="mr-1.5 size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("Import lesson", "Nhập bài học")}</span>
              <span className="sm:hidden">{t("Import", "Nhập")}</span>
            </Button>
          </div>
        </header>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold">{t("Lessons", "Bài học")}</h2>
          <Button type="button" variant="default" onClick={() => setCatalogOpen(true)}>
            <Library className="mr-1.5 size-4" aria-hidden="true" />
            {t("Lesson Library", "Thư viện bài học")}
          </Button>
        </div>
      )}

      <Dialog open={catalogOpen} onOpenChange={setCatalogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Lesson Library", "Thư viện bài học")}</DialogTitle>
            <DialogDescription>
              {t(
                "Reuse lessons you created in other classes.",
                "Dùng lại các bài học bạn đã tạo ở lớp khác.",
              )}
            </DialogDescription>
          </DialogHeader>

          <div
            className="flex border-b border-border"
            role="tablist"
            aria-label={t("Lesson library scope", "Phạm vi thư viện bài học")}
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
                  : (reusableCatalog.data?.length ?? 0)}
                )
              </button>
            ))}
          </div>

          <Input
            value={catalogSearch}
            onChange={(event) => setCatalogSearch(event.target.value)}
            placeholder={t("Search lessons…", "Tìm bài học…")}
            aria-label={t("Search lessons", "Tìm bài học")}
            className="h-9"
          />

          <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {catalogTab === "current" && (assets.data ?? []).length > 0 && (
              <>
                {(assets.data ?? [])
                  .filter((item) => {
                    const term = catalogSearch.trim().toLowerCase();
                    return !term || item.title.toLowerCase().includes(term);
                  })
                  .map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="truncate font-semibold">{item.title}</span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          startEdit(item);
                          setCatalogOpen(false);
                        }}
                      >
                        {t("Use", "Dùng")}
                      </Button>
                    </div>
                  ))}
              </>
            )}
            {catalogTab === "current" && !(assets.data ?? []).length && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {t("No lessons in this class yet.", "Lớp này chưa có bài học.")}
              </p>
            )}
            {catalogTab === "other" &&
              (reusableCatalog.data ?? [])
                .filter((item) => {
                  const term = catalogSearch.trim().toLowerCase();
                  return (
                    !term ||
                    item.title.toLowerCase().includes(term) ||
                    item.sourceWorkspaceName.toLowerCase().includes(term)
                  );
                })
                .map((item) => {
                  const alreadyAdded = importedSourceIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3 text-sm"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="text-[10px]">
                            {item.sourceWorkspaceName}
                          </Badge>
                          <span className="truncate font-semibold">{item.title}</span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={alreadyAdded ? "secondary" : "default"}
                        disabled={alreadyAdded}
                        onClick={() => handleReusableLesson(item)}
                      >
                        {alreadyAdded ? t("Added", "Đã có") : t("Add", "Thêm")}
                      </Button>
                    </div>
                  );
                })}
            {catalogTab === "other" &&
              !reusableCatalog.isPending &&
              !(reusableCatalog.data ?? []).length && (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  {t("No reusable lessons yet.", "Chưa có bài học dùng lại.")}
                </p>
              )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) {
            setImportError(null);
            importDocument.reset();
          }
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {t("Prepare lesson from a document or URL", "Tạo bài học từ tài liệu hoặc URL")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Supports PDF, DOCX, PPTX, Markdown and text files up to 20 MB.",
                "Hỗ trợ PDF, DOCX, PPTX, Markdown và file text tối đa 20 MB.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 lg:grid-cols-2">
            <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center hover:border-primary/50 hover:bg-primary/[0.02]">
              <FileUp className="mb-2 size-5 text-primary" aria-hidden="true" />
              <span className="text-sm font-medium">
                {importFile?.name ?? t("Choose a document", "Chọn tài liệu")}
              </span>
              <input
                className="sr-only"
                type="file"
                accept=".pdf,.docx,.pptx,.md,.markdown,.txt"
                onChange={(event) => {
                  setImportFile(event.target.files?.[0] ?? null);
                  setImportError(null);
                  importDocument.reset();
                }}
              />
            </label>
            <label className="space-y-2 text-xs font-medium">
              <span className="inline-flex items-center gap-1">
                <Globe className="size-3.5" />
                {t("Web / Roadmap URL", "URL Web / Roadmap")}
              </span>
              <Input
                type="url"
                placeholder="https://..."
                value={importUrl}
                disabled={Boolean(importFile)}
                onChange={(event) => {
                  setImportUrl(event.target.value);
                  setImportError(null);
                  importDocument.reset();
                }}
              />
              <span className="block text-muted-foreground">
                {t(
                  "Choose either one document or one HTTPS URL.",
                  "Chọn một tài liệu hoặc một URL HTTPS.",
                )}
              </span>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={aiFormat}
              onChange={(event) => setAiFormat(event.target.checked)}
            />
            <span>
              {t("Use AI to format the imported content", "Dùng AI để chuẩn hóa nội dung nhập")}
            </span>
          </label>
          {(Boolean(importError) || Boolean(importDocument.error)) && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {getLocalizedErrorMessage(importError ?? importDocument.error, locale)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setImportOpen(false)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={importDocument.isPending || (!importFile && !importUrl.trim())}
              onClick={() => importDocument.mutate()}
            >
              {importDocument.isPending
                ? t("Importing…", "Đang nhập…")
                : t("Import & prepare lesson", "Nhập & tạo bài học")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {embeddedComposer && editing && (
        <section className="mavis-create-lesson-workspace flex min-h-0 flex-1 flex-col overflow-hidden px-5 py-4 lg:px-8 lg:py-5">
          <label className="block shrink-0 text-sm font-semibold text-slate-800">
            <span>{t("Lesson title", "Tiêu đề bài học")}</span>
            <Input
              id="embedded-lesson-title"
              aria-invalid={titleInvalid}
              aria-describedby={titleInvalid ? "embedded-lesson-title-error" : undefined}
              className={`mavis-create-lesson-input mt-1.5 h-11 text-sm shadow-none ${titleInvalid ? "border-red-500 bg-red-50 text-red-950 placeholder:text-red-300 focus-visible:border-red-500 focus-visible:ring-red-500/20" : ""}`}
              maxLength={255}
              placeholder={t(
                "e.g. Service Discovery & API Gateway",
                "VD: Service Discovery & API Gateway",
              )}
              value={draft.title}
              onChange={(event) => updateDraft({ ...draft, title: event.target.value })}
            />
            {titleInvalid && (
              <p id="embedded-lesson-title-error" role="alert" className="text-xs font-medium text-red-600">
                {t("Enter a display title.", "Hãy nhập tên hiển thị.")}
              </p>
            )}
          </label>

          <div
            className={`mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white shadow-sm ${bodyInvalid ? "border-red-500 ring-1 ring-red-500/20" : "border-slate-200"}`}
            aria-invalid={bodyInvalid}
            aria-describedby={bodyInvalid ? "lesson-body-error" : undefined}
          >
            <div
              className="flex shrink-0 border-b border-slate-200 lg:hidden"
              role="tablist"
              aria-label={t("Lesson workspace", "Không gian soạn bài")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={composerPane === "editor"}
                className={`flex-1 px-4 py-2.5 text-sm font-semibold ${composerPane === "editor" ? "border-b-2 border-primary text-primary" : "text-slate-500"}`}
                onClick={() => setComposerPane("editor")}
              >
                {t("Markdown editor", "Trình soạn Markdown")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={composerPane === "preview"}
                className={`flex-1 px-4 py-2.5 text-sm font-semibold ${composerPane === "preview" ? "border-b-2 border-primary text-primary" : "text-slate-500"}`}
                onClick={() => setComposerPane("preview")}
              >
                {t("Student preview", "Xem trước như sinh viên")}
              </button>
            </div>
            <div className="flex min-h-0 flex-1">
              <div
                className={`mavis-create-lesson-editor-pane min-h-0 min-w-0 flex-1 flex-col border-b lg:border-b-0 lg:border-r ${composerPane === "editor" ? "flex" : "hidden lg:flex"}`}
              >
                <div className="mavis-create-lesson-editor-header flex h-12 shrink-0 items-center justify-between px-4">
                  <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                    <Code2 className="size-4 text-primary" aria-hidden="true" />
                    {t("Markdown editor", "Trình soạn Markdown")}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mavis-create-lesson-ai group"
                    disabled={!smartFormatSource.trim()}
                    onClick={handleSmartFormat}
                  >
                    <Sparkles
                      className="mr-1.5 size-3.5 transition-transform duration-250 group-hover:rotate-[8deg] motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                    {t("Smart Format", "Định dạng thông minh")}
                  </Button>
                  <span className="sr-only" aria-live="polite">
                    {smartFormatNotice}
                  </span>
                </div>
                <label className="sr-only" htmlFor="lesson-markdown-editor">
                  {t("Lesson body (Markdown)", "Nội dung bài học (Markdown)")}
                </label>
                <Textarea
                  id="lesson-markdown-editor"
                  maxLength={50000}
                  placeholder={t(
                    "Write or paste Markdown content…",
                    "Nhập hoặc dán nội dung Markdown…",
                  )}
                  className={`mavis-create-lesson-editor-body mavis-create-lesson-scrollbar min-h-0 flex-1 resize-none rounded-none border-0 p-5 font-mono text-[15px] leading-7 shadow-none focus-visible:ring-0 ${smartFormatFlash ? "mavis-create-lesson-format-flash" : ""}`}
                  value={draft.body}
                  onChange={(event) => updateDraft({ ...draft, body: event.target.value })}
                />
              </div>
              <div
                className={`min-h-0 min-w-0 flex-1 flex-col ${composerPane === "preview" ? "flex" : "hidden lg:flex"}`}
              >
                <div className="mavis-create-lesson-preview-header flex h-12 shrink-0 items-center px-4 text-base font-semibold text-slate-900">
                  <Eye className="mr-2 size-4 text-primary" aria-hidden="true" />
                  {t("Student preview", "Xem trước như sinh viên")}
                </div>
                <div className="mavis-create-lesson-preview-body mavis-create-lesson-scrollbar min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
                  {draft.body.trim() ? (
                    <MarkdownPreview markdown={draft.body} theme={editTheme} />
                  ) : (
                    <p className="text-sm text-slate-500">
                      {t(
                        "Your lesson preview will appear here.",
                        "Bản xem trước bài học sẽ hiển thị ở đây.",
                      )}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
          {bodyInvalid && (
            <p id="lesson-body-error" role="alert" className="mt-2 shrink-0 text-xs font-medium text-red-600">
              {t("Select a Lesson or write its content.", "Hãy chọn bài học hoặc nhập nội dung.")}
            </p>
          )}

          {(importWarnings.length > 0 || Boolean(error)) && (
            <div className="mt-3 shrink-0 text-xs">
              {importWarnings.length > 0 && (
                <p
                  role="status"
                  className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800"
                >
                  {importWarnings.join(" ")}
                </p>
              )}
              {Boolean(error) && (
                <p role="alert" className="mt-2 text-destructive">
                  {getLocalizedErrorMessage(error, locale)}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {!embeddedComposer && editing && (
        <section
          className={`rounded-xl border bg-card p-5 ${
            embedded ? "flex min-h-0 flex-1 flex-col gap-4 overflow-hidden" : "space-y-4"
          }`}
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b pb-3">
            <h2 className="text-sm font-semibold">
              {editorId === "new"
                ? t("New theory lesson", "Bài lý thuyết mới")
                : t("Edit theory lesson", "Sửa bài lý thuyết")}
            </h2>
            <div className="flex items-center gap-2">
              {(draft.title.trim() || draft.body.trim()) && (
                <select
                  aria-label={t("Lesson theme", "Chủ đề trình bày")}
                  className="h-8 rounded-md border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  value={editTheme}
                  onChange={(event) => setEditTheme(event.target.value as MarkdownTheme)}
                >
                  {MARKDOWN_THEMES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t("Theme", "Chủ đề")}: {t(item.en, item.vi)}
                    </option>
                  ))}
                </select>
              )}
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-8 px-2.5 text-xs"
                onClick={() => setImportOpen(true)}
              >
                <FileUp className="mr-1 size-3.5" aria-hidden="true" />
                {t("Import lesson", "Nhập bài học")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-8 px-2.5 text-xs"
                disabled={!smartFormatSource.trim()}
                onClick={handleSmartFormat}
              >
                <Sparkles className="mr-1 size-3.5" aria-hidden="true" />
                {t("Smart Format", "Định dạng thông minh")}
              </Button>
            </div>
          </div>

          <label className="block shrink-0 space-y-1.5 text-xs font-medium">
            <span>{t("Lesson title", "Tiêu đề bài học")}</span>
            <Input
              id="lesson-title"
              aria-invalid={titleInvalid}
              aria-describedby={titleInvalid ? "lesson-title-error" : undefined}
              className={titleInvalid ? "border-red-500 bg-red-50 text-red-950 placeholder:text-red-300 focus-visible:border-red-500 focus-visible:ring-red-500/20" : undefined}
              maxLength={255}
              placeholder={t(
                "e.g. Service Discovery & API Gateway",
                "VD: Service Discovery & API Gateway",
              )}
              value={draft.title}
              onChange={(event) => updateDraft({ ...draft, title: event.target.value })}
            />
            {titleInvalid && (
              <p id="lesson-title-error" role="alert" className="text-xs font-medium text-red-600">
                {t("Enter a display title.", "Hãy nhập tên hiển thị.")}
              </p>
            )}
          </label>

          <div className="grid min-h-0 flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
            <label className="flex min-h-0 flex-col gap-1.5 text-xs font-medium">
              <span>{t("Lesson body (Markdown)", "Nội dung bài học (Markdown)")}</span>
              <Textarea
                rows={14}
                maxLength={50000}
                placeholder={t(
                  "Write or paste Markdown content…",
                  "Nhập hoặc dán nội dung Markdown…",
                )}
                className={`${
                  embedded ? "h-full min-h-0" : "h-96"
                } w-full resize-none rounded-xl border bg-background p-4 font-mono text-sm leading-6 shadow-2xs`}
                value={draft.body}
                onChange={(event) => updateDraft({ ...draft, body: event.target.value })}
              />
            </label>
            <div className="flex min-h-0 flex-col gap-1.5 text-xs font-medium">
              <span>{t("Student Preview", "Xem trước như sinh viên")}</span>
              <div
                className={`${
                  embedded ? "h-full min-h-0" : "h-96"
                } w-full overflow-y-auto rounded-xl border bg-background p-4 shadow-2xs`}
              >
                {draft.body.trim() ? (
                  <MarkdownPreview markdown={draft.body} theme={editTheme} />
                ) : (
                  <p className="text-sm font-normal text-muted-foreground">
                    {t("Markdown preview appears here.", "Bản xem trước Markdown hiện ở đây.")}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t pt-3">
            {importWarnings.length > 0 && (
              <p
                role="status"
                className="mr-auto rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-800 dark:text-amber-200"
              >
                {importWarnings.join(" ")}
              </p>
            )}
            {Boolean(error) && (
              <span role="alert" className="mr-auto text-xs text-destructive">
                {getLocalizedErrorMessage(error, locale)}
              </span>
            )}
            {!composer && (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditorId(null)}>
                  {t("Cancel", "Huỷ")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={save.isPending || !draft.title.trim() || !draft.body.trim()}
                  onClick={() => save.mutate()}
                >
                  {save.isPending ? t("Saving…", "Đang lưu…") : t("Save lesson", "Lưu bài học")}
                </Button>
              </>
            )}
          </div>
        </section>
      )}

      {!composer && !editing && (
        <button
          type="button"
          onClick={startNew}
          className="group flex min-h-36 w-full flex-col items-center justify-center rounded-xl border border-dashed border-primary/50 bg-primary/[0.045] px-6 py-5 text-center transition-colors hover:border-primary hover:bg-primary/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <span className="mb-2 inline-flex size-9 items-center justify-center rounded-full border border-dashed border-primary/60 text-primary transition-transform group-hover:scale-105">
            <Plus className="size-5" aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold">{t("Add lesson", "Thêm bài học")}</span>
          <span className="mt-1 max-w-md text-xs text-muted-foreground">
            {t(
              "Create a new lesson or import an existing document.",
              "Tạo bài học mới hoặc nhập tài liệu có sẵn.",
            )}
          </span>
        </button>
      )}

      {!composer && (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="hidden items-center gap-4 border-b bg-muted/30 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground md:grid md:grid-cols-[minmax(0,1fr)_8rem_8rem]">
            <span>{t("Lesson List", "Danh sách bài học")}</span>
            <span>{t("Updated", "Cập nhật")}</span>
            <span className="text-right">{t("Actions", "Thao tác")}</span>
          </div>
          {assets.isPending ? (
            <p className="p-4 text-sm text-muted-foreground">
              {t("Loading lessons…", "Đang tải bài học…")}
            </p>
          ) : assets.isError ? (
            <p role="alert" className="p-4 text-sm text-destructive">
              {getLocalizedErrorMessage(assets.error, locale)}
            </p>
          ) : (assets.data ?? []).length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {t("No lessons yet.", "Chưa có bài học nào.")}
            </p>
          ) : (
            <ul className="divide-y">
              {(assets.data ?? []).map((asset) => (
                <li
                  key={asset.id}
                  className="grid gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold">{asset.title}</p>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {extractMarkdownTheme(asset.body)
                        .body.replace(/[#*_>`-]/g, " ")
                        .replace(/\s+/g, " ")
                        .trim()
                        .slice(0, 160)}
                    </p>
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    v{asset.version} · {shortDate(asset.updatedAt, locale)}
                  </span>
                  <div className="flex flex-wrap items-center gap-1 md:justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t("Edit lesson", "Sửa bài học")}
                      onClick={() => startEdit(asset)}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t("Delete lesson", "Xoá bài học")}
                      disabled={remove.isPending}
                      onClick={() => {
                        remove.reset();
                        setAssetToDelete(asset);
                      }}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {remove.error && (
        <p role="alert" className="text-xs text-destructive">
          {getLocalizedErrorMessage(remove.error, locale)}
        </p>
      )}
      <ConfirmDialog
        open={Boolean(assetToDelete)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) {
            setAssetToDelete(null);
            remove.reset();
          }
        }}
        title={t("Delete lesson?", "Xóa bài học?")}
        description={t(
          "This permanently removes this lesson from the Theory Library.",
          "Thao tác này sẽ xóa vĩnh viễn bài học khỏi Thư viện lý thuyết.",
        )}
        pending={remove.isPending}
        error={
          remove.error ? (
            <p role="alert" className="text-sm text-destructive">
              {getLocalizedErrorMessage(remove.error, locale)}
            </p>
          ) : undefined
        }
        onConfirm={() => {
          if (!assetToDelete) return;
          remove.mutate(assetToDelete.id, {
            onSuccess: () => setAssetToDelete(null),
          });
        }}
      >
        <p className="font-medium">{assetToDelete?.title ?? ""}</p>
      </ConfirmDialog>
    </div>
  );

  return embedded ? (
    content
  ) : (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="lesson" flowMode={flowMode}>
      {content}
    </CourseSetupFlowFrame>
  );
}
