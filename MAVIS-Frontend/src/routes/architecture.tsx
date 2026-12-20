"use client";
import { ArchitectureLoading } from "@/features/architecture/architecture-loading";
import { ArchitecturePresentation } from "@/features/architecture/architecture-presentation";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  canonicalDiagramCatalog,
  resolveDiagramKind,
  syncSelectionForDiagramKind,
  type DiagramKind,
} from "@/features/architecture/diagram-catalog";
import { useLocale } from "@/lib/i18n/locale-context";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/layout/page";
import { ScreenHelpTrigger } from "@/components/shared/screen-guided-tour";
import { RequestState } from "@/components/shared/request-state";
import { ProjectSelector } from "@/features/projects/components";
import { ModelVersionSelector } from "@/features/architecture/components";
import { useModel } from "@/features/architecture/use-model";
import { resolveSystemName } from "@/lib/architecture/system-name";
import { useApi, useApiQuery, useSession } from "@/hooks/use-api";
import { adminJobsReturnHref } from "@/lib/navigation/admin-job-review";
import { LIST_RETURN_SCOPES, readListReturnUrl, resolveBackHref } from "@/lib/list-return-state";
import { FlowFrame } from "@/components/mainflow/shell";
import { ModelFlow } from "@/components/mainflow/model-flow";
import { useCourseRoadmap } from "@/features/workspaces/course-access";
import {
  LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
  parseLecturerArchitectureOverrides,
} from "@/features/architecture/lecturer-architecture-overrides";
export default function ArchitecturePage() {
  return (
    <AppShell>
      <ArchitectureWorkspace title="Architecture Graph Explorer" mode="graph" />
    </AppShell>
  );
}
export function ArchitectureWorkspace({
  title = "Architecture Graph Explorer",
  mode,
}: {
  title?: string;
  mode?: "graph" | "diagram";
} = {}) {
  const resolvedMode = mode ?? (title.toLowerCase().includes("diagram") ? "diagram" : "graph");
  const state = useModel();
  const params = useSearchParams();
  const session = useSession();
  const isAdmin = session.data?.user?.role === "admin";
  const initialReturnHref = adminJobsReturnHref(params);
  const [returnHref, setReturnHref] = useState(initialReturnHref);
  useEffect(() => {
    setReturnHref(
      params.get("returnTo")
        ? initialReturnHref
        : resolveBackHref({
            returnTo: null,
            storedUrl: readListReturnUrl(LIST_RETURN_SCOPES.ADMIN_JOBS),
            fallback: initialReturnHref,
            allowedPrefixes: ["/administration/jobs", "/administration/audit"],
          }),
    );
  }, [params, initialReturnHref]);
  const reviewContext = isAdmin ? { returnTo: returnHref } : {};
  const { t } = useLocale();
  const activeKind = resolveDiagramKind(params.get("kind"));
  const [diagramKind, setDiagramKind] = useState<DiagramKind>(activeKind);
  const [c3Service, setC3Service] = useState<string | undefined>(undefined);
  useEffect(() => {
    setDiagramKind(activeKind);
  }, [activeKind]);
  const project = useApiQuery(
    "project",
    { projectId: state.projectId },
    { enabled: !!state.projectId },
  );
  const lecturerOverrides = useApiQuery(
    "architectureDocument",
    {
      modelId: state.model?.id ?? "",
      viewId: LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
    },
    { enabled: !!state.model?.id },
  );
  const isStudent = session.data?.user?.role === "student";
  const course = useCourseRoadmap(isStudent ? (project.data?.workspaceId ?? "") : "");
  const [selected, setSelected] = useState<{ modelId: string; elementId: string } | null>(null);
  const id = selected?.modelId === state.model?.id ? (selected?.elementId ?? null) : null;
  const latestEnriched = state.models.find((m) => "origin" in m && m.origin === "RUNTIME_ENRICHED");
  const currentSummary = state.models.find((m) => m.id === state.model?.id);
  const currentIsEnriched = Boolean(
    currentSummary && "origin" in currentSummary && currentSummary.origin === "RUNTIME_ENRICHED",
  );
  const awaitingCourse =
    isStudent &&
    (project.isPending ||
      (!!project.data?.workspaceId && course.isPending && course.fetchStatus !== "idle"));
  const guidedStatic =
    !currentIsEnriched &&
    (course.data?.guided === true || (isStudent && !!project.data?.workspaceId && course.isError));
  return (
    <PageContainer>
      <div className="space-y-2.5">
        {isAdmin && (
          <Button asChild variant="outline" size="sm">
            <Link href={returnHref}>← {t("Back to analysis jobs")}</Link>
          </Button>
        )}
        {latestEnriched && state.model && !currentIsEnriched && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-600/30 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/30 dark:text-emerald-200">
            <span>
              <strong className="font-semibold text-emerald-800 dark:text-emerald-300">
                ⚡ {t("Runtime-Enriched Revision", "Phiên bản giàu dữ liệu Runtime")}{" "}
                {latestEnriched.revision} {t("Available", "khả dụng")}:
              </strong>{" "}
              {t("You are viewing Static Revision", "Bạn đang xem Phiên bản Tĩnh")}{" "}
              {state.model.revision}.{" "}
              {t(
                "Switch to the Runtime-Enriched model to inspect OpenTelemetry-verified service edges and observed sequence traces.",
                "Hãy chuyển sang mô hình Runtime-Enriched để kiểm tra các kết nối xác thực từ OpenTelemetry và luồng tuần tự thực tế.",
              )}
            </span>
            <Button
              size="sm"
              className="h-7 bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
              onClick={() => state.selectModel(latestEnriched.id)}
            >
              {t("Switch to Runtime-Enriched Revision", "Chuyển sang phiên bản Runtime-Enriched")}{" "}
              {latestEnriched.revision} →
            </Button>
          </div>
        )}
        <div
          data-tour="architecture-toolbar"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3"
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-64">
              <ProjectSelector selectedProject={project.data} />
            </div>
            {state.projectId && state.model && (
              <div className="w-full sm:w-80">
                <ModelVersionSelector
                  models={state.models}
                  value={state.model.id}
                  onChange={state.selectModel}
                />
              </div>
            )}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <ScreenHelpTrigger
              screenId={resolvedMode === "diagram" ? "diagrams" : "architecture"}
            />
            {state.projectId && state.model && (
              <>
                {resolvedMode !== "graph" && !guidedStatic && (
                  <>
                    <Button asChild size="sm" variant="outline">
                      <Link
                        href={`/impact?project=${encodeURIComponent(state.projectId)}&model=${encodeURIComponent(state.model.id)}`}
                      >
                        {t("Change Impact", "Phân tích tác động")}
                      </Link>
                    </Button>
                    <Button asChild size="sm" variant="outline">
                      <Link
                        href={`/model?project=${encodeURIComponent(state.projectId)}&model=${encodeURIComponent(state.model.id)}`}
                      >
                        {t("Model Editor", "Chỉnh sửa mô hình")}
                      </Link>
                    </Button>
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/sessions?project=${encodeURIComponent(state.projectId)}`}>
                        {t("Runtime", "Phiên Runtime")}
                      </Link>
                    </Button>
                  </>
                )}
                {isStudent && project.data?.workspaceId && (
                  <Button
                    asChild
                    size="sm"
                    className="bg-primary font-semibold text-primary-foreground"
                  >
                    <Link
                      href={`/assignments?workspace=${encodeURIComponent(project.data.workspaceId)}${project.data.assignmentId ? `#assignment-${encodeURIComponent(project.data.assignmentId)}` : ""}`}
                    >
                      {t("Submit to Assignment →", "Nộp sang bài tập →")}
                    </Link>
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {isAdmin && state.projectId && state.model && (
          <nav
            aria-label="Architecture views"
            className="flex flex-wrap gap-2 rounded-xl border bg-card p-3"
          >
            <Button asChild size="sm" variant={resolvedMode === "graph" ? "default" : "outline"}>
              <Link
                href={`/architecture?${new URLSearchParams({ project: state.projectId, model: state.model.id, ...reviewContext })}`}
                aria-current={resolvedMode === "graph" ? "page" : undefined}
              >
                {t("Graph Explorer")}
              </Link>
            </Button>
            {canonicalDiagramCatalog.map((item) => (
              <Button
                key={item.id}
                asChild
                size="sm"
                variant={
                  resolvedMode === "diagram" && activeKind === item.kind ? "default" : "outline"
                }
              >
                <Link
                  href={`/diagrams?${new URLSearchParams({ project: state.projectId, model: state.model!.id, kind: item.kind, ...reviewContext })}`}
                  aria-current={
                    resolvedMode === "diagram" && activeKind === item.kind ? "page" : undefined
                  }
                >
                  {t(item.label)}
                </Link>
              </Button>
            ))}
          </nav>
        )}
        {state.projectId && (
          <RequestState
            query={state.query}
            keepContentOnError={!!state.model}
            loading={
              <ArchitectureLoading
                key={`${state.projectId}:${state.models[0]?.id ?? "revisions"}`}
                mode={resolvedMode}
                loadingRevisions={state.models.length === 0}
              />
            }
          >
            {state.models.length === 0 && !state.model ? (
              <div className="space-y-4 rounded-xl border bg-card p-8 text-center">
                <h2 className="text-base font-semibold">
                  {t("Project Not Analyzed Yet", "Dự án chưa được phân tích kiến trúc")}
                </h2>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">
                  {t(
                    "No architecture model has been generated for this project yet. Run snapshot analysis to extract architecture models, components, and diagrams.",
                    "Chưa có mô hình kiến trúc nào được trích xuất cho dự án này. Hãy chạy phân tích snapshot mã nguồn để tạo mô hình, thành phần và sơ đồ.",
                  )}
                </p>
                <Button asChild>
                  <Link href={`/snapshots?project=${state.projectId}`}>
                    {t("Analyze Source Snapshot", "Phân tích Snapshot mã nguồn")}
                  </Link>
                </Button>
              </div>
            ) : (
              <>
                {state.model && awaitingCourse && (
                  <ArchitectureLoading mode={resolvedMode} loadingRevisions={false} />
                )}
                {state.model && !awaitingCourse && (
                  <ArchitecturePresentation
                    key={`${state.model.id}:${guidedStatic}`}
                    model={state.model}
                    lecturerOverrides={parseLecturerArchitectureOverrides(
                      lecturerOverrides.data?.xml,
                    )}
                    mode={resolvedMode}
                    selectedId={id}
                    controlledKind={resolvedMode === "diagram" ? diagramKind : undefined}
                    controlledService={c3Service}
                    onServiceChange={setC3Service}
                    onKindChange={(nextKind, svcId) => {
                      setDiagramKind(nextKind);
                      if (svcId) setC3Service(svcId);
                      if (state.model) {
                        const synced = syncSelectionForDiagramKind(state.model, id, nextKind);
                        if (synced !== id) {
                          setSelected(
                            synced ? { modelId: state.model.id, elementId: synced } : null,
                          );
                        }
                      }
                    }}
                    systemName={resolveSystemName({
                      elements: state.model.elements,
                      modelSystemName: state.model.systemName,
                      repositoryUrl: state.model.repositoryUrl ?? project.data?.repository,
                      explicitSystemName: project.data?.name,
                    })}
                    guidedStatic={guidedStatic}
                    onSelect={(elementId) => {
                      if (state.model)
                        setSelected(elementId ? { modelId: state.model.id, elementId } : null);
                    }}
                  />
                )}
              </>
            )}
          </RequestState>
        )}
      </div>
    </PageContainer>
  );
}
