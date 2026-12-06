"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CheckCircle2, Circle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ErrorState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { api } from "@/lib/mainflow-api";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  PublishCourseLab,
  useAutoConfigureStudio,
  useCourseSetup,
  useRuntimeSetupReadiness,
  useStudentLabStudioSessions,
} from "@/features/workspaces/course-access";
import {
  buildStudioLiveHref,
  parseStudioTopology,
  type StudioExerciseView,
} from "@/features/runtime/standalone-studio-live";
import {
  computeMiniTopologyLayout,
  computeMultiTargetBlastRadius,
  resolveModelServiceEdges,
} from "@/features/runtime/studio-authoring-helpers";
import { type Assignment } from "./requirements";

export function LabStudioSection({
  workspaceId,
  assignment,
}: {
  workspaceId: string;
  assignment: Assignment;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const exercise = useQuery({
    queryKey: ["api", "studio-exercise", workspaceId, assignment.id],
    queryFn: ({ signal }) =>
      api<StudioExerciseView | null>(
        `workspaces/${workspaceId}/course-labs/${assignment.id}/studio-exercise`,
        { signal },
      ),
    retry: false,
  });
  const setup = useCourseSetup(workspaceId);
  const courseReference = setup.data?.reference;
  const projectId =
    assignment.referenceSource?.projectId ??
    courseReference?.projectId ??
    exercise.data?.runtimeProjectId ??
    null;
  const snapshotId =
    assignment.referenceSource?.snapshotId ??
    courseReference?.snapshotId ??
    exercise.data?.runtimeSnapshotId ??
    undefined;
  const svgPrefix = useId().replace(/:/g, "");
  const readiness = useRuntimeSetupReadiness(projectId);
  const buildImages = useApiMutation("buildRuntimeSandboxImages");
  const autoStudio = useAutoConfigureStudio(workspaceId, assignment.id);
  const runtimeConfig = useApiQuery(
    "runtimeConfiguration",
    { projectId: projectId ?? "" },
    { enabled: Boolean(projectId) },
  );
  const modelId =
    assignment.referenceSource?.modelId ??
    runtimeConfig.data?.modelId ??
    courseReference?.modelId ??
    exercise.data?.runtimeModelId ??
    null;
  const referenceModel = useApiQuery(
    "model",
    { modelId: modelId ?? "", projectId: projectId ?? "" },
    { enabled: Boolean(modelId && projectId) },
  );
  const sessions = useApiQuery(
    "runtimeReadSessions",
    { projectId: projectId ?? "" },
    { enabled: Boolean(projectId) },
  );
  const labSessions = useStudentLabStudioSessions(
    workspaceId,
    assignment.id,
    Boolean(projectId),
  );

  const [prepareStage, setPrepareStage] = useState<"idle" | "building" | "configuring">("idle");
  const [prepareError, setPrepareError] = useState<string | null>(null);

  const previewTopology = useMemo(
    () =>
      parseStudioTopology(runtimeConfig.data?.profile?.["studioTopology"]) ??
      parseStudioTopology(readiness.data?.topology),
    [runtimeConfig.data?.profile, readiness.data?.topology],
  );
  const serviceMappings = useMemo(() => {
    const raw = runtimeConfig.data?.profile?.["serviceMappings"];
    if (!raw || typeof raw !== "object") return undefined;
    const entries = Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
    );
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }, [runtimeConfig.data?.profile]);

  const availableApplications = readiness.data?.applications?.length
    ? readiness.data.applications
    : (readiness.data?.detectedServices ?? []);
  const readinessBlockers = [
    ...(readiness.data?.runnerIssues ?? []),
    ...(readiness.data?.prerequisites ?? []),
    ...(readiness.data?.warnings ?? []),
  ].filter(Boolean);
  const setupLab = setup.data?.labs?.find((item) => item.assignmentId === assignment.id);
  const isRuntimeReady = Boolean(
    readiness.data?.configured &&
      readiness.data?.preflightCompatible &&
      readiness.data?.runnerReady &&
      (readiness.data?.runnerIssues?.length ?? 0) === 0,
  );
  const published = setupLab?.published === true;
  const sessionList = [
    ...(labSessions.data ?? []),
    ...(sessions.data ?? []).filter(
      (item) => !(labSessions.data ?? []).some((labItem) => labItem.id === item.id),
    ),
  ];
  const verifiedSession =
    sessionList.find(
      (session) => session.assignmentId === assignment.id && session.studioVerified,
    ) ?? (labSessions.data ?? []).find((session) => session.studioVerified);
  const isPreparing = prepareStage !== "idle" || buildImages.isPending || autoStudio.isPending;

  const autoLinkedRef = useRef<string | null>(null);
  // Auto-link newly created Labs to the already-ready Course Docker runtime so lecturers never need Sync Docker per Lab.
  useEffect(() => {
    if (
      !projectId ||
      !isRuntimeReady ||
      setup.isPending ||
      exercise.isPending ||
      autoStudio.isPending ||
      buildImages.isPending ||
      autoLinkedRef.current === assignment.id
    ) {
      return;
    }
    const isFrozenActiveLab = setup.data?.status === "ACTIVE" && published;
    if (isFrozenActiveLab || exercise.data?.runtimeProjectId || (assignment.referenceSource?.projectId && exercise.data)) {
      return;
    }
    autoLinkedRef.current = assignment.id;
    autoStudio.mutate(undefined, {
      onSuccess: () => {
        void exercise.refetch();
        void runtimeConfig.refetch();
        void readiness.refetch();
        void setup.refetch();
      },
    });
  }, [
    projectId,
    isRuntimeReady,
    setup.isPending,
    setup.data?.status,
    published,
    exercise.isPending,
    exercise.data,
    assignment.id,
    assignment.referenceSource?.projectId,
    autoStudio,
    buildImages.isPending,
    exercise,
    runtimeConfig,
    readiness,
    setup,
  ]);

  const returnTo = `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignment.id)}&tab=studio`;
  const studioLiveHref = buildStudioLiveHref({
    workspaceId,
    assignmentId: assignment.id,
    mode: "author",
    returnTo,
  });

  const stoppedSet = useMemo(
    () => new Set(exercise.data?.initialState?.stoppedServices ?? []),
    [exercise.data?.initialState?.stoppedServices],
  );
  const initialCpuMap = useMemo(
    () =>
      new Map(
        Object.entries(exercise.data?.initialState?.cpuLimits ?? {}).filter(
          ([svc, pct]) => Boolean(svc) && typeof pct === "number" && pct > 0 && pct < 100,
        ),
      ),
    [exercise.data?.initialState?.cpuLimits],
  );
  const minReplicaMap = useMemo(
    () =>
      new Map(
        (exercise.data?.successCriteria?.minReplicas ?? []).map((item) => [item.service, item.count]),
      ),
    [exercise.data?.successCriteria?.minReplicas],
  );
  const impactTargetActions = useMemo(() => {
    const exType = exercise.data?.successCriteria?.exerciseType;
    if (exType === "SCALE_UNDER_LOAD" || exType === "CIRCUIT_BREAKER" || exType === "CONFIG_REGRESSION") return [];
    const raw =
      exercise.data?.successCriteria?.targetChangeActions?.length
        ? exercise.data.successCriteria.targetChangeActions
        : exercise.data?.successCriteria?.targetChangeAction?.service
          ? [exercise.data.successCriteria.targetChangeAction]
          : [];
    return raw.filter((item) => Boolean(item?.service) && item.action !== "SCALE");
  }, [
    exercise.data?.successCriteria?.exerciseType,
    exercise.data?.successCriteria?.targetChangeActions,
    exercise.data?.successCriteria?.targetChangeAction,
  ]);
  const impactTargets = useMemo(
    () => impactTargetActions.map((item) => item.service),
    [impactTargetActions],
  );
  const impactTargetSet = useMemo(() => new Set(impactTargets), [impactTargets]);
  const displayServices = useMemo(
    () =>
      previewTopology?.blocks.length
        ? previewTopology.blocks.map((block) => block.service)
        : availableApplications,
    [previewTopology?.blocks, availableApplications],
  );

  const runPrepareRuntime = async (openAfter: boolean) => {
    if (!projectId || isPreparing) return;
    setPrepareError(null);
    try {
      if (!isRuntimeReady || readinessBlockers.length > 0 || !openAfter) {
        setPrepareStage("building");
        const built = await buildImages.mutateAsync({
          projectId,
          ...(snapshotId ? { snapshotId } : {}),
        });
        if (
          built.errors?.length &&
          Object.keys(built.builtImages ?? {}).length === 0
        ) {
          setPrepareError(built.errors.join("; "));
          return;
        }
      }
      setPrepareStage("configuring");
      await autoStudio.mutateAsync();
      const [, , freshReadiness] = await Promise.all([
        exercise.refetch(),
        runtimeConfig.refetch(),
        readiness.refetch(),
        setup.refetch(),
      ]);
      const readyNow = Boolean(
        freshReadiness.data?.configured &&
          freshReadiness.data?.preflightCompatible &&
          freshReadiness.data?.runnerReady &&
          (freshReadiness.data?.runnerIssues?.length ?? 0) === 0,
      );
      if (openAfter) {
        if (readyNow) {
          router.push(studioLiveHref);
        } else {
          const remaining = freshReadiness.data?.runnerIssues ?? [];
          setPrepareError(
            remaining.length > 0
              ? remaining[0]!
              : t(
                  "Docker runtime still has unresolved Runner requirements. Review the check above and retry.",
                  "Docker runtime vẫn còn yêu cầu Runner chưa được giải quyết. Kiểm tra lại và thử đồng bộ.",
                ),
          );
        }
      }
    } catch (err) {
      setPrepareError(
        err instanceof Error
          ? err.message
          : t("Failed to prepare Docker runtime.", "Không thể chuẩn bị Docker runtime."),
      );
    } finally {
      setPrepareStage("idle");
    }
  };

  const goalSummary = (() => {
    const kind = exercise.data?.successCriteria?.exerciseType;
    if (kind === "CHANGE_IMPACT") return t("Change Impact", "Phân tích ảnh hưởng");
    if (kind === "SCALE_UNDER_LOAD") return t("Scale-Out", "Chịu tải & Scale");
    if (kind === "CIRCUIT_BREAKER") return t("Outage Recovery", "Khôi phục sự cố");
    if (kind === "CONFIG_REGRESSION") return t("CPU Degradation", "Tắc nghẽn CPU");
    if (kind === "CASCADING_FAILURE") return t("Cascading Failure", "Lỗi lan truyền");
    if (kind === "CUSTOM") return t("Compound Exam", "Đề thi tổng hợp");
    return null;
  })();

  const targetAction = exercise.data?.successCriteria?.targetChangeAction ?? null;
  const baselineRequest = exercise.data?.baselineRequests?.[0] ?? null;

  const topologyEdges = useMemo(() => {
    const seen = new Set<string>();
    const edges: Array<{ from: string; to: string }> = [];
    const add = (from: string, to: string) => {
      if (!from || !to || from === to) return;
      const key = `${from}->${to}`;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push({ from, to });
    };
    for (const c of previewTopology?.connections ?? []) add(c.from, c.to);
    for (const m of resolveModelServiceEdges(referenceModel.data, serviceMappings, displayServices)) {
      add(m.from, m.to);
    }
    return edges;
  }, [previewTopology?.connections, referenceModel.data, serviceMappings, displayServices]);

  const blastRadius = useMemo(
    () =>
      impactTargets.length > 0 && exercise.data?.successCriteria?.exerciseType === "CHANGE_IMPACT"
        ? computeMultiTargetBlastRadius(impactTargets, topologyEdges)
        : null,
    [impactTargets, exercise.data?.successCriteria?.exerciseType, topologyEdges],
  );
  const impactedUpstreamSet = useMemo(
    () => new Set(blastRadius?.upstreamImpacted ?? []),
    [blastRadius],
  );

  const miniLayout = useMemo(() => {
    const priority = [
      ...Array.from(stoppedSet),
      ...Array.from(initialCpuMap.keys()),
      ...impactTargets,
      ...Array.from(minReplicaMap.keys()),
    ];
    return computeMiniTopologyLayout(displayServices, topologyEdges, {
      priorityServices: priority,
      maxNodes: 12,
    });
  }, [displayServices, topologyEdges, stoppedSet, initialCpuMap, impactTargets, minReplicaMap]);

  const criteriaItems = useMemo(() => {
    const items: string[] = [];
    const sc = exercise.data?.successCriteria;
    const initLoadRps = exercise.data?.initialState?.initialLoadRps;
    if (impactTargetActions.length > 0) {
      for (const act of impactTargetActions) {
        if (act.action === "THROTTLE_CPU") {
          items.push(`CPU ${act.cpuPercent ?? 25}% ${act.service}`);
        } else {
          items.push(`${act.action} ${act.service}`);
        }
      }
    } else if (
      targetAction?.service &&
      targetAction.action !== "SCALE" &&
      sc?.exerciseType !== "SCALE_UNDER_LOAD" &&
      sc?.exerciseType !== "CIRCUIT_BREAKER" &&
      sc?.exerciseType !== "CONFIG_REGRESSION" &&
      sc?.exerciseType !== "CUSTOM"
    ) {
      if (targetAction.action === "THROTTLE_CPU") {
        items.push(`CPU ${targetAction.cpuPercent ?? 25}% ${targetAction.service}`);
      } else {
        items.push(`${targetAction.action} ${targetAction.service}`);
      }
    }
    if (stoppedSet.size > 0) {
      items.push(`${t("Starts down", "Tắt sẵn")}: ${Array.from(stoppedSet).join(", ")}`);
    }
    if (initialCpuMap.size > 0) {
      items.push(
        `${t("CPU cap", "Bóp CPU")}: ${Array.from(initialCpuMap.entries())
          .map(([svc, pct]) => `${svc} (${pct}%)`)
          .join(", ")}`,
      );
    }
    for (const [svc, count] of minReplicaMap.entries()) {
      if (count > 1) items.push(`Scale >= ${count}x ${svc}`);
    }
    if (typeof initLoadRps === "number" && initLoadRps > 1) {
      items.push(`${t("Load", "Tải")} ${initLoadRps} RPS`);
    }
    if (sc?.maxErrorRatePercent != null && sc.exerciseType !== "CHANGE_IMPACT") {
      items.push(`${t("Error", "Lỗi")} <= ${sc.maxErrorRatePercent}%`);
    }
    if (sc?.maxP95Ms != null && sc.exerciseType !== "CHANGE_IMPACT") {
      items.push(`p95 <= ${sc.maxP95Ms}ms`);
    }
    if (sc?.maxActions != null && sc.exerciseType !== "CHANGE_IMPACT") {
      items.push(t(`Max ${sc.maxActions} changes`, `Tối đa ${sc.maxActions} lệnh`));
    }
    if (sc?.maxExtraReplicas != null && sc.exerciseType !== "CHANGE_IMPACT") {
      items.push(t(`Quota +${sc.maxExtraReplicas} pod`, `Kho +${sc.maxExtraReplicas} pod`));
    }
    if (sc?.predictionRequired) {
      items.push(
        sc.predictionMode === "ROOT_CAUSE"
          ? t("Root-cause diagnosis", "Chẩn đoán nguyên nhân gốc")
          : t("Prediction required", "Yêu cầu dự đoán trước"),
      );
    }
    return items;
  }, [impactTargetActions, targetAction, stoppedSet, initialCpuMap, minReplicaMap, exercise.data?.successCriteria, exercise.data?.initialState?.initialLoadRps, t]);

  const hasConfiguredExercise = Boolean(
    goalSummary ||
      stoppedSet.size > 0 ||
      initialCpuMap.size > 0 ||
      impactTargets.length > 0 ||
      minReplicaMap.size > 0 ||
      exercise.data?.successCriteria?.requiredTraceEdge ||
      exercise.data?.successCriteria?.maxP95Ms != null ||
      (exercise.data?.revision ?? 0) > 1,
  );

  const checklist = [
    {
      id: "runtime",
      done: isRuntimeReady,
      label: t("Docker runtime ready", "Docker runtime sẵn sàng"),
    },
    {
      id: "scenario",
      done: hasConfiguredExercise,
      label: t("Exercise scenario configured", "Đã thiết lập kịch bản 3D"),
    },
    {
      id: "verified",
      done: Boolean(verifiedSession),
      label: verifiedSession
        ? `${t("Playtest verified", "Đã chạy thử xác minh")} (${verifiedSession.id.slice(0, 8)})`
        : t("Live playtest verified", "Đã chạy thử xác minh"),
    },
  ];

  const hasLegendDown = miniLayout.nodes.some((n) => stoppedSet.has(n.service));
  const hasLegendCpu = miniLayout.nodes.some((n) => initialCpuMap.has(n.service) && !stoppedSet.has(n.service));
  const hasLegendTarget = miniLayout.nodes.some(
    (n) => impactTargetSet.has(n.service) && !stoppedSet.has(n.service),
  );
  const hasLegendImpacted = miniLayout.nodes.some((n) => impactedUpstreamSet.has(n.service));
  const hasLegendScale = miniLayout.nodes.some((n) => (minReplicaMap.get(n.service) ?? 0) > 1);

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{t("Visual Studio Builder", "Studio 3D soạn bài")}</h2>
            {isRuntimeReady && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                {t("Runtime ready", "Runtime sẵn sàng")}
              </span>
            )}
            {goalSummary && <Badge variant="outline">{goalSummary}</Badge>}
            {setupLab?.topologyFrozen && (
              <Badge variant="success">{t("Frozen", "Đã khóa")}</Badge>
            )}
          </div>

          {projectId && (
            <div className="flex flex-wrap items-center gap-2">
              {isRuntimeReady && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isPreparing}
                      onClick={() => void runPrepareRuntime(false)}
                    >
                      <RefreshCw
                        className={`mr-1.5 size-3.5 ${isPreparing ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      {prepareStage === "building"
                        ? t("Building Docker…", "Đang build Docker…")
                        : isPreparing
                          ? t("Syncing…", "Đang đồng bộ…")
                          : t("Sync Docker", "Đồng bộ Docker")}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t(
                      "Rebuild Docker images on the Runner and re-sync the 3D service graph from your latest repository snapshot. Only needed after repository or Dockerfile changes.",
                      "Build lại Docker image trên Runner và đồng bộ lại sơ đồ service 3D theo snapshot mới nhất của repo. Chỉ cần bấm khi vừa cập nhật repo hoặc Dockerfile.",
                    )}
                  </TooltipContent>
                </Tooltip>
              )}
              {published && (
                <PublishCourseLab
                  workspaceId={workspaceId}
                  assignmentId={assignment.id}
                  position={setupLab?.position}
                  sessionId={verifiedSession?.id}
                />
              )}
            </div>
          )}
        </div>

        {prepareError && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
          >
            {prepareError}
          </div>
        )}
        {!prepareError && buildImages.error && <ErrorState error={buildImages.error} />}
        {!prepareError && !buildImages.error && autoStudio.error && (
          <ErrorState error={autoStudio.error} />
        )}

        {setup.isPending && !projectId ? (
          <div className="flex min-h-32 items-center justify-center rounded-xl border border-dashed text-sm text-muted-foreground">
            {t("Loading Course Repository…", "Đang tải Repository của Course…")}
          </div>
        ) : !projectId ? (
          <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
            {t(
              "Import a repository with Docker Compose in Step 1 (Repository) first.",
              "Hãy nhập repository có Docker Compose ở Bước 1 (Repository) trước.",
            )}
          </div>
        ) : !isRuntimeReady ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed bg-muted/10 px-6 py-10 text-center">
            <h3 className="text-base font-semibold text-foreground">
              {t("Open Visual Studio Builder", "Mở Studio 3D soạn bài")}
            </h3>
            <p className="mt-1.5 max-w-md text-xs text-muted-foreground">
              {t(
                "Prepare the Docker runtime once, then design the exercise directly on the 3D service graph by clicking or dragging chips onto blocks.",
                "Chuẩn bị Docker runtime một lần rồi thiết kế đề bài trực tiếp trên sơ đồ 3D bằng cách chọn hoặc kéo thả lên từng service.",
              )}
            </p>

            {readinessBlockers.length > 0 && (
              <div className="mt-4 max-w-lg rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left text-xs text-amber-700 dark:text-amber-300">
                <p className="mb-1 font-medium">
                  {t("Docker preflight check", "Kiểm tra Docker")}
                </p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {readinessBlockers.slice(0, 4).map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-6">
              <Button
                type="button"
                size="lg"
                disabled={isPreparing}
                onClick={() => void runPrepareRuntime(true)}
              >
                {prepareStage === "building"
                  ? t("Building & pinning Docker images…", "Đang build & ghim Docker image…")
                  : isPreparing
                    ? t("Preparing Docker runtime…", "Đang chuẩn bị Docker runtime…")
                    : t("Open Visual Studio Builder", "Mở Studio 3D soạn bài")}
                {!isPreparing && <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />}
              </Button>
            </div>
          </div>
        ) : (
          <div
            data-testid="lab-studio-launchpad"
            className="flex flex-col justify-between gap-4 rounded-xl border border-border/80 bg-muted/20 p-5 sm:flex-row sm:items-center"
          >
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-foreground">
                  {goalSummary ??
                    t("Studio 3D ready — pick a goal to start", "Studio 3D sẵn sàng — chọn dạng bài để bắt đầu")}
                </p>
                {verifiedSession && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    {t("Verified", "Đã chạy thử")}
                  </span>
                )}
              </div>

              {criteriaItems.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {criteriaItems.map((item) => (
                    <span
                      key={item}
                      className="whitespace-nowrap rounded-md border border-border/80 bg-background/80 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              )}

              {exercise.data?.instructions?.trim() && (
                <p className="line-clamp-2 max-w-2xl text-xs text-muted-foreground">
                  {exercise.data.instructions}
                </p>
              )}
            </div>

            <Button
              asChild
              size="lg"
              className="shrink-0 bg-emerald-600 px-5 text-white hover:bg-emerald-500"
            >
              <Link href={studioLiveHref}>
                {hasConfiguredExercise
                  ? t("Continue in Studio 3D", "Tiếp tục soạn trong Studio 3D")
                  : t("Open Visual Studio Builder", "Mở Studio 3D soạn bài")}
                <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
