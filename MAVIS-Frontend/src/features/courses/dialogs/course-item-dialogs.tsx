"use client";

import type { ReactNode } from "react";
import { BookOpen, GitFork, HelpCircle, Pencil, Play, Plus, Trash2, Zap } from "lucide-react";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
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
import { resolveLabTier } from "@/features/assignments/requirements";

export type ContentDialogKind = "lesson-theory" | "lesson-arch" | "quiz" | "lab";

export type InlineQuizQuestion = {
  prompt: string;
  options: string[];
  correctOption: number;
  explanation: string;
  points: number;
};

export type DialogItemType =
  | "THEORY"
  | "QUIZ"
  | "ESSAY"
  | "STATIC_LAB"
  | "IMPACT_LAB"
  | "RUNTIME_LAB";

export type ItemDraft = {
  sourceMode: "create" | "existing";
  type: DialogItemType;
  title: string;
  description: string;
  body: string;
  prompt: string;
  rubric: string;
  quizQuestions: InlineQuizQuestion[];
  passPercent: number;
  assignmentId: string;
  labInstructions: string;
  labKind: "STUDIO" | "STATIC";
  estimatedMinutes: string;
  required: boolean;
  lessonKind: "THEORY" | "ARCHITECTURE";
  theoryAssetId: string;
  referenceVersionId: string;
  referenceModelId: string;
  quizAssetId: string;
  dueAt: string;
};

export type DialogModuleSummary = {
  id: string;
  title: string;
  position: number;
};

export type TheoryAssetRow = {
  id: string;
  title: string;
  body: string;
  source: string;
  version: number;
};

export type QuizAssetRow = {
  id: string;
  title: string;
  description: string | null;
  passPercent: number;
  questions: InlineQuizQuestion[];
};

export type ReferenceVersionRow = {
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

export type AssignmentRow = {
  id: string;
  title: string;
  labOrder?: number | null | undefined;
  dueAt?: string | null;
  referenceSource?: { modelId?: string | null } | null;
  instructions?: string;
  labMode?: string | null;
  requireRuntimeTrace?: boolean;
  aiPolicy?: unknown;
};

export const defaultInlineQuestion = (): InlineQuizQuestion => ({
  prompt: "",
  options: ["", "", "", ""],
  correctOption: 0,
  explanation: "",
  points: 1,
});

export const SAMPLE_C1_C3_QUESTIONS: InlineQuizQuestion[] = [
  {
    prompt: "Cấp độ C1 (System Context) trong mô hình C4 tập trung mô tả nội dung nào?",
    options: [
      "Hệ thống phần mềm ở trung tâm cùng các tác nhân (Actor) và hệ thống bên ngoài tương tác với nó",
      "Chi tiết từng class và interface bên trong một microservice",
      "Cấu trúc bảng và khóa ngoại trong PostgreSQL",
      "Luồng gọi hàm nội bộ giữa các controller",
    ],
    correctOption: 0,
    explanation: "C1 System Context giúp nhìn toàn cảnh ranh giới hệ thống với người dùng và các hệ thống ngoại vi.",
    points: 1,
  },
  {
    prompt: "Ở cấp độ C2 (Container), nguyên tắc Database-per-Service trong Microservices có ý nghĩa gì?",
    options: [
      "Mỗi service sở hữu cơ sở dữ liệu riêng, giao tiếp qua API hoặc sự kiện thay vì đọc chéo bảng của service khác",
      "Tất cả microservice dùng chung 1 schema để query JOIN cho nhanh",
      "Không cần API Gateway vì service tự kết nối DB chung",
      "Chỉ lưu dữ liệu tạm trong RAM",
    ],
    correctOption: 0,
    explanation: "Tách dữ liệu giúp các service độc lập triển khai, mở rộng và không bị khóa chéo schema.",
    points: 1,
  },
  {
    prompt: "Cấp độ C3 (Component) dùng để phân rã thành phần nào trong kiến trúc?",
    options: [
      "Các module/controller/service/repository bên trong một Container (microservice)",
      "Danh sách máy chủ vật lý trên Cloud",
      "Chỉ giao diện người dùng (UI)",
      "Cấu hình mạng VPC và DNS",
    ],
    correctOption: 0,
    explanation: "C3 đi sâu vào cấu trúc các thành phần trách nhiệm bên trong từng Container.",
    points: 1,
  },
];

export function formatModuleDialogLabel(
  module: DialogModuleSummary | null,
  t: (en: string, vi: string) => string,
): string {
  if (!module) return t("Select content for this Module.", "Chọn nội dung cho Chương này.");
  const trimmed = module.title.trim();
  return /^(?:Module|Chương)\s*\d+/i.test(trimmed)
    ? trimmed
    : `${t("Module", "Chương")} ${module.position} · ${trimmed}`;
}

function itemTypeForLab(assignment: AssignmentRow): DialogItemType {
  const tier = resolveLabTier(assignment);
  if (tier === "THEORY_QUIZ_STUDIO") return "RUNTIME_LAB";
  if (tier === "THEORY_ONLY") return "STATIC_LAB";
  return "IMPACT_LAB";
}

type BaseDialogProps = {
  mode?: "create" | "edit";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  module: DialogModuleSummary | null;
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  loading: boolean;
  loadError: string | null;
  submitError: string | null;
  saving: boolean;
  onSubmit: (event: React.FormEvent) => void;
  t: (en: string, vi: string) => string;
};

function SourceModeToggle({
  mode,
  sourceMode,
  onSelect,
  createLabel,
  existingLabel,
}: {
  mode: "create" | "edit";
  sourceMode: "create" | "existing";
  onSelect: (next: "create" | "existing") => void;
  createLabel: string;
  existingLabel: string;
}) {
  return (
    <div
      role="group"
      className="inline-flex shrink-0 rounded-lg border border-border bg-[#F0F4F3] p-0.5 text-xs dark:bg-muted/30"
    >
      <button
        type="button"
        aria-pressed={sourceMode === "create"}
        onClick={() => onSelect("create")}
        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
          sourceMode === "create"
            ? "bg-background text-[#0F5C54] shadow-2xs dark:text-primary"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {mode === "edit" ? (
          <Pencil className="size-3" aria-hidden="true" />
        ) : (
          <Plus className="size-3" aria-hidden="true" />
        )}
        {createLabel}
      </button>
      <button
        type="button"
        aria-pressed={sourceMode === "existing"}
        onClick={() => onSelect("existing")}
        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
          sourceMode === "existing"
            ? "bg-background text-[#0F5C54] shadow-2xs dark:text-primary"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {existingLabel}
      </button>
    </div>
  );
}

function DedicatedDialogShell({
  open,
  onOpenChange,
  saving,
  loading,
  module,
  title,
  headerRight,
  loadError,
  submitError,
  submitLabel,
  savingLabel,
  onSubmit,
  t,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saving: boolean;
  loading: boolean;
  module: DialogModuleSummary | null;
  title: string;
  headerRight?: ReactNode;
  loadError: string | null;
  submitError: string | null;
  submitLabel: string;
  savingLabel: string;
  onSubmit: (event: React.FormEvent) => void;
  t: (en: string, vi: string) => string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] w-[calc(100%-2rem)] max-w-3xl flex-col overflow-hidden p-0">
        <form onSubmit={onSubmit} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription className="mt-0.5 truncate">
                  {formatModuleDialogLabel(module, t)}
                </DialogDescription>
              </div>
              {headerRight}
            </div>
          </DialogHeader>

          <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-6 py-5">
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

            {children}

            {submitError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {submitError}
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t px-6 py-4">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="submit"
              className="bg-[#0F5C54] font-semibold text-white hover:bg-[#0B4943]"
              disabled={saving || loading}
            >
              {saving ? savingLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MetadataFooterFields({
  draft,
  onChange,
  t,
}: {
  draft: ItemDraft;
  onChange: (patch: Partial<ItemDraft>) => void;
  t: (en: string, vi: string) => string;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
        <label className="block space-y-1 text-sm font-medium">
          <span>{t("Estimated duration (min)", "Thời gian dự kiến (phút)")}</span>
          <Input
            type="number"
            min={5}
            max={600}
            step={5}
            placeholder="45"
            value={draft.estimatedMinutes}
            onChange={(event) => onChange({ estimatedMinutes: event.target.value })}
          />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>{t("Short description", "Mô tả ngắn")}</span>
          <Input
            value={draft.description}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={draft.required}
          onChange={(event) => onChange({ required: event.target.checked })}
        />
        {t("Required learning item", "Nội dung học bắt buộc")}
      </label>
    </>
  );
}

export function TheoryItemDialog(
  props: BaseDialogProps & {
    theoryAssets: TheoryAssetRow[];
  },
) {
  const { mode = "create", draft, onChange, theoryAssets, t } = props;
  const selectedTheory = theoryAssets.find((asset) => asset.id === draft.theoryAssetId);

  return (
    <DedicatedDialogShell
      open={props.open}
      onOpenChange={props.onOpenChange}
      saving={props.saving}
      loading={props.loading}
      module={props.module}
      title={
        mode === "edit"
          ? t("Update theory lesson", "Cập nhật bài đọc lý thuyết")
          : t("Add theory lesson", "Thêm bài đọc lý thuyết")
      }
      headerRight={
        <SourceModeToggle
          mode={mode}
          sourceMode={draft.sourceMode}
          onSelect={(next) => onChange({ sourceMode: next })}
          createLabel={t("Create new", "Tạo mới")}
          existingLabel={t("Choose from library", "Chọn từ thư viện")}
        />
      }
      loadError={props.loadError}
      submitError={props.submitError}
      submitLabel={t("Save lesson", "Lưu bài học")}
      savingLabel={t("Saving…", "Đang lưu…")}
      onSubmit={props.onSubmit}
      t={t}
    >
      <label className="block space-y-1 text-sm font-medium">
        <span>{t("Lesson title", "Tên bài học")}</span>
        <Input
          required
          maxLength={255}
          placeholder={t("e.g., Bounded Context & Database-per-Service", "VD: Bounded Context & Database-per-Service")}
          value={draft.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>

      {draft.sourceMode === "create" ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">
              {t("Lesson content (Markdown)", "Nội dung bài học (Markdown)")}
            </span>
            <label className="cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted">
              {t("Load .md file", "Nạp file .md")}
              <input
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  void file.text().then((text) => {
                    const baseName = file.name.replace(/\.(md|txt)$/i, "");
                    onChange({
                      body: text,
                      title: draft.title.trim() ? draft.title : baseName,
                    });
                  });
                }}
              />
            </label>
          </div>
          <Textarea
            rows={8}
            placeholder={t(
              "# Lesson title\n\nWrite or paste Markdown content here…",
              "# Tiêu đề bài học\n\nNhập hoặc dán nội dung Markdown tại đây…",
            )}
            value={draft.body}
            onChange={(event) => onChange({ body: event.target.value })}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Select Lesson from library", "Chọn bài học từ thư viện")}</span>
            <select
              className="w-full rounded-md border bg-background px-3 py-2.5"
              value={draft.theoryAssetId}
              onChange={(event) => {
                const asset = theoryAssets.find((entry) => entry.id === event.target.value);
                onChange({
                  theoryAssetId: event.target.value,
                  referenceVersionId: "",
                  referenceModelId: "",
                  title: asset?.title ?? "",
                  body: asset?.body ?? "",
                  description: asset
                    ? asset.body.replace(/[#*_`>\n]/g, " ").trim().slice(0, 160)
                    : "",
                });
              }}
            >
              <option value="">{t("Choose a Lesson…", "Chọn một bài học…")}</option>
              {theoryAssets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.title} · v{asset.version}
                </option>
              ))}
            </select>
          </label>
          {selectedTheory && (
            <div className="max-h-48 min-w-0 overflow-x-auto overflow-y-auto break-words rounded-xl border bg-muted/20 p-4 [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
              <MarkdownPreview markdown={draft.body} />
            </div>
          )}
        </div>
      )}

      <MetadataFooterFields draft={draft} onChange={onChange} t={t} />
    </DedicatedDialogShell>
  );
}

export function ArchitectureItemDialog(
  props: BaseDialogProps & {
    referenceVersions: ReferenceVersionRow[];
    onOpenRepoModal?: () => void;
  },
) {
  const { mode = "create", draft, onChange, referenceVersions, onOpenRepoModal, t } = props;
  const selectedReference = referenceVersions.find(
    (version) => version.id === draft.referenceVersionId,
  );

  return (
    <DedicatedDialogShell
      open={props.open}
      onOpenChange={props.onOpenChange}
      saving={props.saving}
      loading={props.loading}
      module={props.module}
      title={
        mode === "edit"
          ? t("Update C1–C3 architecture diagram", "Cập nhật sơ đồ kiến trúc C1–C3")
          : t("Attach C1–C3 architecture diagram", "Gắn sơ đồ kiến trúc C1–C3")
      }
      loadError={props.loadError}
      submitError={props.submitError}
      submitLabel={t("Attach C1–C3 diagram", "Gắn sơ đồ C1–C3")}
      savingLabel={t("Saving…", "Đang lưu…")}
      onSubmit={props.onSubmit}
      t={t}
    >
      <label className="block space-y-1.5 text-sm font-medium">
        <span>
          {t("Select analyzed Repository version", "Chọn phiên bản Repository đã phân tích")}
        </span>
        <select
          className="w-full rounded-md border bg-background px-3 py-2.5"
          value={draft.referenceVersionId}
          onChange={(event) => {
            const version = referenceVersions.find((entry) => entry.id === event.target.value);
            const model = version?.model;
            const body = model
              ? [
                  `# ${model.label}`,
                  "",
                  "## C1–C3 Architecture Model",
                  `${model.elements.length} elements · ${model.edges.length} dependencies · Revision ${model.revision}`,
                  "",
                  "## Components",
                  ...model.elements
                    .slice(0, 50)
                    .map((element) => `- **${element.name}** — ${element.description || "Architecture element"}`),
                  "",
                  "## Dependencies",
                  ...model.edges
                    .slice(0, 50)
                    .map((edge) => `- \`${edge.from}\` -> \`${edge.to}\` (${edge.protocol})`),
                ].join("\n")
              : "";
            onChange({
              referenceVersionId: event.target.value,
              referenceModelId: model?.id ?? "",
              theoryAssetId: "",
              title: draft.title.trim() || (model ? `${model.label} · C1–C3` : ""),
              body,
              description: model
                ? `C1–C3 · ${model.elements.length} thành phần · ${model.edges.length} kết nối`
                : "",
            });
          }}
        >
          <option value="">
            {t("Choose an analyzed Repository…", "Chọn phiên bản Repository đã phân tích…")}
          </option>
          {referenceVersions.map((version) => (
            <option key={version.id} value={version.id}>
              {version.model.label} · r{version.model.revision} · {version.snapshot.branchName || "main"}
            </option>
          ))}
        </select>
      </label>

      {!props.loading && referenceVersions.length === 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
        >
          <span>
            {t(
              "No analyzed Repository is available yet. Import a sample Repository first.",
              "Chưa có Repository nào được phân tích. Hãy Import Repo mẫu trước.",
            )}
          </span>
          {onOpenRepoModal && (
            <Button type="button" size="sm" variant="outline" onClick={onOpenRepoModal}>
              {t("Import Sample Repo", "Import Repo mẫu")}
            </Button>
          )}
        </div>
      )}

      <label className="block space-y-1 text-sm font-medium">
        <span>{t("Display title", "Tên hiển thị")}</span>
        <Input
          required
          maxLength={255}
          placeholder={t("e.g., Architecture Overview C1–C3", "VD: Sơ đồ kiến trúc tổng quan C1–C3")}
          value={draft.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>

      {(selectedReference || draft.body.trim()) && (
        <div className="max-h-48 min-w-0 overflow-x-auto overflow-y-auto break-words rounded-xl border bg-muted/20 p-4 [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
          <MarkdownPreview markdown={draft.body} />
        </div>
      )}

      <MetadataFooterFields draft={draft} onChange={onChange} t={t} />
    </DedicatedDialogShell>
  );
}

export function QuizItemDialog(
  props: BaseDialogProps & {
    quizAssets: QuizAssetRow[];
  },
) {
  const { mode = "create", draft, onChange, quizAssets, t } = props;
  const selectedQuiz = quizAssets.find((asset) => asset.id === draft.quizAssetId);

  return (
    <DedicatedDialogShell
      open={props.open}
      onOpenChange={props.onOpenChange}
      saving={props.saving}
      loading={props.loading}
      module={props.module}
      title={
        mode === "edit"
          ? t("Update quiz", "Cập nhật bài trắc nghiệm")
          : t("Add quiz", "Thêm bài trắc nghiệm (Quiz)")
      }
      headerRight={
        <SourceModeToggle
          mode={mode}
          sourceMode={draft.sourceMode}
          onSelect={(next) => onChange({ sourceMode: next })}
          createLabel={t("Create new", "Tạo mới")}
          existingLabel={t("Choose from library", "Chọn từ thư viện")}
        />
      }
      loadError={props.loadError}
      submitError={props.submitError}
      submitLabel={t("Save quiz", "Lưu bài Quiz")}
      savingLabel={t("Saving…", "Đang lưu…")}
      onSubmit={props.onSubmit}
      t={t}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
        <label className="block space-y-1 text-sm font-medium">
          <span>{t("Quiz title", "Tên bài Quiz")}</span>
          <Input
            required
            maxLength={255}
            placeholder={t("e.g., C1–C3 Architecture Checkpoint", "VD: Quiz kiểm tra kiến trúc C1–C3")}
            value={draft.title}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>{t("Pass percent (%)", "Điểm đạt (%)")}</span>
          <Input
            type="number"
            min={1}
            max={100}
            value={draft.passPercent}
            onChange={(event) =>
              onChange({
                passPercent: Math.min(100, Math.max(1, Number(event.target.value) || 70)),
              })
            }
          />
        </label>
      </div>

      {draft.sourceMode === "create" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              {t(`Questions (${draft.quizQuestions.length})`, `Danh sách câu hỏi (${draft.quizQuestions.length})`)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onChange({
                  quizQuestions: SAMPLE_C1_C3_QUESTIONS.map((q) => ({
                    ...q,
                    options: [...q.options],
                  })),
                  title: draft.title.trim()
                    ? draft.title
                    : t("C1–C3 Architecture Checkpoint Quiz", "Quiz Kiểm tra Kiến trúc C1–C3"),
                })
              }
            >
              <Zap className="mr-1.5 size-3.5" aria-hidden="true" />
              {t("Quick-fill 3 C1–C3 questions", "Điền nhanh 3 câu mẫu C1–C3")}
            </Button>
          </div>

          <div className="space-y-3">
            {draft.quizQuestions.map((q, qIdx) => (
              <div key={qIdx} className="space-y-2.5 rounded-xl border bg-muted/20 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-primary">
                    {t(`Question ${qIdx + 1}`, `Câu hỏi ${qIdx + 1}`)}
                  </span>
                  {draft.quizQuestions.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-destructive"
                      onClick={() =>
                        onChange({
                          quizQuestions: draft.quizQuestions.filter((_, idx) => idx !== qIdx),
                        })
                      }
                    >
                      <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                      {t("Remove", "Xóa")}
                    </Button>
                  )}
                </div>
                <Input
                  placeholder={t("Question prompt…", "Nội dung câu hỏi…")}
                  value={q.prompt}
                  onChange={(event) => {
                    const next = [...draft.quizQuestions];
                    next[qIdx] = { ...q, prompt: event.target.value };
                    onChange({ quizQuestions: next });
                  }}
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  {q.options.map((opt, optIdx) => (
                    <div key={optIdx} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`inline-quiz-correct-${qIdx}`}
                        checked={q.correctOption === optIdx}
                        onChange={() => {
                          const next = [...draft.quizQuestions];
                          next[qIdx] = { ...q, correctOption: optIdx };
                          onChange({ quizQuestions: next });
                        }}
                        aria-label={t(`Correct answer ${optIdx + 1}`, `Đáp án đúng ${optIdx + 1}`)}
                      />
                      <Input
                        placeholder={`${String.fromCharCode(65 + optIdx)}. ...`}
                        value={opt}
                        onChange={(event) => {
                          const nextOpts = [...q.options];
                          nextOpts[optIdx] = event.target.value;
                          const next = [...draft.quizQuestions];
                          next[qIdx] = { ...q, options: nextOpts };
                          onChange({ quizQuestions: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
                <Input
                  placeholder={t("Short explanation (optional)", "Giải thích ngắn (tùy chọn)")}
                  value={q.explanation}
                  onChange={(event) => {
                    const next = [...draft.quizQuestions];
                    next[qIdx] = { ...q, explanation: event.target.value };
                    onChange({ quizQuestions: next });
                  }}
                />
              </div>
            ))}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onChange({ quizQuestions: [...draft.quizQuestions, defaultInlineQuestion()] })
            }
          >
            <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
            {t("Add question", "Thêm câu hỏi")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Select Quiz", "Chọn Quiz từ thư viện")}</span>
            <select
              className="w-full rounded-md border bg-background px-3 py-2.5"
              value={draft.quizAssetId}
              onChange={(event) => {
                const asset = quizAssets.find((entry) => entry.id === event.target.value);
                onChange({
                  quizAssetId: event.target.value,
                  title: asset?.title ?? "",
                  description: asset?.description ?? "",
                  passPercent: asset?.passPercent ?? 70,
                  quizQuestions: asset?.questions ?? [],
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
          {selectedQuiz && (
            <div className="grid gap-3 rounded-xl border bg-muted/20 p-4 sm:grid-cols-2">
              <p className="text-sm">
                <strong>{t("Questions", "Số câu hỏi")}:</strong> {selectedQuiz.questions.length}
              </p>
              <p className="text-sm">
                <strong>{t("Pass percentage", "Điểm đạt")}:</strong> {selectedQuiz.passPercent}%
              </p>
            </div>
          )}
        </div>
      )}

      <MetadataFooterFields draft={draft} onChange={onChange} t={t} />
    </DedicatedDialogShell>
  );
}

export function LabItemDialog(
  props: BaseDialogProps & {
    assignments: AssignmentRow[];
    hasRepo?: boolean;
  },
) {
  const { mode = "create", draft, onChange, assignments, hasRepo, t } = props;
  const selectedLab = assignments.find((assignment) => assignment.id === draft.assignmentId);

  return (
    <DedicatedDialogShell
      open={props.open}
      onOpenChange={props.onOpenChange}
      saving={props.saving}
      loading={props.loading}
      module={props.module}
      title={
        mode === "edit"
          ? t("Update Lab practice", "Cập nhật bài thực hành Lab")
          : t("Add Lab practice", "Thêm bài thực hành Lab")
      }
      headerRight={
        <SourceModeToggle
          mode={mode}
          sourceMode={draft.sourceMode}
          onSelect={(next) => onChange({ sourceMode: next })}
          createLabel={t("Create new", "Tạo mới")}
          existingLabel={t("Choose existing Lab", "Chọn Lab có sẵn")}
        />
      }
      loadError={props.loadError}
      submitError={props.submitError}
      submitLabel={t("Save Lab", "Lưu bài Lab")}
      savingLabel={t("Saving…", "Đang lưu…")}
      onSubmit={props.onSubmit}
      t={t}
    >
      <label className="block space-y-1 text-sm font-medium">
        <span>{t("Lab title", "Tên bài Lab")}</span>
        <Input
          required
          maxLength={255}
          placeholder={t("e.g., Chaos & Blast Radius on Payment Service", "VD: Thực hành cô lập lỗi Payment Service")}
          value={draft.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>

      {draft.sourceMode === "create" ? (
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <span className="text-sm font-medium">{t("Lab type", "Loại bài Lab")}</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {([
                ["STUDIO", t("Studio Live (Docker 3D with Repo)", "Studio Live (Docker 3D gắn Repo)")],
                ["STATIC", t("Static analysis Lab (no Docker)", "Lab phân tích tĩnh")],
              ] as const).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() =>
                    onChange({
                      labKind: kind,
                      type: kind === "STUDIO" ? "RUNTIME_LAB" : "IMPACT_LAB",
                    })
                  }
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-medium ${
                    draft.labKind === kind
                      ? "border-[#0F5C54] bg-[#0F5C54]/10 text-[#0F5C54] dark:border-primary dark:bg-primary/10 dark:text-primary"
                      : "hover:bg-muted/40"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {draft.labKind === "STUDIO" && !hasRepo && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {t(
                  "Tip: Attach a Reference Repository on the top strip first so Studio Live can run Docker scenarios.",
                  "Gợi ý: Hãy gắn Repository mẫu ở thanh trên đầu để Studio Live chạy được kịch bản Docker.",
                )}
              </p>
            )}
          </div>
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Practice instructions", "Yêu cầu thực hành")}</span>
            <Textarea
              rows={4}
              placeholder={t(
                "Describe the scenario, expected behavior, and grading criteria…",
                "Mô tả kịch bản, hành vi kỳ vọng và yêu cầu thực hành cho sinh viên…",
              )}
              value={draft.labInstructions}
              onChange={(event) => onChange({ labInstructions: event.target.value })}
            />
          </label>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Select Lab", "Chọn bài Lab có sẵn")}</span>
            <select
              className="w-full rounded-md border bg-background px-3 py-2.5"
              value={draft.assignmentId}
              onChange={(event) => {
                const lab = assignments.find((entry) => entry.id === event.target.value);
                onChange({
                  assignmentId: event.target.value,
                  type: lab ? itemTypeForLab(lab) : "RUNTIME_LAB",
                  title: draft.title.trim() || lab?.title || "",
                  description:
                    lab?.instructions?.split("\n")[0]?.replace(/^#+\s*/, "").slice(0, 160) ?? "",
                });
              }}
            >
              <option value="">{t("Choose a Lab…", "Chọn bài Lab…")}</option>
              {assignments.map((lab) => {
                const tier = resolveLabTier(lab);
                const tierLabel =
                  tier === "THEORY_QUIZ_STUDIO"
                    ? "Studio Live"
                    : tier === "THEORY_QUIZ"
                      ? "Theory + Quiz"
                      : "Theory/Static";
                return (
                  <option key={lab.id} value={lab.id}>
                    {`${lab.title} [${tierLabel}]`}
                  </option>
                );
              })}
            </select>
          </label>
          {!props.loading && assignments.length === 0 && (
            <p
              role="alert"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
            >
              {t(
                "No Lab has been created in this class yet. Switch to Create new to add one.",
                "Chưa có bài Lab nào trong lớp này. Hãy chuyển sang Tạo mới để tạo bài Lab.",
              )}
            </p>
          )}
          {selectedLab && (
            <p className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">
              {selectedLab.requireRuntimeTrace
                ? t(
                    "The student mission and completion criteria are managed in MAVIS Studio.",
                    "Nhiệm vụ sinh viên và tiêu chí hoàn thành được quản lý trong MAVIS Studio.",
                  )
                : t(
                    "This Lab uses static analysis / theory & quiz assessment without Runtime Studio.",
                    "Bài Lab này đánh giá theo phân tích tĩnh / lý thuyết & trắc nghiệm (chưa bật Runtime Studio).",
                  )}
            </p>
          )}
        </div>
      )}

      <label className="block space-y-1 text-sm font-medium">
        <span>{t("Due date (optional)", "Hạn nộp (tùy chọn)")}</span>
        <Input
          type="datetime-local"
          value={draft.dueAt}
          onChange={(event) => onChange({ dueAt: event.target.value })}
        />
      </label>

      <MetadataFooterFields draft={draft} onChange={onChange} t={t} />
    </DedicatedDialogShell>
  );
}

export const CONTENT_MENU_OPTIONS: Array<{
  kind: ContentDialogKind;
  Icon: typeof BookOpen;
  iconColor: string;
  enTitle: string;
  viTitle: string;
  enDesc: string;
  viDesc: string;
}> = [
  {
    kind: "lesson-theory",
    Icon: BookOpen,
    iconColor: "text-blue-600",
    enTitle: "Theory Lesson",
    viTitle: "Bài đọc Lý thuyết",
    enDesc: "Write Markdown lesson or pick from library",
    viDesc: "Soạn bài Markdown hoặc chọn từ thư viện",
  },
  {
    kind: "lesson-arch",
    Icon: GitFork,
    iconColor: "text-indigo-600",
    enTitle: "C1–C3 Architecture Diagram",
    viTitle: "Sơ đồ kiến trúc C1–C3",
    enDesc: "Pick static diagram version from analyzed Repo",
    viDesc: "Chọn phiên bản sơ đồ tĩnh từ Repository đã phân tích",
  },
  {
    kind: "quiz",
    Icon: HelpCircle,
    iconColor: "text-amber-600",
    enTitle: "Quiz Assessment",
    viTitle: "Bài Trắc nghiệm (Quiz)",
    enDesc: "Create checkpoint quiz (70%) or pick from library",
    viDesc: "Tạo bộ câu hỏi kiểm tra (70%) hoặc chọn từ thư viện",
  },
  {
    kind: "lab",
    Icon: Play,
    iconColor: "text-emerald-600",
    enTitle: "Practice Lab (Lab Studio)",
    viTitle: "Bài Thực hành (Lab Studio)",
    enDesc: "Create MAVIS Studio 3D / Static Lab or pick existing",
    viDesc: "Tạo Lab MAVIS Studio 3D / Lab tĩnh hoặc chọn Lab có sẵn",
  },
];
