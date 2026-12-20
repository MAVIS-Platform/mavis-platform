"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  GitBranch,
  Maximize2,
  Network,
  PanelsTopLeft,
  Pencil,
  Plus,
  Search,
} from "lucide-react";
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
import { ScenarioCanvasEditor } from "./scenario-canvas-editor";

type PreviewView = "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";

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
  const [view, setView] = useState<PreviewView>("CONTAINER");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [scenarioEditing, setScenarioEditing] = useState(false);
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
    if (!latestVersion || modelId) return;
    setModelId(latestVersion.id);
    setSelectedId(null);
  }, [latestVersion, modelId]);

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

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!model.data || !query) return { elements: [], connections: [] };
    const elements = model.data.elements
      .filter((element) => element.name.toLowerCase().includes(query))
      .slice(0, 8);
    const connections = model.data.edges
      .filter((edge) => {
        const source =
          model.data?.elements.find((element) => element.id === edge.from)?.name ?? edge.from;
        const target =
          model.data?.elements.find((element) => element.id === edge.to)?.name ?? edge.to;
        return `${source} ${target} ${edge.protocol}`.toLowerCase().includes(query);
      })
      .slice(0, 8);
    return { elements, connections };
  }, [model.data, searchQuery]);

  const exportSvg = () => {
    const svg = workspaceRef.current?.querySelector<SVGSVGElement>(
      'svg[aria-label="Architecture diagram SVG preview"]',
    );
    if (!svg) return;
    const payload = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([payload], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedProject ? repositoryName(selectedProject) : "interactive-diagram"}.svg`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const toggleFullscreen = async () => {
    if (!workspaceRef.current) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else await workspaceRef.current.requestFullscreen?.();
  };

  const content = projects.isPending ? (
    <LoadingState />
  ) : projects.isError ? (
    <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
  ) : (
    <section
      ref={workspaceRef}
      className="flex min-h-[min(760px,calc(100svh-112px))] flex-col overflow-hidden bg-background"
      aria-labelledby="interactive-diagram-title"
    >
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

      <header className="flex min-h-14 items-center justify-between gap-3 border-b bg-card px-4 py-2 shadow-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
            onClick={() => window.history.back()}
            aria-label={t("Back", "Quay lại")}
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0">
            <h2 id="interactive-diagram-title" className="truncate text-base font-semibold">
              {t("Interactive Diagram", "Sơ đồ tương tác")}
            </h2>
            {selectedProject && selectedVersion ? (
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate" title={repositoryName(selectedProject)}>
                  {repositoryName(selectedProject)}
                </span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                  rev {selectedVersion.revision}
                </span>
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!scenarioEditing ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRepositoryDialogOpen(true)}
            >
              <GitBranch className="mr-1.5 size-3.5" />
              {projectId
                ? t("Change repository", "Đổi repository")
                : t("Add repository", "Thêm repository")}
            </Button>
          ) : null}
        </div>
      </header>

      {!projectId ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-md text-center">
            <p className="text-sm text-muted-foreground">
              {t(
                "Add or select a repository to load its analyzed architecture.",
                "Hãy thêm hoặc chọn repository để tải kiến trúc đã phân tích.",
              )}
            </p>
            <Button type="button" className="mt-4" onClick={() => setRepositoryDialogOpen(true)}>
              <Plus className="mr-1.5 size-4" />
              {t("Add repository", "Thêm repository")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {versions.isError ? (
            <div className="border-b px-4 py-2">
              <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
            </div>
          ) : null}
          {projectId && !versions.isPending && (versions.data?.length ?? 0) === 0 ? (
            <p
              role="status"
              className="border-b bg-amber-500/10 px-4 py-2 text-sm text-amber-900 dark:text-amber-200"
            >
              {t(
                "This repository has no analyzed revision yet.",
                "Repository này chưa có revision đã phân tích.",
              )}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2 sm:px-4">
            {!scenarioEditing ? (
              <div
                className="flex shrink-0 rounded-lg border bg-muted/40 p-0.5"
                role="tablist"
                aria-label={t("Diagram views", "Các góc nhìn sơ đồ")}
              >
                {(
                  [
                    ["CONTEXT", "Context (C1)", PanelsTopLeft],
                    ["CONTAINER", "Container (C2)", PanelsTopLeft],
                    ["COMPONENT", "Component (C3)", PanelsTopLeft],
                    ["GRAPH", "Dependency Graph", Network],
                  ] as const
                ).map(([value, label, Icon]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={view === value}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${view === value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background"}`}
                    onClick={() => setView(value)}
                  >
                    <Icon className="mr-1 inline size-3.5" />
                    {t(label, label)}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-sm font-semibold text-primary">
                {t("Edit Scenario", "Chỉnh kịch bản")}
              </span>
            )}
            {!scenarioEditing ? (
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <input
                  className="h-8 w-full rounded-md border bg-background pl-8 pr-3 text-sm"
                  placeholder={t("Search elements or connections…", "Tìm thành phần hoặc kết nối…")}
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setSearchOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setSearchOpen(false);
                  }}
                />
                {searchOpen &&
                searchQuery.trim() &&
                (searchResults.elements.length || searchResults.connections.length) ? (
                  <div
                    className="absolute left-0 top-10 z-30 w-full min-w-[320px] rounded-lg border bg-popover p-2 shadow-xl"
                    onMouseLeave={() => setSearchOpen(false)}
                  >
                    {searchResults.elements.length ? (
                      <div>
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground">
                          {t("Elements", "Thành phần")}
                        </p>
                        {searchResults.elements.map((element) => (
                          <button
                            type="button"
                            key={element.id}
                            className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                            onClick={() => {
                              setSelectedId(element.id);
                              setSearchOpen(false);
                            }}
                          >
                            {element.name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {searchResults.connections.length ? (
                      <div className="mt-1 border-t pt-1">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground">
                          {t("Connections", "Kết nối")}
                        </p>
                        {searchResults.connections.map((edge) => (
                          <button
                            type="button"
                            key={edge.id}
                            className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                            onClick={() => {
                              setSelectedId(edge.id);
                              setSearchOpen(false);
                            }}
                          >
                            {edge.from} → {edge.to}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex-1" />
            )}
            <div className="flex shrink-0 items-center gap-1.5">
              {!scenarioEditing && view !== "GRAPH" ? (
                <Button type="button" size="sm" variant="outline" onClick={exportSvg}>
                  <Download className="mr-1.5 size-3.5" />
                  {t("Export SVG", "Xuất SVG")}
                </Button>
              ) : null}
              {!scenarioEditing ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void toggleFullscreen()}
                >
                  <Maximize2 className="mr-1.5 size-3.5" />
                  {t("Fullscreen", "Toàn màn hình")}
                </Button>
              ) : null}
              {!scenarioEditing ? (
                <Button
                  type="button"
                  size="sm"
                  className="bg-primary"
                  onClick={() => setScenarioEditing(true)}
                >
                  <Pencil className="mr-1.5 size-3.5" />
                  {t("Edit scenario", "Chỉnh kịch bản")}
                </Button>
              ) : null}
            </div>
          </div>
          <div
            className="min-h-0 flex-1 overflow-auto"
            aria-label={t("Interactive diagram", "Sơ đồ tương tác")}
          >
            {model.isPending && modelId ? (
              <LoadingState
                label={t("Loading interactive diagram…", "Đang tải sơ đồ tương tác…")}
              />
            ) : null}
            {model.isError ? (
              <ErrorState error={model.error} onRetry={() => void model.refetch()} />
            ) : null}
            {model.data && selectedVersion ? (
              scenarioEditing ? (
                <ScenarioCanvasEditor
                  model={model.data}
                  initialView={view}
                  onCancel={() => setScenarioEditing(false)}
                  onSaved={() => setScenarioEditing(false)}
                />
              ) : (
                <ArchitecturePresentationWithLecturerOverrides
                  model={model.data}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  systemName={selectedProject ? repositoryName(selectedProject) : undefined}
                  mode={view === "GRAPH" ? "graph" : "diagram"}
                  guidedStatic
                  controlledKind={view === "GRAPH" ? undefined : view}
                  hideKindSelector
                />
              )
            ) : null}
          </div>
        </>
      )}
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
