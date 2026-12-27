"use client";

import Link from "next/link";
import { toast } from "sonner";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GripVertical,
  History,
  Layers,
  Lightbulb,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Palette,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Terminal,
  Trash2,
  Video,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/shared/request-state";
import { ScreenHelpTrigger } from "@/components/shared/screen-guided-tour";
import { useQueryClient } from "@tanstack/react-query";
import { useApiQuery } from "@/hooks/use-api";
import { formatLocalizedTime } from "@/lib/format/date-time";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  getLocalizedErrorMessage,
  resolveLocalizedMessage,
  type LocalizedMessage,
} from "@/lib/errors/error-messages";
import type { Response } from "@/lib/api/contracts";
import {
  StudioObservability,
  serializeStudioGraph,
  type StudioAuthorHighlights,
  type StudioQuickAction,
} from "./studio-observability";
import {
  AUTHOR_GOALS,
  buildStudentExerciseInstructions,
  computeMultiTargetBlastRadius,
  computeStaticBlastRadius,
  computeRecommendedScaleLoadRps,
  computeStudioPanelZoom,
  deriveExerciseFromLiveActions,
  evaluateEndpointCoverage,
  formatScaleQuotaResources,
  getBaselineFailureGuidance,
  mergeStaticStudioEdgeProvenance,
  parseMissionInstructions,
  partitionStaticStudioEdges,
  resolveModelServiceEdges,
  smartPickBaselineEndpoint,
  smartPickCoveringEndpoints,
  type AuthorBlockChipId,
  type DeclarativeRuleInput,
  type DerivedExerciseFromDemo,
  type EndpointOption,
  type ExerciseTypeKey,
  type PredictionMode,
  type StaticStudioEdge,
  type StudioGoalId,
  type TargetChangeAction,
} from "./studio-authoring-helpers";
import { StudioEndpointOriginBadge } from "./studio-endpoint-origin-badge";
import {
  blobToDataUrl,
  startStudioRecording,
  type StudioVideoRecordingResult,
} from "./studio-recording";
import {
  StudioEvidenceReplay,
  StudioSnapshotPreviewCard,
  StudioVideo,
  deleteStudioEvidence,
  loadStudioEvidence,
  storeStudioEvidence,
  type EvidenceFrame,
} from "./studio-evidence";
import {
  buildSmartSnapshotPlan,
  type SmartSnapshotOverlay,
} from "./studio-smart-snapshot";
import {
  LiveSandboxParity,
  parseMemoryMiB,
  summarizeServiceStats,
  type LiveBlockAuthoringControls,
  type StudioSetupPanel,
} from "./live-sandbox-parity";
import { LiveTerminalConsole } from "./live-terminal-console";
import { StudioRedCharts } from "./studio-red-charts";
import { StudioExercisePanel } from "./studio-exercise-panel";
import { resolveRunningReplicas, useStudioSession } from "./use-studio-session";
import {
  STUDIO_STYLES,
  STUDIO_STYLE_LIST,
  resolveStudioStyle,
  type StudioStyleId,
} from "./studio-styles";

type LiveRuntimeReplay = {
  id: string;
  sessionId: string;
  kind: "LIVE_REPLAY" | "LIVE_SCREENSHOT";
  capturedAt: string;
  explanation: string;
  digest: string;
  frame: EvidenceFrame;
  replay: EvidenceFrame[];
  imageData?: string;
  video?: Blob;
  durationMs?: number;
};

type RuntimeFlowSummary = {
  from: string;
  to: string;
  operation: string;
  httpStatus: number | null;
  avgMs: number | null;
  count: number;
  hasError: boolean;
  observed: boolean;
  label: string;
};

function summarizeRuntimeFlows(data: Studio): RuntimeFlowSummary[] {
  const interactions = data.telemetry?.interactions ?? [];
  if (interactions.length > 0) {
    const spanMap = new Map(
      (data.telemetry?.spans ?? []).map((span) => [`${span.traceId}:${span.spanId}`, span]),
    );
    const grouped = new Map<
      string,
      {
        from: string;
        to: string;
        operation: string;
        httpStatus: number | null;
        durationSum: number;
        durationCount: number;
        count: number;
        hasError: boolean;
      }
    >();
    for (const edge of interactions) {
      const span = spanMap.get(`${edge.traceId}:${edge.childSpanId}`);
      const op = span?.operationName?.trim() || "";
      const status = typeof span?.httpStatusCode === "number" ? span.httpStatusCode : null;
      const isErr =
        span?.spanStatus?.toUpperCase() === "ERROR" ||
        span?.circuitOpen === true ||
        (status !== null && status >= 400);
      const ns = span?.durationNanoseconds ? Number(span.durationNanoseconds) : NaN;
      const ms = Number.isFinite(ns) && ns >= 0 ? ns / 1e6 : null;
      const key = `${edge.fromService}→${edge.toService}`;
      const prev = grouped.get(key);
      if (prev) {
        prev.count += 1;
        if (!prev.operation && op) prev.operation = op;
        if (status !== null && (isErr || prev.httpStatus === null)) prev.httpStatus = status;
        if (ms !== null) {
          prev.durationSum += ms;
          prev.durationCount += 1;
        }
        if (isErr) prev.hasError = true;
      } else {
        grouped.set(key, {
          from: edge.fromService,
          to: edge.toService,
          operation: op,
          httpStatus: status,
          durationSum: ms ?? 0,
          durationCount: ms !== null ? 1 : 0,
          count: 1,
          hasError: isErr,
        });
      }
    }
    return [...grouped.values()].map((item) => {
      const avgMs =
        item.durationCount > 0 ? Number((item.durationSum / item.durationCount).toFixed(1)) : null;
      const parts = [
        item.operation || "OTEL_TRACE",
        item.httpStatus !== null ? `HTTP ${item.httpStatus}` : null,
        avgMs !== null ? `${avgMs} ms` : null,
        item.count > 1 ? `×${item.count}` : null,
      ].filter(Boolean);
      return {
        from: item.from,
        to: item.to,
        operation: item.operation || "OTEL_TRACE",
        httpStatus: item.httpStatus,
        avgMs,
        count: item.count,
        hasError: item.hasError,
        observed: true,
        label: parts.join(" · "),
      };
    });
  }

  return (data.topology?.connections ?? [])
    .filter((conn) => (runningFor(data, conn.controllerService) ?? 1) > 0)
    .map((conn) => ({
      from: conn.from,
      to: conn.to,
      operation: conn.protocol || "HTTP",
      httpStatus: null,
      avgMs: null,
      count: 1,
      hasError: false,
      observed: false,
      label: `${conn.protocol || "HTTP"} (configured)`,
    }));
}

type Studio = Response<"studioState">;
type SessionOption = {
  id: string;
  scenarioName?: string | null;
  executionStatus?: string | null;
  failureReason?: string | null | undefined;
  diagnostics?: readonly string[] | null | undefined;
};

export type LiveStudioAuthoringProps = LiveBlockAuthoringControls & {
  instructions: string;
  baselinePath: string;
  baselinePaths?: readonly string[] | undefined;
  initialCpuLimits?: Readonly<Record<string, number>> | undefined;
  initialLoadRps?: number | null | undefined;
  blindMode?: boolean | undefined;
  predictionMode?: PredictionMode | undefined;
  maxActions?: number | null | undefined;
  maxExtraReplicas?: number | null | undefined;
  declarativeRules?: readonly DeclarativeRuleInput[] | undefined;
  maxErrorRatePercent: string;
  maxP95Ms?: string | undefined;
  minImpactF1?: string | undefined;
  predictionRequired?: boolean | undefined;
  exerciseType?: ExerciseTypeKey | null | undefined;
  targetChangeAction?: TargetChangeAction | null | undefined;
  targetChangeActions?: readonly TargetChangeAction[] | undefined;
  requiredTraceEdge?: { from: string; to: string } | null | undefined;
  allowedActions?: readonly string[] | undefined;
  endpointOptions?: readonly EndpointOption[] | undefined;
  replicaService: string;
  replicaCount: string;
  minReplicas?: ReadonlyArray<{ service: string; count: number }> | undefined;
  frozen?: boolean | undefined;
  saving?: boolean | undefined;
  saved?: boolean | undefined;
  syncingDocker?: boolean | undefined;
  error?: string | undefined;
  onClearError?: (() => void) | undefined;
  onSyncDocker?: (() => void) | undefined;
  hasVerifiedSession?: boolean | undefined;
  publishHref?: string | undefined;
  onSelectGoal?: ((goalId: StudioGoalId, preferredService?: string) => void) | undefined;
  onClearGoal?: (() => void) | undefined;
  onApplyExamPreset?: (() => void) | undefined;
  onSetInitialCpuLimit?: ((service: string, cpuPercent: number | null) => void) | undefined;
  onApplyBlockChip?: ((chipId: AuthorBlockChipId, service: string) => void) | undefined;
  onUpdateGoalRule?:
    | ((patch: {
        targetChangeAction?: TargetChangeAction | null;
        targetChangeActions?: TargetChangeAction[];
        requiredTraceEdge?: { from: string; to: string } | null;
        predictionRequired?: boolean;
        predictionMode?: PredictionMode;
        blindMode?: boolean;
        minImpactF1?: string;
        initialLoadRps?: number | null;
        maxActions?: number | null;
        maxExtraReplicas?: number | null;
        maxErrorRatePercent?: string;
        minReplicas?: Array<{ service: string; count: number }>;
        instructions?: string;
      }) => void)
    | undefined;
  onToggleWire?: ((from: string, to: string) => void) | undefined;
  onApplyLiveDemoAsExercise?: ((derived: DerivedExerciseFromDemo) => void) | undefined;
  playtesting?: boolean | undefined;
  onPlaytestAsStudent?:
    | ((patch?: {
        instructions: string;
        baselinePath: string;
        baselinePaths?: string[];
        initialLoadRps?: number | null;
        maxErrorRatePercent: string;
        maxP95Ms?: string;
        minImpactF1?: string;
        predictionRequired?: boolean;
        predictionMode?: PredictionMode;
        blindMode?: boolean;
        maxActions?: number | null;
        maxExtraReplicas?: number | null;
        rules?: DeclarativeRuleInput[];
        allowedActions?: string[];
        requiredTraceEdge?: { from: string; to: string } | null;
        replicaService: string;
        replicaCount: string;
        minReplicas?: Array<{ service: string; count: number }>;
        targetChangeActions?: TargetChangeAction[];
      }) => Promise<void> | void)
    | undefined;
  onSaveMission: (patch: {
    instructions: string;
    baselinePath: string;
    baselinePaths?: string[];
    initialLoadRps?: number | null;
    maxErrorRatePercent: string;
    maxP95Ms?: string;
    minImpactF1?: string;
    predictionRequired?: boolean;
    predictionMode?: PredictionMode;
    blindMode?: boolean;
    maxActions?: number | null;
    maxExtraReplicas?: number | null;
    rules?: DeclarativeRuleInput[];
    allowedActions?: string[];
    requiredTraceEdge?: { from: string; to: string } | null;
    replicaService: string;
    replicaCount: string;
    minReplicas?: Array<{ service: string; count: number }>;
    targetChangeActions?: TargetChangeAction[];
  }) => void;
  onCaptureCanvasState: (captured: {
    stoppedServices: string[];
    stoppedControllers: string[];
    minReplicas: Array<{ service: string; count: number }>;
  }) => void;
  onSetReplicaTarget?: ((service: string, count: number) => void) | undefined;
};

const EMPTY_STUDIO: Studio = {
  sessionId: "",
  interactive: true,
  services: [],
  finishRequested: false,
  executionStatus: "NOT_STARTED",
  cleanupStatus: "UNKNOWN",
  actions: [],
};

const BOOTING_STATUSES = new Set([
  "PENDING",
  "STARTING",
  "QUEUED",
  "PROVISIONING",
  "READY_FOR_DISPATCH",
  "READY_FOR_EXECUTION",
  "ALLOCATED",
  "DISPATCHED",
]);

function confirmedResult(data: Studio, service: string) {
  return [...data.actions]
    .reverse()
    .filter((action) => action.service === service && action.status === "CONFIRMED")
    .at(0)?.result;
}

function runningFor(data: Studio, service: string) {
  return resolveRunningReplicas(data, service);
}

function servicePhase(data: Studio, service: string): "running" | "paused" | "stopped" {
  const running = runningFor(data, service) ?? 0;
  if (running > 0) return "running";
  const last = [...data.actions]
    .reverse()
    .find(
      (a) =>
        a.service === service &&
        a.status === "CONFIRMED" &&
        (a.action === "PAUSE" ||
          a.action === "RESUME" ||
          a.action === "STOP" ||
          a.action === "START"),
    );
  return last?.action === "PAUSE" ? "paused" : "stopped";
}

function lastResultFor(data: Studio, service: string) {
  return [...data.actions]
    .reverse()
    .find((action) => action.service === service && action.status === "CONFIRMED")?.result;
}

function parseLiveMemMiB(part?: string | null): number {
  if (!part) return 0;
  const m = part.trim().match(/^([\d.]+)\s*(KiB|KB|K|MiB|MB|M|GiB|GB|G|B)?$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = (m[2] ?? "MiB").toLowerCase();
  if (unit === "gib" || unit === "gb" || unit === "g") return n * 1024;
  if (unit === "kib" || unit === "kb" || unit === "k") return n / 1024;
  if (unit === "b") return n / (1024 * 1024);
  return n;
}

function metric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Number(value.toFixed(2)).toString()
    : "—";
}

// One-decimal live KPI formatting shared by the header pill, command dock and RED cards so the same
// probe frame reads identically everywhere (rps, p95 ms, error %).
// Human-readable byte size for the per-service NetIO aggregate (rx / tx).
function formatNetBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value >= 1024 * 1024 * 1024) return `${Number((value / 1024 ** 3).toFixed(2))}GiB`;
  if (value >= 1024 * 1024) return `${Number((value / 1024 ** 2).toFixed(1))}MiB`;
  if (value >= 1024) return `${Number((value / 1024).toFixed(1))}KiB`;
  return `${Math.round(value)}B`;
}

/**
 * Right-edge CSS pixel inset reserved for the docked Service Inspector in 2D/3D framing.
 * When the panel is dragged leftward off the right dock (rightOffsetX < -48), it becomes free-floating
 * and MUST NOT inflate the inset or push the diagram off the left edge of the screen.
 */
export function computeRightPanelInsetPx(
  showRight: boolean,
  rightCardMode: string,
  rightWidth: number,
  rightOffsetX: number,
): number {
  if (!showRight || rightCardMode !== "service" || rightOffsetX < -48) return 0;
  return Math.max(0, Math.min(rightWidth + 24, rightWidth + 24 - Math.max(0, rightOffsetX)));
}

function metric1(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Number(value.toFixed(1)).toString()
    : "—";
}

export function resolveTelemetryServiceStatus({
  isPreview,
  running,
  paused = false,
  executionStatus,
  lastSessionFailed,
  isTimedOut,
  isBooting,
}: {
  isPreview: boolean;
  running: number | undefined;
  paused?: boolean | undefined;
  executionStatus: string;
  lastSessionFailed: boolean;
  isTimedOut: boolean;
  isBooting: boolean;
}): { label: string; textClass: string; dotClass: string } {
  if (isPreview) {
    return running === 0
      ? { label: "Starts Down", textClass: "text-amber-300", dotClass: "bg-amber-400" }
      : { label: "Prepared", textClass: "text-sky-300", dotClass: "bg-sky-400" };
  }
  if (executionStatus.toUpperCase() === "CANCELLED") {
    return { label: "Stopped", textClass: "text-slate-400", dotClass: "bg-slate-500" };
  }
  if (isBooting) {
    return { label: "Booting", textClass: "text-amber-300", dotClass: "bg-amber-400" };
  }
  if (paused) {
    return { label: "Paused", textClass: "text-amber-300", dotClass: "bg-amber-400" };
  }
  if (running === 0) {
    return { label: "Down", textClass: "text-rose-300", dotClass: "bg-rose-400" };
  }
  if (isTimedOut) {
    return { label: "Timed Out", textClass: "text-rose-300", dotClass: "bg-rose-400" };
  }
  if (lastSessionFailed) {
    return { label: "Failed", textClass: "text-rose-300", dotClass: "bg-rose-400" };
  }
  if (running !== undefined) {
    return { label: "Running", textClass: "text-emerald-300", dotClass: "bg-emerald-400" };
  }
  return { label: "Waiting", textClass: "text-slate-400", dotClass: "bg-slate-500" };
}

export function LiveStudioWorkbench({
  sessions,
  sessionId,
  projectId,
  projectName,
  onSelectSession,
  onSwitchToSandbox,
  onStartSession,
  starting,
  hideSwitchToSandbox,
  standalone,
  standaloneHeader,
  previewTopology,
  previewModelId,
  previewServiceMappings,
  authoring,
  missionCard,
}: {
  sessions: readonly SessionOption[];
  sessionId: string;
  projectId?: string | undefined;
  projectName?: string | undefined;
  onSelectSession: (id: string) => void;
  onSwitchToSandbox?: (() => void) | undefined;
  onStartSession?: (() => void) | undefined;
  starting?: boolean | undefined;
  hideSwitchToSandbox?: boolean | undefined;
  standalone?: boolean | undefined;
  standaloneHeader?: { left?: ReactNode; right?: ReactNode } | undefined;
  previewTopology?: Studio["topology"] | undefined;
  previewModelId?: string | undefined;
  previewServiceMappings?: Record<string, string> | undefined;
  authoring?: LiveStudioAuthoringProps | undefined;
  missionCard?: {
    instructions?: string | null | undefined;
    predictionRequired?: boolean | null | undefined;
    predictionMode?: PredictionMode | null | undefined;
    blindMode?: boolean | null | undefined;
    maxActions?: number | null | undefined;
    maxExtraReplicas?: number | null | undefined;
    initialLoadRps?: number | null | undefined;
    maxErrorRatePercent?: number | null | undefined;
    maxP95Ms?: number | null | undefined;
    minReplicas?: Array<{ service?: string; count?: number }> | null | undefined;
    stoppedServices?: string[] | null | undefined;
    requiredTraceEdge?: { from?: string; to?: string } | null | undefined;
    allowedActions?: readonly string[] | null | undefined;
    submitHref?: string | null | undefined;
    verified?: boolean | undefined;
  } | undefined;
}) {
  const { locale, setLocale, t } = useLocale();
  const startHref = projectId
    ? `/sessions?${new URLSearchParams({ project: projectId, studio: "1" })}`
    : "/sessions?studio=1";
  const activeSessionId = authoring || starting ? sessionId : sessionId || sessions[0]?.id || "";
  const studio = useStudioSession(activeSessionId);
  const {
    state,
    data: liveData,
    services: liveServices,
    target,
    waiting,
    hasConfirmedAction,
    busy,
    action,
    finish,
    cancel,
    capture,
    explanation,
    setExplanation,
    capturing,
    actionError,
    downloadError,
    send,
    finishStudio,
    cancelStudio,
    captureSnapshot,
    downloadReceipt,
    downloadSnapshot,
  } = studio;

  const isTerminalAuthorSession =
    Boolean(authoring) &&
    Boolean(liveData) &&
    ["CANCELLED", "FAILED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT"].includes(
      liveData!.executionStatus.toUpperCase(),
    );
  const hasLiveRuntimeState =
    Boolean(liveData) &&
    !isTerminalAuthorSession &&
    (liveData!.services.length > 0 ||
      Boolean(liveData!.topology) ||
      Boolean(liveData!.telemetry?.observedAt) ||
      liveData!.executionStatus.toUpperCase() === "RUNNING" ||
      BOOTING_STATUSES.has(liveData!.executionStatus.toUpperCase()));
  const isPreviewMode =
    !activeSessionId || !liveData || isTerminalAuthorSession || !hasLiveRuntimeState;
  const authoringScalable = authoring?.scalableServices;
  const authoringStoppedServices = authoring?.initialStoppedServices;
  const authoringStoppedControllers = authoring?.initialStoppedControllers;
  const effectivePreviewTopology = useMemo<Studio["topology"] | undefined>(() => {
    if (!previewTopology) return undefined;
    if (!authoringScalable || !authoringStoppedServices || !authoringStoppedControllers) {
      return previewTopology;
    }
    return {
      ...previewTopology,
      blocks: previewTopology.blocks.map((block) => ({
        ...block,
        canScale: authoringScalable.includes(block.service),
        initiallyStopped: authoringStoppedServices.includes(block.service),
      })),
      connections: previewTopology.connections.map((conn) => ({
        ...conn,
        initiallyStopped: authoringStoppedControllers.includes(conn.controllerService),
      })),
    };
  }, [previewTopology, authoringScalable, authoringStoppedServices, authoringStoppedControllers]);

  const data: Studio = useMemo(() => {
    if (!isPreviewMode && liveData) {
      if (liveData.services.length > 0 || liveData.topology) return liveData;
      const fallbackServices =
        liveData.telemetry?.services.map((item) => item.service).filter(Boolean) ??
        (effectivePreviewTopology
          ? [
              ...effectivePreviewTopology.blocks.map((b) => b.service),
              ...effectivePreviewTopology.connections.map((c) => c.controllerService),
            ]
          : []);
      return {
        ...liveData,
        services: fallbackServices,
        ...(effectivePreviewTopology ? { topology: effectivePreviewTopology } : {}),
      };
    }
    if (!effectivePreviewTopology) return EMPTY_STUDIO;
    const previewServices = [
      ...effectivePreviewTopology.blocks.map((b) => b.service),
      ...effectivePreviewTopology.connections.map((c) => c.controllerService),
    ];
    return {
      ...EMPTY_STUDIO,
      ...(projectId ? { projectId } : {}),
      ...(previewModelId ? { modelVersionId: previewModelId } : {}),
      ...(previewServiceMappings ? { serviceMappings: previewServiceMappings } : {}),
      services: previewServices,
      topology: effectivePreviewTopology,
      telemetry: {
        observedAt: "",
        services: previewServices.map((svc) => {
          const stopped =
            effectivePreviewTopology.blocks.find((b) => b.service === svc)?.initiallyStopped ||
            effectivePreviewTopology.connections.find((c) => c.controllerService === svc)
              ?.initiallyStopped;
          return {
            service: svc,
            replicas: stopped ? 0 : 1,
            runningReplicas: stopped ? 0 : 1,
            stats: [],
            logs: "",
          };
        }),
        spans: [],
        interactions: [],
      },
    };
  }, [
    isPreviewMode,
    liveData,
    effectivePreviewTopology,
    projectId,
    previewModelId,
    previewServiceMappings,
  ]);

  const services = liveServices.length > 0 ? liveServices : data.services;
  const canvasSelected = services.includes(studio.service) ? studio.service : "";
  const selected = canvasSelected || target || services[0] || "";
  const [step1RememberedService, setStep1RememberedService] = useState("");
  const appliedStep1FocusRef = useRef(false);
  useEffect(() => {
    if (authoring) return;
    try {
      const raw = sessionStorage.getItem("mavis.studio.step1-focus")?.trim() ?? "";
      if (raw) setStep1RememberedService(raw);
      if (appliedStep1FocusRef.current || !services.length || studio.service || !raw) return;
      const remembered = raw.toLowerCase();
      const match = services.find(
        (svc) =>
          svc.toLowerCase() === remembered ||
          svc.toLowerCase().includes(remembered) ||
          remembered.includes(svc.toLowerCase()),
      );
      if (match) {
        appliedStep1FocusRef.current = true;
        studio.setService(match);
      }
    } catch {
      // ignore storage restrictions
    }
  }, [authoring, services, studio]);
  const graphRef = useRef<HTMLDivElement>(null);
  const snapshotNoteRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<"stats" | "telemetry" | "logs" | "snapshots">("telemetry");
  const [inspectedTraceId, setInspectedTraceId] = useState<string | null>(null);
  useEffect(() => {
    setInspectedTraceId(null);
  }, [sessionId]);
  // Original MAVIS Studio Live defaults: Daylight Cloud bright canvas, 90%+ open canvas, floating tool rail & bottom dock.
  const [studioStyle, setStudioStyle] = useState<StudioStyleId>("daylight");
  const [showNodeTags, setShowNodeTags] = useState(true);
  const [showEdgeTags, setShowEdgeTags] = useState(true);
  const styleCfg = STUDIO_STYLES[studioStyle];
  const isLight = !styleCfg.isDark;
  useEffect(() => {
    try {
      const saved = localStorage.getItem("mavis.studio-style") ?? localStorage.getItem("mavis.studio-theme");
      if (saved) setStudioStyle(resolveStudioStyle(saved));
      const savedNodeTags = localStorage.getItem("mavis.studio.show-node-tags");
      if (savedNodeTags === "0" || savedNodeTags === "false") setShowNodeTags(false);
      const savedEdgeTags = localStorage.getItem("mavis.studio.show-edge-tags");
      if (savedEdgeTags === "0" || savedEdgeTags === "false") setShowEdgeTags(false);
    } catch {
      // ignore storage restrictions
    }
  }, []);
  const setStylePersisted = (next: StudioStyleId) => {
    setStudioStyle(next);
    try {
      localStorage.setItem("mavis.studio-style", next);
    } catch {
      // ignore storage restrictions
    }
  };
  const toggleNodeTagsPersisted = () => {
    setShowNodeTags((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("mavis.studio.show-node-tags", next ? "1" : "0");
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };
  const toggleEdgeTagsPersisted = () => {
    setShowEdgeTags((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("mavis.studio.show-edge-tags", next ? "1" : "0");
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };
  const [showLeft, setShowLeft] = useState(false);
  const [showRight, setShowRight] = useState(() => Boolean(authoring));
  const [rightCardMode, setRightCardMode] = useState<"service" | "diagnostics">("service");
  const [missionCollapsed, setMissionCollapsed] = useState(false);
  const [missionHidden, setMissionHidden] = useState(() => Boolean(authoring));
  const [telemetryPopoverOpen, setTelemetryPopoverOpen] = useState(false);
  const [stylePopoverOpen, setStylePopoverOpen] = useState(false);
  const [settingsPopoverOpen, setSettingsPopoverOpen] = useState(false);
  const [verifiedModalOpen, setVerifiedModalOpen] = useState(false);
  const prevFinishSuccessRef = useRef(false);
  useEffect(() => {
    if (finish.isSuccess && !prevFinishSuccessRef.current) {
      setVerifiedModalOpen(true);
    }
    prevFinishSuccessRef.current = finish.isSuccess;
  }, [finish.isSuccess]);
  // Poll every 2.5s while sealing modal is open without aborting an in-flight /studio/state request.
  const refetchStudioState = state.refetch;
  useEffect(() => {
    if (!verifiedModalOpen || !activeSessionId) return;
    const status = (data.executionStatus ?? "").toUpperCase();
    const done =
      (status === "COMPLETED" && Boolean(data.receiptDigest)) ||
      status === "FAILED" ||
      status === "CANCELLED" ||
      status === "TIMED_OUT" ||
      status === "TIMEDOUT" ||
      status === "TIMEOUT";
    if (done) return;
    void refetchStudioState({ cancelRefetch: false });
    const id = window.setInterval(() => {
      void refetchStudioState({ cancelRefetch: false });
    }, 2500);
    return () => window.clearInterval(id);
  }, [verifiedModalOpen, activeSessionId, data.executionStatus, data.receiptDigest, refetchStudioState]);
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(() => (authoring ? 440 : 360));
  const [rightHeight, setRightHeight] = useState<number | null>(null);
  const [rightOffset, setRightOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [missionWidth, setMissionWidth] = useState(316);
  const [missionHeight, setMissionHeight] = useState<number | null>(null);
  const [missionOffset, setMissionOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [frontPanel, setFrontPanel] = useState<"right" | "mission">("right");
  const [bottomHeight, setBottomHeight] = useState(256);
  const [bottomCollapsed, setBottomCollapsed] = useState(true);
  useEffect(() => {
    // Reclaim 3D canvas height whenever the bottom drawer opens.
    if (!bottomCollapsed) setMissionCollapsed(true);
  }, [bottomCollapsed]);
  useEffect(() => {
    const onExternalTourStep = (event: Event) => {
      const stepId = (event as CustomEvent<{ stepId?: string | null }>).detail?.stepId ?? null;
      setTelemetryPopoverOpen(false);
      setStylePopoverOpen(false);
      setSettingsPopoverOpen(false);
      if (stepId === "studio-author-builder" || stepId === "studio-inspector") {
        setRightCardMode("service");
        setShowRight(true);
      } else if (stepId === "studio-mission") {
        setMissionHidden(false);
        setMissionCollapsed(false);
      } else if (stepId === "studio-dock") {
        setBottomCollapsed(true);
      }
    };
    window.addEventListener("mavis:studio-tour-step", onExternalTourStep);
    return () => window.removeEventListener("mavis:studio-tour-step", onExternalTourStep);
  }, []);
  const leftAsideRef = useRef<HTMLElement>(null);
  const bottomDrawerRef = useRef<HTMLDivElement>(null);
  const rightCardRef = useRef<HTMLElement>(null);
  const rightCardContentRef = useRef<HTMLDivElement>(null);
  const missionCardRef = useRef<HTMLDivElement>(null);
  const missionCardContentRef = useRef<HTMLDivElement>(null);
  const rightBaseWidth = authoring ? 440 : 360;
  const missionBaseWidth = 316;
  const rightPanelZoom = computeStudioPanelZoom({
    width: rightWidth,
    height: rightHeight,
    baseWidth: rightBaseWidth,
    baseHeight: 500,
    minContentWidth: authoring ? 340 : 300,
    maxZoom: 1.6,
  });
  const missionPanelZoom = computeStudioPanelZoom({
    width: missionWidth,
    height: missionCollapsed ? null : missionHeight,
    baseWidth: missionBaseWidth,
    baseHeight: 260,
    minContentWidth: 250,
    maxZoom: 1.45,
  });
  type ResizeAxis =
    | "left"
    | "right"
    | "right-height"
    | "right-corner"
    | "mission-width"
    | "mission-height"
    | "mission-corner"
    | "bottom";
  const [resizingAxis, setResizingAxis] = useState<ResizeAxis | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [expanded, setExpanded] = useState(false);
  const dockExpanded = !bottomCollapsed && bottomHeight >= 320;
  const [freshnessNow, setFreshnessNow] = useState(0);
  const isLiveRunning = !isPreviewMode && data.executionStatus === "RUNNING";
  useEffect(() => {
    if (!isLiveRunning) return;
    setFreshnessNow(Date.now());
    const timer = window.setInterval(() => setFreshnessNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [isLiveRunning, data.telemetryReceivedAt, data.telemetry?.observedAt]);
  const lastTelemetryMs = Date.parse(
    data.telemetryReceivedAt ?? data.telemetry?.observedAt ?? "",
  );
  const telemetryStale =
    isLiveRunning &&
    Number.isFinite(lastTelemetryMs) &&
    freshnessNow - lastTelemetryMs > 10_000;

  useEffect(
    () => () => {
      resizeCleanupRef.current?.();
    },
    [],
  );

  function startResize(
    axis: ResizeAxis,
    startEvent: ReactPointerEvent<HTMLDivElement>,
  ) {
    if (startEvent.button !== 0) return;
    startEvent.preventDefault();
    startEvent.stopPropagation();
    resizeCleanupRef.current?.();
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const captureTarget = startEvent.currentTarget;
    const pointerId = startEvent.pointerId;
    try {
      captureTarget.setPointerCapture?.(pointerId);
    } catch {
      // ignore synthetic events without active pointerId
    }
    const initialLeft = showLeft ? leftWidth : 0;
    const initialRight = rightCardRef.current?.getBoundingClientRect().width ?? rightWidth;
    const initialRightHeight = rightCardRef.current?.getBoundingClientRect().height ?? rightHeight ?? 480;
    const initialMissionWidth = missionCardRef.current?.getBoundingClientRect().width ?? missionWidth;
    const initialMissionHeight = missionCardRef.current?.getBoundingClientRect().height ?? missionHeight ?? 240;
    const initialBottom = bottomCollapsed ? 36 : bottomHeight;

    setResizingAxis((prev) => (prev === axis ? prev : axis));
    document.body.style.userSelect = "none";
    if (graphRef.current) graphRef.current.style.pointerEvents = "none";
    const resizedCard =
      axis === "right" || axis === "right-height" || axis === "right-corner"
        ? rightCardRef.current
        : axis === "mission-width" || axis === "mission-height" || axis === "mission-corner"
          ? missionCardRef.current
          : null;
    if (resizedCard) resizedCard.style.backdropFilter = "none";
    document.body.style.cursor =
      axis === "bottom" || axis === "right-height" || axis === "mission-height"
        ? "row-resize"
        : axis === "right-corner"
          ? "nesw-resize"
          : axis === "mission-corner"
            ? "nwse-resize"
            : "col-resize";

    let rafId = 0;
    let pendingMove: PointerEvent | null = null;
    let nextLeftWidth = leftWidth;
    let nextShowLeft = showLeft;
    let nextRightWidth = initialRight;
    let nextRightHeight: number | null = rightHeight;
    let nextMissionWidth = initialMissionWidth;
    let nextMissionHeight: number | null = missionHeight;
    let nextBottomHeight = bottomHeight;
    let nextBottomCollapsed = bottomCollapsed;
    let didMove = false;

    const applyFrame = () => {
      rafId = 0;
      const moveEvent = pendingMove;
      if (!moveEvent) return;
      pendingMove = null;
      didMove = true;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const maxCardW = Math.max(360, Math.min(820, window.innerWidth - 96));
      const maxCardH = Math.max(260, window.innerHeight - 104);
      const missionStageH =
        (missionCardRef.current?.offsetParent as HTMLElement | null)?.clientHeight ?? window.innerHeight;
      const missionTopPx = Math.max(16, 16 + missionOffset.y);
      const missionBottomClearance = Math.max(bottomCollapsed ? 76 : 16, 112);
      const maxMissionH = Math.max(200, Math.min(maxCardH, missionStageH - missionTopPx - missionBottomClearance));
      const applyLiveZoom = (el: HTMLDivElement | null, z: number) => {
        if (el) (el.style as CSSStyleDeclaration & { zoom?: string }).zoom = String(z);
      };

      if (axis === "left") {
        const raw = initialLeft + dx;
        if (raw < 90) {
          nextShowLeft = false;
        } else {
          nextShowLeft = true;
          nextLeftWidth = Math.max(180, Math.min(560, Math.round(raw)));
          if (leftAsideRef.current) leftAsideRef.current.style.width = `${nextLeftWidth}px`;
        }
      } else if (axis === "right" || axis === "right-corner") {
        nextRightWidth = Math.max(260, Math.min(maxCardW, Math.round(initialRight - dx)));
        if (rightCardRef.current) rightCardRef.current.style.width = `${nextRightWidth}px`;
        if (axis === "right-corner") {
          nextRightHeight = Math.max(220, Math.min(maxCardH, Math.round(initialRightHeight + dy)));
          if (rightCardRef.current) rightCardRef.current.style.height = `${nextRightHeight}px`;
        }
        applyLiveZoom(
          rightCardContentRef.current,
          computeStudioPanelZoom({
            width: nextRightWidth,
            height: nextRightHeight,
            baseWidth: rightBaseWidth,
            baseHeight: 500,
            minContentWidth: authoring ? 340 : 300,
            maxZoom: 1.6,
          }),
        );
      } else if (axis === "right-height") {
        nextRightHeight = Math.max(220, Math.min(maxCardH, Math.round(initialRightHeight + dy)));
        if (rightCardRef.current) rightCardRef.current.style.height = `${nextRightHeight}px`;
        applyLiveZoom(
          rightCardContentRef.current,
          computeStudioPanelZoom({
            width: nextRightWidth,
            height: nextRightHeight,
            baseWidth: rightBaseWidth,
            baseHeight: 500,
            minContentWidth: authoring ? 340 : 300,
            maxZoom: 1.6,
          }),
        );
      } else if (axis === "mission-width" || axis === "mission-corner") {
        nextMissionWidth = Math.max(210, Math.min(Math.min(560, maxCardW), Math.round(initialMissionWidth + dx)));
        if (missionCardRef.current) missionCardRef.current.style.width = `${nextMissionWidth}px`;
        if (axis === "mission-corner") {
          nextMissionHeight = Math.max(140, Math.min(maxMissionH, Math.round(initialMissionHeight + dy)));
          if (missionCardRef.current) missionCardRef.current.style.height = `${nextMissionHeight}px`;
        }
        applyLiveZoom(
          missionCardContentRef.current,
          computeStudioPanelZoom({
            width: nextMissionWidth,
            height: nextMissionHeight,
            baseWidth: missionBaseWidth,
            baseHeight: 260,
            minContentWidth: 250,
            maxZoom: 1.45,
          }),
        );
      } else if (axis === "mission-height") {
        nextMissionHeight = Math.max(140, Math.min(maxMissionH, Math.round(initialMissionHeight + dy)));
        if (missionCardRef.current) missionCardRef.current.style.height = `${nextMissionHeight}px`;
        applyLiveZoom(
          missionCardContentRef.current,
          computeStudioPanelZoom({
            width: nextMissionWidth,
            height: nextMissionHeight,
            baseWidth: missionBaseWidth,
            baseHeight: 260,
            minContentWidth: 250,
            maxZoom: 1.45,
          }),
        );
      } else {
        const raw = initialBottom - dy;
        const maxBottom = Math.max(540, Math.round(window.innerHeight * 0.78));
        if (raw < 72) {
          nextBottomCollapsed = true;
        } else {
          nextBottomCollapsed = false;
          nextBottomHeight = Math.max(100, Math.min(maxBottom, Math.round(raw)));
          if (bottomDrawerRef.current) bottomDrawerRef.current.style.height = `${nextBottomHeight}px`;
          if (rightCardRef.current) {
            const topPx = Math.max(16, 16 + rightOffset.y);
            rightCardRef.current.style.maxHeight = `calc(100% - ${topPx + nextBottomHeight + 24}px)`;
          }
        }
      }
    };

    function onPointerMove(moveEvent: PointerEvent) {
      pendingMove = moveEvent;
      if (!rafId) rafId = requestAnimationFrame(applyFrame);
    }

    function cleanup() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (pendingMove) applyFrame();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      try {
        captureTarget.releasePointerCapture?.(pointerId);
      } catch {
        // ignore if already released
      }
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      if (graphRef.current) graphRef.current.style.pointerEvents = "";
      if (resizedCard) resizedCard.style.backdropFilter = "";
      if (didMove) {
        if (axis === "left") {
          setShowLeft(nextShowLeft);
          if (nextShowLeft) setLeftWidth(nextLeftWidth);
        } else if (axis === "right" || axis === "right-corner") {
          setRightWidth(nextRightWidth);
          if (axis === "right-corner" && nextRightHeight != null) setRightHeight(nextRightHeight);
        } else if (axis === "right-height" && nextRightHeight != null) {
          setRightHeight(nextRightHeight);
        } else if (axis === "mission-width" || axis === "mission-corner") {
          setMissionWidth(nextMissionWidth);
          if (axis === "mission-corner" && nextMissionHeight != null) {
            setMissionCollapsed(false);
            setMissionHeight(nextMissionHeight);
          }
        } else if (axis === "mission-height" && nextMissionHeight != null) {
          setMissionCollapsed(false);
          setMissionHeight(nextMissionHeight);
        } else if (axis === "bottom") {
          setBottomCollapsed(nextBottomCollapsed);
          if (!nextBottomCollapsed) setBottomHeight(nextBottomHeight);
        }
      }
      setResizingAxis(null);
      resizeCleanupRef.current = null;
    }

    resizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }

  function startPanelDrag(
    panel: "right" | "mission",
    startEvent: ReactPointerEvent<HTMLDivElement>,
  ) {
    if (startEvent.button !== 0) return;
    if ((startEvent.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    startEvent.preventDefault();
    startEvent.stopPropagation();
    resizeCleanupRef.current?.();
    setFrontPanel(panel);

    const card = panel === "right" ? rightCardRef.current : missionCardRef.current;
    const cardRect = card?.getBoundingClientRect();
    const parentRect = (card?.offsetParent as HTMLElement | null)?.getBoundingClientRect();
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const captureTarget = startEvent.currentTarget;
    const pointerId = startEvent.pointerId;
    try {
      captureTarget.setPointerCapture?.(pointerId);
    } catch {
      // ignore synthetic events without active pointerId
    }
    const initial = panel === "right" ? rightOffset : missionOffset;
    const pw = parentRect?.width ?? window.innerWidth;
    const ph = parentRect?.height ?? window.innerHeight;
    const cw = cardRect?.width ?? (panel === "right" ? rightWidth : missionWidth);

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    // Pause WebGL pointer raycasts & backdrop-blur readbacks while dragging over 3D canvas.
    if (graphRef.current) graphRef.current.style.pointerEvents = "none";
    if (card) {
      card.style.willChange = "transform";
      card.style.backdropFilter = "none";
    }

    let rafId = 0;
    let pendingMove: PointerEvent | null = null;
    let latestOffset = initial;
    let didMove = false;

    const applyFrame = () => {
      rafId = 0;
      const moveEvent = pendingMove;
      if (!moveEvent) return;
      pendingMove = null;
      didMove = true;
      const nextX = initial.x + (moveEvent.clientX - startX);
      const nextY = initial.y + (moveEvent.clientY - startY);
      const minY = -8;
      const bottomReserved = bottomCollapsed ? 76 : Math.min(Math.max(120, ph - 120), bottomHeight + 24);
      const maxY = Math.max(-8, ph - bottomReserved - 80);
      const clampedY = Math.max(minY, Math.min(maxY, Math.round(nextY)));
      const clampedX =
        panel === "right"
          ? Math.max(16 - Math.max(8, pw - cw - 8), Math.min(8, Math.round(nextX)))
          : Math.max(-62, Math.min(Math.max(-62, pw - cw - 78), Math.round(nextX)));
      latestOffset = { x: clampedX, y: clampedY };
      if (card) {
        // GPU-composited drag: 0 React re-renders per pixel while dragging floating panels.
        card.style.transform = `translate3d(${clampedX - initial.x}px, ${clampedY - initial.y}px, 0)`;
      }
    };

    function onPointerMove(moveEvent: PointerEvent) {
      pendingMove = moveEvent;
      if (!rafId) rafId = requestAnimationFrame(applyFrame);
    }

    function cleanup() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (pendingMove) applyFrame();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      try {
        captureTarget.releasePointerCapture?.(pointerId);
      } catch {
        // ignore if already released
      }
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      if (graphRef.current) graphRef.current.style.pointerEvents = "";
      if (card) {
        card.style.transform = "";
        card.style.willChange = "";
        card.style.backdropFilter = "";
      }
      if (didMove) {
        if (panel === "right") setRightOffset(latestOffset);
        else setMissionOffset(latestOffset);
      }
      resizeCleanupRef.current = null;
    }

    resizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }
  const [setupPanel, setSetupPanel] = useState<StudioSetupPanel>(() =>
    authoring ? "presets" : "service",
  );
  const [builderStep, setBuilderStep] = useState<"goal" | "canvas" | "review">("goal");
  const [endpointMenuOpen, setEndpointMenuOpen] = useState(false);
  const [probeApisExpanded, setProbeApisExpanded] = useState(false);
  const endpointDropdownRef = useRef<HTMLDivElement>(null);
  const [missionDraft, setMissionDraft] = useState(authoring?.instructions ?? "");
  const missionTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const missionManuallyEditedRef = useRef(false);
  const lastSetupFingerprintRef = useRef<string | null>(null);
  const previousManualMissionRef = useRef<string | null>(null);
  const [missionSyncState, setMissionSyncState] = useState<"auto" | "manual" | "updated">("auto");
  useEffect(() => {
    if (builderStep !== "review") return;
    const el = missionTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight + 2, 120), 340)}px`;
  }, [missionDraft, builderStep]);
  const [baselineDraft, setBaselineDraft] = useState(authoring?.baselinePath ?? "/health");
  const [baselinePathsDraft, setBaselinePathsDraft] = useState<string[]>(() =>
    authoring?.baselinePaths?.length
      ? [...authoring.baselinePaths]
      : [authoring?.baselinePath ?? "/health"],
  );
  const [initialLoadRpsDraft, setInitialLoadRpsDraft] = useState<number | null>(
    authoring?.initialLoadRps ?? null,
  );
  const rpsManuallySetRef = useRef(false);
  const prevScaleExtraPodsRef = useRef<number | null>(null);
  const [predictionModeDraft, setPredictionModeDraft] = useState<PredictionMode>(
    authoring?.predictionMode ?? "BLAST_RADIUS",
  );
  const [maxActionsDraft, setMaxActionsDraft] = useState<number | null>(
    authoring?.maxActions ?? null,
  );
  const [maxExtraReplicasDraft, setMaxExtraReplicasDraft] = useState<number | null>(
    authoring?.maxExtraReplicas ?? null,
  );
  const [rulesDraft, setRulesDraft] = useState<DeclarativeRuleInput[]>(() =>
    authoring?.declarativeRules?.length ? [...authoring.declarativeRules] : [],
  );
  const [p95ValidationError, setP95ValidationError] = useState<LocalizedMessage | null>(null);
  const [customCpuDraft, setCustomCpuDraft] = useState("");
  const [customMaxActionsDraft, setCustomMaxActionsDraft] = useState("");
  const [customQuotaDraft, setCustomQuotaDraft] = useState("");
  useEffect(() => {
    setCustomCpuDraft("");
  }, [studio.service]);
  const [maxErrDraft, setMaxErrDraft] = useState(authoring?.maxErrorRatePercent ?? "0");
  const [maxP95Draft, setMaxP95Draft] = useState(authoring?.maxP95Ms ?? "");
  const [minImpactF1Draft, setMinImpactF1Draft] = useState(authoring?.minImpactF1 ?? "0.7");
  const [predictionRequiredDraft, setPredictionRequiredDraft] = useState(
    authoring?.predictionRequired === true,
  );
  const [blindModeDraft, setBlindModeDraft] = useState(authoring?.blindMode === true);
  const [allowedActionsDraft, setAllowedActionsDraft] = useState<string[]>(() =>
    authoring?.allowedActions?.length
      ? [...authoring.allowedActions]
      : ["START", "STOP", "SCALE", "PAUSE", "RESUME", "THROTTLE_CPU", "SET_LOAD", "CONNECT", "DISCONNECT"],
  );
  const [replicaSvcDraft, setReplicaSvcDraft] = useState(authoring?.replicaService ?? "");
  const [replicaCountDraft, setReplicaCountDraft] = useState(authoring?.replicaCount ?? "");
  const [minReplicasDraft, setMinReplicasDraft] = useState<Array<{ service: string; count: number }>>(() => {
    if (authoring?.minReplicas?.length) {
      return authoring.minReplicas
        .filter((item) => item.service && item.count >= 2)
        .map((item) => ({ service: item.service, count: item.count }));
    }
    return authoring?.replicaService && Number(authoring.replicaCount) >= 2
      ? [{ service: authoring.replicaService, count: Number(authoring.replicaCount) }]
      : [];
  });
  const [selectedAuthorWire, setSelectedAuthorWire] = useState<{ from: string; to: string } | null>(
    null,
  );

  // Runtime replay recording (step-by-step timeline + optional canvas video proof)
  const evidenceScopeId = activeSessionId || (projectId ? `preview:${projectId}` : "preview");
  const [liveReplays, setLiveReplays] = useState<LiveRuntimeReplay[]>([]);
  const [recordingSteps, setRecordingSteps] = useState(0);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micEnabled, setMicEnabled] = useState(false);
  const [recordingStarting, setRecordingStarting] = useState(false);
  const [savingReplay, setSavingReplay] = useState(false);
  const queryClient = useQueryClient();
  const [smartAutoFocus, setSmartAutoFocus] = useState(true);
  const [smartIncludeStats, setSmartIncludeStats] = useState(true);
  const [replayError, setReplayError] = useState<unknown>(null);
  const replayCaptureRef = useRef<{
    started: number;
    frames: EvidenceFrame[];
    lastActionCount: number;
    lastObservedAt: string;
    firstObservedAt: string;
    firstFrameId: string;
  } | null>(null);
  const videoRecorderRef = useRef<ReturnType<typeof startStudioRecording> | null>(null);
  const recordingSessionRef = useRef<string | null>(null);
  const startingRecordingRef = useRef(false);
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

  useEffect(() => {
    let active = true;
    void loadStudioEvidence<LiveRuntimeReplay>()
      .then((items) => {
        if (!active) return;
        setLiveReplays(
          items
            .filter(
              (item) =>
                item &&
                (item.kind === "LIVE_REPLAY" || item.kind === "LIVE_SCREENSHOT") &&
                (item.sessionId === evidenceScopeId || (!activeSessionId && !item.sessionId)),
            )
            .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [activeSessionId, evidenceScopeId]);

  const savingReplayRef = useRef(false);
  // The 20s timer is created once when recording starts. A ref keeps it on the latest data/explanation closure.
  const stopAndSaveLiveReplayRef = useRef<() => Promise<void>>(async () => {});
  const beginLiveReplayRecordingRef = useRef<(audioTrack?: MediaStreamTrack) => void>(() => {});
  useEffect(() => {
    if (!recordingSteps) return;
    const started = replayCaptureRef.current?.started ?? performance.now();
    const timer = window.setInterval(() => {
      const activeMs = videoRecorderRef.current?.elapsedMs?.() ?? Math.max(0, performance.now() - started);
      const secs = Math.floor(activeMs / 1000);
      setRecordingSeconds(secs);
      // Auto-stop after 20s of ACTIVE recording; do not count time auto-paused in a hidden tab.
      if (secs >= 20 && !savingReplayRef.current) {
        void stopAndSaveLiveReplayRef.current();
      }
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingSteps > 0]);

  useEffect(() => {
    if (!recordingSteps) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [recordingSteps]);

  // Save whatever is available when a server-side timeout/auto-finish ends the session.
  // A session switch is different: never pair old frames with the new session's upload API.
  useEffect(() => {
    if (!recordingSteps) return;
    if (recordingSessionRef.current && recordingSessionRef.current !== activeSessionId) {
      const recorder = videoRecorderRef.current;
      videoRecorderRef.current = null;
      replayCaptureRef.current = null;
      recordingSessionRef.current = null;
      void recorder?.stop().catch(() => undefined);
      setRecordingSteps(0);
      setRecordingSeconds(0);
      setReplayError({
        en: "Recording stopped because the Studio session changed.",
        vi: "Đã dừng ghi hình vì phiên Studio thay đổi.",
      });
      return;
    }
    if (data.executionStatus !== "RUNNING" || data.finishRequested) {
      void stopAndSaveLiveReplayRef.current();
    }
  }, [recordingSteps, data.executionStatus, data.finishRequested, activeSessionId]);

  useEffect(
    () => () => {
      if (replayCaptureRef.current) {
        // SPA route changes unmount this component but keep the app/API alive; save like a normal stop.
        void stopAndSaveLiveReplayRef.current();
      } else {
        void videoRecorderRef.current?.stop().catch(() => undefined);
      }
    },
    [],
  );

  const authoringBaselinePathsKey = authoring?.baselinePaths?.join(",") ?? "";
  const authoringRulesKey = authoring?.declarativeRules ? JSON.stringify(authoring.declarativeRules) : "";
  const authoringAllowedActionsKey = authoring?.allowedActions?.join(",") ?? "";
  const authoringMinReplicasKey = (
    authoring?.minReplicas?.length
      ? authoring.minReplicas.filter((item) => item.service && item.count >= 2)
      : authoring?.replicaService && Number(authoring.replicaCount) >= 2
        ? [{ service: authoring.replicaService, count: Number(authoring.replicaCount) }]
        : []
  )
    .map((item) => `${item.service}:${item.count}`)
    .join(",");
  const hydratedInstructionsRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authoring) return;
    if (hydratedInstructionsRef.current !== authoring.instructions) {
      const wasInitialHydration = hydratedInstructionsRef.current === null;
      hydratedInstructionsRef.current = authoring.instructions;
      if (wasInitialHydration || missionDraft.trim() !== authoring.instructions.trim()) {
        if (!wasInitialHydration && missionManuallyEditedRef.current && missionDraft.trim()) {
          previousManualMissionRef.current = missionDraft;
          setMissionSyncState("updated");
        } else {
          previousManualMissionRef.current = null;
          setMissionSyncState("auto");
        }
        missionManuallyEditedRef.current = false;
        setMissionDraft(authoring.instructions);
      }
    }
    setBaselineDraft(authoring.baselinePath);
    setBaselinePathsDraft(
      authoring.baselinePaths?.length
        ? [...authoring.baselinePaths]
        : [authoring.baselinePath || "/health"],
    );
    setInitialLoadRpsDraft(authoring.initialLoadRps ?? null);
    setPredictionModeDraft(authoring.predictionMode ?? "BLAST_RADIUS");
    setMaxActionsDraft(authoring.maxActions ?? null);
    setMaxExtraReplicasDraft(authoring.maxExtraReplicas ?? null);
    setRulesDraft(authoring.declarativeRules?.length ? [...authoring.declarativeRules] : []);
    setP95ValidationError(null);
    setMaxErrDraft(authoring.maxErrorRatePercent);
    setMaxP95Draft(authoring.maxP95Ms ?? "");
    setMinImpactF1Draft(authoring.minImpactF1 ?? "0.7");
    setPredictionRequiredDraft(authoring.predictionRequired === true);
    setBlindModeDraft(authoring.blindMode === true);
    if (authoring.allowedActions?.length) {
      setAllowedActionsDraft([...authoring.allowedActions]);
    }
    const hydratedReplicas = authoring.minReplicas?.length
      ? authoring.minReplicas
          .filter((item) => item.service && item.count >= 2)
          .map((item) => ({ service: item.service, count: item.count }))
      : authoring.replicaService && Number(authoring.replicaCount) >= 2
        ? [{ service: authoring.replicaService, count: Number(authoring.replicaCount) }]
        : [];
    setMinReplicasDraft(hydratedReplicas);
    setReplicaSvcDraft((prev) =>
      prev && hydratedReplicas.some((item) => item.service === prev)
        ? prev
        : (hydratedReplicas[0]?.service ?? authoring.replicaService),
    );
    setReplicaCountDraft(hydratedReplicas[0] ? String(hydratedReplicas[0].count) : authoring.replicaCount);
  }, [
    authoring?.instructions,
    authoring?.baselinePath,
    authoringBaselinePathsKey,
    authoring?.initialLoadRps,
    authoring?.predictionMode,
    authoring?.blindMode,
    authoring?.maxActions,
    authoring?.maxExtraReplicas,
    authoringRulesKey,
    authoring?.maxErrorRatePercent,
    authoring?.maxP95Ms,
    authoring?.minImpactF1,
    authoring?.predictionRequired,
    authoringAllowedActionsKey,
    authoringMinReplicasKey,
    authoring?.replicaService,
    authoring?.replicaCount,
  ]);

  useEffect(() => {
    if (!expanded && !settingsPopoverOpen && !stylePopoverOpen && !telemetryPopoverOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (settingsPopoverOpen || stylePopoverOpen || telemetryPopoverOpen) {
        setSettingsPopoverOpen(false);
        setStylePopoverOpen(false);
        setTelemetryPopoverOpen(false);
      } else if (expanded) {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, settingsPopoverOpen, stylePopoverOpen, telemetryPopoverOpen]);

  // Re-clamp floating Mission & Inspector cards on viewport resize / drawer expand so headers stay reachable.
  useEffect(() => {
    const reclamp = () => {
      const stageEl = graphRef.current?.parentElement;
      const pw = stageEl?.clientWidth ?? window.innerWidth;
      const ph = stageEl?.clientHeight ?? window.innerHeight;
      const bottomReserved = bottomCollapsed ? 76 : Math.min(Math.max(120, ph - 120), bottomHeight + 24);
      const maxY = Math.max(-8, ph - bottomReserved - 80);
      setRightOffset((prev) => {
        const minX = 16 - Math.max(8, pw - rightWidth - 8);
        const cx = Math.max(minX, Math.min(8, prev.x));
        const cy = Math.max(-8, Math.min(maxY, prev.y));
        return cx === prev.x && cy === prev.y ? prev : { x: cx, y: cy };
      });
      setMissionOffset((prev) => {
        const maxX = Math.max(-62, pw - missionWidth - 78);
        const cx = Math.max(-62, Math.min(maxX, prev.x));
        const cy = Math.max(-8, Math.min(maxY, prev.y));
        return cx === prev.x && cy === prev.y ? prev : { x: cx, y: cy };
      });
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [bottomCollapsed, bottomHeight, rightWidth, missionWidth, showLeft, leftWidth]);

  const confirmedActions = data.actions.filter((item) => item.status === "CONFIRMED" && item.result);
  const firstConfirmed = confirmedActions[0];
  const lastConfirmed = confirmedActions[confirmedActions.length - 1];
  const totalRunningReplicas = data.services.reduce(
    (sum, service) => sum + (runningFor(data, service) ?? 0),
    0,
  );
  const mutationError =
    (actionError ? getLocalizedErrorMessage(actionError, locale) : null) ??
    (finish.error ? getLocalizedErrorMessage(finish.error, locale) : null) ??
    (cancel.error ? getLocalizedErrorMessage(cancel.error, locale) : null) ??
    (capture.error ? getLocalizedErrorMessage(capture.error, locale) : null) ??
    (downloadError ? getLocalizedErrorMessage(downloadError, locale) : null) ??
    authoring?.error ??
    null;

  const blocks = useMemo(
    () =>
      data.topology?.blocks ??
      data.services.map((service) => ({
        service,
        label: service,
        canScale: false,
        initiallyStopped: false,
      })),
    [data.topology?.blocks, data.services],
  );
  const nodeNames = useMemo(
    () => Object.fromEntries(blocks.map((block) => [block.service, block.label])),
    [blocks],
  );
  const configuredEdges = useMemo(
    () =>
      data.topology?.connections.flatMap((link) => {
        const running = runningFor(data, link.controllerService) ?? 0;
        return running > 0
          ? [
              {
                from: link.from,
                to: link.to,
                id: link.controllerService,
                protocol: link.protocol,
                active: true,
              },
            ]
          : [];
      }),
    [data],
  );
  const canScaleFor = (service: string) =>
    data.topology
      ? data.topology.blocks.find((block) => block.service === service)?.canScale === true
      : true;

  function connect(from: string, to: string) {
    const link = data.topology?.connections.find((item) => item.from === from && item.to === to);
    if (!link) return;
    if (isPreviewMode && authoring) {
      if (authoring.initialStoppedControllers.includes(link.controllerService)) {
        authoring.onToggleInitialStopped(link.controllerService, true);
      }
      return;
    }
    const running = runningFor(data, link.controllerService);
    if (running === 0) void send("START", link.controllerService);
  }

  function disconnect(from: string, to: string) {
    const link = data.topology?.connections.find((item) => item.from === from && item.to === to);
    if (!link) return;
    if (isPreviewMode && authoring) {
      if (!authoring.initialStoppedControllers.includes(link.controllerService)) {
        authoring.onToggleInitialStopped(link.controllerService, true);
      }
      return;
    }
    if ((runningFor(data, link.controllerService) ?? 0) > 0)
      void send("STOP", link.controllerService);
  }

  function quickAction(command: StudioQuickAction) {
    if (isPreviewMode && authoring) {
      if (command.action === "STOP" || command.action === "START") {
        const isStopped = authoring.initialStoppedServices.includes(command.service);
        if ((command.action === "STOP" && !isStopped) || (command.action === "START" && isStopped)) {
          authoring.onToggleInitialStopped(command.service, false);
        }
        return;
      }
      if (command.action === "SCALE" && command.replicas && command.replicas >= 1 && command.replicas <= 3) {
        authoring.onSetReplicaTarget?.(command.service, command.replicas);
      }
      return;
    }
    if (command.action === "SCALE") {
      if (!canScaleFor(command.service)) return;
      if (command.replicas === undefined || command.replicas < 1 || command.replicas > 3) return;
    }
    void send(command.action, command.service, command.replicas);
  }

  async function dispatchCommand(
    actionType: StudioQuickAction["action"] | "PAUSE" | "RESUME",
    serviceName: string,
    replicas?: number,
  ) {
    if (isPreviewMode && authoring) {
      if (actionType === "PAUSE" || actionType === "RESUME") {
        quickAction({
          action: actionType === "PAUSE" ? "STOP" : "START",
          service: serviceName,
        });
        return;
      }
      quickAction({
        action: actionType,
        service: serviceName,
        ...(replicas !== undefined ? { replicas } : {}),
      });
      return;
    }
    await send(actionType, serviceName, replicas);
  }

  const runtimeFlows = useMemo(() => summarizeRuntimeFlows(data), [data]);
  const blindSnapshotActive = Boolean(
    !authoring &&
      !isPreviewMode &&
      data.executionStatus === "RUNNING" &&
      !(data.prediction?.predictedServices?.length) &&
      !data.actions.some((a) => a.status === "CONFIRMED") &&
      ((data.exerciseCriteria as { predictionRequired?: boolean } | null | undefined)?.predictionRequired ||
        missionCard?.predictionRequired) &&
      ((data.exerciseCriteria as { blindMode?: boolean } | null | undefined)?.blindMode ||
        missionCard?.blindMode ||
        String(
          (data.exerciseCriteria as { predictionMode?: string } | null | undefined)?.predictionMode ??
            missionCard?.predictionMode ??
            "",
        ).toUpperCase() === "ROOT_CAUSE"),
  );
  const smartSnapshotPlan = useMemo(
    () =>
      buildSmartSnapshotPlan(data, {
        locale: locale === "en" ? "en" : "vi",
        includeAutoCheck: Boolean(authoring),
        blindActive: blindSnapshotActive,
        selectedService: canvasSelected || null,
        authoringExerciseType: authoring?.exerciseType ?? null,
        authoringTargetService: authoring?.targetChangeAction?.service ?? null,
      }),
    [
      data,
      locale,
      authoring,
      blindSnapshotActive,
      canvasSelected,
      authoring?.exerciseType,
      authoring?.targetChangeAction?.service,
    ],
  );
  const activeSmartOverlay: SmartSnapshotOverlay = useMemo(
    () => ({
      badge: smartSnapshotPlan.badge,
      accentColor: smartSnapshotPlan.accentColor,
      focusSummary: smartSnapshotPlan.focusSummary,
      focusServices: smartSnapshotPlan.focusServices,
      stats: smartSnapshotPlan.stats,
      actionLabel: smartSnapshotPlan.actionLabel,
      imageStats: smartSnapshotPlan.imageStats,
      autoCheckSummary: smartSnapshotPlan.autoCheckSummary,
      provenanceCaveat: smartSnapshotPlan.provenanceCaveat,
      autoFocus: smartAutoFocus,
      includeStats: smartIncludeStats,
    }),
    [smartSnapshotPlan, smartAutoFocus, smartIncludeStats],
  );
  const activeSmartOverlayRef = useRef(activeSmartOverlay);
  activeSmartOverlayRef.current = activeSmartOverlay;

  const captureLiveReplayFrame = useCallback(
    (label: string, elapsedMs = 0): EvidenceFrame | null => {
      const svg = graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]");
      if (!svg) return null;
      const reqCount = Number(lastConfirmed?.result?.metricsAfter?.["requestCount"] ?? 0);
      const errRate = Number(lastConfirmed?.result?.metricsAfter?.["errorRatePercent"] ?? 0);
      const p95 = Number(lastConfirmed?.result?.metricsAfter?.["p95LatencyMs"] ?? NaN);
      const dropped = Number.isFinite(reqCount) && Number.isFinite(errRate)
        ? Math.round((reqCount * errRate) / 100)
        : 0;
      const handled = Math.max(0, Math.round(reqCount) - dropped);
      const nodes = blocks.map((block) => {
        const rep = runningFor(data, block.service) ?? 0;
        const obs = data.telemetry?.services.find((s) => s.service === block.service);
        const stats = summarizeServiceStats(obs?.stats);
        return {
          id: block.service,
          name: block.label || block.service,
          type: "SERVICE_CONTAINER",
          replicas: rep,
          demandRps: handled + dropped,
          capacityRps: rep,
          droppedRps: rep === 0 ? Math.max(1, dropped) : 0,
          p95Ms: Number.isFinite(p95) ? Number(p95.toFixed(1)) : null,
          configuration: {
            status: rep === 0 ? "STOPPED" : "RUNNING",
            cpu: stats.cpu,
            memory: stats.memory,
            canScale: block.canScale,
          },
        };
      });
      const connections = runtimeFlows.map((flow) => ({
        from: flow.from,
        to: flow.to,
        protocol: flow.label,
      }));
      return {
        elapsedMs,
        label,
        svg: serializeStudioGraph(svg, true),
        totals: {
          pods: totalRunningReplicas,
          demandRps: handled + dropped,
          handledRps: handled,
          droppedRps: dropped,
        },
        nodes,
        connections,
      };
    },
    [blocks, data, lastConfirmed, runtimeFlows, totalRunningReplicas],
  );

  // Auto-record a checkpoint frame whenever a confirmed Docker action completes OR new observed trace flows arrive while recording
  useEffect(() => {
    const rec = replayCaptureRef.current;
    if (!rec || rec.frames.length >= 39) return;
    if (confirmedActions.length > rec.lastActionCount) {
      rec.lastActionCount = confirmedActions.length;
      rec.lastObservedAt = data.telemetry?.observedAt ?? rec.lastObservedAt;
      const latest = confirmedActions[confirmedActions.length - 1];
      const label = latest
        ? `${latest.action} ${latest.service}${latest.replicas ? ` → ${latest.replicas}×` : ""}`
        : "Confirmed live action";
      const frame = captureLiveReplayFrame(label, performance.now() - rec.started);
      if (frame) {
        rec.frames.push(frame);
        setRecordingSteps(rec.frames.length);
      }
      return;
    }
    const observedAt = data.telemetry?.observedAt ?? "";
    if (
      observedAt &&
      observedAt !== rec.lastObservedAt &&
      (data.telemetry?.interactions.length ?? 0) > 0
    ) {
      rec.lastObservedAt = observedAt;
      const topFlow = runtimeFlows[0];
      const label = topFlow
        ? `Traffic flow · ${topFlow.from} → ${topFlow.to}${runtimeFlows.length > 1 ? ` (+${runtimeFlows.length - 1})` : ""}`
        : `Telemetry snapshot · ${data.telemetry?.interactions.length ?? 0} traces`;
      const frame = captureLiveReplayFrame(label, performance.now() - rec.started);
      if (frame) {
        rec.frames.push(frame);
        setRecordingSteps(rec.frames.length);
      }
    }
  }, [confirmedActions, data.telemetry?.observedAt, data.telemetry?.interactions.length, runtimeFlows, captureLiveReplayFrame]);

  function beginLiveReplayRecording(audioTrack?: MediaStreamTrack) {
    if (savingReplayRef.current || videoRecorderRef.current) {
      audioTrack?.stop();
      return;
    }
    const frame = captureLiveReplayFrame("Initial live state", 0);
    if (!frame) {
      audioTrack?.stop();
      setReplayError({
        en: "Render the live topology canvas before starting a replay recording.",
        vi: "Hãy mở sơ đồ kiến trúc trực tiếp trước khi quay lại.",
      });
      return;
    }
    const svg = graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]");
    let videoEngineFailed = false;
    if (svg) {
      try {
        const sessionUser = queryClient.getQueryData<Response<"session">>([
          "api",
          "session",
          {},
        ])?.user;
        videoRecorderRef.current = startStudioRecording(svg, {
          watermark: {
            studentName: sessionUser?.name,
            studentEmail: sessionUser?.email,
            snapshotIndex: (data.snapshots?.length ?? 0) + 1,
            sessionId: evidenceScopeId,
            capturedAt: new Date().toISOString(),
          },
          // Read the live overlay every frame so the video header follows actions during the clip.
          getSmartOverlay: () => activeSmartOverlayRef.current,
          ...(audioTrack ? { audioTrack } : {}),
        });
      } catch {
        audioTrack?.stop();
        videoRecorderRef.current = null;
        videoEngineFailed = true;
      }
    } else {
      audioTrack?.stop();
    }
    if (videoEngineFailed) {
      setReplayError({
        en: "3D video recording is unavailable in this browser. A local step-by-step replay will be saved instead.",
        vi: "Trình duyệt này không hỗ trợ ghi video 3D. Một bản phát lại từng bước sẽ được lưu tạm thay thế.",
      });
    }
    setRecordingSeconds(0);
    replayCaptureRef.current = {
      started: performance.now(),
      frames: [frame],
      lastActionCount: confirmedActions.length,
      lastObservedAt: data.telemetry?.observedAt ?? "",
      firstObservedAt: data.telemetry?.observedAt ?? "",
      firstFrameId: data.telemetry?.frameId ?? "",
    };
    recordingSessionRef.current = activeSessionId;
    setRecordingSteps(1);
  }
  // Refresh every render so a mic-permission await always continues with the latest telemetry closure.
  beginLiveReplayRecordingRef.current = beginLiveReplayRecording;

  async function startLiveReplayRecording() {
    if (savingReplayRef.current || videoRecorderRef.current || startingRecordingRef.current) return;
    setReplayError(null);
    const requestedSession = activeSessionIdRef.current;
    if (!graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]")) {
      beginLiveReplayRecordingRef.current();
      return;
    }
    let audioTrack: MediaStreamTrack | undefined;
    if (micEnabled) {
      startingRecordingRef.current = true;
      setRecordingStarting(true);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Microphone capture is unavailable.");
        }
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        audioTrack = micStream.getAudioTracks()[0];
        if (!audioTrack) {
          micStream.getTracks().forEach((track) => track.stop());
          throw new Error("No microphone track was returned.");
        }
      } catch {
        setMicEnabled(false);
        setReplayError({
          en: "Microphone access was unavailable, so this clip will record without audio.",
          vi: "Không truy cập được micro, nên video này sẽ được ghi không có âm thanh.",
        });
      } finally {
        startingRecordingRef.current = false;
        setRecordingStarting(false);
      }
      if (
        activeSessionIdRef.current !== requestedSession ||
        !graphRef.current?.querySelector("svg[data-studio-graph]") ||
        savingReplayRef.current ||
        videoRecorderRef.current
      ) {
        audioTrack?.stop();
        return;
      }
    }
    beginLiveReplayRecordingRef.current(audioTrack);
  }

  async function stopAndSaveLiveReplay() {
    const rec = replayCaptureRef.current;
    if (!rec || savingReplayRef.current) return;
    savingReplayRef.current = true;
    setSavingReplay(true);
    setReplayError(null);
    const recorder = videoRecorderRef.current;
    try {
      const elapsedWall = Math.max(0, performance.now() - rec.started);
      const activeElapsed = recorder?.elapsedMs?.() ?? elapsedWall;
      const finalFrame =
        captureLiveReplayFrame("Final live state", activeElapsed) ?? rec.frames[rec.frames.length - 1]!;
      const frames = [...rec.frames, finalFrame];
      let video: StudioVideoRecordingResult | undefined;
      if (recorder) {
        try {
          video = await recorder.stop();
        } catch {
          video = undefined;
        }
      }
      videoRecorderRef.current = null;
      const videoDurationMs = video?.durationMs ?? activeElapsed;
      const videoNote =
        explanation.trim() ||
        `${smartSnapshotPlan.suggestedNote} · Video ${(videoDurationMs / 1000).toFixed(1)}s`;
      const usableVideo = Boolean(video && video.blob.size > 0);
      let attachedToSession = false;
      let fallbackReason = !isPreviewMode && !usableVideo ? "REPLAY_VIDEO_FAILED_LOCAL_ONLY" : "";
      if (!isPreviewMode && usableVideo && (data.snapshots?.length ?? 0) >= 8) {
        fallbackReason = "REPLAY_SNAPSHOT_LIMIT_LOCAL_ONLY";
      }

      // Attach recorded 3D WebGL video directly as verified Lab evidence so it appears on Submit & Lecturer Grading.
      if (
        !isPreviewMode &&
        data.executionStatus === "RUNNING" &&
        data.telemetry &&
        !waiting &&
        (data.snapshots?.length ?? 0) < 8 &&
        usableVideo &&
        video
      ) {
        const videoData = await blobToDataUrl(video.blob).catch(() => undefined);
        if (videoData && videoData.length <= 4_900_000) {
          const svg = graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]") ?? null;
          const videoLastObservedAt = data.telemetry?.observedAt ?? rec.lastObservedAt;
          const videoLastFrameId = data.telemetry?.frameId ?? "";
          attachedToSession = await captureSnapshot(svg, {
            explanationOverride: videoNote,
            videoData,
            ...(video.posterImageData ? { posterImageData: video.posterImageData } : {}),
            ...(rec.firstObservedAt ? { videoFirstObservedAt: rec.firstObservedAt } : {}),
            ...(videoLastObservedAt ? { videoLastObservedAt } : {}),
            ...(rec.firstFrameId ? { videoFirstFrameId: rec.firstFrameId } : {}),
            ...(videoLastFrameId ? { videoLastFrameId } : {}),
            smartOverlay: activeSmartOverlayRef.current,
          });
          if (!attachedToSession) fallbackReason = "REPLAY_UPLOAD_LOCAL_ONLY";
        } else {
          fallbackReason = videoData ? "REPLAY_TOO_LARGE_LOCAL_ONLY" : "REPLAY_UPLOAD_LOCAL_ONLY";
        }
      }
      if (!isPreviewMode && !attachedToSession && !fallbackReason) {
        fallbackReason = "REPLAY_UPLOAD_LOCAL_ONLY";
      }

      if (!attachedToSession) {
        const digestBytes = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify({ sessionId: evidenceScopeId, frames })),
        );
        const digest =
          "sha256:" +
          Array.from(new Uint8Array(digestBytes), (b) => b.toString(16).padStart(2, "0")).join("");
        const saved: LiveRuntimeReplay = {
          id: crypto.randomUUID(),
          sessionId: evidenceScopeId,
          kind: "LIVE_REPLAY",
          capturedAt: new Date().toISOString(),
          explanation: videoNote,
          digest,
          frame: finalFrame,
          replay: frames,
          ...(video?.posterImageData ? { imageData: video.posterImageData } : {}),
          ...(usableVideo && video
            ? { video: video.blob, durationMs: video.durationMs }
            : { durationMs: Math.round(activeElapsed) }),
        };
        await storeStudioEvidence(saved).catch(() => undefined);
        setLiveReplays((prev) => [saved, ...prev]);
        if (fallbackReason) {
          const msgMap: Record<string, LocalizedMessage> = {
            REPLAY_UPLOAD_LOCAL_ONLY: {
              en: "Could not upload the recorded clip — saved locally only. Retry or capture a Snapshot.",
              vi: "Không thể tải video lên phiên Studio — chỉ lưu tạm trên trình duyệt. Hãy thử lại hoặc chụp Snapshot.",
            },
            REPLAY_TOO_LARGE_LOCAL_ONLY: {
              en: "Video exceeded the 20s / ~3.7 MB upload limit — saved locally only.",
              vi: "Video vượt giới hạn ~20 giây / ~3,7 MB — chỉ lưu tạm trên trình duyệt.",
            },
            REPLAY_SNAPSHOT_LIMIT_LOCAL_ONLY: {
              en: "Maximum 8 verified snapshots reached — video saved locally only.",
              vi: "Đã đạt tối đa 8 ảnh/video xác thực — video chỉ lưu tạm trên trình duyệt.",
            },
            REPLAY_VIDEO_FAILED_LOCAL_ONLY: {
              en: "The 3D video could not be finalized. A local step-by-step replay was saved instead.",
              vi: "Không thể hoàn tất video 3D. Đã lưu bản phát lại từng bước tạm thời thay thế.",
            },
          };
          setReplayError(msgMap[fallbackReason] ?? { en: fallbackReason, vi: fallbackReason });
        }
      }
      setTab("snapshots");
      setBottomCollapsed(false);
    } catch (cause) {
      setReplayError(cause);
    } finally {
      if (videoRecorderRef.current) {
        const pendingRecorder = videoRecorderRef.current;
        videoRecorderRef.current = null;
        void pendingRecorder.stop().catch(() => undefined);
      }
      replayCaptureRef.current = null;
      recordingSessionRef.current = null;
      setRecordingSteps(0);
      setRecordingSeconds(0);
      savingReplayRef.current = false;
      setSavingReplay(false);
    }
  }
  // The 20s interval was created when recording started; point it at the latest save closure every render.
  stopAndSaveLiveReplayRef.current = stopAndSaveLiveReplay;

  async function removeLiveReplay(id: string) {
    await deleteStudioEvidence(id).catch(() => undefined);
    setLiveReplays((prev) => prev.filter((item) => item.id !== id));
  }

  function buildAutoObservationNote() {
    setExplanation(smartSnapshotPlan.suggestedNote);
  }

  function captureLiveCanvasAsExercise() {
    if (!authoring) return;
    const controllerSet = new Set((data.topology?.connections ?? []).map((c) => c.controllerService));
    const stoppedServices: string[] = [];
    const stoppedControllers: string[] = [];
    const minReplicas: Array<{ service: string; count: number }> = [];
    for (const block of blocks) {
      const r = runningFor(data, block.service);
      if (r === 0) stoppedServices.push(block.service);
      else if (r !== undefined && r >= 2) minReplicas.push({ service: block.service, count: r });
    }
    for (const ctrl of controllerSet) {
      if (runningFor(data, ctrl) === 0) stoppedControllers.push(ctrl);
    }
    authoring.onCaptureCanvasState({ stoppedServices, stoppedControllers, minReplicas });
  }

  const activeSessionMeta = sessions.find((item) => item.id === activeSessionId);
  const effectiveExecStatus = (
    liveData?.executionStatus ||
    data.executionStatus ||
    activeSessionMeta?.executionStatus ||
    ""
  ).toUpperCase();
  const isBooting = Boolean(
    starting ||
      (Boolean(activeSessionId) &&
        studio.state.isPending &&
        !liveData &&
        !["COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT"].includes(
          effectiveExecStatus,
        )) ||
      BOOTING_STATUSES.has(effectiveExecStatus),
  );
  const failedStatuses = ["FAILED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT"];
  const timedOutStatuses = ["TIMED_OUT", "TIMEDOUT", "TIMEOUT"];
  const lastSessionFailed = failedStatuses.includes(effectiveExecStatus);
  const isCancelling = effectiveExecStatus === "CANCELLING";
  const isCancelled = effectiveExecStatus === "CANCELLED";
  const isTimedOut = timedOutStatuses.includes(effectiveExecStatus);

  const failedSessionDetail = useApiQuery(
    "runtimeReadSession",
    { sessionId: activeSessionId },
    { enabled: Boolean(activeSessionId && lastSessionFailed) },
  );

  const failedDiagnostics = useMemo(() => {
    if (!lastSessionFailed) return [] as string[];
    const lines: string[] = [];
    const pushUnique = (value: string | null | undefined) => {
      const trimmed = value?.trim();
      if (trimmed && !lines.includes(trimmed)) lines.push(trimmed);
    };
    pushUnique(failedSessionDetail.data?.failureReason ?? activeSessionMeta?.failureReason);
    for (const item of failedSessionDetail.data?.diagnostics ?? activeSessionMeta?.diagnostics ?? []) {
      pushUnique(item);
    }
    for (const step of failedSessionDetail.data?.stepResults ?? []) {
      if (step.status === "FAILED" || step.status === "TIMED_OUT") {
        const detail = step.failureReason ?? step.status;
        pushUnique(`Step ${step.id} (${step.method ?? "GET"} ${step.path ?? step.service ?? ""}): ${detail}`);
        const guidance = getBaselineFailureGuidance({
          statusCode: step.statusCode,
          failureReason: step.failureReason ?? detail,
          path: step.path,
          method: step.method,
          endpointOptions: authoring?.endpointOptions,
        });
        if (guidance) {
          pushUnique(
            locale === "vi"
              ? guidance.titleVi + ". " + guidance.detailVi
              : guidance.titleEn + ". " + guidance.detailEn,
          );
        }
      }
    }
    const baselineChoices = authoring?.endpointOptions ?? [];
    const hasUnverifiedProbe = baselinePathsDraft.some((probePath) => {
      const option = baselineChoices.find((candidate) => candidate.path === probePath);
      return option ? option.verified !== true : true;
    });
    if (hasUnverifiedProbe) {
      pushUnique(
        locale === "vi"
          ? "Một số API kiểm thử chưa được xác nhận từ repo. Nếu gặp HTTP 404/405/501, hãy kiểm tra lại đường dẫn trước khi kết luận service lỗi."
          : "Some selected probe paths are not repo-confirmed. On HTTP 404/405/501, check the route before blaming the service.",
      );
    }
    return lines;
  }, [
    lastSessionFailed,
    failedSessionDetail.data?.failureReason,
    failedSessionDetail.data?.diagnostics,
    failedSessionDetail.data?.stepResults,
    activeSessionMeta?.failureReason,
    activeSessionMeta?.diagnostics,
    authoring?.endpointOptions,
    baselinePathsDraft,
    locale,
  ]);

  // Preserve failed/cancelled session logs and sessionId in the terminal even while Author canvas returns to editable Preview.
  const terminalData: Studio = useMemo(() => {
    if (isTerminalAuthorSession && liveData) {
      return {
        ...liveData,
        services: liveData.services.length > 0 ? liveData.services : data.services,
      };
    }
    return data;
  }, [isTerminalAuthorSession, liveData, data]);

  // Keep real observed/failed telemetry in Stats & Telemetry tabs instead of replacing it with fake Preview status.
  const observedData: Studio = useMemo(() => {
    if (!lastSessionFailed) return data;
    if (liveData) return terminalData;
    const { telemetry: _previewTelemetry, ...withoutPreviewTelemetry } = data;
    return withoutPreviewTelemetry;
  }, [lastSessionFailed, liveData, terminalData, data]);
  const isTelemetryPreview = isPreviewMode && !lastSessionFailed;

  const terminalSystemError =
    mutationError ??
    (lastSessionFailed && failedDiagnostics.length === 0
      ? t(
          "Studio Live session failed on Runner. Check diagnostics or click Run to retry.",
          "Phiên Studio Live gặp sự cố trên máy chủ Runner. Hãy kiểm tra chẩn đoán ở Terminal hoặc bấm Chạy để mở phiên mới.",
        )
      : null);
  const terminalAlertSignal = terminalSystemError ?? failedDiagnostics[0] ?? null;
  const logsAndTracesCount =
    (terminalData.telemetry?.services ?? []).reduce(
      (sum, svc) =>
        sum +
        (svc.logs
          ? svc.logs.split(/\r?\n/).filter((line) => line.trim().length > 0).length
          : 0),
      0,
    ) +
    (terminalData.telemetry?.spans.length ?? 0) +
    failedDiagnostics.length +
    (terminalSystemError ? 1 : 0);

  // Auto-open the Logs & Traces terminal on boot start or new error so all status/errors stay inside the terminal
  const wasBootingRef = useRef(false);
  const lastOpenedErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (isBooting && !wasBootingRef.current) {
      setTab("logs");
      setBottomCollapsed(false);
    }
    wasBootingRef.current = isBooting;
  }, [isBooting]);
  useEffect(() => {
    if (terminalAlertSignal && terminalAlertSignal !== lastOpenedErrorRef.current) {
      setTab("logs");
      setBottomCollapsed(false);
    }
    lastOpenedErrorRef.current = terminalAlertSignal;
  }, [terminalAlertSignal]);

  const referenceModel = useApiQuery(
    "model",
    { modelId: data.modelVersionId ?? "", projectId: data.projectId ?? "" },
    { enabled: Boolean(data.modelVersionId && data.projectId) },
  );

  // Pure static/config blast graph: NEVER merge runtime telemetry interactions or RUNTIME-only model edges here.
  // Runtime evidence belongs to the live overlay; keeping this set static makes prediction contracts reproducible.
  const staticEdgesForBlast = useMemo(() => {
    const byKey = new Map<string, StaticStudioEdge>();
    const add = (edge: StaticStudioEdge) => {
      if (!edge.from || !edge.to || edge.from === edge.to) return;
      const key = `${edge.from}->${edge.to}`;
      const prior = byKey.get(key);
      // Keep full provenance for display; duplicate observations merge conservatively (non-verified wins).
      byKey.set(key, prior ? mergeStaticStudioEdgeProvenance(prior, edge) : edge);
    };
    for (const c of data.topology?.connections ?? []) add({ from: c.from, to: c.to, protocol: c.protocol });
    for (const m of resolveModelServiceEdges(referenceModel.data, data.serviceMappings, services)) {
      if (String(m.originLayer ?? "").toUpperCase().includes("RUNTIME")) continue;
      add(m);
    }
    return [...byKey.values()];
  }, [data.topology?.connections, referenceModel.data, data.serviceMappings, services]);

  // Defense in depth at callers too: only kind === "verified" static edges may drive blast/Auto-cover/endpoints.
  // Full graph display still receives staticEdgesForBlast with all provenance intact.
  const blastEdgePartition = useMemo(
    () => partitionStaticStudioEdges(staticEdgesForBlast),
    [staticEdgesForBlast],
  );
  const verifiedStaticEdgesForBlast = blastEdgePartition.verified;

  const activeGoalId = useMemo<StudioGoalId | null>(() => {
    if (!authoring) return null;
    if (authoring.exerciseType === "CUSTOM") return null;
    if (
      authoring.exerciseType === "CHANGE_IMPACT" ||
      (authoring.predictionRequired &&
        (authoring.targetChangeAction?.action === "PAUSE" ||
          authoring.targetChangeAction?.action === "STOP"))
    ) {
      return "change-impact";
    }
    if (
      authoring.exerciseType === "CONFIG_REGRESSION" ||
      authoring.targetChangeAction?.action === "THROTTLE_CPU"
    ) {
      return "cpu";
    }
    if (
      authoring.exerciseType === "SCALE_UNDER_LOAD" ||
      (authoring.replicaService && Number(authoring.replicaCount) >= 2)
    ) {
      return "scale";
    }
    if (
      authoring.exerciseType === "CIRCUIT_BREAKER" ||
      authoring.initialStoppedServices.length > 0
    ) {
      return "recovery";
    }
    return null;
  }, [authoring]);

  const authoringCpuTarget = useMemo(() => {
    const entry = Object.entries(authoring?.initialCpuLimits ?? {}).find(
      ([, pct]) => pct > 0 && pct < 100,
    );
    return entry?.[0] ?? null;
  }, [authoring?.initialCpuLimits]);

  const authoringTargetService =
    activeGoalId === "recovery"
      ? (authoring?.initialStoppedServices[0] ?? authoring?.targetChangeAction?.service ?? null)
      : activeGoalId === "scale"
        ? (authoring?.replicaService || authoring?.targetChangeAction?.service || null)
        : activeGoalId === "cpu"
          ? (authoringCpuTarget ?? authoring?.targetChangeAction?.service ?? null)
          : (authoring?.targetChangeAction?.service ?? null);

  const isInfraService = (name: string) =>
    /(postgres|mysql|mariadb|mongo|redis|rabbitmq|kafka|zookeeper|nats|memcached|minio|elasticsearch|broker|-db$)/i.test(
      name,
    );

  // Immediately bind picked service to the active single-goal form so no extra "Set" confirmation click is needed.
  const applyGoalTargetService = (nextSvc: string) => {
    if (
      !authoring ||
      authoring.busy ||
      authoring.frozen ||
      !activeGoalId ||
      !nextSvc ||
      isInfraService(nextSvc)
    ) {
      return;
    }
    if (activeGoalId === "change-impact") {
      // Multi-target Change Impact only focuses the picked service; PAUSE/STOP buttons toggle targets explicitly.
      return;
    } else if (activeGoalId === "scale") {
      // Multi-target Scale-Out only focuses the picked service; >= 2x / >= 3x buttons toggle targets explicitly without overwriting existing scale targets.
      return;
    } else if (activeGoalId === "recovery") {
      // Multi-target Outage Recovery only focuses the picked service; Down 0x button toggles targets explicitly without overwriting existing stopped services.
      return;
    } else if (activeGoalId === "cpu") {
      // Multi-target CPU Degradation only focuses the picked service; % buttons toggle targets explicitly without overwriting existing throttled services.
      return;
    }
  };

  useEffect(() => {
    if (!endpointMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        endpointDropdownRef.current &&
        !endpointDropdownRef.current.contains(event.target as Node)
      ) {
        setEndpointMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEndpointMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [endpointMenuOpen]);

  useEffect(() => {
    if (builderStep !== "canvas") {
      setEndpointMenuOpen(false);
    }
  }, [builderStep]);

  const hasPlantedFault = Boolean(
    authoring &&
      (authoring.initialStoppedServices.length > 0 ||
        Object.values(authoring.initialCpuLimits ?? {}).some((pct) => pct > 0 && pct < 100)),
  );
  const autoPredictionRequired =
    activeGoalId === "change-impact" ||
    (activeGoalId === null && hasPlantedFault);
  const autoPredictionMode: PredictionMode =
    activeGoalId === "change-impact"
      ? "BLAST_RADIUS"
      : autoPredictionRequired
        ? "ROOT_CAUSE"
        : "BLAST_RADIUS";
  const autoBlindMode =
    activeGoalId !== "change-impact" && activeGoalId !== "scale" && hasPlantedFault;
  const isGatewayService = (name: string) => /(?:^|-)gateway|edge|proxy/i.test(name);
  const plantedCpuCount = Object.values(authoring?.initialCpuLimits ?? {}).filter(
    (pct) => pct > 0 && pct < 100,
  ).length;
  const plantedStoppedCount = authoring?.initialStoppedServices?.length ?? 0;
  const activeScaleTargets = useMemo(
    () =>
      minReplicasDraft.filter(
        (item) =>
          Boolean(item.service) &&
          item.count >= 2 &&
          !(authoring?.initialStoppedServices ?? []).includes(item.service),
      ),
    [minReplicasDraft, authoring?.initialStoppedServices],
  );
  const activeScaleSyncKey = activeScaleTargets.map((item) => `${item.service}:${item.count}`).join(",");
  const minRequiredActions =
    activeGoalId === "change-impact"
      ? 1
      : activeGoalId === "scale"
        ? Math.max(1, activeScaleTargets.length)
        : activeGoalId === "recovery"
          ? Math.max(1, plantedStoppedCount)
          : activeGoalId === "cpu"
            ? Math.max(1, plantedCpuCount)
            : plantedStoppedCount + plantedCpuCount + activeScaleTargets.length;

  const minRequiredExtraPods = activeScaleTargets.reduce(
    (sum, item) => sum + Math.max(0, item.count - 1),
    0,
  );
  const recommendedScaleRps = useMemo(
    () => computeRecommendedScaleLoadRps(activeScaleTargets),
    [activeScaleTargets],
  );

  useEffect(() => {
    if (!authoring || authoring.frozen || activeGoalId !== "scale") {
      prevScaleExtraPodsRef.current = null;
      return;
    }
    const prev = prevScaleExtraPodsRef.current;
    prevScaleExtraPodsRef.current = minRequiredExtraPods;
    // Only auto-sync when scale targets actually change (preserves saved exercises on initial load).
    if (prev !== null && prev !== minRequiredExtraPods && !rpsManuallySetRef.current) {
      setInitialLoadRpsDraft(recommendedScaleRps);
    }
  }, [Boolean(authoring), authoring?.frozen, activeGoalId, minRequiredExtraPods, recommendedScaleRps]);

  useEffect(() => {
    if (!authoring || authoring.frozen) return;
    if (maxActionsDraft != null && minRequiredActions > 0 && maxActionsDraft < minRequiredActions) {
      const nextValidCap =
        ([2, 3, 4, 6] as const).find((c) => c >= minRequiredActions) ??
        (minRequiredActions <= 32 ? minRequiredActions : null);
      setMaxActionsDraft(nextValidCap);
    }
  }, [Boolean(authoring), authoring?.frozen, maxActionsDraft, minRequiredActions]);

  useEffect(() => {
    if (!authoring || authoring.frozen) return;
    if (
      maxExtraReplicasDraft != null &&
      minRequiredExtraPods > 0 &&
      maxExtraReplicasDraft < minRequiredExtraPods
    ) {
      const nextValidQuota =
        ([0, 1, 2, 4] as const).find((c) => c >= minRequiredExtraPods) ??
        (minRequiredExtraPods <= 16 ? minRequiredExtraPods : null);
      setMaxExtraReplicasDraft(nextValidQuota);
    }
  }, [Boolean(authoring), authoring?.frozen, maxExtraReplicasDraft, minRequiredExtraPods]);

  const authorImpactActions = useMemo<TargetChangeAction[]>(() => {
    const rawList =
      authoring?.targetChangeActions && authoring.targetChangeActions.length > 0
        ? authoring.targetChangeActions
        : authoring?.targetChangeAction?.service
          ? [authoring.targetChangeAction]
          : [];
    return rawList.filter((item) => item.service && (item.action === "PAUSE" || item.action === "STOP"));
  }, [authoring?.targetChangeActions, authoring?.targetChangeAction]);
  const authorImpactTargetServices = useMemo(
    () => authorImpactActions.map((item) => item.service),
    [authorImpactActions],
  );
  const targetActionSyncKey =
    activeGoalId === "change-impact" && authorImpactActions.length > 0
      ? authorImpactActions.map((a) => `${a.action}:${a.service}`).join(",")
      : authoring?.targetChangeAction
        ? `${authoring.targetChangeAction.action}:${authoring.targetChangeAction.service}:${authoring.targetChangeAction.replicas ?? ""}:${authoring.targetChangeAction.cpuPercent ?? ""}`
        : "";
  const stoppedSyncKey = authoring?.initialStoppedServices?.join(",") ?? "";
  const cpuLimitsSyncKey = authoring?.initialCpuLimits ? JSON.stringify(authoring.initialCpuLimits) : "";
  const baselinePathsSyncKey = baselinePathsDraft.join(",");
  const setupSyncFingerprint = authoring
    ? [
        activeGoalId ?? "custom",
        authoring.exerciseType ?? "",
        targetActionSyncKey,
        stoppedSyncKey,
        cpuLimitsSyncKey,
        activeScaleSyncKey,
        baselinePathsSyncKey,
        initialLoadRpsDraft ?? "",
        autoPredictionRequired ? "1" : "0",
        autoPredictionMode,
        autoBlindMode ? "1" : "0",
        maxActionsDraft ?? "",
        maxExtraReplicasDraft ?? "",
        maxErrDraft.trim(),
        maxP95Draft.trim(),
        locale,
      ].join("|")
    : "";

  const computeSmartInstructions = () => {
    if (!authoring) return "";
    const parsedErr = maxErrDraft.trim() ? Number(maxErrDraft) : null;
    const parsedP95 = maxP95Draft.trim() ? Number(maxP95Draft) : null;
    return buildStudentExerciseInstructions({
      exerciseType:
        activeGoalId === "change-impact"
          ? "CHANGE_IMPACT"
          : activeGoalId === "scale"
            ? "SCALE_UNDER_LOAD"
            : activeGoalId === "recovery"
              ? "CIRCUIT_BREAKER"
              : activeGoalId === "cpu"
                ? "CONFIG_REGRESSION"
                : authoring.exerciseType,
      targetAction:
        activeGoalId === "change-impact"
          ? (authorImpactActions[0] ?? authoring.targetChangeAction)
          : null,
      targetActions: activeGoalId === "change-impact" ? authorImpactActions : [],
      stoppedServices: authoring.initialStoppedServices,
      initialCpuLimits: authoring.initialCpuLimits,
      initialLoadRps: initialLoadRpsDraft,
      baselinePaths: baselinePathsDraft,
      minReplicas: activeScaleTargets,
      predictionRequired: autoPredictionRequired,
      predictionMode: autoPredictionMode,
      blindMode: autoBlindMode,
      maxActions: maxActionsDraft,
      maxExtraReplicas: maxExtraReplicasDraft,
      minImpactF1: 0.7,
      maxErrorRatePercent: parsedErr != null && Number.isFinite(parsedErr) ? parsedErr : null,
      maxP95Ms: parsedP95 != null && Number.isFinite(parsedP95) ? parsedP95 : null,
      rules: [],
      locale,
    });
  };

  // Auto-sync generated mission text whenever any Step 1/2/SLA setting changes — even after a manual tweak (keeps 1-click undo).
  useEffect(() => {
    if (!authoring || authoring.frozen || !setupSyncFingerprint) return;
    const prevFingerprint = lastSetupFingerprintRef.current;
    const nextText = computeSmartInstructions();
    if (prevFingerprint === null) {
      lastSetupFingerprintRef.current = setupSyncFingerprint;
      if (!authoring.instructions.trim()) {
        missionManuallyEditedRef.current = false;
        setMissionSyncState("auto");
        setMissionDraft(nextText);
      } else if (
        (locale === "vi" && /^Goal:/i.test(authoring.instructions.trim())) ||
        (locale === "en" && /^Mục tiêu:/i.test(authoring.instructions.trim()))
      ) {
        // Saved auto-generated prompt in the opposite language -> switch seamlessly to active locale.
        missionManuallyEditedRef.current = false;
        setMissionSyncState("auto");
        setMissionDraft(nextText);
      } else if (authoring.instructions.trim() !== nextText.trim()) {
        // Respect previously saved custom lecturer text on initial reload until they change Step 1/2/SLA.
        missionManuallyEditedRef.current = true;
        setMissionSyncState("manual");
      } else {
        missionManuallyEditedRef.current = false;
        setMissionSyncState("auto");
      }
      return;
    }
    if (prevFingerprint === setupSyncFingerprint) return;
    lastSetupFingerprintRef.current = setupSyncFingerprint;
    if (missionManuallyEditedRef.current && missionDraft.trim() && missionDraft.trim() !== nextText.trim()) {
      previousManualMissionRef.current = missionDraft;
      setMissionSyncState("updated");
    } else if (!previousManualMissionRef.current) {
      setMissionSyncState("auto");
    }
    missionManuallyEditedRef.current = false;
    setMissionDraft(nextText);
  }, [Boolean(authoring), authoring?.frozen, setupSyncFingerprint]);

  const staticBlastRadius = useMemo(
    () => computeStaticBlastRadius(authoringTargetService, verifiedStaticEdgesForBlast),
    [authoringTargetService, verifiedStaticEdgesForBlast],
  );
  const multiBlastRadius = useMemo(
    () =>
      computeMultiTargetBlastRadius(
        authorImpactTargetServices.length > 0
          ? authorImpactTargetServices
          : authoringTargetService
            ? [authoringTargetService]
            : [],
        verifiedStaticEdgesForBlast,
      ),
    [authorImpactTargetServices, authoringTargetService, verifiedStaticEdgesForBlast],
  );

  const authoringRequiredEdge = authoring?.requiredTraceEdge ?? null;
  const authoringCpuLimitsObj = authoring?.initialCpuLimits;
  const authorHighlights = useMemo<StudioAuthorHighlights | undefined>(() => {
    if (!authoringStoppedServices || !authoringScalable) return undefined;
    const stoppedSet = new Set(authoringStoppedServices);
    const showImpactBlast = activeGoalId === "change-impact";
    const authorScaleTargets: Record<string, number> = {};
    for (const item of activeScaleTargets) {
      if (!stoppedSet.has(item.service) && item.count >= 2) {
        authorScaleTargets[item.service] = item.count;
      }
    }
    const firstScale = activeScaleTargets.find((item) => !stoppedSet.has(item.service) && item.count >= 2);
    const authorScaleTarget = firstScale ? { service: firstScale.service, count: firstScale.count } : null;
    const impactTargets: Record<string, "PAUSE" | "STOP"> = {};
    if (showImpactBlast) {
      for (const act of authorImpactActions) {
        impactTargets[act.service] = act.action === "STOP" ? "STOP" : "PAUSE";
      }
    }
    const impactAction = showImpactBlast
      ? (authorImpactActions[0]?.action ?? authoring?.targetChangeAction?.action) === "STOP"
        ? ("STOP" as const)
        : ("PAUSE" as const)
      : null;
    return {
      authorStoppedServices: stoppedSet,
      ...(authoringCpuLimitsObj ? { authorCpuLimits: authoringCpuLimitsObj } : {}),
      authorScaleTarget,
      authorScaleTargets,
      impactTarget: showImpactBlast ? (authorImpactActions[0]?.service ?? authoringTargetService) : null,
      impactAction,
      impactTargets,
      predictedUpstream: showImpactBlast ? new Set(multiBlastRadius.upstreamImpacted) : new Set<string>(),
      predictedHopByService: showImpactBlast ? multiBlastRadius.hopByService : {},
      impactEdgeKeys: showImpactBlast ? multiBlastRadius.impactedEdgeKeys : new Set<string>(),
      requiredTraceEdge: authoringRequiredEdge,
      scalableServices: new Set(authoringScalable),
    };
  }, [
    activeGoalId,
    authorImpactActions,
    authoring?.targetChangeAction?.action,
    authoringCpuLimitsObj,
    activeScaleTargets,
    authoringStoppedServices,
    authoringTargetService,
    authoringRequiredEdge,
    authoringScalable,
    multiBlastRadius,
  ]);

  const authoringWithBlast = useMemo<LiveBlockAuthoringControls | undefined>(() => {
    if (!authoring) return undefined;
    return {
      ...authoring,
      impactTargetService: authoringTargetService,
      predictedImpactedServices: multiBlastRadius.upstreamImpacted,
      onDropAuthorChip: (chipId: string, svc: string) => {
        if (
          /(postgres|mysql|mariadb|mongo|redis|rabbitmq|kafka|zookeeper|nats|memcached|minio|elasticsearch|broker|-db$)/i.test(
            svc,
          )
        ) {
          return;
        }
        authoring.onApplyBlockChip?.(chipId as AuthorBlockChipId, svc);
      },
    };
  }, [authoring, authoringTargetService, multiBlastRadius.upstreamImpacted]);

  const missionDirty = Boolean(
    authoring &&
      (missionDraft !== authoring.instructions ||
        baselineDraft !== authoring.baselinePath ||
        baselinePathsDraft.join(",") !==
          (authoring.baselinePaths?.length
            ? authoring.baselinePaths
            : [authoring.baselinePath || "/health"]
          ).join(",") ||
        initialLoadRpsDraft !== (authoring.initialLoadRps ?? null) ||
        autoPredictionMode !== (authoring.predictionMode ?? "BLAST_RADIUS") ||
        autoBlindMode !== (authoring.blindMode === true) ||
        maxActionsDraft !== (authoring.maxActions ?? null) ||
        maxExtraReplicasDraft !== (authoring.maxExtraReplicas ?? null) ||
        JSON.stringify(rulesDraft) !== JSON.stringify(authoring.declarativeRules ?? []) ||
        maxErrDraft !== authoring.maxErrorRatePercent ||
        maxP95Draft !== (authoring.maxP95Ms ?? "") ||
        autoPredictionRequired !== (authoring.predictionRequired === true) ||
        minReplicasDraft.map((item) => `${item.service}:${item.count}`).join(",") !== authoringMinReplicasKey ||
        (authoring.allowedActions &&
          allowedActionsDraft.slice().sort().join(",") !==
            [...authoring.allowedActions].sort().join(","))),
  );

  const isQueued = data.executionStatus.toUpperCase() === "QUEUED";
  const isFinishing = Boolean(
    data.executionStatus === "RUNNING" && (data.finishRequested || finish.isPending),
  );
  const isTerminalExecution = [
    "COMPLETED",
    "FAILED",
    "CANCELLED",
    "TIMED_OUT",
    "TIMEDOUT",
    "TIMEOUT",
  ].includes(data.executionStatus.toUpperCase());

  const statusTone =
    isFinishing
      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
      : data.executionStatus === "RUNNING"
        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
        : isQueued || isCancelling
          ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
          : isBooting
            ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
            : data.executionStatus === "COMPLETED"
              ? "border-teal-500/40 bg-teal-500/15 text-teal-200"
              : lastSessionFailed
                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                : "border-slate-700 bg-slate-900 text-slate-300";

  const statusLabel =
    data.executionStatus === "RUNNING"
      ? isFinishing
        ? "FINISHING"
        : waiting
          ? "APPLYING"
          : "LIVE"
      : isQueued
        ? `QUEUED${data.queuePosition ? ` #${data.queuePosition}` : ""}`
        : isCancelling
          ? "CANCELLING"
          : isCancelled
            ? "CANCELLED"
            : isBooting
              ? "BOOTING"
              : data.executionStatus === "COMPLETED"
                ? "SEALED"
                : lastSessionFailed
                  ? isTimedOut
                    ? "TIMED OUT"
                    : "FAILED"
                  : isPreviewMode && effectivePreviewTopology
                    ? authoring
                      ? "LAB SETUP"
                      : "PREVIEW"
                    : "IDLE";
  const displayStatusLabel =
    locale === "vi"
      ? statusLabel === "LIVE"
        ? "TRỰC TIẾP"
        : statusLabel === "FINISHING"
          ? "ĐANG ĐÓNG"
          : statusLabel === "APPLYING"
            ? "ĐANG ÁP DỤNG"
            : statusLabel.startsWith("QUEUED")
              ? statusLabel.replace("QUEUED", "HÀNG ĐỢI")
              : statusLabel === "CANCELLING"
                ? "ĐANG HỦY"
                : statusLabel === "CANCELLED"
                  ? "ĐÃ HỦY"
                  : statusLabel === "BOOTING"
                    ? "KHỞI ĐỘNG"
                    : statusLabel === "SEALED"
                      ? "ĐÃ NIÊM PHONG"
                    : statusLabel === "TIMED OUT"
                      ? "HẾT GIỜ"
                      : statusLabel === "FAILED"
                        ? "LỖI"
                        : statusLabel === "LAB SETUP"
                          ? "SOẠN BÀI"
                          : statusLabel === "PREVIEW"
                            ? "XEM TRƯỚC"
                            : "CHỜ"
      : statusLabel;

  const showLiveSessionControls = !authoring || !isPreviewMode || isBooting;
  const liveExerciseType = String(
    (data.exerciseCriteria as { exerciseType?: string } | null | undefined)?.exerciseType ??
      data.exerciseEvaluation?.exerciseType ??
      "",
  ).toUpperCase();
  const requiredImpactTargets = useMemo(() => {
    if (liveExerciseType !== "CHANGE_IMPACT") return [] as Array<{ action: string; service: string }>;
    const criteria = data.exerciseCriteria as
      | {
          targetChangeAction?: { action?: string; service?: string } | null;
          targetChangeActions?: Array<{ action?: string; service?: string }> | null;
        }
      | null
      | undefined;
    const raw =
      criteria?.targetChangeActions && criteria.targetChangeActions.length > 0
        ? criteria.targetChangeActions
        : criteria?.targetChangeAction?.service
          ? [criteria.targetChangeAction]
          : [];
    return raw
      .filter((item): item is { action?: string; service: string } => Boolean(item?.service))
      .map((item) => ({ action: (item.action ?? "").toUpperCase(), service: item.service }));
  }, [liveExerciseType, data.exerciseCriteria]);
  const requiredImpactTargetSet = useMemo(
    () => new Set(requiredImpactTargets.map((item) => item.service)),
    [requiredImpactTargets],
  );
  const missingImpactTargets = useMemo(() => {
    if (requiredImpactTargets.length === 0) return [] as Array<{ action: string; service: string }>;
    return requiredImpactTargets.filter(
      (req) =>
        !data.actions.some(
          (a) =>
            a.status === "CONFIRMED" &&
            a.service === req.service &&
            (!req.action || a.action.toUpperCase() === req.action),
        ),
    );
  }, [requiredImpactTargets, data.actions]);
  const lastRequiredImpactCompletedMs = useMemo(() => {
    if (requiredImpactTargets.length === 0 || missingImpactTargets.length > 0) return null;
    let latestMs: number | null = null;
    for (const req of requiredImpactTargets) {
      const match = data.actions.find(
        (a) =>
          a.status === "CONFIRMED" &&
          a.service === req.service &&
          (!req.action || a.action.toUpperCase() === req.action),
      );
      const rawTs = match?.completedAt ?? match?.requestedAt;
      if (!rawTs) continue;
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
        latestMs = ms;
      }
    }
    return latestMs;
  }, [requiredImpactTargets, missingImpactTargets.length, data.actions]);
  const lastScaleOrLoadCompletedMs = useMemo(() => {
    if (liveExerciseType !== "SCALE_UNDER_LOAD") return null;
    let latestMs: number | null = null;
    for (const a of data.actions) {
      if (a.status !== "CONFIRMED") continue;
      const kind = a.action.toUpperCase();
      if (kind !== "SCALE" && kind !== "SET_LOAD") continue;
      const rawTs = a.completedAt ?? a.requestedAt;
      if (!rawTs) continue;
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
        latestMs = ms;
      }
    }
    return latestMs;
  }, [liveExerciseType, data.actions]);
  const lastRecoveryCompletedMs = useMemo(() => {
    if (liveExerciseType !== "CIRCUIT_BREAKER") return null;
    let latestMs: number | null = null;
    for (const a of data.actions) {
      if (a.status !== "CONFIRMED") continue;
      const kind = a.action.toUpperCase();
      if (kind !== "START" && kind !== "RESUME") continue;
      const rawTs = a.completedAt ?? a.requestedAt;
      if (!rawTs) continue;
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
        latestMs = ms;
      }
    }
    return latestMs;
  }, [liveExerciseType, data.actions]);
  const lastCpuRemediationCompletedMs = useMemo(() => {
    if (liveExerciseType !== "CONFIG_REGRESSION") return null;
    let latestMs: number | null = null;
    for (const a of data.actions) {
      if (a.status !== "CONFIRMED") continue;
      const kind = a.action.toUpperCase();
      if (kind !== "THROTTLE_CPU" && kind !== "SET_LOAD") continue;
      const rawTs = a.completedAt ?? a.requestedAt;
      if (!rawTs) continue;
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
        latestMs = ms;
      }
    }
    return latestMs;
  }, [liveExerciseType, data.actions]);
  const lastCompoundRemediationCompletedMs = useMemo(() => {
    if (liveExerciseType !== "CUSTOM") return null;
    let latestMs: number | null = null;
    for (const a of data.actions) {
      if (a.status !== "CONFIRMED") continue;
      const kind = a.action.toUpperCase();
      if (
        kind !== "START" &&
        kind !== "RESUME" &&
        kind !== "THROTTLE_CPU" &&
        kind !== "SCALE" &&
        kind !== "SET_LOAD"
      ) {
        continue;
      }
      const rawTs = a.completedAt ?? a.requestedAt;
      if (!rawTs) continue;
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
        latestMs = ms;
      }
    }
    return latestMs;
  }, [liveExerciseType, data.actions]);
  const lastObserveAnchorMs =
    lastRequiredImpactCompletedMs ??
    lastScaleOrLoadCompletedMs ??
    lastRecoveryCompletedMs ??
    lastCpuRemediationCompletedMs ??
    lastCompoundRemediationCompletedMs;
  const [observeNowMs, setObserveNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (lastObserveAnchorMs !== null) {
      setObserveNowMs(Date.now());
    }
  }, [lastObserveAnchorMs]);
  const remainingObserveSec =
    !authoring &&
    !isPreviewMode &&
    !data.simulatedSandbox &&
    data.executionStatus === "RUNNING" &&
    lastObserveAnchorMs !== null
      ? Math.min(4, Math.max(0, Math.ceil((lastObserveAnchorMs + 4000 - observeNowMs) / 1000)))
      : 0;
  useEffect(() => {
    if (remainingObserveSec <= 0) return;
    const timer = window.setInterval(() => setObserveNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [remainingObserveSec]);
  const trimmedSnapshotNote = explanation.trim();
  const snapshotNoteWords = trimmedSnapshotNote.split(/\s+/).filter(Boolean);
  const snapshotNoteUniqueChars = new Set(trimmedSnapshotNote.toLowerCase().replace(/\s+/g, "")).size;
  const snapshotNoteValid =
    trimmedSnapshotNote.length >= 15 &&
    snapshotNoteWords.length >= 3 &&
    snapshotNoteUniqueChars >= 4;
  // The action ACK can arrive a moment before the next probe telemetry frame. Never freeze a
  // pre-action frame under an "After" caption (or let it satisfy the post-fault snapshot gate).
  const lastActionCompletedMs = lastConfirmed?.completedAt
    ? Date.parse(lastConfirmed.completedAt)
    : NaN;
  // Compare server timestamps (ack vs. telemetry receipt) so a skewed Runner clock cannot block capture forever.
  const latestTelemetryMs = data.telemetryReceivedAt
    ? Date.parse(data.telemetryReceivedAt)
    : data.telemetry?.observedAt
      ? Date.parse(data.telemetry.observedAt)
      : NaN;
  const telemetryBehindLastAction =
    !authoring &&
    !isPreviewMode &&
    !data.simulatedSandbox &&
    Number.isFinite(lastActionCompletedMs) &&
    Number.isFinite(latestTelemetryMs) &&
    latestTelemetryMs < lastActionCompletedMs;
  const needsPostImpactSnapshot =
    liveExerciseType === "CHANGE_IMPACT" &&
    lastRequiredImpactCompletedMs !== null &&
    !(data.snapshots ?? []).some((snap) => {
      const ts = snap.capturedAt ? Date.parse(snap.capturedAt) : NaN;
      return Number.isFinite(ts) && ts >= lastRequiredImpactCompletedMs;
    });
  const finishDisabledReason =
    data.finishRequested || finish.isPending
      ? t(
          "Finishing Studio session and sealing receipt…",
          "Đang kết thúc phiên Studio và niêm phong biên nhận…",
        )
      : action.isPending || waiting
        ? t(
            "Wait for the current runtime action to complete",
            "Vui lòng đợi thao tác runtime hiện tại hoàn tất",
          )
        : capturing || capture.isPending
          ? t(
              "Wait for the snapshot capture to finish",
              "Vui lòng đợi quá trình chụp snapshot hoàn tất",
            )
          : recordingSteps > 0
            ? t(
                "Stop and save the 3D recording before finishing Studio.",
                "Hãy dừng và lưu video 3D trước khi kết thúc Studio.",
              )
          : !hasConfirmedAction
            ? t(
                "Run at least one confirmed action (Pause, Resume, Stop, Start, Scale, CPU Throttle, or Set Load) and capture a snapshot before finishing",
                "Thực hiện ít nhất 1 thao tác được xác nhận (Tạm dừng, Tiếp tục, Dừng, Khởi động, Scale, Giới hạn CPU hoặc Đổi tải RPS) và chụp 1 Snapshot trước khi kết thúc",
              )
            : missingImpactTargets.length > 0
              ? t(
                  `Run all required target actions first (${requiredImpactTargets.length - missingImpactTargets.length}/${requiredImpactTargets.length} done): missing ${missingImpactTargets.map((m) => `${m.action} ${m.service}`).join(", ")}`,
                  `Cần chạy đủ tất cả thao tác mục tiêu (${requiredImpactTargets.length - missingImpactTargets.length}/${requiredImpactTargets.length}): còn thiếu ${missingImpactTargets.map((m) => `${m.action} ${m.service}`).join(", ")}`,
                )
              : remainingObserveSec > 0
                ? liveExerciseType === "SCALE_UNDER_LOAD"
                  ? t(
                      `Waiting for post-scale telemetry to stabilize (${remainingObserveSec}s remaining)…`,
                      `Đang chờ telemetry ổn định sau khi Scale/đổi tải (${remainingObserveSec}s)…`,
                    )
                  : liveExerciseType === "CIRCUIT_BREAKER"
                    ? t(
                        `Waiting for recovery telemetry to stabilize (${remainingObserveSec}s remaining)…`,
                        `Đang chờ telemetry xác nhận phục hồi (${remainingObserveSec}s)…`,
                      )
                    : liveExerciseType === "CONFIG_REGRESSION"
                      ? t(
                          `Waiting for CPU recovery telemetry to stabilize (${remainingObserveSec}s remaining)…`,
                          `Đang chờ telemetry xác nhận gỡ nghẽn CPU (${remainingObserveSec}s)…`,
                        )
                      : liveExerciseType === "CUSTOM"
                        ? t(
                            `Waiting for compound remediation telemetry to stabilize (${remainingObserveSec}s remaining)…`,
                            `Đang chờ telemetry xác nhận xử lý tổng hợp (${remainingObserveSec}s)…`,
                          )
                        : t(
                            `Observing live error propagation (${remainingObserveSec}s remaining)…`,
                            `Đang chờ thu thập telemetry lan truyền lỗi (${remainingObserveSec}s)…`,
                          )
                : telemetryBehindLastAction
                  ? t(
                        "Waiting for fresh telemetry from the last action before capturing or finishing…",
                        "Đang chờ telemetry mới sau thao tác vừa xong trước khi chụp hoặc kết thúc…",
                      )
                  : (data.snapshots?.length ?? 0) === 0
                    ? t(
                        "Capture at least one evidence snapshot before finishing.",
                        "Chụp ít nhất 1 snapshot bằng chứng trước khi kết thúc.",
                      )
                    : needsPostImpactSnapshot
                      ? t(
                          "Capture at least one evidence snapshot AFTER running the target fault actions.",
                          "Chụp ít nhất 1 Snapshot bằng chứng SAU KHI đã chạy đủ các lệnh sự cố mục tiêu.",
                        )
                      : t(
                          "Finish Studio and seal your verifiable RuntimeReceipt",
                          "Kết thúc Studio và ký niêm phong RuntimeReceipt",
                        );
  const finishDisabled =
    finish.isPending ||
    action.isPending ||
    capturing ||
    capture.isPending ||
    recordingSteps > 0 ||
    waiting ||
    !hasConfirmedAction ||
    (data.snapshots?.length ?? 0) === 0 ||
    needsPostImpactSnapshot ||
    missingImpactTargets.length > 0 ||
    remainingObserveSec > 0 ||
    telemetryBehindLastAction ||
    data.finishRequested ||
    data.executionStatus !== "RUNNING";
  const liveProbeMetrics = data.telemetry?.probe;
  const liveP95Ms =
    liveProbeMetrics?.p95Ms != null && Number.isFinite(liveProbeMetrics.p95Ms)
      ? Number(liveProbeMetrics.p95Ms.toFixed(1))
      : typeof lastConfirmed?.result?.metricsAfter["p95LatencyMs"] === "number"
        ? Number(Number(lastConfirmed.result.metricsAfter["p95LatencyMs"]).toFixed(1))
        : null;
  const liveErrorPct =
    liveProbeMetrics != null && Number.isFinite(liveProbeMetrics.errorRatePercent)
      ? Number(liveProbeMetrics.errorRatePercent.toFixed(1))
      : typeof lastConfirmed?.result?.metricsAfter["errorRatePercent"] === "number"
        ? Number(Number(lastConfirmed.result.metricsAfter["errorRatePercent"]).toFixed(1))
        : null;
  const liveRps =
    liveProbeMetrics != null && Number.isFinite(liveProbeMetrics.sentRps ?? liveProbeMetrics.rps)
      ? Number((liveProbeMetrics.sentRps ?? liveProbeMetrics.rps).toFixed(1))
      : null;
  const stoppedServiceNames = services.filter(
    (svc) => runningFor(data, svc) === 0 && servicePhase(data, svc) === "stopped",
  );
  const liveDemoDerived = useMemo(
    () =>
      authoring && !isPreviewMode
        ? deriveExerciseFromLiveActions(data.actions, stoppedServiceNames, locale)
        : null,
    [authoring, isPreviewMode, data.actions, stoppedServiceNames, locale],
  );
  const pausedServiceNames = services.filter((svc) => servicePhase(data, svc) === "paused");
  const faultedServices = isTerminalExecution ? [] : [...stoppedServiceNames, ...pausedServiceNames];
  const snapshotCount = data.snapshots?.length ?? 0;
  const healthyCount = Math.max(0, services.length - faultedServices.length);
  // The Runner reports LIVE a few seconds before the first probe frame arrives; do not present
  // placeholder zeros ("0 pods", STANDBY) as observed values during that warm-up window.
  const awaitingFirstTelemetry =
    data.executionStatus === "RUNNING" && !data.telemetry?.observedAt;
  const isPredictionRequired = Boolean(
    (data.exerciseCriteria as { predictionRequired?: boolean } | null | undefined)
      ?.predictionRequired ||
      data.exerciseEvaluation?.predictionRequired ||
      missionCard?.predictionRequired,
  );
  const exercisePredictionMode = String(
    (data.exerciseCriteria as { predictionMode?: string } | null | undefined)?.predictionMode ??
      data.exerciseEvaluation?.predictionMode ??
      missionCard?.predictionMode ??
      "BLAST_RADIUS",
  ).toUpperCase();
  const isRootCauseDiagnosis = exercisePredictionMode === "ROOT_CAUSE";
  const [wrongBlindStarts, setWrongBlindStarts] = useState(0);
  useEffect(() => {
    setWrongBlindStarts(0);
  }, [activeSessionId]);

  const exerciseMaxActions =
    data.maxActions ??
    (data.exerciseCriteria as { maxActions?: number | null } | null | undefined)?.maxActions ??
    missionCard?.maxActions ??
    null;
  // SET_LOAD is free of the change budget so students can test load freely without losing change slots.
  const exerciseActionsUsed =
    (data.actionsUsed ??
      data.actions.filter((a) => a.status !== "FAILED" && a.action !== "SET_LOAD").length) +
    wrongBlindStarts;
  const actionBudgetExhausted = Boolean(
    !authoring &&
      !isPreviewMode &&
      exerciseMaxActions != null &&
      exerciseActionsUsed >= exerciseMaxActions,
  );
  const rawMaxExtraReplicas =
    data.maxExtraReplicas ??
    (data.exerciseCriteria as { maxExtraReplicas?: number | null } | null | undefined)
      ?.maxExtraReplicas ??
    missionCard?.maxExtraReplicas ??
    null;
  const exerciseMaxExtraReplicas =
    typeof rawMaxExtraReplicas === "number" &&
    Number.isFinite(rawMaxExtraReplicas) &&
    rawMaxExtraReplicas >= 0
      ? rawMaxExtraReplicas
      : null;
  const exerciseExtraPodsUsed =
    typeof data.extraPodsUsed === "number"
      ? data.extraPodsUsed
      : (data.telemetry?.services ?? []).reduce(
          (sum, item) => sum + Math.max(0, (item.runningReplicas ?? item.replicas ?? 1) - 1),
          0,
        );
  const isBlindMode = Boolean(
    (data.exerciseCriteria as { blindMode?: boolean } | null | undefined)?.blindMode ||
      missionCard?.blindMode,
  );
  const needsPrediction =
    !isPreviewMode &&
    !authoring &&
    isPredictionRequired &&
    !(data.prediction?.predictedServices?.length) &&
    !hasConfirmedAction &&
    data.executionStatus === "RUNNING";
  // Direct Blind Outage Recovery & Direct Blind CPU Degradation: keep 3D 0x / CPU-limit spoilers hidden
  // without a separate chip-lock gate; students read Logs/Traces and tune Docker directly within budget.
  const isDirectBlindOutageRecovery = Boolean(
    !isPreviewMode &&
      !authoring &&
      data.executionStatus === "RUNNING" &&
      liveExerciseType === "CIRCUIT_BREAKER" &&
      isBlindMode &&
      !isPredictionRequired,
  );
  const isDirectBlindCpuTuning = Boolean(
    !isPreviewMode &&
      !authoring &&
      data.executionStatus === "RUNNING" &&
      liveExerciseType === "CONFIG_REGRESSION" &&
      isBlindMode &&
      !isPredictionRequired,
  );
  // Hide 3D/Telemetry stopped (0x) and CPU-throttled spoilers while blind diagnosis is active.
  const isBlindDiagnosisActive = Boolean(
    (needsPrediction && (isBlindMode || isRootCauseDiagnosis)) ||
      isDirectBlindOutageRecovery ||
      isDirectBlindCpuTuning,
  );
  const observabilityHandlersRef = useRef({
    onSelect: (svc: string) => {
      // Clicking the already-selected service toggles deselection cleanly.
      const nextSvc = svc && svc === canvasSelected ? "" : svc;
      studio.setService(nextSvc);
      setSelectedAuthorWire(null);
      if (nextSvc) {
        if (!authoring) setSetupPanel("service");
        else {
          applyGoalTargetService(nextSvc);
          if (setupPanel === "mission") setSetupPanel("presets");
          setBuilderStep("canvas");
        }
        setRightCardMode("service");
        setShowRight(true);
      }
    },
    onDropAuthorChip: (chipId: string, svc: string) => {
      studio.setService(svc);
      setSelectedAuthorWire(null);
      setSetupPanel("presets");
      setBuilderStep("canvas");
      setRightCardMode("service");
      setShowRight(true);
      authoring?.onApplyBlockChip?.(chipId as AuthorBlockChipId, svc);
    },
    onSelectEdge: (edge: { id: string; from: string; to: string }) => {
      setSelectedAuthorWire({ from: edge.from, to: edge.to });
      setSetupPanel("presets");
      setBuilderStep("canvas");
      setRightCardMode("service");
      setShowRight(true);
    },
    onConnect: connect,
    onDisconnect: disconnect,
    onQuickAction: quickAction,
  });
  observabilityHandlersRef.current = {
    onSelect: (svc: string) => {
      const nextSvc = svc && svc === canvasSelected ? "" : svc;
      studio.setService(nextSvc);
      setSelectedAuthorWire(null);
      if (nextSvc) {
        if (!authoring) setSetupPanel("service");
        else {
          applyGoalTargetService(nextSvc);
          if (setupPanel === "mission") setSetupPanel("presets");
          setBuilderStep("canvas");
        }
        setRightCardMode("service");
        setShowRight(true);
      }
    },
    onDropAuthorChip: (chipId: string, svc: string) => {
      studio.setService(svc);
      setSelectedAuthorWire(null);
      setSetupPanel("presets");
      setBuilderStep("canvas");
      setRightCardMode("service");
      setShowRight(true);
      authoring?.onApplyBlockChip?.(chipId as AuthorBlockChipId, svc);
    },
    onSelectEdge: (edge: { id: string; from: string; to: string }) => {
      setSelectedAuthorWire({ from: edge.from, to: edge.to });
      setSetupPanel("presets");
      setBuilderStep("canvas");
      setRightCardMode("service");
      setShowRight(true);
    },
    onConnect: connect,
    onDisconnect: disconnect,
    onQuickAction: quickAction,
  };
  const handleObservabilitySelect = useCallback((svc: string) => {
    observabilityHandlersRef.current.onSelect(svc);
  }, []);
  const handleObservabilityDropAuthorChip = useCallback((chipId: string, svc: string) => {
    observabilityHandlersRef.current.onDropAuthorChip(chipId, svc);
  }, []);
  const handleObservabilitySelectEdge = useCallback((edge: { id: string; from: string; to: string }) => {
    observabilityHandlersRef.current.onSelectEdge(edge);
  }, []);
  const handleObservabilityConnect = useCallback((from: string, to: string) => {
    observabilityHandlersRef.current.onConnect(from, to);
  }, []);
  const handleObservabilityDisconnect = useCallback((from: string, to: string) => {
    observabilityHandlersRef.current.onDisconnect(from, to);
  }, []);
  const handleObservabilityQuickAction = useCallback((command: StudioQuickAction) => {
    observabilityHandlersRef.current.onQuickAction(command);
  }, []);
  const hasAuthorBlockChip = Boolean(authoring?.onApplyBlockChip);
  const hasAuthoring = Boolean(authoring);

  const canvasData: Studio = useMemo(() => {
    if (!isBlindDiagnosisActive) return data;
    return {
      ...data,
      ...(data.topology
        ? {
            topology: {
              ...data.topology,
              blocks: data.topology.blocks.map((block) => ({
                ...block,
                initiallyStopped: false,
              })),
            },
          }
        : {}),
      ...(data.telemetry
        ? {
            telemetry: {
              ...data.telemetry,
              services: data.telemetry.services.map((svc) => ({
                ...svc,
                replicas: Math.max(1, svc.replicas ?? 1),
                runningReplicas: Math.max(1, svc.runningReplicas ?? 1),
                cpuQuotaPercent: 100,
                stats: [],
              })),
            },
          }
        : {}),
    };
  }, [isBlindDiagnosisActive, data]);
  const autoOpenedPredictionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!needsPrediction || !sessionId) return;
    if (autoOpenedPredictionRef.current === sessionId) return;
    autoOpenedPredictionRef.current = sessionId;
    setRightCardMode("service");
    setShowRight(true);
    if (isBlindDiagnosisActive) {
      setTab(liveExerciseType === "CONFIG_REGRESSION" ? "telemetry" : "logs");
      setBottomCollapsed(false);
    }
  }, [needsPrediction, isBlindDiagnosisActive, liveExerciseType, sessionId]);
  const rawMissionInstructions =
    missionCard?.instructions?.trim() ||
    authoring?.instructions?.trim() ||
    t(
      "Click any live microservice on the canvas to inject faults, scale replicas, observe live Change Impact, and capture a Snapshot.",
      "Bấm vào bất kỳ microservice đang chạy nào trên sơ đồ để tiêm lỗi, scale replica, quan sát Change Impact trực tiếp và chụp Snapshot.",
    );
  const effectiveMissionInstructions = useMemo(() => {
    if (authoring) return rawMissionInstructions;
    const exType = (data.exerciseCriteria as { exerciseType?: string } | null | undefined)
      ?.exerciseType?.toUpperCase();
    const isHiddenFaultMission =
      exType === "CIRCUIT_BREAKER" ||
      exType === "CONFIG_REGRESSION" ||
      (exType === "CUSTOM" && (isBlindMode || isRootCauseDiagnosis)) ||
      /chẩn đoán sự cố|tắt sẵn|pre-existing outage|stopped service|bóp cpu ngầm|cpu bottleneck/i.test(
        rawMissionInstructions,
      );
    if (!isHiddenFaultMission) return rawMissionInstructions;
    return rawMissionInstructions.replace(/\s*\(\s*[a-z0-9_,-]+-service(?:\s*,\s*[a-z0-9_,-]+)*\s*\)/gi, "");
  }, [authoring, data.exerciseCriteria, isBlindMode, isRootCauseDiagnosis, rawMissionInstructions]);

  return (
    <div
      data-testid="live-workbench"
      data-studio-style={studioStyle}
      data-studio-theme={isLight ? "light" : "dark"}
      data-theme={isLight ? "light" : "dark"}
      style={{ background: styleCfg.canvasBg }}
      className={
        expanded
          ? `fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden ${isLight ? "text-slate-900" : "dark text-slate-100"}`
          : `flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden ${isLight ? "text-slate-900" : "dark text-slate-100"}`
      }
    >
      {/* Original MAVIS Slim Single-Row Header */}
      <div
        className={`relative z-40 flex h-12 shrink-0 flex-nowrap items-center gap-2 border-b px-3 ${styleCfg.topBarClass}`}
      >
        {standaloneHeader?.left && (
          <>
            <div data-tour="studio-top-nav" className="flex shrink-0 items-center gap-2">
              {standaloneHeader.left}
            </div>
            <span
              className={`h-4 w-px shrink-0 ${isLight ? "bg-slate-200" : "bg-slate-800"}`}
              aria-hidden="true"
            />
          </>
        )}

        {(data.executionStatus === "RUNNING" ||
          isBooting ||
          isCancelling ||
          data.executionStatus === "COMPLETED" ||
          data.executionStatus === "CANCELLED" ||
          lastSessionFailed) && (
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11.5px] font-semibold ${
              isLight
                ? data.executionStatus === "RUNNING"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : isBooting || isQueued || isCancelling
                    ? "border-sky-300 bg-sky-50 text-sky-800"
                    : lastSessionFailed
                      ? "border-rose-300 bg-rose-50 text-rose-800"
                      : "border-slate-300 bg-slate-100 text-slate-700"
                : statusTone
            }`}
          >
            {isBooting || isQueued || isCancelling ? (
              <RefreshCw aria-hidden="true" className="size-3 animate-spin" />
            ) : (
              <span
                className={`size-2 rounded-full ${
                  data.executionStatus === "RUNNING"
                    ? "animate-pulse bg-emerald-500"
                    : lastSessionFailed
                      ? "bg-rose-500"
                      : "bg-slate-400"
                }`}
                aria-hidden="true"
              />
            )}
            {displayStatusLabel}
          </span>
        )}

        {/* Right Cluster: Live Metrics Popover + Theme Picker + Settings + Mode actions */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {authoring && authoring.saved && !missionDirty && (
            <span className="hidden items-center gap-1 text-xs font-medium text-emerald-600 xl:inline-flex">
              <Check aria-hidden="true" className="size-3.5" /> {t("Saved", "Đã lưu")}
            </span>
          )}

          {authoring &&
            data.executionStatus === "RUNNING" &&
            (hasConfirmedAction || stoppedServiceNames.length > 0) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={authoring.saving}
              onClick={() => {
                if (liveDemoDerived && authoring.onApplyLiveDemoAsExercise) {
                  authoring.onApplyLiveDemoAsExercise(liveDemoDerived);
                } else {
                  captureLiveCanvasAsExercise();
                }
              }}
              title={
                liveDemoDerived
                  ? `${t("Turn your live Docker actions into the graded Lab exercise", "Dùng trạng thái và thao tác vừa thử làm đề bài Lab")}: ${liveDemoDerived.summary}`
                  : t(
                      "Turn your live Docker actions into the graded Lab exercise",
                      "Dùng trạng thái và thao tác vừa thử làm đề bài Lab",
                    )
              }
              className="h-8 px-2.5 text-[12.5px]"
            >
              {authoring.saving
                ? t("Saving…", "Đang lưu…")
                : liveDemoDerived
                  ? t("Use live actions as exercise", "Dùng thao tác làm đề bài")
                  : t("Save Canvas", "Lưu trạng thái")}
            </Button>
          )}

          {/* Studio Live Guided Tour (?) Trigger + Comprehensive SE EN/VI Switcher */}
          <ScreenHelpTrigger
            screenId={authoring ? "studio-live-author" : "studio-live"}
            surfaceTheme={isLight ? "light" : "dark"}
            directStart
            onTriggerClick={() => {
              setTelemetryPopoverOpen(false);
              setStylePopoverOpen(false);
              setSettingsPopoverOpen(false);
            }}
            onStepChange={(stepId) => {
              if (stepId === "studio-author-builder" || stepId === "studio-inspector") {
                setRightCardMode("service");
                setShowRight(true);
              } else if (stepId === "studio-mission") {
                setMissionHidden(false);
                setMissionCollapsed(false);
              } else if (stepId === "studio-dock") {
                setBottomCollapsed(true);
              } else if (stepId === null && authoring) {
                setRightCardMode("service");
                setShowRight(true);
              }
            }}
            triggerClassName={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${styleCfg.topControlClass}`}
            iconClassName="size-4"
          />
          <div
            role="group"
            data-testid="studio-locale-toggle"
            data-tour="studio-locale-toggle"
            aria-label={t("Studio language", "Ngôn ngữ Studio")}
            className={`inline-flex h-8 shrink-0 items-center p-0.5 text-[11.5px] font-semibold ${styleCfg.tabTrackClass}`}
          >
            {(["en", "vi"] as const).map((lang) => {
              const active = locale === lang;
              return (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLocale(lang)}
                  title={
                    lang === "vi"
                      ? "Tiếng Việt chuẩn SE (giữ nguyên tên service & thuật ngữ kỹ thuật)"
                      : "Switch Studio UI to English"
                  }
                  className={`px-2 py-0.5 font-mono text-[11px] font-bold uppercase transition ${
                    active ? styleCfg.tabActiveClass : styleCfg.tabIdleClass
                  }`}
                >
                  {lang.toUpperCase()}
                </button>
              );
            })}
          </div>

          {/* Compact Live Metrics Summary & Session Switcher Popover (only when live Docker controls apply) */}
          {showLiveSessionControls && (
          <div data-tour="studio-telemetry-hud" className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setTelemetryPopoverOpen((open) => !open);
                setStylePopoverOpen(false);
                setSettingsPopoverOpen(false);
              }}
              className={`inline-flex h-8 items-center gap-2 whitespace-nowrap px-2.5 text-[12.5px] font-medium transition ${styleCfg.topControlClass}`}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span
                  className={`size-2 rounded-full ${
                    isBlindDiagnosisActive
                      ? "bg-amber-500"
                      : data.executionStatus === "RUNNING" && faultedServices.length > 0
                        ? "bg-rose-500"
                        : data.executionStatus === "RUNNING"
                          ? "bg-emerald-500"
                          : "bg-slate-400"
                  }`}
                  aria-hidden="true"
                />
                {isBlindDiagnosisActive
                  ? t("Blind Diagnosis", "Chẩn đoán ẩn")
                  : awaitingFirstTelemetry
                    ? t("Syncing telemetry…", "Đang đồng bộ telemetry…")
                    : data.executionStatus === "RUNNING"
                      ? `${healthyCount}/${services.length || 0}`
                      : `0/${services.length || 0}`}
              </span>
              {data.executionStatus === "RUNNING" && totalRunningReplicas > services.length && (
                <span className="hidden font-mono text-[11.5px] font-semibold md:inline">
                  · {totalRunningReplicas} pod
                </span>
              )}
              <span className={`hidden lg:inline ${isLight ? "text-slate-300" : "text-slate-600"}`}>·</span>
              <span className="hidden font-mono lg:inline">
                {data.executionStatus === "RUNNING"
                  ? awaitingFirstTelemetry
                    ? "…"
                    : liveRps != null
                      ? `${liveRps} rps`
                      : `${isBlindDiagnosisActive ? services.length : totalRunningReplicas} pods`
                  : data.executionStatus === "COMPLETED"
                    ? t("Sealed", "Đã niêm phong")
                    : t("Idle", "Chờ chạy")}
              </span>
              {data.executionStatus === "RUNNING" && liveP95Ms != null && (
                <span className="hidden font-mono xl:inline">· {liveP95Ms}ms</span>
              )}
              {data.executionStatus === "RUNNING" && liveErrorPct != null && (
                <span
                  className={`hidden font-mono font-semibold md:inline ${
                    liveErrorPct > 0
                      ? isLight ? "text-rose-600" : "text-rose-300"
                      : isLight ? "text-emerald-700" : "text-emerald-300"
                  }`}
                >
                  · {liveErrorPct}% err
                </span>
              )}
              <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
            </button>

            {telemetryPopoverOpen && (
              <div
                className={`absolute right-0 top-full z-40 mt-2 w-72 space-y-2.5 rounded-xl border p-3.5 shadow-xl ${
                  isLight
                    ? "border-slate-200 bg-white text-slate-900"
                    : "border-slate-700 bg-slate-950 text-slate-100"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {t("Runtime Session", "Phiên Docker & Cụm")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTelemetryPopoverOpen(false)}
                    className="rounded p-1 opacity-70 hover:opacity-100"
                    aria-label={t("Close", "Đóng")}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <p className="font-mono text-[11.5px] text-muted-foreground">
                  {data.executionStatus === "RUNNING"
                    ? isBlindDiagnosisActive
                      ? services.length
                      : totalRunningReplicas
                    : 0}{" "}
                  {t("running pods", "pod chạy")} · {snapshotCount}{" "}
                  {t("snapshots", "minh chứng")}
                </p>
                {showLiveSessionControls && (data.executionStatus === "RUNNING" || isBooting) && (
                  <div
                    className={`border-t pt-2 text-xs ${
                      isLight ? "border-slate-200" : "border-slate-800"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={cancel.isPending}
                      onClick={() => {
                        setTelemetryPopoverOpen(false);
                        if (
                          window.confirm(
                            t(
                              "Stop and cancel this live Docker session? Unsaved container state will be discarded.",
                              "Dừng và hủy phiên Docker đang chạy? Trạng thái chưa lưu trong container sẽ bị hủy bỏ.",
                            ),
                          )
                        ) {
                          void cancelStudio();
                        }
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium ${
                        isLight ? "text-rose-600 hover:bg-rose-50" : "text-rose-400 hover:bg-rose-950/40"
                      }`}
                    >
                      <span>{t("Stop & Cancel Session", "Dừng & Hủy phiên Docker")}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {recordingSteps > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingReplay}
              onClick={() => void stopAndSaveLiveReplay()}
              className={`h-8 px-2.5 font-mono text-xs font-semibold ${
                isLight
                  ? "border-rose-300 bg-rose-100 text-rose-800 hover:bg-rose-200"
                  : "border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
              }`}
            >
              <span className="mr-1.5 size-1.5 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
              REC {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:
              {String(recordingSeconds % 60).padStart(2, "0")} · {recordingSteps}
            </Button>
          )}

          {!hideSwitchToSandbox && onSwitchToSandbox && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={onSwitchToSandbox}
            >
              {t("Switch to Sandbox", "Chuyển sang Sandbox")}
            </Button>
          )}

          {/* Theme Switcher + Workspace Settings Grouped Together for Clean Spotlight */}
          <div data-tour="studio-top-right-tools" className="flex shrink-0 items-center gap-1.5">
          {/* 4-Style Architectural Visual Switcher (Daylight Cloud / Blueprint / Tactile Pop / Control Glass) */}
          <div data-tour="studio-style-picker" className="relative">
            <button
              type="button"
              aria-label={t("Studio visual style", "Chọn phong cách Studio")}
              title={t("Studio visual style", "Chọn phong cách Studio")}
              onClick={() => {
                setStylePopoverOpen((open) => !open);
                setTelemetryPopoverOpen(false);
                setSettingsPopoverOpen(false);
              }}
              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] font-semibold transition ${
                stylePopoverOpen
                  ? `${styleCfg.controlRadiusClass} border ${styleCfg.controlActiveClass}`
                  : styleCfg.topControlClass
              }`}
            >
              <Palette className="size-3.5 opacity-80" aria-hidden="true" />
              <span className="hidden 2xl:inline">{t(styleCfg.name, styleCfg.nameVi)}</span>
              <ChevronDown className="size-3 opacity-60" aria-hidden="true" />
            </button>

            {stylePopoverOpen && (
              <div
                aria-label={t("Choose Studio Style", "Chọn phong cách Studio")}
                className={`absolute right-0 top-full z-40 mt-2 w-[300px] space-y-2.5 p-3 ${styleCfg.floatingCardClass}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {t("Studio Theme", "Giao diện Studio")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStylePopoverOpen(false)}
                    className="rounded p-1 opacity-70 hover:opacity-100"
                    aria-label={t("Close", "Đóng")}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {STUDIO_STYLE_LIST.map((id) => {
                    const item = STUDIO_STYLES[id];
                    const active = studioStyle === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setStylePersisted(id);
                          setStylePopoverOpen(false);
                        }}
                        className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
                          active
                            ? "border-primary ring-2 ring-primary/30"
                            : isLight
                              ? "border-slate-200 hover:border-slate-400"
                              : "border-slate-700 hover:border-slate-500"
                        }`}
                      >
                        <div
                          style={{ background: item.canvasBgCss }}
                          className="relative flex h-14 w-full items-center justify-center overflow-hidden border-b border-black/10 px-2"
                        >
                          {id === "control" ? (
                            <div className="flex items-center gap-2">
                              <div className="h-6 w-12 overflow-hidden rounded-md border border-sky-400/50 bg-slate-900/95 shadow">
                                <div className="h-1 w-full bg-sky-400" />
                                <div className="px-1 pt-0.5 text-[7px] font-bold text-slate-100">API</div>
                              </div>
                              <div className="h-0.5 w-3 bg-emerald-400" />
                              <div className="h-6 w-12 overflow-hidden rounded-md border border-emerald-400/50 bg-slate-900/95 shadow">
                                <div className="h-1 w-full bg-emerald-400" />
                                <div className="px-1 pt-0.5 text-[7px] font-bold text-slate-100">DB</div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <div className="h-6 w-12 overflow-hidden rounded-lg border border-sky-200 bg-white shadow-sm">
                                <div className="h-1 w-full bg-sky-500" />
                                <div className="px-1 pt-0.5 text-[7px] font-bold text-slate-800">API</div>
                              </div>
                              <div className="h-0.5 w-3 rounded bg-emerald-500" />
                              <div className="h-6 w-12 overflow-hidden rounded-lg border border-emerald-200 bg-white shadow-sm">
                                <div className="h-1 w-full bg-emerald-500" />
                                <div className="px-1 pt-0.5 text-[7px] font-bold text-slate-800">DB</div>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className={`p-2 ${isLight ? "bg-white" : "bg-slate-900/90"}`}>
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-[12px] font-bold">
                              {t(item.name, item.nameVi)}
                            </span>
                            {active && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-tight text-muted-foreground">
                            {t(item.tagline, item.taglineVi)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Workspace Options Popover Trigger */}
          <div data-tour="studio-settings-btn" className="relative">
            <button
              type="button"
              aria-label={t("Studio settings", "Cài đặt Studio")}
              title={t("Studio settings", "Cài đặt Studio")}
              onClick={() => {
                setSettingsPopoverOpen((open) => !open);
                setStylePopoverOpen(false);
                setTelemetryPopoverOpen(false);
              }}
              className={`inline-flex h-8 w-8 items-center justify-center transition ${
                settingsPopoverOpen
                  ? `${styleCfg.controlRadiusClass} border ${styleCfg.controlActiveClass}`
                  : styleCfg.topControlClass
              }`}
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </button>

            {settingsPopoverOpen && (
              <div
                className={`absolute right-0 top-full z-40 mt-2 w-72 space-y-2.5 p-3.5 ${styleCfg.floatingCardClass} ${
                  isLight ? "!bg-white/98" : "!bg-[#0b1222]/98"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {t("Workspace Panels", "Hiển thị & Bảng điều khiển")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSettingsPopoverOpen(false)}
                    className="rounded p-1 opacity-70 hover:opacity-100"
                    aria-label={t("Close", "Đóng")}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Panel Toggles */}
                <div className="space-y-1 text-xs">
                  <button
                    type="button"
                    aria-pressed={showRight}
                    onClick={() => {
                      setShowRight((v) => !v);
                      setSettingsPopoverOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                      isLight ? "hover:bg-slate-100" : "hover:bg-slate-800"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <PanelRight className="size-3.5" aria-hidden="true" />
                      {authoring
                        ? t("Visual Builder Panel", "Bảng soạn bài 3D")
                        : t("Service Controls Card", "Bảng điều khiển service")}
                    </span>
                    <span className="font-mono text-xs text-primary">{showRight ? "ON" : "OFF"}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showLeft}
                    onClick={() => {
                      setShowLeft((v) => !v);
                      setSettingsPopoverOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                      isLight ? "hover:bg-slate-100" : "hover:bg-slate-800"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <PanelLeft className="size-3.5" aria-hidden="true" />
                      {t("Service List Sidebar", "Thanh danh sách service")}
                    </span>
                    <span className="font-mono text-xs text-primary">{showLeft ? "ON" : "OFF"}</span>
                  </button>
                  {!authoring && (
                    <button
                      type="button"
                      aria-pressed={!missionHidden}
                      onClick={() => {
                        if (missionHidden) {
                          setMissionHidden(false);
                          setMissionCollapsed(false);
                        } else {
                          setMissionHidden(true);
                        }
                        setSettingsPopoverOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                        isLight ? "hover:bg-slate-100" : "hover:bg-slate-800"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Target className="size-3.5" aria-hidden="true" />
                        {t("Mission Card", "Thẻ đề bài")}
                      </span>
                      <span
                        className={`font-mono text-xs font-semibold ${
                          !missionHidden ? "text-primary" : "text-muted-foreground"
                        }`}
                      >
                        {!missionHidden ? "ON" : "OFF"}
                      </span>
                    </button>
                  )}
                </div>

                {/* 3D Floating Tag Toggles (stay open so lecturer/student can toggle both cleanly) */}
                <div
                  className={`space-y-1 border-t pt-2 text-xs ${
                    isLight ? "border-slate-200" : "border-slate-800"
                  }`}
                >
                  <p className="px-2.5 pb-0.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                    {t("3D Canvas Tags", "Nhãn nổi trên sơ đồ 3D")}
                  </p>
                  <button
                    type="button"
                    data-testid="toggle-3d-node-tags"
                    aria-pressed={showNodeTags}
                    onClick={toggleNodeTagsPersisted}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                      isLight ? "hover:bg-slate-100" : "hover:bg-slate-800"
                    }`}
                  >
                    <span>{t("Service tags (3D)", "Nhãn tên service (3D)")}</span>
                    <span
                      className={`font-mono text-xs font-semibold ${
                        showNodeTags ? "text-primary" : "text-muted-foreground"
                      }`}
                    >
                      {showNodeTags ? "ON" : "OFF"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="toggle-3d-edge-tags"
                    aria-pressed={showEdgeTags}
                    onClick={toggleEdgeTagsPersisted}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                      isLight ? "hover:bg-slate-100" : "hover:bg-slate-800"
                    }`}
                  >
                    <span>{t("Path & impact tags", "Nhãn đường gọi & Impact")}</span>
                    <span
                      className={`font-mono text-xs font-semibold ${
                        showEdgeTags ? "text-primary" : "text-muted-foreground"
                      }`}
                    >
                      {showEdgeTags ? "ON" : "OFF"}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>

          {standaloneHeader?.right && (
            <div data-tour="studio-author-actions" className="flex shrink-0 items-center gap-1.5">
              {standaloneHeader.right}
            </div>
          )}

          {!standalone && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={expanded ? "Exit fullscreen Studio Live" : "Expand Studio Live fullscreen"}
              title={expanded ? "Exit fullscreen (Esc)" : "Expand fullscreen"}
              onClick={() => setExpanded((value) => !value)}
              className="h-8 px-2"
            >
              {expanded ? (
                <Minimize2 aria-hidden="true" className="size-4" />
              ) : (
                <Maximize2 aria-hidden="true" className="size-4" />
              )}
            </Button>
          )}
        </div>
      </div>

      {/* GonnaCrash Canvas-First Full-Bleed Workspace with Floating Contextual Islands */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {showLeft && (
          <>
            <aside
              ref={leftAsideRef}
              style={{
                width: leftWidth,
                scrollbarWidth: "thin",
                scrollbarColor: isLight ? "#cbd5e1 #ffffff" : "#334155 #0b101b",
              }}
              className={`h-full shrink-0 overflow-x-hidden overflow-y-auto border-r p-2.5 ${
                isLight ? "border-slate-200 bg-white text-slate-900" : "border-slate-800 bg-[#0b101b] text-slate-100"
              }`}
            >
              <LiveSandboxParity
                data={canvasData}
                selected={canvasSelected}
                busy={isPreviewMode ? false : busy}
                onSelect={(svc) => {
                  // Clicking the already-selected service toggles deselection cleanly.
                  const nextSvc = svc && svc === canvasSelected ? "" : svc;
                  studio.setService(nextSvc);
                  setSelectedAuthorWire(null);
                  if (nextSvc) {
                    if (!authoring) setSetupPanel("service");
                    else {
                      applyGoalTargetService(nextSvc);
                      if (setupPanel === "mission") setSetupPanel("presets");
                      setBuilderStep("canvas");
                    }
                    setRightCardMode("service");
                    setShowRight(true);
                  }
                }}
                onCommand={dispatchCommand}
                sections={["library"]}
                compact
                label="Live block library"
                studioStyle={studioStyle}
                authoring={authoringWithBlast}
                activeSetupPanel={setupPanel}
                onSelectSetupPanel={(panel) => {
                  setSetupPanel(panel);
                  if (authoring) {
                    setBuilderStep(panel === "mission" ? "review" : "canvas");
                  }
                  setRightCardMode("service");
                  setShowRight(true);
                }}
              />
            </aside>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Resize blocks panel"
              aria-valuenow={leftWidth}
              aria-valuemin={180}
              aria-valuemax={560}
              title={t("Drag to resize panel · Double-click to hide", "Kéo để chỉnh chiều rộng · Nhấp đúp để ẩn")}
              onPointerDown={(event) => startResize("left", event)}
              onDoubleClick={() => setShowLeft(false)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  setLeftWidth((w) => Math.min(560, w + 20));
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  setLeftWidth((w) => Math.max(180, w - 20));
                }
              }}
              className={`group flex w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors hover:bg-primary/20 ${
                resizingAxis === "left" ? "bg-primary/25" : "bg-transparent"
              }`}
            >
              <span
                className={`h-12 w-0.5 rounded-full transition-colors ${
                  resizingAxis === "left" ? "bg-primary" : "bg-slate-400/35 group-hover:bg-primary"
                }`}
              />
            </div>
          </>
        )}

        {/* Center Full-Bleed Interactive Live Canvas + Slide-Up Telemetry/Logs Drawer */}
        <div
          style={{ background: styleCfg.canvasBg }}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <div ref={graphRef} data-tour="studio-canvas" className="relative min-h-[240px] min-w-0 flex-1 overflow-hidden">
            {((state.isError || studio.browserOffline) || studio.sseExhausted || studio.sseEvicted || studio.sseRetryAttempt > 0) &&
              state.data &&
              !isTerminalExecution && !data.finishRequested && (
              <div
                role={studio.sseExhausted || studio.sseEvicted || state.isError || studio.browserOffline ? "alert" : "status"}
                className={`absolute left-1/2 top-4 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-full border border-amber-400/70 px-4 py-1.5 text-xs font-medium shadow-lg ${
                  isLight ? "bg-amber-50 text-amber-900" : "bg-amber-950/90 text-amber-100"
                }`}
              >
                <span>
                  {studio.browserOffline
                    ? t(
                        "You are offline — keeping last live view until connectivity returns.",
                        "Mất kết nối mạng — đang giữ khung hình gần nhất cho tới khi có mạng trở lại.",
                      )
                    : studio.sseEvicted
                      ? t(
                          "Live stream moved to another open tab (max 8 concurrent tabs per session).",
                          "Luồng dữ liệu trực tiếp đã chuyển sang tab khác (tối đa 8 tab cùng xem một phiên).",
                        )
                      : studio.sseExhausted
                        ? t(
                            "Live telemetry stream disconnected after repeated retries. Click Reconnect stream to resume real-time updates.",
                            "Không thể duy trì luồng dữ liệu trực tiếp sau nhiều lần thử. Bấm Kết nối lại luồng để nhận chỉ số thời gian thực.",
                          )
                        : studio.sseRetryAttempt > 0
                          ? t(
                              `Live stream interrupted — keeping last view while reconnecting (attempt ${studio.sseRetryAttempt}/8)…`,
                              `Luồng dữ liệu tạm gián đoạn — đang tự kết nối lại (lần ${studio.sseRetryAttempt}/8)…`,
                            )
                          : t(
                              "Connection interrupted — keeping last live view while retrying…",
                              "Kết nối tạm gián đoạn — đang giữ trạng thái gần nhất và thử lại…",
                            )}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={studio.browserOffline}
                  className="h-6 px-2 text-xs disabled:opacity-45"
                  onClick={() => {
                    studio.reconnectStream();
                    void state.refetch();
                  }}
                >
                  {t("Reconnect stream", "Kết nối lại luồng")}
                </Button>
              </div>
            )}
            {state.isError && !state.data && !state.isFetching && !starting ? (
              <div className="p-6">
                <ErrorState error={state.error} onRetry={() => void state.refetch()} />
              </div>
            ) : data.services.length > 0 || data.topology ? (
              <StudioObservability
                data={canvasData}
                selected={canvasSelected}
                onSelect={handleObservabilitySelect}
                busy={isPreviewMode ? false : busy}
                canvasOnly
                defaultView="3D"
                studioStyle={studioStyle}
                surfaceTheme={isLight ? "light" : "dark"}
                showNodeTags={showNodeTags}
                showEdgeTags={showEdgeTags}
                rightPanelInsetPx={computeRightPanelInsetPx(
                  showRight,
                  rightCardMode,
                  rightWidth,
                  rightOffset.x,
                )}
                nodeNames={nodeNames}
                {...(configuredEdges && configuredEdges.length > 0 ? { configuredEdges } : {})}
                {...(authorHighlights ? { authorHighlights } : {})}
                {...(hasAuthorBlockChip ? { onDropAuthorChip: handleObservabilityDropAuthorChip } : {})}
                {...(hasAuthoring ? { onSelectEdge: handleObservabilitySelectEdge } : {})}
                onConnect={handleObservabilityConnect}
                onDisconnect={handleObservabilityDisconnect}
                onQuickAction={handleObservabilityQuickAction}
              />
            ) : isBooting ? (
              <div
                className={`grid h-full place-items-center p-6 pb-20 text-center ${
                  !authoring && !missionHidden ? "md:pl-[360px]" : ""
                } ${showRight ? "lg:pr-[360px]" : ""}`}
              >
                <div className={`max-w-sm space-y-2.5 p-5 ${styleCfg.floatingCardClass}`}>
                  <RefreshCw aria-hidden="true" className="mx-auto size-7 animate-spin text-primary" />
                  <p className="text-sm font-bold">
                    {t("Starting Docker Studio containers…", "Đang khởi động các container Docker Studio…")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Live 3D topology will appear automatically once containers are ready.", "Sơ đồ 3D trực tiếp sẽ tự động hiển thị ngay khi container sẵn sàng.")}
                  </p>
                </div>
              </div>
            ) : (
              <div
                className={`grid h-full place-items-center p-6 pb-20 text-center ${
                  !authoring && !missionHidden ? "md:pl-[360px]" : ""
                } ${showRight ? "lg:pr-[360px]" : ""}`}
              >
                <div className={`max-w-sm space-y-3 p-6 ${styleCfg.floatingCardClass}`}>
                  <Server aria-hidden="true" className="mx-auto size-8 text-primary" />
                  <p className="text-base font-bold">
                    {t("No live Docker session running yet", "Chưa có phiên Docker chạy trực tiếp")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Start the live sandbox to boot the real microservices on this canvas.", "Bấm Chạy Docker để khởi động các microservice thật ngay trên sơ đồ này.")}
                  </p>
                  {onStartSession ? (
                    <Button type="button" size="sm" disabled={isBooting} onClick={onStartSession}>
                      {t("Run Docker", "Chạy Docker")}
                    </Button>
                  ) : (
                    <Button asChild size="sm">
                      <Link href={startHref}>
                        {projectName
                          ? t(`Prepare and start ${projectName}`, `Chuẩn bị và chạy ${projectName}`)
                          : t("Prepare and start Live project", "Chuẩn bị và chạy dự án Live")}
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* LEFT VERTICAL FLOATING TOOL RAIL (Original MAVIS Architecture Workbench — Figma/Miro Style) */}
            <nav
              data-tour="studio-tool-rail"
              aria-label={t("Studio tools", "Công cụ Studio")}
              className={`pointer-events-auto absolute top-4 left-4 z-20 flex flex-col items-center gap-1.5 p-1.5 ${styleCfg.railClass}`}
            >
              {showLiveSessionControls && (
              <button
                type="button"
                data-tour="studio-tool-mission"
                title={t("Mission & Pass Criteria", "Mục tiêu & Tiêu chí")}
                aria-label={t("Mission & Pass Criteria", "Mục tiêu & Tiêu chí")}
                aria-pressed={!missionHidden}
                onClick={() => {
                  if (missionHidden) {
                    setMissionHidden(false);
                    setMissionCollapsed(false);
                  } else {
                    setMissionHidden(true);
                  }
                }}
                className={`relative grid size-9 place-items-center transition ${
                  !missionHidden ? styleCfg.railActiveClass : styleCfg.railIdleClass
                }`}
              >
                <Target className="size-4" aria-hidden="true" />
              </button>
              )}

              <button
                type="button"
                data-tour="studio-tool-services"
                title={
                  authoring
                    ? t("Scenario & Block Setup", "Thiết lập Kịch bản & Block")
                    : t("Services & Controls", "Điều khiển Services")
                }
                aria-label={
                  authoring
                    ? t("Scenario & Block Setup", "Thiết lập Kịch bản & Block")
                    : t("Services & Controls", "Điều khiển Services")
                }
                aria-pressed={showRight && rightCardMode === "service"}
                onClick={() => {
                  if (authoring) {
                    setSetupPanel("presets");
                    setRightCardMode("service");
                    setShowRight((open) => (rightCardMode === "service" ? !open : true));
                  } else {
                    setRightCardMode("service");
                    setShowRight((open) => (rightCardMode === "service" ? !open : true));
                  }
                }}
                className={`relative grid size-9 place-items-center transition ${
                  showRight && rightCardMode === "service"
                    ? styleCfg.railActiveClass
                    : styleCfg.railIdleClass
                }`}
              >
                <Layers className="size-4" aria-hidden="true" />
              </button>

              {authoring && !isPreviewMode && (
                <button
                  type="button"
                  data-tour="studio-tool-diagnostics"
                  title={t("Impact & Root Cause Diagnostics", "Chẩn đoán Change Impact")}
                  aria-label={t("Impact & Root Cause Diagnostics", "Chẩn đoán Change Impact")}
                  aria-pressed={showRight && rightCardMode === "diagnostics"}
                  onClick={() => {
                    setRightCardMode("diagnostics");
                    setShowRight((open) => (rightCardMode === "diagnostics" ? !open : true));
                  }}
                  className={`relative grid size-9 place-items-center transition ${
                    showRight && rightCardMode === "diagnostics"
                      ? styleCfg.railActiveClass
                      : styleCfg.railIdleClass
                  }`}
                >
                  <Lightbulb className="size-4" aria-hidden="true" />
                  {faultedServices.length > 0 && (
                    <span
                      className={`absolute top-1 right-1 size-2 rounded-full bg-amber-500 ring-2 ${
                        isLight ? "ring-white" : "ring-slate-900"
                      }`}
                    />
                  )}
                </button>
              )}

              {showLiveSessionControls && (
                <>
                  <span className={`my-0.5 h-px w-6 ${styleCfg.dividerClass}`} aria-hidden="true" />

                  <button
                    type="button"
                    title={t("Logs & Traces", "Log & Trace")}
                    aria-label={t("Logs & Traces", "Log & Trace")}
                    aria-pressed={!bottomCollapsed && tab === "logs"}
                    onClick={() => {
                      if (!bottomCollapsed && tab === "logs") {
                        setBottomCollapsed(true);
                      } else {
                        setTab("logs");
                        setBottomCollapsed(false);
                      }
                    }}
                    className={`relative grid size-9 place-items-center transition ${
                      !bottomCollapsed && tab === "logs"
                        ? styleCfg.railActiveClass
                        : styleCfg.railIdleClass
                    }`}
                  >
                    <Terminal className="size-4" aria-hidden="true" />
                    {logsAndTracesCount > 0 && (
                      <span
                        style={{ fontSize: 9, lineHeight: 1 }}
                        className={`pointer-events-none absolute -top-1 -right-1 rounded-full px-1 py-0.5 font-mono font-bold ${styleCfg.railBadgeClass}`}
                      >
                        {logsAndTracesCount > 99 ? "99+" : logsAndTracesCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    title={t("Snapshots & History", "Lịch sử Snapshot")}
                    aria-label={t("Snapshots & History", "Lịch sử Snapshot")}
                    aria-pressed={!bottomCollapsed && tab === "snapshots"}
                    onClick={() => {
                      if (!bottomCollapsed && tab === "snapshots") {
                        setBottomCollapsed(true);
                      } else {
                        setTab("snapshots");
                        setBottomCollapsed(false);
                      }
                    }}
                    className={`relative grid size-9 place-items-center transition ${
                      !bottomCollapsed && tab === "snapshots"
                        ? styleCfg.railActiveClass
                        : styleCfg.railIdleClass
                    }`}
                  >
                    <History className="size-4" aria-hidden="true" />
                    {snapshotCount + liveReplays.length > 0 && (
                      <span
                        style={{ fontSize: 9, lineHeight: 1 }}
                        className={`pointer-events-none absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full px-1 py-0.5 font-mono font-bold ${styleCfg.railBadgeClass}`}
                      >
                        {snapshotCount + liveReplays.length}
                      </span>
                    )}
                  </button>
                </>
              )}
            </nav>

            {/* MODERN MAVIS MISSION CARD (Docked cleanly beside Left Rail — Freely Draggable & Resizable) */}
            {showLiveSessionControls && !missionHidden && (
              <div
                ref={missionCardRef}
                data-tour="studio-mission"
                aria-label={t("Lab Mission", "Mục tiêu Lab")}
                onPointerDown={() => setFrontPanel((prev) => (prev === "mission" ? prev : "mission"))}
                style={{
                  left: 70 + missionOffset.x,
                  top: 16 + missionOffset.y,
                  width: missionWidth,
                  // Reserve room for the floating 2D/3D viewport pill (bottom 72px + ~30px tall) so the expanded
                  // mission card can never cover the view-switch controls when the dock is open or closed.
                  maxHeight: `calc(100% - ${Math.max(16, 16 + missionOffset.y) + Math.max(bottomCollapsed ? 76 : 16, 112)}px)`,
                  ...(missionHeight != null && !missionCollapsed ? { height: missionHeight } : {}),
                }}
                className={`pointer-events-auto absolute flex max-h-[calc(100%-2rem)] max-w-[calc(100%-1rem)] flex-col overflow-hidden ${
                  frontPanel === "mission" ? "z-30" : "z-20"
                } ${styleCfg.missionCardClass}`}
              >
                <div
                  ref={missionCardContentRef}
                  data-testid="studio-mission-zoom-root"
                  style={{ zoom: missionPanelZoom }}
                  className="flex min-h-0 w-full flex-auto flex-col overflow-hidden"
                >
                <div className={`h-1.5 w-full shrink-0 ${styleCfg.missionAccentClass}`} aria-hidden="true" />
                <div
                  data-drag-handle="mission"
                  title={t("Drag to move · Double-click to reset position", "Kéo để di chuyển · Nhấp đúp để về vị trí cũ")}
                  onPointerDown={(event) => startPanelDrag("mission", event)}
                  onDoubleClick={() => setMissionOffset({ x: 0, y: 0 })}
                  className="flex shrink-0 cursor-grab items-center justify-between gap-2 px-3 py-2.5 select-none active:cursor-grabbing"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-bold tracking-tight">
                    <GripVertical className="size-3.5 shrink-0 opacity-45" aria-hidden="true" />
                    <Target className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate">{t("Lab Mission", "Mục tiêu Lab")}</span>
                    {!authoring && exerciseMaxActions != null && (
                      <span
                        data-testid="mission-action-budget-badge"
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          actionBudgetExhausted
                            ? isLight
                              ? "border-rose-300 bg-rose-50 text-rose-700"
                              : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                            : exerciseMaxActions - exerciseActionsUsed <= 1
                              ? isLight
                                ? "border-amber-300 bg-amber-50 text-amber-800"
                                : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                              : isLight
                                ? "border-sky-300 bg-sky-50 text-sky-800"
                                : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                        }`}
                      >
                        {exerciseActionsUsed}/{exerciseMaxActions}
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setMissionCollapsed((c) => !c)}
                      aria-label={missionCollapsed ? t("Expand mission", "Mở rộng mục tiêu") : t("Collapse mission", "Thu gọn mục tiêu")}
                      className={`rounded p-1 opacity-70 hover:opacity-100 ${isLight ? "hover:bg-black/5" : "hover:bg-white/10"}`}
                    >
                      {missionCollapsed ? (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="size-3.5" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMissionHidden(true)}
                      aria-label={t("Hide mission card", "Ẩn thẻ mục tiêu")}
                      className={`rounded p-1 opacity-70 hover:opacity-100 ${isLight ? "hover:bg-black/5" : "hover:bg-white/10"}`}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {!missionCollapsed && (
                  <div className={`min-h-0 flex-1 space-y-2.5 overflow-y-auto border-t px-3.5 pt-2.5 pb-3 text-[12.5px] leading-relaxed ${isLight ? "border-slate-200/80" : "border-slate-800"}`}>
                    {(() => {
                      const parsed = parseMissionInstructions(effectiveMissionInstructions);
                      if (!parsed.goal && parsed.steps.length === 0) {
                        return (
                          <p className={`whitespace-pre-line ${isLight ? "font-medium text-slate-700" : "font-medium text-slate-200"}`}>
                            {effectiveMissionInstructions}
                          </p>
                        );
                      }
                      return (
                        <div className="space-y-2">
                          {parsed.goal && (
                            <div
                              className={`rounded-lg border px-2.5 py-2 ${
                                isLight
                                  ? "border-sky-200/90 bg-sky-50/75 text-slate-800"
                                  : "border-sky-500/30 bg-sky-950/35 text-slate-100"
                              }`}
                            >
                              <p
                                className={`text-[10px] font-bold tracking-wider uppercase ${
                                  isLight ? "text-sky-700" : "text-sky-300"
                                }`}
                              >
                                {t("Goal", "Mục tiêu")}
                              </p>
                              <p className="mt-0.5 font-medium leading-snug">{parsed.goal}</p>
                            </div>
                          )}
                          {parsed.steps.length > 0 && (
                            <ol className="space-y-1.5">
                              {parsed.steps.map((stepText, idx) => (
                                <li key={`${idx}-${stepText.slice(0, 16)}`} className="flex items-start gap-2">
                                  <span
                                    className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                                      isLight
                                        ? "bg-slate-900 text-white"
                                        : "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40"
                                    }`}
                                  >
                                    {idx + 1}
                                  </span>
                                  <span className={isLight ? "text-slate-700" : "text-slate-200"}>
                                    {stepText}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          )}
                          {parsed.notes.length > 0 && (
                            <p className={`whitespace-pre-line text-[12px] ${isLight ? "text-slate-600" : "text-slate-300"}`}>
                              {parsed.notes.join("\n")}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    {studio.cancelledWhileQueued && (
                      <p
                        role="status"
                        className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium ${
                          isLight
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {t(
                            "Your queued session was cancelled because the tab was inactive. Click Run again.",
                            "Phiên chờ đã bị hủy do tab không hoạt động. Hãy bấm Run lại.",
                          )}
                        </span>
                      </p>
                    )}
                    {needsPrediction && (
                      <p
                        role="status"
                        className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium ${
                          isLight
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {isRootCauseDiagnosis
                            ? t(
                                "Lock your root-cause diagnosis before your first repair action.",
                                "Hãy khóa chẩn đoán nguyên nhân gốc trước thao tác sửa đầu tiên.",
                              )
                            : t(
                                "Lock your impact prediction before your first action.",
                                "Hãy khóa dự đoán tác động trước thao tác đầu tiên.",
                              )}
                        </span>
                      </p>
                    )}
                    {!authoring && (() => {
                      const criteriaObj = data.exerciseCriteria as
                        | {
                            maxErrorRatePercent?: number | null;
                            maxP95Ms?: number | null;
                          }
                        | null
                        | undefined;
                      const targetErrMax =
                        typeof criteriaObj?.maxErrorRatePercent === "number" &&
                        Number.isFinite(criteriaObj.maxErrorRatePercent)
                          ? criteriaObj.maxErrorRatePercent
                          : null;
                      const targetP95Max =
                        typeof criteriaObj?.maxP95Ms === "number" &&
                        Number.isFinite(criteriaObj.maxP95Ms) &&
                        criteriaObj.maxP95Ms > 0
                          ? criteriaObj.maxP95Ms
                          : null;
                      const liveProbe = data.executionStatus === "RUNNING" ? data.telemetry?.probe : null;
                      const liveErrPct =
                        liveProbe && typeof liveProbe.errorRatePercent === "number"
                          ? Number(liveProbe.errorRatePercent.toFixed(1))
                          : null;
                      const liveP95 =
                        liveProbe && typeof liveProbe.p95Ms === "number"
                          ? Math.round(liveProbe.p95Ms)
                          : null;
                      const errMet = targetErrMax != null && liveErrPct != null && liveErrPct <= targetErrMax;
                      const p95Met = targetP95Max != null && liveP95 != null && liveP95 <= targetP95Max;
                      return (
                      <ul
                        data-testid="studio-mission-checklist"
                        className="space-y-1.5 border-t border-border/50 pt-2 text-[12px]"
                      >
                        {isPredictionRequired && (
                          <li className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {isRootCauseDiagnosis
                                ? t("Lock root-cause diagnosis", "Khóa chẩn đoán nguyên nhân gốc")
                                : t("Lock impact prediction", "Khóa dự đoán tác động")}
                            </span>
                            <span
                              className={`font-bold ${
                                data.prediction ? (isLight ? "text-emerald-600" : "text-emerald-400") : "opacity-50"
                              }`}
                            >
                              {data.prediction ? "✓" : "○"}
                            </span>
                          </li>
                        )}
                        {targetErrMax != null && (
                          <li className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {t(`Error rate ≤ ${targetErrMax}%`, `Tỉ lệ lỗi ≤ ${targetErrMax}%`)}
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                liveErrPct == null
                                  ? "opacity-50"
                                  : errMet
                                    ? isLight
                                      ? "text-emerald-600"
                                      : "text-emerald-400"
                                    : isLight
                                      ? "text-rose-600"
                                      : "text-rose-400"
                              }`}
                            >
                              {liveErrPct == null ? "—" : errMet ? `${liveErrPct}% ✓` : `${liveErrPct}%`}
                            </span>
                          </li>
                        )}
                        {targetP95Max != null && (
                          <li className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {t(`p95 latency ≤ ${targetP95Max}ms`, `Độ trễ p95 ≤ ${targetP95Max}ms`)}
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                liveP95 == null
                                  ? "opacity-50"
                                  : p95Met
                                    ? isLight
                                      ? "text-emerald-600"
                                      : "text-emerald-400"
                                    : isLight
                                      ? "text-amber-600"
                                      : "text-amber-400"
                              }`}
                            >
                              {liveP95 == null ? "—" : p95Met ? `${liveP95}ms ✓` : `${liveP95}ms`}
                            </span>
                          </li>
                        )}
                        {exerciseMaxActions != null && (
                          <li className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {t("Change budget", "Ngân sách lệnh")}
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                actionBudgetExhausted
                                  ? isLight
                                    ? "text-rose-600"
                                    : "text-rose-400"
                                  : isLight
                                    ? "text-sky-700"
                                    : "text-sky-300"
                              }`}
                            >
                              {exerciseActionsUsed}/{exerciseMaxActions}
                            </span>
                          </li>
                        )}
                        {exerciseMaxExtraReplicas != null && (
                          <li className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {t("Extra pod quota", "Kho pod mở rộng")}
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                exerciseExtraPodsUsed >= exerciseMaxExtraReplicas
                                  ? isLight
                                    ? "text-rose-600"
                                    : "text-rose-400"
                                  : isLight
                                    ? "text-sky-700"
                                    : "text-sky-300"
                              }`}
                            >
                              +{exerciseExtraPodsUsed}/+{exerciseMaxExtraReplicas}
                            </span>
                          </li>
                        )}
                        <li className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {t("Run a live Docker action", "Thực hiện 1 thao tác Docker")}
                          </span>
                          <span
                            className={`font-bold ${
                              hasConfirmedAction ? (isLight ? "text-emerald-600" : "text-emerald-400") : "opacity-50"
                            }`}
                          >
                            {hasConfirmedAction ? "✓" : "○"}
                          </span>
                        </li>
                        <li className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {t("Capture Snapshot / Video", "Chụp Snapshot / Quay video")}
                          </span>
                          <span
                            className={`font-mono font-bold ${
                              snapshotCount > 0 ? (isLight ? "text-emerald-600" : "text-emerald-400") : "opacity-50"
                            }`}
                          >
                            {snapshotCount > 0 ? `${snapshotCount} ✓` : "0/1"}
                          </span>
                        </li>
                      </ul>
                      );
                    })()}
                  </div>
                )}
                </div>

                {/* Draggable Right, Bottom & Corner Resize Handles for Lab Mission */}
                <div
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label="Resize mission width"
                  aria-valuenow={missionWidth}
                  aria-valuemin={210}
                  aria-valuemax={560}
                  title={t("Drag to resize width · Double-click to reset", "Kéo để chỉnh chiều rộng · Nhấp đúp để đặt lại")}
                  onPointerDown={(event) => startResize("mission-width", event)}
                  onDoubleClick={() => setMissionWidth(missionBaseWidth)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowRight") {
                      event.preventDefault();
                      setMissionWidth((w) => Math.min(520, w + 20));
                    } else if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      setMissionWidth((w) => Math.max(210, w - 20));
                    }
                  }}
                  className="group absolute inset-y-2 right-0 z-10 flex w-2 cursor-col-resize items-center justify-end"
                >
                  <span
                    className={`h-10 w-0.5 rounded-full transition-colors ${
                      resizingAxis === "mission-width" || resizingAxis === "mission-corner"
                        ? "bg-primary"
                        : "bg-transparent group-hover:bg-primary/60"
                    }`}
                  />
                </div>
                {!missionCollapsed && (
                  <>
                    <div
                      role="separator"
                      tabIndex={0}
                      data-testid="studio-mission-resize-height"
                      aria-orientation="horizontal"
                      aria-label="Resize mission height"
                      aria-valuenow={missionHeight ?? 240}
                      aria-valuemin={140}
                      aria-valuemax={640}
                      title={t("Drag to resize height · Double-click to reset", "Kéo để chỉnh chiều cao · Nhấp đúp để đặt lại")}
                      onPointerDown={(event) => startResize("mission-height", event)}
                      onDoubleClick={() => {
                        if (missionCardRef.current) missionCardRef.current.style.height = "";
                        setMissionHeight(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setMissionHeight((h) => Math.min(640, (h ?? 240) + 20));
                        } else if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setMissionHeight((h) => Math.max(140, (h ?? 240) - 20));
                        }
                      }}
                      className="group absolute inset-x-2 bottom-0 z-30 flex h-3 cursor-row-resize touch-none select-none items-end justify-center"
                    >
                      <span
                        className={`h-0.5 w-10 rounded-full transition-colors ${
                          resizingAxis === "mission-height" || resizingAxis === "mission-corner"
                            ? "bg-primary"
                            : "bg-transparent group-hover:bg-primary/60"
                        }`}
                      />
                    </div>
                    <div
                      aria-label="Resize mission card"
                      title={t("Drag corner to resize · Double-click to reset", "Kéo góc để chỉnh kích thước · Nhấp đúp để đặt lại")}
                      onPointerDown={(event) => startResize("mission-corner", event)}
                      onDoubleClick={() => {
                        if (missionCardRef.current) {
                          missionCardRef.current.style.width = "";
                          missionCardRef.current.style.height = "";
                        }
                        setMissionWidth(278);
                        setMissionHeight(null);
                      }}
                      className="absolute right-0 bottom-0 z-40 size-3.5 cursor-nwse-resize touch-none select-none"
                    />
                  </>
                )}
              </div>
            )}

            {/* CENTERED BOTTOM FLOATING COMMAND DOCK (Only when live Docker controls apply) */}
            {showLiveSessionControls && bottomCollapsed && (
              <div
                data-tour="studio-command-dock"
                aria-label={t("Live Command Dock", "Thanh điều khiển trực tiếp")}
                className={`pointer-events-auto absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-2 overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${styleCfg.floatingPillClass}`}
              >
                {!authoring && !isBlindDiagnosisActive && faultedServices.length > 0 && (
                  <>
                    <span className="hidden max-w-[260px] truncate text-[13px] font-medium text-muted-foreground xl:inline">
                      {t(`${faultedServices.join(", ")} faulted`, `${faultedServices.join(", ")} đang sự cố`)}
                    </span>
                    <span className={`hidden h-4 w-px shrink-0 xl:inline-block ${isLight ? "bg-slate-200" : "bg-slate-700"}`} aria-hidden="true" />
                  </>
                )}

                {data.executionStatus !== "RUNNING" &&
                  (onStartSession ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 rounded-full bg-[#0056D2] px-4 text-[13px] font-semibold text-white shadow-xs hover:bg-[#00419E] disabled:opacity-60"
                      disabled={isBooting || isCancelling || cancel.isPending}
                      onClick={onStartSession}
                    >
                      {isBooting ? (
                        <RefreshCw aria-hidden="true" className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <Play aria-hidden="true" className="mr-1.5 size-3.5 fill-current" />
                      )}
                      {locale === "vi"
                        ? isQueued
                          ? `Đang chờ${data.queuePosition ? ` #${data.queuePosition}` : "…"}`
                          : isBooting ? "Đang khởi động…" : "Chạy Docker"
                        : isQueued
                          ? `Queued${data.queuePosition ? ` #${data.queuePosition}` : "…"}`
                          : isBooting ? "Booting…" : "Run"}
                    </Button>
                  ) : (
                    <Button asChild size="sm" className="h-8 rounded-full px-3.5 text-[13px]">
                      <Link href={startHref}>
                        {projectName ? `Prepare & start ${projectName}` : "Prepare & start Live"}
                      </Link>
                    </Button>
                  ))}

                {/* Running controls: Snapshot + Finish Studio */}
                {showLiveSessionControls && data.executionStatus === "RUNNING" && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-full px-3 text-[13px] font-semibold"
                      disabled={
                        data.executionStatus !== "RUNNING" ||
                        !data.telemetry ||
                        capturing ||
                        capture.isPending ||
                        telemetryBehindLastAction ||
                        (data.snapshots?.length ?? 0) >= 8
                      }
                      onClick={() => {
                        setTab("snapshots");
                        setBottomCollapsed(false);
                        if (!waiting && snapshotNoteValid && !telemetryBehindLastAction) {
                          void captureSnapshot(
                            graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]") ??
                              null,
                            {
                              explanationOverride: trimmedSnapshotNote,
                              smartOverlay: activeSmartOverlay,
                            },
                          );
                        } else {
                          requestAnimationFrame(() => snapshotNoteRef.current?.focus());
                        }
                      }}
                    >
                      <Camera aria-hidden="true" className="mr-1.5 size-3.5" />
                      Snapshot
                    </Button>

                    <span className="inline-flex shrink-0" title={finishDisabledReason}>
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 whitespace-nowrap rounded-full bg-emerald-600 px-3.5 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                        disabled={finishDisabled}
                        title={finishDisabled ? finishDisabledReason : undefined}
                        aria-label={
                          finishDisabled
                            ? `${t("Finish Studio", "Kết thúc Studio")} (${finishDisabledReason})`
                            : t("Finish Studio", "Kết thúc Studio")
                        }
                        onClick={() => void finishStudio()}
                      >
                        {t("Finish Studio", "Kết thúc Studio")}
                      </Button>
                    </span>
                  </>
                )}

                {missionCard?.verified && missionCard.submitHref && (
                  <Button asChild size="sm" className="h-8 rounded-full bg-emerald-600 px-3.5 text-[13px] font-semibold text-white hover:bg-emerald-700">
                    <Link href={missionCard.submitHref}>
                      {t("Submit Lab", "Nộp bài")}
                      <ArrowRight className="ml-1 size-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* SLIDE-UP BOTTOM TELEMETRY, LOGS & SNAPSHOTS DRAWER (Only when live Docker controls apply) */}
          {showLiveSessionControls && !bottomCollapsed && (
          <>
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label="Resize telemetry dock"
            aria-valuenow={bottomHeight}
            aria-valuemin={120}
            aria-valuemax={680}
            title="Drag up/down to resize Logs & Telemetry drawer"
            onPointerDown={(event) => startResize("bottom", event)}
            onDoubleClick={() => setBottomCollapsed(true)}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setBottomHeight((h) => Math.min(680, h + 20));
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setBottomHeight((h) => Math.max(120, h - 20));
              }
            }}
            className={`group relative flex h-2 shrink-0 cursor-row-resize items-center justify-center border-y transition-colors hover:bg-primary/20 ${
              resizingAxis === "bottom"
                ? "border-primary/40 bg-primary/20"
                : isLight
                  ? "border-slate-200 bg-slate-100"
                  : "border-slate-800 bg-slate-950"
            }`}
          >
            <div
              className={`h-1 w-12 rounded-full transition-colors ${
                resizingAxis === "bottom" ? "bg-primary" : "bg-slate-400/70 group-hover:bg-primary"
              }`}
            />
          </div>

          <div
            ref={bottomDrawerRef}
            style={{ height: bottomHeight }}
            className={`flex min-w-0 shrink-0 flex-col overflow-hidden border-t ${styleCfg.drawerClass}`}
          >
            <div
              className={`flex h-10 shrink-0 items-center gap-1 border-b px-3 ${styleCfg.drawerTabBarClass}`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(
                [
                  ["stats", t("Stats", "Tổng quan"), t("Stats", "Tổng quan hệ thống")],
                  [
                    "telemetry",
                    `${t("Telemetry", "Thông số")} (${observedData.services.length})`,
                    `${t("Service Telemetry & Impact", "Thông số service & Tác động")} (${observedData.services.length})`,
                  ],
                  [
                    "logs",
                    `${t("Logs & Traces", "Log & Trace")} (${logsAndTracesCount})`,
                    `${t("Logs & Traces", "Log & Trace")} (${logsAndTracesCount})`,
                  ],
                  [
                    "snapshots",
                    `${t("Snapshots & Replay", "Snapshot & Phát lại")} (${(data.snapshots?.length ?? 0) + liveReplays.length})`,
                    `${t("Snapshots & Replay", "Snapshot & Phát lại")} (${(data.snapshots?.length ?? 0) + liveReplays.length})`,
                  ],
                ] as const
              ).map(([id, label, ariaLabel]) => (
                <button
                  key={id}
                  type="button"
                  aria-label={ariaLabel}
                  onClick={() => {
                    setTab(id);
                    setBottomCollapsed(false);
                  }}
                  className={`shrink-0 whitespace-nowrap border px-2.5 py-1 text-[12.5px] font-semibold transition ${styleCfg.controlRadiusClass} ${
                    tab === id
                      ? styleCfg.controlActiveClass
                      : `border-transparent ${styleCfg.tabIdleClass}`
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {label}
                    {id === "logs" && (terminalAlertSignal || isBooting) && (
                      <span
                        aria-hidden="true"
                        className={`size-1.5 rounded-full ${
                          terminalAlertSignal
                            ? "bg-rose-500"
                            : "animate-pulse bg-amber-500"
                        }`}
                      />
                    )}
                  </span>
                </button>
              ))}
              </div>
              <div className="flex shrink-0 items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
                {data.executionStatus !== "RUNNING" && onStartSession && (
                  <Button
                    type="button"
                    size="sm"
                    data-testid="drawer-run-docker-btn"
                    className="h-6 rounded-full bg-[#0056D2] px-2.5 text-[11.5px] font-semibold text-white hover:bg-[#00419E] disabled:opacity-60"
                    disabled={isBooting || isCancelling || cancel.isPending}
                    onClick={onStartSession}
                  >
                    {isBooting ? (
                      <RefreshCw aria-hidden="true" className="mr-1 size-3 animate-spin" />
                    ) : (
                      <Play aria-hidden="true" className="mr-1 size-3 fill-current" />
                    )}
                    {isBooting ? t("Booting…", "Đang khởi động…") : t("Run", "Chạy Docker")}
                  </Button>
                )}
                {showLiveSessionControls && data.executionStatus === "RUNNING" && (
                  <span className="inline-flex shrink-0" title={finishDisabledReason}>
                    <Button
                      type="button"
                      size="sm"
                      data-testid="drawer-finish-studio-btn"
                      className="h-6 whitespace-nowrap rounded-full bg-emerald-600 px-2.5 text-[11.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                      disabled={finishDisabled}
                      title={finishDisabled ? finishDisabledReason : undefined}
                      aria-label={
                        finishDisabled
                          ? `${t("Finish Studio", "Kết thúc Studio")} (${finishDisabledReason})`
                          : t("Finish Studio", "Kết thúc Studio")
                      }
                      onClick={() => void finishStudio()}
                    >
                      {isFinishing
                        ? t("Sealing…", "Đang niêm phong…")
                        : t("Finish Studio", "Kết thúc Studio")}
                    </Button>
                  </span>
                )}
                <span
                  className={`hidden whitespace-nowrap rounded-full border px-2 py-0.5 font-mono 2xl:inline-flex ${
                    isLight
                      ? "border-slate-200 bg-white text-slate-700"
                      : "border-slate-800 bg-slate-950/70 text-slate-300"
                  }`}
                >
                  {data.finishRequested
                    ? t("Finishing", "Đang niêm phong")
                    : waiting
                      ? t("Waiting for Runner", "Đang chờ Runner")
                      : statusLabel}
                </span>
                {data.executionStatus === "RUNNING" &&
                  data.telemetry?.probe && (
                  <span
                    className={`hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono ${
                      showLeft ? "xl:inline-flex" : "lg:inline-flex"
                    } ${
                      isLight
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-emerald-500/30 bg-emerald-950/50 text-emerald-200"
                    }`}
                    title="Continuous live probe RED metrics"
                  >
                    <span>{metric1(data.telemetry.probe.sentRps ?? data.telemetry.probe.rps)} RPS</span>
                    {data.telemetry.probe.p95Ms != null && (
                      <span>· p95 {metric1(data.telemetry.probe.p95Ms)}ms</span>
                    )}
                    <span
                      className={
                        data.telemetry.probe.errorRatePercent > 0
                          ? isLight ? "text-rose-600 font-semibold" : "text-rose-300"
                          : isLight ? "text-emerald-700 font-semibold" : "text-emerald-300"
                      }
                    >
                      · {metric1(data.telemetry.probe.errorRatePercent)}% err
                    </span>
                  </span>
                )}
                {studio.sseConnected && (
                  <span
                    className={`hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 font-mono text-[10px] ${
                      showLeft ? "2xl:inline-flex" : "xl:inline-flex"
                    } ${
                      isLight
                        ? "border-sky-200 bg-sky-50 text-sky-700"
                        : "border-sky-500/30 bg-sky-950/40 text-sky-300"
                    }`}
                    title="Real-time SSE telemetry stream connected"
                  >
                    <span className="size-1.5 rounded-full bg-sky-500" />
                    SSE
                  </span>
                )}
                {data.telemetry?.observedAt && (
                  <span
                    className={`shrink-0 items-center gap-1 whitespace-nowrap ${
                      telemetryStale ? "inline-flex text-amber-300" : "hidden 2xl:inline-flex"
                    }`}
                    title={
                      telemetryStale
                        ? t(
                            "No telemetry update received in over 10 seconds",
                            "Chưa nhận được chỉ số mới trong hơn 10 giây",
                          )
                        : t("Last telemetry frame observed", "Khung chỉ số mới nhất ghi nhận lúc")
                    }
                  >
                    <RefreshCw aria-hidden="true" className="size-3" />
                    {formatLocalizedTime(data.telemetry.observedAt, locale)}
                    {telemetryStale && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-300">
                        {t("Stale", "Chậm dữ liệu")}
                      </span>
                    )}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={dockExpanded ? "Collapse telemetry dock" : "Expand telemetry dock"}
                  title={dockExpanded ? t("Collapse dock", "Thu gọn ngăn dưới") : t("Expand dock", "Mở rộng ngăn dưới")}
                  onClick={() => {
                    if (bottomCollapsed) {
                      setBottomCollapsed(false);
                      setBottomHeight(232);
                    } else {
                      setBottomHeight(dockExpanded ? 232 : 400);
                    }
                  }}
                  className={`grid size-6 shrink-0 place-items-center rounded border transition-colors ${
                    isLight
                      ? "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                      : "border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-100"
                  }`}
                >
                  {dockExpanded ? (
                    <ChevronDown aria-hidden="true" className="size-3.5" />
                  ) : (
                    <ChevronUp aria-hidden="true" className="size-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={t("Close logs drawer", "Đóng ngăn Logs & Telemetry")}
                  title={t("Close drawer", "Đóng")}
                  onClick={() => setBottomCollapsed(true)}
                  className={`grid size-6 shrink-0 place-items-center rounded border transition-colors ${
                    isLight
                      ? "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                      : "border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-100"
                  }`}
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            </div>
            {!bottomCollapsed && (
            <div
              style={{ scrollbarWidth: "thin", scrollbarColor: "#334155 #0b101b" }}
              className={
                tab === "logs"
                  ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2"
                  : "min-h-0 min-w-0 flex-1 overflow-auto px-3 py-2.5"
              }
            >
          {tab === "stats" && (() => {
            const observedRunningReplicas = isBlindDiagnosisActive
              ? observedData.services.reduce(
                  (sum, service) => sum + Math.max(1, runningFor(observedData, service) ?? 1),
                  0,
                )
              : observedData.services.reduce(
                  (sum, service) => sum + (runningFor(observedData, service) ?? 0),
                  0,
                );
            const hasAnyReplicaSample = observedData.services.some(
              (service) => runningFor(observedData, service) !== undefined,
            );
            const downServicesCount = isBlindDiagnosisActive
              ? null
              : blocks.filter((b) => runningFor(observedData, b.service) === 0).length;
            const liveProbe = observedData.telemetry?.probe;
            const observedConfirmed = observedData.actions.filter(
              (item) => item.status === "CONFIRMED" && item.result,
            );
            const observedLastConfirmed = observedConfirmed[observedConfirmed.length - 1];
            const rawReq = observedLastConfirmed?.result?.metricsAfter["requestCount"];
            const rawP95 = observedLastConfirmed?.result?.metricsAfter["p95LatencyMs"];
            const rawErr = observedLastConfirmed?.result?.metricsAfter["errorRatePercent"];
            const reqNum =
              liveProbe && liveProbe.requests > 0
                ? liveProbe.requests
                : typeof rawReq === "number" && Number.isFinite(rawReq)
                  ? rawReq
                  : null;
            const p95Num =
              liveProbe && liveProbe.p95Ms != null && Number.isFinite(liveProbe.p95Ms)
                ? liveProbe.p95Ms
                : typeof rawP95 === "number" && Number.isFinite(rawP95)
                  ? rawP95
                  : null;
            const errNum =
              liveProbe && liveProbe.requests > 0 && Number.isFinite(liveProbe.errorRatePercent)
                ? liveProbe.errorRatePercent
                : typeof rawErr === "number" && Number.isFinite(rawErr)
                  ? rawErr
                  : null;
            const spanCount = observedData.telemetry?.spans.length ?? 0;

            let totalCpuPct = 0;
            let cpuSamples = 0;
            let peakCpu = -1;
            let peakCpuService = "";
            let totalRamUsedMiB = 0;
            let totalRamLimitMiB = 0;
            let totalVcpuAllocated = 0;

            const cpusPerPod = observedData.limits?.cpus ?? 1;
            const memPerPodMiB = observedData.limits?.memoryMiB ?? 1024;
            for (const block of blocks) {
              const rep = runningFor(observedData, block.service) ?? 0;
              const obs = observedData.telemetry?.services.find((s) => s.service === block.service);
              // Effective cgroup allocation honours any active CPU quota (THROTTLE_CPU), matching the
              // per-service Telemetry table (e.g. 0.5 vCPU at Quota 25% => 0.125 vCPU per pod).
              const quotaPctRaw = typeof obs?.cpuQuotaPercent === "number" && obs.cpuQuotaPercent > 0 ? obs.cpuQuotaPercent : 100;
              const effCpusPerPod = Math.max(0.05, Math.round(cpusPerPod * quotaPctRaw) / 100);
              if (rep > 0) {
                totalVcpuAllocated += effCpusPerPod * rep;
                totalRamLimitMiB += memPerPodMiB * rep;
              }
              let svcCpu = 0;
              let hasSvcCpu = false;
              for (const st of obs?.stats ?? []) {
                if (typeof st.cpuPercent === "number" && Number.isFinite(st.cpuPercent)) {
                  svcCpu += st.cpuPercent;
                  hasSvcCpu = true;
                } else {
                  const cm = st.cpu?.match(/[\d.]+/);
                  if (cm) {
                    const v = Number(cm[0]);
                    if (Number.isFinite(v)) {
                      svcCpu += v;
                      hasSvcCpu = true;
                    }
                  }
                }
                if (typeof st.memoryUsedMiB === "number" && Number.isFinite(st.memoryUsedMiB)) {
                  totalRamUsedMiB += st.memoryUsedMiB;
                } else if (st.memory) {
                  const [usedPart] = st.memory.split("/");
                  totalRamUsedMiB += parseLiveMemMiB(usedPart);
                }
                if (typeof st.memoryLimitMiB === "number" && Number.isFinite(st.memoryLimitMiB) && st.memoryLimitMiB > 0) {
                  if (observedData.limits?.memoryMiB === undefined) totalRamLimitMiB += st.memoryLimitMiB;
                } else if (st.memory) {
                  const [, limPart] = st.memory.split("/");
                  if (observedData.limits?.memoryMiB === undefined && limPart) {
                    const parsedLim = parseLiveMemMiB(limPart);
                    if (parsedLim > 0) totalRamLimitMiB += parsedLim;
                  }
                }
              }
              if (hasSvcCpu) {
                totalCpuPct += svcCpu;
                cpuSamples += 1;
                if (svcCpu > peakCpu) {
                  peakCpu = svcCpu;
                  peakCpuService = block.label || block.service;
                }
              }
            }
            const avgCpuPct = cpuSamples > 0 ? totalCpuPct / cpuSamples : 0;
            const maxPoolVcpu = Math.max(totalVcpuAllocated, blocks.length * cpusPerPod, cpusPerPod);
            const ramPoolMiB = Math.max(totalRamLimitMiB, blocks.length * memPerPodMiB, memPerPodMiB);
            // Never show a fake 50-100% CPU usage bar in Preview before real container docker stats arrive.
            // totalCpuPct is summed docker CPUPerc (% of one host core); divide by the effective
            // allocated vCPU (after quota) so a <1 vCPU pool is not halved by a clamped divisor.
            const cpuBarPct =
              cpuSamples > 0 && totalVcpuAllocated > 0
                ? Math.min(100, Math.max(2, totalCpuPct / totalVcpuAllocated))
                : 0;
            const ramBarPct = Math.min(100, (totalRamUsedMiB / ramPoolMiB) * 100);
            const hasLiveRedHistory = (observedData.telemetryHistory?.length ?? 0) >= 2;
            const leaseSeconds =
              observedData.limits?.sessionTimeoutSeconds ?? observedData.limits?.timeoutSeconds;
            const leaseLabel =
              typeof leaseSeconds === "number" && leaseSeconds > 0
                ? leaseSeconds >= 3600
                  ? `${Math.round(leaseSeconds / 60)}m`
                  : leaseSeconds >= 60
                    ? `${Math.round(leaseSeconds / 60)}m`
                    : `${leaseSeconds}s`
                : null;

            return (
              <section
                className="mavis-tabular w-full space-y-3 px-3 pt-2 pb-10"
                aria-labelledby="live-cluster-overview"
              >
                {/* Row 1: Compact Single-Line Header */}
                <header
                  className={`flex flex-wrap items-center justify-between gap-2 border-b pb-1.5 ${
                    isLight ? "border-slate-200" : "border-slate-800"
                  }`}
                >
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2
                      id="live-cluster-overview"
                      className={`text-sm font-bold ${isLight ? "text-slate-900" : "text-slate-100"}`}
                    >
                      {locale === "vi" ? "Tổng quan hệ thống" : "Cluster Overview"}
                    </h2>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {cpusPerPod} vCPU · {memPerPodMiB.toLocaleString()} MiB/pod
                      {leaseLabel ? ` · ${t("Lease", "Thời lượng")} ${leaseLabel}` : ""}
                    </span>
                  </div>

                  <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {[
                      [t("Services", "Service"), Math.max(blocks.length, observedData.services.length).toLocaleString()],
                      ["Pods", hasAnyReplicaSample ? observedRunningReplicas.toLocaleString() : "—"],
                      [t("Down", "Đang tắt"), downServicesCount == null ? "—" : downServicesCount.toLocaleString()],
                      [t("Actions", "Thao tác"), observedConfirmed.length.toLocaleString()],
                    ].map(([kLabel, kValue]) => (
                      <div key={kLabel} className="flex items-baseline gap-1.5">
                        <dt className={isLight ? "text-slate-500" : "text-slate-400"}>{kLabel}</dt>
                        <dd className={`font-mono font-semibold tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}>
                          {kValue}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </header>

                {/* Row 2: Live RED Charts + Before/After + Service-to-Service Edges (primary observability surface) */}
                <StudioRedCharts
                  history={observedData.telemetryHistory}
                  actions={observedData.actions}
                  serviceGraph={observedData.telemetry?.serviceGraph}
                  spans={observedData.telemetry?.spans}
                  isLight={isLight}
                  onSelectTrace={(tid) => {
                    setInspectedTraceId(tid);
                    setTab("logs");
                  }}
                />

                {/* Row 3: Resource Capacity (and compact Traffic KPI fallback only before RED charts populate) */}
                <div
                  className={`grid gap-3 border px-3.5 py-2.5 ${styleCfg.controlRadiusClass} ${
                    !hasLiveRedHistory ? "lg:grid-cols-[minmax(0,1.45fr)_minmax(260px,1fr)] lg:items-center" : ""
                  } ${
                    isLight
                      ? "border-slate-200 bg-slate-50/70"
                      : "border-slate-800 bg-slate-900/75"
                  }`}
                >
                  {!hasLiveRedHistory && (
                    <section aria-label="Traffic & reliability">
                      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className={`text-[10.5px] font-bold uppercase tracking-wide ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                          {locale === "vi" ? "Lưu lượng & Độ ổn định" : <>Traffic &amp; reliability</>}
                        </h3>
                        {reqNum === null && (
                          <span className="text-[10.5px] text-muted-foreground">
                            {observedData.executionStatus === "RUNNING"
                              ? t("Live Docker running — awaiting probe traffic", "Docker đang chạy — chờ lưu lượng probe")
                              : isBooting
                                ? t("Booting Live Docker…", "Đang khởi động Docker…")
                                : t("Start Live Docker to measure", "Bấm Chạy Docker để đo thông số thật")}
                          </span>
                        )}
                      </div>
                      <dl className="grid grid-cols-3 gap-2">
                        {[
                          {
                            label: t("Throughput", "Lưu lượng"),
                            value: liveRps !== null ? metric(liveRps) : "—",
                            unit: liveRps !== null ? "rps" : "",
                            warning: false,
                          },
                          {
                            label: "E2E p95",
                            value: p95Num !== null ? metric(p95Num) : "—",
                            unit: p95Num !== null ? "ms" : "",
                            warning: p95Num !== null && p95Num > 500,
                          },
                          {
                            label: t("Error rate", "Tỉ lệ lỗi"),
                            value: errNum !== null ? metric(errNum) : "—",
                            unit: errNum !== null ? "%" : "",
                            warning: errNum !== null && errNum > 0,
                          },
                        ].map(({ label, value, unit, warning }) => (
                          <div
                            key={label}
                            className={`rounded-lg border px-2.5 py-1.5 ${
                              isLight
                                ? "border-slate-200/80 bg-white"
                                : "border-slate-800 bg-slate-950/60"
                            }`}
                          >
                            <dt className={`text-[10px] font-medium ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                              {label}
                            </dt>
                            <dd
                              className={`font-mono text-sm font-bold tabular-nums ${
                                warning
                                  ? isLight ? "text-rose-600" : "text-rose-300"
                                  : isLight ? "text-slate-900" : "text-slate-100"
                              }`}
                            >
                              {value}
                              {unit && (
                                <span className={`ml-0.5 text-[10px] font-medium ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                                  {unit}
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  )}

                  <section
                    aria-label="Resource capacity"
                    className={`space-y-1.5 ${
                      !hasLiveRedHistory
                        ? `border-t pt-2 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-3 ${
                            isLight ? "border-slate-200" : "border-slate-800"
                          }`
                        : ""
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className={`text-[10.5px] font-bold uppercase tracking-wide ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                        {locale === "vi" ? "Tài nguyên cụm Docker" : "Docker Resource Usage"}
                      </h3>
                      {peakCpuService && cpuSamples > 0 && (
                        <span className={`text-[10px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                          {t("Peak CPU:", "CPU cao nhất:")}{" "}
                          <span className="font-mono font-medium">{peakCpuService}</span>
                        </span>
                      )}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        {
                          label: "CPU",
                          rightText:
                            cpuSamples > 0
                              ? `${avgCpuPct.toFixed(1)}% · ${Number(totalVcpuAllocated.toFixed(1))}/${maxPoolVcpu} vCPU`
                              : t("Awaiting live Docker", "Chờ Docker chạy"),
                          pct: cpuBarPct,
                        },
                        {
                          label: "RAM",
                          rightText:
                            totalRamUsedMiB > 0
                              ? `${Math.round(totalRamUsedMiB).toLocaleString()} / ${Math.round(ramPoolMiB).toLocaleString()} MiB`
                              : t("Awaiting live Docker", "Chờ Docker chạy"),
                          pct: ramBarPct,
                        },
                      ].map(({ label, rightText, pct }) => (
                        <div key={label} className="space-y-0.5">
                          <div className="flex items-baseline justify-between gap-2 text-[11px]">
                            <span className={`font-semibold ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                              {label}
                            </span>
                            <span className={`font-mono tabular-nums ${isLight ? "text-slate-600" : "text-slate-300"}`}>
                              {rightText}
                            </span>
                          </div>
                          <div
                            className={`h-1.5 overflow-hidden rounded-full ${isLight ? "bg-slate-200" : "bg-slate-800"}`}
                            aria-hidden="true"
                          >
                            <div
                              className="h-full rounded-full bg-sky-500 transition-all"
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </section>
            );
          })()}

          {tab === "telemetry" && (() => {
            const observedDate = observedData.telemetry?.observedAt
              ? new Date(observedData.telemetry.observedAt)
              : null;
            const observedLabel =
              observedDate && Number.isFinite(observedDate.getTime())
                ? `${t("Observed", "Ghi nhận lúc")} ${formatLocalizedTime(observedDate, locale)}${
                    lastSessionFailed
                      ? isTimedOut
                        ? ` · ${t("Timed out", "Hết thời gian")}`
                        : ` · ${t("Failed", "Lỗi")}`
                      : ""
                  }`
                : lastSessionFailed
                  ? isTimedOut
                    ? t("Session timed out · Check Logs & Traces", "Phiên hết thời gian · Xem Log & Trace")
                    : t("Session failed · Check Logs & Traces", "Phiên gặp lỗi · Xem Log & Trace")
                  : observedData.executionStatus.toUpperCase() === "CANCELLED"
                    ? t("Session cancelled", "Phiên đã hủy")
                    : isTelemetryPreview
                      ? mutationError
                        ? t("Preview · Start failed — check Logs & Traces", "Xem trước · Khởi chạy lỗi — xem Log & Trace")
                        : t("Preview · Live metrics populate when Docker runs", "Xem trước · Thông số thật sẽ hiện khi chạy Docker")
                      : t("Waiting for container telemetry", "Đang chờ telemetry từ container");

            const localizeTelemetryStatus = (raw: string) => {
              switch (raw) {
                case "Starts Down":
                  return t("Starts Down", "Tắt sẵn");
                case "Prepared":
                  return t("Prepared", "Sẵn sàng");
                case "Paused":
                  return t("Paused", "Tạm dừng");
                case "Down":
                  return t("Down", "Đang tắt");
                case "Running":
                  return t("Running", "Đang chạy");
                case "Timed Out":
                  return t("Timed Out", "Hết thời gian");
                case "Failed":
                  return t("Failed", "Gặp lỗi");
                case "Stopped":
                  return t("Stopped", "Đã dừng");
                case "Booting":
                  return t("Booting", "Đang khởi động");
                default:
                  return t("Waiting", "Đang chờ");
              }
            };

            const lastStateActionMs = [...observedData.actions]
              .reverse()
              .map((a) =>
                a.status === "CONFIRMED" && a.action !== "SET_LOAD"
                  ? Date.parse(a.completedAt ?? a.requestedAt ?? "")
                  : NaN,
              )
              .find((ms) => Number.isFinite(ms));

            const rows = observedData.services.map((service) => {
              const telemetry = observedData.telemetry?.services.find(
                (item) => item.service === service,
              );
              const agg = isBlindDiagnosisActive
                ? { cpu: "—", memory: "—", containers: 1, netRxBytes: null, netTxBytes: null }
                : summarizeServiceStats(telemetry?.stats);
              const rawRunning = runningFor(observedData, service);
              const running = isBlindDiagnosisActive ? Math.max(1, rawRunning ?? 1) : rawRunning;
              const desired = isBlindDiagnosisActive
                ? Math.max(1, telemetry?.replicas ?? 1)
                : telemetry?.replicas;
              const phase = isBlindDiagnosisActive ? "running" : servicePhase(observedData, service);
              const isPaused = phase === "paused";
              const result = lastResultFor(observedData, service);
              const svcLimit = observedData.limits?.services?.[service];
              const throttleAction = [...observedData.actions]
                .reverse()
                .find((a) => a.service === service && a.status === "CONFIRMED" && a.action === "THROTTLE_CPU");
              const telemetryQuotaPct =
                !isBlindDiagnosisActive &&
                typeof telemetry?.cpuQuotaPercent === "number" &&
                telemetry.cpuQuotaPercent < 100
                  ? telemetry.cpuQuotaPercent
                  : null;
              const cpuQuotaPct =
                isBlindDiagnosisActive
                  ? null
                  : (telemetryQuotaPct ??
                    (typeof throttleAction?.cpuPercent === "number" && throttleAction.cpuPercent < 100
                      ? throttleAction.cpuPercent
                      : null));
              const quotaObservedPct =
                !isBlindDiagnosisActive && typeof telemetry?.cpuQuotaObservedPercent === "number"
                  ? telemetry.cpuQuotaObservedPercent
                  : undefined;
              const quotaVerified =
                !isBlindDiagnosisActive && typeof telemetry?.cpuQuotaVerified === "boolean"
                  ? telemetry.cpuQuotaVerified
                  : undefined;
              const quotaError =
                !isBlindDiagnosisActive && typeof telemetry?.cpuQuotaError === "string"
                  ? telemetry.cpuQuotaError
                  : undefined;
              const rawCpuNumMatch = agg.cpu.match(/(\d+(?:\.\d+)?)\s*%/);
              const rawCpuPct = rawCpuNumMatch ? Number(rawCpuNumMatch[1]) : null;
              const baseCpus = observedData.limits?.cpus ?? 0.5;
              const effPerPodCpus =
                cpuQuotaPct !== null
                  ? Math.max(0.05, Math.round(baseCpus * cpuQuotaPct) / 100)
                  : baseCpus;
              const effTotalCpus =
                Math.round(effPerPodCpus * Math.max(1, running ?? agg.containers ?? 1) * 100) / 100;
              const cpuSaturationPct =
                rawCpuPct !== null && effTotalCpus > 0
                  ? Math.min(100, Math.round((rawCpuPct / (effTotalCpus * 100)) * 100))
                  : null;
              const allServiceSpans = (observedData.telemetry?.spans ?? []).filter(
                (span) => span.runtimeService === service,
              );
              const postActionSpans =
                lastStateActionMs !== undefined
                  ? allServiceSpans.filter((span) => {
                      const startMs = span.startTimeUnixNano
                        ? Number(span.startTimeUnixNano) / 1e6
                        : NaN;
                      return Number.isFinite(startMs) && startMs >= lastStateActionMs;
                    })
                  : [];
              const serviceSpans =
                postActionSpans.length > 0 ? postActionSpans : allServiceSpans;
              const errorSpanCount = serviceSpans.filter(
                (span) =>
                  span.spanStatus?.toUpperCase() === "ERROR" ||
                  (span.httpStatusCode ?? 0) >= 500 ||
                  span.circuitOpen === true,
              ).length;
              const spanDurationsMs = serviceSpans
                .map((span) =>
                  span.durationNanoseconds ? Number(span.durationNanoseconds) / 1e6 : NaN,
                )
                .filter((ms) => Number.isFinite(ms) && ms >= 0)
                .sort((a, b) => a - b);
              const spanP95Ms =
                spanDurationsMs.length > 0
                  ? spanDurationsMs[
                      Math.max(0, Math.ceil(spanDurationsMs.length * 0.95) - 1)
                    ]
                  : undefined;
              const spanAvgMs =
                spanDurationsMs.length > 0
                  ? spanDurationsMs.reduce((sum, ms) => sum + ms, 0) / spanDurationsMs.length
                  : undefined;
              // Compute real per-service RPS & Error % from OTel serviceGraph (inbound traffic) + OTel spans.
              const inboundEdges = (observedData.telemetry?.serviceGraph ?? []).filter(
                (edge) => edge.server === service,
              );
              const outboundEdges = (observedData.telemetry?.serviceGraph ?? []).filter(
                (edge) => edge.client === service,
              );
              const edgePool = inboundEdges.length > 0 ? inboundEdges : outboundEdges;
              const graphRps =
                edgePool.length > 0
                  ? edgePool.reduce((sum, edge) => sum + (edge.rps ?? 0), 0)
                  : undefined;
              const graphErrRps =
                edgePool.length > 0
                  ? edgePool.reduce((sum, edge) => sum + (edge.errorsPerSec ?? 0), 0)
                  : undefined;
              const graphErrPct =
                graphRps !== undefined && graphRps > 0 && graphErrRps !== undefined
                  ? Math.min(100, (graphErrRps / graphRps) * 100)
                  : undefined;
              const spanErrPct =
                serviceSpans.length > 0 ? (errorSpanCount / serviceSpans.length) * 100 : undefined;
              const rawP95 = result?.metricsAfter["p95LatencyMs"];
              const e2eP95Ms =
                typeof rawP95 === "number" && Number.isFinite(rawP95) ? rawP95 : undefined;
              const p95Ms = spanP95Ms ?? e2eP95Ms;
              const p95SampleNote =
                spanP95Ms !== undefined
                  ? `n=${spanDurationsMs.length}`
                  : e2eP95Ms !== undefined
                    ? "E2E"
                    : undefined;
              const errRate = graphErrPct ?? spanErrPct;
              const {
                label: statusRawLabel,
                textClass: statusClass,
                dotClass,
              } = resolveTelemetryServiceStatus({
                isPreview: isTelemetryPreview,
                running,
                paused: isPaused,
                executionStatus: observedData.executionStatus,
                lastSessionFailed,
                isTimedOut,
                isBooting: isBooting || awaitingFirstTelemetry,
              });
              const statusLabel = localizeTelemetryStatus(statusRawLabel);
              return {
                service,
                telemetry,
                agg,
                running,
                desired,
                isPaused,
                cpuQuotaPct,
                quotaObservedPct,
                quotaVerified,
                quotaError,
                cpuSaturationPct,
                svcLimit,
                serviceSpans,
                errorSpanCount,
                spanAvgMs,
                p95Ms,
                p95SampleNote,
                graphRps,
                errRate,
                statusLabel,
                statusClass,
                dotClass,
              };
            });

            const activeRow = canvasSelected
              ? rows.find((row) => row.service === canvasSelected)
              : undefined;
            const outboundPeers = activeRow
              ? (data.topology?.connections ?? [])
                  .filter((conn) => conn.from === activeRow.service)
                  .map((conn) => conn.to)
              : [];
            const inboundPeers = activeRow
              ? (data.topology?.connections ?? [])
                  .filter((conn) => conn.to === activeRow.service)
                  .map((conn) => conn.from)
              : [];

            return (
              <section aria-label={t("Service telemetry", "Thông số Telemetry dịch vụ")} className="min-w-0 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className={`text-xs font-bold ${isLight ? "text-slate-900" : "text-slate-200"}`}>
                    {t("Service Telemetry", "Thông số Dịch vụ")} ({rows.length})
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    {observedLabel} · {t("Read-only", "Chỉ đọc")}
                  </span>
                </div>

                {/* Clean 7-column table: every column maps directly to one of the 4 exercise types with zero horizontal overflow */}
                <div className={`max-w-full overflow-x-auto rounded-xl border ${isLight ? "border-slate-200 bg-white" : "border-slate-800"}`}>
                  <table className="mavis-tabular w-full whitespace-nowrap text-left text-xs">
                    <thead className={isLight ? "bg-slate-50 text-[11px] text-slate-600" : "bg-slate-900 text-[11px] text-slate-400"}>
                      <tr>
                        {[
                          t("Service", "Service"),
                          t("Status", "Trạng thái"),
                          t("Replicas", "Bản sao"),
                          "CPU",
                          "RAM",
                          "NetIO",
                          t("p95 / Traffic & Err%", "p95 / Lưu lượng & Lỗi%"),
                        ].map((heading) => (
                          <th key={heading} scope="col" className="px-2.5 py-2 font-semibold">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isLight ? "divide-slate-200/80" : "divide-slate-800"}`}>
                      {rows.map((row) => {
                        const isSelected = row.service === canvasSelected;
                        return (
                          <tr
                            key={row.service}
                            className={
                              isSelected
                                ? isLight ? "bg-sky-50" : "bg-sky-950/35"
                                : isLight ? "hover:bg-slate-50" : "hover:bg-slate-900/80"
                            }
                          >
                            <td className="px-2.5 py-1.5">
                              <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() =>
                                  studio.setService(isSelected ? "" : row.service)
                                }
                                className={`inline-flex items-center gap-1.5 font-mono font-semibold hover:underline ${
                                  isLight ? "text-primary" : "text-sky-200"
                                }`}
                              >
                                <span>{row.service}</span>
                                {row.svcLimit?.runtime && (
                                  <span
                                    className={`rounded border px-1 py-0.5 font-sans text-[10px] font-normal ${
                                      isLight
                                        ? "border-slate-200 bg-slate-100 text-slate-600"
                                        : "border-slate-700/80 bg-slate-900 text-slate-400"
                                    }`}
                                  >
                                    {row.svcLimit.runtime}
                                  </span>
                                )}
                              </button>
                            </td>
                            <td
                              className={`px-2.5 py-1.5 font-semibold ${
                                isLight
                                  ? row.isPaused
                                    ? "text-amber-700"
                                    : row.running === 0
                                      ? "text-rose-600"
                                      : row.running && row.running > 0
                                        ? "text-emerald-700"
                                        : "text-slate-600"
                                  : row.statusClass
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={`size-1.5 rounded-full ${row.dotClass}`}
                                />
                                {row.statusLabel}
                              </span>
                            </td>
                            <td className={`px-2.5 py-1.5 font-mono tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}>
                              {row.running === undefined
                                ? "—"
                                : row.desired !== undefined && row.desired !== row.running
                                  ? `${row.running}/${row.desired}`
                                  : `×${row.running}`}
                              {row.agg.containers > 1 && (
                                <span className="ml-1 text-[10px] text-muted-foreground">
                                  ({row.agg.containers} pod)
                                </span>
                              )}
                            </td>
                            <td
                              title={(() => {
                                const baseCpus = observedData.limits?.cpus ?? 0.5;
                                const replicas = Math.max(1, row.running ?? row.agg.containers ?? 1);
                                const perPodCpus =
                                  row.cpuQuotaPct !== null
                                    ? Math.max(0.05, Math.round(baseCpus * row.cpuQuotaPct) / 100)
                                    : baseCpus;
                                const effCpus = Math.round(perPodCpus * replicas * 100) / 100;
                                return t(
                                  `% of 1 host CPU core · Total cgroup limit: ${effCpus} vCPU (${replicas}×${perPodCpus} vCPU)`,
                                  `% trên 1 nhân CPU máy chủ · Tổng hạn mức: ${effCpus} vCPU (${replicas}×${perPodCpus} vCPU)`,
                                );
                              })()}
                              className={`px-2.5 py-1.5 font-mono tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}
                            >
                              <span>{row.agg.cpu}</span>
                              {observedData.limits?.cpus !== undefined && (
                                <span className="ml-1 text-[10px] text-muted-foreground">
                                  /
                                  {(() => {
                                    const replicas = Math.max(1, row.running ?? row.agg.containers ?? 1);
                                    const perPod =
                                      row.cpuQuotaPct !== null
                                        ? Math.max(
                                            0.05,
                                            Math.round(observedData.limits.cpus * row.cpuQuotaPct) / 100,
                                          )
                                        : observedData.limits.cpus;
                                    return Math.round(perPod * replicas * 100) / 100;
                                  })()}
                                  vCPU
                                </span>
                              )}
                              {row.cpuQuotaPct !== null && (
                                <span
                                  className={`ml-1.5 rounded px-1 py-0.5 text-[10px] font-bold ${
                                    isLight
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-amber-500/20 text-amber-200"
                                  }`}
                                >
                                  Quota {row.cpuQuotaPct}%
                                </span>
                              )}
                              {row.quotaVerified === false && (
                                <span
                                  data-testid="studio-quota-unverified"
                                  title={t(
                                    `The runner could not confirm the CPU quota in Docker${row.quotaObservedPct !== undefined ? ` — observed ${row.quotaObservedPct}%` : ""}${row.quotaError ? ` (${row.quotaError})` : ""}. Treat the CPU limit as unverified.`,
                                    `Runner chưa xác minh được quota CPU trong Docker${row.quotaObservedPct !== undefined ? ` — quan sát ${row.quotaObservedPct}%` : ""}${row.quotaError ? ` (${row.quotaError})` : ""}. Hạn mức CPU chưa được xác nhận.`,
                                  )}
                                  className={`ml-1 rounded px-1 py-0.5 text-[10px] font-bold ${
                                    isLight ? "bg-rose-100 text-rose-700" : "bg-rose-500/20 text-rose-200"
                                  }`}
                                >
                                  {t("Quota unverified", "Quota chưa xác minh")}
                                  {row.quotaObservedPct !== undefined ? ` · ${row.quotaObservedPct}%` : ""}
                                </span>
                              )}
                              {row.quotaVerified === true && row.quotaObservedPct !== undefined && (
                                <span
                                  data-testid="studio-quota-verified"
                                  title={t(
                                    `Docker confirmed the CPU quota: observed ${row.quotaObservedPct}% of the configured quota.`,
                                    `Docker đã xác nhận quota CPU: quan sát ${row.quotaObservedPct}% so với hạn mức cấu hình.`,
                                  )}
                                  className={`ml-1 rounded px-1 py-0.5 text-[10px] font-semibold ${
                                    isLight ? "bg-emerald-100 text-emerald-800" : "bg-emerald-500/20 text-emerald-200"
                                  }`}
                                >
                                  {t("Verified", "Đã xác minh")} · {row.quotaObservedPct}%
                                </span>
                              )}
                              {row.cpuSaturationPct !== null && row.cpuSaturationPct >= 75 && (
                                <span
                                  className={`ml-1 rounded px-1 py-0.5 text-[10px] font-bold ${
                                    row.cpuSaturationPct >= 90
                                      ? isLight
                                        ? "bg-rose-100 text-rose-700"
                                        : "bg-rose-500/20 text-rose-200"
                                      : isLight
                                        ? "bg-amber-100 text-amber-800"
                                        : "bg-amber-500/20 text-amber-200"
                                  }`}
                                >
                                  {t(`Throttled ${row.cpuSaturationPct}%`, `Bão hòa ${row.cpuSaturationPct}%`)}
                                </span>
                              )}
                            </td>
                            <td className={`px-2.5 py-1.5 font-mono tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}>
                              {row.agg.memory}
                            </td>
                            <td
                              title={t("Network I/O · received / transmitted (all pods)", "Mạng I/O · nhận / gửi (tổng các pod)")}
                              className={`px-2.5 py-1.5 font-mono tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}
                            >
                              {row.agg.netRxBytes !== null && row.agg.netTxBytes !== null
                                ? `${formatNetBytes(row.agg.netRxBytes)} / ${formatNetBytes(row.agg.netTxBytes)}`
                                : "—"}
                            </td>
                            <td className={`px-2.5 py-1.5 font-mono tabular-nums ${isLight ? "text-slate-900" : "text-slate-200"}`}>
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span>
                                  {row.p95Ms !== undefined ? `${metric(row.p95Ms)} ms` : "—"}
                                </span>
                                {row.graphRps !== undefined && row.graphRps > 0 && (
                                  <span className="text-[10.5px] text-muted-foreground">
                                    · {metric(row.graphRps)} rps
                                  </span>
                                )}
                                {row.errRate !== undefined && (
                                  <span
                                    className={`rounded px-1 py-0.5 text-[10.5px] font-semibold ${
                                      row.errRate > 0
                                        ? isLight
                                          ? "bg-rose-100 text-rose-700"
                                          : "bg-rose-500/20 text-rose-200"
                                        : isLight
                                          ? "bg-emerald-50 text-emerald-700"
                                          : "bg-emerald-500/15 text-emerald-300"
                                    }`}
                                  >
                                    {metric(row.errRate)}% {t("err", "lỗi")}
                                  </span>
                                )}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {rows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-3 text-center text-muted-foreground">
                            {t("Start a Live session to observe container telemetry.", "Chạy Docker để quan sát thông số container thật.")}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Compact Theme-Aware Service Detail Card (shows only unique per-container & dependency details) */}
                {activeRow && (
                  <div
                    aria-label={`${activeRow.service} detailed telemetry`}
                    className={`space-y-2 rounded-xl border p-3 text-xs ${
                      isLight
                        ? "border-slate-200 bg-slate-50/85 text-slate-900"
                        : "border-slate-800 bg-slate-900/75 text-slate-100"
                    }`}
                  >
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 border-b pb-1.5 ${
                        isLight ? "border-slate-200" : "border-slate-800/80"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold">{activeRow.service}</span>
                        <span className={`text-[11px] font-semibold ${isLight ? "text-slate-600" : activeRow.statusClass}`}>
                          {activeRow.statusLabel}
                        </span>
                        {activeRow.svcLimit && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            :{activeRow.svcLimit.containerPort} {activeRow.svcLimit.readinessPath}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                        {observedData.limits?.cpus !== undefined && (
                          <span className="font-mono">
                            {t("Quota:", "Hạn mức:")} {observedData.limits.cpus} vCPU
                            {observedData.limits.memoryMiB !== undefined
                              ? ` · ${observedData.limits.memoryMiB} MiB`
                              : ""}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => studio.setService("")}
                          className={`font-medium hover:underline ${isLight ? "text-slate-600 hover:text-slate-900" : "text-slate-300 hover:text-white"}`}
                        >
                          {t("Close", "Đóng")}
                        </button>
                      </div>
                    </div>

                    {(activeRow.telemetry?.stats.length ?? 0) > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                          {t("Pods", "Container")} ({activeRow.telemetry!.stats.length}):
                        </span>
                        {activeRow.telemetry!.stats.map((st, idx) => (
                          <span
                            key={st.containerId ?? idx}
                            className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                              isLight
                                ? "border-slate-200 bg-white text-slate-700"
                                : "border-slate-800 bg-slate-950/70 text-slate-300"
                            }`}
                          >
                            {st.containerId ? st.containerId.slice(0, 12) : `pod-${idx + 1}`}
                            {" · CPU "}
                            {st.cpu?.trim() || "—"}
                            {" · RAM "}
                            {st.memory?.trim() || "—"}
                          </span>
                        ))}
                      </div>
                    )}

                    {(outboundPeers.length > 0 || inboundPeers.length > 0) && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                        {outboundPeers.length > 0 && (
                          <span>
                            {t("Calls →", "Gọi tới →")}{" "}
                            <span className={`font-mono font-medium ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                              {outboundPeers.join(", ")}
                            </span>
                          </span>
                        )}
                        {inboundPeers.length > 0 && (
                          <span>
                            {t("Called by ←", "Được gọi bởi ←")}{" "}
                            <span className={`font-mono font-medium ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                              {inboundPeers.join(", ")}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          {!bottomCollapsed && tab === "logs" && (
            <div className="flex h-full min-h-0 flex-1 flex-col">
              <LiveTerminalConsole
                data={terminalData}
                projectName={projectName}
                isPreviewMode={isPreviewMode && !lastSessionFailed}
                isBooting={isBooting}
                waiting={waiting}
                statusLabel={statusLabel}
                systemError={terminalSystemError}
                diagnosticLines={failedDiagnostics}
                selectedTraceId={inspectedTraceId}
                onSelectTrace={setInspectedTraceId}
                faultedServices={isBlindDiagnosisActive ? [] : faultedServices}
                staticEdges={staticEdgesForBlast}
                isLight={isLight}
                studioStyle={studioStyle}
              />
            </div>
          )}

          {tab === "snapshots" && (
            <section aria-label="Snapshots and runtime recording" className="space-y-3">
              {/* Minimalist Capture Bar: description input + Capture Snapshot + Record Video (auto-focus & stats HUD stay ON by default) */}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  ref={snapshotNoteRef}
                  aria-label="Explain the observed behavior"
                  placeholder={t(
                    "What happened, and how does it compare with your prediction?",
                    "Điều gì đã xảy ra, khớp hay lệch dự đoán của bạn?",
                  )}
                  value={explanation}
                  maxLength={4000}
                  onChange={(event) => setExplanation(event.target.value)}
                  className={`h-9 min-w-[220px] flex-1 text-xs ${
                    isLight
                      ? "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400"
                      : "border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500"
                  }`}
                />

                {/* Primary 1-click verified snapshot capture (requires genuine manual observation note — no auto-fill bypass) */}
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isPreviewMode ||
                    !data.telemetry ||
                    capture.isPending ||
                    capturing ||
                    waiting ||
                    !snapshotNoteValid ||
                    telemetryBehindLastAction ||
                    (data.snapshots?.length ?? 0) >= 8
                  }
                  title={
                    telemetryBehindLastAction
                      ? t(
                          "Waiting for fresh telemetry from the last action before capturing…",
                          "Đang chờ telemetry mới sau thao tác vừa xong rồi mới chụp…",
                        )
                      : !snapshotNoteValid
                        ? t(
                          "Write a real observation note (at least 15 characters and 3 words) before capturing",
                          "Nhập nhận xét thực tế (tối thiểu 15 ký tự và 3 từ) trước khi chụp Snapshot",
                        )
                        : undefined
                  }
                  onClick={() => {
                    if (!snapshotNoteValid || telemetryBehindLastAction) return;
                    const effectiveNote = trimmedSnapshotNote;
                    void captureSnapshot(
                      graphRef.current?.querySelector<SVGSVGElement>("svg[data-studio-graph]") ??
                        null,
                      {
                        explanationOverride: effectiveNote,
                        smartOverlay: activeSmartOverlay,
                      },
                    );
                  }}
                  className="h-9 bg-[#0056D2] px-3.5 text-xs font-semibold text-white hover:bg-[#00419E] disabled:opacity-45"
                >
                  <Camera aria-hidden="true" className="mr-1.5 size-3.5" />
                  {capturing || capture.isPending
                    ? t("Capturing…", "Đang chụp…")
                    : t("Capture evidence snapshot", "Chụp Snapshot minh chứng")}
                </Button>

                <div
                  aria-hidden="true"
                  className={`hidden h-5 w-px sm:block ${isLight ? "bg-slate-200" : "bg-slate-800"}`}
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  {recordingSteps === 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={micEnabled}
                      disabled={
                        isPreviewMode ||
                        data.executionStatus !== "RUNNING" ||
                        recordingStarting ||
                        savingReplay
                      }
                      title={
                        micEnabled
                          ? t(
                              "Microphone narration is on for the next clip",
                              "Mic sẽ được ghi trong video tiếp theo",
                            )
                          : t(
                              "Record microphone narration with the next video (optional)",
                              "Bật mic để ghi âm thanh kèm video tiếp theo (tùy chọn)",
                            )
                      }
                      onClick={() => setMicEnabled((enabled) => !enabled)}
                      className={`h-9 px-2.5 text-xs font-medium disabled:opacity-40 ${
                        micEnabled
                          ? isLight
                            ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            : "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                          : isLight
                            ? "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                            : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {micEnabled ? (
                        <Mic aria-hidden="true" className="mr-1.5 size-3.5" />
                      ) : (
                        <MicOff aria-hidden="true" className="mr-1.5 size-3.5" />
                      )}
                      {micEnabled ? t("Mic on", "Mic đang bật") : t("Mic off", "Mic đang tắt")}
                    </Button>
                  )}
                  {recordingSteps === 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        isPreviewMode ||
                        data.executionStatus !== "RUNNING" ||
                        savingReplay ||
                        recordingStarting ||
                        telemetryBehindLastAction ||
                        (data.snapshots?.length ?? 0) >= 8
                      }
                      title={
                        recordingStarting
                          ? t("Waiting for microphone permission…", "Đang chờ quyền truy cập micro…")
                        : (data.snapshots?.length ?? 0) >= 8
                          ? t(
                              "Maximum 8 verified snapshots/videos reached for this session",
                              "Đã đạt tối đa 8 ảnh/video xác thực trong phiên này",
                            )
                          : telemetryBehindLastAction
                            ? t(
                                "Waiting for fresh telemetry from the last action before recording…",
                                "Đang chờ telemetry mới sau thao tác vừa xong rồi mới quay…",
                              )
                          : isPreviewMode || data.executionStatus !== "RUNNING"
                            ? t(
                                "Start Live Docker first to record a 3D video clip (max 20s)",
                                "Hãy chạy Docker thật trước để quay video 3D (tối đa 20 giây)",
                              )
                            : t(
                                "Record crisp 3D HD video attached to your Lab submission (max 20s)",
                                "Quay video 3D HD đính kèm bài nộp cho Giảng viên (tối đa 20 giây)",
                              )
                      }
                      onClick={() => void startLiveReplayRecording()}
                      className={`h-9 px-3 text-xs font-medium disabled:opacity-40 ${
                        isLight
                          ? "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                      }`}
                    >
                      <Video aria-hidden="true" className="mr-1.5 size-3.5" />
                      {recordingStarting
                        ? t("Preparing…", "Đang chuẩn bị…")
                        : t("Record 3D video", "Quay video 3D")}
                    </Button>
                  ) : (
                    <>
                      <span
                        role="status"
                        className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] font-semibold ${
                          isLight
                            ? "border-rose-300 bg-rose-100 text-rose-800"
                            : "border-rose-500/40 bg-rose-500/20 text-rose-200"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="size-1.5 animate-pulse rounded-full bg-rose-500"
                        />
                        REC {recordingSeconds}s / 20s
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingReplay}
                        onClick={() => void stopAndSaveLiveReplay()}
                        className="h-9 bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        <Square aria-hidden="true" className="mr-1.5 size-3 fill-current" />
                        {savingReplay
                          ? t("Saving video…", "Đang lưu video…")
                          : `${t("Stop & save video", "Dừng & lưu video")} (${recordingSeconds}s)`}
                      </Button>
                    </>
                  )}

                  {data.receiptDigest && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={`h-9 px-2.5 text-xs font-medium ${
                        isLight
                          ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                      }`}
                      onClick={() => void downloadReceipt()}
                    >
                      {data.receiptSignature
                        ? t("Download signed receipt", "Tải biên lai xác thực")
                        : t("Download receipt", "Tải biên lai JSON")}
                    </Button>
                  )}
                </div>
              </div>

              {Boolean(downloadError || replayError) && (
                <p role="alert" className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${isLight ? "border-rose-200 bg-rose-50 text-rose-700" : "border-rose-500/35 bg-rose-500/10 text-rose-200"}`}>
                  {downloadError
                    ? getLocalizedErrorMessage(downloadError, locale)
                    : typeof replayError === "object" && replayError !== null && "vi" in replayError && "en" in replayError
                      ? resolveLocalizedMessage(replayError as LocalizedMessage, locale)
                      : getLocalizedErrorMessage(replayError, locale)}
                </p>
              )}

              {/* Signed Evidence Snapshots & Recorded Videos (frozen Smart HUD is stamped directly onto each image, avoiding live-drift pill mismatch) */}
              {(data.snapshots?.length ?? 0) > 0 && (
                <div className="grid gap-3 md:grid-cols-2">
                  {data.snapshots?.map((snapshot, idx) => (
                    <StudioSnapshotPreviewCard
                      key={snapshot.id}
                      sessionId={snapshot.sessionId || activeSessionId}
                      snapshot={snapshot}
                      index={idx}
                      isLight={isLight}
                      exerciseBadge={smartSnapshotPlan.badge}
                      accentColor={smartSnapshotPlan.accentColor}
                      onDownloadEvidence={(id) => void downloadSnapshot(id)}
                    />
                  ))}
                </div>
              )}

              {/* Local Fallback Replays (clearly labeled as Local-only / Not Submitted) */}
              {liveReplays.length > 0 && (
                <div className="grid gap-2.5 lg:grid-cols-2">
                  {liveReplays.map((replayItem) => {
                    const isScreenshot = replayItem.kind === "LIVE_SCREENSHOT";
                    return (
                      <div
                        key={replayItem.id}
                        className={`space-y-2 rounded-xl border p-3 text-xs ${
                          isLight
                            ? "border-amber-200 bg-amber-50/40 text-slate-900"
                            : "border-amber-500/30 bg-slate-900/75 text-slate-100"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  isLight
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-amber-500/20 text-amber-200"
                                }`}
                              >
                                {t("LOCAL ONLY · NOT SUBMITTED", "LƯU TẠM · CHƯA NỘP")}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {formatLocalizedTime(replayItem.capturedAt, locale)}
                                {replayItem.durationMs
                                  ? ` · ${(replayItem.durationMs / 1000).toFixed(1)}s`
                                  : ""}
                              </span>
                            </div>
                            <p className="mt-1 font-medium">{replayItem.explanation}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void removeLiveReplay(replayItem.id)}
                            aria-label={t("Delete local replay", "Xóa bản lưu tạm")}
                            className={`rounded p-1 transition ${
                              isLight
                                ? "text-slate-400 hover:bg-slate-200/70 hover:text-rose-600"
                                : "text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                            }`}
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </button>
                        </div>

                        {isScreenshot && replayItem.imageData ? (
                          <img
                            src={replayItem.imageData}
                            alt="Captured runtime topology screenshot"
                            className={`max-h-60 w-full rounded-lg border object-contain ${
                              isLight ? "border-slate-200 bg-white" : "border-slate-800 bg-[#070b14]"
                            }`}
                          />
                        ) : replayItem.video && replayItem.video.size > 0 ? (
                          <StudioVideo
                            blob={replayItem.video}
                            durationMs={replayItem.durationMs ?? 0}
                            posterDataUrl={replayItem.imageData}
                          />
                        ) : (
                          <StudioEvidenceReplay
                            frames={replayItem.replay}
                            surfaceTheme={isLight ? "light" : "dark"}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!data.snapshots?.length && liveReplays.length === 0 && (
                <div
                  className={`rounded-xl border border-dashed px-4 py-5 text-center text-xs ${
                    isLight
                      ? "border-slate-200 bg-slate-50/50 text-slate-500"
                      : "border-slate-800 bg-slate-900/30 text-slate-400"
                  }`}
                >
                  {t(
                    "No saved evidence yet. Write a short observation note above, then capture a snapshot or record a 3D video. Only saved evidence is submitted for grading.",
                    "Chưa có minh chứng được lưu. Viết ghi chú quan sát ngắn ở trên, rồi chụp ảnh hoặc quay video 3D. Chỉ minh chứng đã lưu mới được gửi chấm.",
                  )}
                </div>
              )}
            </section>
          )}
            </div>
            )}
          </div>
          </>
          )}
        </div>

        {/* FLOATING RIGHT CONTEXTUAL CARD (Style-Aware, Freely Draggable & Resizable) */}
        {showRight && (() => {
          const rightTopPx = Math.max(16, 16 + rightOffset.y);
          // Reserve space above the open bottom drawer so drawer controls (Expand/Close/Filters) are never occluded.
          const rightBottomReserve = !bottomCollapsed
            ? bottomHeight + 24
            : rightHeight != null || rightOffset.y !== 0
              ? 76
              : 100;
          return (
          <aside
            ref={rightCardRef}
            data-tour="studio-service-inspector"
            onPointerDown={() => setFrontPanel("right")}
            style={{
              top: 16 + rightOffset.y,
              right: 16 - rightOffset.x,
              width: rightWidth,
              maxHeight: `calc(100% - ${rightTopPx + rightBottomReserve}px)`,
              ...(rightHeight != null ? { height: rightHeight } : {}),
              scrollbarWidth: "thin",
              scrollbarColor: isLight ? "#cbd5e1 #ffffff" : "#334155 #0a0f18",
            }}
            className={`pointer-events-auto absolute flex max-w-[calc(100%-4.5rem)] flex-col overflow-hidden sm:max-w-[calc(100%-1rem)] ${
              frontPanel === "right" ? "z-30" : "z-20"
            } ${styleCfg.floatingCardClass}`}
          >
            {/* Left-edge Horizontal Resize Handle */}
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Resize inspector width"
              aria-valuenow={rightWidth}
              aria-valuemin={260}
              aria-valuemax={820}
              title={t("Drag edge to resize width · Double-click to reset", "Kéo viền để chỉnh chiều rộng · Nhấp đúp để đặt lại")}
              onPointerDown={(event) => startResize("right", event)}
              onDoubleClick={() => setRightWidth(rightBaseWidth)}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  setRightWidth((w) => Math.min(820, w + 24));
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  setRightWidth((w) => Math.max(260, w - 24));
                }
              }}
              className="group absolute inset-y-2 left-0 z-20 flex w-2 cursor-col-resize items-center justify-start"
            >
              <span
                className={`h-14 w-1 rounded-full transition-colors ${
                  resizingAxis === "right" || resizingAxis === "right-corner"
                    ? "bg-primary"
                    : "bg-slate-400/35 group-hover:bg-primary/70"
                }`}
              />
            </div>

            {/* Bottom-edge Vertical Resize Handle */}
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="horizontal"
              aria-label="Resize inspector height"
              aria-valuenow={rightHeight ?? 480}
              aria-valuemin={220}
              aria-valuemax={840}
              title={t("Drag edge to resize height · Double-click to reset", "Kéo viền để chỉnh chiều cao · Nhấp đúp để đặt lại")}
              onPointerDown={(event) => startResize("right-height", event)}
              onDoubleClick={() => setRightHeight(null)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setRightHeight((h) => Math.min(840, (h ?? 480) + 24));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setRightHeight((h) => Math.max(220, (h ?? 480) - 24));
                }
              }}
              className="group absolute inset-x-3 bottom-0 z-20 flex h-2 cursor-row-resize items-end justify-center"
            >
              <span
                className={`h-1 w-14 rounded-full transition-colors ${
                  resizingAxis === "right-height" || resizingAxis === "right-corner"
                    ? "bg-primary"
                    : "bg-slate-400/35 group-hover:bg-primary/70"
                }`}
              />
            </div>

            {/* Bottom-left Diagonal Corner Resize Handle */}
            <div
              aria-label="Resize inspector panel"
              title={t("Drag corner to resize · Double-click to reset", "Kéo góc để chỉnh kích thước · Nhấp đúp để đặt lại")}
              onPointerDown={(event) => startResize("right-corner", event)}
              onDoubleClick={() => {
                setRightWidth(rightBaseWidth);
                setRightHeight(null);
              }}
              className="absolute bottom-0 left-0 z-30 size-3.5 cursor-nesw-resize"
            />
            <div
              ref={rightCardContentRef}
              data-testid="studio-inspector-zoom-root"
              style={{ zoom: rightPanelZoom }}
              className="flex min-h-0 w-full flex-auto flex-col overflow-hidden"
            >
            {/* Floating Card Draggable Header with Close Button */}
            <div
              data-drag-handle="inspector"
              title={t("Drag to move · Double-click to reset position", "Kéo để di chuyển · Nhấp đúp để về vị trí cũ")}
              onPointerDown={(event) => startPanelDrag("right", event)}
              onDoubleClick={() => setRightOffset({ x: 0, y: 0 })}
              className={`flex shrink-0 cursor-grab items-center justify-between gap-2 border-b px-3.5 py-2.5 select-none active:cursor-grabbing ${styleCfg.panelHeaderClass}`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <GripVertical className="size-3.5 shrink-0 opacity-45" aria-hidden="true" />
                <p className="truncate text-sm font-bold">
                  {authoring && rightCardMode === "diagnostics"
                    ? t("Impact & Diagnostics", "Chẩn đoán Change Impact")
                    : authoring
                      ? t("Visual Studio Builder", "Soạn bài trên Studio 3D")
                      : selected || t("Service Controls", "Điều khiển Service")}
                </p>
              </div>
              <button
                type="button"
                aria-label={t("Close panel", "Đóng thẻ")}
                onClick={() => setShowRight(false)}
                className={`p-1 transition ${styleCfg.railIdleClass}`}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3 pb-5">
              {authoring && rightCardMode === "diagnostics" ? (
                (() => {
                  const cpuLimitBySvc = new Map<string, number>();
                  for (const act of data.actions) {
                    if (act.status === "CONFIRMED" && act.action === "THROTTLE_CPU" && act.service) {
                      const pct = typeof act.cpuPercent === "number" ? act.cpuPercent : 100;
                      if (pct > 0 && pct < 100) cpuLimitBySvc.set(act.service, pct);
                      else cpuLimitBySvc.delete(act.service);
                    }
                  }
                  const rootCauseIds = [
                    ...new Set([...faultedServices, ...cpuLimitBySvc.keys()]),
                  ];
                  const upstreamAffected = new Set<string>();
                  for (const rootId of rootCauseIds) {
                    const blast = computeStaticBlastRadius(rootId, verifiedStaticEdgesForBlast);
                    for (const svc of blast.upstreamImpacted) {
                      if (!rootCauseIds.includes(svc)) upstreamAffected.add(svc);
                    }
                  }
                  const seenDegradedEdge = new Set<string>();
                  const degradedEdges = (data.telemetry?.serviceGraph ?? [])
                    .filter((e) => e.errorRatePercent > 0 || (e.p95Ms != null && e.p95Ms >= 300))
                    .sort((a, b) => b.errorRatePercent - a.errorRatePercent || (b.p95Ms ?? 0) - (a.p95Ms ?? 0))
                    .map((e) => {
                      if (e.server && e.server.toLowerCase() !== "unknown") return e;
                      const inferred = verifiedStaticEdgesForBlast.find(
                        (se) => se.from === e.client && faultedServices.includes(se.to),
                      )?.to;
                      return inferred ? { ...e, server: inferred } : null;
                    })
                    .filter((e): e is NonNullable<typeof e> => {
                      if (!e) return false;
                      const key = `${e.client}->${e.server}`;
                      if (seenDegradedEdge.has(key)) return false;
                      seenDegradedEdge.add(key);
                      return true;
                    })
                    .slice(0, 6);
                  const hasIssue = rootCauseIds.length > 0 || degradedEdges.length > 0;
                  return (
                    <section
                      aria-label={t("Change Impact Diagnostics", "Chẩn đoán Change Impact")}
                      className="space-y-3 text-xs"
                    >
                      {/* Root Cause Banner */}
                      <div
                        className={`rounded-xl border p-3 ${
                          hasIssue
                            ? isLight
                              ? "border-rose-200 bg-rose-50/80"
                              : "border-rose-500/30 bg-rose-950/30"
                            : isLight
                              ? "border-emerald-200 bg-emerald-50/80"
                              : "border-emerald-500/30 bg-emerald-950/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold">
                            {hasIssue ? (
                              <AlertTriangle className="size-4 text-rose-600" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                            )}
                            {hasIssue
                              ? t("Root Cause & Impact Tree", "Cây Nguyên nhân gốc & Lan truyền")
                              : t("All Services Healthy", "Hệ thống đang hoạt động ổn định")}
                          </span>
                          <span className="font-mono font-semibold">
                            {healthyCount}/{services.length}
                          </span>
                        </div>
                        {!hasIssue && (
                          <p className="mt-1.5 leading-relaxed opacity-85">
                            {t(
                              "No active fault or bottleneck detected. Select any service to inject a fault, throttle CPU, or add load to inspect live propagation.",
                              "Chưa có sự cố hay điểm nghẽn nào. Chọn 1 service để tiêm lỗi, bóp CPU hoặc tăng tải rồi quan sát chuỗi lan truyền trực tiếp.",
                            )}
                          </p>
                        )}
                      </div>

                      {/* Level 1: Root Faulted / Throttled Services */}
                      {rootCauseIds.length > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="font-bold uppercase tracking-wide text-muted-foreground">
                            {t("1. Root cause service(s)", "1. Service nguyên nhân gốc")}
                          </h4>
                          <div className="flex flex-wrap gap-1.5">
                            {rootCauseIds.map((svc) => {
                              const phase = servicePhase(data, svc);
                              const throttlePct = cpuLimitBySvc.get(svc);
                              const tag =
                                phase === "paused"
                                  ? t("Paused", "Tạm dừng")
                                  : phase === "stopped"
                                    ? t("Stopped 0x", "Tắt 0x")
                                    : throttlePct
                                      ? `CPU ${throttlePct}%`
                                      : t("Fault", "Lỗi");
                              return (
                                <button
                                  key={svc}
                                  type="button"
                                  onClick={() => {
                                    studio.setService(svc);
                                    setRightCardMode("service");
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition ${
                                    phase !== "running"
                                      ? isLight
                                        ? "border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                                        : "border-rose-500/40 bg-rose-950/40 text-rose-200 hover:bg-rose-950/70"
                                      : isLight
                                        ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                                        : "border-amber-500/40 bg-amber-950/40 text-amber-200 hover:bg-amber-950/70"
                                  }`}
                                >
                                  <span>{svc}</span>
                                  <span
                                    className={`rounded px-1 py-0.5 text-[9.5px] ${
                                      isLight ? "bg-black/10" : "bg-white/10"
                                    }`}
                                  >
                                    {tag}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Level 2: Upstream Callers Impacted via Reverse BFS */}
                      {upstreamAffected.size > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="font-bold uppercase tracking-wide text-muted-foreground">
                            {t("2. Upstream impacted callers", "2. Service gọi ngược bị ảnh hưởng")}
                          </h4>
                          <div className="flex flex-wrap gap-1.5">
                            {[...upstreamAffected].map((svc) => (
                              <button
                                key={svc}
                                type="button"
                                onClick={() => {
                                  studio.setService(svc);
                                  setRightCardMode("service");
                                }}
                                className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-medium transition ${
                                  isLight
                                    ? "border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-100"
                                    : "border-amber-500/35 bg-amber-950/30 text-amber-200 hover:bg-amber-950/60"
                                }`}
                              >
                                ↑ {svc}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Level 3: Live Degraded OTel Call Edges */}
                      {degradedEdges.length > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="font-bold uppercase tracking-wide text-muted-foreground">
                            {t("3. Live failing / slow edges (OTel)", "3. Đường gọi lỗi / chậm thực tế (OTel)")}
                          </h4>
                          <ul className="space-y-1">
                            {degradedEdges.map((edge) => (
                              <li
                                key={`${edge.client}->${edge.server}`}
                                className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] ${
                                  isLight ? "border-slate-200 bg-white" : "border-slate-800 bg-slate-900/60"
                                }`}
                              >
                                <span className="min-w-0 break-all font-semibold">
                                  {edge.client} → {edge.server}
                                </span>
                                <span className="shrink-0 space-x-1.5">
                                  {edge.errorRatePercent > 0 && (
                                    <span className={isLight ? "font-bold text-rose-600" : "font-bold text-rose-300"}>
                                      {edge.errorRatePercent.toFixed(0)}% err
                                    </span>
                                  )}
                                  {edge.p95Ms != null && (
                                    <span className="text-muted-foreground">{Math.round(edge.p95Ms)}ms</span>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="flex gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="flex-1 text-xs"
                          onClick={() => {
                            setTab("logs");
                            setBottomCollapsed(false);
                          }}
                        >
                          <Terminal className="mr-1.5 size-3.5" aria-hidden="true" />
                          {t("Open Logs & Traces", "Mở Logs & Traces")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="flex-1 text-xs"
                          onClick={() => setRightCardMode("service")}
                        >
                          {t("Control Service", "Điều khiển Service")}
                        </Button>
                      </div>
                    </section>
                  );
                })()
              ) : !authoring ? (
                (() => {
                  const selSvc =
                    canvasSelected ||
                    selected ||
                    services[0] ||
                    (!authoring ? step1RememberedService : "") ||
                    "";
                  const rawSelRunning = selSvc ? runningFor(data, selSvc) : undefined;
                  const selRunning = isBlindDiagnosisActive
                    ? Math.max(1, rawSelRunning ?? 1)
                    : rawSelRunning;
                  const selObs = selSvc ? data.telemetry?.services.find((s) => s.service === selSvc) : undefined;
                  const selStats = isBlindDiagnosisActive
                    ? { cpu: "—", memory: "—", containers: 1, netRxBytes: null, netTxBytes: null }
                    : summarizeServiceStats(selObs?.stats);
                  const [ramUsed, ramLimit] = selStats.memory.split("/").map((part) => part.trim());
                  const ramUsedMiB = parseMemoryMiB(ramUsed);
                  const ramLimitMiB = parseMemoryMiB(ramLimit);
                  const ramPct =
                    ramUsedMiB !== undefined && ramLimitMiB !== undefined && ramLimitMiB > 0
                      ? Math.min(100, Math.round((ramUsedMiB / ramLimitMiB) * 100))
                      : null;
                  const selBlock = blocks.find((b) => b.service === selSvc);
                  const selCanScale = Boolean(selBlock?.canScale ?? (selSvc && !data.topology));
                  const selPhase = isBlindDiagnosisActive
                    ? "running"
                    : selSvc
                      ? servicePhase(data, selSvc)
                      : "stopped";
                  const selPaused = selPhase === "paused";
                  const selStopped = selRunning === 0 && !selPaused;
                  const sessionLiveActive = !isPreviewMode && data.executionStatus === "RUNNING" && Boolean(selSvc);
                  const canLiveAct = sessionLiveActive && !actionBudgetExhausted;
                  const allowedSet =
                    missionCard?.allowedActions && missionCard.allowedActions.length > 0
                      ? new Set(missionCard.allowedActions.map((a) => a.toUpperCase()))
                      : null;
                  const isOutsideImpactScope =
                    requiredImpactTargets.length > 0 &&
                    Boolean(selSvc) &&
                    !requiredImpactTargetSet.has(selSvc);
                  const isAllowed = (act: string) => !allowedSet || allowedSet.has(act);
                  const disabledHint = (act: string) =>
                    actionBudgetExhausted && act !== "SET_LOAD"
                      ? t(
                          `Change budget exhausted (${exerciseActionsUsed}/${exerciseMaxActions}). Capture a Snapshot and finish Studio to submit.`,
                          `Đã hết ngân sách lệnh can thiệp (${exerciseActionsUsed}/${exerciseMaxActions}). Hãy chụp Snapshot và bấm Kết thúc Studio để nộp bài.`,
                        )
                      : needsPrediction
                        ? isRootCauseDiagnosis
                          ? t(
                              "Lock your root-cause diagnosis above before running a Docker action",
                              "Hãy khóa chẩn đoán nguyên nhân gốc ở khung bên trên trước khi chạy thao tác Docker",
                            )
                          : t(
                              "Lock your impact prediction above before running a Docker action",
                              "Hãy khóa dự đoán phạm vi ảnh hưởng ở khung bên trên trước khi chạy thao tác Docker",
                            )
                        : isOutsideImpactScope && ["STOP", "START", "PAUSE", "RESUME"].includes(act)
                          ? t(
                              `On Change Impact labs, run fault/recovery actions only on prescribed target service(s): ${requiredImpactTargets.map((r) => r.service).join(", ")}`,
                              `Trong bài Change Impact, chỉ thao tác trên service mục tiêu của đề: ${requiredImpactTargets.map((r) => r.service).join(", ")}`,
                            )
                          : !isAllowed(act)
                            ? t("Disabled by exercise configuration", "Thao tác bị tắt trong cấu hình đề bài")
                            : undefined;
                  const selThrottleAct = [...data.actions]
                    .reverse()
                    .find(
                      (a) =>
                        a.service === selSvc &&
                        a.status === "CONFIRMED" &&
                        a.action === "THROTTLE_CPU",
                    );
                  const selLiveQuotaPct =
                    isBlindDiagnosisActive
                      ? 100
                      : typeof selObs?.cpuQuotaPercent === "number"
                        ? selObs.cpuQuotaPercent
                        : typeof selThrottleAct?.cpuPercent === "number"
                          ? selThrottleAct.cpuPercent
                          : 100;
                  const selActiveQuotaPct = selLiveQuotaPct < 100 ? selLiveQuotaPct : null;
                  const selQuotaObservedPct =
                    !isBlindDiagnosisActive && typeof selObs?.cpuQuotaObservedPercent === "number"
                      ? selObs.cpuQuotaObservedPercent
                      : undefined;
                  const selQuotaVerified =
                    !isBlindDiagnosisActive && typeof selObs?.cpuQuotaVerified === "boolean"
                      ? selObs.cpuQuotaVerified
                      : undefined;
                  const selQuotaError =
                    !isBlindDiagnosisActive && typeof selObs?.cpuQuotaError === "string"
                      ? selObs.cpuQuotaError
                      : undefined;
                  const selExerciseTypeUpper = String(
                    (data.exerciseCriteria as { exerciseType?: string } | null | undefined)?.exerciseType ??
                      data.exerciseEvaluation?.exerciseType ??
                      "",
                  ).toUpperCase();
                  const isChangeImpactExercise = selExerciseTypeUpper === "CHANGE_IMPACT";
                  const isOutageRecoveryExercise = selExerciseTypeUpper === "CIRCUIT_BREAKER";
                  const isCpuDegradationExercise = selExerciseTypeUpper === "CONFIG_REGRESSION";
                  const isCompoundExamExercise = selExerciseTypeUpper === "CUSTOM";
                  // Keep Change Impact, Outage Recovery, CPU Degradation, and Compound Exam pinned at top after lock so Phase 2 cues never jump offscreen.
                  const pinExercisePanelTop =
                    !isPreviewMode &&
                    studio.services.length > 0 &&
                    data.executionStatus === "RUNNING" &&
                    (needsPrediction ||
                      isChangeImpactExercise ||
                      isOutageRecoveryExercise ||
                      isCpuDegradationExercise ||
                      isCompoundExamExercise);
                  const handleRunPrescribedChange = (
                    kind: "START" | "STOP" | "SCALE" | "PAUSE" | "RESUME" | "THROTTLE_CPU" | "SET_LOAD",
                    targetService: string,
                    rep?: number,
                    cpuPct?: number,
                    targetRps?: number,
                  ) => {
                    if (kind === "STOP" || kind === "START" || kind === "SCALE") {
                      void dispatchCommand(kind, targetService, rep);
                    } else {
                      void studio.send(kind, targetService, rep, cpuPct, targetRps);
                    }
                  };
                  return (
                    <section
                      aria-label={t("Live Service Controls", "Điều khiển Service")}
                      className={`space-y-3.5 text-[13px] ${isLight ? "text-slate-900" : "dark text-slate-100"}`}
                    >
                      {pinExercisePanelTop && (
                          <StudioExercisePanel
                            data={data}
                            services={studio.services}
                            busy={busy}
                            isLight={isLight}
                            submittingPrediction={studio.prediction.isPending}
                            onLockPrediction={(svcs, rationale, tiers) =>
                              void studio.submitPrediction(svcs, rationale, tiers)
                            }
                            onRunPrescribedChange={handleRunPrescribedChange}
                          />
                        )}
                      {/* Service Picker & Status */}
                      <div className={`p-3 ${styleCfg.subSurfaceClass}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate font-mono text-sm font-bold ${isLight ? "text-slate-900" : "text-slate-100"}`}>
                            {selSvc || t("No service selected", "Chưa chọn service")}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold ${
                              !isLiveRunning
                                ? isBooting
                                  ? isLight
                                    ? "border-sky-300 bg-sky-50 text-sky-700"
                                    : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                                  : isLight
                                    ? "border-slate-300 bg-white text-slate-600"
                                    : "border-slate-700 bg-slate-900 text-slate-300"
                                : selPaused
                                  ? isLight
                                    ? "border-amber-300 bg-amber-50 text-amber-800"
                                    : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                  : selStopped
                                    ? isLight
                                      ? "border-rose-300 bg-rose-50 text-rose-700"
                                      : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                    : selRunning && selRunning > 0
                                      ? isLight
                                        ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                      : isLight
                                        ? "border-slate-300 bg-white text-slate-600"
                                        : "border-slate-700 bg-slate-900 text-slate-300"
                            }`}
                          >
                            {!isLiveRunning
                              ? isBooting
                                ? t("BOOTING", "ĐANG KHỞI ĐỘNG")
                                : isCancelled || lastSessionFailed || isTimedOut
                                  ? t("STOPPED", "ĐÃ DỪNG")
                                  : t("STANDBY", "CHỜ")
                              : selPaused
                                ? t("PAUSED", "TẠM DỪNG")
                                : selStopped
                                  ? t("CRASHED · 0x", "ĐANG TẮT · 0x")
                                  : selRunning != null
                                    ? `${t("RUNNING", "ĐANG CHẠY")} · ${selRunning}x`
                                    : t("STANDBY", "CHỜ")}
                          </span>
                        </div>
                        <dl className="mavis-tabular mt-2.5 grid grid-cols-2 gap-1.5">
                          <div className={`flex items-center justify-between gap-1.5 border px-2.5 py-1.5 ${styleCfg.controlRadiusClass} ${styleCfg.controlIdleClass}`}>
                            <dt className={`shrink-0 text-[11px] ${styleCfg.subtleTextClass}`}>{t("Replicas", "Bản sao")}</dt>
                            <dd className="whitespace-nowrap font-mono text-xs font-bold">
                              {selRunning ?? "—"}
                            </dd>
                          </div>
                          <div
                            title={(() => {
                              const baseCpus = data.limits?.cpus ?? 0.5;
                              const effCpus =
                                selActiveQuotaPct !== null
                                  ? Math.max(0.05, Math.round(baseCpus * selActiveQuotaPct) / 100)
                                  : baseCpus;
                              return t(
                                `% of 1 host CPU core · Pod cgroup limit: ${effCpus} vCPU (${Math.round(effCpus * 100)}% host core)${selActiveQuotaPct !== null ? ` · Quota ${selActiveQuotaPct}%` : ""}`,
                                `% trên 1 nhân CPU máy chủ · Hạn mức pod: ${effCpus} vCPU (${Math.round(effCpus * 100)}% 1 nhân)${selActiveQuotaPct !== null ? ` · Quota ${selActiveQuotaPct}%` : ""}`,
                              );
                            })()}
                            className={`flex items-center justify-between gap-1.5 border px-2.5 py-1.5 ${styleCfg.controlRadiusClass} ${styleCfg.controlIdleClass}`}
                          >
                            <dt className={`shrink-0 text-[11px] ${styleCfg.subtleTextClass}`}>CPU</dt>
                            <dd className="whitespace-nowrap font-mono text-xs font-bold">
                              {selStats.cpu}
                              {data.limits?.cpus !== undefined && (
                                <span className={`ml-1 text-[10px] font-medium ${selActiveQuotaPct !== null ? (isLight ? "text-amber-700 font-bold" : "text-amber-300 font-bold") : styleCfg.subtleTextClass}`}>
                                  /
                                  {(() => {
                                    const replicas = Math.max(1, selRunning ?? selStats.containers ?? 1);
                                    const perPod =
                                      selActiveQuotaPct !== null
                                        ? Math.max(
                                            0.05,
                                            Math.round(data.limits.cpus * selActiveQuotaPct) / 100,
                                          )
                                        : data.limits.cpus;
                                    return Math.round(perPod * replicas * 100) / 100;
                                  })()}
                                  v
                                </span>
                              )}
                            </dd>
                          </div>
                          <div
                            data-testid="studio-inspector-ram-card"
                            className={`col-span-2 border px-2.5 py-1.5 ${styleCfg.controlRadiusClass} ${styleCfg.controlIdleClass}`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <dt className={`shrink-0 text-[11px] ${styleCfg.subtleTextClass}`}>RAM</dt>
                              <dd className={`whitespace-nowrap font-mono text-[11.5px] font-bold ${isLight ? "text-slate-900" : "text-slate-100"}`}>
                                {ramLimit ? (
                                  <>
                                    {ramUsed}
                                    <span className={`font-medium ${isLight ? "text-slate-400" : "text-slate-500"}`}> / {ramLimit}</span>
                                    {ramPct !== null && (
                                      <span className={`ml-1.5 text-[10.5px] font-semibold ${styleCfg.subtleTextClass}`}>
                                        ({ramPct}%)
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  selStats.memory
                                )}
                              </dd>
                            </div>
                            {ramPct !== null && (
                              <div className={`mt-1.5 h-1.5 w-full overflow-hidden rounded-full ${isLight ? "bg-slate-100" : "bg-slate-800"}`}>
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    ramPct >= 85
                                      ? "bg-rose-500"
                                      : ramPct >= 70
                                        ? "bg-amber-500"
                                        : "bg-emerald-500"
                                  }`}
                                  style={{ width: `${ramPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </dl>
                      </div>

                      {/* Real Docker Lifecycle & Fault Injection Actions (Hidden on Change Impact where prescribed target buttons above replace manual Stop/Pause) */}
                      {!isChangeImpactExercise && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className={`text-[11px] font-bold uppercase tracking-wider ${styleCfg.subtleTextClass}`}>
                            {t("Live Docker Actions", "Thao tác Docker thật")}
                          </p>
                          <div className="flex items-center gap-1.5">
                            {exerciseMaxActions != null && (
                              <span
                                data-testid="studio-action-budget-pill"
                                title={t(
                                  "Docker change budget — Stop/Start/Scale/CPU count; RPS load adjustments are free.",
                                  "Ngân sách lệnh can thiệp Docker — Dừng/Khởi động/Scale/CPU tính lượt; chỉnh tải RPS miễn phí.",
                                )}
                                className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${
                                  actionBudgetExhausted
                                    ? isLight
                                      ? "border-rose-300 bg-rose-50 text-rose-700"
                                      : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                    : exerciseMaxActions - exerciseActionsUsed <= 1
                                      ? isLight
                                        ? "border-amber-300 bg-amber-50 text-amber-800"
                                        : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                      : isLight
                                        ? "border-sky-300 bg-sky-50 text-sky-800"
                                        : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                                }`}
                              >
                                {t("Changes", "Can thiệp")}: {exerciseActionsUsed}/{exerciseMaxActions}
                              </span>
                            )}
                            {!sessionLiveActive ? (
                              <span className={`text-[11px] font-medium ${isLight ? "text-amber-700" : "text-amber-300"}`}>
                                {t("Click Run to activate", "Bấm Chạy Docker để bật")}
                              </span>
                            ) : actionBudgetExhausted ? (
                              <span className={`text-[11px] font-semibold ${isLight ? "text-rose-700" : "text-rose-300"}`}>
                                {t("Budget reached", "Hết lượt")}
                              </span>
                            ) : needsPrediction ? (
                              <span className={`text-[11px] font-medium ${isLight ? "text-indigo-700" : "text-indigo-300"}`}>
                                {isRootCauseDiagnosis
                                  ? t("Lock diagnosis first", "Khóa chẩn đoán trước")
                                  : t("Lock prediction first", "Khóa dự đoán trước")}
                              </span>
                            ) : busy ? (
                              <span
                                data-testid="studio-actions-busy-hint"
                                role="status"
                                aria-label={
                                  waiting || action.isPending
                                    ? t("Running Docker action…", "Đang chạy lệnh Docker…")
                                    : t("Reconnecting…", "Đang kết nối lại…")
                                }
                                title={
                                  waiting || action.isPending
                                    ? t("Running Docker action…", "Đang chạy lệnh Docker…")
                                    : t("Reconnecting…", "Đang kết nối lại…")
                                }
                                className={`inline-flex shrink-0 items-center ${isLight ? "text-sky-600" : "text-sky-400"}`}
                              >
                                <RefreshCw aria-hidden="true" className="size-3.5 animate-spin" />
                              </span>
                            ) : null}
                          </div>
                        </div>
                        {(isAllowed("STOP") || isAllowed("START") || isAllowed("PAUSE") || isAllowed("RESUME")) && (
                        <div className="grid grid-cols-2 gap-2">
                          {isAllowed("STOP") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title={disabledHint("STOP")}
                            disabled={!canLiveAct || busy || needsPrediction || isOutsideImpactScope || selPhase !== "running" || !isAllowed("STOP")}
                            onClick={() => void dispatchCommand("STOP", selSvc)}
                            className={`h-9 whitespace-nowrap text-xs font-semibold disabled:opacity-40 ${
                              isLight
                                ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                : "border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                            }`}
                          >
                            <Square className="mr-1.5 size-3.5 fill-current" aria-hidden="true" />
                            {t("Stop", "Dừng")}
                          </Button>
                          )}
                          {isAllowed("START") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title={disabledHint("START")}
                            disabled={
                              !canLiveAct ||
                              busy ||
                              needsPrediction ||
                              isOutsideImpactScope ||
                              !isAllowed("START") ||
                              (isDirectBlindOutageRecovery
                                ? isGatewayService(selSvc)
                                : selPhase !== "stopped")
                            }
                            onClick={() => {
                              if (isDirectBlindOutageRecovery && selPhase !== "stopped") {
                                setWrongBlindStarts((n) => n + 1);
                                toast.error(
                                  t(
                                    `${selSvc} is already running normally (not the stopped culprit) — 1 change attempt deducted.`,
                                    `${selSvc} đang chạy bình thường (không phải service bị tắt) — đã trừ 1 lượt can thiệp.`,
                                  ),
                                );
                                return;
                              }
                              void dispatchCommand("START", selSvc);
                            }}
                            className={`h-9 whitespace-nowrap text-xs font-semibold disabled:opacity-40 ${
                              isLight
                                ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                            }`}
                          >
                            <Play className="mr-1.5 size-3.5 fill-current" aria-hidden="true" />
                            {t("Start", "Khởi động")}
                          </Button>
                          )}
                          {isAllowed("PAUSE") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title={disabledHint("PAUSE")}
                            disabled={!canLiveAct || busy || needsPrediction || isOutsideImpactScope || selPhase !== "running" || !isAllowed("PAUSE")}
                            onClick={() => void studio.send("PAUSE", selSvc)}
                            className={`h-9 whitespace-nowrap text-xs font-semibold disabled:opacity-40 ${
                              isLight
                                ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                : "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                            }`}
                          >
                            {t("Pause", "Tạm dừng")}
                          </Button>
                          )}
                          {isAllowed("RESUME") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title={disabledHint("RESUME")}
                            disabled={!canLiveAct || busy || needsPrediction || isOutsideImpactScope || selPhase !== "paused" || !isAllowed("RESUME")}
                            onClick={() => void studio.send("RESUME", selSvc)}
                            className={`h-9 whitespace-nowrap text-xs font-semibold disabled:opacity-40 ${
                              isLight
                                ? "border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100"
                                : "border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                            }`}
                          >
                            {t("Resume", "Tiếp tục")}
                          </Button>
                          )}
                        </div>
                        )}

                        {/* Scale Replicas (1..3) — shown only when SCALE is allowed for this exercise */}
                        {isAllowed("SCALE") && (
                        <div className="space-y-1">
                          <div className={`flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wide ${styleCfg.subtleTextClass}`}>
                            <span>{t("Scale Replicas (1–3)", "Nhân bản Replica (1–3)")}</span>
                            <div className="flex items-center gap-1.5">
                              {exerciseMaxExtraReplicas != null && (
                                <span
                                  data-testid="studio-resource-quota-pill"
                                  title={t(
                                    "Cluster extra-pod pool across all services. Scale any scaled service back to 1x to refund pods.",
                                    "Kho pod dự phòng chung toàn cụm. Giảm service đang mở rộng về 1x sẽ hoàn trả pod vào kho.",
                                  )}
                                  className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold normal-case tracking-normal ${
                                    exerciseExtraPodsUsed >= exerciseMaxExtraReplicas
                                      ? isLight
                                        ? "border-rose-300 bg-rose-50 text-rose-700"
                                        : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                      : exerciseMaxExtraReplicas - exerciseExtraPodsUsed === 1
                                        ? isLight
                                          ? "border-amber-300 bg-amber-50 text-amber-800"
                                          : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                        : isLight
                                          ? "border-sky-300 bg-sky-50 text-sky-800"
                                          : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                                  }`}
                                >
                                  {t("Quota", "Kho")}: +{exerciseExtraPodsUsed}/+{exerciseMaxExtraReplicas}
                                </span>
                              )}
                              {selRunning != null && selPhase === "running" && (
                                <span className="font-mono font-bold text-foreground">×{selRunning}</span>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {([1, 2, 3] as const).map((rep) => {
                              const curRep = selRunning ?? 1;
                              const curSvcExtra = Math.max(0, curRep - 1);
                              const projectedExtra =
                                Math.max(0, exerciseExtraPodsUsed - curSvcExtra) + Math.max(0, rep - 1);
                              const exceedsQuota =
                                !authoring &&
                                !isPreviewMode &&
                                exerciseMaxExtraReplicas != null &&
                                rep > curRep &&
                                projectedExtra > exerciseMaxExtraReplicas;
                              const scaleTitle = exceedsQuota
                                ? t(
                                    `Exceeds cluster scale quota (+${projectedExtra}/+${exerciseMaxExtraReplicas} extra pods). Scale another service down to 1x first.`,
                                    `Vượt kho mở rộng (+${projectedExtra}/+${exerciseMaxExtraReplicas} pod). Hãy giảm 1 service khác về 1x để hoàn trả pod trước.`,
                                  )
                                : disabledHint("SCALE");
                              const isPendingThisScale = Boolean(
                                (data.actions ?? []).some(
                                  (a) =>
                                    a.action === "SCALE" &&
                                    a.service === selSvc &&
                                    a.replicas === rep &&
                                    (a.status === "PENDING" || a.status === "RUNNING"),
                                ),
                              );
                              return (
                                <Button
                                  key={rep}
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  title={scaleTitle}
                                  disabled={
                                    !canLiveAct ||
                                    busy ||
                                    needsPrediction ||
                                    !selCanScale ||
                                    selPhase !== "running" ||
                                    !isAllowed("SCALE") ||
                                    selRunning === rep ||
                                    exceedsQuota
                                  }
                                  onClick={() => void dispatchCommand("SCALE", selSvc, rep)}
                                  className={`h-8 whitespace-nowrap border font-mono text-xs font-semibold disabled:opacity-45 ${styleCfg.controlRadiusClass} ${
                                    isPendingThisScale
                                      ? isLight
                                        ? "border-sky-400 bg-sky-50 text-sky-700 opacity-100"
                                        : "border-sky-400/70 bg-sky-500/20 text-sky-200 opacity-100"
                                      : selRunning === rep && selPhase === "running"
                                        ? styleCfg.controlActiveClass
                                        : styleCfg.controlIdleClass
                                  }`}
                                >
                                  {isPendingThisScale && (
                                    <RefreshCw aria-hidden="true" className="mr-1 size-3 animate-spin" />
                                  )}
                                  ×{rep}
                                </Button>
                              );
                            })}
                          </div>
                        </div>
                        )}

                        {/* CPU Throttle (cgroup) — shown only when THROTTLE_CPU is allowed for this exercise */}
                        {isAllowed("THROTTLE_CPU") && (
                        <div className="space-y-1">
                          <div className={`flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide ${styleCfg.subtleTextClass}`}>
                            <span>{t("CPU Throttle (cgroup)", "Giới hạn CPU (cgroup)")}</span>
                            {selPhase === "running" && (
                              <span className="inline-flex items-center gap-1.5">
                                {selQuotaVerified === false && (
                                  <span
                                    data-testid="studio-inspector-quota-unverified"
                                    title={t(
                                      `The runner could not confirm the CPU quota in Docker${selQuotaObservedPct !== undefined ? ` — observed ${selQuotaObservedPct}%` : ""}${selQuotaError ? ` (${selQuotaError})` : ""}. Treat the CPU limit as unverified.`,
                                      `Runner chưa xác minh được quota CPU trong Docker${selQuotaObservedPct !== undefined ? ` — quan sát ${selQuotaObservedPct}%` : ""}${selQuotaError ? ` (${selQuotaError})` : ""}. Hạn mức CPU chưa được xác nhận.`,
                                    )}
                                    className={`rounded px-1 py-0.5 text-[10px] font-bold ${
                                      isLight ? "bg-rose-100 text-rose-700" : "bg-rose-500/20 text-rose-200"
                                    }`}
                                  >
                                    {t("Unverified", "Chưa xác minh")}
                                    {selQuotaObservedPct !== undefined ? ` · ${selQuotaObservedPct}%` : ""}
                                  </span>
                                )}
                                {selQuotaVerified === true && selQuotaObservedPct !== undefined && (
                                  <span
                                    data-testid="studio-inspector-quota-verified"
                                    className={`rounded px-1 py-0.5 text-[10px] font-semibold ${
                                      isLight ? "bg-emerald-100 text-emerald-800" : "bg-emerald-500/20 text-emerald-200"
                                    }`}
                                  >
                                    {t("Verified", "Đã xác minh")} · {selQuotaObservedPct}%
                                  </span>
                                )}
                                <span
                                  className={`font-mono font-bold ${
                                    selActiveQuotaPct !== null
                                      ? isLight
                                        ? "text-amber-700"
                                        : "text-amber-300"
                                      : "text-foreground"
                                  }`}
                                >
                                  {selLiveQuotaPct}%
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {[10, 25, 50, 100].map((pct) => {
                              const isCurrentQuota = selPhase === "running" && selLiveQuotaPct === pct;
                              return (
                                <Button
                                  key={pct}
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  aria-pressed={isCurrentQuota}
                                  title={disabledHint("THROTTLE_CPU")}
                                  disabled={!canLiveAct || busy || needsPrediction || selPhase !== "running" || !isAllowed("THROTTLE_CPU") || isCurrentQuota}
                                  onClick={() => void studio.send("THROTTLE_CPU", selSvc, undefined, pct)}
                                  className={`h-8 whitespace-nowrap border px-1 font-mono text-[11.5px] font-semibold disabled:opacity-45 ${styleCfg.controlRadiusClass} ${
                                    isCurrentQuota
                                      ? styleCfg.controlActiveClass
                                      : styleCfg.controlIdleClass
                                  }`}
                                >
                                  CPU {pct}%
                                </Button>
                              );
                            })}
                          </div>
                        </div>
                        )}

                        {/* Live Probe Load (RPS) — free of change budget so students can test load freely (bounded by lab load floor) */}
                        {isAllowed("SET_LOAD") && (() => {
                          const effectiveMinLoadRps =
                            typeof data.minLoadRps === "number" && data.minLoadRps >= 5
                              ? data.minLoadRps
                              : typeof missionCard?.initialLoadRps === "number" && missionCard.initialLoadRps >= 5
                                ? missionCard.initialLoadRps
                                : null;
                          return (
                        <div className="space-y-1 border-t border-border/60 pt-2">
                          <div className={`flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wide ${styleCfg.subtleTextClass}`}>
                            <span className="flex items-center gap-1.5">
                              <span>{t("Live Probe Load (RPS)", "Tải Probe trực tiếp (RPS)")}</span>
                              {effectiveMinLoadRps != null && (
                                <span
                                  data-testid="studio-load-floor-pill"
                                  title={t(
                                    `Required minimum traffic floor for this lab (${effectiveMinLoadRps} RPS). You may raise load higher, but not lower it below ${effectiveMinLoadRps} RPS.`,
                                    `Mức tải tối thiểu bắt buộc của bài (${effectiveMinLoadRps} RPS). Bạn có thể tăng tải cao hơn nhưng không được hạ thấp hơn ${effectiveMinLoadRps} RPS.`,
                                  )}
                                  className={`rounded border px-1 py-0 font-mono text-[9.5px] font-semibold normal-case tracking-normal ${
                                    isLight
                                      ? "border-sky-300 bg-sky-50 text-sky-800"
                                      : "border-sky-500/35 bg-sky-500/10 text-sky-200"
                                  }`}
                                >
                                  ≥{effectiveMinLoadRps}
                                </span>
                              )}
                              {exerciseMaxActions != null && (
                                <span
                                  className={`rounded border px-1 py-0 text-[9.5px] font-semibold normal-case tracking-normal ${
                                    isLight
                                      ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                  }`}
                                >
                                  {t("Free", "Miễn phí")}
                                </span>
                              )}
                            </span>
                            <span className="font-mono font-bold text-foreground">
                              {data.telemetry?.probe?.targetRps ?? effectiveMinLoadRps ?? 1} RPS
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1.5">
                            {[1, 5, 15, 30, 50].map((rps) => {
                              const activeTargetRps = data.telemetry?.probe?.targetRps ?? 1;
                              const belowLoadFloor =
                                !authoring && !isPreviewMode && effectiveMinLoadRps != null && rps < effectiveMinLoadRps;
                              return (
                                <Button
                                  key={rps}
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  title={
                                    belowLoadFloor
                                      ? t(
                                          `Cannot lower load below this lab's required traffic floor (${effectiveMinLoadRps} RPS).`,
                                          `Không thể hạ tải thấp hơn mức tối thiểu của đề (${effectiveMinLoadRps} RPS).`,
                                        )
                                      : disabledHint("SET_LOAD")
                                  }
                                  disabled={!sessionLiveActive || busy || needsPrediction || !isAllowed("SET_LOAD") || activeTargetRps === rps || belowLoadFloor}
                                  onClick={() =>
                                    void studio.send("SET_LOAD", selSvc, undefined, undefined, rps)
                                  }
                                  className={`h-8 whitespace-nowrap border px-1.5 font-mono text-xs font-semibold disabled:opacity-45 ${styleCfg.controlRadiusClass} ${
                                    sessionLiveActive && activeTargetRps === rps
                                      ? styleCfg.controlActiveClass
                                      : styleCfg.controlIdleClass
                                  }`}
                                >
                                  {rps}
                                </Button>
                              );
                            })}
                          </div>
                        </div>
                          );
                        })()}
                      </div>
                      )}

                      {/* Exercise Panel (when not pinned at top, e.g. post-lock recovery or completed evaluation) */}
                      {!isPreviewMode &&
                        !pinExercisePanelTop &&
                        studio.services.length > 0 &&
                        (data.executionStatus === "RUNNING" || Boolean(data.exerciseEvaluation)) && (
                          <StudioExercisePanel
                            data={data}
                            services={studio.services}
                            busy={busy}
                            isLight={isLight}
                            submittingPrediction={studio.prediction.isPending}
                            onLockPrediction={(svcs, rationale, tiers) =>
                              studio.submitPrediction(svcs, rationale, tiers)
                            }
                            onRunPrescribedChange={handleRunPrescribedChange}
                          />
                        )}
                    </section>
                  );
                })()
              ) : (
              <div className={isLight ? "space-y-3 text-slate-900" : "dark space-y-3 text-slate-100"}>
            {authoring && (() => {
              const endpointList: EndpointOption[] = authoring.endpointOptions?.length
                ? [...authoring.endpointOptions]
                : [
                    {
                      path: baselineDraft || "/health",
                      label: `GET ${baselineDraft || "/health"}`,
                      verified: false,
                      origin: baselineDraft && baselineDraft !== "/health" ? "manual" : "fallback",
                    },
                  ];
              const hasSelectedEndpoint = endpointList.some((ep) => ep.path === baselineDraft);
              const activeGoalTargetSvc =
                authoring.targetChangeAction?.service ||
                (activeGoalId === "scale" ? replicaSvcDraft || authoring.replicaService : "") ||
                (activeGoalId === "recovery" ? authoring.initialStoppedServices[0] ?? "" : "") ||
                null;
              const smartPick = smartPickBaselineEndpoint({
                endpointOptions: endpointList,
                currentPath: baselineDraft,
                targetService: activeGoalTargetSvc,
                edges: verifiedStaticEdgesForBlast,
              });
              const hasVerifiedRoutes = endpointList.some((ep) => ep.verified);
              const themeBox = styleCfg.subSurfaceClass;
              const themeActiveBtn = styleCfg.controlActiveClass;
              const themeActiveMuted = styleCfg.controlActiveMutedClass;
              const themeIdleBtn = styleCfg.controlIdleClass;
              const themeSubtleText = styleCfg.subtleTextClass;
              const themeRadius = styleCfg.controlRadiusClass;
              const selectPopoverClass =
                studioStyle === "pop"
                  ? "border-2 border-slate-900 bg-white text-slate-950 shadow-[3px_3px_0_#0F172A]"
                  : studioStyle === "blueprint"
                    ? "border border-blue-300 bg-[#FAFDFE] text-slate-900 shadow-md"
                    : isLight
                      ? "border border-sky-200/90 bg-white text-slate-900 shadow-lg"
                      : "border border-slate-700 bg-[#0C1324] text-slate-100 shadow-xl";
              const selectItemFocusClass =
                studioStyle === "pop"
                  ? "focus:bg-[#DBEAFE] focus:text-slate-950"
                  : studioStyle === "blueprint"
                    ? "focus:bg-[#E6F0FF] focus:text-blue-950"
                    : isLight
                      ? "focus:bg-sky-50 focus:text-sky-950"
                      : "focus:bg-sky-500/20 focus:text-sky-100";
              const advancedGoalBadge =
                activeGoalId === "change-impact"
                  ? t("Change Impact", "Phân tích ảnh hưởng")
                  : activeGoalId === "scale"
                    ? t("Scale-Out", "Chịu tải & Scale")
                    : activeGoalId === "recovery"
                      ? t("Outage Recovery", "Khôi phục sự cố")
                      : activeGoalId === "cpu"
                        ? t("CPU Degradation", "Tắc nghẽn CPU")
                        : t("Compound Exam", "Đề thi Tổng hợp");
              const presetBtn = (active: boolean) =>
                `h-7 whitespace-nowrap border px-1.5 font-mono text-[11px] font-semibold transition disabled:opacity-45 ${themeRadius} ${
                  active ? styleCfg.controlActiveClass : styleCfg.controlIdleClass
                }`;
              const goalPillClass =
                studioStyle === "pop"
                  ? "border-slate-900 bg-[#DBEAFE] text-slate-950"
                  : studioStyle === "blueprint"
                    ? "border-blue-300 bg-blue-50 text-blue-900"
                    : isLight
                      ? "border-sky-200 bg-sky-50 text-sky-900"
                      : "border-sky-500/40 bg-sky-500/15 text-sky-200";
              const resolvedAllowedActions = (): string[] => {
                if (activeGoalId === "change-impact") return ["START", "STOP", "PAUSE", "RESUME"];
                if (activeGoalId === "recovery") return ["START"];
                if (activeGoalId === "scale") return ["SCALE", "SET_LOAD"];
                if (activeGoalId === "cpu") return ["THROTTLE_CPU", "SCALE", "SET_LOAD"];
                return ["START", "STOP", "SCALE", "PAUSE", "RESUME", "THROTTLE_CPU", "SET_LOAD"];
              };
              const toggleBaselinePath = (epPath: string) => {
                if (authoring.frozen) return;
                setBaselinePathsDraft((prev) => {
                  if (prev.includes(epPath)) {
                    if (prev.length <= 1) return prev;
                    const next = prev.filter((item) => item !== epPath);
                    setBaselineDraft(next[0]!);
                    return next;
                  }
                  if (prev.length >= 4) return prev;
                  return [...prev, epPath];
                });
              };
              const initialCpuEntries = Object.entries(authoring.initialCpuLimits ?? {}).filter(
                ([, pct]) => pct > 0 && pct < 100,
              );
              const stoppedSet = new Set(authoring.initialStoppedServices);
              const scaleTargetByService = new Map(
                activeScaleTargets.map((item) => [item.service, item.count] as const),
              );
              const effScaleSvc =
                replicaSvcDraft && !stoppedSet.has(replicaSvcDraft)
                  ? replicaSvcDraft
                  : (activeScaleTargets[0]?.service ?? "");
              const effScaleCnt = effScaleSvc ? (scaleTargetByService.get(effScaleSvc) ?? 0) : 0;
              const upsertScaleTarget = (service: string, count: number) => {
                setMinReplicasDraft((prev) =>
                  count >= 2
                    ? [...prev.filter((item) => item.service !== service), { service, count }]
                    : prev.filter((item) => item.service !== service),
                );
                if (count >= 2) {
                  setReplicaSvcDraft(service);
                  setReplicaCountDraft(String(count));
                }
                authoring.onSetReplicaTarget?.(service, count);
              };
              const regenerateInstructions = () => {
                const nextText = computeSmartInstructions();
                missionManuallyEditedRef.current = false;
                previousManualMissionRef.current = null;
                setMissionSyncState("auto");
                setMissionDraft(nextText);
              };
              const gradingSummary = (() => {
                const parts: string[] = [
                  t("Lecturer grades (pass > 5/10)", "Giảng viên chấm (đạt > 5/10)"),
                ];
                if (activeScaleTargets.length > 0) {
                  parts.push(
                    activeScaleTargets.map((item) => `${item.service} >= ${item.count}x`).join(", "),
                  );
                }
                if (activeGoalId !== "change-impact" && maxErrDraft.trim()) {
                  parts.push(`${t("Error", "Lỗi")} <= ${maxErrDraft}%`);
                }
                if (
                  (activeGoalId === "scale" || activeGoalId === "cpu" || activeGoalId === null) &&
                  maxP95Draft.trim()
                ) {
                  parts.push(`p95 <= ${maxP95Draft}ms`);
                }
                return parts.join(" · ");
              })();

              const goalTargetSvc = authoringTargetService ?? "";
              const rawSelectedSvc = canvasSelected || goalTargetSvc;
              const isSelectedInfra = Boolean(rawSelectedSvc && isInfraService(rawSelectedSvc));
              const svc = isSelectedInfra ? goalTargetSvc : rawSelectedSvc;
              const startsDown = Boolean(svc && stoppedSet.has(svc));
              const impactActionKind =
                authoring.targetChangeAction?.action === "STOP" ? "STOP" : "PAUSE";
              const svcInitialCpuPct = svc ? authoring.initialCpuLimits?.[svc] ?? null : null;
              const cpuTargetPct =
                svcInitialCpuPct != null && svcInitialCpuPct > 0 && svcInitialCpuPct < 100
                  ? svcInitialCpuPct
                  : (authoring.targetChangeAction?.cpuPercent ?? 25);
              const scaleTargetCount = svc ? (scaleTargetByService.get(svc) ?? 0) : 0;
              const isCompoundActive =
                activeGoalId === null &&
                (authoring.exerciseType === "CUSTOM" ||
                  authoring.predictionMode === "ROOT_CAUSE" ||
                  Object.keys(authoring.initialCpuLimits ?? {}).length > 0 ||
                  authoring.maxActions != null ||
                  authoring.maxExtraReplicas != null);

              const existingStageNames = new Set(blocks.map((b) => b.service));
              const stageBlocks = [
                ...blocks,
                ...data.services
                  .filter((name) => !existingStageNames.has(name))
                  .map((name) => ({
                    service: name,
                    label: nodeNames[name] ?? name,
                    canScale: false,
                    initiallyStopped:
                      authoring.initialStoppedServices.includes(name) ||
                      authoring.initialStoppedControllers.includes(name),
                  })),
              ].filter((block) => !isInfraService(block.service));

              const builderSteps = [
                { id: "goal" as const, num: 1, en: "Goal", vi: "Dạng bài" },
                { id: "canvas" as const, num: 2, en: "3D & Rules", vi: "Thiết kế 3D" },
                {
                  id: "review" as const,
                  num: 3,
                  en: missionDirty ? "Review *" : "Review & Save",
                  vi: missionDirty ? "Đề & Lưu *" : "Đề & Lưu",
                },
              ];
              const stepIdx = builderSteps.findIndex((s) => s.id === builderStep);

              return (
                <section
                  aria-label="Visual Studio Builder"
                  style={{ fontSize: 13.5, lineHeight: "1.4" }}
                  className="space-y-3"
                >
                  {/* Unified 3-Step Stepper Bar (no nested tabs) */}
                  <div
                    data-testid="studio-builder-stepper"
                    className="grid grid-cols-3 gap-1"
                  >
                    {builderSteps.map((st, idx) => {
                      const active = builderStep === st.id;
                      const done = idx < stepIdx;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          data-testid={`studio-step-${st.id}`}
                          aria-current={active ? "step" : undefined}
                          onClick={() => setBuilderStep(st.id)}
                          className={`flex items-center justify-center gap-1 truncate border px-1.5 py-1.5 text-[11px] font-semibold transition ${themeRadius} ${
                            active ? themeActiveBtn : themeIdleBtn
                          }`}
                        >
                          <span className="font-mono text-[10px] opacity-80">
                            {done ? "✓" : `${st.num}.`}
                          </span>
                          <span className="truncate">{t(st.en, st.vi)}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* STEP 1: Pick Exercise Goal */}
                  {builderStep === "goal" && (
                    <div data-testid="studio-step-panel-goal" className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p
                          style={{ fontSize: 12 }}
                          className={`font-semibold uppercase tracking-wide ${themeSubtleText}`}
                        >
                          {t("Step 1 · Choose Exercise Goal", "Bước 1 · Chọn dạng bài")}
                        </p>
                        {(activeGoalId !== null || isCompoundActive) && !authoring.frozen && (
                          <button
                            type="button"
                            disabled={authoring.busy}
                            onClick={() => {
                              setMaxErrDraft("");
                              setReplicaSvcDraft("");
                              authoring.onClearGoal?.();
                            }}
                            style={{ fontSize: 11.5 }}
                            className={`font-medium underline underline-offset-2 transition hover:opacity-100 disabled:opacity-45 ${themeSubtleText}`}
                          >
                            {t("Reset", "Làm mới")}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {AUTHOR_GOALS.map((goal) => {
                          const isActive = activeGoalId === goal.id;
                          return (
                            <button
                              key={goal.id}
                              type="button"
                              disabled={authoring.busy || authoring.frozen}
                              onClick={() => {
                                if (!isActive) {
                                  setMaxErrDraft(
                                    goal.id === "scale"
                                      ? "5"
                                      : goal.id === "recovery" || goal.id === "cpu"
                                        ? "0"
                                        : "",
                                  );
                                  studio.setService("");
                                  setSelectedAuthorWire(null);
                                  authoring.onSelectGoal?.(goal.id);
                                }
                                setBuilderStep("canvas");
                              }}
                              className={`border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 disabled:opacity-45 ${themeRadius} ${
                                isActive ? themeActiveBtn : themeIdleBtn
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span style={{ fontSize: 13.5, lineHeight: "1.3" }} className="font-semibold">
                                  {t(goal.titleEn, goal.titleVi)}
                                </span>
                                {isActive && (
                                  <span style={{ fontSize: 11 }} className="font-mono font-bold opacity-85">
                                    ON
                                  </span>
                                )}
                              </div>
                              <p
                                style={{ fontSize: 12, lineHeight: "1.4" }}
                                className={`mt-1 ${isActive ? themeActiveMuted : themeSubtleText}`}
                              >
                                {t(goal.descEn, goal.descVi)}
                              </p>
                            </button>
                          );
                        })}
                      </div>

                      {authoring.onApplyExamPreset && (
                        <button
                          type="button"
                          data-testid="author-exam-preset-btn"
                          disabled={authoring.busy || authoring.frozen}
                          onClick={() => {
                            if (!isCompoundActive) {
                              studio.setService("");
                              setSelectedAuthorWire(null);
                              authoring.onApplyExamPreset?.();
                            }
                            setBuilderStep("canvas");
                          }}
                          className={`flex w-full items-center justify-between gap-2 border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 disabled:opacity-45 ${themeRadius} ${
                            isCompoundActive ? themeActiveBtn : themeIdleBtn
                          }`}
                        >
                          <div className="min-w-0">
                            <span style={{ fontSize: 13.5 }} className="block font-semibold">
                              {t("Compound Exam", "Đề thi Tổng hợp")}
                            </span>
                            <span
                              style={{ fontSize: 12 }}
                              className={isCompoundActive ? themeActiveMuted : themeSubtleText}
                            >
                              {t(
                                "Combine outage, CPU bottleneck, and scaling scenarios in one exam",
                                "Tự do kết hợp đa sự cố, hiệu năng và mở rộng trong cùng một đề",
                              )}
                            </span>
                          </div>
                          <span style={{ fontSize: 11 }} className="shrink-0 font-mono font-bold uppercase opacity-85">
                            {isCompoundActive ? "ON" : t("CUSTOM", "TỰ DO")}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* STEP 2: 3D Blueprint Visual Setup + Traffic & Rules (Docker ALWAYS OFF) */}
                  {builderStep === "canvas" && (
                    <div data-testid="studio-step-panel-canvas" className="space-y-3">
                      {/* Goal header */}
                      <div className={`px-2.5 py-2 ${themeBox}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold">
                            {t("Goal:", "Dạng bài:")}{" "}
                            <span className="text-primary">{advancedGoalBadge}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setBuilderStep("goal")}
                            className={`shrink-0 text-[11px] font-medium underline underline-offset-2 ${themeSubtleText}`}
                          >
                            {t("Change", "Đổi dạng")}
                          </button>
                        </div>
                      </div>

                      {/* 3D Service Selector */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="studio-stage-service-select"
                            style={{ fontSize: 11.5 }}
                            className={`font-semibold uppercase tracking-wide ${themeSubtleText}`}
                          >
                            {activeGoalId === null
                              ? t("1. Select Service", "1. Chọn service")
                              : t("1. Target Service", "1. Chọn service mục tiêu")}
                          </label>
                          {canvasSelected && (
                            <button
                              type="button"
                              onClick={() => {
                                studio.setService("");
                                setSelectedAuthorWire(null);
                              }}
                              style={{ fontSize: 11.5 }}
                              className={`font-medium underline underline-offset-2 transition hover:opacity-100 ${themeSubtleText}`}
                            >
                              {t("Clear", "Bỏ chọn")}
                            </button>
                          )}
                        </div>
                        <Select
                          value={
                            (canvasSelected && !isInfraService(canvasSelected)
                              ? canvasSelected
                              : goalTargetSvc && !isInfraService(goalTargetSvc)
                                ? goalTargetSvc
                                : "") || "__none__"
                          }
                          onValueChange={(nextVal) => {
                            const picked = nextVal === "__none__" ? "" : nextVal;
                            studio.setService(picked);
                            setSelectedAuthorWire(null);
                            if (picked) applyGoalTargetService(picked);
                          }}
                        >
                          <SelectTrigger
                            id="studio-stage-service-select"
                            aria-label={t("Select service on 3D stage", "Chọn service trên sân khấu 3D")}
                            data-testid="studio-stage-service-select"
                            style={{ fontSize: 13, lineHeight: "1.25" }}
                            className={`h-9 w-full px-3 py-0 font-sans font-medium shadow-none focus:ring-1 focus:ring-offset-0 ${styleCfg.inputClass}`}
                          >
                            <SelectValue placeholder={t("Click a 3D block or pick here…", "Bấm khối 3D hoặc chọn ở đây…")} />
                          </SelectTrigger>
                          <SelectContent
                            align="start"
                            className={`max-h-64 p-1 ${themeRadius} ${selectPopoverClass}`}
                          >
                            <SelectItem
                              value="__none__"
                              style={{ fontSize: 12.5 }}
                              className={`min-h-8 py-1.5 font-sans ${themeRadius} ${
                                isLight
                                  ? "text-slate-500 focus:bg-sky-50 focus:text-slate-900"
                                  : "text-slate-400 focus:bg-slate-800 focus:text-slate-100"
                              }`}
                            >
                              {t("Select service…", "Chọn service…")}
                            </SelectItem>
                            {stageBlocks.map((block) => {
                              const tags: string[] = [];
                              if (stoppedSet.has(block.service)) {
                                tags.push(t("0x Down", "Tắt 0x"));
                              }
                              const initialCpuPct = authoring.initialCpuLimits?.[block.service];
                              if (initialCpuPct != null && initialCpuPct > 0 && initialCpuPct < 100) {
                                tags.push(`CPU ${initialCpuPct}%`);
                              }
                              if (activeGoalId === "change-impact") {
                                const impactMatch = authorImpactActions.find(
                                  (item) => item.service === block.service,
                                );
                                if (impactMatch) {
                                  tags.push(impactMatch.action);
                                }
                              }
                              const blockScaleCnt = scaleTargetByService.get(block.service);
                              if (blockScaleCnt && blockScaleCnt >= 2) {
                                tags.push(`Scale ≥${blockScaleCnt}x`);
                              }
                              return (
                                <SelectItem
                                  key={block.service}
                                  value={block.service}
                                  style={{ fontSize: 12.5 }}
                                  className={`min-h-8 py-1.5 font-sans ${themeRadius} ${selectItemFocusClass}`}
                                >
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="font-mono font-medium">{block.service}</span>
                                    {tags.length > 0 && (
                                      <span style={{ fontSize: 11 }} className={themeSubtleText}>
                                        ({tags.join(", ")})
                                      </span>
                                    )}
                                  </span>
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Goal-Specific 3D Controls (ZERO contradictions, 100% visual feedback) */}
                      {activeGoalId === null ? (
                        <div className="space-y-2.5">
                          {/* A. Initial Fault Painter for Compound Exam */}
                          {(() => {
                            const selCpuLimit = svc ? authoring.initialCpuLimits?.[svc] ?? null : null;
                            const activeCpuTraps = initialCpuEntries;
                            const hasAnyPaintedFault =
                              authoring.initialStoppedServices.length > 0 || activeCpuTraps.length > 0;
                            const painterBtn = (
                              active: boolean,
                              tone: "rose" | "amber" = "amber",
                            ) =>
                              `h-8 border px-1.5 font-mono text-[11.5px] font-semibold transition disabled:opacity-45 ${themeRadius} ${
                                active
                                  ? tone === "rose"
                                    ? isLight
                                      ? "border-rose-400 bg-rose-50 text-rose-800 shadow-xs"
                                      : "border-rose-500/60 bg-rose-500/20 text-rose-200"
                                    : isLight
                                      ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs"
                                      : "border-amber-500/60 bg-amber-500/20 text-amber-200"
                                  : themeIdleBtn
                              }`;
                            const isCustomCpuActive =
                              !startsDown &&
                              selCpuLimit != null &&
                              ![10, 25, 50].includes(selCpuLimit);
                            return (
                              <div
                                data-testid="studio-3d-fault-painter"
                                className={`space-y-2 p-2.5 ${themeBox}`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    style={{ fontSize: 11 }}
                                    className={`font-semibold uppercase tracking-wide ${themeSubtleText}`}
                                  >
                                    {t("Initial Fault at Open", "Sự cố cài sẵn lúc mở bài")}
                                  </span>
                                  {(isSelectedInfra ? rawSelectedSvc : svc) && (
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      <span className="truncate font-mono text-xs font-semibold text-foreground">
                                        {isSelectedInfra ? rawSelectedSvc : svc}
                                      </span>
                                      {!isSelectedInfra && (
                                        <span
                                          data-testid="studio-fault-service-status"
                                          className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                            startsDown
                                              ? isLight
                                                ? "border-rose-300 bg-rose-50 text-rose-700"
                                                : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                              : selCpuLimit != null
                                                ? isLight
                                                  ? "border-amber-300 bg-amber-50 text-amber-800"
                                                  : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                                : isLight
                                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                          }`}
                                        >
                                          {startsDown
                                            ? "0x"
                                            : selCpuLimit != null
                                              ? `CPU ${selCpuLimit}%`
                                              : t("Healthy", "Khỏe")}
                                        </span>
                                      )}
                                    </span>
                                  )}
                                </div>
                                {isSelectedInfra ? (
                                  <p style={{ fontSize: 11.5, lineHeight: "1.45" }} className={themeSubtleText}>
                                    {t(
                                      "Infrastructure container (auto-managed by Docker Compose).",
                                      "Container hạ tầng (tự động quản lý bởi Docker Compose).",
                                    )}
                                  </p>
                                ) : svc ? (
                                  <div className="space-y-1.5">
                                  <div className="grid grid-cols-4 gap-1.5">
                                    <button
                                      type="button"
                                      aria-pressed={startsDown}
                                      disabled={
                                        authoring.busy ||
                                        authoring.frozen ||
                                        (!startsDown && isGatewayService(svc))
                                      }
                                      title={
                                        !startsDown && isGatewayService(svc)
                                          ? t(
                                              "Entry gateway must stay running so probe traffic can enter the cluster.",
                                              "Không tắt cổng vào (api-gateway) để giữ traffic kiểm thử đi vào hệ thống.",
                                            )
                                          : startsDown
                                            ? t("Click again to restore Healthy", "Bấm lại để bỏ tắt (về Khỏe)")
                                            : undefined
                                      }
                                      onClick={() => {
                                        if (!startsDown) {
                                          setMinReplicasDraft((prev) => prev.filter((item) => item.service !== svc));
                                          if (replicaSvcDraft === svc) setReplicaSvcDraft("");
                                        }
                                        authoring.onToggleInitialStopped(svc, false);
                                      }}
                                      className={painterBtn(startsDown, "rose")}
                                    >
                                      {t("Down 0x", "Tắt 0x")}
                                    </button>
                                    {([10, 25, 50] as const).map((pct) => {
                                      const active = !startsDown && selCpuLimit === pct;
                                      return (
                                        <button
                                          key={pct}
                                          type="button"
                                          aria-pressed={active}
                                          disabled={authoring.busy || authoring.frozen}
                                          title={
                                            active
                                              ? t("Click again to restore Healthy", "Bấm lại để gỡ giới hạn CPU (về Khỏe)")
                                              : undefined
                                          }
                                          onClick={() =>
                                            authoring.onSetInitialCpuLimit?.(svc, active ? null : pct)
                                          }
                                          className={painterBtn(active, "amber")}
                                        >
                                          CPU {pct}%
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <div className="relative flex-1">
                                      <input
                                        type="number"
                                        min={10}
                                        max={80}
                                        step={5}
                                        disabled={authoring.busy || authoring.frozen}
                                        data-testid="studio-custom-cpu-input"
                                        aria-label={t("Custom CPU limit (10–80%)", "Nhập giới hạn CPU tùy chọn (10–80%)")}
                                        value={customCpuDraft}
                                        onChange={(e) => setCustomCpuDraft(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key !== "Enter") return;
                                          e.preventDefault();
                                          const n = Number(customCpuDraft);
                                          if (!Number.isFinite(n)) return;
                                          const clamped = Math.max(10, Math.min(80, Math.round(n)));
                                          setCustomCpuDraft(String(clamped));
                                          authoring.onSetInitialCpuLimit?.(svc, clamped);
                                        }}
                                        placeholder={
                                          isCustomCpuActive
                                            ? `${selCpuLimit}%`
                                            : t("Custom CPU 10–80%", "Tự nhập CPU 10–80%")
                                        }
                                        className={`h-8 w-full border px-2 pr-6 font-mono text-xs shadow-none focus:outline-none focus:ring-1 disabled:opacity-45 ${themeRadius} ${styleCfg.inputClass}`}
                                      />
                                      <span className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[11px] ${themeSubtleText}`}>
                                        %
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      data-testid="studio-custom-cpu-apply-btn"
                                      disabled={
                                        authoring.busy ||
                                        authoring.frozen ||
                                        !customCpuDraft.trim() ||
                                        !Number.isFinite(Number(customCpuDraft))
                                      }
                                      onClick={() => {
                                        const n = Number(customCpuDraft);
                                        if (!Number.isFinite(n)) return;
                                        const clamped = Math.max(10, Math.min(80, Math.round(n)));
                                        setCustomCpuDraft(String(clamped));
                                        authoring.onSetInitialCpuLimit?.(svc, clamped);
                                      }}
                                      className={`${painterBtn(isCustomCpuActive, "amber")} shrink-0 px-2.5`}
                                    >
                                      {t("Apply", "Áp dụng")}
                                    </button>
                                    {isCustomCpuActive && (
                                      <button
                                        type="button"
                                        disabled={authoring.busy || authoring.frozen}
                                        aria-label={t("Clear custom CPU limit", "Gỡ giới hạn CPU tự nhập")}
                                        title={t("Clear custom CPU limit (back to Healthy)", "Gỡ giới hạn CPU tự nhập (về Khỏe)")}
                                        onClick={() => {
                                          setCustomCpuDraft("");
                                          authoring.onSetInitialCpuLimit?.(svc, null);
                                        }}
                                        className={`h-8 shrink-0 border px-2 font-mono text-xs font-semibold transition disabled:opacity-45 ${themeRadius} ${themeIdleBtn}`}
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>
                                  </div>
                                ) : (
                                  <p style={{ fontSize: 12, lineHeight: "1.45" }} className={themeSubtleText}>
                                    {t(
                                      "Click a 3D block to set Down 0x or CPU cap.",
                                      "Bấm khối 3D để cài Tắt 0x hoặc Bóp CPU.",
                                    )}
                                  </p>
                                )}

                                {hasAnyPaintedFault && (
                                  <div className="space-y-1 border-t border-border/60 pt-2">
                                    <span className={`block text-[10.5px] font-medium ${themeSubtleText}`}>
                                      {t(
                                        `All planted faults in this lab (${authoring.initialStoppedServices.length + activeCpuTraps.length}):`,
                                        `Sự cố đã cài toàn đề (${authoring.initialStoppedServices.length + activeCpuTraps.length}):`,
                                      )}
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {authoring.initialStoppedServices.map((downName) => (
                                        <span
                                          key={`down-${downName}`}
                                          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                            isLight
                                              ? "border-rose-300 bg-rose-50 text-rose-800"
                                              : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                          }`}
                                        >
                                          {downName} · 0x
                                          <button
                                            type="button"
                                            disabled={authoring.busy || authoring.frozen}
                                            aria-label={`Clear ${downName} down fault`}
                                            onClick={() => authoring.onToggleInitialStopped(downName, false)}
                                            className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                          >
                                            ×
                                          </button>
                                        </span>
                                      ))}
                                      {activeCpuTraps.map(([cpuName, pct]) => (
                                        <span
                                          key={`cpu-${cpuName}`}
                                          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                            isLight
                                              ? "border-amber-300 bg-amber-50 text-amber-900"
                                              : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                          }`}
                                        >
                                          {cpuName} · CPU {pct}%
                                          <button
                                            type="button"
                                            disabled={authoring.busy || authoring.frozen}
                                            aria-label={`Clear ${cpuName} CPU trap`}
                                            onClick={() => authoring.onSetInitialCpuLimit?.(cpuName, null)}
                                            className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                          >
                                            ×
                                          </button>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* B. Independent Multi-Service Scale-Out Requirements (blocks 0x services) */}
                          <div
                            data-testid="hard-scale-setup"
                            className={`space-y-2 p-2.5 ${themeBox}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                style={{ fontSize: 11 }}
                                className={`font-semibold uppercase tracking-wide ${themeSubtleText}`}
                              >
                                {t("2. Scale-Out Requirement", "2. Yêu cầu Scale")}
                              </span>
                              {activeScaleTargets.length > 0 && (
                                <button
                                  type="button"
                                  disabled={authoring.busy || authoring.frozen}
                                  onClick={() => {
                                    setMinReplicasDraft([]);
                                    setReplicaSvcDraft("");
                                    setReplicaCountDraft("");
                                    authoring.onUpdateGoalRule?.({ minReplicas: [] });
                                  }}
                                  className={`text-[11px] font-medium underline underline-offset-2 ${themeSubtleText}`}
                                >
                                  {t("Clear all", "Bỏ tất cả")}
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
                              <Select
                                disabled={Boolean(authoring.busy || authoring.frozen)}
                                value={effScaleSvc || "__none__"}
                                onValueChange={(nextVal) => {
                                  if (nextVal === "__none__") {
                                    setReplicaSvcDraft("");
                                    return;
                                  }
                                  const existingCnt = scaleTargetByService.get(nextVal);
                                  if (existingCnt && existingCnt >= 2) {
                                    setReplicaSvcDraft(nextVal);
                                    setReplicaCountDraft(String(existingCnt));
                                  } else {
                                    upsertScaleTarget(nextVal, 2);
                                  }
                                }}
                              >
                                <SelectTrigger
                                  aria-label={t("Service to Scale", "Service cần Scale")}
                                  data-testid="hard-scale-service-select"
                                  style={{ fontSize: 12 }}
                                  className={`h-8 w-full px-2.5 py-0 font-mono shadow-none ${styleCfg.inputClass}`}
                                >
                                  <SelectValue placeholder={t("Add service to scale…", "Chọn service để thêm Scale…")} />
                                </SelectTrigger>
                                <SelectContent
                                  align="start"
                                  className={`max-h-56 p-1 ${themeRadius} ${selectPopoverClass}`}
                                >
                                  <SelectItem
                                    value="__none__"
                                    style={{ fontSize: 12 }}
                                    className={`min-h-7 py-1 ${themeRadius} ${selectItemFocusClass}`}
                                  >
                                    {t("Pick a service to add…", "Chọn service để thêm…")}
                                  </SelectItem>
                                  {stageBlocks.map((b) => {
                                    const isDown = stoppedSet.has(b.service);
                                    const curScale = scaleTargetByService.get(b.service);
                                    return (
                                      <SelectItem
                                        key={b.service}
                                        value={b.service}
                                        disabled={isDown}
                                        style={{ fontSize: 12 }}
                                        className={`min-h-7 py-1 font-mono ${themeRadius} ${selectItemFocusClass}`}
                                      >
                                        {b.service}
                                        {isDown
                                          ? ` (${t("Down 0x — cannot scale", "đang Tắt 0x")})`
                                          : curScale
                                            ? ` (≥ ${curScale}x)`
                                            : ""}
                                      </SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>

                              {effScaleSvc && (
                                <div className={`inline-flex shrink-0 p-0.5 ${styleCfg.tabTrackClass}`}>
                                  {([2, 3] as const).map((cnt) => {
                                    const active = effScaleCnt === cnt;
                                    return (
                                      <button
                                        key={cnt}
                                        type="button"
                                        aria-pressed={active}
                                        disabled={authoring.busy || authoring.frozen}
                                        title={
                                          active
                                            ? t("Click again to remove scale requirement", "Bấm lại để bỏ yêu cầu Scale")
                                            : undefined
                                        }
                                        onClick={() => upsertScaleTarget(effScaleSvc, active ? 1 : cnt)}
                                        style={{ fontSize: 11 }}
                                        className={`px-2 py-1 font-mono font-semibold transition disabled:opacity-45 ${
                                          active ? styleCfg.tabActiveClass : styleCfg.tabIdleClass
                                        }`}
                                      >
                                        &gt;= {cnt}x
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {activeScaleTargets.length > 0 && (
                              <div
                                data-testid="studio-scale-targets-chips"
                                className="space-y-1 border-t border-border/60 pt-2"
                              >
                                <span className={`block text-[10.5px] font-medium ${themeSubtleText}`}>
                                  {t(
                                    `Required scale-out services (${activeScaleTargets.length}):`,
                                    `Yêu cầu Scale đã đặt (${activeScaleTargets.length}):`,
                                  )}
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {activeScaleTargets.map((item) => (
                                    <span
                                      key={`scale-${item.service}`}
                                      className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                        isLight
                                          ? "border-sky-300 bg-sky-50 text-sky-900"
                                          : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReplicaSvcDraft(item.service);
                                          setReplicaCountDraft(String(item.count));
                                        }}
                                        className="hover:underline"
                                      >
                                        {item.service} · ≥ {item.count}x
                                      </button>
                                      <button
                                        type="button"
                                        disabled={authoring.busy || authoring.frozen}
                                        aria-label={`Remove ${item.service} scale requirement`}
                                        onClick={() => upsertScaleTarget(item.service, 1)}
                                        className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        /* Single-Goal 3D Setup Card */
                        <div
                          data-testid="goal-specific-setup"
                          data-active-goal={activeGoalId}
                          className={`space-y-2.5 p-2.5 ${themeBox}`}
                        >
                          {activeGoalId === "change-impact" && (() => {
                            const selectedImpactEntry = svc
                              ? authorImpactActions.find((item) => item.service === svc) ?? null
                              : null;
                            const upsertImpactTarget = (targetSvc: string, nextAct: "PAUSE" | "STOP" | null) => {
                              const nextList =
                                nextAct == null
                                  ? authorImpactActions.filter((item) => item.service !== targetSvc)
                                  : authorImpactActions.some((item) => item.service === targetSvc)
                                    ? authorImpactActions.map((item) =>
                                        item.service === targetSvc
                                          ? ({ action: nextAct, service: targetSvc } as TargetChangeAction)
                                          : item,
                                      )
                                    : [
                                        ...authorImpactActions,
                                        { action: nextAct, service: targetSvc } as TargetChangeAction,
                                      ].slice(0, 6);
                              authoring.onUpdateGoalRule?.({
                                targetChangeActions: nextList,
                                targetChangeAction: nextList[0] ?? null,
                              });
                            };
                            return (
                              <div className="space-y-2">
                                {svc ? (
                                  <div className="flex items-center justify-between gap-2">
                                    <span style={{ fontSize: 12 }} className={`truncate ${themeSubtleText}`}>
                                      {t("Fault action for", "Sự cố sẽ chạy trên")}{" "}
                                      <code className="font-mono font-semibold text-foreground">{svc}</code>
                                    </span>
                                    <div className={`inline-flex shrink-0 p-0.5 ${styleCfg.tabTrackClass}`}>
                                      {(["PAUSE", "STOP"] as const).map((act) => {
                                        const active = selectedImpactEntry?.action === act;
                                        return (
                                          <button
                                            key={act}
                                            type="button"
                                            aria-pressed={active}
                                            disabled={authoring.busy || authoring.frozen}
                                            title={
                                              active
                                                ? t("Click again to remove target", "Bấm lại để gỡ khỏi danh sách mục tiêu")
                                                : undefined
                                            }
                                            onClick={() => upsertImpactTarget(svc, active ? null : act)}
                                            style={{ fontSize: 11 }}
                                            className={`px-2.5 py-0.5 font-mono font-semibold transition disabled:opacity-45 ${
                                              active ? styleCfg.tabActiveClass : styleCfg.tabIdleClass
                                            }`}
                                          >
                                            {act}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : (
                                  <p style={{ fontSize: 12 }} className={themeSubtleText}>
                                    {t(
                                      "Select services above or click 3D blocks to add 1 or more impact targets.",
                                      "Chọn service phía trên hoặc bấm khối 3D để thêm 1 hoặc nhiều service mục tiêu.",
                                    )}
                                  </p>
                                )}
                                <p
                                  data-testid="impact-fault-action-hint"
                                  style={{ fontSize: 11, lineHeight: "1.4" }}
                                  className={themeSubtleText}
                                >
                                  {t(
                                    "Add 1–6 targets to PAUSE or STOP.",
                                    "Chọn 1–6 service mục tiêu để PAUSE hoặc STOP.",
                                  )}
                                </p>
                                {authorImpactActions.length > 0 && (
                                  <div
                                    data-testid="studio-impact-targets-chips"
                                    className="space-y-1 border-t border-border/60 pt-2"
                                  >
                                    <span className={`block text-[10.5px] font-medium ${themeSubtleText}`}>
                                      {t(
                                        `Target fault actions (${authorImpactActions.length}):`,
                                        `Thao tác sự cố mục tiêu (${authorImpactActions.length}):`,
                                      )}
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {authorImpactActions.map((item) => (
                                        <span
                                          key={`impact-${item.service}`}
                                          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                            item.action === "STOP"
                                              ? isLight
                                                ? "border-rose-300 bg-rose-50 text-rose-800"
                                                : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                              : isLight
                                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                                : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                          }`}
                                        >
                                          <button
                                            type="button"
                                            onClick={() => studio.setService(item.service)}
                                            className="hover:underline"
                                          >
                                            {item.service} · {item.action}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={authoring.busy || authoring.frozen}
                                            aria-label={`Remove ${item.service} impact target`}
                                            onClick={() => upsertImpactTarget(item.service, null)}
                                            className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                          >
                                            ×
                                          </button>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {multiBlastRadius.targets.length > 0 && (() => {
                                  const byHop = new Map<number, string[]>();
                                  for (const [svcName, hop] of Object.entries(multiBlastRadius.hopByService)) {
                                    if (!Number.isFinite(hop) || hop < 1) continue;
                                    const list = byHop.get(hop) ?? [];
                                    list.push(svcName);
                                    byHop.set(hop, list);
                                  }
                                  const hopLevels = [...byHop.keys()].sort((a, b) => a - b);
                                  const displayHops = hopLevels.length > 0 ? hopLevels : [1];
                                  const hopTheme = (hop: number) =>
                                    hop === 1
                                      ? {
                                          dot: "bg-amber-500",
                                          pill: isLight
                                            ? "border-amber-300 bg-amber-50 text-amber-900"
                                            : "border-amber-500/35 bg-amber-500/10 text-amber-200",
                                        }
                                      : hop === 2
                                        ? {
                                            dot: "bg-indigo-500",
                                            pill: isLight
                                              ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                                              : "border-indigo-500/35 bg-indigo-500/10 text-indigo-200",
                                          }
                                        : hop === 3
                                          ? {
                                              dot: "bg-violet-500",
                                              pill: isLight
                                                ? "border-violet-300 bg-violet-50 text-violet-900"
                                                : "border-violet-500/35 bg-violet-500/10 text-violet-200",
                                            }
                                          : {
                                              dot: "bg-sky-500",
                                              pill: isLight
                                                ? "border-sky-300 bg-sky-50 text-sky-900"
                                                : "border-sky-500/35 bg-sky-500/10 text-sky-200",
                                            };
                                  return (
                                    <div
                                      data-testid="studio-impact-hop-preview"
                                      className="space-y-2 border-t border-border/60 pt-2.5 text-[11px]"
                                    >
                                      {displayHops.map((hop) => {
                                        const svcs = (byHop.get(hop) ?? []).slice().sort();
                                        const palette = hopTheme(hop);
                                        return (
                                          <div key={`impact-hop-${hop}`} className="space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className={`inline-flex items-center gap-1.5 text-[10.5px] font-semibold ${themeSubtleText}`}>
                                                <span className={`size-1.5 rounded-full ${palette.dot}`} aria-hidden="true" />
                                                {hop === 1
                                                  ? t("Direct · Hop 1:", "Trực tiếp · Tầng 1:")
                                                  : t(`Hop ${hop}:`, `Tầng ${hop}:`)}
                                              </span>
                                              <span className={`font-mono text-[10px] ${themeSubtleText}`}>
                                                {svcs.length}
                                              </span>
                                            </div>
                                            {svcs.length > 0 ? (
                                              <div className="flex flex-wrap gap-1">
                                                {svcs.map((svcName) => (
                                                  <span
                                                    key={`hop${hop}-${svcName}`}
                                                    className={`whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${palette.pill}`}
                                                  >
                                                    {svcName}
                                                  </span>
                                                ))}
                                              </div>
                                            ) : (
                                              <span className={`text-[10.5px] ${themeSubtleText}`}>
                                                {t("None", "Không có")}
                                              </span>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  );
                                })()}
                              </div>
                            );
                          })()}

                          {activeGoalId === "scale" && (
                            <div className="space-y-2">
                              {svc ? (
                                <div className="flex items-center justify-between gap-2">
                                  <span style={{ fontSize: 12 }} className={themeSubtleText}>
                                    {t("Minimum replicas for", "Số replica tối thiểu cho")}{" "}
                                    <code className="font-mono font-semibold text-foreground">{svc}</code>
                                  </span>
                                  <div className={`inline-flex p-0.5 ${styleCfg.tabTrackClass}`}>
                                    {([2, 3] as const).map((cnt) => {
                                      const active = scaleTargetCount === cnt;
                                      return (
                                        <button
                                          key={cnt}
                                          type="button"
                                          aria-pressed={active}
                                          disabled={authoring.busy || authoring.frozen}
                                          title={
                                            active
                                              ? t("Click again to remove scale requirement", "Bấm lại để bỏ yêu cầu Scale")
                                              : undefined
                                          }
                                          onClick={() => upsertScaleTarget(svc, active ? 1 : cnt)}
                                          style={{ fontSize: 11 }}
                                          className={`px-2.5 py-0.5 font-mono font-semibold transition disabled:opacity-45 ${
                                            active ? styleCfg.tabActiveClass : styleCfg.tabIdleClass
                                          }`}
                                        >
                                          &gt;= {cnt}x
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ) : (
                                <p style={{ fontSize: 12 }} className={themeSubtleText}>
                                  {t(
                                    "Select a service above or click a 3D block to require scaling.",
                                    "Chọn service phía trên hoặc bấm khối 3D để đặt yêu cầu Scale.",
                                  )}
                                </p>
                              )}
                              {activeScaleTargets.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
                                  <span className={`text-[10.5px] font-medium ${themeSubtleText}`}>
                                    {t("Scale targets:", "Mục tiêu Scale:")}
                                  </span>
                                  {activeScaleTargets.map((item) => (
                                    <span
                                      key={`goal-scale-${item.service}`}
                                      className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                        isLight
                                          ? "border-sky-300 bg-sky-50 text-sky-900"
                                          : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                                      }`}
                                    >
                                      {item.service} · ≥ {item.count}x
                                      <button
                                        type="button"
                                        disabled={authoring.busy || authoring.frozen}
                                        aria-label={`Remove ${item.service} scale requirement`}
                                        onClick={() => upsertScaleTarget(item.service, 1)}
                                        className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {activeGoalId === "recovery" && (
                            <div className="space-y-2">
                              {svc && !isSelectedInfra ? (
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <code className="truncate font-mono text-xs font-semibold text-foreground">
                                      {svc}
                                    </code>
                                    <span
                                      className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        startsDown
                                          ? isLight
                                            ? "border-rose-300 bg-rose-50 text-rose-700"
                                            : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                          : isLight
                                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                      }`}
                                    >
                                      {startsDown ? "0x" : t("Healthy", "Khỏe")}
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    aria-pressed={startsDown}
                                    disabled={
                                      authoring.busy ||
                                      authoring.frozen ||
                                      (!startsDown && isGatewayService(svc))
                                    }
                                    title={
                                      !startsDown && isGatewayService(svc)
                                        ? t(
                                            "Entry gateway must stay running so probe traffic can enter the cluster.",
                                            "Không tắt cổng vào (api-gateway) để giữ traffic kiểm thử đi vào hệ thống.",
                                          )
                                        : startsDown
                                          ? t("Click again to restore Healthy", "Bấm lại để bỏ tắt (về Khỏe)")
                                          : undefined
                                    }
                                    onClick={() => authoring.onToggleInitialStopped(svc, false)}
                                    className={`h-8 shrink-0 border px-3 font-mono text-xs font-semibold transition disabled:opacity-45 ${themeRadius} ${
                                      startsDown
                                        ? isLight
                                          ? "border-rose-400 bg-rose-50 text-rose-800 shadow-xs"
                                          : "border-rose-500/60 bg-rose-500/20 text-rose-200"
                                        : themeIdleBtn
                                    }`}
                                  >
                                    {t("Down 0x", "Tắt sẵn 0x")}
                                  </button>
                                </div>
                              ) : (
                                <p style={{ fontSize: 12 }} className={themeSubtleText}>
                                  {t(
                                    "Select a service above or click a 3D block to mark it Down (0x).",
                                    "Chọn service phía trên hoặc bấm khối 3D để tắt sẵn (0x).",
                                  )}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className={themeSubtleText}>
                                  {t("Stopped at start:", "Đang tắt sẵn:")}
                                </span>
                                {authoring.initialStoppedServices.length > 0 ? (
                                  authoring.initialStoppedServices.map((stoppedName) => (
                                    <span
                                      key={stoppedName}
                                      className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                        isLight
                                          ? "border-rose-300 bg-rose-50 text-rose-800"
                                          : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                      }`}
                                    >
                                      {stoppedName} · 0x
                                      <button
                                        type="button"
                                        disabled={authoring.busy || authoring.frozen}
                                        aria-label={`Remove ${stoppedName} from Starts Down`}
                                        onClick={() => authoring.onToggleInitialStopped(stoppedName, false)}
                                        className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ))
                                ) : (
                                  <span className={themeSubtleText}>
                                    {t("None", "Chưa chọn")}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {activeGoalId === "cpu" && (() => {
                            const hasSvcCpu = svcInitialCpuPct != null && svcInitialCpuPct > 0 && svcInitialCpuPct < 100;
                            const isCustomSvcCpu = hasSvcCpu && ![10, 25, 50].includes(svcInitialCpuPct);
                            return (
                              <div className="space-y-2">
                                {svc && !isSelectedInfra ? (
                                  <>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="flex min-w-0 items-center gap-1.5">
                                        <code className="truncate font-mono text-xs font-semibold text-foreground">
                                          {svc}
                                        </code>
                                        <span
                                          className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                            hasSvcCpu
                                              ? isLight
                                                ? "border-violet-300 bg-violet-50 text-violet-800"
                                                : "border-violet-500/40 bg-violet-500/15 text-violet-200"
                                              : isLight
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                          }`}
                                        >
                                          {hasSvcCpu ? `CPU ${svcInitialCpuPct}%` : t("Healthy", "Khỏe")}
                                        </span>
                                      </span>
                                      <div className={`inline-flex shrink-0 p-0.5 ${styleCfg.tabTrackClass}`}>
                                        {([10, 25, 50] as const).map((pct) => {
                                          const isActivePct = svcInitialCpuPct === pct;
                                          return (
                                            <button
                                              key={pct}
                                              type="button"
                                              aria-pressed={isActivePct}
                                              disabled={authoring.busy || authoring.frozen}
                                              title={
                                                isActivePct
                                                  ? t("Click again to remove CPU cap (Healthy)", "Bấm lại để gỡ bóp CPU (về Khỏe)")
                                                  : undefined
                                              }
                                              onClick={() =>
                                                authoring.onSetInitialCpuLimit?.(svc, isActivePct ? null : pct)
                                              }
                                              style={{ fontSize: 11 }}
                                              className={`px-2 py-0.5 font-mono font-semibold transition disabled:opacity-45 ${
                                                isActivePct ? styleCfg.tabActiveClass : styleCfg.tabIdleClass
                                              }`}
                                            >
                                              {pct}%
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <div className="relative flex-1">
                                        <input
                                          type="number"
                                          min={10}
                                          max={80}
                                          step={5}
                                          disabled={authoring.busy || authoring.frozen}
                                          data-testid="studio-custom-cpu-input"
                                          aria-label={t("Custom CPU limit (10–80%)", "Nhập giới hạn CPU tùy chọn (10–80%)")}
                                          value={customCpuDraft}
                                          onChange={(e) => setCustomCpuDraft(e.target.value)}
                                          onKeyDown={(e) => {
                                            if (e.key !== "Enter") return;
                                            e.preventDefault();
                                            const n = Number(customCpuDraft);
                                            if (!Number.isFinite(n)) return;
                                            const clamped = Math.max(10, Math.min(80, Math.round(n)));
                                            setCustomCpuDraft(String(clamped));
                                            authoring.onSetInitialCpuLimit?.(svc, clamped);
                                          }}
                                          placeholder={
                                            isCustomSvcCpu
                                              ? `${svcInitialCpuPct}%`
                                              : t("Custom 10–80%", "Tự nhập 10–80%")
                                          }
                                          className={`h-8 w-full border px-2 pr-6 font-mono text-xs shadow-none focus:outline-none focus:ring-1 disabled:opacity-45 ${themeRadius} ${styleCfg.inputClass}`}
                                        />
                                        <span className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[11px] ${themeSubtleText}`}>
                                          %
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        data-testid="studio-custom-cpu-apply-btn"
                                        disabled={
                                          authoring.busy ||
                                          authoring.frozen ||
                                          !customCpuDraft.trim() ||
                                          !Number.isFinite(Number(customCpuDraft))
                                        }
                                        onClick={() => {
                                          const n = Number(customCpuDraft);
                                          if (!Number.isFinite(n)) return;
                                          const clamped = Math.max(10, Math.min(80, Math.round(n)));
                                          setCustomCpuDraft(String(clamped));
                                          authoring.onSetInitialCpuLimit?.(svc, clamped);
                                        }}
                                        className={`h-8 shrink-0 border px-2.5 font-mono text-xs font-semibold transition disabled:opacity-45 ${themeRadius} ${
                                          isCustomSvcCpu ? themeActiveBtn : themeIdleBtn
                                        }`}
                                      >
                                        {t("Apply", "Áp dụng")}
                                      </button>
                                    </div>
                                  </>
                                ) : (
                                  <p style={{ fontSize: 12 }} className={themeSubtleText}>
                                    {t(
                                      "Select a service above or click a 3D block to throttle its CPU.",
                                      "Chọn service phía trên hoặc bấm khối 3D để bóp CPU.",
                                    )}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                  <span className={themeSubtleText}>
                                    {t("CPU throttled at start:", "Đang bóp CPU sẵn:")}
                                  </span>
                                  {initialCpuEntries.length > 0 ? (
                                    initialCpuEntries.map(([cpuName, pct]) => (
                                      <span
                                        key={`cpu-goal-${cpuName}`}
                                        className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${themeRadius} ${
                                          isLight
                                            ? "border-violet-300 bg-violet-50 text-violet-900"
                                            : "border-violet-500/40 bg-violet-500/15 text-violet-200"
                                        }`}
                                      >
                                        {cpuName} · CPU {pct}%
                                        <button
                                          type="button"
                                          disabled={authoring.busy || authoring.frozen}
                                          aria-label={`Remove ${cpuName} CPU cap`}
                                          onClick={() => authoring.onSetInitialCpuLimit?.(cpuName, null)}
                                          className="opacity-70 hover:opacity-100 disabled:opacity-35"
                                        >
                                          ×
                                        </button>
                                      </span>
                                    ))
                                  ) : (
                                    <span className={themeSubtleText}>
                                      {t("None", "Chưa chọn")}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}

                      {/* Background Traffic & Simple Game Rules (hidden on Change Impact — no RPS/Budget/Quota needed) */}
                      {activeGoalId !== "change-impact" && (
                      <div
                        data-testid="studio-difficulty-rules"
                        className={`space-y-2.5 p-2.5 text-xs ${themeBox}`}
                      >
                        <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
                          {t("Traffic & Rules", "API tạo tải nền & Luật chơi")}
                        </p>

                        {/* Background Probe Endpoints (collapsed by default — auto-picked by full-cluster set cover) */}
                        {(() => {
                          const endpointOptions: EndpointOption[] =
                            hasSelectedEndpoint || !baselineDraft
                              ? endpointList
                              : [
                                  ...endpointList,
                                  {
                                    path: baselineDraft,
                                    label: `GET ${baselineDraft}`,
                                    verified: false,
                                    origin: baselineDraft === "/health" ? "fallback" : "manual",
                                  },
                                ];
                          const primaryPath =
                            baselinePathsDraft[0] ?? baselineDraft ?? endpointOptions[0]?.path ?? "/health";
                          const primaryEp = endpointOptions.find((ep) => ep.path === primaryPath);
                          const primaryEpLabel = primaryEp ? primaryEp.label : `GET ${primaryPath}`;
                          const primaryEpOption: EndpointOption = primaryEp ?? {
                            path: primaryPath,
                            label: primaryEpLabel,
                            verified: false,
                            origin: primaryPath === "/health" ? "fallback" : "manual",
                          };
                          const selectedUnverifiedPaths = baselinePathsDraft.filter((path) => {
                            const option = endpointOptions.find((ep) => ep.path === path);
                            return option ? option.verified !== true : true;
                          });
                          const extraEpCount = Math.max(0, baselinePathsDraft.length - 1);
                          const visibleServices = Array.from(new Set(data.services.filter(Boolean)));
                          const allTopologyServices =
                            visibleServices.length > 0
                              ? visibleServices
                              : Array.from(
                                  new Set(
                                    staticEdgesForBlast.flatMap((e) => [e.from, e.to]).filter(Boolean),
                                  ),
                                );
                          const activePriorityTargets = [
                            ...(activeGoalTargetSvc ? [activeGoalTargetSvc] : []),
                            ...authoring.initialStoppedServices,
                            ...Object.keys(authoring.initialCpuLimits ?? {}),
                          ];
                          const liveCoverage = evaluateEndpointCoverage({
                            selectedPaths: baselinePathsDraft,
                            endpointOptions,
                            services: allTopologyServices,
                            edges: verifiedStaticEdgesForBlast,
                          });
                          const optimalCover = smartPickCoveringEndpoints({
                            endpointOptions,
                            services: allTopologyServices,
                            edges: verifiedStaticEdgesForBlast,
                            targetServices: activePriorityTargets,
                            maxEndpoints: 4,
                          });
                          const isOptimalCoverage =
                            liveCoverage.totalServices > 0 &&
                            liveCoverage.coveredServices.length >= optimalCover.coveredServices.length;
                          const canAutoCoverMore =
                            !authoring.frozen &&
                            optimalCover.paths.length > 0 &&
                            liveCoverage.coveredServices.length < optimalCover.coveredServices.length;
                          return (
                            <div ref={endpointDropdownRef} className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className={`text-[11.5px] font-medium ${themeSubtleText}`}>
                                    {t("Probe APIs", "API kiểm thử")}{" "}
                                    <span className="font-mono text-[10.5px]">· {baselinePathsDraft.length}/4</span>
                                  </span>
                                  {" "}
                                  {liveCoverage.totalServices > 0 && (
                                    <span
                                      data-testid="studio-probe-coverage-badge"
                                      title={
                                        liveCoverage.uncoveredServices.length > 0
                                          ? t(
                                              `Uncovered: ${liveCoverage.uncoveredServices.join(", ")}`,
                                              `Chưa phủ: ${liveCoverage.uncoveredServices.join(", ")}`,
                                            )
                                          : t(
                                              "All reachable services in topology are covered by selected probe flows.",
                                              "Các API đã chọn bao phủ toàn bộ service trong sơ đồ.",
                                            )
                                      }
                                      className={`rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        isOptimalCoverage
                                          ? isLight
                                            ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                            : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                          : isLight
                                            ? "border-amber-300 bg-amber-50 text-amber-800"
                                            : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                      }`}
                                    >
                                      {t(
                                        `${liveCoverage.coveredServices.length}/${liveCoverage.totalServices} svc`,
                                        `Phủ ${liveCoverage.coveredServices.length}/${liveCoverage.totalServices}`,
                                      )}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  {canAutoCoverMore && (
                                    <button
                                      type="button"
                                      data-testid="studio-auto-cover-apis-btn"
                                      onClick={() => {
                                        setBaselineDraft(optimalCover.paths[0] ?? primaryPath);
                                        setBaselinePathsDraft(optimalCover.paths);
                                      }}
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                        isLight
                                          ? "border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100"
                                          : "border-sky-500/45 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                                      }`}
                                    >
                                      {t("Auto-cover", "Tự phủ đủ")}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    data-testid="studio-probe-apis-toggle"
                                    aria-expanded={probeApisExpanded}
                                    onClick={() => {
                                      setProbeApisExpanded((open) => {
                                        if (open) setEndpointMenuOpen(false);
                                        return !open;
                                      });
                                    }}
                                    className={`inline-flex items-center gap-0.5 text-[11px] font-medium underline underline-offset-2 transition hover:opacity-100 ${themeSubtleText}`}
                                  >
                                    {probeApisExpanded ? t("Hide", "Ẩn") : t("Customize", "Tùy chỉnh")}
                                    <ChevronDown
                                      aria-hidden="true"
                                      className={`size-3 transition-transform ${probeApisExpanded ? "rotate-180" : ""}`}
                                    />
                                  </button>
                                </div>
                              </div>
                              {blastEdgePartition.excludedCount > 0 && (
                                <p
                                  data-testid="studio-verified-edges-note"
                                  className={`text-[10.5px] leading-snug ${themeSubtleText}`}
                                >
                                  {t(
                                    `${blastEdgePartition.excludedCount} non-verified edge(s) excluded from blast radius and Auto-cover; only verified static edges count.`,
                                    `${blastEdgePartition.excludedCount} cạnh chưa xác minh đã bị loại khỏi bán kính ảnh hưởng và Auto-cover; chỉ cạnh tĩnh đã xác minh được tính.`,
                                  )}
                                </p>
                              )}
                              {selectedUnverifiedPaths.length > 0 && (
                                <p
                                  role="status"
                                  data-testid="studio-unverified-probe-warning"
                                  className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-snug ${
                                    isLight
                                      ? "border-amber-300 bg-amber-50/90 text-amber-900"
                                      : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                                  }`}
                                >
                                  {t(
                                    `${selectedUnverifiedPaths.length} selected probe path(s) are not confirmed in this repository. HTTP 404/405/501 may mean the route is wrong — check the path before judging service health.`,
                                    `${selectedUnverifiedPaths.length} API kiểm thử đã chọn chưa được xác nhận từ repo. HTTP 404/405/501 có thể do sai đường dẫn — kiểm tra route trước khi kết luận service lỗi.`,
                                  )}
                                </p>
                              )}
                              {probeApisExpanded && (
                              <>
                              <button
                                type="button"
                                disabled={Boolean(authoring.frozen)}
                                aria-label={t("Test Endpoints", "API tạo tải nền")}
                                aria-haspopup="listbox"
                                aria-expanded={endpointMenuOpen}
                                data-testid="studio-baseline-endpoint-select"
                                onClick={() => setEndpointMenuOpen((open) => !open)}
                                style={{ fontSize: 12, lineHeight: "1.25" }}
                                className={`flex h-8 w-full items-center justify-between gap-2 border px-2.5 py-0 text-left font-mono font-medium shadow-none transition focus:outline-none focus:ring-1 disabled:opacity-50 ${themeRadius} ${styleCfg.inputClass}`}
                              >
                                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                  <span className="min-w-0 truncate">{primaryEpLabel}</span>
                                  <StudioEndpointOriginBadge option={primaryEpOption} />
                                </span>
                                <span className="flex shrink-0 items-center gap-1.5">
                                  {extraEpCount > 0 && (
                                    <span
                                      className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${themeRadius} ${styleCfg.controlActiveClass}`}
                                    >
                                      +{extraEpCount}
                                    </span>
                                  )}
                                  <ChevronDown
                                    aria-hidden="true"
                                    className={`size-3.5 opacity-65 transition-transform ${
                                      endpointMenuOpen ? "rotate-180" : ""
                                    }`}
                                  />
                                </span>
                              </button>
                              {endpointMenuOpen && (
                                <div
                                  role="listbox"
                                  aria-multiselectable="true"
                                  data-testid="studio-endpoint-multiselect-menu"
                                  className={`max-h-48 space-y-1 overflow-y-auto p-1.5 ${themeRadius} ${selectPopoverClass}`}
                                >
                                  {endpointOptions.map((ep) => {
                                    const checked = baselinePathsDraft.includes(ep.path);
                                    const atMax = !checked && baselinePathsDraft.length >= 4;
                                    const isLastOne = checked && baselinePathsDraft.length <= 1;
                                    const epCovCount = (optimalCover.coverageByPath[ep.path] ?? []).length;
                                    return (
                                      <button
                                        key={ep.path}
                                        type="button"
                                        role="option"
                                        aria-selected={checked}
                                        disabled={Boolean(authoring.frozen) || atMax || isLastOne}
                                        onClick={() => toggleBaselinePath(ep.path)}
                                        style={{ fontSize: 11.5 }}
                                        className={`flex w-full items-center justify-between gap-2 px-2 py-1 text-left font-mono transition disabled:opacity-45 ${themeRadius} ${
                                          checked
                                            ? isLight
                                              ? "bg-sky-50 font-semibold text-slate-950"
                                              : "bg-sky-500/20 font-semibold text-sky-100"
                                            : isLight
                                              ? "text-slate-700 hover:bg-slate-100"
                                              : "text-slate-200 hover:bg-slate-800/80"
                                        }`}
                                      >
                                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                                          <span
                                            aria-hidden="true"
                                            className={`grid size-4 shrink-0 place-items-center rounded border text-[10px] font-bold ${
                                              checked
                                                ? "border-primary bg-primary text-primary-foreground"
                                                : isLight
                                                  ? "border-slate-400 bg-white"
                                                  : "border-slate-600 bg-slate-900"
                                            }`}
                                          >
                                            {checked ? <Check className="size-3" /> : null}
                                          </span>
                                          <span className="min-w-0 truncate">{ep.label}</span>
                                          <StudioEndpointOriginBadge option={ep} />
                                        </span>
                                        {epCovCount > 0 && (
                                          <span className={`shrink-0 text-[10px] font-medium ${themeSubtleText}`}>
                                            {epCovCount} svc
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {hasVerifiedRoutes &&
                                smartPick.isCurrentStale &&
                                smartPick.recommendedPath !== baselineDraft && (
                                  <div
                                    data-testid="smart-endpoint-hint"
                                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[11px] ${
                                      isLight
                                        ? "border-amber-300 bg-amber-50/90 text-amber-900"
                                        : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                                    }`}
                                  >
                                    <span className="min-w-0">
                                      {t("Recommended:", "Gợi ý route:")}{" "}
                                      <code className="font-mono font-semibold">GET {smartPick.recommendedPath}</code>
                                    </span>
                                    <button
                                      type="button"
                                      disabled={authoring.frozen}
                                      data-testid="apply-smart-endpoint-btn"
                                      onClick={() => {
                                        const nextPaths =
                                          optimalCover.paths.length > 0
                                            ? optimalCover.paths
                                            : [smartPick.recommendedPath];
                                        setBaselineDraft(nextPaths[0] ?? smartPick.recommendedPath);
                                        setBaselinePathsDraft(nextPaths);
                                      }}
                                      className={`shrink-0 border px-2 py-0.5 text-[10.5px] font-semibold ${themeRadius} ${styleCfg.controlActiveClass}`}
                                    >
                                      {t("Apply", "Dùng ngay")}
                                    </button>
                                  </div>
                                )}
                              </>
                              )}
                            </div>
                          );
                        })()}

                        {/* Initial Load RPS */}
                        {(activeGoalId === "scale" || activeGoalId === "cpu" || activeGoalId === null) && (
                          <div data-testid="studio-initial-load-rps" className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Traffic load on open", "Tải nền khi SV mở bài")}
                              </span>
                              <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-foreground">
                                {activeGoalId === "scale" &&
                                  ((initialLoadRpsDraft ?? 1) === recommendedScaleRps ? (
                                    <span
                                      className={`rounded px-1 py-0.5 font-sans text-[10px] font-medium ${
                                        isLight
                                          ? "bg-sky-50 text-sky-700"
                                          : "bg-sky-500/15 text-sky-300"
                                      }`}
                                    >
                                      {t("Auto", "Tự khớp")}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={authoring.frozen}
                                      data-testid="studio-sync-recommended-rps-btn"
                                      onClick={() => {
                                        rpsManuallySetRef.current = false;
                                        setInitialLoadRpsDraft(recommendedScaleRps);
                                      }}
                                      className={`font-sans text-[10px] font-medium underline underline-offset-2 disabled:opacity-45 ${themeSubtleText} hover:text-foreground`}
                                    >
                                      {t(`Auto (${recommendedScaleRps})`, `Gợi ý (${recommendedScaleRps})`)}
                                    </button>
                                  ))}
                                <span>{initialLoadRpsDraft ?? 1} RPS</span>
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {([1, 5, 15, 30, 50] as const).map((rps) => (
                                <button
                                  key={rps}
                                  type="button"
                                  disabled={authoring.frozen}
                                  onClick={() => {
                                    rpsManuallySetRef.current = true;
                                    setInitialLoadRpsDraft(rps === 1 ? null : rps);
                                  }}
                                  className={presetBtn((initialLoadRpsDraft ?? 1) === rps)}
                                >
                                  {rps}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Built-in exercise rule (no manual Blind Mode toggle — planted faults are always hidden from students until diagnosed) */}
                        {(autoBlindMode || (activeGoalId === null && activeScaleTargets.length === 0)) && (
                          <p
                            data-testid="studio-auto-rule-notice"
                            className={`rounded-md border px-2 py-1.5 text-[11px] leading-snug ${
                              isLight
                                ? "border-slate-200 bg-slate-50 text-slate-700"
                                : "border-slate-700/80 bg-slate-900/50 text-slate-300"
                            }`}
                          >
                            {autoBlindMode
                              ? activeGoalId === "recovery"
                                ? t(
                                    "Red 0x faults stay hidden on 3D; students inspect Logs/Traces and Start the culprit directly within budget.",
                                    "Ẩn khối đỏ 0x trên 3D; SV tự đọc Log/Trace rồi bấm Khởi động đúng thủ phạm trong ngân sách lệnh.",
                                  )
                                : activeGoalId === "cpu"
                                  ? t(
                                      "CPU limits stay hidden on 3D; students inspect Logs/Traces and tune CPU or Scale replicas within budget to meet SLA.",
                                      "Ẩn giới hạn CPU trên 3D; SV tự đọc Log/Trace rồi chỉnh CPU hoặc Scale replica trong ngân sách để đạt SLA.",
                                    )
                                  : t(
                                      "Faults stay hidden on 3D until diagnosed.",
                                      "Ẩn lỗi 3D cho đến khi SV khóa chẩn đoán.",
                                    )
                              : t(
                                  "Pick at least 1 fault or Scale target above.",
                                  "Chọn ít nhất 1 sự cố hoặc mục tiêu Scale ở trên.",
                                )}
                          </p>
                        )}

                        {/* Change Budget */}
                        <div data-testid="studio-max-actions" className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-[11px] font-medium ${themeSubtleText}`}>
                              {t("Change Budget", "Ngân sách lệnh")}
                            </span>
                            <span className="font-mono text-[11px] font-semibold text-foreground">
                              {maxActionsDraft ? `${maxActionsDraft}` : "∞"}
                              {minRequiredActions >= 2 && (
                                <span className={`ml-1 font-normal ${themeSubtleText}`}>
                                  ({t(`min ${minRequiredActions}`, `tối thiểu ${minRequiredActions}`)})
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1">
                            {([null, 2, 3, 4, 6] as const).map((cap) => {
                              const tooLow = cap !== null && cap < minRequiredActions;
                              return (
                                <button
                                  key={cap ?? "inf"}
                                  type="button"
                                  disabled={Boolean(authoring.frozen || tooLow)}
                                  title={
                                    tooLow
                                      ? t(
                                          `Needs at least ${minRequiredActions} changes to solve the current setup.`,
                                          `Cần tối thiểu ${minRequiredActions} lệnh can thiệp để giải hết cấu hình hiện tại.`,
                                        )
                                      : undefined
                                  }
                                  onClick={() => {
                                    setMaxActionsDraft(cap);
                                    setCustomMaxActionsDraft("");
                                  }}
                                  className={presetBtn(maxActionsDraft === cap)}
                                >
                                  {cap ?? "∞"}
                                </button>
                              );
                            })}
                          </div>
                          {(() => {
                            const minCap = Math.max(1, minRequiredActions);
                            const isCustomActionCap =
                              maxActionsDraft != null && ![2, 3, 4, 6].includes(maxActionsDraft);
                            const applyCustomActions = () => {
                              const n = Number(customMaxActionsDraft);
                              if (!Number.isFinite(n)) return;
                              const clamped = Math.max(minCap, Math.min(32, Math.round(n)));
                              setMaxActionsDraft(clamped);
                              setCustomMaxActionsDraft(String(clamped));
                            };
                            return (
                              <div className="flex items-center gap-1.5">
                                <div className="relative flex-1">
                                  <input
                                    type="number"
                                    min={minCap}
                                    max={32}
                                    step={1}
                                    disabled={Boolean(authoring.frozen)}
                                    data-testid="studio-custom-max-actions-input"
                                    aria-label={t(
                                      `Custom change budget (${minCap}–32)`,
                                      `Nhập ngân sách lệnh tùy chọn (${minCap}–32)`,
                                    )}
                                    value={customMaxActionsDraft}
                                    onChange={(e) => setCustomMaxActionsDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key !== "Enter") return;
                                      e.preventDefault();
                                      applyCustomActions();
                                    }}
                                    placeholder={
                                      isCustomActionCap
                                        ? `${maxActionsDraft}`
                                        : t(`Custom ${minCap}–32`, `Tự nhập ${minCap}–32`)
                                    }
                                    className={`h-7 w-full border px-2 font-mono text-[11px] shadow-none focus:outline-none focus:ring-1 disabled:opacity-45 ${themeRadius} ${styleCfg.inputClass}`}
                                  />
                                </div>
                                <button
                                  type="button"
                                  data-testid="studio-custom-max-actions-apply-btn"
                                  disabled={
                                    Boolean(authoring.frozen) ||
                                    !customMaxActionsDraft.trim() ||
                                    !Number.isFinite(Number(customMaxActionsDraft))
                                  }
                                  onClick={applyCustomActions}
                                  className={`${presetBtn(isCustomActionCap)} shrink-0 px-2.5`}
                                >
                                  {t("Apply", "Áp dụng")}
                                </button>
                              </div>
                            );
                          })()}
                        </div>

                        {/* Cluster Scale Quota (reserve pool of extra scale pods across all services) */}
                        {(activeGoalId === "scale" || activeGoalId === "cpu" || activeGoalId === null) && (() => {
                          const perPodCpu = data.limits?.cpus ?? 0.5;
                          const perPodMemMiB = data.limits?.memoryMiB;
                          const perPodResLabel = formatScaleQuotaResources(1, perPodCpu, perPodMemMiB);
                          const totalResLabel =
                            maxExtraReplicasDraft != null && maxExtraReplicasDraft > 0
                              ? formatScaleQuotaResources(maxExtraReplicasDraft, perPodCpu, perPodMemMiB)
                              : null;
                          return (
                          <div data-testid="studio-max-extra-replicas" className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Scale Resources", "Tài nguyên Scale")}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-foreground">
                                {maxExtraReplicasDraft != null
                                  ? `+${maxExtraReplicasDraft} ${maxExtraReplicasDraft === 1 ? "pod" : "pods"}`
                                  : "∞"}
                                {minRequiredExtraPods >= 1 && (
                                  <span className={`ml-1 font-normal ${themeSubtleText}`}>
                                    ({t(`min +${minRequiredExtraPods}`, `tối thiểu +${minRequiredExtraPods}`)})
                                  </span>
                                )}
                              </span>
                            </div>
                            <p
                              data-testid="studio-scale-quota-resources"
                              className={`text-[10.5px] leading-snug ${themeSubtleText}`}
                            >
                              {maxExtraReplicasDraft === 0
                                ? t(
                                    "0 vCPU extra — scaling locked at 1x.",
                                    "0 vCPU mở rộng — khóa Scale ở mức 1x.",
                                  )
                                : totalResLabel
                                  ? t(
                                      `Pool: ${totalResLabel} (${perPodResLabel} / pod)`,
                                      `Quỹ thêm: ${totalResLabel} (${perPodResLabel} / pod)`,
                                    )
                                  : t(
                                      `Unlimited extra pods (${perPodResLabel} / pod)`,
                                      `Không giới hạn pod thêm (${perPodResLabel} / pod)`,
                                    )}
                            </p>
                            <div className="grid grid-cols-5 gap-1">
                              {([null, 0, 1, 2, 4] as const).map((cap) => {
                                const tooLow = cap !== null && cap < minRequiredExtraPods;
                                return (
                                  <button
                                    key={cap ?? "inf"}
                                    type="button"
                                    disabled={Boolean(authoring.frozen || tooLow)}
                                    title={
                                      tooLow
                                        ? t(
                                            `Needs at least +${minRequiredExtraPods} extra pod(s) for the current Scale target.`,
                                            `Cần tối thiểu +${minRequiredExtraPods} pod dự phòng cho yêu cầu Scale hiện tại.`,
                                          )
                                        : cap === 0
                                          ? t(
                                              "0 extra pods — disables scaling above 1x so students must fix root causes.",
                                              "0 pod dự phòng — khóa Scale quá 1x để sinh viên phải sửa đúng lỗi gốc.",
                                            )
                                          : undefined
                                    }
                                    onClick={() => {
                                      setMaxExtraReplicasDraft(cap);
                                      setCustomQuotaDraft("");
                                    }}
                                    className={presetBtn(maxExtraReplicasDraft === cap)}
                                  >
                                    {cap === null ? "∞" : `+${cap}`}
                                  </button>
                                );
                              })}
                            </div>
                            {(() => {
                              const minPod = Math.max(0, minRequiredExtraPods);
                              const isCustomQuota =
                                maxExtraReplicasDraft != null &&
                                ![0, 1, 2, 4].includes(maxExtraReplicasDraft);
                              const applyCustomQuota = () => {
                                const n = Number(customQuotaDraft);
                                if (!Number.isFinite(n)) return;
                                const clamped = Math.max(minPod, Math.min(16, Math.round(n)));
                                setMaxExtraReplicasDraft(clamped);
                                setCustomQuotaDraft(String(clamped));
                              };
                              return (
                                <div className="flex items-center gap-1.5">
                                  <div className="relative flex-1">
                                    <input
                                      type="number"
                                      min={minPod}
                                      max={16}
                                      step={1}
                                      disabled={Boolean(authoring.frozen)}
                                      data-testid="studio-custom-quota-input"
                                      aria-label={t(
                                        `Custom cluster scale quota (+${minPod} to +16 extra pods)`,
                                        `Nhập kho mở rộng tùy chọn (+${minPod}–+16 pod)`,
                                      )}
                                      value={customQuotaDraft}
                                      onChange={(e) => setCustomQuotaDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key !== "Enter") return;
                                        e.preventDefault();
                                        applyCustomQuota();
                                      }}
                                      placeholder={
                                        isCustomQuota
                                          ? `+${maxExtraReplicasDraft} pod`
                                          : t(`Custom +${minPod}–16 pod`, `Tự nhập +${minPod}–16 pod`)
                                      }
                                      className={`h-7 w-full border px-2 pr-9 font-mono text-[11px] shadow-none focus:outline-none focus:ring-1 disabled:opacity-45 ${themeRadius} ${styleCfg.inputClass}`}
                                    />
                                    <span className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10.5px] ${themeSubtleText}`}>
                                      pod
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    data-testid="studio-custom-quota-apply-btn"
                                    disabled={
                                      Boolean(authoring.frozen) ||
                                      !customQuotaDraft.trim() ||
                                      !Number.isFinite(Number(customQuotaDraft))
                                    }
                                    onClick={applyCustomQuota}
                                    className={`${presetBtn(isCustomQuota)} shrink-0 px-2.5`}
                                  >
                                    {t("Apply", "Áp dụng")}
                                  </button>
                                </div>
                              );
                            })()}
                          </div>
                          );
                        })()}
                      </div>
                      )}
                    </div>
                  )}

                  {/* STEP 3: Review Mission, Clean SLA Pass Thresholds, Summary & Playtest */}
                  {builderStep === "review" && (
                    <div data-testid="studio-step-panel-review" className="space-y-3 text-xs">
                      {activeGoalId === null && !hasPlantedFault && activeScaleTargets.length === 0 && (
                        <div
                          role="alert"
                          data-testid="studio-empty-exam-warning"
                          className={`rounded-lg border px-2.5 py-2 text-[11.5px] leading-snug ${
                            isLight
                              ? "border-amber-300 bg-amber-50 text-amber-900"
                              : "border-amber-500/40 bg-amber-950/40 text-amber-200"
                          }`}
                        >
                          {t(
                            "No fault (0x / CPU) or Scale target is configured yet — go back to Step 2 and pick at least one objective.",
                            "Bạn chưa cài sự cố (Tắt 0x / CPU) và chưa đặt yêu cầu Scale — hãy quay lại Bước 2 chọn ít nhất 1 mục tiêu.",
                          )}
                        </div>
                      )}
                      {/* 1. Student Mission Prompt */}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[11.5px] font-semibold ${isLight ? "text-slate-800" : "text-slate-200"}`}
                            >
                              {t("1. Student Mission", "1. Đề bài cho sinh viên")}
                            </span>
                            <span
                              data-testid="studio-mission-sync-badge"
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                missionSyncState === "manual"
                                  ? isLight
                                    ? "bg-amber-50 text-amber-800"
                                    : "bg-amber-500/15 text-amber-200"
                                  : missionSyncState === "updated"
                                    ? isLight
                                      ? "bg-sky-50 text-sky-800"
                                      : "bg-sky-500/15 text-sky-200"
                                    : isLight
                                      ? "bg-emerald-50 text-emerald-700"
                                      : "bg-emerald-500/15 text-emerald-300"
                              }`}
                            >
                              {missionSyncState === "manual"
                                ? t("Edited", "Đã sửa tay")
                                : missionSyncState === "updated"
                                  ? t("Updated from Step 2", "Đã cập nhật theo Bước 2")
                                  : t("Auto-synced", "Tự đồng bộ Bước 2")}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {missionSyncState === "updated" && previousManualMissionRef.current && (
                              <button
                                type="button"
                                disabled={authoring.frozen}
                                data-testid="undo-auto-mission-btn"
                                onClick={() => {
                                  const prev = previousManualMissionRef.current;
                                  if (!prev) return;
                                  missionManuallyEditedRef.current = true;
                                  previousManualMissionRef.current = null;
                                  setMissionSyncState("manual");
                                  setMissionDraft(prev);
                                }}
                                className={`text-[11px] font-medium underline underline-offset-2 transition hover:opacity-100 disabled:opacity-45 ${themeSubtleText}`}
                              >
                                {t("Restore manual edit", "Hoàn tác sửa tay")}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={authoring.frozen}
                              data-testid="regenerate-instructions-btn"
                              onClick={regenerateInstructions}
                              className={`text-[11px] font-medium underline underline-offset-2 transition hover:opacity-100 disabled:opacity-45 ${themeSubtleText}`}
                            >
                              {t("Reset", "Mẫu chuẩn")}
                            </button>
                          </div>
                        </div>
                        <Textarea
                          ref={missionTextareaRef}
                          data-testid="studio-mission-textarea"
                          disabled={authoring.frozen}
                          value={missionDraft}
                          onChange={(e) => {
                            missionManuallyEditedRef.current = true;
                            previousManualMissionRef.current = null;
                            setMissionSyncState("manual");
                            setMissionDraft(e.target.value);
                          }}
                          style={{ fontSize: 12.5, lineHeight: "1.55" }}
                          placeholder={t(
                            "Auto-generated instructions for students based on Step 2.",
                            "Đề bài tự sinh theo cấu hình ở Bước 2 (bạn có thể chỉnh sửa tự do).",
                          )}
                          className={`min-h-[120px] max-h-[340px] resize-y overflow-y-auto px-3 py-2.5 disabled:opacity-55 ${styleCfg.inputClass}`}
                        />
                      </div>

                      {/* 2. Simple SLA Pass Thresholds (NO duplicated Scale / F1 / 6-rule DSL!) */}
                      {activeGoalId !== "change-impact" && (
                        <div
                          data-testid="goal-specific-advanced"
                          data-advanced-goal={activeGoalId ?? "custom"}
                          className={`space-y-2.5 p-3 ${themeBox}`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[11.5px] font-semibold ${isLight ? "text-slate-800" : "text-slate-100"}`}
                              >
                                {t("2. Auto-Check Thresholds", "2. Mốc đạt tự động")}
                              </span>
                              <span
                                className={`shrink-0 border px-2 py-0.5 text-[10px] font-semibold ${themeRadius} ${goalPillClass}`}
                              >
                                {advancedGoalBadge}
                              </span>
                            </div>
                            <p className={`text-[10.5px] leading-snug ${themeSubtleText}`}>
                              {t(
                                "PASS/FAIL hint for Lecturer SpeedGrader (hidden from students).",
                                "Gợi ý đạt/chưa đạt cho Giảng viên chấm bài (ẩn với sinh viên).",
                              )}
                            </p>
                          </div>

                          <div data-testid="advanced-recovery" className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[11px] font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                                {t("Max Error Rate", "Tỉ lệ lỗi sau khi sửa")}
                              </span>
                              <span
                                className={`font-mono text-[10.5px] font-semibold tabular-nums ${
                                  maxErrDraft
                                    ? isLight
                                      ? "text-sky-700"
                                      : "text-sky-300"
                                    : themeSubtleText
                                }`}
                              >
                                {maxErrDraft ? `≤ ${maxErrDraft}%` : t("Off", "Bỏ qua")}
                              </span>
                            </div>
                            <div
                              className={`grid grid-cols-3 gap-1 rounded-lg border p-1 ${
                                isLight
                                  ? "border-slate-200/90 bg-slate-100/80"
                                  : "border-slate-800/90 bg-slate-950/60"
                              }`}
                            >
                              {(
                                [
                                  ["", t("Off", "Bỏ qua")],
                                  ["0", "≤ 0%"],
                                  ["5", "≤ 5%"],
                                ] as const
                              ).map(([val, lbl]) => {
                                const active = maxErrDraft === val;
                                return (
                                  <button
                                    key={val || "any"}
                                    type="button"
                                    disabled={authoring.frozen}
                                    onClick={() => {
                                      setMaxErrDraft(val);
                                      setP95ValidationError(null);
                                    }}
                                    className={`h-7 min-w-0 truncate rounded-md px-2 text-[11px] font-semibold tabular-nums transition disabled:opacity-45 ${
                                      active
                                        ? isLight
                                          ? "bg-sky-600 text-white shadow-sm"
                                          : "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                                        : isLight
                                          ? "text-slate-600 hover:bg-white/80 hover:text-slate-900"
                                          : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {(activeGoalId === "cpu" || activeGoalId === "scale" || activeGoalId === null) && (
                            <div data-testid="advanced-cpu" className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className={`text-[11px] font-medium ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                                  {t("Max p95 Latency", "Độ trễ p95 sau khi sửa")}
                                </span>
                                <span
                                  className={`font-mono text-[10.5px] font-semibold tabular-nums ${
                                    maxP95Draft
                                      ? isLight
                                        ? "text-sky-700"
                                        : "text-sky-300"
                                      : themeSubtleText
                                  }`}
                                >
                                  {maxP95Draft ? `≤ ${maxP95Draft}ms` : t("Off", "Bỏ qua")}
                                </span>
                              </div>
                              <div
                                className={`grid grid-cols-3 gap-1 rounded-lg border p-1 ${
                                  isLight
                                    ? "border-slate-200/90 bg-slate-100/80"
                                    : "border-slate-800/90 bg-slate-950/60"
                                }`}
                              >
                                {(
                                  [
                                    ["", t("Off", "Bỏ qua")],
                                    ["500", "≤ 500ms"],
                                    ["1500", "≤ 1500ms"],
                                  ] as const
                                ).map(([val, lbl]) => {
                                  const active = maxP95Draft === val;
                                  return (
                                    <button
                                      key={val || "any"}
                                      type="button"
                                      disabled={authoring.frozen}
                                      onClick={() => {
                                        setMaxP95Draft(val);
                                        setP95ValidationError(null);
                                      }}
                                      className={`h-7 min-w-0 truncate rounded-md px-2 text-[11px] font-semibold tabular-nums transition disabled:opacity-45 ${
                                        active
                                          ? isLight
                                            ? "bg-sky-600 text-white shadow-sm"
                                            : "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                                          : isLight
                                            ? "text-slate-600 hover:bg-white/80 hover:text-slate-900"
                                            : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                                      }`}
                                    >
                                      {lbl}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {p95ValidationError && (
                            <p role="alert" className="text-[11px] font-medium text-rose-500">
                              {resolveLocalizedMessage(p95ValidationError, locale)}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Plain-language Exercise Summary */}
                      <div
                        data-testid="studio-review-summary"
                        className={`space-y-2 p-3 text-[11.5px] ${themeBox}`}
                      >
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          {activeGoalId === "change-impact"
                            ? t("2. What Students Will Experience", "2. Tóm tắt đề sinh viên nhận được")
                            : t("3. What Students Will Experience", "3. Tóm tắt đề sinh viên nhận được")}
                        </p>
                        {activeGoalId === "recovery" && authoring.initialStoppedServices.length === 0 && (
                          <p
                            data-testid="studio-recovery-empty-warning"
                            className={`rounded border px-2 py-1.5 text-[11px] font-medium ${
                              isLight
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            }`}
                          >
                            {t(
                              "Select at least 1 service to start Down (0x) in Step 2 before playtesting.",
                              "Cần chọn ít nhất 1 service tắt sẵn (0x) ở Bước 2 trước khi chạy thử.",
                            )}
                          </p>
                        )}
                        {activeGoalId === "cpu" && plantedCpuCount === 0 && (
                          <p
                            data-testid="studio-cpu-empty-warning"
                            className={`rounded border px-2 py-1.5 text-[11px] font-medium ${
                              isLight
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            }`}
                          >
                            {t(
                              "Select at least 1 service with a CPU limit (< 100%) in Step 2 before playtesting.",
                              "Cần chọn ít nhất 1 service bị bóp CPU (< 100%) ở Bước 2 trước khi chạy thử.",
                            )}
                          </p>
                        )}
                        {activeGoalId === "scale" && activeScaleTargets.length === 0 && (
                          <p
                            data-testid="studio-scale-empty-warning"
                            className={`rounded border px-2 py-1.5 text-[11px] font-medium ${
                              isLight
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            }`}
                          >
                            {t(
                              "Select at least 1 service to scale (>= 2x or >= 3x) in Step 2 before playtesting.",
                              "Cần chọn ít nhất 1 service yêu cầu Scale (>= 2x hoặc >= 3x) ở Bước 2 trước khi chạy thử.",
                            )}
                          </p>
                        )}
                        {activeGoalId === null &&
                          plantedStoppedCount === 0 &&
                          plantedCpuCount === 0 &&
                          activeScaleTargets.length === 0 && (
                            <p
                              data-testid="studio-compound-empty-warning"
                              className={`rounded border px-2 py-1.5 text-[11px] font-medium ${
                                isLight
                                  ? "border-amber-300 bg-amber-50 text-amber-900"
                                  : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                              }`}
                            >
                              {t(
                                "Configure at least 1 fault (0x Outage / CPU Cap) or 1 Scale-Out target (>= 2x) in Step 2 before playtesting.",
                                "Cần cài ít nhất 1 sự cố (Tắt 0x / Bóp CPU) hoặc 1 mục tiêu Scale (>= 2x) ở Bước 2 trước khi chạy thử.",
                              )}
                            </p>
                          )}
                        {activeGoalId === "change-impact" && authorImpactActions.length === 0 && (
                          <p
                            data-testid="studio-impact-empty-warning"
                            className={`rounded border px-2 py-1.5 text-[11px] font-medium ${
                              isLight
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            }`}
                          >
                            {t(
                              "Select at least 1 target service (PAUSE or STOP) in Step 2 before playtesting.",
                              "Cần chọn ít nhất 1 service mục tiêu (PAUSE hoặc STOP) ở Bước 2 trước khi chạy thử.",
                            )}
                          </p>
                        )}

                        <div className={`divide-y ${isLight ? "divide-slate-200/80" : "divide-slate-800/80"}`}>
                          {/* Initial State */}
                          <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 first:pt-0">
                            <span className={`text-[11px] font-medium ${themeSubtleText}`}>
                              {t("Initial State", "Trạng thái mở bài")}
                            </span>
                            {authoring.initialStoppedServices.length === 0 && initialCpuEntries.length === 0 ? (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                  isLight
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                }`}
                              >
                                <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                                {t("All services healthy", "Tất cả chạy khỏe 100%")}
                              </span>
                            ) : (
                              <div className="flex flex-wrap justify-end gap-1">
                                {authoring.initialStoppedServices.map((svcName) => (
                                  <span
                                    key={`init-stop-${svcName}`}
                                    className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                                      isLight
                                        ? "border-rose-200 bg-rose-50 text-rose-700"
                                        : "border-rose-500/35 bg-rose-500/15 text-rose-200"
                                    }`}
                                  >
                                    0x · {svcName}
                                  </span>
                                ))}
                                {initialCpuEntries.map(([svcName, pct]) => (
                                  <span
                                    key={`init-cpu-${svcName}`}
                                    className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                                      isLight
                                        ? "border-amber-300 bg-amber-50 text-amber-800"
                                        : "border-amber-500/35 bg-amber-500/15 text-amber-200"
                                    }`}
                                  >
                                    CPU {pct}% · {svcName}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Target Actions (Change Impact) */}
                          {activeGoalId === "change-impact" && authorImpactActions.length > 0 && (
                            <div className="space-y-1.5 py-1.5">
                              <span className={`block text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Target Actions", "Thao tác mục tiêu")} ({authorImpactActions.length})
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {authorImpactActions.map((a) => (
                                  <span
                                    key={`summary-act-${a.service}`}
                                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                      isLight
                                        ? "border-amber-300 bg-amber-50 text-amber-900"
                                        : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                    }`}
                                  >
                                    <span className="text-[10px] uppercase opacity-75">{a.action}</span>
                                    <span>{a.service}</span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Scale Targets */}
                          {(activeGoalId === "scale" || activeGoalId === null) && activeScaleTargets.length > 0 && (
                            <div className="space-y-1.5 py-1.5">
                              <span className={`block text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Scale Targets", "Mục tiêu Scale")}
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {activeScaleTargets.map((item) => (
                                  <span
                                    key={`summary-scale-${item.service}`}
                                    className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                      isLight
                                        ? "border-sky-200 bg-sky-50 text-sky-800"
                                        : "border-sky-500/35 bg-sky-500/15 text-sky-200"
                                    }`}
                                  >
                                    {item.service} ≥ {item.count}x
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Rules */}
                          {(autoBlindMode ||
                            (activeGoalId !== "change-impact" && maxActionsDraft != null) ||
                            maxExtraReplicasDraft != null ||
                            (initialLoadRpsDraft ?? 1) > 1) && (
                            <div className="space-y-1.5 py-1.5">
                              <span className={`block text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Rules", "Luật chơi")}
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {[
                                  autoBlindMode
                                    ? t("Faults hidden until diagnosed", "Ẩn lỗi 3D đến khi chẩn đoán")
                                    : null,
                                  activeGoalId !== "change-impact" && maxActionsDraft != null
                                    ? t(`Max ${maxActionsDraft} changes`, `Tối đa ${maxActionsDraft} lệnh`)
                                    : null,
                                  maxExtraReplicasDraft != null
                                    ? t(`Quota +${maxExtraReplicasDraft} pod`, `Kho +${maxExtraReplicasDraft} pod`)
                                    : null,
                                  (initialLoadRpsDraft ?? 1) > 1 ? `${initialLoadRpsDraft} RPS` : null,
                                ]
                                  .filter((item): item is string => Boolean(item))
                                  .map((rule) => (
                                    <span
                                      key={rule}
                                      className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
                                        isLight
                                          ? "border-slate-200 bg-slate-100 text-slate-700"
                                          : "border-slate-700 bg-slate-900 text-slate-200"
                                      }`}
                                    >
                                      {rule}
                                    </span>
                                  ))}
                              </div>
                            </div>
                          )}

                          {/* Pass Criteria (hidden on Change Impact where grading is lecturer-led via SpeedGrader) */}
                          {activeGoalId !== "change-impact" && gradingSummary && (
                            <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                              <span className={`text-[11px] font-medium ${themeSubtleText}`}>
                                {t("Pass Criteria", "Tiêu chí đạt")}
                              </span>
                              <span className="text-right text-[11.5px] font-semibold text-foreground">
                                {gradingSummary}
                              </span>
                            </div>
                          )}

                          {/* Probe API */}
                          <div className="space-y-1.5 pt-1.5">
                            <span className={`block text-[11px] font-medium ${themeSubtleText}`}>
                              {t("Probe API:", "API tải nền:")}
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {baselinePathsDraft.map((route) => (
                                <code
                                  key={`summary-probe-${route}`}
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                                    isLight
                                      ? "border-sky-200 bg-sky-50 text-sky-800"
                                      : "border-sky-500/35 bg-sky-500/10 text-sky-300"
                                  }`}
                                >
                                  GET {route}
                                </code>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}
              </div>
              )}
            </div>
            {authoring && rightCardMode !== "diagnostics" && builderStep !== "review" && (
              <div
                className={`flex shrink-0 items-center justify-between gap-2 border-t px-3.5 py-2.5 ${
                  isLight
                    ? "border-slate-200 bg-white"
                    : "border-slate-800 bg-slate-950"
                }`}
              >
                {builderStep === "goal" ? (
                  <span
                    className={`text-xs font-medium ${
                      authoring.frozen
                        ? isLight
                          ? "text-amber-700"
                          : "text-amber-300"
                        : authoring.saving
                          ? isLight
                            ? "text-amber-700"
                            : "text-amber-300"
                          : isLight
                            ? "text-emerald-700"
                            : "text-emerald-400"
                    }`}
                  >
                    {authoring.frozen
                      ? t("Active course — read-only", "Lớp đang Active — chỉ xem")
                      : authoring.saving
                        ? t("Saving…", "Đang lưu…")
                        : t("Auto-saved", "Đã tự động lưu")}
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="studio-step-back-btn"
                    onClick={() => setBuilderStep("goal")}
                    className="h-8 gap-1 text-xs font-semibold"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden="true" />
                    {t("Back: Goal", "Dạng bài")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="studio-step-next-btn"
                  onClick={() => setBuilderStep(builderStep === "goal" ? "canvas" : "review")}
                  className="h-8 gap-1 text-xs font-semibold"
                >
                  {builderStep === "goal"
                    ? t("Next: 3D & Rules", "Tiếp: Thiết kế 3D")
                    : t("Next: Review & Save", "Tiếp: Đề & Lưu")}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            )}
            {authoring && rightCardMode !== "diagnostics" && builderStep === "review" && (() => {
              const buildSavePayload = () => {
                const isImpact = activeGoalId === "change-impact";
                const resolvedAllowed =
                  activeGoalId === "change-impact"
                    ? ["START", "STOP", "PAUSE", "RESUME"]
                    : activeGoalId === "recovery"
                      ? ["START"]
                      : activeGoalId === "scale"
                        ? ["SCALE", "SET_LOAD"]
                        : activeGoalId === "cpu"
                          ? ["THROTTLE_CPU", "SET_LOAD"]
                          : ["START", "STOP", "SCALE", "PAUSE", "RESUME", "THROTTLE_CPU", "SET_LOAD"];
                const safeScaleSvc = activeScaleTargets[0]?.service ?? "";
                return {
                  instructions: missionDraft,
                  baselinePath: baselineDraft,
                  baselinePaths: baselinePathsDraft,
                  initialLoadRps: initialLoadRpsDraft,
                  maxErrorRatePercent: isImpact ? "" : maxErrDraft,
                  maxP95Ms: isImpact || activeGoalId === "recovery" ? "" : maxP95Draft,
                  minImpactF1: autoPredictionRequired ? "0.7" : "",
                  predictionRequired: autoPredictionRequired,
                  predictionMode: autoPredictionMode,
                  blindMode: autoBlindMode,
                  maxActions: isImpact ? null : maxActionsDraft,
                  maxExtraReplicas: isImpact ? null : maxExtraReplicasDraft,
                  rules: [],
                  allowedActions: resolvedAllowed,
                  requiredTraceEdge: null,
                  replicaService: safeScaleSvc,
                  replicaCount: activeScaleTargets[0] ? String(activeScaleTargets[0].count) : "",
                  minReplicas: activeScaleTargets,
                  ...(isImpact ? { targetChangeActions: authorImpactActions } : {}),
                };
              };
              return (
                <div
                  className={`flex shrink-0 items-center justify-between gap-1.5 border-t px-3 py-2.5 ${
                    isLight
                      ? "border-slate-200 bg-white"
                      : "border-slate-800 bg-slate-950"
                  }`}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="studio-mission-back-btn"
                    onClick={() => setBuilderStep("canvas")}
                    className="h-8 gap-1 px-2 text-xs font-semibold"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden="true" />
                    {t("Back", "Sửa 3D")}
                  </Button>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="studio-save-exercise-btn"
                      disabled={authoring.saving || authoring.frozen}
                      onClick={() => {
                        const trimmedP95 = maxP95Draft.trim();
                        if (trimmedP95) {
                          const parsedP95 = Number(trimmedP95);
                          if (!Number.isFinite(parsedP95) || parsedP95 <= 0 || parsedP95 > 60000) {
                            setP95ValidationError({
                              en: "Max p95 latency must be between 1 and 60,000 ms.",
                              vi: "Độ trễ p95 tối đa phải nằm trong khoảng 1 đến 60.000 ms.",
                            });
                            return;
                          }
                        }
                        setP95ValidationError(null);
                        authoring.onSaveMission(buildSavePayload());
                      }}
                      className={`h-8 shrink-0 px-2.5 text-xs font-semibold ${styleCfg.controlRadiusClass}`}
                    >
                      {authoring.saving
                        ? t("Saving…", "Đang lưu…")
                        : missionDirty
                          ? t("Save *", "Lưu *")
                          : t("Saved", "Đã lưu")}
                    </Button>
                    {authoring.onPlaytestAsStudent && (
                      <Button
                        type="button"
                        size="sm"
                        data-testid="studio-save-playtest-btn"
                        disabled={
                          authoring.saving ||
                          authoring.playtesting ||
                          (activeGoalId === "change-impact" && authorImpactActions.length === 0) ||
                          (activeGoalId === "scale" && activeScaleTargets.length === 0) ||
                          (activeGoalId === "recovery" && plantedStoppedCount === 0) ||
                          (activeGoalId === "cpu" && plantedCpuCount === 0) ||
                          (activeGoalId === null &&
                            plantedStoppedCount === 0 &&
                            plantedCpuCount === 0 &&
                            activeScaleTargets.length === 0)
                        }
                        onClick={() => {
                          const trimmedP95 = maxP95Draft.trim();
                          if (trimmedP95) {
                            const parsedP95 = Number(trimmedP95);
                            if (!Number.isFinite(parsedP95) || parsedP95 <= 0 || parsedP95 > 60000) {
                              setP95ValidationError({
                                en: "Max p95 latency must be between 1 and 60,000 ms.",
                                vi: "Độ trễ p95 tối đa phải nằm trong khoảng 1 đến 60.000 ms.",
                              });
                              return;
                            }
                          }
                          setP95ValidationError(null);
                          void authoring.onPlaytestAsStudent?.(buildSavePayload());
                        }}
                        className={`h-8 shrink-0 gap-1 bg-teal-600 px-2.5 text-xs font-semibold text-white hover:bg-teal-500 ${styleCfg.controlRadiusClass}`}
                      >
                        {authoring.playtesting ? (
                          <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Play className="size-3 fill-current" aria-hidden="true" />
                        )}
                        {authoring.playtesting
                          ? t("Starting…", "Đang chạy…")
                          : t("Playtest", "Chạy thử SV")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })()}
            </div>
          </aside>
          );
        })()}
      </div>

      {/* GONNACRASH-STYLE SESSION VERIFIED CELEBRATION MODAL */}
      {verifiedModalOpen && (() => {
        const execUpper = (data.executionStatus ?? "").toUpperCase();
        const isReceiptSealed =
          execUpper === "COMPLETED" && Boolean(data.receiptDigest);
        const isSealingFailed =
          execUpper === "FAILED" ||
          execUpper === "CANCELLED" ||
          execUpper === "TIMED_OUT" ||
          execUpper === "TIMEDOUT" ||
          execUpper === "TIMEOUT";
        const isSealingPending = !isReceiptSealed && !isSealingFailed;
        return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("Studio Session Completed", "Hoàn tất phiên thực hành Studio")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setVerifiedModalOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-5 rounded-3xl border border-slate-300 bg-white p-6 text-center text-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-bold ${
                  isReceiptSealed
                    ? "border-sky-300 bg-sky-50 text-sky-700"
                    : isSealingFailed
                      ? "border-rose-300 bg-rose-50 text-rose-700"
                      : "border-amber-300 bg-amber-50 text-amber-800"
                }`}
              >
                {isSealingPending ? (
                  <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
                ) : isSealingFailed ? (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                )}
                {isReceiptSealed
                  ? t("Session Recorded", "Đã lưu phiên thực hành")
                  : isSealingFailed
                    ? t("Session ended", "Phiên đã kết thúc")
                    : t("Saving session…", "Đang lưu phiên…")}
              </span>
              <button
                type="button"
                onClick={() => setVerifiedModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label={t("Close", "Đóng")}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1.5">
              <div
                className={`mx-auto grid size-14 place-items-center rounded-2xl ${
                  isReceiptSealed
                    ? "bg-sky-100 text-sky-700"
                    : isSealingFailed
                      ? "bg-rose-100 text-rose-700"
                      : "bg-amber-100 text-amber-700"
                }`}
              >
                {isSealingPending ? (
                  <RefreshCw className="size-7 animate-spin" aria-hidden="true" />
                ) : isSealingFailed ? (
                  <AlertTriangle className="size-8" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-8" aria-hidden="true" />
                )}
              </div>
              <h3 className="text-xl font-bold tracking-tight">
                {isReceiptSealed
                  ? t("Studio Session Completed", "Hoàn tất phiên thực hành Studio")
                  : isSealingFailed
                    ? t("Session Closed", "Phiên Studio đã đóng")
                    : t("Saving Studio Session…", "Đang lưu minh chứng thực hành…")}
              </h3>
              <p className="text-sm text-slate-600">
                {isReceiptSealed
                  ? t(
                      "Your session actions and evidence have been saved. Submit your Lab now — results and grading breakdown will appear after your Lecturer grades it.",
                      "Thao tác và minh chứng thực hành của bạn đã được lưu lại. Hãy nộp bài Lab — kết quả và đáp án đối chiếu sẽ hiển thị sau khi Giảng viên chấm điểm.",
                    )
                  : isSealingFailed
                    ? t(
                        "The Runner closed this session without a saved receipt. Check Logs & Traces or run a new session.",
                        "Runner đã đóng phiên mà chưa lưu được biên nhận. Hãy kiểm tra Log & Trace hoặc chạy phiên mới.",
                      )
                    : t(
                        "Collecting final OpenTelemetry spans, saving session evidence, and cleaning up Docker containers (a few seconds)…",
                        "Đang thu thập trace OpenTelemetry cuối, lưu minh chứng phiên làm bài và dọn sạch container Docker (chỉ vài giây)…",
                      )}
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2.5 text-left">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t("Error Rate", "Tỉ lệ lỗi")}</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                  {liveErrorPct != null ? `${liveErrorPct}%` : "0%"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t("P95 Latency", "Độ trễ P95")}</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                  {liveP95Ms != null ? `${liveP95Ms} ms` : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">
                  {t("Studio Snapshots", "Ảnh chụp Studio")}
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-emerald-700">
                  {snapshotCount}
                </p>
              </div>
            </div>
            {data.receiptDigest && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-left">
                <p className="text-[11px] font-semibold text-emerald-800">
                  {t("SHA-256 Receipt Digest", "Mã băm biên nhận SHA-256")}
                </p>
                <p
                  className="mt-0.5 truncate font-mono text-[11px] text-emerald-950"
                  title={data.receiptDigest}
                >
                  {data.receiptDigest}
                </p>
              </div>
            )}
            <div className="flex items-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="outline"
                className="flex-1 rounded-xl border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900"
                onClick={() => setVerifiedModalOpen(false)}
              >
                {t("Stay on Canvas", "Ở lại sơ đồ")}
              </Button>
              {missionCard?.submitHref && (
                isReceiptSealed ? (
                  <Button
                    asChild
                    className="flex-1 rounded-xl bg-[#0056D2] font-semibold text-white hover:bg-[#00419E]"
                  >
                    <Link href={missionCard.submitHref}>
                      {t("Submit Lab", "Nộp bài Lab")}
                      <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : isSealingFailed ? (
                  <Button
                    type="button"
                    className="flex-1 rounded-xl bg-[#0056D2] font-semibold text-white hover:bg-[#00419E]"
                    onClick={() => {
                      setVerifiedModalOpen(false);
                      onStartSession?.();
                    }}
                  >
                    {onStartSession
                      ? t("Start new session", "Mở phiên mới")
                      : t("Close", "Đóng")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled
                    className="flex-1 rounded-xl bg-[#0056D2] font-semibold text-white disabled:opacity-55"
                  >
                    <RefreshCw className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                    {t("Waiting for receipt…", "Đang chờ niêm phong…")}
                  </Button>
                )
              )}
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
