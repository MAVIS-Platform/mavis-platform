import type { Response } from "@/lib/api/contracts";
import { studioProvenanceCaveat } from "./studio-live-status";

type Studio = Response<"studioState">;

export type SmartSnapshotExerciseType =
  | "CHANGE_IMPACT"
  | "SCALE_UNDER_LOAD"
  | "CIRCUIT_BREAKER"
  | "CONFIG_REGRESSION"
  | "CUSTOM"
  | "GENERAL";

export type SmartSnapshotStat = {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type SmartSnapshotPlan = {
  exerciseType: SmartSnapshotExerciseType;
  badge: string;
  accentColor: string;
  primaryService: string | null;
  focusServices: string[];
  focusSummary: string;
  autoCheckSummary: { text: string; passed: boolean } | null;
  stats: SmartSnapshotStat[];
  /** Short caption for the image header: baseline or the last confirmed action. */
  actionLabel: string;
  /** At most three headline KPIs for the image; the full stats list stays available to other surfaces. */
  imageStats: SmartSnapshotStat[];
  suggestedNote: string;
  /** Explicit trust caveat carried by the note and evidence metadata. Never says config/AI edges are proven. */
  provenanceCaveat: string;
  /** Whether focus expansion used runtime-observed edges, config-only topology links, or just targets. */
  focusEvidence: "observed" | "config-only" | "target-only" | "none";
};

export type SmartSnapshotOverlay = Pick<
  SmartSnapshotPlan,
  "badge" | "accentColor" | "focusSummary" | "focusServices" | "stats" | "autoCheckSummary"
  | "actionLabel" | "imageStats" | "provenanceCaveat"
> & {
  autoFocus?: boolean;
  includeStats?: boolean;
};

export type FocusCameraFraming = {
  lookX: number;
  lookZ: number;
  dist: number;
  pitch: number;
  yaw: number;
  panX: number;
  panY: number;
  zoom: number;
  focusedIds: string[];
};

type ExerciseCriteriaLike = {
  exerciseType?: string;
  predictionRequired?: boolean;
  targetChangeAction?: {
    action?: string;
    service?: string;
    replicas?: number | null;
    cpuPercent?: number | null;
    targetRps?: number | null;
  } | null;
  targetChangeActions?: Array<{
    action?: string;
    service?: string;
    replicas?: number | null;
    cpuPercent?: number | null;
    targetRps?: number | null;
  }> | null;
  minReplicas?: Array<{ service?: string; count?: number }> | null;
  requiredTraceEdge?: { from?: string; to?: string } | null;
  maxErrorRatePercent?: number | null;
  maxP95Ms?: number | null;
  minF1?: number | null;
  minImpactF1?: number | null;
};

function fmtNum(value: unknown, digits = 1): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Number(value.toFixed(digits)).toString();
}

function uniqueValidServices(
  candidates: ReadonlyArray<string | null | undefined>,
  knownServices: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const raw of candidates) {
    const svc = (raw ?? "").trim();
    if (!svc) continue;
    if (knownServices.size > 0 && !knownServices.has(svc)) continue;
    if (!out.includes(svc)) out.push(svc);
  }
  return out;
}

function normalizeExerciseType(raw?: string | null): SmartSnapshotExerciseType | null {
  const upper = (raw ?? "").trim().toUpperCase();
  if (upper === "CHANGE_IMPACT" || upper === "CASCADING_FAILURE") return "CHANGE_IMPACT";
  if (upper === "SCALE_UNDER_LOAD") return "SCALE_UNDER_LOAD";
  if (upper === "CIRCUIT_BREAKER") return "CIRCUIT_BREAKER";
  if (upper === "CONFIG_REGRESSION") return "CONFIG_REGRESSION";
  if (upper === "CUSTOM") return "CUSTOM";
  return null;
}

function detectExerciseType(
  data: Pick<Studio, "actions" | "exerciseCriteria" | "exerciseEvaluation" | "prediction" | "topology">,
  authoringExerciseType?: string | null,
): SmartSnapshotExerciseType {
  const criteria = (data.exerciseCriteria ?? null) as ExerciseCriteriaLike | null;
  const explicit =
    normalizeExerciseType(data.exerciseEvaluation?.exerciseType) ??
    normalizeExerciseType(criteria?.exerciseType) ??
    normalizeExerciseType(authoringExerciseType);
  if (explicit) return explicit;

  const confirmed = (data.actions ?? []).filter((a) => a.status === "CONFIRMED");
  if (confirmed.some((a) => a.action === "THROTTLE_CPU" || a.action === "SET_ENV" || a.action === "SWAP_VERSION")) {
    return "CONFIG_REGRESSION";
  }
  if (confirmed.some((a) => a.action === "SCALE" || a.action === "SET_LOAD")) {
    return "SCALE_UNDER_LOAD";
  }
  if (data.prediction?.predictedServices?.length) return "CHANGE_IMPACT";
  if (data.topology?.blocks?.some((b) => b.initiallyStopped)) return "CIRCUIT_BREAKER";
  if (confirmed.some((a) => a.action === "PAUSE" || a.action === "STOP")) return "CHANGE_IMPACT";
  return "GENERAL";
}

function findDirectNeighbors(
  target: string,
  data: Pick<Studio, "telemetry" | "topology">,
  direction: "upstream" | "both",
): string[] {
  const result: string[] = [];
  const push = (svc?: string | null) => {
    const clean = (svc ?? "").trim();
    if (clean && clean !== target && !result.includes(clean)) result.push(clean);
  };
  for (const sg of data.telemetry?.serviceGraph ?? []) {
    if (sg.server === target) push(sg.client);
    else if (direction === "both" && sg.client === target) push(sg.server);
  }
  for (const edge of data.telemetry?.interactions ?? []) {
    if (edge.toService === target) push(edge.fromService);
    else if (direction === "both" && edge.fromService === target) push(edge.toService);
  }
  for (const conn of data.topology?.connections ?? []) {
    if (conn.to === target) push(conn.from);
    else if (direction === "both" && conn.from === target) push(conn.to);
  }
  return result;
}

function parseCpuNum(raw?: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseFloat(raw.replace("%", "").trim());
  return Number.isFinite(n) ? n : null;
}

function parseMemMiB(raw?: string | null): number | null {
  if (!raw) return null;
  const used = raw.split("/")[0]?.trim() ?? "";
  const m = used.match(/^([\d.]+)\s*(KiB|MiB|GiB|kB|MB|GB|B)$/i);
  if (!m) return null;
  const val = Number.parseFloat(m[1]!);
  if (!Number.isFinite(val)) return null;
  const unit = m[2]!.toLowerCase();
  if (unit === "gib" || unit === "gb") return val * 1024;
  if (unit === "mib" || unit === "mb") return val;
  if (unit === "kib" || unit === "kb") return val / 1024;
  return val / (1024 * 1024);
}

function readServiceCpuMem(
  data: Pick<Studio, "telemetry">,
  service: string | null,
): { cpu: string | null; memory: string | null; runningReplicas: number | null } {
  if (!service) return { cpu: null, memory: null, runningReplicas: null };
  const live = data.telemetry?.services?.find((s) => s.service === service);
  if (!live) return { cpu: null, memory: null, runningReplicas: null };
  const statsList = Array.isArray(live.stats) ? live.stats : [];
  if (statsList.length > 1) {
    const cpus = statsList.map((s) => parseCpuNum(s.cpu)).filter((v): v is number => v !== null);
    const rams = statsList.map((s) => parseMemMiB(s.memory)).filter((v): v is number => v !== null);
    return {
      cpu: cpus.length > 0 ? `${cpus.reduce((a, b) => a + b, 0).toFixed(1)}% (${cpus.length}p)` : null,
      memory: rams.length > 0 ? `${Math.round(rams.reduce((a, b) => a + b, 0))} MiB` : null,
      runningReplicas: live.runningReplicas,
    };
  }
  const firstStat = statsList.find((s) => s.cpu || s.memory) ?? statsList[0];
  return {
    cpu: firstStat?.cpu?.trim() || null,
    memory: firstStat?.memory?.trim() || null,
    runningReplicas: live.runningReplicas,
  };
}

/**
 * Automatically detects the current Studio exercise type, selects the relevant service cluster to
 * focus on, and builds only the KPI stats required as evidence for that specific drill.
 */
export function buildSmartSnapshotPlan(
  data: Studio,
  options?: {
    locale?: "en" | "vi";
    selectedService?: string | null;
    authoringExerciseType?: string | null;
    authoringTargetService?: string | null;
    includeAutoCheck?: boolean;
    blindActive?: boolean;
  },
): SmartSnapshotPlan {
  const isVi = (options?.locale ?? "vi") === "vi";
  const t = (en: string, vi: string) => (isVi ? vi : en);
  const known = new Set(data.services ?? []);
  const validSelected =
    options?.selectedService && (known.size === 0 || known.has(options.selectedService))
      ? options.selectedService
      : null;
  const criteria = (data.exerciseCriteria ?? null) as ExerciseCriteriaLike | null;
  const evaluation = data.exerciseEvaluation ?? null;
  const confirmed = (data.actions ?? []).filter((a) => a.status === "CONFIRMED");
  const firstConfirmed = confirmed[0];
  const lastConfirmed = confirmed[confirmed.length - 1];
    const probe = data.telemetry?.probe ?? null;
    const probeRps = probe?.sentRps ?? probe?.rps ?? null;
  const exerciseType = detectExerciseType(data, options?.authoringExerciseType);

  // Only telemetry serviceGraph/interactions are runtime-observed proof. Topology connections are
  // authored/deployment configuration; they may guide camera focus, but must never be called proven.
  const observedTracePairs = new Set<string>();
  for (const sg of data.telemetry?.serviceGraph ?? []) {
    if (sg.client && sg.server && sg.client !== sg.server) observedTracePairs.add(`${sg.client}->${sg.server}`);
  }
  for (const edge of data.telemetry?.interactions ?? []) {
    if (edge.fromService && edge.toService && edge.fromService !== edge.toService) {
      observedTracePairs.add(`${edge.fromService}->${edge.toService}`);
    }
  }
  const configuredTracePairs = new Set<string>();
  for (const conn of data.topology?.connections ?? []) {
    if (conn.from && conn.to && conn.from !== conn.to && !observedTracePairs.has(`${conn.from}->${conn.to}`)) {
      configuredTracePairs.add(`${conn.from}->${conn.to}`);
    }
  }

  const liveErrPct =
    probe?.errorRatePercent ??
    (typeof lastConfirmed?.result?.metricsAfter?.["errorRatePercent"] === "number"
      ? (lastConfirmed.result.metricsAfter["errorRatePercent"] as number)
      : null);
  const beforeErrPct =
    typeof firstConfirmed?.result?.metricsBefore?.["errorRatePercent"] === "number"
      ? (firstConfirmed.result.metricsBefore["errorRatePercent"] as number)
      : null;
  const liveP95Ms =
    probe?.p95Ms ??
    (typeof lastConfirmed?.result?.metricsAfter?.["p95LatencyMs"] === "number"
      ? (lastConfirmed.result.metricsAfter["p95LatencyMs"] as number)
      : null);
  const beforeP95Ms =
    typeof firstConfirmed?.result?.metricsBefore?.["p95LatencyMs"] === "number"
      ? (firstConfirmed.result.metricsBefore["p95LatencyMs"] as number)
      : null;

  const formatDelta = (before: number | null, after: number | null, unit: string, digits = 1): string => {
    const a = fmtNum(after, digits);
    const b = fmtNum(before, digits);
    if (b !== null && a !== null && b !== a) return `${b} → ${a}${unit}`;
    if (a !== null) return `${a}${unit}`;
    if (b !== null) return `${b}${unit}`;
    return "—";
  };

  // Auto-check grading badge is reserved exclusively for Lecturer grading (never shown to students in Studio).
  let autoCheckSummary: { text: string; passed: boolean } | null = null;
  if (options?.includeAutoCheck && evaluation?.evaluated) {
    const parts: string[] = [];
    if (evaluation.impact) {
      parts.push(`F1 ${Math.round(evaluation.impact.f1Score * 100)}%`);
    }
    if (evaluation.totalRules > 0) {
      parts.push(
        t(
          `${evaluation.passedRules}/${evaluation.totalRules} checks`,
          `${evaluation.passedRules}/${evaluation.totalRules} tiêu chí`,
        ),
      );
    }
    if (parts.length > 0) {
      autoCheckSummary = {
        text: `${t("Auto-check", "Tự kiểm tra")} (${t("runtime-observed", "quan sát runtime")}): ${parts.join(" · ")}`,
        passed: Boolean(evaluation.passed),
      };
    }
  }

  // Primary service resolution tailored to the exercise
  const actionOf = (...kinds: string[]) =>
    [...confirmed].reverse().find((a) => kinds.includes(a.action));
  const scaledService =
    criteria?.minReplicas?.find((m) => m.service)?.service ??
    actionOf("SCALE")?.service ??
    data.telemetry?.services?.find((s) => s.runningReplicas > 1)?.service;
  const throttledService = actionOf("THROTTLE_CPU", "SET_ENV", "SWAP_VERSION")?.service;
  const faultService = actionOf("PAUSE", "STOP")?.service;

  let primaryService: string | null = null;
  let focusCandidates: Array<string | null | undefined> = [];
  let badge = t("STUDIO SNAPSHOT", "STUDIO SNAPSHOT");
  let accentColor = "#10b981";
  let stats: SmartSnapshotStat[] = [];

  let actionLabelOverride: string | null = null;
  if (exerciseType === "CHANGE_IMPACT") {
    badge = t("CHANGE IMPACT", "PHÂN TÍCH ẢNH HƯỞNG");
    accentColor = "#f59e0b";
    const prescribedTargets =
      criteria?.targetChangeActions && criteria.targetChangeActions.length > 0
        ? criteria.targetChangeActions.filter((item): item is { action?: string; service: string } =>
            Boolean(item?.service),
          )
        : criteria?.targetChangeAction?.service
          ? [{ action: criteria.targetChangeAction.action, service: criteria.targetChangeAction.service }]
          : [];
    const targetServices = prescribedTargets.map((item) => item.service);
    primaryService =
      targetServices[0] ??
      faultService ??
      options?.authoringTargetService ??
      validSelected ??
      null;
    const targetSet = new Set(targetServices.length > 0 ? targetServices : primaryService ? [primaryService] : []);

    const failingEdges = (data.telemetry?.serviceGraph ?? [])
      .filter((sg) => sg.errorRatePercent > 0)
      .flatMap((sg) => [sg.client, sg.server]);
    const failingSpanServices = (data.telemetry?.spans ?? [])
      .filter(
        (sp) =>
          sp.spanStatus?.toUpperCase() === "ERROR" ||
          sp.circuitOpen === true ||
          (typeof sp.httpStatusCode === "number" && sp.httpStatusCode >= 500),
      )
      .map((sp) => sp.runtimeService);
    const failingProbeServices = (data.telemetry?.probe?.routes ?? [])
      .filter((r) => (r.errorRatePercent ?? 0) > 0)
      .map((r) => r.service);
    const ignoredActors = new Set(["unknown", "user", "client", "browser", "probe", "mavis-probe", "mavis-collector"]);
    const liveDerivedAffected = Array.from(
      new Set(
        [...failingEdges, ...failingSpanServices, ...failingProbeServices].filter(
          (svc): svc is string =>
            Boolean(svc) &&
            !targetSet.has(svc) &&
            !ignoredActors.has(svc.trim().toLowerCase()),
        ),
      ),
    );
    const observedAffected =
      evaluation?.observedAffectedServices && evaluation.observedAffectedServices.length > 0
        ? evaluation.observedAffectedServices.filter((svc) => !targetSet.has(svc))
        : liveDerivedAffected;
    const liveProbeErr = data.telemetry?.probe?.errorRatePercent ?? 0;
    const hasLiveErrorSignal = observedAffected.length > 0 || liveProbeErr > 0;
    const hasLiveImpact =
      observedAffected.length > 0 ||
      failingEdges.length > 0 ||
      confirmed.some((a) => ["PAUSE", "STOP", "THROTTLE_CPU"].includes(a.action));
    const predicted = evaluation?.predictedServices ?? data.prediction?.predictedServices ?? [];
    const fallbackNeighbors = Array.from(
      new Set(
        (targetServices.length > 0 ? targetServices : primaryService ? [primaryService] : []).flatMap(
          (tgt) => [
            ...findDirectNeighbors(tgt, data, "upstream"),
            ...findDirectNeighbors(tgt, data, "both"),
          ],
        ),
      ),
    );

    const baselineSelectedMode = !hasLiveImpact && Boolean(validSelected);
    if (baselineSelectedMode && validSelected) {
      primaryService = validSelected;
      focusCandidates = [
        validSelected,
        ...findDirectNeighbors(validSelected, data, "both").slice(0, 3),
        ...predicted.slice(0, 2),
      ];
      actionLabelOverride = t(
        `Baseline · Focus: ${validSelected}`,
        `Ban đầu · Tiêu điểm: ${validSelected}`,
      );
    } else if (hasLiveImpact) {
      focusCandidates = [
        ...(validSelected ? [validSelected] : []),
        ...(targetServices.length > 0 ? targetServices : [primaryService]),
        ...observedAffected,
        ...failingEdges,
      ];
    } else {
      focusCandidates = [
        ...(targetServices.length > 0 ? targetServices : [primaryService]),
        ...predicted.slice(0, 3),
        ...(predicted.length === 0 ? fallbackNeighbors.slice(0, 3) : []),
      ];
    }

    const describeTargetState = (svcName: string) => {
      const act = [...confirmed].reverse().find((a) => a.service === svcName);
      const liveInfo = readServiceCpuMem(data, svcName);
      if (act?.action === "PAUSE") return "PAUSED";
      if (liveInfo.runningReplicas === 0 || act?.action === "STOP") return "STOPPED";
      if (liveInfo.runningReplicas !== null) return `RUNNING ×${liveInfo.runningReplicas}`;
      return "READY";
    };
    const displayedTargets =
      baselineSelectedMode && validSelected
        ? [validSelected]
        : targetServices.length > 0
          ? targetServices
          : primaryService
            ? [primaryService]
            : [];
    const targetStates = displayedTargets.map((svcName) => ({
      svc: svcName,
      state: describeTargetState(svcName),
    }));
    const anyTargetFaulted = targetStates.some((item) => item.state === "PAUSED" || item.state === "STOPPED");
    const targetSummaryValue =
      targetStates.length === 0
        ? "READY"
        : targetStates.length === 1
          ? `${targetStates[0]!.svc} · ${targetStates[0]!.state}`
          : targetStates.map((item) => `${item.svc} (${item.state})`).join(", ");

    const affectedLabel =
      observedAffected.length > 0
        ? `${observedAffected.slice(0, 2).join(", ")}${observedAffected.length > 2 ? ` +${observedAffected.length - 2}` : ""} (${observedAffected.length})`
        : liveProbeErr > 0
          ? t(`Propagating (${Math.round(liveProbeErr)}% err)`, `Đang lan lỗi (${Math.round(liveProbeErr)}%)`)
          : t("0 affected (baseline)", "Chưa lan lỗi (baseline)");

    const predictionLabel =
      options?.includeAutoCheck && evaluation?.impact
        ? `F1 ${Math.round(evaluation.impact.f1Score * 100)}% (P ${Math.round(evaluation.impact.precision * 100)}% · R ${Math.round(evaluation.impact.recall * 100)}%)`
        : predicted.length > 0
          ? t(`Locked (${predicted.length} svc)`, `Đã khóa (${predicted.length} dịch vụ)`)
          : t("Not locked", "Chưa khóa dự đoán");

    stats = [
      {
        label: targetStates.length > 1 ? t("Targets", "Mục tiêu") : t("Target", "Mục tiêu"),
        value: targetSummaryValue,
        tone: anyTargetFaulted ? "warn" : "neutral",
      },
      {
        label: t("Observed Impact", "Ảnh hưởng thực tế"),
        value: affectedLabel,
        tone: hasLiveErrorSignal ? "bad" : "good",
      },
      {
        label: t("Prediction", "Dự đoán"),
        value: predictionLabel,
        tone:
          options?.includeAutoCheck && evaluation?.impact
            ? evaluation.impact.f1Score >= (criteria?.minImpactF1 ?? criteria?.minF1 ?? 0.7)
              ? "good"
              : "warn"
            : "neutral",
      },
      {
        label: t("Error / p95", "Tỉ lệ lỗi / p95"),
        value: `${formatDelta(beforeErrPct, liveErrPct, "%")} · ${formatDelta(beforeP95Ms, liveP95Ms, " ms", 0)}`,
        tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
      },
    ];
  } else if (exerciseType === "SCALE_UNDER_LOAD") {
    badge = t("SCALE UNDER LOAD", "CHỊU TẢI & SCALE");
    accentColor = "#0ea5e9";
    const configuredScaleServices = (criteria?.minReplicas ?? [])
      .filter((m): m is { service: string; count?: number } => Boolean(m?.service) && (m.count ?? 2) >= 2)
      .map((m) => m.service);
    const actedScaleServices = confirmed
      .filter((a) => a.action === "SCALE" && Boolean(a.service))
      .map((a) => a.service);
    const scaleTargets = Array.from(
      new Set([
        ...configuredScaleServices,
        ...actedScaleServices,
        ...(scaledService ? [scaledService] : []),
      ]),
    );
    primaryService =
      scaleTargets[0] ??
      criteria?.targetChangeAction?.service ??
      options?.authoringTargetService ??
      options?.selectedService ??
      null;

    const effectiveTargets = scaleTargets.length > 0 ? scaleTargets : primaryService ? [primaryService] : [];
    const upstream = Array.from(
      new Set(effectiveTargets.flatMap((tgt) => findDirectNeighbors(tgt, data, "upstream"))),
    );
    if (confirmed.length === 0 && validSelected) {
      primaryService = validSelected;
      focusCandidates = [validSelected, ...findDirectNeighbors(validSelected, data, "both").slice(0, 3)];
    } else {
      focusCandidates = [
        ...(validSelected ? [validSelected] : []),
        ...effectiveTargets,
        ...upstream.slice(0, 2),
      ];
    }

    const firstScaleAction = confirmed.find((a) => a.action === "SCALE");
    const scaleBeforeP95Ms =
      typeof firstScaleAction?.result?.metricsBefore?.["p95LatencyMs"] === "number"
        ? (firstScaleAction.result.metricsBefore["p95LatencyMs"] as number)
        : beforeP95Ms;

    const describeScaleSvc = (svcName: string) => {
      const act = [...confirmed].reverse().find((a) => a.action === "SCALE" && a.service === svcName);
      const liveInfo = readServiceCpuMem(data, svcName);
      const repBefore = act?.result?.replicasBefore;
      const repAfter = liveInfo.runningReplicas ?? act?.result?.replicasAfter ?? act?.replicas ?? 1;
      const delta =
        typeof repBefore === "number" && repBefore !== repAfter
          ? `${repBefore} → ${repAfter}×`
          : `${repAfter}×`;
      return { svc: svcName, repAfter, label: `${svcName}: ${delta}` };
    };
    const scaleDescriptions = effectiveTargets.map(describeScaleSvc);
    const replicaText =
      scaleDescriptions.length === 0
        ? "service: 1×"
        : scaleDescriptions.length === 1
          ? scaleDescriptions[0]!.label
          : scaleDescriptions.map((d) => d.label).join(" · ");
    const anyScaledUp = scaleDescriptions.some((d) => d.repAfter >= 2);
    const svcLive = readServiceCpuMem(data, primaryService);

    const maxGraphRps = Math.max(
      0,
      ...(data.telemetry?.serviceGraph ?? []).map((sg) =>
        typeof sg.rps === "number" && Number.isFinite(sg.rps) ? sg.rps : 0,
      ),
    );
    const rawEffectiveRps =
      probeRps != null || maxGraphRps > 0 ? Math.max(probeRps ?? 0, maxGraphRps) : null;
    const rpsNow = fmtNum(rawEffectiveRps, 1);
    const targetRps =
      probe?.targetRps ??
      actionOf("SET_LOAD")?.targetRps ??
      data.minLoadRps ??
      criteria?.targetChangeAction?.targetRps;
    const rpsText =
      rpsNow !== null
        ? `${rpsNow} req/s${targetRps ? ` (${t("target", "mục tiêu")} ${targetRps})` : ""}`
        : targetRps
          ? `${t("Target", "Mục tiêu")} ${targetRps} req/s`
          : "—";

    const resParts = [svcLive.cpu ? `CPU ${svcLive.cpu}` : null, svcLive.memory ? `RAM ${svcLive.memory.split("/")[0]?.trim()}` : null].filter(Boolean);

    stats = [
      {
        label: scaleDescriptions.length > 1 ? t("Scaled Targets", "Mục tiêu Scale") : t("Replicas", "Bản sao (Scale)"),
        value: replicaText,
        tone: anyScaledUp ? "good" : "neutral",
      },
      {
        label: t("Load (RPS)", "Lưu lượng (RPS)"),
        value: rpsText,
        tone: "neutral",
      },
      {
        label: t("p95 Latency", "Độ trễ p95"),
        value: formatDelta(scaleBeforeP95Ms, liveP95Ms, " ms", 0),
        tone: (liveP95Ms ?? 0) > (criteria?.maxP95Ms ?? 500) ? "warn" : "good",
      },
      {
        label: t("Error / Resources", "Lỗi / Tài nguyên"),
        value: `${fmtNum(liveErrPct, 1) ?? "0"}%${resParts.length ? ` · ${resParts.join(" · ")}` : ""}`,
        tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
      },
    ];
  } else if (exerciseType === "CIRCUIT_BREAKER") {
    badge = t("OUTAGE RECOVERY", "KHÔI PHỤC SỰ CỐ");
    accentColor = "#f43f5e";
    const isBlindPhase = Boolean(options?.blindActive);
    if (isBlindPhase) {
      primaryService = null;
      focusCandidates = [];
      stats = [
        {
          label: t("Incident State", "Trạng thái sự cố"),
          value: t("Active Outage (Blind Mode)", "Đang có sự cố (Chế độ mù)"),
          tone: "bad",
        },
        {
          label: t("Recovery Status", "Trạng thái phục hồi"),
          value: t("Diagnosing (Lock first)", "Đang chẩn đoán (Chưa khóa)"),
          tone: "warn",
        },
        {
          label: t("Error Rate", "Tỉ lệ lỗi"),
          value: `${fmtNum(liveErrPct, 1) ?? "0"}%`,
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
        {
          label: t("p95 Latency", "Độ trễ p95"),
          value: `${fmtNum(liveP95Ms, 0) ?? "—"} ms`,
          tone: (liveP95Ms ?? 0) >= 500 ? "warn" : "neutral",
        },
      ];
    } else {
      const allowAutoFaultFocus =
        options?.includeAutoCheck !== false ||
        confirmed.length > 0 ||
        Boolean(data.prediction?.predictedServices?.length);
      const stoppedBlocks = allowAutoFaultFocus
        ? (data.topology?.blocks ?? []).filter((b) => b.initiallyStopped).map((b) => b.service)
        : [];
      const liveDownServices = allowAutoFaultFocus
        ? (data.telemetry?.services ?? []).filter((s) => s.runningReplicas === 0).map((s) => s.service)
        : [];
      const startedServices = confirmed
        .filter((a) => (a.action === "START" || a.action === "RESUME") && Boolean(a.service))
        .map((a) => a.service);
      const outageTargets = Array.from(
        new Set([
          ...stoppedBlocks,
          ...liveDownServices,
          ...startedServices,
          ...(criteria?.targetChangeAction?.service ? [criteria.targetChangeAction.service] : []),
        ]),
      );
      primaryService =
        outageTargets[0] ??
        faultService ??
        options?.authoringTargetService ??
        options?.selectedService ??
        null;

      const effectiveTargets = outageTargets.length > 0 ? outageTargets : primaryService ? [primaryService] : [];
      const reqEdge = criteria?.requiredTraceEdge;
      const upstream = Array.from(
        new Set(effectiveTargets.flatMap((tgt) => findDirectNeighbors(tgt, data, "upstream"))),
      );
      if (confirmed.length === 0 && liveDownServices.length === 0 && validSelected) {
        primaryService = validSelected;
        focusCandidates = [validSelected, ...findDirectNeighbors(validSelected, data, "both").slice(0, 3)];
      } else {
        focusCandidates = [
          ...(validSelected ? [validSelected] : []),
          ...effectiveTargets,
          reqEdge?.from,
          reqEdge?.to,
          ...upstream.slice(0, 2),
        ];
      }

      const firstRecoveryAction = confirmed.find((a) => a.action === "START" || a.action === "RESUME");
      const recoveryBeforeErrPct =
        typeof firstRecoveryAction?.result?.metricsBefore?.["errorRatePercent"] === "number"
          ? (firstRecoveryAction.result.metricsBefore["errorRatePercent"] as number)
          : beforeErrPct;

      const targetStatuses = effectiveTargets.map((svcName) => {
        const info = readServiceCpuMem(data, svcName);
        const up = (info.runningReplicas ?? 0) > 0;
        return {
          svc: svcName,
          up,
          label: up ? `${svcName}: UP (×${info.runningReplicas})` : `${svcName}: DOWN (×0)`,
        };
      });
      const downCount = targetStatuses.filter((s) => !s.up).length;
      const allUp = targetStatuses.length > 0 && downCount === 0;
      const circuitOpen = (data.telemetry?.spans ?? []).some((sp) => sp.circuitOpen);

      const targetSummaryText =
        targetStatuses.length === 0
          ? `${primaryService ?? "service"} · ${t("Checking", "Đang kiểm tra")}`
          : targetStatuses.length === 1
            ? `${targetStatuses[0]!.svc} · ${targetStatuses[0]!.up ? `UP (×${readServiceCpuMem(data, targetStatuses[0]!.svc).runningReplicas})` : "DOWN (×0)"}`
            : targetStatuses.map((s) => s.label).join(" · ");

      const recoveryStatusText = circuitOpen
        ? t("Circuit OPEN (Tripped)", "Circuit OPEN (Đang ngắt mạch)")
        : allUp && (liveErrPct ?? 0) < 5
          ? t("RECOVERED (Healthy)", "ĐÃ PHỤC HỒI (Ổn định)")
          : downCount > 0
            ? t(`DEGRADED (${downCount} down)`, `GIÁN ĐOẠN (${downCount} dịch vụ tắt)`)
            : t("RECOVERING", "ĐANG PHỤC HỒI");

      const edgeFrom = reqEdge?.from ?? upstream[0];
      const edgeTo = reqEdge?.to ?? primaryService;
      const edgeSg =
        edgeFrom && edgeTo
          ? (data.telemetry?.serviceGraph ?? []).find((sg) => sg.client === edgeFrom && sg.server === edgeTo)
          : undefined;
      const edgeConfiguredOnly =
        Boolean(edgeFrom && edgeTo) && configuredTracePairs.has(`${edgeFrom}->${edgeTo}`);
      // An edge that is absent from the runtime trace is never labelled LIVE/OK: topology-only links
      // are config, and a required trace edge without observation is explicitly "not observed".
      const edgeLabel = edgeFrom && edgeTo
        ? edgeSg
          ? `${edgeFrom} → ${edgeTo} (${edgeSg.errorRatePercent >= 5 ? `${Math.round(edgeSg.errorRatePercent)}% err` : "OK"})`
          : edgeConfiguredOnly
            ? `${edgeFrom} → ${edgeTo} (${t("config only · not trace-observed", "chỉ cấu hình · chưa thấy trace")})`
            : `${edgeFrom} → ${edgeTo} (${t("trace not observed", "chưa thấy trace")})`
        : "—";

      stats = [
        {
          label: targetStatuses.length > 1 ? t("Affected Services", "Dịch vụ sự cố") : t("Target Service", "Dịch vụ sự cố"),
          value: targetSummaryText,
          tone: allUp ? "good" : "bad",
        },
        {
          label: t("Recovery Status", "Trạng thái phục hồi"),
          value: recoveryStatusText,
          tone: allUp && !circuitOpen && (liveErrPct ?? 0) < 5 ? "good" : "bad",
        },
        {
          label: t("Error Rate", "Tỉ lệ lỗi"),
          value: formatDelta(recoveryBeforeErrPct, liveErrPct, "%"),
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
        {
          label: t("Trace Path / p95", "Đường gọi / p95"),
          value: `${edgeLabel} · ${fmtNum(liveP95Ms, 0) ?? "—"} ms`,
          tone: edgeSg && edgeSg.errorRatePercent >= 5 ? "bad" : edgeSg ? "neutral" : "warn",
        },
      ];
    }
  } else if (exerciseType === "CONFIG_REGRESSION") {
    badge = t("CPU DEGRADATION", "TẮC NGHẼN CPU");
    accentColor = "#8b5cf6";
    const isBlindPhase = Boolean(options?.blindActive);
    if (isBlindPhase) {
      primaryService = null;
      focusCandidates = [];
      const liveRpsLabel = probe
        ? `${fmtNum(probeRps, 1) ?? "0"} req/s${probe.targetRps ? ` (target ${probe.targetRps})` : ""}`
        : "—";
      stats = [
        {
          label: t("Incident State", "Trạng thái sự cố"),
          value: t("CPU Bottleneck (Blind Mode)", "Nghẽn CPU (Chế độ mù)"),
          tone: "warn",
        },
        {
          label: t("Load (RPS)", "Lưu lượng (RPS)"),
          value: liveRpsLabel,
          tone: "neutral",
        },
        {
          label: t("p95 Latency", "Độ trễ p95"),
          value: `${fmtNum(liveP95Ms, 0) ?? "—"} ms`,
          tone: (liveP95Ms ?? 0) >= (criteria?.maxP95Ms ?? 500) ? "warn" : "good",
        },
        {
          label: t("Error Rate", "Tỉ lệ lỗi"),
          value: `${fmtNum(liveErrPct, 1) ?? "0"}%`,
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
      ];
    } else {
      const allowAutoFaultFocus =
        options?.includeAutoCheck !== false ||
        confirmed.length > 0 ||
        Boolean(data.prediction?.predictedServices?.length);
      const liveThrottledServices = allowAutoFaultFocus
        ? (data.telemetry?.services ?? [])
            .filter((s) => typeof s.cpuQuotaPercent === "number" && s.cpuQuotaPercent > 0 && s.cpuQuotaPercent < 100)
            .map((s) => s.service)
        : [];
      const cpuActionServices = confirmed
        .filter((a) => a.action === "THROTTLE_CPU" && Boolean(a.service))
        .map((a) => a.service);
      const cpuTargets = Array.from(
        new Set([
          ...liveThrottledServices,
          ...cpuActionServices,
          ...(throttledService ? [throttledService] : []),
          ...(criteria?.targetChangeAction?.service ? [criteria.targetChangeAction.service] : []),
        ]),
      );
      primaryService =
        cpuTargets[0] ??
        options?.authoringTargetService ??
        options?.selectedService ??
        null;

      const effectiveTargets = cpuTargets.length > 0 ? cpuTargets : primaryService ? [primaryService] : [];
      const upstream = Array.from(
        new Set(effectiveTargets.flatMap((tgt) => findDirectNeighbors(tgt, data, "upstream"))),
      );
      if (confirmed.length === 0 && liveThrottledServices.length === 0 && validSelected) {
        primaryService = validSelected;
        focusCandidates = [validSelected, ...findDirectNeighbors(validSelected, data, "both").slice(0, 3)];
      } else {
        focusCandidates = [
          ...(validSelected ? [validSelected] : []),
          ...effectiveTargets,
          ...upstream.slice(0, 2),
        ];
      }

      const firstCpuAction = confirmed.find((a) => a.action === "THROTTLE_CPU");
      const cpuBeforeP95Ms =
        typeof firstCpuAction?.result?.metricsBefore?.["p95LatencyMs"] === "number"
          ? (firstCpuAction.result.metricsBefore["p95LatencyMs"] as number)
          : beforeP95Ms;
      const cpuBeforeErrPct =
        typeof firstCpuAction?.result?.metricsBefore?.["errorRatePercent"] === "number"
          ? (firstCpuAction.result.metricsBefore["errorRatePercent"] as number)
          : beforeErrPct;

      const targetStatuses = effectiveTargets.map((svcName) => {
        const obs = (data.telemetry?.services ?? []).find((s) => s.service === svcName);
        const lastAct = [...confirmed]
          .reverse()
          .find((a) => a.action === "THROTTLE_CPU" && a.service === svcName);
        const quota =
          typeof obs?.cpuQuotaPercent === "number"
            ? obs.cpuQuotaPercent
            : typeof lastAct?.cpuPercent === "number"
              ? lastAct.cpuPercent
              : 100;
        const restored = quota >= 100;
        return {
          svc: svcName,
          quota,
          restored,
          label: restored ? `${svcName}: 100%` : `${svcName}: ${quota}%`,
        };
      });
      const throttledCount = targetStatuses.filter((s) => !s.restored).length;
      const allRestored = targetStatuses.length > 0 && throttledCount === 0;
      const cpuSummaryText =
        targetStatuses.length === 0
          ? `${primaryService ?? "service"} · 100%`
          : targetStatuses.length === 1
            ? `${targetStatuses[0]!.svc} · Quota ${targetStatuses[0]!.quota}%`
            : targetStatuses.map((s) => s.label).join(" · ");
      const svcLive = readServiceCpuMem(data, primaryService);
      const rpsSuffix = probe ? `${fmtNum(probeRps, 1) ?? "0"} rps` : null;

      stats = [
        {
          label: targetStatuses.length > 1 ? t("CPU Quotas", "Giới hạn CPU") : t("CPU Throttle", "Giới hạn CPU"),
          value: cpuSummaryText,
          tone: allRestored ? "good" : "warn",
        },
        {
          label: t("CPU Status", "Trạng thái CPU"),
          value: allRestored
            ? t("RESTORED (100%)", "ĐÃ GỠ GIỚI HẠN (100%)")
            : t(`THROTTLED (${throttledCount} capped)`, `ĐANG BÓP CPU (${throttledCount} dịch vụ)`),
          tone: allRestored ? "good" : "warn",
        },
        {
          label: t("p95 Latency", "Độ trễ p95"),
          value: formatDelta(cpuBeforeP95Ms, liveP95Ms, " ms", 0),
          tone: (liveP95Ms ?? 0) > (criteria?.maxP95Ms ?? 500) ? "warn" : "good",
        },
        {
          label: t("Error / Load", "Lỗi / Tải"),
          value: `${formatDelta(cpuBeforeErrPct, liveErrPct, "%")}${rpsSuffix ? ` · ${rpsSuffix}` : svcLive.cpu ? ` · ${svcLive.cpu}` : ""}`,
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
      ];
    }
  } else if (exerciseType === "CUSTOM") {
    badge = t("COMPOUND EXAM", "ĐỀ THI TỔNG HỢP");
    accentColor = "#6366f1";
    const isBlindPhase = Boolean(options?.blindActive);
    const liveRpsLabel = probe
        ? `${fmtNum(probeRps, 1) ?? "0"} req/s${probe.targetRps ? ` (${t("target", "mục tiêu")} ${probe.targetRps})` : ""}`
      : data.minLoadRps
        ? `${t("Target", "Mục tiêu")} ${data.minLoadRps} req/s`
        : "—";
    if (isBlindPhase) {
      primaryService = null;
      focusCandidates = [];
      stats = [
        {
          label: t("Incident State", "Trạng thái sự cố"),
          value: t("Compound Incident (Blind Mode)", "Đa sự cố tổng hợp (Chế độ mù)"),
          tone: "bad",
        },
        {
          label: t("Load (RPS)", "Lưu lượng (RPS)"),
          value: liveRpsLabel,
          tone: "neutral",
        },
        {
          label: t("p95 Latency", "Độ trễ p95"),
          value: `${fmtNum(liveP95Ms, 0) ?? "—"} ms`,
          tone: (liveP95Ms ?? 0) > (criteria?.maxP95Ms ?? 500) ? "warn" : "good",
        },
        {
          label: t("Error Rate", "Tỉ lệ lỗi"),
          value: `${fmtNum(liveErrPct, 1) ?? "0"}%`,
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
      ];
    } else {
      const liveDownSvcs = (data.telemetry?.services ?? [])
        .filter((s) => s.runningReplicas === 0)
        .map((s) => s.service);
      const startedSvcs = confirmed
        .filter((a) => (a.action === "START" || a.action === "RESUME") && Boolean(a.service))
        .map((a) => a.service);
      const liveCappedSvcs = (data.telemetry?.services ?? [])
        .filter((s) => typeof s.cpuQuotaPercent === "number" && s.cpuQuotaPercent > 0 && s.cpuQuotaPercent < 100)
        .map((s) => s.service);
      const cpuActSvcs = confirmed
        .filter((a) => a.action === "THROTTLE_CPU" && Boolean(a.service))
        .map((a) => a.service);
      const scaledSvcs = Array.from(
        new Set([
          ...(criteria?.minReplicas ?? []).filter((m) => m.service && (m.count ?? 0) >= 2).map((m) => m.service!),
          ...confirmed.filter((a) => a.action === "SCALE" && Boolean(a.service)).map((a) => a.service),
          ...(data.telemetry?.services ?? []).filter((s) => s.runningReplicas > 1).map((s) => s.service),
        ]),
      );
      const faultSvcs = Array.from(new Set([...liveDownSvcs, ...startedSvcs, ...liveCappedSvcs, ...cpuActSvcs]));
      const allTargets = Array.from(new Set([...faultSvcs, ...scaledSvcs]));
      if (confirmed.length === 0 && faultSvcs.length === 0 && validSelected) {
        primaryService = validSelected;
        focusCandidates = [validSelected, ...findDirectNeighbors(validSelected, data, "both").slice(0, 3)];
      } else {
        primaryService = allTargets[0] ?? lastConfirmed?.service ?? validSelected ?? null;
        focusCandidates = [
          ...(validSelected ? [validSelected] : []),
          ...allTargets,
          ...(primaryService ? findDirectNeighbors(primaryService, data, "upstream").slice(0, 1) : []),
        ];
      }

      const faultParts: string[] = [];
      for (const s of Array.from(new Set([...liveDownSvcs, ...startedSvcs]))) {
        const obs = (data.telemetry?.services ?? []).find((x) => x.service === s);
        const up = (obs?.runningReplicas ?? 0) > 0;
        faultParts.push(`${s}: ${up ? `UP ×${obs?.runningReplicas ?? 1}` : "DOWN 0x"}`);
      }
      for (const s of Array.from(new Set([...liveCappedSvcs, ...cpuActSvcs]))) {
        if (faultParts.some((p) => p.startsWith(`${s}:`))) continue;
        const obs = (data.telemetry?.services ?? []).find((x) => x.service === s);
        const q = typeof obs?.cpuQuotaPercent === "number" ? obs.cpuQuotaPercent : 100;
        faultParts.push(`${s}: ${q}% CPU`);
      }
      const scaleParts = scaledSvcs.map((s) => {
        const obs = (data.telemetry?.services ?? []).find((x) => x.service === s);
        return `${s} ×${obs?.runningReplicas ?? 1}`;
      });
      const anyFaultActive = liveDownSvcs.length > 0 || liveCappedSvcs.length > 0;
      const totalSvcs = data.services?.length ?? 0;
      const runningSvcs = (data.telemetry?.services ?? []).filter((s) => s.runningReplicas > 0).length;

      stats = [
        {
          label: t("Faults & CPU", "Sự cố & CPU"),
          value:
            faultParts.length > 0
              ? faultParts.slice(0, 3).join(" · ")
              : `${runningSvcs}/${totalSvcs} ${t("healthy", "khỏe")}`,
          tone: anyFaultActive ? "warn" : "good",
        },
        {
          label: scaleParts.length > 0 ? t("Scale / Load", "Scale / Tải") : t("Load (RPS)", "Lưu lượng (RPS)"),
          value: scaleParts.length > 0 ? `${scaleParts.slice(0, 2).join(" · ")} · ${liveRpsLabel}` : liveRpsLabel,
          tone: scaleParts.length > 0 ? "good" : "neutral",
        },
        {
          label: t("p95 Latency", "Độ trễ p95"),
          value: formatDelta(beforeP95Ms, liveP95Ms, " ms", 0),
          tone: (liveP95Ms ?? 0) > (criteria?.maxP95Ms ?? 500) ? "warn" : "good",
        },
        {
          label: t("Error Rate", "Tỉ lệ lỗi"),
          value: formatDelta(beforeErrPct, liveErrPct, "%"),
          tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
        },
      ];
    }
  } else {
    badge = "STUDIO SNAPSHOT";
    accentColor = "#10b981";
    primaryService = lastConfirmed?.service ?? options?.selectedService ?? null;
    if (primaryService) {
      focusCandidates = [primaryService, ...findDirectNeighbors(primaryService, data, "both").slice(0, 2)];
    }

    const totalSvcs = data.services?.length ?? 0;
    const runningSvcs = (data.telemetry?.services ?? []).filter((s) => s.runningReplicas > 0).length;
    const totalPods = (data.telemetry?.services ?? []).reduce((sum, s) => sum + s.runningReplicas, 0);

    stats = [
      {
        label: t("Services", "Dịch vụ chạy"),
        value: `${runningSvcs}/${totalSvcs} (${totalPods} pods)`,
        tone: runningSvcs === totalSvcs && totalSvcs > 0 ? "good" : "warn",
      },
      {
        label: t("Traffic (RPS)", "Lưu lượng"),
        value: probe ? `${fmtNum(probeRps, 1) ?? "0"} req/s` : "—",
        tone: "neutral",
      },
      {
        label: t("p95 Latency", "Độ trễ p95"),
        value: formatDelta(beforeP95Ms, liveP95Ms, " ms", 0),
        tone: (liveP95Ms ?? 0) >= 300 ? "warn" : "good",
      },
      {
        label: t("Error Rate", "Tỉ lệ lỗi"),
        value: formatDelta(beforeErrPct, liveErrPct, "%"),
        tone: (liveErrPct ?? 0) >= 5 ? "bad" : "good",
      },
    ];
  }

  const focusServices = uniqueValidServices(focusCandidates, known).slice(0, 5);
  const focusSet = new Set(focusServices);
  const focusUsesObserved = [...observedTracePairs].some((pair) => {
    const [from, to] = pair.split("->");
    return Boolean(from && to && focusSet.has(from) && focusSet.has(to));
  });
  const focusUsesConfigOnly = [...configuredTracePairs].some((pair) => {
    const [from, to] = pair.split("->");
    return Boolean(from && to && focusSet.has(from) && focusSet.has(to));
  });
  const focusSummaryBase =
    focusServices.length === 0
      ? t(`Full topology (${known.size} services)`, `Toàn cảnh (${known.size} dịch vụ)`)
      : focusServices.length === 1
        ? `Focus: ${focusServices[0]}`
        : `Focus: ${focusServices[0]} (+${focusServices.length - 1})`;
  const focusSummary = focusUsesConfigOnly
    ? `${focusSummaryBase} · ${t("config link only · not trace-proven", "chỉ liên kết cấu hình · chưa có trace")}`
    : focusSummaryBase;
  const focusEvidence: SmartSnapshotPlan["focusEvidence"] =
    focusServices.length === 0 ? "none" : focusUsesConfigOnly ? "config-only" : focusUsesObserved ? "observed" : "target-only";

  // Image copy uses one clear caption and at most three headline KPIs, so a lecturer can grade
  // each frame at a glance without reading four cramped cards. The detailed stats model is unchanged.
  const describeAction = (item: typeof lastConfirmed) => {
    if (!item) return "";
    const service = item.service ? ` ${item.service}` : "";
    if (item.action === "SCALE") {
      const replicas = item.replicas ?? item.result?.replicasAfter;
      return `SCALE${service}${typeof replicas === "number" ? ` → ${replicas}×` : ""}`;
    }
    if (item.action === "THROTTLE_CPU") {
      return `THROTTLE_CPU${service}${typeof item.cpuPercent === "number" ? ` → ${item.cpuPercent}%` : ""}`;
    }
    if (item.action === "SET_LOAD") {
      return `SET_LOAD${service}${typeof item.targetRps === "number" ? ` → ${item.targetRps} RPS` : ""}`;
    }
    if (item.action === "SET_ENV" && item.envKey) return `SET_ENV${service} · ${item.envKey}`;
    if (item.action === "SWAP_VERSION") return `SWAP_VERSION${service}`;
    return `${item.action}${service}`;
  };
  const actionLabel =
    actionLabelOverride ??
    (lastConfirmed
      ? t(`After: ${describeAction(lastConfirmed)}`, `Sau: ${describeAction(lastConfirmed)}`)
      : t("Baseline · no action yet", "Ban đầu · chưa can thiệp"));

  const pickStats = (...indexes: number[]) =>
    indexes.map((index) => stats[index]).filter((item): item is SmartSnapshotStat => Boolean(item));
  let imageStats: SmartSnapshotStat[];
  if (stats.length <= 3) {
    imageStats = stats;
  } else if (exerciseType === "CHANGE_IMPACT") {
    imageStats = pickStats(0, 1, 3);
  } else if (exerciseType === "SCALE_UNDER_LOAD") {
    imageStats = pickStats(0, 2, 1);
  } else if (exerciseType === "CIRCUIT_BREAKER") {
    imageStats = options?.blindActive ? pickStats(0, 2, 3) : pickStats(0, 1, 2);
  } else if (exerciseType === "CONFIG_REGRESSION" || exerciseType === "CUSTOM") {
    imageStats = pickStats(0, 2, 3);
  } else {
    imageStats = pickStats(0, 1, 3);
  }

  const provenanceCaveat = studioProvenanceCaveat(isVi ? "vi" : "en");
  const suggestedNote = `[${badge}] ${stats
    .map((item) => `${item.label}: ${item.value}`)
    .join(" · ")}${autoCheckSummary ? ` · ${autoCheckSummary.text}` : ""}\n${provenanceCaveat}`;

  return {
    exerciseType,
    badge,
    accentColor,
    primaryService: primaryService && (known.size === 0 || known.has(primaryService)) ? primaryService : focusServices[0] ?? null,
    focusServices,
    focusSummary,
    autoCheckSummary,
    stats,
    actionLabel,
    imageStats,
    suggestedNote,
    provenanceCaveat,
    focusEvidence,
  };
}

/**
 * Computes an exact isometric Three.js camera framing that centers and zooms onto `focusServices`
 * while leaving clean vertical margins for the top Smart Stats HUD and bottom MSSV watermark.
 */
export function computeFocusCameraFraming(
  nodes: ReadonlyArray<{ id: string; x: number; z: number }>,
  focusServices: readonly string[],
  options: {
    aspect: number;
    fovDeg: number;
    currentYaw: number;
    baseDist: number;
    safeTopRatio?: number;
    safeBottomRatio?: number;
  },
): FocusCameraFraming | null {
  if (!focusServices.length || nodes.length === 0) return null;
  const focusSet = new Set(focusServices);
  const matched = nodes.filter((n) => focusSet.has(n.id));
  if (matched.length === 0) return null;
  // If focusing almost the entire large graph, skip close-crop and keep clean full overview.
  if (nodes.length >= 5 && matched.length >= nodes.length) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const node of matched) {
    if (node.x < minX) minX = node.x;
    if (node.x > maxX) maxX = node.x;
    if (node.z < minZ) minZ = node.z;
    if (node.z > maxZ) maxZ = node.z;
  }

  // Pad around block plinth (1.22x0.90), stacked replicas, and floating service tag pills
  const padX = matched.length === 1 ? 1.55 : 1.4;
  const padZ = matched.length === 1 ? 1.45 : 1.3;
  const lookX = (minX + maxX) / 2;
  const lookZ = (minZ + maxZ) / 2;
  const spanX = maxX - minX + padX * 2;
  const spanZ = maxZ - minZ + padZ * 2;

  const baseYaw = Number.isFinite(options.currentYaw) ? options.currentYaw : 0.62;
  const pitch = matched.length >= 3 ? 0.64 : 0.58;
  let yaw = baseYaw;
  if (matched.length >= 2) {
    const candidateYaws = [baseYaw, 0.58, 0.82, 0.36, -0.45];
    let bestScore = -Infinity;
    for (const cy of candidateYaws) {
      const c = Math.cos(cy);
      const s = Math.sin(cy);
      let minSep = Infinity;
      for (let i = 0; i < matched.length; i++) {
        for (let j = i + 1; j < matched.length; j++) {
          const dx = matched[i]!.x - matched[j]!.x;
          const dz = matched[i]!.z - matched[j]!.z;
          const sx = dx * c - dz * s;
          const sy = (dx * s + dz * c) * Math.sin(pitch);
          const sep = Math.hypot(sx, sy);
          if (sep < minSep) minSep = sep;
        }
      }
      const score = minSep + (cy === baseYaw ? 0.25 : 0);
      if (score > bestScore) {
        bestScore = score;
        yaw = cy;
      }
    }
  }
  const cosY = Math.abs(Math.cos(yaw));
  const sinY = Math.abs(Math.sin(yaw));
  const projectedW = spanX * cosY + spanZ * sinY;
  const projectedD = spanX * sinY + spanZ * cosY;
  // Vertical screen height spans projected depth foreshortened by sin(pitch) + block/tag vertical height
  const projectedH = projectedD * Math.sin(pitch) + 2.1;

  const halfFovRad = ((options.fovDeg || 34) * Math.PI) / 360;
  const tanV = Math.max(0.15, Math.tan(halfFovRad));
  const aspect = Math.max(0.7, Math.min(2.6, options.aspect || 1.6));
  const tanH = tanV * aspect;

  const safeTopRatio = Math.max(0, Math.min(0.32, options.safeTopRatio ?? 0.145));
  const safeBottomRatio = Math.max(0, Math.min(0.2, options.safeBottomRatio ?? 0.065));
  const usableH = Math.max(0.55, 1 - safeTopRatio - safeBottomRatio);

  // Reserve clean top HUD + bottom watermark band so zero focused nodes sit behind overlays
  const distForH = (projectedH / 2 / tanV) / (usableH * 0.9);
  const distForW = (projectedW / 2 / tanH) * 1.28;
  const minDist = matched.length === 1 ? 6.0 : 7.0;
  const maxDist = Math.max(minDist, options.baseDist * 1.18);
  const dist = Math.max(minDist, Math.min(maxDist, Math.max(distForH, distForW)));

  const panScale = 0.0085;
  const panX = Math.max(-900, Math.min(900, Math.round(-lookX / panScale)));
  const panY = Math.max(-600, Math.min(600, Math.round(-lookZ / panScale)));
  const zoom = Math.max(0.55, Math.min(2.1, Number((options.baseDist / dist).toFixed(3))));

  return {
    lookX,
    lookZ,
    dist,
    pitch,
    yaw,
    panX,
    panY,
    zoom,
    focusedIds: matched.map((n) => n.id),
  };
}
