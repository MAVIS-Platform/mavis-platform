/**
 * Pure helpers behind the Studio live edge badges.
 *
 * OTel serviceGraph rows (rps + p95, flushed by the collector every couple of seconds and held by the
 * Runner scraper for a bounded stale window) and trace interactions (one span duration per example
 * request) arrive as two independent streams. A serviceGraph scrape can briefly omit an edge (first
 * baseline scrape, staggered collector flush, store TTL expiry). Falling back to one span duration on
 * those frames flips a live badge between "0.5 rps · 10ms" and "51 ms" (and changes its width every
 * repaint), which reads as a blinking wire. Keep the last serviceGraph row for a short grace period so
 * a live edge stays on one metric vocabulary while its traffic is still being observed.
 */

export type StudioServiceGraphRow = {
  client: string;
  server: string;
  rps: number;
  errorRatePercent: number;
  p95Ms?: number | null | undefined;
  errorsPerSec?: number | undefined;
  stale?: boolean | undefined;
};

/** Same grace the 3D wire continuity cache already uses when an observed pair is temporarily absent. */
export const STUDIO_EDGE_GRAPH_HOLD_MS = 12_000;

export type StudioEdgeGraphHold = {
  sessionId: string;
  byPair: Map<string, { row: StudioServiceGraphRow; seenAtMs: number }>;
};

export function createStudioEdgeGraphHold(): StudioEdgeGraphHold {
  return { sessionId: "", byPair: new Map() };
}

/**
 * Returns the current serviceGraph rows overlaid on the last rows seen within the grace window.
 * Callers must use the fresh `serviceGraph` array (not this map) to discover brand-new edges; the
 * retained rows only smooth label lookup for pairs that are still being observed via trace spans.
 */
export function holdStudioServiceGraph(
  hold: StudioEdgeGraphHold,
  sessionId: string,
  rows: ReadonlyArray<StudioServiceGraphRow> | null | undefined,
  observedAtMs: number,
  holdMs = STUDIO_EDGE_GRAPH_HOLD_MS,
): ReadonlyMap<string, StudioServiceGraphRow> {
  if (hold.sessionId !== sessionId) {
    hold.sessionId = sessionId;
    hold.byPair.clear();
  }
  const frameMs = Number.isFinite(observedAtMs) ? observedAtMs : Date.now();
  const sticky = new Map<string, StudioServiceGraphRow>();
  for (const [pair, entry] of [...hold.byPair]) {
    if (frameMs - entry.seenAtMs <= holdMs) sticky.set(pair, entry.row);
    else hold.byPair.delete(pair);
  }
  for (const row of rows ?? []) {
    if (!row.client || !row.server || !Number.isFinite(row.rps)) continue;
    const pair = `${row.client}->${row.server}`;
    sticky.set(pair, row);
    hold.byPair.set(pair, { row, seenAtMs: frameMs });
  }
  return sticky;
}

/**
 * One badge formatter so a healthy live edge never switches between "rps · p95" and "single span ms"
 * just because a scrape frame omitted its serviceGraph row. The ms-only branch remains the initial
 * fallback for a pair that has never reported serviceGraph metrics.
 */
export function formatStudioEdgeLatencyLabel(
  sg: StudioServiceGraphRow | null | undefined,
  durationNanoseconds?: string | null,
  simulated = false,
): string | null {
  if (sg) {
    return `${Number(sg.rps.toFixed(1))} rps${sg.p95Ms != null ? ` · ${Math.round(sg.p95Ms)}ms` : ""}`;
  }
  const ns = durationNanoseconds?.trim();
  if (!ns) return null;
  const durationMs = Number(ns) / 1_000_000;
  if (!Number.isFinite(durationMs) || durationMs < 0) return null;
  const prefix = simulated ? "≈ " : "";
  return `${prefix}${durationMs > 0 && durationMs < 0.1 ? "<0.1" : Number(durationMs.toFixed(durationMs < 10 ? 1 : 0))} ms`;
}

export type StudioEdgeHealthSeverity = "healthy" | "degraded" | "down";

export type StudioEdgeHealthState = {
  severity: StudioEdgeHealthSeverity;
  down: boolean;
  degraded: boolean;
  goodErrorStreak: number;
  p95Windows: number[];
  errorWindows: number[];
  lastSeenAtMs: number;
};

export type StudioEdgeHealthTracker = {
  sessionId: string;
  byPair: Map<string, StudioEdgeHealthState>;
};

export const STUDIO_EDGE_HEALTH_WINDOW = 3;
export const STUDIO_EDGE_P95_DEGRADED_MS = 250;
// Recover at the same 250ms threshold after the 3-window mean clears. A lower 220ms band made a
// healthy recovered edge (real p95 ~235-243ms) stay amber forever because its baseline is above 220.
export const STUDIO_EDGE_P95_RECOVERED_MS = 250;
export const STUDIO_EDGE_ERROR_DEGRADED_PERCENT = 1;
export const STUDIO_EDGE_ERROR_RECOVERED_PERCENT = 0.5;
export const STUDIO_EDGE_ERROR_DOWN_PERCENT = 5;

export function createStudioEdgeHealthTracker(): StudioEdgeHealthTracker {
  return { sessionId: "", byPair: new Map() };
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function classifyEdgeHealth(state: StudioEdgeHealthState): StudioEdgeHealthSeverity {
  if (state.down) return "down";
  return state.degraded ? "degraded" : "healthy";
}

function applyFreshHealthSample(state: StudioEdgeHealthState, row: StudioServiceGraphRow): void {
  const p95 = row.p95Ms;
  if (typeof p95 === "number" && Number.isFinite(p95)) {
    state.p95Windows.push(Math.max(0, p95));
    while (state.p95Windows.length > STUDIO_EDGE_HEALTH_WINDOW) state.p95Windows.shift();
  }
  const errorRate = Number.isFinite(row.errorRatePercent) ? Math.max(0, row.errorRatePercent) : 0;
  state.errorWindows.push(errorRate);
  while (state.errorWindows.length > STUDIO_EDGE_HEALTH_WINDOW) state.errorWindows.shift();

  const recentHighErrors = state.errorWindows.filter((value) => value >= STUDIO_EDGE_ERROR_DOWN_PERCENT).length;
  if (errorRate < 2) state.goodErrorStreak += 1;
  else state.goodErrorStreak = 0;

  // A single hard failure (>=50%, e.g. the only request at 1 RPS) turns red immediately;
  // lower observations need repetition. Recovery always needs two calm windows.
  if (!state.down) {
    if (errorRate >= 50 || (errorRate >= STUDIO_EDGE_ERROR_DOWN_PERCENT && recentHighErrors >= 2)) {
      state.down = true;
    }
  } else if (state.goodErrorStreak >= 2) {
    state.down = false;
  }

  const smoothedP95 = average(state.p95Windows);
  const smoothedError = average(state.errorWindows) ?? 0;
  const p95Threshold = state.degraded ? STUDIO_EDGE_P95_RECOVERED_MS : STUDIO_EDGE_P95_DEGRADED_MS;
  const errorThreshold = state.degraded
    ? STUDIO_EDGE_ERROR_RECOVERED_PERCENT
    : STUDIO_EDGE_ERROR_DEGRADED_PERCENT;
  state.degraded =
    (smoothedP95 !== null && smoothedP95 >= p95Threshold) || smoothedError >= errorThreshold;
  state.severity = classifyEdgeHealth(state);
}

/**
 * Smoothed edge health for live wires. Fresh serviceGraph windows feed a 3-window classifier with
 * a 250ms p95 threshold and 5%/1%/0.5% error bands; stale replay rows keep the
 * previous decided state instead of triggering a color flip. Returns null until the first sample.
 */
export function resolveStudioEdgeHealth(
  tracker: StudioEdgeHealthTracker,
  sessionId: string,
  pair: string,
  row: StudioServiceGraphRow | null | undefined,
  observedAtMs: number,
  holdMs = STUDIO_EDGE_GRAPH_HOLD_MS,
): StudioEdgeHealthSeverity | null {
  if (tracker.sessionId !== sessionId) {
    tracker.sessionId = sessionId;
    tracker.byPair.clear();
  }
  const nowMs = Number.isFinite(observedAtMs) ? observedAtMs : Date.now();
  let state = tracker.byPair.get(pair);
  if (state && nowMs - state.lastSeenAtMs > holdMs) {
    tracker.byPair.delete(pair);
    state = undefined;
  }
  if (row) {
    if (!state) {
      state = {
        severity: "healthy",
        down: false,
        degraded: false,
        goodErrorStreak: 0,
        p95Windows: [],
        errorWindows: [],
        lastSeenAtMs: nowMs,
      };
      tracker.byPair.set(pair, state);
      applyFreshHealthSample(state, row);
    } else if (!row.stale) {
      applyFreshHealthSample(state, row);
      state.lastSeenAtMs = nowMs;
    }
  }
  return state?.severity ?? null;
}
