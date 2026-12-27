"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useApi, useApiMutation, useApiQuery } from "@/hooks/use-api";
import { contracts, type Response as ApiResponse } from "@/lib/api/contracts";
import { ApiError, normalizeError } from "@/lib/errors/api-error";
import { captureStudioImage } from "./studio-observability";
import {
  frameIdForObservedAt,
  rememberFrameId,
  rememberStateFrameIds,
  resolvePinnedFrameId,
} from "./studio-frame-pin";
import type { SmartSnapshotOverlay } from "./studio-smart-snapshot";

type StudioAction =
  | "START"
  | "STOP"
  | "SCALE"
  | "PAUSE"
  | "RESUME"
  | "THROTTLE_CPU"
  | "SET_LOAD"
  | "SET_ENV"
  | "SWAP_VERSION";
type StudioState = ApiResponse<"studioState">;
const TERMINAL_STUDIO_STATUSES = new Set([
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "TIMED_OUT",
  "TIMEDOUT",
  "TIMEOUT",
]);

type StudioReplicaSource = {
  actions: ReadonlyArray<{
    service: string;
    status: string;
    requestedAt?: string | null | undefined;
    completedAt?: string | null | undefined;
    result?: { replicasAfter: number } | null | undefined;
  }>;
  telemetry?: {
    observedAt?: string | null | undefined;
    services: ReadonlyArray<{ service: string; runningReplicas: number }>;
  } | null | undefined;
};

/** Prefer live telemetry replicas once a frame arrives at/after the last confirmed action so post-action crashes show immediately. */
export function resolveRunningReplicas(
  data: StudioReplicaSource | null | undefined,
  service: string,
): number | undefined {
  if (!data || !service) return undefined;
  const lastConfirmed = [...data.actions]
    .reverse()
    .find((item) => item.service === service && item.status === "CONFIRMED");
  const confirmedReplicas = lastConfirmed?.result?.replicasAfter;
  const observedReplicas = data.telemetry?.services.find(
    (item) => item.service === service,
  )?.runningReplicas;
  if (observedReplicas === undefined) return confirmedReplicas;
  if (confirmedReplicas === undefined) return observedReplicas;
  const telemetryMs = data.telemetry?.observedAt ? Date.parse(data.telemetry.observedAt) : NaN;
  const actionIso = lastConfirmed?.completedAt ?? lastConfirmed?.requestedAt;
  const actionMs = actionIso ? Date.parse(actionIso) : NaN;
  if (Number.isFinite(telemetryMs) && Number.isFinite(actionMs) && telemetryMs >= actionMs) {
    return observedReplicas;
  }
  return confirmedReplicas;
}

export function shouldAcceptTelemetryFrame(
  currentObservedAt: string | null | undefined,
  candidateObservedAt: string | null | undefined,
): boolean {
  if (!currentObservedAt || !candidateObservedAt) return true;
  const currentTime = Date.parse(currentObservedAt);
  const candidateTime = Date.parse(candidateObservedAt);
  return !Number.isFinite(currentTime) || !Number.isFinite(candidateTime) || candidateTime > currentTime;
}

/**
 * Shared Live-session state and commands for the card and workbench layouts.
 * Keeping this in one hook prevents the two layouts from drifting apart.
 */
export function useStudioSession(sessionId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [sseConnected, setSseConnected] = useState(false);
  const [sseRetryAttempt, setSseRetryAttempt] = useState(0);
  const [sseExhausted, setSseExhausted] = useState(false);
  const [sseEvicted, setSseEvicted] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
  );
  const [cachedStatus, setCachedStatus] = useState("");
  const [hasSealedReceipt, setHasSealedReceipt] = useState(false);
  const isTerminalCached =
    TERMINAL_STUDIO_STATUSES.has(cachedStatus) &&
    (cachedStatus !== "COMPLETED" || hasSealedReceipt);
  const fastFinishPoll = cachedStatus === "FINISHING" || (cachedStatus === "COMPLETED" && !hasSealedReceipt);
  // SSE healthy for a RUNNING session: frames are pushed in real time, so the 30s visible-tab heartbeat
  // below is the single periodic reconciliation. Disable the useApiQuery poll entirely (it would otherwise
  // run every 1500ms and, with the old refreshMs override, every 8s on top of the 30s heartbeat).
  // Finishing keeps the native 1500ms non-aborting poll; a dropped SSE falls back to polling automatically.
  const sseHealthyRunning = sseConnected && cachedStatus === "RUNNING" && !fastFinishPoll;
  const state = useApiQuery(
    "studioState",
    { sessionId },
    {
      enabled: !!sessionId,
      poll: Boolean(sessionId) && !isTerminalCached && !sseHealthyRunning,
      keepPreviousData: false,
    },
  );
  const action = useApiMutation("studioAction", { suppressToast: true });
  const prediction = useApiMutation("studioPrediction", { suppressToast: true });
  const finish = useApiMutation("studioFinish", { suppressToast: true });
  const cancel = useApiMutation("stopRuntime", { suppressToast: true });
  const capture = useApiMutation("studioCapture", { suppressToast: true });

  const [explanation, setExplanation] = useState("");
  const [capturing, setCapturing] = useState(false);
  const capturePromiseRef = useRef<Promise<void> | null>(null);
  const [actionError, setActionError] = useState<Error | null>(null);
  const [downloadError, setDownloadError] = useState<Error | null>(null);
  const [chaosTarget, setChaosTarget] = useState("");
  const [service, setService] = useState("");
  const [replicas, setReplicas] = useState(2);
  const pending = useRef<{
    actionId: string;
    action: StudioAction;
    service: string;
    replicas?: number;
    cpuPercent?: number;
    targetRps?: number;
    envKey?: string;
    envValue?: string;
    targetImage?: string;
  } | null>(null);
  const prevStatusRef = useRef<string | undefined>(undefined);
  const sawQueuedRef = useRef(false);
  const sendingRef = useRef(false);
  const sseRetryAttemptRef = useRef(0);
  const [cancelledWhileQueued, setCancelledWhileQueued] = useState(false);

  // Reset transient per-session UI state when switching or restarting sessions.
  const resetAction = action.reset;
  const resetPrediction = prediction.reset;
  const resetFinish = finish.reset;
  const resetCancel = cancel.reset;
  const resetCapture = capture.reset;
  useEffect(() => {
    setExplanation("");
    setActionError(null);
    setDownloadError(null);
    setChaosTarget("");
    setSseConnected(false);
    setSseRetryAttempt(0);
    setSseExhausted(false);
    setSseEvicted(false);
    setHasSealedReceipt(false);
    setCancelledWhileQueued(false);
    pending.current = null;
    prevStatusRef.current = undefined;
    sawQueuedRef.current = false;
    sseRetryAttemptRef.current = 0;
    resetAction();
    resetPrediction();
    resetFinish();
    resetCancel();
    resetCapture();
    frameIdsByObservedAtRef.current.clear();
    captureFreezeRef.current = false;
    frozenTelemetryRef.current = [];
    frozenStateRef.current = null;
  }, [sessionId, resetAction, resetPrediction, resetFinish, resetCancel, resetCapture]);

  const data = state.data;
  const latestObservedAtRef = useRef<string | undefined>(undefined);
  latestObservedAtRef.current = data?.telemetry?.observedAt;
  const frameIdsByObservedAtRef = useRef<Map<string, string>>(new Map());
  // Seed observedAt -> frameId from every rendered state so the pinned frame is resolvable even
  // when its frameId arrived via the state payload/history rather than an SSE telemetry event.
  rememberStateFrameIds(frameIdsByObservedAtRef.current, data);
  const captureFreezeRef = useRef(false);
  // Bounded buffer of raw SSE telemetry frames received while a snapshot capture is freezing the UI.
  // They are replayed right after the freeze ends so the newest state is shown without a gap.
  const frozenTelemetryRef = useRef<string[]>([]);
  // Latest full state event received while frozen; applied on drain instead of mutating the frozen image.
  const frozenStateRef = useRef<StudioState | null>(null);
  const drainFrozenTelemetryRef = useRef<(() => void) | null>(null);
  const executionStatus = data?.executionStatus?.toUpperCase() ?? "";
  // The SSE effect below is intentionally not re-created on every status change; read the latest
  // status through a ref so its "status changed" fast-flush branch never compares with a stale closure.
  const executionStatusRef = useRef(executionStatus);
  executionStatusRef.current = executionStatus;
  useEffect(() => {
    setHasSealedReceipt(Boolean(data?.receiptDigest));
    setCachedStatus(
      TERMINAL_STUDIO_STATUSES.has(executionStatus)
        ? executionStatus
        : data?.finishRequested
          ? "FINISHING"
          : executionStatus,
    );
    if (executionStatus === "QUEUED") {
      sawQueuedRef.current = true;
      setCancelledWhileQueued(false);
    } else if (executionStatus === "CANCELLED" && sawQueuedRef.current) {
      setCancelledWhileQueued(true);
    } else if (executionStatus === "RUNNING" || executionStatus === "COMPLETED") {
      sawQueuedRef.current = false;
      setCancelledWhileQueued(false);
    }
  }, [executionStatus, data?.finishRequested, data?.receiptDigest]);

  // Visible-tab heartbeat: refetch /studio/state every 30s (and on tab return) so only visible tabs keep QUEUED/RUNNING sessions alive.
  // While SSE is healthy this is the only periodic state timer (see sseHealthyRunning above).
  const activeHeartbeatStatus =
    executionStatus === "QUEUED" ||
    executionStatus === "READY_FOR_DISPATCH" ||
    executionStatus === "ALLOCATED" ||
    executionStatus === "RUNNING";
  const refetchState = state.refetch;
  useEffect(() => {
    if (!sessionId || !activeHeartbeatStatus) return;
    const pingIfVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void refetchState();
      }
    };
    const timer = window.setInterval(pingIfVisible, 30_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refetchState();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [sessionId, activeHeartbeatStatus, refetchState]);
  // Track real browser offline/online transitions so UI warns immediately even when React Query pauses refetches.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOffline = () => {
      setBrowserOffline(true);
      setSseConnected(false);
    };
    const onOnline = () => {
      setBrowserOffline(false);
      if (sessionId && !isTerminalCached) {
        void refetchState();
      }
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [sessionId, isTerminalCached, refetchState]);
  const streamEnabled =
    Boolean(sessionId) &&
    /^[a-f0-9-]{36}$/i.test(sessionId) &&
    !finish.isPending &&
    !data?.finishRequested &&
    !TERMINAL_STUDIO_STATUSES.has(executionStatus);

  const MAX_SSE_RETRIES = 8;
  const [sseRetryNonce, setSseRetryNonce] = useState(0);
  // Subscribe to live SSE frames from the backend ring buffer; automatically falls back to polling if disconnected.
  useEffect(() => {
    if (!streamEnabled || typeof EventSource === "undefined") {
      setSseConnected(false);
      return;
    }
    let reconnectTimer: number | null = null;
    let connectingWatchdog: number | null = null;
    let authChecking = false;
    let disposed = false;
    const source = new EventSource(
      `/api/backend/analyzer/runtime/sessions/${sessionId}/studio/stream`,
    );
    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (connectingWatchdog !== null) {
        window.clearTimeout(connectingWatchdog);
        connectingWatchdog = null;
      }
    };
    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (sseRetryAttemptRef.current < MAX_SSE_RETRIES) {
        const baseDelayMs = Math.min(30_000, 3_000 * 2 ** sseRetryAttemptRef.current);
        const jitterMs = Math.floor(Math.random() * Math.min(1_000, baseDelayMs * 0.25));
        const delayMs = baseDelayMs + jitterMs;
        sseRetryAttemptRef.current += 1;
        setSseRetryAttempt(sseRetryAttemptRef.current);
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          setSseRetryNonce((n) => n + 1);
        }, delayMs);
      } else {
        setSseExhausted(true);
      }
    };
    connectingWatchdog = window.setTimeout(() => {
      connectingWatchdog = null;
      if (disposed) return;
      if (source.readyState === EventSource.CONNECTING) {
        source.close();
        setSseConnected(false);
        scheduleReconnect();
      }
    }, 15_000);
    const onOpen = () => {
      clearTimers();
      sseRetryAttemptRef.current = 0;
      setSseRetryAttempt(0);
      setSseExhausted(false);
      setSseEvicted(false);
      setSseConnected(true);
    };
    const onEvicted = () => {
      clearTimers();
      setSseConnected(false);
      setSseEvicted(true);
      setSseExhausted(true);
      source.close();
    };
    const onError = () => {
      if (connectingWatchdog !== null) {
        window.clearTimeout(connectingWatchdog);
        connectingWatchdog = null;
      }
      setSseConnected(false);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (source.readyState === EventSource.CLOSED && !authChecking) {
        authChecking = true;
        void fetch("/api/backend/auth/me", { credentials: "same-origin" })
          .then((res) => {
            if (disposed) return;
            if (res.status === 401) {
              source.close();
              setSseExhausted(true);
              return;
            }
            scheduleReconnect();
          })
          .catch(() => {
            if (!disposed) scheduleReconnect();
          })
          .finally(() => {
            authChecking = false;
          });
      }
    };
    const onVisibilityResume = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState !== "visible") {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        return;
      }
      if (source.readyState === EventSource.CLOSED && reconnectTimer === null) {
        sseRetryAttemptRef.current = 0;
        setSseRetryAttempt(0);
        setSseExhausted(false);
        setSseEvicted(false);
        setSseRetryNonce((n) => n + 1);
      }
    };
    let telemetryFlushTimer: number | null = null;
    let pendingTelemetryPayload: {
      telemetry: NonNullable<StudioState["telemetry"]>;
      telemetryReceivedAt?: string | undefined;
      executionStatus?: string | undefined;
      frames: Array<NonNullable<StudioState["telemetryHistory"]>[number]>;
    } | null = null;
    const flushPendingTelemetry = () => {
      telemetryFlushTimer = null;
      // Keep the already-rendered frame stable while a snapshot is being encoded and uploaded.
      // The pending payload is flushed by drainFrozenTelemetry once the freeze is released.
      if (captureFreezeRef.current) return;
      const pending = pendingTelemetryPayload;
      pendingTelemetryPayload = null;
      if (!pending || disposed) return;
      let shouldSyncState = false;
      queryClient.setQueryData<StudioState>(["api", "studioState", { sessionId }], (prev) => {
        if (!prev) return prev;
        const previousObservedAt = prev.telemetry?.observedAt;
        const nextObservedAt = pending.telemetry.observedAt;
        if (!shouldAcceptTelemetryFrame(previousObservedAt, nextObservedAt)) return prev;
        const nextHistory =
          pending.frames.length > 0
            ? [...(prev.telemetryHistory ?? []), ...pending.frames].slice(-300)
            : prev.telemetryHistory;
        const nextStatus =
          typeof pending.executionStatus === "string" && pending.executionStatus.trim()
            ? pending.executionStatus.trim()
            : prev.executionStatus;
        if (
          nextStatus !== prev.executionStatus ||
          ((prev.executionStatus === "ALLOCATED" ||
            prev.executionStatus === "QUEUED" ||
            prev.executionStatus === "READY_FOR_DISPATCH") &&
            pending.telemetry.services.some((svc) => svc.runningReplicas > 0))
        ) {
          shouldSyncState = true;
        }
        return {
          ...prev,
          executionStatus: nextStatus,
          telemetry: pending.telemetry,
          ...(pending.telemetryReceivedAt
            ? { telemetryReceivedAt: pending.telemetryReceivedAt }
            : {}),
          ...(nextHistory ? { telemetryHistory: nextHistory } : {}),
        };
      });
      if (shouldSyncState) {
        void queryClient.invalidateQueries({ queryKey: ["api", "studioState", { sessionId }] });
      }
    };
    const onTelemetry = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(event.data) as {
          telemetry?: unknown;
          telemetryReceivedAt?: string;
          frame?: unknown;
          frameId?: string;
          sequence?: number;
          executionStatus?: string;
        };
        const parsedTelemetry = contracts.studioState.output.shape.telemetry.safeParse(
          payload.telemetry,
        );
        if (!parsedTelemetry.success || !parsedTelemetry.data) return;
        const nextTelemetry = parsedTelemetry.data;
        // Remember observedAt -> frameId even while frozen so the pinned/video markers stay
        // resolvable and the replayed frames keep their exact identity after the freeze ends.
        rememberFrameId(
          frameIdsByObservedAtRef.current,
          nextTelemetry.observedAt,
          payload.frameId ?? nextTelemetry.frameId,
        );
        if (captureFreezeRef.current) {
          // Capture is freezing the rendered frame; keep the newest raw frames (bounded) and replay them
          // when the freeze is released instead of dropping live telemetry for the whole capture.
          const buffered = frozenTelemetryRef.current;
          if (buffered.length >= 12) buffered.shift();
          buffered.push(event.data);
          return;
        }
        const parsedFrame = payload.frame
          ? contracts.studioState.output.shape.telemetryHistory.unwrap().element.safeParse(payload.frame)
          : null;
        if (!pendingTelemetryPayload) {
          pendingTelemetryPayload = {
            telemetry: nextTelemetry,
            telemetryReceivedAt: payload.telemetryReceivedAt,
            executionStatus: payload.executionStatus,
            frames: parsedFrame?.success ? [parsedFrame.data] : [],
          };
        } else {
          if (shouldAcceptTelemetryFrame(pendingTelemetryPayload.telemetry.observedAt, nextTelemetry.observedAt)) {
            pendingTelemetryPayload.telemetry = nextTelemetry;
            if (payload.telemetryReceivedAt) {
              pendingTelemetryPayload.telemetryReceivedAt = payload.telemetryReceivedAt;
            }
          }
          if (payload.executionStatus) {
            pendingTelemetryPayload.executionStatus = payload.executionStatus;
          }
          if (parsedFrame?.success) {
            pendingTelemetryPayload.frames.push(parsedFrame.data);
          }
        }
        const statusChanged =
          typeof payload.executionStatus === "string" &&
          payload.executionStatus.trim() &&
          payload.executionStatus.trim() !== executionStatusRef.current;
        if (statusChanged) {
          if (telemetryFlushTimer !== null) {
            window.clearTimeout(telemetryFlushTimer);
            telemetryFlushTimer = null;
          }
          flushPendingTelemetry();
        } else if (telemetryFlushTimer === null) {
          telemetryFlushTimer = window.setTimeout(flushPendingTelemetry, 200);
        }
      } catch {
        // Ignore malformed frame; fallback polling keeps state consistent.
      }
    };
    const applyStateData = (stateData: StudioState) => {
      rememberStateFrameIds(frameIdsByObservedAtRef.current, stateData);
      queryClient.setQueryData<StudioState>(["api", "studioState", { sessionId }], (prev) => {
          const prevAt = prev?.telemetry?.observedAt;
          const nextAt = stateData.telemetry?.observedAt;
          // A persisted state snapshot can lag behind the live SSE telemetry frame.
          // Never let an older frame roll the RED stats backwards; keep the newer telemetry
          // (and its history) while still applying every other field from the state event.
          if (
            !prevAt ||
            !nextAt ||
            shouldAcceptTelemetryFrame(prevAt, nextAt)
          ) {
            return stateData;
          }
          const prevHistory = prev?.telemetryHistory ?? [];
          const nextHistory = stateData.telemetryHistory ?? [];
          const history = prevHistory.length >= nextHistory.length ? prevHistory : nextHistory;
          return {
            ...stateData,
            telemetry: prev!.telemetry,
            ...(prev?.telemetryReceivedAt
              ? { telemetryReceivedAt: prev.telemetryReceivedAt }
              : {}),
            ...(history.length > 0 ? { telemetryHistory: history } : {}),
          };
        });
    };
    const onState = (event: MessageEvent<string>) => {
      try {
        const parsed = contracts.studioState.output.safeParse(JSON.parse(event.data));
        if (!parsed.success) return;
        rememberStateFrameIds(frameIdsByObservedAtRef.current, parsed.data);
        // While a capture is frozen, never mutate the rendered frame: keep only the newest
        // state event and apply it when the freeze drains (see drainFrozenTelemetry).
        if (captureFreezeRef.current) {
          frozenStateRef.current = parsed.data;
          return;
        }
        applyStateData(parsed.data);
      } catch {
        // Ignore malformed state event.
      }
    };
    const drainFrozenTelemetry = () => {
      const buffered = frozenTelemetryRef.current.splice(0);
      for (const raw of buffered) {
        onTelemetry({ data: raw } as MessageEvent<string>);
      }
      const frozenState = frozenStateRef.current;
      frozenStateRef.current = null;
      if (frozenState) applyStateData(frozenState);
      if (pendingTelemetryPayload && telemetryFlushTimer === null) {
        telemetryFlushTimer = window.setTimeout(flushPendingTelemetry, 0);
      }
    };
    drainFrozenTelemetryRef.current = drainFrozenTelemetry;
    source.addEventListener("open", onOpen);
    source.addEventListener("error", onError);
    source.addEventListener("evicted", onEvicted as EventListener);
    source.addEventListener("telemetry", onTelemetry as EventListener);
    source.addEventListener("state", onState as EventListener);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityResume);
    }
    const onNetworkOnline = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      sseRetryAttemptRef.current = 0;
      setSseRetryAttempt(0);
      setSseExhausted(false);
      setSseEvicted(false);
      if (source.readyState !== EventSource.OPEN) {
        setSseRetryNonce((n) => n + 1);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", onNetworkOnline);
    }
    return () => {
      disposed = true;
      clearTimers();
      if (telemetryFlushTimer !== null) {
        window.clearTimeout(telemetryFlushTimer);
        telemetryFlushTimer = null;
      }
      pendingTelemetryPayload = null;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onNetworkOnline);
      }
      source.removeEventListener("open", onOpen);
      source.removeEventListener("error", onError);
      source.removeEventListener("evicted", onEvicted as EventListener);
      source.removeEventListener("telemetry", onTelemetry as EventListener);
      source.removeEventListener("state", onState as EventListener);
      source.close();
      setSseConnected(false);
      drainFrozenTelemetryRef.current = null;
    };
  }, [sessionId, streamEnabled, queryClient, sseRetryNonce]);
  const services = data?.services ?? [];
  const target = services.includes(service) ? service : (services[0] ?? "");
  const waiting =
    data?.actions.some((item) => item.status === "PENDING" || item.status === "RUNNING") ?? false;
  const hasConfirmedAction = data?.actions.some((item) => item.status === "CONFIRMED") ?? false;
  const runningReplicas = resolveRunningReplicas(data, target);
  const selectedBlock = data?.topology?.blocks.find((block) => block.service === target);
  const canScaleTarget = data?.topology ? selectedBlock?.canScale === true : Boolean(target);
  const busy =
    !data ||
    browserOffline ||
    state.isError ||
    action.isPending ||
    finish.isPending ||
    cancel.isPending ||
    waiting ||
    data.finishRequested ||
    data.executionStatus !== "RUNNING";

  async function send(
    kind: StudioAction,
    targetService = target,
    overrideReplicas?: number,
    cpuPercent?: number,
    targetRps?: number,
    extra?: { envKey?: string; envValue?: string; targetImage?: string },
  ) {
    if (!data || action.isPending || sendingRef.current) return;
    const normalizedService = targetService.trim();
    if (!normalizedService) {
      setActionError(new ApiError("validation", 400, "BAD_REQUEST"));
      return;
    }
    const requestedReplicas = overrideReplicas ?? replicas;
    if (
      kind === "SCALE" &&
      (!Number.isInteger(requestedReplicas) || requestedReplicas < 1 || requestedReplicas > 3)
    ) {
      setActionError(new ApiError("validation", 400, "REPLICA_BOUNDS_EXCEEDED"));
      return;
    }
    if (
      kind === "THROTTLE_CPU" &&
      (cpuPercent === undefined || !Number.isFinite(cpuPercent) || cpuPercent < 1 || cpuPercent > 100)
    ) {
      setActionError(new ApiError("validation", 400, "BAD_REQUEST"));
      return;
    }
    if (
      kind === "SET_LOAD" &&
      (targetRps === undefined || !Number.isFinite(targetRps) || targetRps < 0 || targetRps > 500)
    ) {
      setActionError(new ApiError("validation", 400, "BAD_REQUEST"));
      return;
    }
    sendingRef.current = true;
    if (overrideReplicas !== undefined) {
      setReplicas(requestedReplicas);
    }
    const previous = pending.current;
    const command =
      previous &&
      previous.action === kind &&
      previous.service === normalizedService &&
      previous.replicas === (kind === "SCALE" ? requestedReplicas : undefined) &&
      previous.cpuPercent === (kind === "THROTTLE_CPU" ? cpuPercent : undefined) &&
      previous.targetRps === (kind === "SET_LOAD" ? targetRps : undefined) &&
      previous.envKey === (kind === "SET_ENV" ? extra?.envKey : undefined) &&
      previous.envValue === (kind === "SET_ENV" ? extra?.envValue : undefined) &&
      previous.targetImage === (kind === "SWAP_VERSION" ? extra?.targetImage : undefined)
        ? previous
        : {
            actionId: crypto.randomUUID(),
            action: kind,
            service: normalizedService,
            ...(kind === "SCALE" ? { replicas: requestedReplicas } : {}),
            ...(kind === "THROTTLE_CPU" && cpuPercent !== undefined ? { cpuPercent } : {}),
            ...(kind === "SET_LOAD" && targetRps !== undefined ? { targetRps } : {}),
            ...(kind === "SET_ENV" && extra?.envKey !== undefined && extra?.envValue !== undefined
              ? { envKey: extra.envKey, envValue: extra.envValue }
              : {}),
            ...(kind === "SWAP_VERSION" && extra?.targetImage !== undefined
              ? { targetImage: extra.targetImage }
              : {}),
          };
    pending.current = command;
    setActionError(null);
    try {
      await action.mutateAsync({ sessionId, ...command });
      pending.current = null;
      await state.refetch();
    } catch (error) {
      setActionError(normalizeError(error));
      await state.refetch();
    } finally {
      sendingRef.current = false;
    }
  }

  async function submitPrediction(
    predictedServices: string[],
    rationale: string,
    tiers?: { directServices?: string[]; cascadingServices?: string[] },
  ) {
    if (!data || predictedServices.length === 0) return;
    setActionError(null);
    try {
      await prediction.mutateAsync({
        sessionId,
        predictedServices,
        ...(rationale.trim() ? { rationale: rationale.trim() } : {}),
        ...(tiers?.directServices?.length ? { directServices: tiers.directServices } : {}),
        ...(tiers?.cascadingServices?.length ? { cascadingServices: tiers.cascadingServices } : {}),
      });
      await state.refetch();
    } catch (error) {
      setActionError(normalizeError(error));
      await state.refetch();
    }
  }

  useEffect(() => {
    const status = data?.executionStatus;
    if (!status) return;
    const changed = prevStatusRef.current !== undefined && prevStatusRef.current !== status;
    prevStatusRef.current = status;
    if (changed || status === "COMPLETED" || data?.receiptDigest) {
      void queryClient.invalidateQueries({ queryKey: ["api", "student-lab-studio-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["api", "runtimeReadSessions"] });
      if (status === "COMPLETED" || data?.receiptDigest) {
        void queryClient.invalidateQueries({ queryKey: ["api", "student-lab-context"] });
        void queryClient.refetchQueries({
          queryKey: ["api", "student-lab-studio-sessions"],
          type: "all",
        });
        void queryClient.refetchQueries({
          queryKey: ["api", "student-lab-context"],
          type: "all",
        });
      }
    }
  }, [data?.executionStatus, data?.receiptDigest, queryClient]);

  async function finishStudio() {
    if (finish.isPending) return;
    if (capturePromiseRef.current) {
      await capturePromiseRef.current.catch(() => {});
    }
    setActionError(null);
    try {
      const finished = await finish.mutateAsync({ sessionId });
      // Transition cached state out of LIVE immediately and close SSE before teardown begins.
      if (finished && typeof finished === "object") {
        queryClient.setQueryData<StudioState>(["api", "studioState", { sessionId }], (prev) =>
          prev
            ? {
                ...prev,
                ...(finished as Partial<StudioState>),
                finishRequested: true,
              }
            : (finished as StudioState),
        );
      }
      setCachedStatus((prev) =>
        TERMINAL_STUDIO_STATUSES.has(prev) ? prev : "FINISHING",
      );
    } catch (error) {
      const refreshed = await state.refetch();
      const nextExec = refreshed.data?.executionStatus?.toUpperCase() ?? "";
      if (!refreshed.data?.finishRequested && !TERMINAL_STUDIO_STATUSES.has(nextExec)) {
        setActionError(normalizeError(error));
      }
    } finally {
      await state.refetch();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api", "student-lab-studio-sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["api", "runtimeReadSessions"] }),
        queryClient.invalidateQueries({ queryKey: ["api", "student-lab-context"] }),
      ]);
    }
  }

  async function cancelStudio() {
    if (cancel.isPending) return;
    setActionError(null);
    try {
      await cancel.mutateAsync({ sessionId, action: "cancel" });
    } catch (error) {
      setActionError(normalizeError(error));
    } finally {
      await state.refetch();
      void queryClient.invalidateQueries({ queryKey: ["api", "student-lab-studio-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["api", "runtimeReadSessions"] });
    }
  }

  async function captureSnapshot(
    graph: SVGSVGElement | null,
    options?: {
      smartOverlay?: SmartSnapshotOverlay;
      explanationOverride?: string;
      videoData?: string;
      posterImageData?: string;
      videoFirstObservedAt?: string;
      videoLastObservedAt?: string;
      videoFirstFrameId?: string;
      videoLastFrameId?: string;
    },
  ): Promise<boolean> {
    const finalExplanation = (options?.explanationOverride ?? explanation).trim();
    if (!data || !finalExplanation || capturePromiseRef.current) return false;
    // LIVE-05: freeze the rendered frame while capturing so the screenshot, pinned telemetry
    // frameId and evaluation all describe the same frame; SSE resumes in finally.
    captureFreezeRef.current = true;
    setCapturing(true);
    setDownloadError(null);
    // Snapshot these before yielding so the image, Smart HUD and pinned frame all come from one render.
    const pinnedObservedAt = latestObservedAtRef.current ?? data.telemetry?.observedAt;
    const pinnedFrameId =
      resolvePinnedFrameId(frameIdsByObservedAtRef.current, data) ??
      frameIdForObservedAt(frameIdsByObservedAtRef.current, pinnedObservedAt);
    let succeeded = false;
    const task = (async () => {
      // Wait for the pinned frame to be the rendered one before encoding the image. Kept inside
      // the task so a render failure still lands in the outer finally that always unfreezes.
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
        else resolve();
      });
      try {
        const sessionUser = queryClient.getQueryData<ApiResponse<"session">>([
          "api",
          "session",
          {},
        ])?.user;
        const watermark = {
          studentName: sessionUser?.name,
          studentEmail: sessionUser?.email,
          snapshotIndex: (data.snapshots?.length ?? 0) + 1,
          sessionId,
          capturedAt: new Date().toISOString(),
        };
        let imageData = options?.posterImageData;
        if (!imageData && graph) {
          try {
            imageData = await captureStudioImage(graph, false, watermark, options?.smartOverlay);
          } catch (cause) {
            // A recorded video still carries real evidence with its poster; a still snapshot does not.
            if (!options?.videoData) throw cause;
          }
        }
        if (!imageData && !options?.videoData) {
          throw new ApiError("validation", 422, "STUDIO_SNAPSHOT_CAPTURE_FAILED");
        }
        const videoFirstFrameId =
          options?.videoFirstFrameId ??
          frameIdForObservedAt(frameIdsByObservedAtRef.current, options?.videoFirstObservedAt);
        const videoLastFrameId =
          options?.videoLastFrameId ??
          frameIdForObservedAt(
            frameIdsByObservedAtRef.current,
            options?.videoLastObservedAt ?? pinnedObservedAt,
          );
        const created = await capture.mutateAsync({
          sessionId,
          explanation: finalExplanation,
          ...(imageData ? { imageData } : {}),
          ...(options?.videoData ? { videoData: options.videoData } : {}),
          ...(options?.videoFirstObservedAt ? { videoFirstObservedAt: options.videoFirstObservedAt } : {}),
          ...(options?.videoLastObservedAt ? { videoLastObservedAt: options.videoLastObservedAt } : {}),
          ...(videoFirstFrameId ? { videoFirstFrameId } : {}),
          ...(videoLastFrameId ? { videoLastFrameId } : {}),
          ...(pinnedFrameId ? { frameId: pinnedFrameId } : {}),
          observedAt: pinnedObservedAt,
        });
        const createdId =
          created && typeof created["id"] === "string" ? (created["id"] as string) : null;
        if (createdId && (imageData || options?.videoData)) {
          // Seed immutable snapshot cache so the captured image/video renders immediately in Studio with zero extra round-trip.
          queryClient.setQueryData(["api", "studioSnapshot", { sessionId, snapshotId: createdId }], {
            ...created,
            ...(imageData ? { imageData } : {}),
            ...(options?.videoData ? { videoData: options.videoData, hasVideo: true } : {}),
          });
        }
        succeeded = true;
        setExplanation("");
        await queryClient.invalidateQueries({ queryKey: ["api", "studioState", { sessionId }] });
        void queryClient.invalidateQueries({ queryKey: ["api", "student-lab-studio-sessions"] });
        await state.refetch();
      } catch (error) {
        setDownloadError(normalizeError(error));
      }
    })();
    capturePromiseRef.current = task;
    try {
      await task;
    } catch (error) {
      // Render/pin failures before the inner try must surface and still release the freeze.
      setDownloadError(normalizeError(error));
    } finally {
      // Always unfreeze on success AND error so live SSE frames are never stuck behind a dead capture.
      capturePromiseRef.current = null;
      captureFreezeRef.current = false;
      drainFrozenTelemetryRef.current?.();
      setCapturing(false);
    }
    return succeeded;
  }

  async function downloadReceipt() {
    setDownloadError(null);
    try {
      const evidence = await api.execute("studioReceipt", { sessionId });
      downloadJson(evidence, `studio-receipt-${sessionId}.json`);
    } catch (error) {
      setDownloadError(normalizeError(error));
    }
  }

  async function downloadSnapshot(snapshotId: string) {
    setDownloadError(null);
    try {
      const evidence = await api.execute("studioSnapshot", { sessionId, snapshotId });
      downloadJson(evidence, `studio-evidence-${snapshotId}.json`);
    } catch (error) {
      setDownloadError(normalizeError(error));
    }
  }

  function reconnectStream() {
    sseRetryAttemptRef.current = 0;
    setSseRetryAttempt(0);
    setSseExhausted(false);
    setSseEvicted(false);
    setSseRetryNonce((n) => n + 1);
    if (sessionId && !isTerminalCached) {
      void refetchState({ cancelRefetch: false });
    }
  }

  return {
    state,
    sseConnected,
    sseRetryAttempt,
    sseExhausted,
    sseEvicted,
    reconnectStream,
    browserOffline,
    cancelledWhileQueued,
    data,
    services,
    target,
    service,
    setService,
    replicas,
    setReplicas,
    waiting,
    hasConfirmedAction,
    runningReplicas,
    selectedBlock,
    canScaleTarget,
    busy,
    action,
    prediction,
    finish,
    cancel,
    capture,
    explanation,
    setExplanation,
    capturing,
    actionError,
    downloadError,
    setDownloadError,
    chaosTarget,
    setChaosTarget,
    send,
    submitPrediction,
    finishStudio,
    cancelStudio,
    captureSnapshot,
    downloadReceipt,
    downloadSnapshot,
  };
}

function downloadJson(evidence: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
