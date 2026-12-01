"use client";

import { useState } from "react";
import { ArrowRight, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";

export type LabRepositorySelection = {
  projectId: string;
  runtimeSourceModelId: string;
};

function repositoryName(project: { name: string; repository: string }) {
  const match = project.repository.match(/github\.com\/[^/\s]+\/([^/\s]+)/i);
  return match?.[1]?.replace(/\.git$/i, "") || project.name;
}

export function LabRepositoryLink({
  workspaceId,
  submitting = false,
  onContinue,
  onBack,
}: {
  workspaceId: string;
  submitting?: boolean | undefined;
  onContinue: (selection: LabRepositorySelection) => void;
  onBack?: (() => void) | undefined;
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: Boolean(projectId) });

  const references = (projects.data ?? []).filter(
    (project) =>
      project.status === "ready" &&
      (project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate === true),
  );
  const selectedModel = [...(versions.data ?? [])].sort((a, b) => b.revision - a.revision)[0];

  if (projects.isPending) return <LoadingState />;
  if (projects.isError) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;

  return (
    <section className="mx-auto max-w-2xl space-y-6 rounded-2xl border bg-card p-6 shadow-sm sm:p-8" aria-labelledby="lab-repository-link-title">
      <div className="space-y-2 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><GitBranch className="size-5" aria-hidden="true" /></span>
        <h2 id="lab-repository-link-title" className="text-xl font-bold tracking-tight">{t("Select repository for Studio Live", "Chọn repository cho Studio Live")}</h2>
        <p className="text-sm leading-6 text-muted-foreground">{t("Link a ready repository before opening Studio Live settings.", "Liên kết repository sẵn sàng trước khi mở cài đặt Studio Live.")}</p>
      </div>

      {references.length === 0 ? (
        <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
          <p>{t("No ready reference repository is available in this class.", "Lớp này chưa có repository tham chiếu ở trạng thái sẵn sàng.")}</p>
          {onBack && (
            <Button type="button" variant="outline" className="mt-4" onClick={onBack}>
              {t("Back to Add content", "Quay lại Thêm nội dung")}
            </Button>
          )}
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
              }}
            >
              <option value="">{t("Select a ready repository…", "Chọn repository sẵn sàng…")}</option>
              {references.map((project) => <option key={project.id} value={project.id}>{repositoryName(project)}</option>)}
            </select>
          </label>

          {projectId && versions.isPending && <p role="status" className="text-sm text-muted-foreground">{t("Preparing repository for Studio Live…", "Đang chuẩn bị repository cho Studio Live…")}</p>}
          {projectId && !versions.isPending && (versions.data?.length ?? 0) === 0 && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">{t("This repository is not ready for Studio Live yet.", "Repository này chưa sẵn sàng cho Studio Live.")}</p>}
          {versions.isError && <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />}

          <div className={`flex flex-wrap gap-3 border-t pt-5 ${onBack ? "justify-between" : "justify-end"}`}>
            {onBack && (
              <Button type="button" variant="outline" onClick={onBack}>
                {t("Back to Add content", "Quay lại Thêm nội dung")}
              </Button>
            )}
            <Button type="button" disabled={submitting || !selectedModel} onClick={() => selectedModel && onContinue({ projectId, runtimeSourceModelId: selectedModel.id })}>
              {submitting ? t("Linking repository…", "Đang liên kết repository…") : t("Continue to Studio Live", "Tiếp tục đến Studio Live")}
              <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
