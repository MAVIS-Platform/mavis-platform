"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  FolderInput,
  GitFork,
  LibraryBig,
  Network,
  PanelsTopLeft,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { ArchitecturePresentationWithLecturerOverrides } from "./architecture-presentation";
import { AssignmentSourcePicker } from "@/features/assignments/source-picker";

type PreviewView = "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";

function repositoryName(project: { name: string; repository: string }) {
  const match = project.repository.match(/github\.com\/[^/\s]+\/([^/\s]+)/i);
  return match?.[1]?.replace(/\.git$/i, "") || project.name;
}

export function ArchitectureIllustration({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 240 148"
      className={`h-auto w-[440px] max-w-[80vw] text-primary ${className}`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M50 74H91M149 74H190M120 45V24"
        stroke="currentColor"
        strokeDasharray="4 4"
        strokeWidth="1.5"
      />
      <path d="M120 124V103" stroke="#94A3B8" strokeDasharray="4 4" strokeWidth="1.5" />
      <rect
        x="88"
        y="50"
        width="64"
        height="46"
        rx="8"
        fill="#EFF6FF"
        stroke="#2563EB"
        strokeWidth="1.5"
      />
      <rect x="12" y="57" width="38" height="34" rx="7" fill="white" stroke="#CBD5E1" />
      <rect x="190" y="57" width="38" height="34" rx="7" fill="white" stroke="#CBD5E1" />
      <rect x="102" y="8" width="36" height="25" rx="6" fill="white" stroke="#CBD5E1" />
      <ellipse cx="120" cy="116" rx="25" ry="8" fill="#F0FDFA" stroke="#5EEAD4" />
      <path
        d="M95 116V127C95 131.4 106.2 135 120 135C133.8 135 145 131.4 145 127V116"
        fill="#F0FDFA"
        stroke="#5EEAD4"
      />
      <circle cx="120" cy="72" r="5" fill="#2563EB" />
      <path d="M107 84H133" stroke="#93C5FD" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M22 68H39M22 75H34M200 68H217M200 75H212M111 17H129M111 23H125"
        stroke="#94A3B8"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <circle cx="50" cy="74" r="2.5" fill="#2563EB" />
      <circle cx="190" cy="74" r="2.5" fill="#2563EB" />
      <circle cx="120" cy="45" r="2.5" fill="#2563EB" />
      <circle cx="120" cy="103" r="2.5" fill="#14B8A6" />
    </svg>
  );
}

function WorkspaceMessage({
  title,
  description,
  illustration = false,
  card = false,
  icon,
  action,
}: {
  title: string;
  description?: string;
  illustration?: boolean;
  card?: boolean;
  icon?: "loading" | "error";
  action?: React.ReactNode;
}) {
  return (
    <div className="absolute inset-0 flex items-center justify-center px-6 py-12">
      <div
        className={
          card
            ? "mavis-interactive-choice-card flex w-full max-w-[628px] flex-col items-center rounded-2xl border-2 border-blue-200 bg-white p-8 text-center shadow-sm"
            : "flex max-w-[440px] flex-col items-center text-center"
        }
      >
        {illustration ? (
          <ArchitectureIllustration className="mavis-interactive-choice-illustration" />
        ) : null}
        {icon === "loading" ? (
          <div
            className="mb-4 rounded-full border-2 border-primary/20 border-t-primary p-3 animate-spin"
            aria-hidden="true"
          />
        ) : null}
        {icon === "error" ? (
          <div
            className="mb-4 grid size-10 place-items-center rounded-full border border-destructive/20 bg-destructive/10 text-destructive"
            aria-hidden="true"
          >
            <span className="text-lg font-semibold">!</span>
          </div>
        ) : null}
        <h3 className="mt-6 text-2xl font-semibold tracking-tight text-slate-900">{title}</h3>
        {description ? (
          <p className="mt-2 text-[15px] leading-[22px] text-slate-500">{description}</p>
        ) : null}
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  );
}

/**
 * A lecturer-facing review surface. Each ready reference repository has one active
 * analyzed source. Selecting it opens that source's diagram and makes the snapshot
 * available to the existing Course authoring hand-off.
 */
export function InteractiveDiagramPreview({
  workspaceId,
  mode = "create",
  flowMode = "content",
  embedded = false,
  initialModelId,
  onModelSelected,
  onCancel,
  submitDisabled = false,
  onRegisterDraftSave,
}: {
  workspaceId: string;
  mode?: "create" | "edit";
  flowMode?: "setup" | "content";
  embedded?: boolean;
  initialModelId?: string;
  onModelSelected?: (selection: { modelId: string; snapshotId: string; title: string }) => void;
  onCancel?: () => void;
  submitDisabled?: boolean;
  onRegisterDraftSave?: ((save: () => Promise<void>) => void) | undefined;
}) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const [projectId, setProjectId] = useState("");
  const [modelId, setModelId] = useState(initialModelId ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<PreviewView>("CONTEXT");
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [repositoryDialogMode, setRepositoryDialogMode] = useState<"library" | "github" | "zip">(
    "library",
  );
  const draftSaveRef = useRef<(() => Promise<void>) | null>(null);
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
    if (!initialModelId || projectId || !preparedVersions.data) return;
    const savedReference = preparedVersions.data.find(
      (version) => version.model.id === initialModelId,
    );
    if (!savedReference) return;
    setProjectId(savedReference.model.projectId);
    setModelId(initialModelId);
  }, [initialModelId, preparedVersions.data, projectId]);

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

  const openRepositoryPicker = (mode: "library" | "github" | "zip" = "library") => {
    setRepositoryDialogMode(mode);
    setRepositoryDialogOpen(true);
  };
  const returnToRepositorySelection = () => {
    setRepositoryDialogOpen(false);
    setProjectId("");
    setModelId("");
    setSelectedId(null);
    setView("CONTEXT");
  };
  useEffect(() => {
    if (!embedded || !onCancel) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (repositoryDialogOpen) {
        setRepositoryDialogOpen(false);
        return;
      }
      onCancel();
    };
    document.addEventListener("keydown", handleEscape, true);
    return () => document.removeEventListener("keydown", handleEscape, true);
  }, [embedded, onCancel, repositoryDialogOpen]);
  const repositoryLabel = selectedProject ? repositoryName(selectedProject) : "Repository";
  const content = (
    <section
      className={
        embedded
          ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
          : "flex h-[100dvh] min-h-0 min-w-0 flex-col overflow-hidden bg-background"
      }
      aria-labelledby="interactive-diagram-title"
    >
      <Dialog open={repositoryDialogOpen} onOpenChange={setRepositoryDialogOpen}>
        <DialogContent
          className="flex max-h-[90svh] max-w-3xl flex-col gap-4 overflow-hidden"
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setRepositoryDialogOpen(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {repositoryDialogMode === "library" ? "Repository Library" : "Import Repository"}
            </DialogTitle>
            <DialogDescription>
              {repositoryDialogMode === "library"
                ? "Choose a repository to use in this lesson."
                : "Choose GitHub or ZIP and add a repository source to use in this lesson."}
            </DialogDescription>
          </DialogHeader>
          <AssignmentSourcePicker
            key={`${repositoryDialogMode}-${repositoryDialogOpen ? "open" : "closed"}`}
            workspaceId={workspaceId}
            title={t("Repository for Interactive Diagram", "Repository cho Sơ đồ tương tác")}
            usageContext="repository"
            variant={repositoryDialogMode === "library" ? "library" : "full"}
            initialMode={repositoryDialogMode === "library" ? "existing" : repositoryDialogMode}
            hideExistingMode={repositoryDialogMode !== "library"}
            showImportModeTabs={repositoryDialogMode !== "library"}
            initial={
              projectId && modelId
                ? { projectId, modelId, snapshotId: selectedVersion?.snapshotId ?? "" }
                : undefined
            }
            onChange={() => undefined}
            onLibraryCancel={() => setRepositoryDialogOpen(false)}
            onLibraryConfirm={(version) => {
              setProjectId(version.projectId);
              setModelId(version.modelId);
              setRepositoryDialogOpen(false);
            }}
            onVersionChange={(version, pending) => {
              if (repositoryDialogMode === "library") return;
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

      <header className="flex h-16 flex-none items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          {mode === "create" ? (
            <button
              type="button"
              onClick={() => {
                if (modelId) {
                  returnToRepositorySelection();
                  return;
                }
                if (embedded && onCancel) {
                  onCancel();
                  return;
                }
                window.history.back();
              }}
              className="group inline-flex shrink-0 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-sm font-semibold text-[#005FCC] transition-colors hover:bg-[#EFF6FF] hover:text-[#004EAD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              aria-label={t("Back to Curriculum Builder", "Quay lại Curriculum Builder")}
              title={t("Back to Curriculum Builder", "Quay lại Curriculum Builder")}
            >
              <ArrowLeft
                className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
              <span>{t("Curriculum Builder", "Curriculum Builder")}</span>
            </button>
          ) : null}
          <div className="min-w-0 border-l border-slate-200 pl-3">
            <h2
              id="interactive-diagram-title"
              className="truncate text-sm font-semibold text-slate-900"
            >
              {t("Create Interactive Diagram", "Tạo Sơ đồ tương tác")}
            </h2>
            {selectedProject && selectedVersion ? (
              <p className="truncate text-xs text-slate-500" title={repositoryLabel}>
                {repositoryLabel} · rev {selectedVersion.revision}
              </p>
            ) : null}
          </div>
        </div>
        {embedded && onCancel ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              {t("Cancel", "Hủy")}
            </Button>
            <Button
              type="button"
              disabled={submitDisabled}
              onClick={async (event) => {
                if (mode === "edit") await draftSaveRef.current?.();
                event.currentTarget.form?.requestSubmit();
              }}
            >
              {mode === "edit"
                ? t("Save changes", "Lưu thay đổi")
                : t("Add Interactive Diagram", "Thêm Sơ đồ tương tác")}
            </Button>
          </div>
        ) : null}
      </header>

      <main
        className="relative min-h-0 flex-1 overflow-hidden bg-[#FAFBFC]"
        style={{
          backgroundImage: "radial-gradient(circle, rgba(148,163,184,0.32) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}
        aria-label={t("Interactive diagram workspace", "Không gian làm việc sơ đồ tương tác")}
      >
        {projects.isPending ? (
          <WorkspaceMessage
            title={t("Loading architecture…", "Đang tải kiến trúc…")}
            description={t(
              "Preparing repositories for this workspace.",
              "Đang chuẩn bị repository cho workspace này.",
            )}
            icon="loading"
          />
        ) : projects.isError ? (
          <WorkspaceMessage
            title={t("Unable to load repositories", "Không thể tải repository")}
            description={t(
              "Try again or return to the Course Builder.",
              "Hãy thử lại hoặc quay về Course Builder.",
            )}
            icon="error"
            action={
              <Button type="button" variant="outline" onClick={() => void projects.refetch()}>
                <RefreshCw className="mr-1.5 size-4" />
                {t("Retry", "Thử lại")}
              </Button>
            }
          />
        ) : !projectId ? (
          <WorkspaceMessage
            title={t("Create an interactive diagram", "Tạo sơ đồ tương tác")}
            illustration
            card
            action={
              <div className="flex flex-col items-center gap-3 sm:flex-row">
                <Button type="button" onClick={() => openRepositoryPicker("github")}>
                  <FolderInput className="mr-1.5 size-4" />
                  Import Repository
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => openRepositoryPicker("library")}
                >
                  <LibraryBig className="mr-1.5 size-4" />
                  Repository Library
                </Button>
              </div>
            }
          />
        ) : model.isPending && modelId ? (
          <WorkspaceMessage
            title={t("Loading architecture…", "Đang tải kiến trúc…")}
            description={t(
              "Preparing diagrams from the selected repository.",
              "Đang chuẩn bị sơ đồ từ repository đã chọn.",
            )}
            icon="loading"
          />
        ) : model.isError ? (
          <WorkspaceMessage
            title={t("Architecture could not be loaded", "Không thể tải kiến trúc")}
            description={t(
              "The analyzed repository is unavailable right now.",
              "Repository đã phân tích hiện không khả dụng.",
            )}
            icon="error"
            action={
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => void model.refetch()}>
                  <RefreshCw className="mr-1.5 size-4" />
                  {t("Retry", "Thử lại")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => openRepositoryPicker()}>
                  {t("Change repository", "Đổi repository")}
                </Button>
              </div>
            }
          />
        ) : versions.isError ? (
          <WorkspaceMessage
            title={t(
              "Unable to load repository revisions",
              "Không thể tải revision của repository",
            )}
            description={t(
              "Try again to load the analyzed architecture.",
              "Hãy thử lại để tải kiến trúc đã phân tích.",
            )}
            icon="error"
            action={
              <Button type="button" variant="outline" onClick={() => void versions.refetch()}>
                <RefreshCw className="mr-1.5 size-4" />
                {t("Retry", "Thử lại")}
              </Button>
            }
          />
        ) : !selectedVersion ? (
          <WorkspaceMessage
            title={t("No analyzed revision yet", "Chưa có revision đã phân tích")}
            description={t(
              "Choose another repository or analyze a new revision to continue.",
              "Hãy chọn repository khác hoặc phân tích revision mới để tiếp tục.",
            )}
            action={
              <Button type="button" onClick={() => openRepositoryPicker()}>
                <GitFork className="mr-1.5 size-4" />
                {t("Change repository", "Đổi repository")}
              </Button>
            }
          />
        ) : model.data ? (
          <div className="relative h-full min-h-0">
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 p-4 sm:p-5">
              <Button
                type="button"
                variant="outline"
                className="pointer-events-auto h-9 bg-white/95 shadow-[0_2px_8px_rgba(15,23,42,0.06)]"
                onClick={() => openRepositoryPicker()}
              >
                <GitFork className="mr-1.5 size-3.5" />
                <span className="max-w-[180px] truncate">{repositoryLabel}</span>
                <span className="ml-1 text-xs text-muted-foreground">
                  rev {selectedVersion.revision}
                </span>
              </Button>
            </div>
            <div className="absolute left-1/2 top-4 z-20 flex max-w-[calc(100%-2rem)] -translate-x-1/2 overflow-x-auto rounded-lg border border-slate-200 bg-white/95 p-1 shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
              <div
                className="flex shrink-0"
                role="tablist"
                aria-label={t("Diagram views", "Các góc nhìn sơ đồ")}
              >
                {(
                  [
                    ["CONTEXT", "C1", PanelsTopLeft, "System Context"],
                    ["CONTAINER", "C2", PanelsTopLeft, "Container"],
                    ["COMPONENT", "C3", PanelsTopLeft, "Component"],
                    ["GRAPH", "Graph", Network, "Dependency Graph"],
                  ] as const
                ).map(([value, label, Icon, description]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    title={description}
                    aria-label={description}
                    aria-selected={view === value}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${view === value ? "bg-primary text-primary-foreground" : "text-slate-600 hover:bg-slate-100"}`}
                    onClick={() => setView(value)}
                  >
                    <Icon className="mr-1 inline size-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="h-full min-h-0 overflow-hidden pt-16"
              aria-label={t("Interactive diagram", "Sơ đồ tương tác")}
            >
              <ArchitecturePresentationWithLecturerOverrides
                model={model.data}
                selectedId={selectedId}
                onSelect={setSelectedId}
                systemName={selectedProject ? repositoryName(selectedProject) : undefined}
                mode={view === "GRAPH" ? "graph" : "diagram"}
                guidedStatic
                showPresentationOptions={false}
                showLegend={mode === "edit"}
                controlledKind={view === "GRAPH" ? undefined : view}
                hideKindSelector
                editable={mode === "edit" && view !== "GRAPH"}
                onRegisterDraftSave={(save) => {
                  draftSaveRef.current = save;
                  onRegisterDraftSave?.(save);
                }}
              />
            </div>
          </div>
        ) : null}
      </main>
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
