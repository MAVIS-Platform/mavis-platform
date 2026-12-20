"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, Network, PanelsTopLeft, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { ArchitecturePresentationWithLecturerOverrides } from "./architecture-presentation";
import { AssignmentSourcePicker } from "@/features/assignments/source-picker";
import { LecturerArchitectureEditor } from "./lecturer-architecture-editor";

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
  onModelSelected?: (selection: { modelId: string; snapshotId: string; title: string }) => void;
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const [modelId, setModelId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<PreviewMode>("diagram");
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const publishedOnSelection = useRef(new Set<string>());
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: Boolean(projectId) });
  const model = useApiQuery(
    "model",
    { modelId, projectId },
    { enabled: Boolean(projectId && modelId) },
  );
  const preparedVersions = useApiQuery("referenceVersions", { workspaceId });
  const publish = useApiMutation("publishReference", { suppressToast: true });

  const selectedProject = (projects.data ?? []).find((project) => project.id === projectId);
  const orderedVersions = useMemo(
    () => [...(versions.data ?? [])].sort((a, b) => b.revision - a.revision),
    [versions.data],
  );
  const latestVersion = orderedVersions[0];
  const selectedVersion =
    orderedVersions.find((version) => version.id === modelId) ?? latestVersion;
  const isPrepared = Boolean(
    selectedVersion &&
    (preparedVersions.data ?? []).some(
      (version) => version.snapshot.id === selectedVersion.snapshotId,
    ),
  );

  useEffect(() => {
    if (!selectedVersion || modelId) return;
    setModelId(selectedVersion.id);
    setSelectedId(null);
  }, [modelId, selectedVersion]);

  useEffect(() => {
    if (!selectedVersion || !modelId || !onModelSelected) return;
    onModelSelected({
      modelId,
      snapshotId: selectedVersion.snapshotId,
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRepositoryDialogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
            {projectId
              ? t("Change repository", "Đổi repository")
              : t("Add repository", "Thêm repository")}
          </Button>
        </div>

        <Dialog open={repositoryDialogOpen} onOpenChange={setRepositoryDialogOpen}>
          <DialogContent className="max-h-[90svh] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("Repository Library", "Thư viện Repository")}</DialogTitle>
              <DialogDescription>
                {t(
                  "Select a saved revision, or import a repository without leaving this editor.",
                  "Chọn revision đã lưu, hoặc nhập repository mới ngay trong trình soạn thảo này.",
                )}
              </DialogDescription>
            </DialogHeader>
            <AssignmentSourcePicker
              workspaceId={workspaceId}
              title={t("Repository for Interactive Diagram", "Repository cho Sơ đồ tương tác")}
              usageContext="repository"
              onChange={() => undefined}
              onVersionChange={(version, pending) => {
                if (pending || !version.projectId || !version.modelId) return;
                setProjectId(version.projectId);
                setModelId(version.modelId);
                setRepositoryDialogOpen(false);
              }}
              onAnalysisComplete={(version) => {
                setProjectId(version.projectId);
                setModelId(version.modelId);
                setRepositoryDialogOpen(false);
                void projects.refetch();
                void preparedVersions.refetch();
              }}
            />
          </DialogContent>
        </Dialog>

        {!projectId && (
          <p
            role="status"
            className="mt-4 rounded-xl border border-dashed p-4 text-sm text-muted-foreground"
          >
            {t(
              "Add or select a repository first. Its analyzed architecture will be used to create this interactive diagram.",
              "Hãy thêm hoặc chọn repository trước. Kiến trúc đã phân tích của nó sẽ được dùng để tạo sơ đồ tương tác.",
            )}
          </p>
        )}
        {projectId && selectedProject && (
          <p className="mt-4 flex items-center gap-2 rounded-xl border bg-muted/20 p-3 text-sm">
            <GitBranch className="size-4 text-primary" aria-hidden="true" />
            <span>{t("Repository ready:", "Repository đã chọn:")}</span>
            <strong>{repositoryName(selectedProject)}</strong>
            {selectedVersion && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                {t("Revision", "Revision")} {selectedVersion.snapshotId.slice(0, 8)}
              </span>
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
              <Button type="button" size="sm" variant="outline" onClick={() => setEditorOpen(true)}>
                <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Edit teaching layer", "Chỉnh lớp giảng dạy")}
              </Button>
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
          <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
            <DialogContent className="flex h-[92svh] max-w-[96vw] flex-col overflow-hidden p-0 sm:max-w-[96vw]">
              <DialogHeader className="shrink-0 border-b px-6 py-5 pr-14">
                <DialogTitle>
                  {t("Edit architecture for teaching", "Chỉnh kiến trúc phục vụ giảng dạy")}
                </DialogTitle>
                <DialogDescription>
                  {t(
                    "Your changes are an overlay on the analyzed architecture. They do not alter the repository or source analysis.",
                    "Các thay đổi là lớp phủ trên kiến trúc đã phân tích, không làm thay đổi repository hoặc dữ liệu phân tích nguồn.",
                  )}
                </DialogDescription>
              </DialogHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                <LecturerArchitectureEditor model={model.data} />
              </div>
            </DialogContent>
          </Dialog>
          <div className="rounded-xl border bg-muted/10 p-2 sm:p-3">
            <ArchitecturePresentationWithLecturerOverrides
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
                "The analyzed architecture stays read-only. Use the teaching layer to rename, describe, or hide material for learners.",
                "Kiến trúc đã phân tích luôn chỉ đọc. Dùng lớp giảng dạy để đổi tên, thêm mô tả hoặc ẩn nội dung với sinh viên.",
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
