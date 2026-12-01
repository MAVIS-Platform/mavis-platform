"use client";

import { useState } from "react";
import { ArrowRight, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";

export type LabReferenceSelection = {
  projectId: string;
  modelId: string;
  snapshotId: string;
};

export function LabRepositoryLink({
  workspaceId,
  submitting = false,
  onContinue,
  onBack,
}: {
  workspaceId: string;
  submitting?: boolean | undefined;
  onContinue: (selection: LabReferenceSelection) => void;
  onBack: () => void;
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const [modelId, setModelId] = useState("");
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: Boolean(projectId) });

  const references = (projects.data ?? []).filter(
    (project) =>
      project.status === "ready" &&
      (project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate === true),
  );
  const selectedModel = (versions.data ?? []).find((version) => version.id === modelId);

  if (projects.isPending) return <LoadingState />;
  if (projects.isError) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;

  return (
    <section className="mx-auto max-w-2xl space-y-6 rounded-2xl border bg-card p-6 shadow-sm sm:p-8" aria-labelledby="lab-repository-link-title">
      <div className="space-y-2 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><GitBranch className="size-5" aria-hidden="true" /></span>
        <h2 id="lab-repository-link-title" className="text-xl font-bold tracking-tight">{t("Select repository for Studio Live", "Chọn repository cho Studio Live")}</h2>
        <p className="text-sm leading-6 text-muted-foreground">{t("Link an analyzed repository revision before opening Studio Live settings.", "Liên kết một revision repository đã phân tích trước khi mở cài đặt Studio Live.")}</p>
      </div>

      {references.length === 0 ? (
        <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
          <p>{t("No ready reference repository is available in this class.", "Lớp này chưa có repository tham chiếu ở trạng thái sẵn sàng.")}</p>
          <Button type="button" variant="outline" className="mt-4" onClick={onBack}>{t("Back to Add content", "Quay lại Thêm nội dung")}</Button>
        </div>
      ) : (
        <div className="space-y-5">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Repository", "Repository")}</span>
            <select
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={projectId}
              onChange={(event) => {
                setProjectId(event.target.value);
                setModelId("");
              }}
            >
              <option value="">{t("Select a ready repository…", "Chọn repository sẵn sàng…")}</option>
              {references.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>

          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Analyzed revision", "Revision đã phân tích")}</span>
            <select
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={modelId}
              disabled={!projectId || versions.isPending}
              onChange={(event) => setModelId(event.target.value)}
            >
              <option value="">{versions.isPending ? t("Loading revisions…", "Đang tải revision…") : t("Select a revision…", "Chọn revision…")}</option>
              {(versions.data ?? []).map((version) => <option key={version.id} value={version.id}>{`${t("Revision", "Revision")} ${version.revision} · ${version.label}`}</option>)}
            </select>
          </label>

          {projectId && !versions.isPending && (versions.data?.length ?? 0) === 0 && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">{t("This repository has no analyzed revision yet.", "Repository này chưa có revision đã phân tích.")}</p>}
          {versions.isError && <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />}

          <div className="flex flex-wrap justify-between gap-3 border-t pt-5">
            <Button type="button" variant="outline" onClick={onBack}>{t("Back to Add content", "Quay lại Thêm nội dung")}</Button>
            <Button type="button" disabled={submitting || !selectedModel} onClick={() => selectedModel && onContinue({ projectId, modelId: selectedModel.id, snapshotId: selectedModel.snapshotId })}>
              {submitting ? t("Linking repository…", "Đang liên kết repository…") : t("Continue to Studio Live", "Tiếp tục đến Studio Live")}
              <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
