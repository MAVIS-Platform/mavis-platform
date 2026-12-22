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
