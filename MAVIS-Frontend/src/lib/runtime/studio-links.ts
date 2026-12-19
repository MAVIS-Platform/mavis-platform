import type { Response } from "@/lib/api/contracts";
import type { PredictionMode } from "@/features/runtime/studio-authoring-helpers";

export type StudioTopology = NonNullable<Response<"studioState">["topology"]>;

export type StudioExerciseView = {
  runtimeProjectId: string | null;
  runtimeModelId: string | null;
  runtimeSnapshotId: string | null;
  baselineRequests: Array<{ method: "GET" | "HEAD"; path: string; expectedStatus: number | null }>;
  initialState: {
    stoppedServices: string[];
    stoppedControllers: string[];
    cpuLimits?: Record<string, number> | null;
    initialLoadRps?: number | null;
  };
  allowedActions: string[];
  successCriteria: {
    maxErrorRatePercent: number | null;
    maxP95Ms: number | null;
    requiredTraceEdge: { from: string; to: string } | null;
    minReplicas: Array<{ service: string; count: number }>;
    exerciseType?:
      | "CHANGE_IMPACT"
      | "CASCADING_FAILURE"
      | "CIRCUIT_BREAKER"
      | "SCALE_UNDER_LOAD"
      | "CONFIG_REGRESSION"
      | "CUSTOM"
      | null;
    predictionRequired?: boolean | null;
    predictionMode?: PredictionMode | null;
    blindMode?: boolean | null;
    maxActions?: number | null;
    maxExtraReplicas?: number | null;
    minImpactF1?: number | null;
    targetChangeAction?: {
      action: "STOP" | "START" | "SCALE" | "PAUSE" | "RESUME" | "THROTTLE_CPU" | "SET_LOAD";
      service: string;
      replicas?: number | null;
      cpuPercent?: number | null;
      targetRps?: number | null;
    } | null;
    targetChangeActions?: Array<{
      action: "STOP" | "START" | "SCALE" | "PAUSE" | "RESUME" | "THROTTLE_CPU" | "SET_LOAD";
      service: string;
      replicas?: number | null;
      cpuPercent?: number | null;
      targetRps?: number | null;
    }>;
    rules?: Array<{
      metric:
        | "ERROR_RATE"
        | "EDGE_ERROR_RATE"
        | "P95_MS"
        | "P95_DELTA_PCT"
        | "REPLICAS"
        | "TRACE_EDGE"
        | "IMPACT_F1";
      target: string;
      operator: "LT" | "LTE" | "GT" | "GTE" | "EQ";
      threshold: number;
      label?: string | null;
    }> | null;
  };
  instructions: string;
  revision: number;
};

export function parseStudioTopology(raw: unknown): StudioTopology | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const rawBlocks = Array.isArray(record["blocks"]) ? record["blocks"] : [];
  const rawConnections = Array.isArray(record["connections"]) ? record["connections"] : [];
  const blocks = rawBlocks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      service: String(item["service"] ?? "").trim(),
      label: String(item["label"] ?? item["service"] ?? "").trim(),
      canScale: item["canScale"] === true,
      initiallyStopped: item["initiallyStopped"] === true,
    }))
    .filter((block) => block.service.length > 0);
  if (blocks.length === 0) return undefined;
  const connections = rawConnections
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      from: String(item["from"] ?? "").trim(),
      to: String(item["to"] ?? "").trim(),
      controllerService: String(item["controllerService"] ?? "").trim(),
      protocol: String(item["protocol"] ?? "HTTP").trim() || "HTTP",
      initiallyStopped: item["initiallyStopped"] === true,
    }))
    .filter((link) => link.from && link.to && link.controllerService);
  return { version: 1, blocks, connections };
}

export function buildStudioLiveHref({
  workspaceId,
  assignmentId,
  mode,
  returnTo,
  sessionId,
}: {
  workspaceId: string;
  assignmentId: string;
  mode: "author" | "student";
  returnTo?: string | undefined;
  sessionId?: string | undefined;
}) {
  const query = new URLSearchParams({
    workspace: workspaceId,
    assignment: assignmentId,
    mode,
  });
  if (returnTo) query.set("returnTo", returnTo);
  if (sessionId) query.set("session", sessionId);
  return `/studio-live?${query.toString()}`;
}
