import type { Response } from "@/lib/api/contracts";

export type StudioGoalId = "change-impact" | "scale" | "recovery" | "cpu";
export type AuthorBlockChipId =
  | "author-starts-down"
  | "author-impact-target"
  | "author-scale-2x"
  | "author-cpu-target";

export type ExerciseTypeKey =
  | "CHANGE_IMPACT"
  | "CASCADING_FAILURE"
  | "CIRCUIT_BREAKER"
  | "SCALE_UNDER_LOAD"
  | "CONFIG_REGRESSION"
  | "CUSTOM";

export type PredictionMode = "BLAST_RADIUS" | "ROOT_CAUSE";

export type DeclarativeRuleMetric =
  | "ERROR_RATE"
  | "EDGE_ERROR_RATE"
  | "P95_MS"
  | "P95_DELTA_PCT"
  | "REPLICAS"
  | "TRACE_EDGE"
  | "IMPACT_F1";

export type DeclarativeRuleOperator = "LT" | "LTE" | "GT" | "GTE" | "EQ";

export type DeclarativeRuleInput = {
  metric: DeclarativeRuleMetric;
  target: string;
  operator: DeclarativeRuleOperator;
  threshold: number;
  label?: string | null;
};

export type TargetChangeAction = {
  action: "STOP" | "START" | "SCALE" | "PAUSE" | "RESUME" | "THROTTLE_CPU" | "SET_LOAD";
  service: string;
  replicas?: number | null;
  cpuPercent?: number | null;
  targetRps?: number | null;
};

export interface StudioGoalOption {
  id: StudioGoalId;
  exerciseType: ExerciseTypeKey;
  titleEn: string;
  titleVi: string;
  descEn: string;
  descVi: string;
  accent: "amber" | "sky" | "rose" | "violet";
}

export const AUTHOR_GOALS: readonly StudioGoalOption[] = [
  {
    id: "change-impact",
    exerciseType: "CHANGE_IMPACT",
    titleEn: "Change Impact",
    titleVi: "Phân tích ảnh hưởng",
    descEn: "Assess fault blast radius across dependent services",
    descVi: "Đánh giá mức độ lan truyền lỗi giữa các service phụ thuộc",
    accent: "amber",
  },
  {
    id: "scale",
    exerciseType: "SCALE_UNDER_LOAD",
    titleEn: "Scale-Out",
    titleVi: "Chịu tải & Scale",
    descEn: "Test system throughput and horizontal scaling capacity",
    descVi: "Kiểm chứng khả năng chịu tải và mở rộng ngang hệ thống",
    accent: "sky",
  },
  {
    id: "recovery",
    exerciseType: "CIRCUIT_BREAKER",
    titleEn: "Outage Recovery",
    titleVi: "Khôi phục sự cố",
    descEn: "Recover from an active service outage causing errors",
    descVi: "Xử lý tình huống dịch vụ ngừng hoạt động gây gián đoạn",
    accent: "rose",
  },
  {
    id: "cpu",
    exerciseType: "CONFIG_REGRESSION",
    titleEn: "CPU Degradation",
    titleVi: "Tắc nghẽn CPU",
    descEn: "Resolve performance degradation from CPU bottlenecks",
    descVi: "Xử lý suy giảm hiệu năng và tăng độ trễ do nghẽn CPU",
    accent: "violet",
  },
];

export interface AuthorDragChip {
  id: AuthorBlockChipId;
  labelEn: string;
  labelVi: string;
  hintEn: string;
  hintVi: string;
  accent: "rose" | "amber" | "sky" | "violet";
}

export const AUTHOR_DRAG_CHIPS: readonly AuthorDragChip[] = [
  {
    id: "author-starts-down",
    labelEn: "Starts Down",
    labelVi: "Sự cố ban đầu",
    hintEn: "Boot this service stopped when students enter",
    hintVi: "Tắt sẵn service này khi sinh viên mở bài",
    accent: "rose",
  },
  {
    id: "author-impact-target",
    labelEn: "Impact Target",
    labelVi: "Mục tiêu Change Impact",
    hintEn: "Mark PAUSE target & preview Reverse BFS blast radius",
    hintVi: "Đặt mục tiêu PAUSE & tô sáng các nhánh bị ảnh hưởng",
    accent: "amber",
  },
  {
    id: "author-scale-2x",
    labelEn: "Scale >= 2x",
    labelVi: "Cho phép Scale >= 2x",
    hintEn: "Enable scaling & require >= 2 replicas to pass",
    hintVi: "Bật cho phép Scale & yêu cầu >= 2 replica",
    accent: "sky",
  },
  {
    id: "author-cpu-target",
    labelEn: "CPU 25%",
    labelVi: "Mục tiêu bóp CPU",
    hintEn: "Mark target for 25% CPU throttling drill",
    hintVi: "Đặt mục tiêu bóp CPU xuống 25%",
    accent: "violet",
  },
];

export interface StaticBlastRadius {
  target: string;
  upstreamImpacted: string[];
  impactedEdgeKeys: Set<string>;
  /** Non-verified edges intentionally excluded from the traversal (full graph display is unaffected). */
  excludedEdgeCount: number;
}

export interface MultiTargetBlastRadius {
  targets: string[];
  directImpacted: string[];
  indirectImpacted: string[];
  upstreamImpacted: string[];
  hopByService: Record<string, number>;
  impactedEdgeKeys: Set<string>;
  /** Non-verified edges intentionally excluded from the traversal (full graph display is unaffected). */
  excludedEdgeCount: number;
}

/**
 * Multi-source Reverse BFS on directed service edges (caller `from` depends on callee `to`).
 * Computes shortest hop distance from ANY fault target so Hop 1 (direct callers) and Hop 2+ (cascading callers) stay distinct.
 */
export function computeMultiTargetBlastRadius(
  targets: readonly string[] | null | undefined,
  edges: ReadonlyArray<StaticStudioEdge>,
): MultiTargetBlastRadius {
  const { verified, excludedCount } = partitionStaticStudioEdges(edges);
  const cleanTargets = Array.from(
    new Set((targets ?? []).map((t) => t.trim()).filter(Boolean)),
  );
  if (cleanTargets.length === 0) {
    return {
      targets: [],
      directImpacted: [],
      indirectImpacted: [],
      upstreamImpacted: [],
      hopByService: {},
      impactedEdgeKeys: new Set(),
      excludedEdgeCount: excludedCount,
    };
  }
  const reverseAdj = new Map<string, string[]>();
  for (const edge of verified) {
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    const callers = reverseAdj.get(edge.to) ?? [];
    if (!callers.includes(edge.from)) callers.push(edge.from);
    reverseAdj.set(edge.to, callers);
  }
  const targetSet = new Set(cleanTargets);
  const hopMap = new Map<string, number>();
  const impactedEdgeKeys = new Set<string>();
  const queue: Array<{ node: string; hop: number }> = [];
  for (const t of cleanTargets) {
    hopMap.set(t, 0);
    queue.push({ node: t, hop: 0 });
  }
  let head = 0;
  while (head < queue.length) {
    const { node, hop } = queue[head++]!;
    const callers = (reverseAdj.get(node) ?? []).slice().sort();
    for (const caller of callers) {
      impactedEdgeKeys.add(`${caller}->${node}`);
      const nextHop = hop + 1;
      if (!hopMap.has(caller)) {
        hopMap.set(caller, nextHop);
        queue.push({ node: caller, hop: nextHop });
      }
    }
  }
  const directImpacted: string[] = [];
  const indirectImpacted: string[] = [];
  const hopByService: Record<string, number> = {};
  for (const [svc, hop] of hopMap.entries()) {
    if (targetSet.has(svc) || hop <= 0) continue;
    hopByService[svc] = hop;
    if (hop === 1) directImpacted.push(svc);
    else indirectImpacted.push(svc);
  }
  directImpacted.sort();
  indirectImpacted.sort();
  const upstreamImpacted = [...directImpacted, ...indirectImpacted].sort();
  return {
    targets: cleanTargets,
    directImpacted,
    indirectImpacted,
    upstreamImpacted,
    hopByService,
    impactedEdgeKeys,
    excludedEdgeCount: excludedCount,
  };
}


export type StaticEdgeVisualKind = "verified" | "config" | "runtime" | "unverified" | "ai";

export type StaticEdgeProvenance = {
  protocol?: string | null | undefined;
  originLayer?: string | null | undefined;
  resolutionStatus?: string | null | undefined;
  uncertain?: boolean | null | undefined;
  evidenceBasis?: string | null | undefined;
  serverMatch?: string | null | undefined;
};

/** A service edge carrying optional provenance. Plain {from,to} edges remain backward-compatible and count as verified. */
export type StaticStudioEdge = { from: string; to: string } & StaticEdgeProvenance;

const STATIC_CONFIG_RELATIONS = new Set([
  "DECLARED_COMPOSE",
  "DECLARED_LINK",
  "STARTUP_DEPENDENCY",
  "DEPLOYMENT",
  "CONFIG",
  "CONFIGURED_ENDPOINT",
  "GATEWAY_ROUTE",
  "DATABASE_ACCESS",
  "MESSAGE_PUBLISH",
  "MESSAGE_SUBSCRIBE",
]);

const STATIC_EDGE_PROVENANCE_FIELDS: ReadonlyArray<keyof StaticEdgeProvenance> = [
  "protocol",
  "originLayer",
  "resolutionStatus",
  "uncertain",
  "evidenceBasis",
  "serverMatch",
];

/**
 * Classify a Studio static edge so gray dashed lines are not treated as one homogeneous proof.
 * AI-inferred C4 relations, unresolved/ambiguous evidence, runtime-verified pairs and deployment/config
 * relations must remain distinguishable from plain static code evidence.
 */
export function classifyStaticStudioEdge(edge: StaticEdgeProvenance): StaticEdgeVisualKind {
  const origin = String(edge.originLayer ?? "").toUpperCase();
  if (origin.includes("RUNTIME")) return "runtime";
  if (String(edge.evidenceBasis ?? "").toUpperCase().includes("AI_C4_SKILL")) return "ai";
  const resolution = String(edge.resolutionStatus ?? "").trim().toUpperCase();
  const serverMatch = String(edge.serverMatch ?? "").trim().toUpperCase();
  const unresolved = edge.uncertain === true || (resolution !== "" && resolution !== "RESOLVED") || (serverMatch !== "" && serverMatch !== "MATCHED_METHOD_PATH");
  if (unresolved) return "unverified";
  const relation = String(edge.protocol ?? "").toUpperCase();
  if (origin === "DEPLOYMENT" || origin === "CONFIG" || [...STATIC_CONFIG_RELATIONS].some((token) => relation.includes(token))) {
    return "config";
  }
  return "verified";
}

/** Only "verified" (resolved static code evidence) may drive blast radius, endpoint suggestions and auto-cover. */
export function isVerifiedStaticStudioEdge(edge: StaticEdgeProvenance): boolean {
  return classifyStaticStudioEdge(edge) === "verified";
}

/** Splits edges into the only set trusted for authoring recommendations vs. the non-verified set kept for display. */
export function partitionStaticStudioEdges<T extends StaticStudioEdge>(
  edges: readonly T[],
): { verified: T[]; excluded: T[]; excludedCount: number } {
  const verified: T[] = [];
  const excluded: T[] = [];
  for (const edge of edges) {
    if (isVerifiedStaticStudioEdge(edge)) verified.push(edge);
    else excluded.push(edge);
  }
  return { verified, excluded, excludedCount: excluded.length };
}

/**
 * Conservatively merges duplicate provenance for the same service pair.
 * If ANY observation is AI/config/runtime/unverified, the merged edge is not treated as verified.
 */
export function mergeStaticStudioEdgeProvenance<T extends StaticStudioEdge>(
  existing: T,
  incoming: StaticEdgeProvenance,
): T {
  const existingKind = classifyStaticStudioEdge(existing);
  const incomingKind = classifyStaticStudioEdge(incoming);
  if (existingKind === "verified" && incomingKind === "verified") return existing;
  const merged: StaticStudioEdge = { ...existing };
  if (existingKind === "verified") {
    for (const field of STATIC_EDGE_PROVENANCE_FIELDS) {
      const value = incoming[field];
      if (value !== null && value !== undefined) (merged as Record<string, unknown>)[field] = value;
    }
    merged.uncertain = true;
    return merged as T;
  }
  for (const field of STATIC_EDGE_PROVENANCE_FIELDS) {
    const value = incoming[field];
    if (value !== null && value !== undefined && (merged[field] === null || merged[field] === undefined)) {
      (merged as Record<string, unknown>)[field] = value;
    }
  }
  if (incomingKind === "runtime") {
    if (incoming.originLayer) merged.originLayer = incoming.originLayer;
  } else if (incomingKind === "ai") {
    merged.evidenceBasis = incoming.evidenceBasis ?? "AI_C4_SKILL";
  } else if (incomingKind === "unverified") {
    merged.uncertain = true;
    if (incoming.resolutionStatus) merged.resolutionStatus = incoming.resolutionStatus;
    if (incoming.serverMatch) merged.serverMatch = incoming.serverMatch;
  }
  // Existing non-verified evidence always wins: incoming only fills missing descriptive fields above.
  return merged as T;
}

/**
 * Static Reverse BFS on directed service edges (caller "from" depends on callee "to").
 * Only provenance kind === "verified" edges are traversed. AI-inferred, unverified/ambiguous,
 * config/deploy and runtime edges never expand the blast radius. Plain legacy {from,to} edges
 * (no provenance fields) retain their previous verified behavior.
 */
export function computeStaticBlastRadius(
  target: string | null | undefined,
  edges: ReadonlyArray<StaticStudioEdge>,
): StaticBlastRadius {
  const { verified, excludedCount } = partitionStaticStudioEdges(edges);
  const cleanTarget = (target ?? "").trim();
  if (!cleanTarget) {
    return { target: "", upstreamImpacted: [], impactedEdgeKeys: new Set(), excludedEdgeCount: excludedCount };
  }
  const reverseAdj = new Map<string, string[]>();
  for (const edge of verified) {
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    const callers = reverseAdj.get(edge.to) ?? [];
    if (!callers.includes(edge.from)) callers.push(edge.from);
    reverseAdj.set(edge.to, callers);
  }
  const visited = new Set<string>([cleanTarget]);
  const upstream: string[] = [];
  const impactedEdgeKeys = new Set<string>();
  const queue: string[] = [cleanTarget];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    const callers = (reverseAdj.get(current) ?? []).slice().sort();
    for (const caller of callers) {
      impactedEdgeKeys.add(caller + "->" + current);
      if (!visited.has(caller)) {
        visited.add(caller);
        upstream.push(caller);
        queue.push(caller);
      }
    }
  }
  return { target: cleanTarget, upstreamImpacted: upstream, impactedEdgeKeys, excludedEdgeCount: excludedCount };
}

/**
 * Resolves static architecture model edges (element IDs) onto Compose service names
 * using the same mapping hierarchy as StudioObservability so Reverse BFS matches the 3D stage.
 */
export function resolveModelServiceEdges(
  model:
    | {
        elements: ReadonlyArray<{ id: string; name: string; parentId?: string | null | undefined }>;
        edges: ReadonlyArray<{
          from: string;
          to: string;
          originLayer?: string | null | undefined;
          resolutionStatus?: string | null | undefined;
          uncertain?: boolean | null | undefined;
          protocol?: string | null | undefined;
          properties?: Record<string, unknown> | null | undefined;
        }>;
      }
    | null
    | undefined,
  serviceMappings: Readonly<Record<string, string>> | null | undefined,
  services: readonly string[],
): StaticStudioEdge[] {
  if (!model?.edges?.length) return [];
  const serviceByElementId = new Map<string, string>();
  for (const [svc, id] of Object.entries(serviceMappings ?? {})) {
    if (id) serviceByElementId.set(id, svc);
  }
  const serviceByLowerName = new Map(services.map((svc) => [svc.toLowerCase(), svc] as const));
  const elementsById = new Map(model.elements.map((el) => [el.id, el] as const));
  const resolveService = (elementId: string): string | undefined => {
    const direct = serviceByElementId.get(elementId);
    if (direct) return direct;
    let cur = elementsById.get(elementId);
    const visited = new Set<string>();
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      const mapped = serviceByElementId.get(cur.id);
      if (mapped) return mapped;
      const byName = serviceByLowerName.get(cur.name.toLowerCase());
      if (byName) return byName;
      cur = cur.parentId ? elementsById.get(cur.parentId) : undefined;
    }
    return undefined;
  };
  const toProvenance = (
    edge: {
      originLayer?: string | null | undefined;
      resolutionStatus?: string | null | undefined;
      uncertain?: boolean | null | undefined;
      protocol?: string | null | undefined;
    },
    props: Record<string, unknown>,
  ): StaticEdgeProvenance => {
    const out: StaticEdgeProvenance = {};
    if (edge.originLayer != null) out.originLayer = edge.originLayer;
    if (edge.resolutionStatus != null) out.resolutionStatus = edge.resolutionStatus;
    if (edge.uncertain != null) out.uncertain = edge.uncertain;
    if (edge.protocol != null) out.protocol = edge.protocol;
    if (typeof props["evidenceBasis"] === "string") out.evidenceBasis = props["evidenceBasis"];
    if (typeof props["serverMatch"] === "string") out.serverMatch = props["serverMatch"];
    if (props["uncertain"] === true) out.uncertain = true;
    return out;
  };
  const resolvedByKey = new Map<string, StaticStudioEdge>();
  for (const edge of model.edges) {
    const from = resolveService(edge.from);
    const to = resolveService(edge.to);
    if (!from || !to || from === to) continue;
    const key = from + "->" + to;
    const props = (edge.properties ?? {}) as Record<string, unknown>;
    const provenance = toProvenance(edge, props);
    const existing = resolvedByKey.get(key);
    if (existing) {
      // Conservatively merge duplicates: ANY AI/unverified/config/runtime observation prevents this pair
      // from being trusted by blast/cover recommendations. Display classification reflects that too.
      resolvedByKey.set(key, mergeStaticStudioEdgeProvenance(existing, provenance));
      continue;
    }
    resolvedByKey.set(key, { from, to, ...provenance });
  }
  return [...resolvedByKey.values()];
}

export type EndpointOrigin = "repo" | "ai" | "manual" | "fallback";

export interface EndpointOption {
  path: string;
  label: string;
  service?: string | undefined;
  /** True only when path/method matched scanned repo detectedEndpoints. */
  verified?: boolean | undefined;
  /** Where this suggestion came from. Older callers without origin fall back to verified/path inference. */
  origin?: EndpointOrigin | undefined;
}

export const ENDPOINT_ORIGIN_LABELS: Record<EndpointOrigin, { en: string; vi: string }> = {
  repo: { en: "Repo-scanned", vi: "Đã quét repo" },
  ai: { en: "AI-assisted", vi: "AI gợi ý" },
  manual: { en: "Manual", vi: "Người dùng nhập" },
  fallback: { en: "Fallback", vi: "Mặc định" },
};

export type DetectedEndpointLike = {
  method?: string | null | undefined;
  path?: string | null | undefined;
  service?: string | null | undefined;
  source?: string | null | undefined;
  expectedStatus?: number | null | undefined;
};

export type ScenarioStepLike = {
  service?: string | null | undefined;
  method?: string | null | undefined;
  path?: string | null | undefined;
  status?: string | number | null | undefined;
  expectedStatus?: number | null | undefined;
  source?: string | null | undefined;
  rationale?: string | null | undefined;
  bodyReference?: string | null | undefined;
  allowClientError?: boolean | null | undefined;
};

/** Infers an origin for legacy EndpointOption values created before origin existed. */
export function endpointOriginOf(
  option: Pick<EndpointOption, "origin" | "verified" | "path">,
): EndpointOrigin {
  if (option.origin) return option.origin;
  if (option.verified === true) return "repo";
  const clean = String(option.path ?? "").trim().split("?")[0]?.replace(/\/+$/, "") || "/";
  return clean === "/health" ? "fallback" : "manual";
}

function normalizedHttpMethod(method: unknown): string {
  return String(method ?? "GET").trim().toUpperCase() || "GET";
}

function cleanEndpointPath(path: unknown): string {
  const raw = String(path ?? "").trim().split("?")[0] ?? "";
  if (!raw.startsWith("/")) return raw;
  const trimmed = raw.replace(/\/+$/, "");
  return trimmed || "/";
}

function isPathParamSegment(segment: string): boolean {
  return /^\{\{[^{}]+\}\}$/.test(segment) || /^\{[^{}]+\}$/.test(segment) || /^:[A-Za-z_][A-Za-z0-9_]*$/.test(segment);
}

/** Compares method+path shape: literal segments equal; either side may be a {param}/{{V0}}/:param placeholder. */
export function endpointPathMatches(leftPath: unknown, rightPath: unknown): boolean {
  const left = cleanEndpointPath(leftPath);
  const right = cleanEndpointPath(rightPath);
  if (!left || !right) return false;
  if (left === right) return true;
  if (!left.startsWith("/") || !right.startsWith("/")) return false;
  const leftSegs = left.split("/").slice(1);
  const rightSegs = right.split("/").slice(1);
  if (leftSegs.length !== rightSegs.length) return false;
  return leftSegs.every((seg, idx) => {
    const other = rightSegs[idx]!;
    return seg === other || isPathParamSegment(seg) || isPathParamSegment(other);
  });
}

export function findMatchingDetectedEndpoint(
  step: { method?: unknown; path?: unknown },
  detected: readonly DetectedEndpointLike[] | null | undefined,
): DetectedEndpointLike | null {
  if (!Array.isArray(detected) || detected.length === 0) return null;
  const method = normalizedHttpMethod(step.method);
  for (const candidate of detected) {
    if (!candidate || typeof candidate !== "object") continue;
    if (normalizedHttpMethod(candidate.method) !== method) continue;
    if (endpointPathMatches(step.path, candidate.path)) return candidate;
  }
  return null;
}

export type ScenarioGroundingSummary = {
  rejectedStepCount: number;
  summary: string;
  hadGroundingNotice: boolean;
};

/**
 * Backend RuntimePlanningService currently only exposes grounding rejects as a suffix on summary:
 * "[Grounding check rejected N unverified AI step(s) with routes not found in repository endpoints.]".
 * Parse that exact evidence without inventing adjusted-step counts (no structured field exists yet).
 */
export function parseScenarioGroundingSummary(rawSummary: string | null | undefined): ScenarioGroundingSummary {
  const raw = String(rawSummary ?? "");
  const notice = /\[\s*Grounding check rejected\s+(\d+)\s+unverified AI step\(s\)[^\]]*\]/i.exec(raw);
  if (!notice) return { rejectedStepCount: 0, summary: raw, hadGroundingNotice: false };
  const rejectedStepCount = Number.parseInt(notice[1] ?? "0", 10);
  const cleaned = raw.replace(notice[0], " ").replace(/\s+/g, " ").trim();
  return {
    rejectedStepCount: Number.isFinite(rejectedStepCount) ? rejectedStepCount : 0,
    summary: cleaned || raw,
    hadGroundingNotice: true,
  };
}

export type ScenarioGroundingResolution = ScenarioGroundingSummary & {
  rejectedRoutes: string[];
  /** Backend-adjusted steps (route corrected to a verified endpoint during grounding); 0 when absent/invalid. */
  adjustedStepCount: number;
  /** True when counts/routes came from structured backend fields rather than summary parsing. */
  structured: boolean;
};

/** Normalize a backend adjusted-step count against the retained preview step total; null = show nothing. */
export function normalizedAdjustedStepCount(
  adjustedStepCount: unknown,
  totalSteps: unknown,
): { adjusted: number; total: number } | null {
  const adjustedRaw = typeof adjustedStepCount === "number" && Number.isFinite(adjustedStepCount) ? Math.trunc(adjustedStepCount) : 0;
  const totalRaw = typeof totalSteps === "number" && Number.isFinite(totalSteps) ? Math.trunc(totalSteps) : 0;
  if (adjustedRaw <= 0 || totalRaw <= 0) return null;
  return { adjusted: Math.min(adjustedRaw, totalRaw), total: totalRaw };
}

/** Normalize structured rejected steps (strings or {method,path,service} objects) into display labels. */
export function normalizeRejectedStepRoutes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let label = "";
    if (typeof item === "string") {
      label = item.trim();
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const method = typeof rec["method"] === "string" ? rec["method"].trim().toUpperCase() : "";
      const path = typeof rec["path"] === "string" ? rec["path"].trim() : "";
      const service = typeof rec["service"] === "string" ? rec["service"].trim() : "";
      label = [method, path].filter(Boolean).join(" ");
      if (label && service) label += " [" + service + "]";
      if (!label) label = path || service;
    }
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
      if (out.length >= 50) break;
    }
  }
  return out;
}

/**
 * Prefer structured backend grounding fields (rejectedStepCount/rejectedSteps) when present;
 * otherwise fall back to parsing the summary suffix. Never invents counts.
 */
export function resolveScenarioGroundingRejection(input: {
  rejectedStepCount?: unknown;
  rejectedSteps?: unknown;
  adjustedStepCount?: unknown;
  summary?: string | null;
}): ScenarioGroundingResolution {
  const parsed = parseScenarioGroundingSummary(input?.summary);
  const adjustedStepCount =
    typeof input?.adjustedStepCount === "number" && Number.isFinite(input.adjustedStepCount) && input.adjustedStepCount >= 0
      ? Math.trunc(input.adjustedStepCount)
      : 0;
  const routes = normalizeRejectedStepRoutes(input?.rejectedSteps);
  const rawCount = input?.rejectedStepCount;
  const structuredCount =
    typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount >= 0 ? Math.trunc(rawCount) : null;
  if (structuredCount !== null || routes.length > 0) {
    const rejectedStepCount = structuredCount ?? routes.length;
    return {
      rejectedStepCount,
      summary: parsed.summary,
      hadGroundingNotice: rejectedStepCount > 0,
      rejectedRoutes: routes,
      adjustedStepCount,
      structured: true,
    };
  }
  return { ...parsed, rejectedRoutes: [], adjustedStepCount, structured: false };
}

function scenarioStepSourceOrigin(source: string | null | undefined): EndpointOrigin {
  const lower = String(source ?? "").toLowerCase();
  if (/(?:user|manual|custom|saved scenario|user defined|user edited)/.test(lower)) return "manual";
  return "ai";
}

const LEGACY_PLACEHOLDER_PATHS = new Set(["", "/", "/health", "/api/gateway/orders", "/orders"]);

function scoreEndpointPath(path: string, service?: string): number {
  const lower = path.toLowerCase();
  let score = 0;
  if (service && /gateway|edge|proxy|bff/.test(service.toLowerCase())) score += 40;
  if (lower.includes("live-flow") || lower.includes("checkout") || lower.includes("end-to-end")) {
    score += 65;
  } else if (lower.includes("storefront") || lower.includes("overview")) {
    score += 40;
  }
  if (lower.includes("graphql")) score -= 15;
  if (lower.includes("/api/") && !lower.includes("{")) score += 25;
  if (lower.includes("order")) score += 15;
  if (lower === "/" || lower === "/health" || lower === "/version" || lower.includes("actuator")) {
    score -= 30;
  }
  if (lower.includes("{") || lower.includes(":")) score -= 20;
  return score;
}

/**
 * Extracts real GET baseline endpoints from runtimeConfiguration.profile
 * (studio-preset scenario steps + ComposePreflight detectedEndpoints) so lecturers pick real paths instead of typing /.
 * Each option records its origin. Only a path that matches discovered detectedEndpoints is repo-verified;
 * scenario-generated and manual paths stay visibly unverified.
 */
export function extractRepoEndpointOptions(
  profile: Record<string, unknown> | null | undefined,
  currentPath?: string | null,
): EndpointOption[] {
  const candidates = new Map<string, EndpointOption & { score: number }>();
  const add = (
    rawPath: unknown,
    service?: string,
    bonus = 0,
    verified = false,
    origin: EndpointOrigin = "manual",
  ) => {
    if (typeof rawPath !== "string") return;
    const cleaned = rawPath.trim();
    if (!cleaned.startsWith("/") || cleaned.length > 200) return;
    if (cleaned.includes("{") || cleaned.includes("*")) return;
    const existing = candidates.get(cleaned);
    const score = scoreEndpointPath(cleaned, service) + bonus;
    const nextVerified = Boolean(verified || existing?.verified === true);
    let nextOrigin: EndpointOrigin;
    if (nextVerified) nextOrigin = "repo";
    else if (existing?.origin && existing.origin !== "fallback") nextOrigin = existing.origin;
    else nextOrigin = origin;
    if (cleaned === "/health" && !nextVerified) nextOrigin = "fallback";
    const finalService = service ?? existing?.service;
    const label = finalService ? "GET " + cleaned + " (" + finalService + ")" : "GET " + cleaned;
    const shouldReplace = !existing || score > existing.score || (nextVerified && existing?.verified !== true);
    if (shouldReplace) {
      candidates.set(cleaned, {
        path: cleaned,
        service: finalService,
        label,
        score: existing ? Math.max(score, existing.score) : score,
        verified: nextVerified,
        origin: nextOrigin,
      });
    } else if (existing) {
      existing.verified = nextVerified;
      existing.origin = nextOrigin;
      if (!existing.service && finalService) existing.service = finalService;
      existing.label = label;
    }
  };

  const detectedRoutes: DetectedEndpointLike[] = [];
  if (profile && typeof profile === "object") {
    const isFaultOrSimPath = (raw: unknown): boolean =>
      typeof raw === "string" && /(?:^|[/-])(sim|chaos|fault|fail(?:ed|ure)?|boom)(?:$|[/-])/i.test(raw);
    const isGatewayName = (svc?: string): boolean =>
      Boolean(svc && /gateway|edge|proxy|bff/i.test(svc.toLowerCase()));
    const detected = profile["detectedEndpoints"];
    if (Array.isArray(detected)) {
      for (const ep of detected) {
        if (!ep || typeof ep !== "object") continue;
        const rec = ep as Record<string, unknown>;
        if (typeof rec["path"] !== "string") continue;
        detectedRoutes.push({
          method: normalizedHttpMethod(rec["method"]),
          path: rec["path"] as string,
          service: typeof rec["service"] === "string" ? rec["service"] : undefined,
          source: typeof rec["source"] === "string" ? rec["source"] : undefined,
          expectedStatus: typeof rec["expectedStatus"] === "number" ? rec["expectedStatus"] : null,
        });
      }
    }
    const hasGatewayDetected = detectedRoutes.some((ep) => {
      if (ep.method !== "GET" && ep.method !== "HEAD") return false;
      const p = typeof ep.path === "string" ? ep.path.trim() : "";
      if (!p.startsWith("/") || p === "/" || p === "/health" || p.includes("{") || p.includes("*") || isFaultOrSimPath(p)) {
        return false;
      }
      return isGatewayName(typeof ep.service === "string" ? ep.service : undefined);
    });
    const scenario = profile["scenario"];
    if (scenario && typeof scenario === "object") {
      const steps = (scenario as Record<string, unknown>)["steps"];
      if (Array.isArray(steps)) {
        for (const step of steps) {
          if (!step || typeof step !== "object") continue;
          const rec = step as Record<string, unknown>;
          const method = normalizedHttpMethod(rec["method"]);
          if (method !== "GET" && method !== "HEAD") continue;
          if (isFaultOrSimPath(rec["path"])) continue;
          const svc = typeof rec["service"] === "string" ? rec["service"] : undefined;
          if (hasGatewayDetected && svc && !isGatewayName(svc)) continue;
          const rawPath = typeof rec["path"] === "string" ? rec["path"] : "";
          const matched = findMatchingDetectedEndpoint({ method, path: rawPath }, detectedRoutes);
          const stepOrigin = scenarioStepSourceOrigin(typeof rec["source"] === "string" ? rec["source"] : undefined);
          add(rawPath, svc, 60, Boolean(matched), matched ? "repo" : stepOrigin);
        }
      }
    }
    if (Array.isArray(detected)) {
      for (const ep of detected) {
        if (!ep || typeof ep !== "object") continue;
        const rec = ep as Record<string, unknown>;
        const method = normalizedHttpMethod(rec["method"]);
        if (method !== "GET" && method !== "HEAD") continue;
        const rawPath = rec["path"];
        if (typeof rawPath !== "string" || isFaultOrSimPath(rawPath)) continue;
        const svc = typeof rec["service"] === "string" ? rec["service"] : undefined;
        if (hasGatewayDetected && svc && !isGatewayName(svc)) continue;
        add(rawPath, svc, isGatewayName(svc) ? 20 : 10, true, "repo");
      }
    }
  }

  if (currentPath && currentPath.trim().startsWith("/") && currentPath.trim() !== "/") {
    const currentMatched = findMatchingDetectedEndpoint({ method: "GET", path: currentPath.trim() }, detectedRoutes);
    add(currentPath, currentMatched?.service ?? undefined, 5, Boolean(currentMatched), currentMatched ? "repo" : "manual");
  }
  add("/health", undefined, -40, false, "fallback");

  return [...candidates.values()]
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 12)
    .map(({ path, label, service, verified, origin }) => ({
      path,
      label,
      ...(service ? { service } : {}),
      ...(verified ? { verified: true } : {}),
      origin: endpointOriginOf({ path, verified, origin }),
    }));
}

export type ScenarioStepOrigin = "repo" | "ai" | "manual" | "static";

export type ScenarioStepTrust = {
  verified: boolean;
  origin: ScenarioStepOrigin;
  reason: "matched_repo" | "method_mismatch" | "not_in_repo" | "no_repo_endpoints" | "missing_path";
  matchedEndpoint: DetectedEndpointLike | null;
  messageEn: string;
  messageVi: string;
};

function scenarioStepSourceKind(step: ScenarioStepLike): ScenarioStepOrigin {
  const source = String(step.source ?? "").toLowerCase();
  if (/(?:user|manual|custom|user defined|user edited)/.test(source)) return "manual";
  if (/\bai\b|ai\s*\+|generated|saved scenario/.test(source)) return "ai";
  return "static";
}

/**
 * Per-step authoring trust: a step is repo-verified only when its method and path shape match a scanned
 * detectedEndpoint. Manual/AI/static steps that do not match remain unverified (never guessed).
 */
export function classifyScenarioStepTrust(
  step: ScenarioStepLike,
  detectedEndpoints: readonly DetectedEndpointLike[] | null | undefined,
): ScenarioStepTrust {
  const sourceOrigin = scenarioStepSourceKind(step);
  const rawPath = String(step.path ?? "").trim();
  if (!rawPath || !rawPath.startsWith("/")) {
    return {
      verified: false,
      origin: sourceOrigin,
      reason: "missing_path",
      matchedEndpoint: null,
      messageEn: "Path is empty or invalid.",
      messageVi: "Đường dẫn trống hoặc không hợp lệ.",
    };
  }
  const detected = Array.isArray(detectedEndpoints) ? detectedEndpoints : [];
  const method = normalizedHttpMethod(step.method);
  const matched = findMatchingDetectedEndpoint({ method, path: rawPath }, detected);
  if (matched) {
    return {
      verified: true,
      origin: "repo",
      reason: "matched_repo",
      matchedEndpoint: matched,
      messageEn: "Matches a scanned repository endpoint.",
      messageVi: "Khớp endpoint đã quét từ repo.",
    };
  }
  const samePathOtherMethod = detected.some(
    (candidate) => candidate && typeof candidate === "object" && endpointPathMatches(rawPath, candidate.path),
  );
  if (samePathOtherMethod) {
    return {
      verified: false,
      origin: sourceOrigin,
      reason: "method_mismatch",
      matchedEndpoint: null,
      messageEn: "Path exists in the repo scan, but not for " + method + " — check the method/path.",
      messageVi: "Đường dẫn có trong repo nhưng không hỗ trợ " + method + " — kiểm tra lại method/đường dẫn.",
    };
  }
  if (detected.length === 0) {
    return {
      verified: false,
      origin: sourceOrigin,
      reason: "no_repo_endpoints",
      matchedEndpoint: null,
      messageEn: "No repository endpoints were discovered, so this path is unverified.",
      messageVi: "Chưa quét được endpoint nào từ repo nên đường dẫn này chưa được xác minh.",
    };
  }
  return {
    verified: false,
    origin: sourceOrigin,
    reason: "not_in_repo",
    matchedEndpoint: null,
    messageEn: "No scanned repository endpoint has this method and path shape — check before running.",
    messageVi: "Không có endpoint nào trong repo khớp method và dạng đường dẫn này — kiểm tra trước khi chạy.",
  };
}

export function summarizeScenarioTrust(
  steps: readonly ScenarioStepLike[],
  detectedEndpoints: readonly DetectedEndpointLike[] | null | undefined,
): {
  total: number;
  verifiedCount: number;
  unverifiedCount: number;
  items: ScenarioStepTrust[];
} {
  const items = steps.map((step) => classifyScenarioStepTrust(step, detectedEndpoints));
  const verifiedCount = items.filter((item) => item.verified).length;
  return {
    total: items.length,
    verifiedCount,
    unverifiedCount: items.length - verifiedCount,
    items,
  };
}

export type BaselineFailureCategory = "unverified_endpoint" | "service_error";

export type BaselineFailureGuidance = {
  category: BaselineFailureCategory;
  statusCode: number | null;
  endpointVerified: boolean | null;
  pathMatchedRepo: boolean;
  titleEn: string;
  titleVi: string;
  detailEn: string;
  detailVi: string;
};

/**
 * Classifies a failed baseline/probe step using available step status/failure text and endpoint trust metadata.
 * 404/405/501 on an unverified/not-in-repo path => endpoint mismatch guidance;
 * 5xx/timeouts/connection errors (or 404 on a repo-verified route) => service/infrastructure guidance.
 */
export function getBaselineFailureGuidance(input: {
  statusCode?: number | null | undefined;
  failureReason?: string | null | undefined;
  path?: string | null | undefined;
  method?: string | null | undefined;
  endpointOptions?: readonly EndpointOption[] | null | undefined;
  detectedEndpoints?: readonly DetectedEndpointLike[] | null | undefined;
}): BaselineFailureGuidance | null {
  const reason = String(input.failureReason ?? "");
  let status: number | null = typeof input.statusCode === "number" ? input.statusCode : null;
  if (status === null) {
    const explicit = /(?:http\s*|status(?:\s*code)?\s*[:=]?\s*|\b)([45]\d{2})\b/i.exec(reason);
    if (explicit?.[1]) status = Number.parseInt(explicit[1], 10);
  }
  const infraSignal = /(?:timeout|timed\s*out|connection\s*refused|econn\w*|enotfound|socket|dns|unreachable|no route to host|reset by peer|network error)/i.test(reason);
  const isRouteMismatchStatus = status === 404 || status === 405 || status === 501;
  const isServiceStatus = status !== null && status >= 500;
  if (!isRouteMismatchStatus && !isServiceStatus && !infraSignal) return null;

  const rawPath = String(input.path ?? "").trim();
  let endpointVerified: boolean | null = null;
  let pathMatchedRepo = false;
  const method = normalizedHttpMethod(input.method);
  if (rawPath) {
    const options = Array.isArray(input.endpointOptions) ? input.endpointOptions : [];
    if (options.length > 0) {
      const option = options.find((candidate) => {
        if (!candidate || typeof candidate !== "object") return false;
        const optMethod = normalizedHttpMethod((candidate as { method?: unknown }).method ?? method);
        return optMethod === method && endpointPathMatches(candidate.path, rawPath);
      });
      endpointVerified = option ? option.verified === true : false;
      pathMatchedRepo = Boolean(option?.verified);
    }
    if (endpointVerified !== true && Array.isArray(input.detectedEndpoints) && input.detectedEndpoints.length > 0) {
      if (findMatchingDetectedEndpoint({ method, path: rawPath }, input.detectedEndpoints)) {
        endpointVerified = true;
        pathMatchedRepo = true;
      } else if (endpointVerified === null) {
        endpointVerified = false;
      }
    }
  }

  if (isRouteMismatchStatus && endpointVerified !== true) {
    return {
      category: "unverified_endpoint",
      statusCode: status,
      endpointVerified,
      pathMatchedRepo,
      titleEn: "Endpoint not confirmed in repository — check the route",
      titleVi: "Endpoint chưa được xác nhận / không khớp repo — kiểm tra lại đường dẫn",
      detailEn: "HTTP " + status + " on " + (rawPath || "the probe path") + " while this route is not repo-verified. Check method/path and scanned endpoints before blaming the service.",
      detailVi: "HTTP " + status + " trên " + (rawPath || "đường dẫn probe") + " nhưng route này chưa được xác minh từ repo. Hãy kiểm tra method/đường dẫn và endpoint đã quét trước khi kết luận service lỗi.",
    };
  }
  if (isRouteMismatchStatus) {
    return {
      category: "service_error",
      statusCode: status,
      endpointVerified,
      pathMatchedRepo,
      titleEn: "Scanned endpoint returned HTTP " + status + " — check service/deployment",
      titleVi: "Endpoint đã quét trả HTTP " + status + " — kiểm tra service/triển khai",
      detailEn: "The route matches a scanned repository endpoint, so check whether the service is running, deployed at the expected port/prefix, and routing is ready.",
      detailVi: "Đường dẫn khớp endpoint đã quét từ repo; hãy kiểm tra service đang chạy, đúng port/prefix triển khai và route đã sẵn sàng chưa.",
    };
  }
  return {
    category: "service_error",
    statusCode: status,
    endpointVerified,
    pathMatchedRepo,
    titleEn: "Service or infrastructure error",
    titleVi: "Service lỗi / hạ tầng",
    detailEn: (status !== null ? "Baseline probe got HTTP " + status + ". " : "") + "Check service health, startup logs, readiness, timeouts and network connectivity.",
    detailVi: (status !== null ? "Probe baseline nhận HTTP " + status + ". " : "") + "Hãy kiểm tra sức khỏe service, log khởi động, readiness, timeout và kết nối mạng.",
  };
}

export interface SmartEndpointPick {
  path: string;
  service?: string | undefined;
  /** True when the saved path was stale/unverified and replaced by a real scanned route. */
  autoUpgraded: boolean;
  /** True when currentPath is not among the repo's scanned endpoints (e.g., stale `/api/gateway/orders`). */
  isCurrentStale: boolean;
  /** Highest-ranked real endpoint scanned from the repo, even if user kept a custom path. */
  recommendedPath: string;
  recommendedService?: string | undefined;
  reasonEn: string;
  reasonVi: string;
}

function targetDomainTokens(service: string): string[] {
  const tokens = service
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !["service", "svc", "api", "app", "worker", "server"].includes(tok));
  const expanded = new Set(tokens);
  if (expanded.has("catalog")) expanded.add("product");
  if (expanded.has("payment") || expanded.has("billing")) {
    expanded.add("order");
    expanded.add("checkout");
  }
  if (expanded.has("notification")) expanded.add("event");
  return Array.from(expanded);
}

/**
 * Graph-aware smart endpoint selector: uses Reverse BFS on static service edges + AST-scanned
 * repo routes to pick a verified upstream gateway/entry GET endpoint that exercises `targetService`.
 */
export function smartPickBaselineEndpoint(params: {
  endpointOptions: readonly EndpointOption[];
  currentPath?: string | null | undefined;
  targetService?: string | null | undefined;
  edges?: ReadonlyArray<StaticStudioEdge> | undefined;
  forceRecommend?: boolean | undefined;
}): SmartEndpointPick {
  const { endpointOptions, currentPath, targetService, edges = [], forceRecommend = false } = params;
  const cleanedCurrent = currentPath?.trim() ?? "";
  // Never recommend AI-assisted/manual/fallback paths as if they were repository-confirmed.
  const verifiedOptions = endpointOptions.filter((ep) => ep.verified === true);
  const pool = verifiedOptions;

  if (pool.length === 0) {
    const keepCustom = cleanedCurrent && cleanedCurrent !== "/" && cleanedCurrent !== "/health";
    const fallback = keepCustom ? cleanedCurrent : "/health";
    return {
      path: fallback,
      autoUpgraded: false,
      isCurrentStale: false,
      recommendedPath: "/health",
      reasonEn: keepCustom
        ? "No repo-verified GET routes were scanned yet; keeping your unverified custom path. Review it before running."
        : "Default health check (no repo-verified GET routes scanned yet).",
      reasonVi: keepCustom
        ? "Chưa quét được route GET nào được repo xác minh; giữ đường dẫn tùy chỉnh chưa xác minh của bạn. Hãy kiểm tra trước khi chạy."
        : "Dùng mặc định /health (chưa quét được route GET nào được repo xác minh).",
    };
  }

  const blast = targetService ? computeStaticBlastRadius(targetService, edges) : null;
  const upstreamSet = new Set(blast?.upstreamImpacted ?? []);
  const domainTokens = targetService ? targetDomainTokens(targetService) : [];

  const ranked = pool
    .map((ep, idx) => {
      let score = scoreEndpointPath(ep.path, ep.service);
      const lowerPath = ep.path.toLowerCase();
      const epSvc = ep.service ?? "";
      const isGateway = /gateway|edge|proxy|bff/i.test(epSvc);
      const isUpstreamEntry = Boolean(epSvc && upstreamSet.has(epSvc));

      if (targetService) {
        if (isUpstreamEntry && isGateway) score += 55;
        else if (isUpstreamEntry) score += 35;
        else if (epSvc === targetService && upstreamSet.size === 0) score += 30;
        else if (isGateway && upstreamSet.size === 0) score += 20;

        if (lowerPath.includes("live-flow") || lowerPath.includes("checkout")) {
          score += 35;
        } else if (domainTokens.some((tok) => lowerPath.includes(tok))) {
          score += 22;
        }
      }
      return { ep, score, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  const best = ranked[0]!.ep;
  const verifiedPathSet = new Set(verifiedOptions.map((ep) => ep.path));
  const isCurrentVerified = Boolean(cleanedCurrent && verifiedPathSet.has(cleanedCurrent));
  const isCurrentLegacy = LEGACY_PLACEHOLDER_PATHS.has(cleanedCurrent);
  const isCurrentStale =
    verifiedOptions.length > 0 && (!cleanedCurrent || (!isCurrentVerified && isCurrentLegacy));
  const shouldUseBest =
    forceRecommend ||
    isCurrentStale ||
    !cleanedCurrent ||
    cleanedCurrent === "/" ||
    (cleanedCurrent === "/health" && verifiedOptions.length > 0);

  const chosenPath = shouldUseBest ? best.path : cleanedCurrent;
  const chosenOption = endpointOptions.find((ep) => ep.path === chosenPath);
  const chosenIsVerified = chosenOption?.verified === true;
  const reachesTargetViaUpstream = Boolean(
    targetService && chosenOption?.service && upstreamSet.has(chosenOption.service),
  );

  const reasonEn = !chosenIsVerified
    ? targetService
      ? `Keeping custom path (not repo-verified) for ${targetService}; review it before running.`
      : "Keeping your unverified custom path; review it before running."
    : targetService
      ? reachesTargetViaUpstream
        ? `Smart-picked upstream entry (${chosenOption?.service}) to trace impact into ${targetService}.`
        : `Smart-picked verified repository route for ${targetService}.`
      : "Smart-picked highest-coverage GET route scanned from repository.";
  const reasonVi = !chosenIsVerified
    ? targetService
      ? `Giữ đường dẫn tùy chỉnh (chưa được repo xác minh) cho ${targetService}; kiểm tra trước khi chạy.`
      : "Giữ đường dẫn tùy chỉnh chưa được xác minh; kiểm tra trước khi chạy."
    : targetService
      ? reachesTargetViaUpstream
        ? `Tự chọn cổng vào upstream (${chosenOption?.service}) để luồng trace đi xuyên qua ${targetService}.`
        : `Tự chọn route thật từ repo phù hợp cho ${targetService}.`
      : "Tự chọn route GET toàn luồng tốt nhất quét từ mã nguồn repo.";

  return {
    path: chosenPath,
    service: chosenOption?.service,
    autoUpgraded: shouldUseBest && chosenPath !== cleanedCurrent,
    isCurrentStale: verifiedOptions.length > 0 && Boolean(cleanedCurrent) && !isCurrentVerified,
    recommendedPath: best.path,
    recommendedService: best.service,
    reasonEn,
    reasonVi,
  };
}

export interface SmartEndpointCoverageResult {
  paths: string[];
  coveredServices: string[];
  uncoveredServices: string[];
  totalServices: number;
  coverageByPath: Record<string, string[]>;
  /** Non-verified edges were excluded from reachability; they never widen coverage or auto-cover. */
  excludedEdgeCount: number;
}

const GENERIC_ROUTE_SEGMENTS = new Set([
  "api",
  "v1",
  "v2",
  "v3",
  "live",
  "flow",
  "overview",
  "summary",
  "browse",
  "health",
  "status",
  "ready",
  "metrics",
  "get",
  "list",
  "all",
  "items",
  "sim",
  "simulation",
  "demo",
]);

function routeDomainTokens(path: string): string[] {
  const raw = path
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !GENERIC_ROUTE_SEGMENTS.has(tok));
  const expanded = new Set(raw);
  if (expanded.has("checkout")) {
    expanded.add("order");
    expanded.add("payment");
    expanded.add("cart");
  }
  if (expanded.has("storefront")) {
    expanded.add("catalog");
    expanded.add("cart");
    expanded.add("pricing");
    expanded.add("auth");
  }
  if (expanded.has("product") || expanded.has("products")) {
    expanded.add("catalog");
    expanded.add("inventory");
    expanded.add("pricing");
  }
  if (expanded.has("billing")) {
    expanded.add("payment");
    expanded.add("order");
  }
  if (expanded.has("orders")) expanded.add("order");
  if (expanded.has("users") || expanded.has("account")) expanded.add("auth");
  return Array.from(expanded);
}

function estimateEndpointReachableServices(
  ep: EndpointOption,
  allServices: readonly string[],
  adj: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const serviceSet = new Set(allServices);
  let entry = ep.service?.trim() ?? "";
  if (entry && !serviceSet.has(entry)) {
    const lower = entry.toLowerCase();
    entry = allServices.find((s) => s.toLowerCase() === lower) ?? entry;
  }
  if (!entry) {
    const tokens = routeDomainTokens(ep.path);
    entry =
      allServices.find((s) => {
        const sl = s.toLowerCase();
        return tokens.some((tok) => sl.includes(tok));
      }) ?? "";
  }
  if (!entry) return [];

  const visited = new Set<string>();
  if (serviceSet.has(entry)) visited.add(entry);
  const direct = Array.from(adj.get(entry) ?? []);
  const isGateway = /gateway|edge|proxy|bff/i.test(entry);
  let seeds: string[] = [];

  if (isGateway && direct.length > 0) {
    const tokens = routeDomainTokens(ep.path);
    const matchedDirect =
      tokens.length > 0
        ? direct.filter((child) => {
            const cl = child.toLowerCase();
            return tokens.some((tok) => cl.includes(tok));
          })
        : [];
    seeds = matchedDirect.length > 0 ? matchedDirect : direct;
  } else {
    seeds = [entry];
  }

  const queue: string[] = [];
  for (const seed of seeds) {
    if (!visited.has(seed)) {
      if (serviceSet.has(seed)) visited.add(seed);
      queue.push(seed);
    } else if (seed === entry) {
      queue.push(seed);
    }
  }
  const traversed = new Set<string>(queue);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (serviceSet.has(next)) visited.add(next);
      if (!traversed.has(next)) {
        traversed.add(next);
        queue.push(next);
      }
    }
  }
  return allServices.filter((s) => visited.has(s));
}

function buildForwardAdjacency(
  edges: ReadonlyArray<StaticStudioEdge>,
): { adj: Map<string, Set<string>>; excludedEdgeCount: number } {
  const { verified, excludedCount } = partitionStaticStudioEdges(edges);
  const adj = new Map<string, Set<string>>();
  for (const edge of verified) {
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    let list = adj.get(edge.from);
    if (!list) {
      list = new Set<string>();
      adj.set(edge.from, list);
    }
    list.add(edge.to);
  }
  return { adj, excludedEdgeCount: excludedCount };
}

/**
 * Evaluates which services in the topology are statically reachable by the currently selected probe endpoints.
 */
export function evaluateEndpointCoverage(params: {
  selectedPaths: readonly string[];
  endpointOptions: readonly EndpointOption[];
  services: readonly string[];
  edges?: ReadonlyArray<StaticStudioEdge> | undefined;
}): SmartEndpointCoverageResult {
  const { selectedPaths, endpointOptions, services, edges = [] } = params;
  const allServices = Array.from(new Set(services.filter(Boolean)));
  const { adj, excludedEdgeCount } = buildForwardAdjacency(edges);
  const byPath = new Map(endpointOptions.map((ep) => [ep.path, ep]));
  const covered = new Set<string>();
  const coverageByPath: Record<string, string[]> = {};
  const cleaned = Array.from(new Set(selectedPaths.map((p) => p.trim()).filter(Boolean)));

  for (const path of cleaned) {
    const ep = byPath.get(path) ?? { path, label: `GET ${path}` };
    const reached = estimateEndpointReachableServices(ep, allServices, adj);
    coverageByPath[path] = reached;
    for (const svc of reached) covered.add(svc);
  }

  return {
    paths: cleaned,
    coveredServices: allServices.filter((s) => covered.has(s)),
    uncoveredServices: allServices.filter((s) => !covered.has(s)),
    totalServices: allServices.length,
    coverageByPath,
    excludedEdgeCount,
  };
}

/**
 * Greedy Set-Cover smart scenario selector: picks the smallest set of verified GET routes (1..maxEndpoints)
 * that maximizes service coverage across the entire microservice topology while prioritizing targetServices.
 */
export function smartPickCoveringEndpoints(params: {
  endpointOptions: readonly EndpointOption[];
  services: readonly string[];
  edges?: ReadonlyArray<StaticStudioEdge> | undefined;
  targetServices?: readonly string[] | undefined;
  maxEndpoints?: number | undefined;
}): SmartEndpointCoverageResult {
  const {
    endpointOptions,
    services,
    edges = [],
    targetServices = [],
    maxEndpoints = 4,
  } = params;
  const allServices = Array.from(new Set(services.filter(Boolean)));
  // Manual/AI/fallback options must never be required or picked as if they were repo-verified.
  const pool = endpointOptions.filter((ep) => ep.verified === true);
  const { adj, excludedEdgeCount } = buildForwardAdjacency(edges);

  if (pool.length === 0) {
    return {
      paths: ["/health"],
      coveredServices: [],
      uncoveredServices: allServices,
      totalServices: allServices.length,
      coverageByPath: { "/health": [] },
      excludedEdgeCount,
    };
  }

  const targetSet = new Set(targetServices.filter(Boolean));
  const coverageByPath: Record<string, string[]> = {};
  for (const ep of pool) {
    coverageByPath[ep.path] = estimateEndpointReachableServices(ep, allServices, adj);
  }

  const picked: string[] = [];
  const pickedSet = new Set<string>();
  const covered = new Set<string>();
  const cap = Math.max(1, Math.min(maxEndpoints, pool.length));

  while (picked.length < cap) {
    let bestEp: EndpointOption | null = null;
    let bestGain = -Infinity;

    for (const ep of pool) {
      if (pickedSet.has(ep.path)) continue;
      const reached = coverageByPath[ep.path] ?? [];
      const newlyCovered = reached.filter((s) => !covered.has(s));
      if (picked.length > 0 && newlyCovered.length === 0) continue;
      const newTargets = newlyCovered.filter((s) => targetSet.has(s));
      const baseScore = scoreEndpointPath(ep.path, ep.service);
      const gain = newTargets.length * 400 + newlyCovered.length * 100 + baseScore;
      if (gain > bestGain) {
        bestGain = gain;
        bestEp = ep;
      }
    }

    if (!bestEp) break;
    picked.push(bestEp.path);
    pickedSet.add(bestEp.path);
    for (const svc of coverageByPath[bestEp.path] ?? []) covered.add(svc);
    if (allServices.length > 0 && covered.size >= allServices.length) break;
  }

  if (picked.length === 0) {
    const fallback = smartPickBaselineEndpoint({
      endpointOptions,
      targetService: targetServices[0] ?? null,
      edges,
      forceRecommend: true,
    }).path;
    picked.push(fallback);
  }

  return {
    paths: picked,
    coveredServices: allServices.filter((s) => covered.has(s)),
    uncoveredServices: allServices.filter((s) => !covered.has(s)),
    totalServices: allServices.length,
    coverageByPath,
    excludedEdgeCount,
  };
}

export interface StudentInstructionsParams {
  exerciseType?: ExerciseTypeKey | null | undefined;
  targetAction?: TargetChangeAction | null | undefined;
  targetActions?: readonly TargetChangeAction[] | null | undefined;
  stoppedServices?: readonly string[] | undefined;
  initialCpuLimits?: Readonly<Record<string, number>> | null | undefined;
  initialLoadRps?: number | null | undefined;
  baselinePaths?: readonly string[] | null | undefined;
  minReplicas?: ReadonlyArray<{ service: string; count: number }> | undefined;
  predictionRequired?: boolean | null | undefined;
  predictionMode?: PredictionMode | null | undefined;
  blindMode?: boolean | null | undefined;
  maxActions?: number | null | undefined;
  maxExtraReplicas?: number | null | undefined;
  minImpactF1?: number | null | undefined;
  maxErrorRatePercent?: number | null | undefined;
  maxP95Ms?: number | null | undefined;
  targetRps?: number | null | undefined;
  rules?: readonly DeclarativeRuleInput[] | null | undefined;
  locale?: "en" | "vi" | undefined;
}

export type ParsedMissionInstructions = {
  goal: string | null;
  steps: string[];
  notes: string[];
};

/** Splits Lab Mission text into a top goal banner and numbered step items (handling both newlines and inline 1. 2. 3.). */
export function parseMissionInstructions(raw: string): ParsedMissionInstructions {
  const trimmed = raw.trim();
  if (!trimmed) return { goal: null, steps: [], notes: [] };
  const normalized = trimmed
    .replace(/\r\n/g, "\n")
    .replace(/([.:!?])\s+(\d+\.\s+)/g, "$1\n$2");
  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let goal: string | null = null;
  const steps: string[] = [];
  const notes: string[] = [];
  for (const line of lines) {
    const goalMatch = line.match(/^(?:Mục tiêu|Goal)\s*:\s*(.+)$/i);
    if (goalMatch?.[1] && !goal) {
      goal = goalMatch[1].trim();
      continue;
    }
    const stepMatch = line.match(/^\d+[.)]\s*(.+)$/);
    if (stepMatch?.[1]) {
      steps.push(stepMatch[1].trim());
      continue;
    }
    if (!goal && lines.length > 1 && steps.length === 0) {
      goal = line;
    } else {
      notes.push(line);
    }
  }
  return { goal, steps, notes };
}

/**
 * Generates clear, scannable, step-by-step student instructions synchronized with the exercise's
 * automated verification criteria (zero LLM hallucination risk, preserves exact service/action tokens).
 */
function formatProbeApiClause(
  baselinePaths: readonly string[] | null | undefined,
  isVi: boolean,
): string {
  const cleaned = Array.from(
    new Set(
      (baselinePaths ?? [])
        .map((p) => p.trim())
        .filter((p) => p.startsWith("/") && p.length > 1),
    ),
  );
  if (cleaned.length === 0) return "";
  const nonHealth = cleaned.filter((p) => p.toLowerCase() !== "/health");
  const chosen = nonHealth.length > 0 ? nonHealth : cleaned;
  const shown =
    chosen.length <= 2
      ? chosen.map((p) => `GET ${p}`).join(", ")
      : `GET ${chosen[0]}, GET ${chosen[1]} (+${chosen.length - 2} API)`;
  const joined = chosen.join(" ").toLowerCase();
  const domainHint = /checkout|order|cart|pay|billing/.test(joined)
    ? isVi
      ? " (luồng đặt hàng & thanh toán)"
      : " (order & checkout flow)"
    : /storefront|catalog|product|inventory/.test(joined)
      ? isVi
        ? " (luồng danh mục sản phẩm)"
        : " (storefront & catalog flow)"
      : /auth|login|account|user/.test(joined)
        ? isVi
          ? " (luồng xác thực)"
          : " (authentication flow)"
        : "";
  return isVi ? ` trên tuyến ${shown}${domainHint}` : ` on ${shown}${domainHint}`;
}

export function buildStudentExerciseInstructions(params: StudentInstructionsParams): string {
  const {
    exerciseType,
    targetAction,
    targetActions,
    stoppedServices = [],
    initialCpuLimits,
    initialLoadRps,
    baselinePaths,
    minReplicas = [],
    predictionRequired = false,
    predictionMode,
    blindMode = false,
    maxActions,
    maxExtraReplicas,
    minImpactF1 = 0.7,
    maxErrorRatePercent,
    maxP95Ms,
    targetRps,
    rules = [],
    locale = "vi",
  } = params;

  const isVi = locale === "vi";
  const apiClause = formatProbeApiClause(baselinePaths, isVi);
  const budgetVi =
    maxActions && maxActions > 0
      ? ` trong tối đa ${maxActions} lượt can thiệp Docker (chỉnh tải RPS miễn phí)`
      : "";
  const budgetEn =
    maxActions && maxActions > 0
      ? ` within at most ${maxActions} Docker actions (RPS load is free)`
      : "";
  const quotaVi =
    maxExtraReplicas != null && maxExtraReplicas >= 0
      ? maxExtraReplicas === 0
        ? " (kho mở rộng +0 pod — không được Scale thêm bản sao)"
        : ` (kho mở rộng tối đa +${maxExtraReplicas} pod cho toàn cụm)`
      : "";
  const quotaEn =
    maxExtraReplicas != null && maxExtraReplicas >= 0
      ? maxExtraReplicas === 0
        ? " (+0 extra pod quota — no scale-out allowed)"
        : ` (cluster scale quota: +${maxExtraReplicas} extra pod${maxExtraReplicas > 1 ? "s" : ""})`
      : "";

  const describeExtraRules = (extraRules: readonly DeclarativeRuleInput[] | null | undefined): string => {
    if (!extraRules || extraRules.length === 0) return "";
    const parts: string[] = [];
    for (const r of extraRules) {
      const target = (r.target || "ALL").trim();
      const isGlobal = !target || target.toUpperCase() === "ALL" || target.toLowerCase() === "gateway";
      if (r.metric === "REPLICAS" && target && !isGlobal) {
        parts.push(
          isVi
            ? `mở rộng ${target} lên >= ${r.threshold}x`
            : `scale ${target} to >= ${r.threshold}x`,
        );
      } else if (r.metric === "P95_DELTA_PCT") {
        const dropPct = Math.abs(r.threshold);
        parts.push(
          isVi
            ? `giảm độ trễ p95 ${isGlobal ? "toàn hệ thống" : target} tối thiểu ${dropPct}%`
            : `reduce ${isGlobal ? "system" : target} p95 latency by at least ${dropPct}%`,
        );
      } else if (r.metric === "P95_MS") {
        parts.push(
          isVi
            ? `p95 ${isGlobal ? "toàn hệ thống" : target} <= ${r.threshold} ms`
            : `${isGlobal ? "system" : target} p95 <= ${r.threshold} ms`,
        );
      } else if (r.metric === "ERROR_RATE") {
        parts.push(
          isVi
            ? `tỉ lệ lỗi ${isGlobal ? "toàn hệ thống" : target} <= ${r.threshold}%`
            : `${isGlobal ? "system" : target} error rate <= ${r.threshold}%`,
        );
      } else if (r.metric === "EDGE_ERROR_RATE") {
        parts.push(isVi ? `tỉ lệ lỗi nhánh ${target} <= ${r.threshold}%` : `${target} edge error <= ${r.threshold}%`);
      } else if (r.metric === "TRACE_EDGE") {
        parts.push(isVi ? `kiểm chứng đường gọi ${target}` : `verify trace edge ${target}`);
      }
    }
    return parts.join("; ");
  };
  const extraRulesNote = describeExtraRules(rules);

  const cpuTrapEntries = Object.entries(initialCpuLimits ?? {}).filter(
    ([, pct]) => pct > 0 && pct < 100,
  );
  const cpuCount = cpuTrapEntries.length;
  const downCount = stoppedServices.length;
  const totalFaultCount = downCount + cpuCount;
  const hasCpuTrap = cpuCount > 0;
  const hasDownTrap = downCount > 0;
  const isCompoundIncident =
    (exerciseType === "CUSTOM" && (hasDownTrap || hasCpuTrap)) ||
    (hasDownTrap && hasCpuTrap);

  if (isCompoundIncident) {
    const errText = maxErrorRatePercent != null ? `<= ${maxErrorRatePercent}%` : "<= 0%";
    const p95Vi = maxP95Ms ? ` và p95 <= ${maxP95Ms} ms` : "";
    const p95En = maxP95Ms ? ` and p95 <= ${maxP95Ms} ms` : "";
    const loadVi =
      initialLoadRps && initialLoadRps > 1 ? ` dưới tải thực tế ${initialLoadRps} RPS` : "";
    const loadEn =
      initialLoadRps && initialLoadRps > 1 ? ` under live ${initialLoadRps} RPS traffic` : "";
    const isRootCause = predictionMode === "ROOT_CAUSE" || (predictionRequired && (hasDownTrap || hasCpuTrap));
    const scaleItems = minReplicas.filter((r) => r.service && r.count >= 2);
    const impactTarget =
      targetAction && (targetAction.action === "PAUSE" || targetAction.action === "STOP")
        ? targetAction
        : null;

    if (isVi) {
      const symptomVi =
        hasDownTrap && hasCpuTrap
          ? `Xử lý đồng thời ${totalFaultCount} sự cố (${downCount} service đang dừng 0x gây lỗi 5xx và ${cpuCount} service bị nghẽn CPU làm tăng độ trễ p95)`
          : hasCpuTrap
            ? cpuCount === 1
              ? "Chẩn đoán và xử lý 1 service đang bị nghẽn tài nguyên CPU khiến độ trễ p95 tăng cao"
              : `Chẩn đoán và xử lý đồng thời ${cpuCount} service đang bị nghẽn tài nguyên CPU khiến độ trễ p95 tăng cao`
            : downCount === 1
              ? "Khôi phục sự cố khi có 1 service đang ngừng hoạt động (0x) gây lỗi 5xx"
              : `Khôi phục đồng thời ${downCount} service đang ngừng hoạt động (0x) gây gián đoạn diện rộng`;
      const targetCountVi =
        totalFaultCount > 1 ? `đủ ${totalFaultCount} service nguyên nhân gốc` : "đúng service nguyên nhân gốc";
      const step1 = predictionRequired
        ? isRootCause
          ? `1. Quan sát sơ đồ 3D, Log & Trace và chỉ số CPU/RAM từng container để truy vết ${targetCountVi} (trạng thái lỗi trên 3D đang ẩn), sau đó chọn và bấm Khóa chẩn đoán trước khi sửa.`
          : "1. Quan sát sơ đồ 3D và Log & Trace để xác định các service bị ảnh hưởng, sau đó bấm Khóa dự đoán trước khi thao tác."
        : `1. Quan sát sơ đồ 3D, Log & Trace và chỉ số CPU/RAM từng container để truy vết ${targetCountVi}.`;
      const compoundExtrasVi = [
        ...(scaleItems.length > 0
          ? [scaleItems.map((r) => `mở rộng ${r.service} lên >= ${r.count}x`).join(", ")]
          : []),
        ...(impactTarget
          ? [
              `thực hiện ${impactTarget.action === "STOP" ? "dừng (STOP)" : "tạm dừng (PAUSE)"} ${impactTarget.service} để kiểm chứng ảnh hưởng rồi khôi phục`,
            ]
          : []),
        ...(extraRulesNote ? [extraRulesNote] : []),
      ];
      const extraVi = compoundExtrasVi.length > 0 ? ` Yêu cầu bổ sung: ${compoundExtrasVi.join("; ")}.` : "";
      const downFixVi =
        downCount === 1
          ? "Khởi động lại (START) service đang dừng"
          : `Khởi động lại (START) đầy đủ ${downCount} service đang dừng`;
      const cpuFixVi =
        cpuCount === 1
          ? "gỡ giới hạn CPU về 100% cho service bị nghẽn"
          : `gỡ giới hạn CPU về 100% cho đủ ${cpuCount} service bị nghẽn`;
      const fixPhraseVi =
        hasDownTrap && hasCpuTrap
          ? `${downFixVi} và ${cpuFixVi}`
          : hasCpuTrap
            ? cpuFixVi
            : downFixVi;
      const step2 = `2. Khắc phục chính xác nguyên nhân gốc (${fixPhraseVi})${budgetVi}${quotaVi} để đưa hệ thống về SLA (tỉ lệ lỗi ${errText}${p95Vi}).${extraVi}`;
      const step3 =
        "3. Quan sát biểu đồ lỗi & độ trễ p95 sau khi xử lý, chụp Snapshot Trước/Sau làm minh chứng rồi bấm Kết thúc Studio để nộp bài chờ Giảng viên chấm.";
      return [`Mục tiêu: ${symptomVi}${apiClause}${loadVi}.`, step1, step2, step3].join("\n");
    }

    const symptomEn =
      hasDownTrap && hasCpuTrap
        ? `Resolve ${totalFaultCount} concurrent production faults (${downCount} stopped 0x service${downCount > 1 ? "s" : ""} causing 5xx errors and ${cpuCount} CPU-throttled service${cpuCount > 1 ? "s" : ""} spiking p95 latency)`
        : hasCpuTrap
          ? `Diagnose and remediate ${cpuCount} CPU-throttled service${cpuCount > 1 ? "s" : ""} degrading end-to-end p95 latency`
          : `Recover ${downCount} stopped (0x) service${downCount > 1 ? "s" : ""} causing live 5xx errors`;
    const targetCountEn =
      totalFaultCount > 1 ? `all ${totalFaultCount} root-cause services` : "the root-cause service";
    const step1 = predictionRequired
      ? isRootCause
        ? `1. Inspect the 3D topology, Logs & Traces, and per-container CPU/RAM stats to pinpoint ${targetCountEn} (3D fault badges are masked), then click Lock Diagnosis before making any changes.`
        : "1. Inspect the 3D topology and Logs & Traces to identify impacted services, then lock your prediction before acting."
      : `1. Inspect the 3D topology, Logs & Traces, and per-container CPU/RAM stats to isolate ${targetCountEn}.`;
    const compoundExtrasEn = [
      ...(scaleItems.length > 0
        ? [scaleItems.map((r) => `scale ${r.service} to >= ${r.count}x`).join(", ")]
        : []),
      ...(impactTarget
        ? [`run ${impactTarget.action} on ${impactTarget.service} to verify blast radius then recover`]
        : []),
      ...(extraRulesNote ? [extraRulesNote] : []),
    ];
    const extraEn =
      compoundExtrasEn.length > 0 ? ` Additional requirements: ${compoundExtrasEn.join("; ")}.` : "";
    const downFixEn =
      downCount === 1 ? "START the stopped service" : `START all ${downCount} stopped services`;
    const cpuFixEn =
      cpuCount === 1
        ? "restore 100% CPU quota on the throttled service"
        : `restore 100% CPU quota on all ${cpuCount} throttled services`;
    const fixPhraseEn =
      hasDownTrap && hasCpuTrap
        ? `${downFixEn} and ${cpuFixEn}`
        : hasCpuTrap
          ? cpuFixEn
          : downFixEn;
    const step2 = `2. Remediate the root cause(s) (${fixPhraseEn})${budgetEn}${quotaEn} to restore SLA (error rate ${errText}${p95En}).${extraEn}`;
    const step3 =
      "3. Observe error rate and p95 latency after remediation, capture Before/After Snapshots as evidence, and click Finish Studio to submit for Lecturer grading.";
    return [`Goal: ${symptomEn}${apiClause}${loadEn}.`, step1, step2, step3].join("\n");
  }
  const resolvedType: ExerciseTypeKey | null =
    exerciseType && exerciseType !== "CUSTOM"
      ? exerciseType
      : (targetActions && targetActions.length > 0 && targetActions.every((a) => a.action === "PAUSE" || a.action === "STOP")) ||
          targetAction?.action === "PAUSE" ||
          targetAction?.action === "STOP"
        ? "CHANGE_IMPACT"
        : targetAction?.action === "THROTTLE_CPU"
          ? "CONFIG_REGRESSION"
          : minReplicas.length > 0 || targetAction?.action === "SCALE"
            ? "SCALE_UNDER_LOAD"
            : stoppedServices.length > 0
              ? "CIRCUIT_BREAKER"
              : null;

  if (resolvedType === "CHANGE_IMPACT") {
    const impactTargets = (
      targetActions && targetActions.length > 0
        ? targetActions
        : targetAction?.service
          ? [targetAction]
          : []
    ).filter((a) => a.service && (a.action === "PAUSE" || a.action === "STOP"));
    const isMultiTarget = impactTargets.length > 1;
    const svc =
      impactTargets[0]?.service ||
      targetAction?.service ||
      rules?.find((r) => r.metric === "TRACE_EDGE" && r.target)?.target ||
      stoppedServices[0] ||
      "";
    const targetPhraseVi = svc ? `service ${svc}` : "service mục tiêu";
    const targetPhraseEn = svc ? svc : "the target service";
    const act = impactTargets[0]?.action === "STOP" ? "STOP" : "PAUSE";
    const recoverAct = act === "STOP" ? "START" : "RESUME";
    const multiSpecVi = impactTargets
      .map((a) => `${a.action === "STOP" ? "dừng (STOP)" : "tạm dừng (PAUSE)"} ${a.service}`)
      .join(" và ");
    const multiSpecEn = impactTargets
      .map((a) => `${a.action} ${a.service}`)
      .join(" and ");
    const multiTargetNames = impactTargets.map((a) => a.service).join(", ");
    const hasSlaRecovery = maxErrorRatePercent != null || maxP95Ms != null;
    void minImpactF1;
    if (isVi) {
      const actLabel = act === "STOP" ? "dừng hẳn (STOP)" : "tạm dừng (PAUSE)";
      const recoverLabel = act === "STOP" ? "khởi động lại (START)" : "tiếp tục (RESUME)";
      const slaParts = [
        maxErrorRatePercent != null ? `tỉ lệ lỗi <= ${maxErrorRatePercent}%` : null,
        maxP95Ms ? `p95 <= ${maxP95Ms} ms` : null,
      ].filter(Boolean);
      const step1 = predictionRequired
        ? isMultiTarget
          ? `1. Quan sát sơ đồ 3D và Trace sống lúc hệ thống đang khỏe để phân biệt service ảnh hưởng trực tiếp (Tầng 1) và lan truyền (Tầng 2+) khi ${impactTargets.length} service (${multiTargetNames}) gặp sự cố đồng thời, rồi bấm Khóa dự đoán.`
          : `1. Quan sát sơ đồ 3D và Trace sống lúc hệ thống đang khỏe, chọn các service gọi ngược vào ${svc || "service mục tiêu"} sẽ bị kéo lỗi (phân tầng Trực tiếp / Lan truyền) rồi bấm Khóa dự đoán.`
        : `1. Quan sát sơ đồ phụ thuộc 3D và Trace sống để nắm các nhánh đang gọi vào ${isMultiTarget ? multiTargetNames : svc || "service mục tiêu"} ở trạng thái bình thường.`;
      const extraVi = extraRulesNote ? ` Yêu cầu bổ sung: ${extraRulesNote}.` : "";
      const lines = [
        isMultiTarget
          ? `Mục tiêu: Kiểm chứng phạm vi lan truyền đồng thời${apiClause} khi ${multiSpecVi}.`
          : `Mục tiêu: Kiểm chứng phạm vi lan truyền sự cố${apiClause} khi ${actLabel} ${targetPhraseVi}.`,
        step1,
        isMultiTarget
          ? `2. Thực hiện lần lượt ${multiSpecVi}, sau đó theo dõi tỉ lệ lỗi và luồng trace đổi màu trên các service upstream để đối chiếu dự đoán.${extraVi}`
          : `2. Thực hiện ${act} trên ${svc || "service mục tiêu"}, sau đó theo dõi tỉ lệ lỗi và luồng trace đổi màu trên các service upstream để đối chiếu dự đoán.${extraVi}`,
      ];
      if (hasSlaRecovery) {
        lines.push(
          isMultiTarget
            ? `3. Sau khi ghi nhận sự cố lan truyền, khôi phục toàn bộ ${multiTargetNames} để đưa hệ thống về SLA (${slaParts.join(" và ")}).`
            : `3. Sau khi ghi nhận sự cố lan truyền, ${recoverLabel} ${targetPhraseVi} để đưa hệ thống về SLA (${slaParts.join(" và ")}).`,
          "4. Chụp snapshot Trước/Sau hoặc quay video làm bằng chứng rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.",
        );
      } else {
        lines.push(
          "3. Chụp snapshot Trước/Sau hoặc quay video làm bằng chứng rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.",
        );
      }
      return lines.join("\n");
    }
    const actVerb = act === "STOP" ? "stopped (STOP)" : "paused (PAUSE)";
    const slaPartsEn = [
      maxErrorRatePercent != null ? `error rate <= ${maxErrorRatePercent}%` : null,
      maxP95Ms ? `p95 <= ${maxP95Ms} ms` : null,
    ].filter(Boolean);
    const step1 = predictionRequired
      ? isMultiTarget
        ? `1. Inspect the 3D dependency graph and healthy live Traces to separate direct (Hop 1) vs cascading (Hop 2+) callers impacted if ${impactTargets.length} services (${multiTargetNames}) fail together, then lock your prediction.`
        : `1. Inspect the 3D dependency graph and healthy live Traces, select every upstream service affected if ${targetPhraseEn} fails (tagging Direct vs Cascading priority), and lock your prediction.`
      : `1. Inspect the 3D dependency graph and live Traces to identify callers depending on ${isMultiTarget ? multiTargetNames : targetPhraseEn} under healthy traffic.`;
    const extraEn = extraRulesNote ? ` Additional requirements: ${extraRulesNote}.` : "";
    const lines = [
      isMultiTarget
        ? `Goal: Verify the combined blast radius${apiClause} when executing ${multiSpecEn}.`
        : `Goal: Verify the blast radius${apiClause} when ${targetPhraseEn} is ${actVerb}.`,
      step1,
      isMultiTarget
        ? `2. Execute ${multiSpecEn} and observe real error propagation across upstream traces to validate your prediction.${extraEn}`
        : `2. Execute ${act} on ${targetPhraseEn} and observe real error propagation across upstream traces to validate your prediction.${extraEn}`,
    ];
    if (hasSlaRecovery) {
      lines.push(
        isMultiTarget
          ? `3. After observing fault propagation, recover ${multiTargetNames} to restore SLA (${slaPartsEn.join(" and ")}).`
          : `3. After observing fault propagation, execute ${recoverAct} on ${targetPhraseEn} to restore SLA (${slaPartsEn.join(" and ")}).`,
        "4. Capture Before/After snapshots or record a video as evidence, then click Finish Studio to submit for lecturer grading.",
      );
    } else {
      lines.push(
        "3. Capture Before/After snapshots or record a video as evidence, then click Finish Studio to submit for lecturer grading.",
      );
    }
    return lines.join("\n");
  }

  if (resolvedType === "SCALE_UNDER_LOAD") {
    const scaleTargets = minReplicas.filter((r) => r.service && r.count >= 2);
    const svc = scaleTargets[0]?.service || targetAction?.service || "";
    const scaleTargetVi = svc || "service mục tiêu";
    const scaleTargetEn = svc || "the target service";
    const count = Math.max(2, scaleTargets[0]?.count ?? targetAction?.replicas ?? 2);
    const isMultiScale = scaleTargets.length > 1;
    const multiTargetList = scaleTargets.map((r) => `${r.service} (>= ${r.count}x)`).join(", ");
    const errLimit = maxErrorRatePercent != null ? maxErrorRatePercent : 5;
    const effectiveRps = targetRps && targetRps > 0 ? targetRps : initialLoadRps && initialLoadRps > 1 ? initialLoadRps : null;
    const rpsText = effectiveRps ? ` ${effectiveRps} RPS` : "";
    const p95ClauseVi = maxP95Ms ? ` và giữ độ trễ p95 <= ${maxP95Ms} ms` : "";
    const p95ClauseEn = maxP95Ms ? ` and p95 <= ${maxP95Ms} ms` : "";
    if (isVi) {
      const step1 =
        initialLoadRps && initialLoadRps > 1
          ? `1. Quan sát độ trễ p95 và tỉ lệ lỗi dưới tải nền sẵn có (${initialLoadRps} RPS), có thể tăng thêm tải (Set Load) nếu cần kiểm chứng.`
          : `1. Ghi nhận chỉ số p95/tỉ lệ lỗi ban đầu, sau đó tăng tải probe${rpsText ? ` lên${rpsText}` : ""} (Set Load) để mô phỏng cao điểm.`;
      return [
        isMultiScale
          ? `Mục tiêu: Xử lý tăng tải đột biến${apiClause} bằng cách mở rộng bản sao (Scale-Out) cho ${scaleTargets.length} service: ${multiTargetList}.`
          : `Mục tiêu: Xử lý tăng tải đột biến${apiClause} bằng cách mở rộng bản sao (Scale-Out) cho ${scaleTargetVi}.`,
        step1,
        isMultiScale
          ? `2. Tăng số replica cho đầy đủ ${multiTargetList}${budgetVi}${quotaVi} và theo dõi hệ thống ổn định (tỉ lệ lỗi <= ${errLimit}%${p95ClauseVi}).`
          : `2. Tăng số replica của ${scaleTargetVi} lên tối thiểu ${count}x${budgetVi}${quotaVi} và theo dõi hệ thống ổn định (tỉ lệ lỗi <= ${errLimit}%${p95ClauseVi}).`,
        `3. Chụp snapshot Trước/Sau khi scale hoặc quay video làm bằng chứng rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.`,
      ].join("\n");
    }
    const step1En =
      initialLoadRps && initialLoadRps > 1
        ? `1. Observe p95 latency and error rate under the pre-configured ${initialLoadRps} RPS load (raise load further if needed).`
        : `1. Record baseline metrics, then raise probe load${rpsText ? ` to${rpsText}` : ""} to simulate peak traffic.`;
    return [
      isMultiScale
        ? `Goal: Handle a traffic spike${apiClause} by scaling out ${scaleTargets.length} services: ${multiTargetList}.`
        : `Goal: Handle a traffic spike${apiClause} by scaling out ${scaleTargetEn} to at least ${count} replicas.`,
      step1En,
      isMultiScale
        ? `2. Scale ${multiTargetList}${budgetEn}${quotaEn} while keeping error rate <= ${errLimit}%${p95ClauseEn}.`
        : `2. Scale ${scaleTargetEn} to at least ${count}x replicas${budgetEn}${quotaEn} while keeping error rate <= ${errLimit}%${p95ClauseEn}.`,
      `3. Capture Before/After snapshots or record a video as evidence, then click Finish Studio to submit for lecturer grading.`,
    ].join("\n");
  }

  if (resolvedType === "CIRCUIT_BREAKER") {
    const errLimit = maxErrorRatePercent != null ? maxErrorRatePercent : 0;
    const isRootCause = predictionRequired && (predictionMode === "ROOT_CAUSE" || blindMode);
    const isDirectBlind = Boolean(blindMode) && !predictionRequired;
    const outCount = Math.max(1, downCount);
    if (isVi) {
      const countPhraseVi = outCount > 1 ? `đủ ${outCount} service đang dừng` : "đúng service gốc đang ngừng hoạt động";
      const startPhraseVi = outCount > 1 ? `đủ ${outCount} service gặp sự cố` : "service gặp sự cố";
      if (isDirectBlind) {
        return [
          `Mục tiêu: Truy vết sự cố (${outCount} service dừng 0x)${apiClause} và khôi phục hệ thống về trạng thái ổn định (tỉ lệ lỗi <= ${errLimit}%).`,
          `1. Mở Log & OpenTelemetry Trace (trạng thái đỏ 0x trên 3D & CPU/RAM đang ẩn) để truy vết ${countPhraseVi}.`,
          `2. Chọn đúng service nghi ngờ trên sơ đồ 3D và bấm Khởi động (START) cho ${startPhraseVi}${budgetVi} (bật nhầm service đang chạy sẽ mất 1 lượt can thiệp).`,
          `3. Chờ telemetry ổn định (tỉ lệ lỗi <= ${errLimit}%), chụp Snapshot kết quả kèm nhận xét nguyên nhân gốc rồi bấm Kết thúc Studio nộp bài.`,
        ].join("\n");
      }
      const step1 = isRootCause
        ? `1. Mở Log & OpenTelemetry Trace cùng biểu đồ lỗi (trạng thái 0x trên 3D & CPU/RAM đang ẩn) để truy vết ${countPhraseVi}, chọn đúng nguyên nhân gốc và bấm Khóa chẩn đoán.`
        : `1. Quan sát các khối 3D, tỉ lệ lỗi và Log & Trace để xác định ${outCount > 1 ? `${outCount} service` : "service"} đang dừng (0x) cùng các nhánh upstream bị ảnh hưởng.`;
      return [
        `Mục tiêu: Chẩn đoán sự cố (${outCount} service dừng 0x)${apiClause} và khôi phục hệ thống về trạng thái ổn định (tỉ lệ lỗi <= ${errLimit}%).`,
        step1,
        `2. Chụp Snapshot #1 (Before) ghi lại trạng thái 0x và lỗi ban đầu, sau đó bấm Khởi động (START) cho ${startPhraseVi}${budgetVi} để phục hồi hệ thống về mức lỗi <= ${errLimit}%.`,
        `3. Chờ telemetry ổn định, chụp Snapshot #2 (After) làm bằng chứng phục hồi rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.`,
      ].join("\n");
    }
    const countPhraseEn = outCount > 1 ? `all ${outCount} stopped services` : "the failed service";
    if (isDirectBlind) {
      return [
        `Goal: Investigate the active outage (${outCount} stopped 0x service${outCount > 1 ? "s" : ""})${apiClause} and restore healthy traffic (error rate <= ${errLimit}%).`,
        `1. Inspect Logs and OpenTelemetry Trace Waterfall (3D 0x states & CPU/RAM are hidden) to pinpoint ${countPhraseEn}.`,
        `2. Select each suspected service on the 3D topology and click Start directly${budgetEn} (starting an already-healthy service consumes 1 attempt).`,
        `3. Wait for traffic to recover to <= ${errLimit}% error rate, capture a Snapshot with your root-cause note, then click Finish Studio to submit.`,
      ].join("\n");
    }
    const step1En = isRootCause
      ? `1. Inspect Logs, OpenTelemetry Trace Waterfall, and error charts (3D 0x states & CPU/RAM are masked) to pinpoint ${countPhraseEn}, then select and click Lock Diagnosis.`
      : `1. Inspect 3D block health, error charts, and Logs & Traces to diagnose ${countPhraseEn} (0x) and impacted callers.`;
    return [
      `Goal: Diagnose the pre-existing outage (${outCount} stopped 0x service${outCount > 1 ? "s" : ""})${apiClause} and restore healthy traffic (error rate <= ${errLimit}%).`,
      step1En,
      `2. Capture Snapshot #1 (Before) showing the 0x outage & errors, then START ${countPhraseEn}${budgetEn} and verify live traffic recovers to <= ${errLimit}% error rate.`,
      `3. Wait for telemetry to stabilize, capture Snapshot #2 (After) as recovery evidence, then click Finish Studio to submit for lecturer grading.`,
    ].join("\n");
  }

  if (resolvedType === "CONFIG_REGRESSION") {
    if (hasCpuTrap) {
      const errLimit = maxErrorRatePercent != null ? maxErrorRatePercent : 0;
      const p95Vi = maxP95Ms ? ` và p95 <= ${maxP95Ms} ms` : "";
      const p95En = maxP95Ms ? ` and p95 <= ${maxP95Ms} ms` : "";
      const loadVi = initialLoadRps && initialLoadRps > 1 ? ` dưới tải nền ${initialLoadRps} RPS` : "";
      const loadEn = initialLoadRps && initialLoadRps > 1 ? ` under ${initialLoadRps} RPS traffic` : "";
      const isRootCause = predictionRequired && (predictionMode === "ROOT_CAUSE" || blindMode);
      const isDirectBlind = Boolean(blindMode) && !predictionRequired;
      const throttledPhraseVi = cpuCount > 1 ? `đủ ${cpuCount} service đang bị bóp CPU ngầm` : "service đang bị bóp CPU ngầm";
      const throttledPhraseEn = cpuCount > 1 ? `all ${cpuCount} CPU-throttled services` : "the CPU-throttled service";
      if (isVi) {
        if (isDirectBlind) {
          return [
            `Mục tiêu: Truy vết và xử lý tắc nghẽn CPU (${cpuCount} service bị giới hạn CPU) khiến độ trễ p95 tăng cao${apiClause}${loadVi}.`,
            `1. Mở Log & OpenTelemetry Trace Waterfall và bảng Thông số dịch vụ (nhãn giới hạn CPU & CPU/RAM trên 3D đang ẩn) để phát hiện ${throttledPhraseVi}.`,
            `2. Cân chỉnh tài nguyên bằng cách gỡ giới hạn CPU về 100% hoặc mở rộng bản sao (Scale)${budgetVi}${quotaVi} để đưa hệ thống đạt tiêu chí (tỉ lệ lỗi <= ${errLimit}%${p95Vi}).`,
            `3. Chờ telemetry ổn định, chụp Snapshot kết quả kèm nhận xét nguyên nhân gốc rồi bấm Kết thúc Studio nộp bài.`,
          ].join("\n");
        }
        const step1 = isRootCause
          ? `1. Kiểm tra bảng Thông số dịch vụ (độ trễ p95), OpenTelemetry Trace Waterfall và biểu đồ RED (chỉ số CPU/RAM & nhãn giới hạn CPU đang ẩn) để phát hiện ${throttledPhraseVi}, sau đó chọn và bấm Khóa chẩn đoán.`
          : `1. Kiểm tra biểu đồ độ trễ p95, chỉ số CPU từng container và Trace Waterfall để tìm ${cpuCount > 1 ? `${cpuCount} service` : "service"} đang bị nghẽn cổ chai CPU.`;
        return [
          `Mục tiêu: Chẩn đoán và xử lý tắc nghẽn CPU (${cpuCount} service bị giới hạn CPU) khiến độ trễ p95 tăng cao${apiClause}${loadVi}.`,
          step1,
          `2. Chụp Snapshot #1 (Before) ghi lại độ trễ và giới hạn CPU ban đầu, sau đó gỡ giới hạn CPU về 100% cho ${cpuCount > 1 ? `đủ ${cpuCount} service` : "service"} bị nghẽn${budgetVi}${quotaVi} để đưa hệ thống về SLA (tỉ lệ lỗi <= ${errLimit}%${p95Vi}).`,
          "3. Chờ telemetry ổn định, chụp Snapshot #2 (After) làm bằng chứng rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.",
        ].join("\n");
      }
      const step1En = isRootCause
        ? `1. Inspect Service Telemetry (p95 latency), OpenTelemetry Trace Waterfall, and RED charts (CPU/RAM stats & quota badges are masked) to isolate ${throttledPhraseEn}, then select and click Lock Diagnosis.`
        : `1. Inspect p95 latency charts, per-container CPU stats, and Trace Waterfall to identify ${throttledPhraseEn}.`;
      return [
        `Goal: Diagnose and remediate a hidden CPU bottleneck (${cpuCount} throttled service${cpuCount > 1 ? "s" : ""}) degrading p95 latency${apiClause}${loadEn}.`,
        step1En,
        `2. Capture Snapshot #1 (Before) showing the CPU cap & elevated p95, then restore CPU quota to 100% on ${throttledPhraseEn}${budgetEn}${quotaEn} to meet SLA (error rate <= ${errLimit}%${p95En}).`,
        "3. Wait for telemetry to stabilize, capture Snapshot #2 (After) as evidence, then click Finish Studio to submit for lecturer grading.",
      ].join("\n");
    }
    const svc = targetAction?.service || Object.keys(initialCpuLimits ?? {})[0] || "";
    const cpuTargetVi = svc || "service mục tiêu";
    const cpuTargetEn = svc || "the target service";
    const pct = Math.max(5, Math.min(90, targetAction?.cpuPercent ?? 25));
    const p95NoteVi = maxP95Ms ? ` (ngưỡng tham chiếu p95 <= ${maxP95Ms} ms)` : "";
    const p95NoteEn = maxP95Ms ? ` (reference threshold p95 <= ${maxP95Ms} ms)` : "";
    if (isVi) {
      return [
        `Mục tiêu: Phân tích suy giảm hiệu năng khi giới hạn tài nguyên CPU của ${cpuTargetVi} xuống ${pct}%.`,
        `1. Quan sát độ trễ p95 ban đầu ở trạng thái bình thường để làm mốc so sánh.`,
        `2. Bóp CPU của ${cpuTargetVi} xuống ${pct}%, theo dõi độ trễ p95 tăng vọt${p95NoteVi} và hiệu ứng nghẽn cổ chai lan sang các service gọi vào.`,
        `3. Chụp snapshot Trước/Sau hoặc quay video làm bằng chứng rồi bấm Kết thúc Studio để nộp bài cho giảng viên chấm.`,
      ].join("\n");
    }
    return [
      `Goal: Diagnose performance degradation when ${cpuTargetEn} CPU is throttled to ${pct}%.`,
      `1. Record healthy baseline p95 latency before injecting CPU pressure.`,
      `2. Throttle ${cpuTargetEn} CPU to ${pct}% and observe the p95 latency jump${p95NoteEn} across upstream callers.`,
      `3. Capture Before/After snapshots or record a video explaining the bottleneck, then click Finish Studio to submit for lecturer grading.`,
    ].join("\n");
  }

  return isVi
    ? "Quan sát sơ đồ 3D và số liệu chạy thật, thực hiện thao tác kiến trúc được yêu cầu, chụp snapshot Trước/Sau (Before/After) rồi bấm Hoàn thành."
    : "Observe the live 3D graph and telemetry, execute the required architectural action, capture Before/After snapshots, and click Finish.";
}

export interface DerivedExerciseFromDemo {
  exerciseType: ExerciseTypeKey;
  predictionRequired: boolean;
  predictionMode?: "BLAST_RADIUS" | "ROOT_CAUSE";
  blindMode?: boolean;
  minImpactF1: number | null;
  targetChangeAction: TargetChangeAction | null;
  stoppedServices: string[];
  initialCpuLimits?: Record<string, number>;
  initialLoadRps?: number | null;
  minReplicas: Array<{ service: string; count: number }>;
  scalableServices: string[];
  allowedActions: string[];
  maxErrorRatePercent: string;
  maxP95Ms?: string;
  instructions: string;
  summary: string;
}

type StudioActionItem = Response<"studioState">["actions"][number];

/**
 * Author-by-Doing: derives a complete exercise definition from the lecturer's confirmed live Docker actions.
 */
export function deriveExerciseFromLiveActions(
  actions: readonly StudioActionItem[],
  currentStoppedServices: readonly string[],
  locale: "en" | "vi" = "en",
): DerivedExerciseFromDemo | null {
  const confirmed = actions.filter((item) => item.status === "CONFIRMED");
  if (confirmed.length === 0 && currentStoppedServices.length === 0) return null;

  const latestPauseOrStop = [...confirmed]
    .reverse()
    .find((a) => a.action === "PAUSE" || a.action === "STOP");
  const latestScale = [...confirmed]
    .reverse()
    .find((a) => a.action === "SCALE" && (a.replicas ?? a.result?.replicasAfter ?? 0) >= 2);
  const latestLoad = [...confirmed].reverse().find((a) => a.action === "SET_LOAD");
  const latestCpu = [...confirmed].reverse().find((a) => a.action === "THROTTLE_CPU");
  const latestRecover = [...confirmed]
    .reverse()
    .find((a) => a.action === "START" || a.action === "RESUME");

  if (latestScale) {
    const target = latestScale.service;
    const count = Math.max(2, Math.min(3, latestScale.replicas ?? latestScale.result?.replicasAfter ?? 2));
    const rps = latestLoad?.targetRps ?? 20;
    return {
      exerciseType: "SCALE_UNDER_LOAD",
      predictionRequired: false,
      minImpactF1: null,
      targetChangeAction: { action: "SCALE", service: target, replicas: count },
      stoppedServices: [],
      minReplicas: [{ service: target, count }],
      scalableServices: [target],
      allowedActions: ["SCALE", "SET_LOAD", "START", "STOP"],
      maxErrorRatePercent: "5",
      instructions: buildStudentExerciseInstructions({
        exerciseType: "SCALE_UNDER_LOAD",
        targetAction: { action: "SCALE", service: target, replicas: count },
        minReplicas: [{ service: target, count }],
        maxErrorRatePercent: 5,
        targetRps: rps,
        locale,
      }),
      summary:
        locale === "vi"
          ? `Scale-Out: ${target} >= ${count}x (tải ${rps} RPS)`
          : `Scale-Out: ${target} >= ${count}x (load ${rps} RPS)`,
    };
  }

  if (latestCpu) {
    const target = latestCpu.service;
    const pct = Math.max(10, Math.min(80, latestCpu.cpuPercent && latestCpu.cpuPercent < 100 ? latestCpu.cpuPercent : 10));
    return {
      exerciseType: "CONFIG_REGRESSION",
      predictionRequired: true,
      predictionMode: "ROOT_CAUSE",
      blindMode: true,
      minImpactF1: 0.7,
      targetChangeAction: null,
      stoppedServices: [],
      initialCpuLimits: { [target]: pct },
      initialLoadRps: latestLoad?.targetRps ?? 15,
      minReplicas: [],
      scalableServices: [],
      allowedActions: ["THROTTLE_CPU", "SET_LOAD"],
      maxErrorRatePercent: "0",
      maxP95Ms: "500",
      instructions: buildStudentExerciseInstructions({
        exerciseType: "CONFIG_REGRESSION",
        initialCpuLimits: { [target]: pct },
        initialLoadRps: latestLoad?.targetRps ?? 15,
        predictionRequired: true,
        predictionMode: "ROOT_CAUSE",
        blindMode: true,
        maxErrorRatePercent: 0,
        maxP95Ms: 500,
        locale,
      }),
      summary:
        locale === "vi"
          ? `Tắc nghẽn CPU: ${target} mức ${pct}% CPU -> gỡ về 100%`
          : `CPU Degradation: ${target} at ${pct}% CPU -> restore 100%`,
    };
  }

  if (latestPauseOrStop && !latestRecover) {
    const target = latestPauseOrStop.service;
    const act = latestPauseOrStop.action === "STOP" ? "STOP" : "PAUSE";
    return {
      exerciseType: "CHANGE_IMPACT",
      predictionRequired: true,
      minImpactF1: 0.7,
      targetChangeAction: { action: act, service: target },
      stoppedServices: [],
      minReplicas: [],
      scalableServices: [],
      allowedActions: ["PAUSE", "RESUME", "STOP", "START", "SET_LOAD"],
      maxErrorRatePercent: "",
      instructions: buildStudentExerciseInstructions({
        exerciseType: "CHANGE_IMPACT",
        targetAction: { action: act, service: target },
        predictionRequired: true,
        minImpactF1: 0.7,
        locale,
      }),
      summary:
        locale === "vi"
          ? `Change Impact: ${act} ${target} (Giảng viên chấm · đạt > 5/10)`
          : `Change Impact: ${act} ${target} (Lecturer graded · pass > 5/10)`,
    };
  }

  const recoverTargets = Array.from(
    new Set([
      ...currentStoppedServices,
      ...(latestRecover?.service ? [latestRecover.service] : []),
    ]),
  );
  if (recoverTargets.length > 0) {
    return {
      exerciseType: "CIRCUIT_BREAKER",
      predictionRequired: true,
      minImpactF1: 0.7,
      targetChangeAction: null,
      stoppedServices: recoverTargets,
      minReplicas: [],
      scalableServices: [],
      allowedActions: ["START"],
      maxErrorRatePercent: "0",
      instructions: buildStudentExerciseInstructions({
        exerciseType: "CIRCUIT_BREAKER",
        stoppedServices: recoverTargets,
        predictionRequired: true,
        predictionMode: "ROOT_CAUSE",
        blindMode: true,
        maxErrorRatePercent: 0,
        locale,
      }),
      summary:
        locale === "vi"
          ? `Khôi phục sự cố: tắt sẵn ${recoverTargets.join(", ")} -> khôi phục 0% lỗi`
          : `Outage Recovery: starts ${recoverTargets.join(", ")} Down -> 0% err`,
    };
  }

  return null;
}

export interface MiniTopologyNode {
  service: string;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MiniTopologyEdge {
  from: string;
  to: string;
  key: string;
  path: string;
}

export interface MiniTopologyLayout {
  nodes: MiniTopologyNode[];
  edges: MiniTopologyEdge[];
  width: number;
  height: number;
  hiddenCount: number;
}

const MINI_GATEWAY_RE = /(gateway|ingress|edge|proxy|bff|router)/i;
const MINI_SINK_RE = /(worker|consumer|processor|notifier|cron|job|db|database|postgres|mysql|mongo|redis|kafka|rabbit|queue|broker|mq)/i;

/**
 * Computes a compact left-to-right architectural SVG layout for the Lab Studio Launchpad.
 * Caps large repositories (15-25+ services) to `maxNodes` while keeping highlighted targets visible.
 */
export function computeMiniTopologyLayout(
  services: readonly string[],
  rawEdges: ReadonlyArray<{ from: string; to: string }>,
  options?: { priorityServices?: readonly string[]; maxNodes?: number },
): MiniTopologyLayout {
  const unique = Array.from(
    new Set(services.map((svc) => svc.trim()).filter(Boolean)),
  );
  if (unique.length === 0) {
    return { nodes: [], edges: [], width: 320, height: 120, hiddenCount: 0 };
  }

  const maxNodes = Math.max(1, options?.maxNodes ?? 12);
  const prioritySet = new Set(options?.priorityServices ?? []);
  const degree = new Map<string, number>();
  for (const edge of rawEdges) {
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }

  let shown = unique;
  if (unique.length > maxNodes) {
    const ranked = unique
      .map((svc, index) => ({
        svc,
        index,
        score:
          (prioritySet.has(svc) ? 100 : 0) +
          (MINI_GATEWAY_RE.test(svc) ? 40 : 0) +
          (degree.get(svc) ?? 0) * 3,
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, maxNodes);
    const keep = new Set(ranked.map((r) => r.svc));
    shown = unique.filter((svc) => keep.has(svc));
  }
  const hiddenCount = unique.length - shown.length;
  const shownSet = new Set(shown);

  const edgeSeen = new Set<string>();
  const validEdges: Array<{ from: string; to: string }> = [];
  for (const edge of rawEdges) {
    if (
      !edge.from ||
      !edge.to ||
      edge.from === edge.to ||
      !shownSet.has(edge.from) ||
      !shownSet.has(edge.to)
    ) {
      continue;
    }
    const key = `${edge.from}->${edge.to}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    validEdges.push({ from: edge.from, to: edge.to });
  }

  const colByService = new Map<string, number>();
  if (validEdges.length > 0) {
    const outAdj = new Map<string, string[]>();
    const inDeg = new Map<string, number>();
    for (const svc of shown) {
      outAdj.set(svc, []);
      inDeg.set(svc, 0);
    }
    for (const e of validEdges) {
      outAdj.get(e.from)!.push(e.to);
      inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    }

    const roots = shown.filter(
      (svc) => (inDeg.get(svc) ?? 0) === 0 || MINI_GATEWAY_RE.test(svc),
    );
    if (roots.length === 0) {
      const seed = shown.slice().sort(
        (a, b) => (outAdj.get(b)?.length ?? 0) - (outAdj.get(a)?.length ?? 0),
      )[0]!;
      roots.push(seed);
    }

    const queue: Array<{ svc: string; depth: number; trail: Set<string> }> = [];
    for (const root of roots) {
      colByService.set(root, 0);
      queue.push({ svc: root, depth: 0, trail: new Set([root]) });
    }
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      for (const next of outAdj.get(cur.svc) ?? []) {
        if (cur.trail.has(next)) continue; // Cycle guard
        const nextDepth = Math.min(3, cur.depth + 1);
        if ((colByService.get(next) ?? -1) < nextDepth) {
          colByService.set(next, nextDepth);
          const nextTrail = new Set(cur.trail);
          nextTrail.add(next);
          queue.push({ svc: next, depth: nextDepth, trail: nextTrail });
        }
      }
    }
    const maxAssigned = Math.max(1, ...Array.from(colByService.values(), (c) => c));
    for (const svc of shown) {
      if (!colByService.has(svc)) {
        colByService.set(
          svc,
          MINI_GATEWAY_RE.test(svc) ? 0 : MINI_SINK_RE.test(svc) ? maxAssigned : 1,
        );
      }
    }
  } else {
    // No static edges yet: group by role into balanced columns (max 4 rows per column)
    for (const svc of shown) {
      colByService.set(
        svc,
        MINI_GATEWAY_RE.test(svc) ? 0 : MINI_SINK_RE.test(svc) ? 2 : 1,
      );
    }
  }

  // Group into contiguous columns and cap rows per column at 4 so tall flat lists wrap cleanly
  const rawCols = Array.from(new Set(colByService.values())).sort((a, b) => a - b);
  const columns: string[][] = [];
  for (const colIdx of rawCols) {
    const members = shown
      .filter((svc) => colByService.get(svc) === colIdx)
      .sort((a, b) => a.localeCompare(b));
    for (let i = 0; i < members.length; i += 4) {
      columns.push(members.slice(i, i + 4));
    }
  }

  const nodeW = 142;
  const nodeH = 34;
  const colGap = 48;
  const rowGap = 14;
  const padX = 16;
  const padY = 18;
  const colCount = Math.max(1, columns.length);
  const maxRows = Math.max(1, ...columns.map((c) => c.length));
  const width = padX * 2 + colCount * nodeW + Math.max(0, colCount - 1) * colGap;
  const height = Math.max(156, padY * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap);

  const nodes: MiniTopologyNode[] = [];
  const nodeByService = new Map<string, MiniTopologyNode>();
  columns.forEach((colServices, colIndex) => {
    const x = padX + colIndex * (nodeW + colGap);
    const colH = colServices.length * nodeH + Math.max(0, colServices.length - 1) * rowGap;
    const startY = Math.round((height - colH) / 2);
    colServices.forEach((svc, rowIndex) => {
      const node: MiniTopologyNode = {
        service: svc,
        col: colIndex,
        x,
        y: startY + rowIndex * (nodeH + rowGap),
        w: nodeW,
        h: nodeH,
      };
      nodes.push(node);
      nodeByService.set(svc, node);
    });
  });

  const edges: MiniTopologyEdge[] = validEdges.flatMap((e) => {
    const a = nodeByService.get(e.from);
    const b = nodeByService.get(e.to);
    if (!a || !b) return [];
    const ay = a.y + a.h / 2;
    const by = b.y + b.h / 2;
    let path: string;
    if (a.col < b.col) {
      const x1 = a.x + a.w;
      const x2 = b.x;
      const c = Math.max(20, (x2 - x1) * 0.5);
      path = `M ${x1} ${ay} C ${x1 + c} ${ay}, ${x2 - c} ${by}, ${x2} ${by}`;
    } else if (a.col === b.col) {
      const x1 = a.x + a.w;
      const bow = x1 + 22;
      path = `M ${x1} ${ay} C ${bow} ${ay}, ${bow} ${by}, ${x1} ${by}`;
    } else {
      const x1 = a.x;
      const x2 = b.x + b.w;
      const archY = Math.max(8, Math.min(a.y, b.y) - 16);
      path = `M ${x1} ${ay} C ${x1 - 22} ${archY}, ${x2 + 22} ${archY}, ${x2} ${by}`;
    }
    return [{ from: e.from, to: e.to, key: `${e.from}->${e.to}`, path }];
  });

  return { nodes, edges, width, height, hiddenCount };
}

/**
 * Scales floating Studio panel typography & controls proportionally when enlarged past its default size,
 * while ensuring effective inner width never drops below minContentWidth so grids/buttons stay crisp.
 */
export function computeStudioPanelZoom(params: {
  width: number;
  height: number | null;
  baseWidth: number;
  baseHeight: number;
  minContentWidth?: number;
  maxZoom?: number;
}): number {
  const { width, height, baseWidth, baseHeight, minContentWidth = 340, maxZoom = 1.6 } = params;
  const wGrow = width > baseWidth ? (width - baseWidth) / baseWidth : 0;
  const hGrow = height != null && height > baseHeight ? (height - baseHeight) / baseHeight : 0;
  if (wGrow <= 0 && hGrow <= 0) return 1;
  const target = 1 + Math.max(wGrow * 0.85, hGrow * 0.45);
  const maxByWidth = Math.max(1, width / minContentWidth);
  return Number(Math.min(maxZoom, maxByWidth, Math.max(1, target)).toFixed(3));
}

export function computeRecommendedScaleLoadRps(
  scaleTargets: ReadonlyArray<{ service: string; count: number }>,
): 15 | 30 | 50 {
  const extraPods = scaleTargets.reduce((sum, item) => sum + Math.max(0, item.count - 1), 0);
  if (extraPods >= 3) return 50;
  if (extraPods >= 2) return 30;
  return 15;
}

export function formatScaleQuotaResources(
  extraPods: number,
  perPodCpu = 0.5,
  perPodMemoryMiB?: number,
): string {
  const cpu = (Math.max(0, extraPods) * perPodCpu).toFixed(1);
  if (perPodMemoryMiB == null || !Number.isFinite(perPodMemoryMiB) || perPodMemoryMiB <= 0) {
    return `${cpu} vCPU`;
  }
  const totalMiB = Math.round(Math.max(0, extraPods) * perPodMemoryMiB);
  const ram =
    totalMiB >= 1024
      ? `${Number((totalMiB / 1024).toFixed(1))} GB RAM`
      : `${totalMiB} MB RAM`;
  return `${cpu} vCPU · ${ram}`;
}
