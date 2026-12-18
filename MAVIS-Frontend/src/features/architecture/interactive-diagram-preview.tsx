"use client";

import { useEffect, useRef, useState } from "react";
import { GitBranch, Network, PanelsTopLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { ArchitecturePresentation } from "./architecture-presentation";

type PreviewMode = "diagram" | "graph";

function repositoryName(project: { name: string; repository: string }) {
  const match = project.repository.match(/github\.com\/[^/\s]+\/([^/\s]+)/i);
  return match?.[1]?.replace(/\.git$/i, "") || project.name;
}

/**
 * A lecturer-facing review surface. Each ready reference repository has one active
 * analyzed source. Selecting it opens that source's diagram and makes the snapshot
 * available to the existing Course authoring hand-off.
 */
export function InteractiveDiagramPreview({
  workspaceId,
  flowMode = "content",
  embedded = false,
  onModelSelected,
}: {
  workspaceId: string;
  flowMode?: "setup" | "content";
  embedded?: boolean;
  onModelSelected?: (selection: { modelId: string; title: string }) => void;
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const [modelId, setModelId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<PreviewMode>("diagram");
  const publishedOnSelection = useRef(new Set<string>());
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: Boolean(projectId) });
  const model = useApiQuery(
    "model",
    { modelId, projectId },
    { enabled: Boolean(projectId && modelId) },
  );
  const preparedVersions = useApiQuery("referenceVersions", { workspaceId });
  const publish = useApiMutation("publishReference");

  const referenceProjects = (projects.data ?? []).filter(
    (project) =>
      project.status === "ready" &&
      (project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate === true),
  );
  const selectedProject = referenceProjects.find((project) => project.id === projectId);
  const selectedVersion = [...(versions.data ?? [])].sort((a, b) => b.revision - a.revision)[0];
  const isPrepared = Boolean(
    selectedVersion &&
    (preparedVersions.data ?? []).some(
      (version) => version.snapshot.id === selectedVersion.snapshotId,
    ),
  );

  const chooseProject = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setModelId("");
    setSelectedId(null);
  };

  useEffect(() => {
    if (!selectedVersion || modelId === selectedVersion.id) return;
    setModelId(selectedVersion.id);
    setSelectedId(null);
  }, [modelId, selectedVersion]);

  useEffect(() => {
    if (!selectedVersion || !modelId || !onModelSelected) return;
    onModelSelected({
      modelId,
      title: selectedProject ? repositoryName(selectedProject) : selectedVersion.snapshotId,
    });
  }, [modelId, onModelSelected, selectedProject, selectedVersion]);

  useEffect(() => {
    if (
      !selectedProject ||
      !selectedVersion ||
      preparedVersions.isPending ||
      isPrepared ||
      publish.isPending
    )
      return;
    const key = `${selectedProject.id}:${selectedVersion.snapshotId}`;
    if (publishedOnSelection.current.has(key)) return;
    publishedOnSelection.current.add(key);
    publish.mutate(
      {
        workspaceId,
        projectId: selectedProject.id,
        snapshotId: selectedVersion.snapshotId,
      },
      {
        onSuccess: () => {
          void projects.refetch();
          void preparedVersions.refetch();
        },
        onError: () => publishedOnSelection.current.delete(key),
      },
    );
  }, [
    isPrepared,
    preparedVersions,
    preparedVersions.isPending,
    projects,
    publish,
    selectedProject,
    selectedVersion,
    workspaceId,
  ]);

  const content = projects.isPending ? (
    <LoadingState />
  ) : projects.isError ? (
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
          </div>
        </div>

        <div className="mt-5 max-w-2xl">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{t("Repository", "Repository")}</span>
            <select
              value={projectId}
              onChange={(event) => chooseProject(event.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              <option value="">
                {t("Select a ready repository…", "Chọn repository sẵn sàng…")}
              </option>
              {referenceProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {repositoryName(project)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {referenceProjects.length === 0 && (
          <p
            role="status"
            className="mt-4 rounded-xl border border-dashed p-4 text-sm text-muted-foreground"
          >
            {t(
              "Add and analyze a reference repository before reviewing an interactive diagram.",
              "Hãy thêm và phân tích repository tham chiếu trước khi xem sơ đồ tương tác.",
            )}
          </p>
        )}
        {projectId && !versions.isPending && (versions.data?.length ?? 0) === 0 && (
          <p
            role="status"
            className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200"
          >
            {t(
              "This repository has no analyzed revision yet.",
              "Repository này chưa có revision đã phân tích.",
            )}
          </p>
        )}
        {versions.isError && (
          <div className="mt-4">
            <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
          </div>
        )}
      </div>

      {model.isPending && modelId ? (
        <LoadingState label={t("Loading interactive diagram…", "Đang tải sơ đồ tương tác…")} />
      ) : null}
      {model.isError && <ErrorState error={model.error} onRetry={() => void model.refetch()} />}
      {model.data && selectedVersion ? (
        <section
          className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5"
          aria-label={t("Interactive diagram", "Sơ đồ tương tác")}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <GitBranch className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate font-semibold">
                {selectedProject ? repositoryName(selectedProject) : ""}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "diagram" ? "default" : "outline"}
                onClick={() => setMode("diagram")}
              >
                <PanelsTopLeft className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("C1–C3", "C1–C3")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === "graph" ? "default" : "outline"}
                onClick={() => setMode("graph")}
              >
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
              systemName={selectedProject ? repositoryName(selectedProject) : undefined}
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
          </div>
          {publish.error && (
            <ErrorState
              error={publish.error}
              onRetry={() => {
                publish.reset();
                void preparedVersions.refetch();
              }}
            />
          )}
        </section>
      ) : null}
    </section>
  );

  if (embedded) return content;

  return (
    <CourseSetupFlowFrame
      workspaceId={workspaceId}
      currentStep="interactive-diagram"
      flowMode={flowMode}
    >
      {content}
    </CourseSetupFlowFrame>
  );
}
