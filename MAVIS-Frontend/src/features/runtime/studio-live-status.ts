/**
 * Shared trust/status helpers for Studio Live.
 *
 * Kept dependency-free (pure TypeScript) so both Studio Live surfaces and node:test suites can
 * import it without a React runtime. Nothing here grades or invents evidence: trace coverage
 * comes from the Runner-reported traceStatus when present, and otherwise falls back to real
 * telemetry counts with an explicit "unknown coverage" state.
 */

export type StudioLiveLocale = "en" | "vi";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readNumber(source: Record<string, unknown> | null, keys: readonly string[]): number | null {
  if (!source) return null;
  for (const key of keys) {
    const value = asFiniteNumber(source[key]);
    if (value !== null) return value;
  }
  return null;
}

function readString(source: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (!source) return null;
  for (const key of keys) {
    const value = asNonEmptyString(source[key]);
    if (value !== null) return value;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Capacity / slot-full handling                                              */
/* -------------------------------------------------------------------------- */

export const STUDIO_CAPACITY_ERROR_CODES = [
  "USER_ACTIVE_SESSION_LIMIT",
  "RUN_COOLDOWN_ACTIVE",
  "STUDIO_QUEUE_FULL",
  "STUDIO_CAPACITY_FULL",
] as const;

export type StudioCapacityErrorCode = (typeof STUDIO_CAPACITY_ERROR_CODES)[number];
export type StudioCapacityKind =
  | "USER_ACTIVE"
  | "COOLDOWN"
  | "QUEUE_FULL"
  | "CAPACITY_FULL";

export type StudioCapacityNotice = {
  kind: StudioCapacityKind;
  code: StudioCapacityErrorCode;
  activeSessionId: string | null;
  activeSlots: number | null;
  maxSlots: number | null;
  availableSlots: number | null;
  queuedSessions: number | null;
  maxQueuedSessions: number | null;
  oldestWaitSeconds: number | null;
  allocationMode: string | null;
  atCapacity: boolean | null;
  queueFull: boolean | null;
  retryAfterSeconds: number | null;
};

/**
 * Recognize capacity/slot limits only. Unrelated 409s and generic network failures return null so
 * existing error localization stays untouched.
 */
export function classifyStudioCapacityError(error: unknown): StudioCapacityNotice | null {
  if (!error) return null;
  const root = asRecord(error);
  if (!root) return null;
  const unknownRoot = root as Record<string, unknown>;
  const data = asRecord(unknownRoot["data"]);
  const response = asRecord(unknownRoot["response"]);
  const responseData = asRecord(response?.["data"]);
  const detailSources = [
    asRecord(unknownRoot["details"]),
    asRecord(unknownRoot["detail"]),
    asRecord(unknownRoot["metadata"]),
    asRecord(unknownRoot["meta"]),
    asRecord(data?.["details"]),
    data,
    responseData,
  ].filter((item): item is Record<string, unknown> => Boolean(item));
  const mergedDetails: Record<string, unknown> = {};
  for (const source of [...detailSources].reverse()) Object.assign(mergedDetails, source);

  const codeRaw =
    readString(unknownRoot, ["code", "errorCode", "stableCode", "error_code"]) ??
    readString(data, ["code", "errorCode", "stableCode"]) ??
    readString(responseData, ["code", "errorCode", "stableCode"]);
  const code = (codeRaw ?? "").toUpperCase();
  const message =
    readString(unknownRoot, ["message", "error", "detail", "reason"]) ??
    readString(data, ["message", "error"]) ??
    "";

  let kind: StudioCapacityKind | null = null;
  if (code === "USER_ACTIVE_SESSION_LIMIT") kind = "USER_ACTIVE";
  else if (code === "RUN_COOLDOWN_ACTIVE") kind = "COOLDOWN";
  else if (code === "STUDIO_QUEUE_FULL") kind = "QUEUE_FULL";
  else if (code === "STUDIO_CAPACITY_FULL") kind = "CAPACITY_FULL";
  else if (/already have an active Studio Live session|another Studio session is already running/i.test(message)) {
    kind = "USER_ACTIVE";
  } else if (/RUN_COOLDOWN_ACTIVE|cooldown/i.test(message) || /please wait \d+s? before starting another Studio Live/i.test(message)) {
    kind = "COOLDOWN";
  } else if (/STUDIO_QUEUE_FULL|Studio Live queue is full|queue is full/i.test(message)) {
    kind = "QUEUE_FULL";
  } else if (/STUDIO_CAPACITY_FULL|Studio.{0,30}(capacity is full|all .*slots|slots are busy)|all Studio .*slots are busy/i.test(message)) {
    kind = "CAPACITY_FULL";
  }
  if (!kind) return null;

  const activeSlots = readNumber(mergedDetails, [
    "activeSlots",
    "activeSessions",
    "active",
    "inUse",
    "usedSlots",
  ]);
  const maxSlots = readNumber(mergedDetails, [
    "maxSlots",
    "maxActiveSessions",
    "maxActiveStudioSessions",
    "maxActive",
    "maxConcurrent",
    "limit",
    "capacity",
  ]);
  const queuedSessions = readNumber(mergedDetails, [
    "queuedSessions",
    "queueSize",
    "queued",
    "waiting",
    "waitingSessions",
  ]);
  const availableSlots = readNumber(mergedDetails, ["availableSlots", "freeSlots", "remainingSlots"]);
  const maxQueuedSessions = readNumber(mergedDetails, ["maxQueuedSessions", "queueLimit", "maxQueue"]);
  const oldestWaitSeconds = readNumber(mergedDetails, ["oldestWaitSeconds", "oldestWait", "longestWaitSeconds"]);
  const allocationMode = readString(mergedDetails, ["allocationMode"]);
  const readFlag = (key: string): boolean | null => {
    const value = mergedDetails[key];
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return null;
  };
  const activeSessionId =
    readString(mergedDetails, ["activeSessionId", "existingSessionId", "sessionId"]) ??
    readString(root, ["activeSessionId"]);
  let retryAfterSeconds = readNumber(mergedDetails, [
    "retryAfterSeconds",
    "retryAfter",
    "waitSeconds",
    "wait",
  ]);
  if (retryAfterSeconds === null) {
    const rootRetry = asFiniteNumber(unknownRoot["retryAfter"]);
    if (rootRetry !== null) retryAfterSeconds = rootRetry > 1000 ? Math.ceil(rootRetry / 1000) : rootRetry;
  }
  if (retryAfterSeconds === null) {
    const waitMatch = message.match(/wait\s+(\d+)\s*s(?:econds?)?/i);
    if (waitMatch) retryAfterSeconds = Number(waitMatch[1]);
  }
  const defaultCode: StudioCapacityErrorCode =
    kind === "USER_ACTIVE"
      ? "USER_ACTIVE_SESSION_LIMIT"
      : kind === "COOLDOWN"
        ? "RUN_COOLDOWN_ACTIVE"
        : kind === "QUEUE_FULL"
          ? "STUDIO_QUEUE_FULL"
          : "STUDIO_CAPACITY_FULL";
  return {
    kind,
    code: code === "STUDIO_CAPACITY_FULL" || code === "STUDIO_QUEUE_FULL" || code === "USER_ACTIVE_SESSION_LIMIT" || code === "RUN_COOLDOWN_ACTIVE"
      ? (code as StudioCapacityErrorCode)
      : defaultCode,
    activeSessionId,
    activeSlots,
    maxSlots,
    availableSlots,
    queuedSessions,
    maxQueuedSessions,
    oldestWaitSeconds,
    allocationMode,
    atCapacity: readFlag("atCapacity"),
    queueFull: readFlag("queueFull"),
    retryAfterSeconds:
      retryAfterSeconds !== null && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
        ? Math.ceil(retryAfterSeconds)
        : null,
  };
}

export type StudioCapacitySnapshot = {
  activeSessions: number | null;
  maxActiveSessions: number | null;
  availableSlots: number | null;
  queuedSessions: number | null;
  maxQueuedSessions: number | null;
  oldestWaitSeconds: number | null;
  allocationMode: string | null;
  atCapacity: boolean | null;
  queueFull: boolean | null;
  queuePosition: number | null;
};

/** Read the read-only `capacity` snapshot on studioState; falls back to legacy top-level slot fields. */
export function readStudioCapacitySnapshot(source: unknown): StudioCapacitySnapshot | null {
  const root = asRecord(source);
  if (!root) return null;
  const capacity = asRecord(root["capacity"]);
  const readFlag = (value: unknown): boolean | null => {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return null;
  };
  const activeSessions =
    readNumber(capacity, ["activeSessions"]) ?? readNumber(root, ["activeSlots"]);
  const maxActiveSessions =
    readNumber(capacity, ["maxActiveSessions"]) ?? readNumber(root, ["maxSlots"]);
  const queuePosition =
    readNumber(capacity, ["queuePosition"]) ?? readNumber(root, ["queuePosition"]);
  const snapshot: StudioCapacitySnapshot = {
    activeSessions,
    maxActiveSessions,
    availableSlots: readNumber(capacity, ["availableSlots"]),
    queuedSessions: readNumber(capacity, ["queuedSessions"]),
    maxQueuedSessions: readNumber(capacity, ["maxQueuedSessions"]),
    oldestWaitSeconds: readNumber(capacity, ["oldestWaitSeconds"]),
    allocationMode: readString(capacity, ["allocationMode"]),
    atCapacity: readFlag(capacity?.["atCapacity"]),
    queueFull: readFlag(capacity?.["queueFull"]),
    queuePosition,
  };
  const hasAny = Object.values(snapshot).some((value) => value !== null);
  return hasAny ? snapshot : null;
}

export type StudioCapacitySnapshotCopy = {
  label: string;
  detail: string;
  tone: "warn" | "neutral";
};

/** Compact, localized capacity snapshot for the Studio Live header (only real API fields). */
export function getStudioCapacitySnapshotCopy(
  snapshot: StudioCapacitySnapshot | null,
  locale: StudioLiveLocale,
): StudioCapacitySnapshotCopy | null {
  if (!snapshot) return null;
  const vi = locale === "vi";
  const active = snapshot.activeSessions;
  const max = snapshot.maxActiveSessions;
  const queued = snapshot.queuedSessions;
  const maxQueued = snapshot.maxQueuedSessions;
  const oldest = snapshot.oldestWaitSeconds;
  const rem = snapshot.queuePosition;
  const parts: string[] = [];
  if (active !== null && max !== null && max > 0) parts.push(vi ? `Slot ${active}/${max}` : `Slots ${active}/${max}`);
  else if (active !== null && active >= 0) parts.push(vi ? `Slot đang dùng ${active}` : `${active} slots in use`);
  if (snapshot.availableSlots !== null && snapshot.availableSlots >= 0 && max !== null && max > 0) {
    parts.push(vi ? `Còn trống ${snapshot.availableSlots}` : `${snapshot.availableSlots} free`);
  }
  if (queued !== null && queued >= 0) {
    parts.push(vi ? `Chờ ${queued}${maxQueued && maxQueued > 0 ? `/${maxQueued}` : ""}` : `Waiting ${queued}${maxQueued && maxQueued > 0 ? `/${maxQueued}` : ""}`);
  }
  if (oldest !== null && oldest > 0) {
    const wait = oldest >= 60 ? `${Math.floor(oldest / 60)}m ${oldest % 60}s` : `${oldest}s`;
    parts.push(vi ? `Chờ lâu nhất ${wait}` : `Oldest wait ${wait}`);
  }
  if (rem !== null && rem > 0) parts.unshift(vi ? `Hàng đợi #${rem}` : `Queued #${rem}`);
  if (parts.length === 0) return null;
  let label: string;
  if (snapshot.queueFull) label = vi ? "Hàng đợi đầy" : "Queue full";
  else if (rem !== null && rem > 0) label = vi ? `Hàng đợi #${rem}` : `Queued #${rem}`;
  else if (snapshot.atCapacity) label = vi ? `Slot ${active ?? "?"}/${max ?? "?"}` : `Slots ${active ?? "?"}/${max ?? "?"}`;
  else if (queued !== null && queued > 0) label = vi ? `Chờ ${queued}` : `${queued} waiting`;
  else if (active !== null && max !== null && max > 0) label = vi ? `Slot ${active}/${max}` : `Slots ${active}/${max}`;
  else if (snapshot.availableSlots !== null && snapshot.availableSlots >= 0) label = vi ? `Còn ${snapshot.availableSlots} slot` : `${snapshot.availableSlots} slots free`;
  else return null;
  return {
    label,
    detail: parts.join(vi ? " · " : " · "),
    tone: snapshot.queueFull || snapshot.atCapacity || (queued !== null && queued > 0) ? "warn" : "neutral",
  };
}

export type StudioCapacityCopy = {
  title: string;
  body: string;
  hint: string | null;
  retryLabel: string;
  retryDisabled: boolean;
  stopOldLabel: string | null;
  dismissLabel: string;
  metrics: Array<{ label: string; value: string }>;
};

/**
 * Friendly EN/VI copy for a capacity state. No raw backend text is shown. Optional numeric limits
 * are rendered only when the API actually supplied them.
 */
export function getStudioCapacityCopy(
  baseNotice: StudioCapacityNotice | null,
  locale: StudioLiveLocale,
  options?: {
    cooldownRemainingSec?: number;
    isRetrying?: boolean;
    snapshot?: StudioCapacitySnapshot | null;
  },
): StudioCapacityCopy | null {
  if (!baseNotice) return null;
  const snap = options?.snapshot ?? null;
  const notice: StudioCapacityNotice = snap
    ? {
        ...baseNotice,
        activeSlots: baseNotice.activeSlots ?? snap.activeSessions,
        maxSlots: baseNotice.maxSlots ?? snap.maxActiveSessions,
        availableSlots: baseNotice.availableSlots ?? snap.availableSlots,
        queuedSessions: baseNotice.queuedSessions ?? snap.queuedSessions,
        maxQueuedSessions: baseNotice.maxQueuedSessions ?? snap.maxQueuedSessions,
        oldestWaitSeconds: baseNotice.oldestWaitSeconds ?? snap.oldestWaitSeconds,
        allocationMode: baseNotice.allocationMode ?? snap.allocationMode,
        atCapacity: baseNotice.atCapacity ?? snap.atCapacity,
        queueFull: baseNotice.queueFull ?? snap.queueFull,
      }
    : baseNotice;
  const vi = locale === "vi";
  const isRetrying = Boolean(options?.isRetrying);
  const metrics: Array<{ label: string; value: string }> = [];

  const isQueueOrCapacity = notice.kind === "QUEUE_FULL" || notice.kind === "CAPACITY_FULL";
  if (isQueueOrCapacity && notice.queuedSessions !== null && notice.queuedSessions >= 0) {
    metrics.push({
      label: vi ? "Đang chờ trong hàng đợi" : "Waiting in queue",
      value:
        notice.maxQueuedSessions !== null && notice.maxQueuedSessions > 0
          ? `${notice.queuedSessions}/${notice.maxQueuedSessions}`
          : String(notice.queuedSessions),
    });
  }
  if (isQueueOrCapacity && notice.oldestWaitSeconds !== null && notice.oldestWaitSeconds > 0) {
    const s = notice.oldestWaitSeconds;
    metrics.push({
      label: vi ? "Chờ lâu nhất" : "Oldest wait",
      value: s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`,
    });
  }
  if (isQueueOrCapacity && notice.activeSlots !== null && notice.maxSlots !== null && notice.maxSlots > 0) {
    metrics.push({
      label: vi ? "Slot thực hành đang dùng" : "Studio slots in use",
      value: `${notice.activeSlots}/${notice.maxSlots}`,
    });
  } else if (isQueueOrCapacity && notice.activeSlots !== null) {
    metrics.push({
      label: vi ? "Slot thực hành đang dùng" : "Studio slots in use",
      value: String(notice.activeSlots),
    });
  } else if (isQueueOrCapacity && notice.maxSlots !== null && notice.maxSlots > 0) {
    metrics.push({
      label: vi ? "Giới hạn slot thực hành" : "Studio slot limit",
      value: String(notice.maxSlots),
    });
  }
  if (isQueueOrCapacity && notice.availableSlots !== null && notice.availableSlots >= 0 && notice.maxSlots !== null && notice.maxSlots > 0) {
    metrics.push({
      label: vi ? "Slot còn trống" : "Available slots",
      value: String(notice.availableSlots),
    });
  }
  if (isQueueOrCapacity && notice.retryAfterSeconds !== null && notice.retryAfterSeconds > 0) {
    metrics.push({
      label: vi ? "Gợi ý chờ" : "Suggested wait",
      value: `${notice.retryAfterSeconds}s`,
    });
  }

  const dismissLabel = vi ? "Đóng thông báo" : "Dismiss notice";
  if (notice.kind === "USER_ACTIVE") {
    return {
      title: vi
        ? "Bạn đang có một phiên Studio Live khác"
        : "You already have an active Studio Live session",
      body: vi
        ? "Mỗi tài khoản chỉ có thể chạy một phiên Studio Live tại một thời điểm. Hãy dừng phiên cũ trước khi bắt đầu phiên mới."
        : "Only one Studio Live session can run per account at a time. Stop the old session before starting this one.",
      hint: vi
        ? "Nếu bạn chuyển sang bài Lab khác, hãy quay lại bài cũ hoặc dừng phiên đó rồi thử lại."
        : "If you switched Labs by mistake, return to the old Lab or stop that session and try again.",
      retryLabel: isRetrying
        ? vi ? "Đang kiểm tra lại…" : "Checking again…"
        : vi ? "Thử lại" : "Try again",
      retryDisabled: isRetrying,
      stopOldLabel: vi ? "Dừng phiên cũ" : "Stop old session",
      dismissLabel,
      metrics,
    };
  }

  if (notice.kind === "COOLDOWN") {
    const remaining = Math.max(
      0,
      options?.cooldownRemainingSec ?? notice.retryAfterSeconds ?? 0,
    );
    return {
      title: vi
        ? "Vui lòng đợi một chút trước khi bắt đầu Studio"
        : "Please wait a moment before starting Studio",
      body:
        remaining > 0
          ? vi
            ? `Phiên Studio trước vừa kết thúc. Bạn có thể bắt đầu phiên mới sau ${remaining} giây.`
            : `The previous Studio session just ended. You can start a new one in ${remaining} second${remaining === 1 ? "" : "s"}.`
          : vi
            ? "Đã hết thời gian chờ. Bạn có thể thử bắt đầu phiên mới."
            : "The cooldown has finished. Try starting a new session now.",
      hint: vi
        ? "Thời gian chờ giúp Runner không chạy chồng hai phiên liên tiếp."
        : "The short wait keeps the Runner from overlapping consecutive sessions.",
      retryLabel: isRetrying
        ? vi ? "Đang kiểm tra lại…" : "Checking again…"
        : remaining > 0
          ? vi ? `Thử lại sau ${remaining} giây` : `Try again in ${remaining}s`
          : vi ? "Thử lại" : "Try again",
      retryDisabled: remaining > 0 || isRetrying,
      stopOldLabel: null,
      dismissLabel,
      metrics,
    };
  }

  const capacityFull = notice.kind === "CAPACITY_FULL";
  return {
    title: vi
      ? "Studio đang đầy slot thực hành"
      : "Studio practice slots are full",
    body:
      notice.kind === "QUEUE_FULL"
        ? vi
          ? "Tất cả slot thực hành đang bận và hàng đợi đã đầy. Phiên mới chưa được bắt đầu; hãy đợi một chút rồi thử lại."
          : "All Studio practice slots are busy and the queue is full. No new session was started; wait a moment and try again."
        : vi
          ? "Tất cả slot thực hành đang bận. Phiên mới chưa được bắt đầu; hãy đợi một chút rồi thử lại."
          : "All Studio practice slots are busy. No new session was started; wait a moment and try again.",
    hint: capacityFull
      ? vi
        ? "Bài Lab và minh chứng đã lưu vẫn an toàn. Bạn không cần tải lại trang."
        : "Your Lab and saved evidence are safe. You do not need to reload the page."
      : vi
        ? "Hàng đợi sẽ tự giải phóng khi một phiên đang chạy kết thúc. Bạn có thể thử lại ngay sau đó."
        : "The queue clears when a running session ends. You can retry right after that.",
    retryLabel: isRetrying
      ? vi ? "Đang kiểm tra lại…" : "Checking again…"
      : vi ? "Thử lại" : "Try again",
    retryDisabled: isRetrying,
    stopOldLabel: null,
    dismissLabel,
    metrics,
  };
}

/* -------------------------------------------------------------------------- */
/* Trace coverage                                                             */
/* -------------------------------------------------------------------------- */

export const STUDIO_TRACE_STATUSES = ["NONE", "UNAVAILABLE", "PARTIAL", "COMPLETE"] as const;
export type StudioTraceCoverageStatus = (typeof STUDIO_TRACE_STATUSES)[number] | "UNKNOWN";

export type StudioTraceCoverage = {
  status: StudioTraceCoverageStatus;
  /** Canonical value reported by the API, if any (e.g. PARTIAL). */
  rawStatus: string | null;
  evidenceStatus: string | null;
  traceQuality: string | null;
  capturedSpanCount: number | null;
  telemetrySpanCount: number | null;
  observedPairCount: number | null;
  servicesWithSpansCount: number | null;
  totalServiceCount: number | null;
  /** True when receipt status is NONE/UNKNOWN/UNAVAILABLE/absent but live telemetry already shows spans/calls. Receipt COMPLETE/PARTIAL always wins. */
  telemetryDerived: boolean;
  warnings: string[];
};

/** Normalize Runner/API traceStatus tokens. Returns null when the API did not report a known status. */
export function normalizeStudioTraceStatus(raw: unknown): StudioTraceCoverageStatus | null {
  const token = asNonEmptyString(raw)?.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!token) return null;
  if (["COMPLETE", "COMPLETED"].includes(token)) return "COMPLETE";
  if (["PARTIAL", "PARTIALLY_COMPLETE", "INCOMPLETE"].includes(token)) return "PARTIAL";
  if (["NONE", "NO_TRACE", "NO_TRACES", "NOT_COLLECTED", "EMPTY"].includes(token)) return "NONE";
  if (["UNAVAILABLE", "NOT_AVAILABLE", "FAILED", "ERROR", "NO_DATA"].includes(token)) return "UNAVAILABLE";
  return null;
}

/**
 * Derive a truthful coverage summary from studioState/runtimeRead-shaped data.
 * Never computes a coverage percentage: absent traceStatus is UNKNOWN, not COMPLETE/PARTIAL.
 */
export function describeStudioTraceCoverage(source: unknown): StudioTraceCoverage {
  const root = asRecord(source);
  const telemetry = asRecord(root?.["telemetry"]);
  const rawSpans = Array.isArray(telemetry?.["spans"]) ? (telemetry!["spans"] as unknown[]) : [];
  const rawInteractions = Array.isArray(telemetry?.["interactions"]) ? (telemetry!["interactions"] as unknown[]) : [];
  const rawServiceGraph = Array.isArray(telemetry?.["serviceGraph"]) ? (telemetry!["serviceGraph"] as unknown[]) : [];
  const services = Array.isArray(root?.["services"]) ? (root!["services"] as unknown[]) : [];
  const telServices = Array.isArray(telemetry?.["services"]) ? (telemetry!["services"] as unknown[]) : [];

  const rawStatusText =
    readString(root, ["traceStatus"]) ??
    readString(telemetry, ["traceStatus"]) ??
    readString(asRecord(root?.["trace"]), ["status"]);
  const normalized = normalizeStudioTraceStatus(rawStatusText);
  const evidenceStatus = readString(root, ["evidenceStatus"]) ?? readString(telemetry, ["evidenceStatus"]);
  const traceQuality = readString(root, ["traceQuality"]) ?? readString(telemetry, ["traceQuality"]);

  let status: StudioTraceCoverageStatus = normalized ?? "UNKNOWN";
  if (!normalized && evidenceStatus?.toUpperCase() === "UNAVAILABLE" && rawSpans.length === 0) {
    status = "UNAVAILABLE";
  }

  const capturedSpanCount =
    readNumber(root, ["capturedSpanCount", "spanCount"]) ??
    readNumber(telemetry, ["capturedSpanCount", "spanCount"]);
  const telemetrySpanCount = rawSpans.length > 0 ? rawSpans.length : null;
  const pairs = new Set<string>();
  for (const item of rawServiceGraph) {
    const pair = asRecord(item);
    const client = asNonEmptyString(pair?.["client"]);
    const server = asNonEmptyString(pair?.["server"]);
    if (client && server) pairs.add(`${client}->${server}`);
  }
  for (const item of rawInteractions) {
    const pair = asRecord(item);
    const from = asNonEmptyString(pair?.["fromService"]);
    const to = asNonEmptyString(pair?.["toService"]);
    if (from && to) pairs.add(`${from}->${to}`);
  }
  const spanServices = new Set<string>();
  for (const item of rawSpans) {
    const svc = asNonEmptyString(asRecord(item)?.["runtimeService"]);
    if (svc) spanServices.add(svc);
  }
  const totalServiceCount =
    services.length > 0 ? services.length : telServices.length > 0 ? telServices.length : null;
  const rawWarnings = Array.isArray(telemetry?.["warnings"]) ? (telemetry!["warnings"] as unknown[]) : [];
  const warnings = rawWarnings
    .map((item) => asNonEmptyString(item))
    .filter((item): item is string => Boolean(item));

  const hasTelemetryEvidence =
    rawSpans.length > 0 || rawInteractions.length > 0 || rawServiceGraph.length > 0;
  const receiptWins = normalized === "COMPLETE" || normalized === "PARTIAL";
  const telemetryDerived =
    !receiptWins &&
    hasTelemetryEvidence &&
    (normalized === null || normalized === "NONE" || normalized === "UNAVAILABLE");

  return {
    status,
    rawStatus: rawStatusText,
    evidenceStatus,
    traceQuality,
    capturedSpanCount,
    telemetrySpanCount,
    observedPairCount: pairs.size > 0 ? pairs.size : rawInteractions.length > 0 || rawServiceGraph.length > 0 ? 0 : null,
    servicesWithSpansCount: rawSpans.length > 0 ? spanServices.size : null,
    totalServiceCount,
    telemetryDerived,
    warnings,
  };
}

export type StudioTraceCoverageCopy = {
  label: string;
  shortLabel: string;
  explanation: string;
  countsText: string | null;
  tone: "good" | "warn" | "neutral" | "bad";
};

function traceCountsText(coverage: StudioTraceCoverage, vi: boolean): string | null {
  const parts: string[] = [];
  const spanCount = coverage.capturedSpanCount ?? coverage.telemetrySpanCount;
  if (spanCount !== null) {
    parts.push(vi ? `${spanCount} span đã ghi` : `${spanCount} captured span${spanCount === 1 ? "" : "s"}`);
  }
  if (coverage.observedPairCount !== null && coverage.observedPairCount > 0) {
    parts.push(
      vi
        ? `${coverage.observedPairCount} cặp dịch vụ quan sát được`
        : `${coverage.observedPairCount} observed service pair${coverage.observedPairCount === 1 ? "" : "s"}`,
    );
  }
  if (coverage.servicesWithSpansCount !== null && coverage.totalServiceCount !== null) {
    parts.push(
      vi
        ? `${coverage.servicesWithSpansCount}/${coverage.totalServiceCount} dịch vụ có span`
        : `${coverage.servicesWithSpansCount}/${coverage.totalServiceCount} services with spans`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function getStudioTraceCoverageCopy(
  coverage: StudioTraceCoverage,
  locale: StudioLiveLocale,
): StudioTraceCoverageCopy {
  const vi = locale === "vi";
  const countsText = traceCountsText(coverage, vi);
  let explanation: string;
  let tone: StudioTraceCoverageCopy["tone"];
  if (coverage.telemetryDerived) {
    tone = "warn";
    explanation = vi
      ? "Receipt của Runner chưa báo cáo traceStatus cuối cùng, nhưng telemetry trực tiếp đã cho thấy span/cuộc gọi được quan sát trong phiên này. Các cặp xuất hiện trong telemetry này là đã quan sát; cặp chưa xuất hiện không có bằng chứng, và liên kết AI/cấu hình/chưa xác minh không phải bằng chứng."
      : "The Runner receipt has not reported a final trace status yet, but live telemetry already shows observed spans/calls in this session. Pairs appearing in this telemetry are observed; pairs that have not appeared have no proof, and AI/config/unverified links are not proof.";
  } else if (coverage.status === "COMPLETE") {
    tone = "good";
    explanation = vi
      ? "Runner báo độ phủ trace COMPLETE trong phạm vi phiên đã ghi. Chỉ các cặp thực sự xuất hiện trong trace mới là quan hệ đã được chứng minh; cạnh tĩnh, cấu hình hoặc AI suy luận không tự động là bằng chứng."
      : "The Runner reports trace coverage COMPLETE for the captured session scope. Only pairs actually observed in the trace are proven relationships; static, config or AI-inferred links are not proof on their own.";
  } else if (coverage.status === "PARTIAL") {
    tone = "warn";
    explanation = vi
      ? "Độ phủ trace ở mức PARTIAL: chưa ghi nhận đủ mọi dịch vụ hoặc luồng gọi. Các cặp không xuất hiện trong trace KHÔNG có bằng chứng và không được xem là quan hệ đã chứng minh; liên kết AI/cấu hình/chưa xác minh cũng không phải bằng chứng."
      : "Trace coverage is PARTIAL: not all services or call paths were captured. Pairs not present in the observed trace have NO proof and must not be treated as proven relationships; AI, config and unverified links are not proof either.";
  } else if (coverage.status === "NONE") {
    tone = "neutral";
    explanation = vi
      ? "Phiên này chưa ghi nhận trace runtime nào. Chưa có quan hệ runtime nào được chứng minh; liên kết AI/cấu hình/chưa xác minh trong sơ đồ không phải bằng chứng."
      : "No runtime trace has been captured for this session. No runtime relationship is proven yet; AI, config and unverified links in the diagram are not proof.";
  } else if (coverage.status === "UNAVAILABLE") {
    tone = "bad";
    explanation = vi
      ? "Không lấy được trace từ Runner/OpenTelemetry. Chưa thể chứng minh quan hệ runtime nào cho phiên này; liên kết AI/cấu hình/chưa xác minh không phải bằng chứng."
      : "Trace evidence is UNAVAILABLE from the Runner/OpenTelemetry. No runtime relationship can be proven for this session; AI, config and unverified links are not proof.";
  } else {
    tone = "neutral";
    explanation = vi
      ? "Phiên này chưa báo cáo traceStatus nên độ phủ là chưa xác định. Chỉ số span/cặp bên dưới là dữ liệu telemetry thực tế; các cặp chưa xuất hiện không có bằng chứng."
      : "Trace coverage is UNKNOWN because this session has not reported traceStatus yet. The span/pair counts below are real telemetry; pairs that have not appeared have no proof.";
  }
  const token = coverage.status;
  return {
    label: coverage.telemetryDerived
      ? vi
        ? "Độ phủ trace: ĐANG QUAN SÁT TRỰC TIẾP (telemetry)"
        : "Trace coverage: LIVE-OBSERVED (telemetry)"
      : vi
        ? `Độ phủ trace: ${token}`
        : `Trace coverage: ${token}`,
    shortLabel: coverage.telemetryDerived
      ? vi
        ? "Trace đang quan sát"
        : "Trace live-observed"
      : vi
        ? `Trace ${token}`
        : `Trace ${token}`,
    explanation,
    countsText,
    tone,
  };
}

/* -------------------------------------------------------------------------- */
/* Shared evidence wording                                                    */
/* -------------------------------------------------------------------------- */

/** One consistent caveat for Smart Snapshot notes, evidence cards and exported reports. */
export function studioProvenanceCaveat(locale: StudioLiveLocale): string {
  return locale === "vi"
    ? "Chỉ các cặp xuất hiện trong trace thực tế mới là quan hệ đã được chứng minh. Liên kết do AI suy luận, cấu hình/triển khai hoặc chưa xác minh không phải bằng chứng."
    : "Only pairs observed in the actual runtime trace count as proven relationships. AI-inferred, config/deploy and unverified links are not proof.";
}

/** Alias kept readable at evidence call sites. */
export function studioEvidenceProvenanceCaveat(locale: StudioLiveLocale): string {
  return studioProvenanceCaveat(locale);
}
