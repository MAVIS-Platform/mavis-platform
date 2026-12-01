"use client";

import { useState } from "react";
import { CheckCircle2, GitBranch, Network, PanelsTopLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { ArchitecturePresentation } from "./architecture-presentation";

type PreviewMode = "diagram" | "graph";

/**
 * A lecturer-facing review surface. Publishing the selected snapshot is the durable
 * hand-off into Course authoring; CourseBuilder deliberately reads only published
 * snapshots, rather than every repository that happens to have been analyzed.
 */
export function InteractiveDiagramPreview({ workspaceId, flowMode = "content" }: {
  workspaceId: string;
  flowMode?: "setup" | "content";
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const [modelId, setModelId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<PreviewMode>("diagram");
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: Boolean(projectId) });
  const model = useApiQuery("model", { modelId, projectId }, { enabled: Boolean(projectId && modelId) });
  const preparedVersions = useApiQuery("referenceVersions", { workspaceId });
  const publish = useApiMutation("publishReference");

  const referenceProjects = (projects.data ?? []).filter(
    (project) =>
      project.status === "ready" &&
      (project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate === true),
  );
  const selectedProject = referenceProjects.find((project) => project.id === projectId);
  const selectedVersion = (versions.data ?? []).find((version) => version.id === modelId);
  const isPrepared = Boolean(
    selectedVersion &&
      (preparedVersions.data ?? []).some((version) => version.snapshot.id === selectedVersion.snapshotId),
  );

  const chooseProject = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setModelId("");
    setSelectedId(null);
  };

  const chooseVersion = (nextModelId: string) => {
    setModelId(nextModelId);
    setSelectedId(null);
  };

  const markPrepared = () => {
    if (!selectedProject || !selectedVersion || publish.isPending) return;
    publish.mutate(
      {
        workspaceId,
        projectId: selectedProject.id,
        snapshotId: selectedVersion.snapshotId,
      },
      {
        onSuccess: () => {
          toast.success(
            t(
              "Interactive Diagram is ready to add to the Course.",
              "Sơ đồ tương tác đã sẵn sàng để thêm vào khóa học.",
            ),
          );
          void projects.refetch();
          void preparedVersions.refetch();
        },
      },
    );
  };

  const content = projects.isPending ? <LoadingState /> : projects.isError ? (
    <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
  ) : (
    <section className="space-y-5" aria-labelledby="interactive-diagram-title">
      <div className="rounded-2xl border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              {t("Course authoring", "Biên soạn khóa học")}
            </p>
            <h2 id="interactive-diagram-title" className="text-xl font-bold tracking-tight">
              {t("Interactive Diagram Preview", "Xem trước sơ đồ tương tác")}
            </h2>
            <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
              {t(
                "Review C1–C3 and the dependency graph before making this repository revision available in Update Course.",
                "Xem C1–C3 và đồ thị phụ thuộc trước khi đưa revision repository này vào phần Cập nhật khóa học.",
              )}
            </p>
          </div>
          {selectedVersion && (
            <Badge variant={isPrepared ? "success" : "secondary"} className="gap-1.5">
              {isPrepared ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : null}
              {isPrepared ? t("Prepared", "Đã chuẩn bị") : t("Review required", "Cần xem duyệt")}
            </Badge>
          )}
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Repository", "Repository")}</span>
            <select
              value={projectId}
              onChange={(event) => chooseProject(event.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              <option value="">{t("Select a ready repository…", "Chọn repository sẵn sàng…")}</option>
              {referenceProjects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Revision", "Revision")}</span>
            <select
              value={modelId}
              disabled={!projectId || versions.isPending}
              onChange={(event) => chooseVersion(event.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">
                {versions.isPending ? t("Loading revisions…", "Đang tải revision…") : t("Select a revision…", "Chọn revision…")}
              </option>
              {(versions.data ?? []).map((version) => (
                <option key={version.id} value={version.id}>
                  {`${t("Revision", "Revision")} ${version.revision} · ${version.label}`}
                </option>
              ))}
            </select>
          </label>
        </div>

        {referenceProjects.length === 0 && (
          <p role="status" className="mt-4 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {t(
              "Add and analyze a reference repository before reviewing an interactive diagram.",
              "Hãy thêm và phân tích repository tham chiếu trước khi xem sơ đồ tương tác.",
            )}
          </p>
        )}
        {projectId && !versions.isPending && (versions.data?.length ?? 0) === 0 && (
          <p role="status" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
            {t("This repository has no analyzed revision yet.", "Repository này chưa có revision đã phân tích.")}
          </p>
        )}
        {versions.isError && <div className="mt-4"><ErrorState error={versions.error} onRetry={() => void versions.refetch()} /></div>}
      </div>

      {model.isPending && modelId ? <LoadingState label={t("Loading interactive diagram…", "Đang tải sơ đồ tương tác…")} /> : null}
      {model.isError && <ErrorState error={model.error} onRetry={() => void model.refetch()} />}
      {model.data && selectedVersion ? (
        <section className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5" aria-label={t("Interactive diagram", "Sơ đồ tương tác")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <GitBranch className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate font-semibold">{selectedProject?.name}</span>
              <span className="text-muted-foreground">·</span>
              <span className="shrink-0 text-muted-foreground">{t("Revision", "Revision")} {selectedVersion.revision}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant={mode === "diagram" ? "default" : "outline"} onClick={() => setMode("diagram")}>
                <PanelsTopLeft className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("C1–C3", "C1–C3")}
              </Button>
              <Button type="button" size="sm" variant={mode === "graph" ? "default" : "outline"} onClick={() => setMode("graph")}>
                <Network className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Dependency Graph", "Đồ thị phụ thuộc")}
              </Button>
            </div>
          </div>
          <div className="rounded-xl border bg-muted/10 p-2 sm:p-3">
            <ArchitecturePresentation
              model={model.data}
              selectedId={selectedId}
              onSelect={setSelectedId}
              systemName={selectedProject?.name}
              mode={mode}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-xs leading-5 text-muted-foreground">
              {t(
                "Inspect nodes, relationships, and their evidence above. Editing the generated architecture is not part of this step.",
                "Hãy kiểm tra node, quan hệ và bằng chứng ở trên. Chỉnh sửa kiến trúc sinh tự động chưa thuộc bước này.",
              )}
            </p>
            <Button type="button" disabled={isPrepared || publish.isPending} onClick={markPrepared}>
              <CheckCircle2 className="mr-1.5 size-4" aria-hidden="true" />
              {isPrepared
                ? t("Ready for Update Course", "Sẵn sàng cho Cập nhật khóa học")
                : publish.isPending
                  ? t("Saving…", "Đang lưu…")
                  : t("Use in Update Course", "Dùng trong Cập nhật khóa học")}
            </Button>
          </div>
          {publish.error && <ErrorState error={publish.error} onRetry={markPrepared} />}
        </section>
      ) : null}
    </section>
  );

  return (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="interactive-diagram" flowMode={flowMode}>
      {content}
    </CourseSetupFlowFrame>
  );
}
