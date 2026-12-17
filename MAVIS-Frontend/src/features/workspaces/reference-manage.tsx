"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, GitBranch, LoaderCircle, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { AssignmentSourcePicker, CURATED_SAMPLE_REPOS } from "@/features/assignments/source-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/forms";
import { ErrorState } from "@/components/shared/request-state";
import { useApi, useApiMutation, useApiQuery, usePermission } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import type { AnalysisJob, Project } from "@/types/domain";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";

type PendingReferenceImport = { projectId: string; snapshotId: string; jobId: string };

function isActiveAnalysis(job: AnalysisJob) {
  return ["queued", "processing", "running"].includes(job.status);
}

function referenceProjectName(project: Project) {
  const match = project.repository.match(/github\.com\/[^/\s]+\/([^/\s]+)/i);
  return match?.[1]?.replace(/\.git$/i, "") || project.name;
}

function ReferenceImportProgress({
  pending,
  onFinished,
}: {
  pending: PendingReferenceImport;
  onFinished: (jobId: string) => void;
}) {
  const { t, locale } = useLocale();
  const job = useApiQuery("analysisJob", { jobId: pending.jobId }, { poll: true });
  const failureNotified = useRef(false);
  const [displayProgress, setDisplayProgress] = useState(1);
  const [completionVisible, setCompletionVisible] = useState(false);
  const completed = job.data?.status === "completed" || job.data?.status === "partial";
  const failed = ["failed", "cancelled", "timed-out"].includes(job.data?.status ?? "");
  const progress = completed ? 100 : displayProgress;

  useEffect(() => {
    if (completed || failed) return;
    const timer = window.setInterval(() => {
      setDisplayProgress((current) => {
        if (current >= 99) return 99;
        const step = current < 55 ? 3 : current < 80 ? 2 : 1;
        return Math.min(99, current + step);
      });
    }, 650);
    return () => window.clearInterval(timer);
  }, [completed, failed]);

  useEffect(() => {
    if (!completed) return;
    setDisplayProgress(100);
    const timer = window.setTimeout(() => setCompletionVisible(true), 700);
    return () => window.clearTimeout(timer);
  }, [completed]);

  useEffect(() => {
    if (!completed || !completionVisible || !job.data?.modelId) return;
    toast.success(
      t(
        "Repository analyzed. Review its interactive diagram before adding it to the Course.",
        "Đã phân tích repository. Hãy xem sơ đồ tương tác trước khi thêm vào khóa học.",
      ),
    );
    onFinished(pending.jobId);
  }, [completed, completionVisible, job.data?.modelId, onFinished, pending.jobId, t]);

  useEffect(() => {
    if (!failed || failureNotified.current) return;
    failureNotified.current = true;
    toast.error(
      job.data?.message ||
        t("Repository analysis did not complete.", "Phân tích repository chưa hoàn tất."),
    );
    onFinished(pending.jobId);
  }, [failed, job.data?.message, onFinished, pending.jobId, t]);

  if (job.isError) {
    return (
      <div className="space-y-2 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
        <ErrorState error={job.error} onRetry={() => void job.refetch()} />
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="ghost" onClick={() => onFinished(pending.jobId)}>
            {t("Dismiss", "Đóng")}
          </Button>
        </div>
      </div>
    );
  }

  if (failed) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/30 bg-primary/[0.04] p-4">
      <div className="flex min-w-0 items-center gap-3">
        <div
          className="grid size-12 shrink-0 place-items-center rounded-full"
          style={{
            background: `conic-gradient(hsl(var(--primary)) ${progress * 3.6}deg, hsl(var(--muted)) 0deg)`,
          }}
          aria-label={t(`Repository analysis ${progress}%`, `Phân tích repository ${progress}%`)}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <span className="grid size-9 place-items-center rounded-full bg-card text-xs font-semibold tabular-nums">
            {progress}%
          </span>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-semibold">
            <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden="true" />
            {t("Analyzing reference repository", "Đang phân tích repository tham chiếu")}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {job.data?.message ||
              t("Preparing C1–C3 architecture models…", "Đang chuẩn bị sơ đồ kiến trúc C1–C3…")}
          </p>
          <div
            className="mt-2 h-1.5 w-52 max-w-full overflow-hidden rounded-full bg-muted"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function ReferenceProjectRow({
  project,
  onDelete,
}: {
  project: Project;
  onDelete: (project: Project) => void;
}) {
  const { t, locale } = useLocale();
  const versions = useApiQuery(
    "modelVersions",
    { projectId: project.id },
    { enabled: project.status === "ready" && !project.referenceSnapshotId },
  );
  const hasModel = Boolean(project.referenceSnapshotId) || (versions.data?.length ?? 0) > 0;
  const checkingModels =
    project.status === "ready" && !project.referenceSnapshotId && versions.isPending;
  const badgeVariant =
    project.status === "ready" && hasModel
      ? "success"
      : project.status === "processing" || checkingModels
        ? "secondary"
        : "warning";
  const badgeLabel =
    project.status === "ready" && hasModel
      ? t("Ready", "Sẵn sàng")
      : project.status === "processing"
        ? t("Analyzing…", "Đang phân tích…")
        : checkingModels
          ? t("Checking…", "Đang kiểm tra…")
          : project.status === "ready"
            ? t("Needs analysis", "Chưa phân tích")
            : t("Pending", "Đang chuẩn bị");

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
      <div className="min-w-0 space-y-0.5">
        <p className="truncate font-semibold">{referenceProjectName(project)}</p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {project.repository ||
            (project.status !== "ready"
              ? t("Importing source…", "Đang nhập mã nguồn…")
              : t("Uploaded ZIP archive", "Tệp nén ZIP"))}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => onDelete(project)}
        >
          <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
          {t("Delete", "Xóa")}
        </Button>
      </div>
    </li>
  );
}

export function ReferenceManagement({ workspaceId }: { workspaceId: string }) {
  const allowed = usePermission("workspace:manage");
  const { t, locale } = useLocale();
  const api = useApi();
  const cache = useQueryClient();
  const params = useSearchParams();
  const flowMode = params?.get("flow") === "setup" ? "setup" : "content";
  const [importOpen, setImportOpen] = useState(false);
  const [prefilledRepoUrl, setPrefilledRepoUrl] = useState("");
  const [pendingImport, setPendingImport] = useState<PendingReferenceImport | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const settledJobIds = useRef(new Set<string>());
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const deleteReference = useApiMutation("deleteWorkspaceReference");
  const referenceProjects = useMemo(
    () =>
      (projects.data ?? []).filter(
        (project) => project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate,
      ),
    [projects.data],
  );
  const referenceJobQueries = useQueries({
    queries: referenceProjects.map((project) => ({
      queryKey: ["api", "analysisJobs", { projectId: project.id }],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.execute("analysisJobs", { projectId: project.id }, signal),
      // This initial, read-only lookup is only for restoring a screen after navigation.
      // Once an active job is found, ReferenceImportProgress polls that single job instead.
      staleTime: 15_000,
      enabled: allowed,
    })),
  });
  const restoredPendingImport = useMemo(() => {
    const activeJobs = referenceJobQueries
      .flatMap((query) => query.data ?? [])
      .filter(isActiveAnalysis);
    const job = activeJobs[0];
    return job ? { projectId: job.projectId, snapshotId: job.snapshotId, jobId: job.id } : null;
  }, [referenceJobQueries]);
  const existingRefs = referenceProjects.filter(
    (project) => project.id !== pendingImport?.projectId,
  );

  useEffect(() => {
    if (
      pendingImport ||
      !restoredPendingImport ||
      settledJobIds.current.has(restoredPendingImport.jobId)
    )
      return;
    setPendingImport(restoredPendingImport);
  }, [pendingImport, restoredPendingImport]);

  if (!allowed) return null;

  const openWithRepo = (url = "") => {
    setPrefilledRepoUrl(url);
    setImportOpen(true);
  };

  const finishPendingImport = (jobId: string) => {
    settledJobIds.current.add(jobId);
    setPendingImport(null);
    void cache.invalidateQueries({ queryKey: ["api", "modelVersions"] });
    void cache.invalidateQueries({ queryKey: ["api", "analysisJobs"] });
    void cache.invalidateQueries({ queryKey: ["api", "workspaceProjects"] });
    void projects.refetch();
  };

  const content = (
    <section className="space-y-6">
      {pendingImport ? (
        <ReferenceImportProgress pending={pendingImport} onFinished={finishPendingImport} />
      ) : null}
      {existingRefs.length > 0 && (
        <div className="space-y-3 rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {t(
                "Imported reference repositories in this class",
                "Repository đã nhập trong lớp này",
              )}
            </h3>
            <Badge variant="outline">{existingRefs.length}</Badge>
          </div>
          <ul className="divide-y rounded-xl border">
            {existingRefs.map((project) => (
              <ReferenceProjectRow
                key={project.id}
                project={project}
                onDelete={(target) => {
                  deleteReference.reset();
                  setDeleteTarget(target);
                }}
              />
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">
              {t("Curated sample repositories", "Kho dự án mẫu có sẵn")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Pick one of the official MAVIS benchmark repositories to import & analyze directly into this class.",
                "Chọn nhanh kho mã nguồn chuẩn của MAVIS để nhập và phân tích thẳng vào lớp này.",
              )}
            </p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {CURATED_SAMPLE_REPOS.map((repo) => (
            <article
              key={repo.id}
              className="flex flex-col justify-between gap-3 rounded-xl border bg-muted/20 p-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                    <GitBranch className="size-3.5 text-primary" aria-hidden="true" />
                    {repo.name}
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {repo.stack}
                  </Badge>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t(repo.summaryEn, repo.summaryVi)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                className="w-full"
                onClick={() => openWithRepo(repo.url)}
              >
                {t("Use this repository", "Dùng repo này")}
              </Button>
            </article>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={() => openWithRepo("")}
        className="group flex min-h-[190px] w-full flex-col items-center justify-center rounded-2xl border border-dashed border-primary/40 bg-blue-50/70 px-6 py-8 text-center transition-colors hover:border-primary/60 hover:bg-blue-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:bg-blue-950/20 dark:hover:bg-blue-950/35"
      >
        <span className="grid size-12 place-items-center rounded-full border-2 border-dashed border-muted-foreground/50 text-foreground transition-colors group-hover:border-primary group-hover:text-primary">
          <Plus className="size-6" aria-hidden="true" />
        </span>
        <span className="mt-3 text-base font-semibold">
          {t("Import reference repository", "Nhập repository tham chiếu")}
        </span>
        <span className="mt-1.5 max-w-md text-xs leading-5 text-muted-foreground">
          {t(
            "Connect a GitHub repo or copy from another class to analyze C1–C3 architecture models.",
            "Kết nối repo GitHub hoặc dùng lại từ lớp khác để phân tích mô hình kiến trúc C1–C3.",
          )}
        </span>
      </button>

      {importOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("Import reference repository", "Nhập repository tham chiếu")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
              <div className="flex items-center gap-2">
                <FolderGit2 className="size-4 text-teal-600" aria-hidden="true" />
                <h2 className="text-base font-semibold">
                  {t("Import & analyze repository", "Nhập & phân tích repository")}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t("Close", "Đóng")}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="overflow-y-auto p-5">
              <AssignmentSourcePicker
                workspaceId={workspaceId}
                title={t("Course repository", "Repository khóa học")}
                usageContext="repository"
                initialRepositoryUrl={prefilledRepoUrl}
                onChange={() => undefined}
                onAnalysisStarted={(pending) => {
                  setPendingImport(pending);
                  setImportOpen(false);
                  void projects.refetch();
                }}
              />
            </div>
            <div className="flex justify-end border-t bg-muted/20 px-5 py-3.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setImportOpen(false)}
              >
                {t("Close", "Đóng")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleteReference.isPending) setDeleteTarget(null);
        }}
        title={t("Delete reference repository?", "Xóa repository tham chiếu?")}
        description={t(
          "This permanently removes the imported source, generated C1–C3 architecture, and analysis data from this class. This cannot be undone.",
          "Thao tác này xóa vĩnh viễn mã nguồn đã nhập, sơ đồ C1–C3 và dữ liệu phân tích khỏi lớp này. Không thể hoàn tác.",
        )}
        pending={deleteReference.isPending}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteReference.mutate(
            { workspaceId, projectId: deleteTarget.id },
            {
              onSuccess: () => {
                toast.success(t("Reference repository deleted.", "Đã xóa repository tham chiếu."));
                setDeleteTarget(null);
                void projects.refetch();
              },
            },
          );
        }}
        error={
          deleteReference.error ? (
            <p role="alert" className="text-sm text-destructive">
              {getLocalizedErrorMessage(deleteReference.error, t("en", "vi") as "vi" | "en")}
            </p>
          ) : undefined
        }
      >
        <p className="break-words font-medium">
          {deleteTarget ? referenceProjectName(deleteTarget) : ""}
        </p>
      </ConfirmDialog>
    </section>
  );

  return (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="repository" flowMode={flowMode}>
      {content}
    </CourseSetupFlowFrame>
  );
}
