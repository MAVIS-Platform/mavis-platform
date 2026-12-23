/**
 * LIVE-05 frame pinning helpers (pure, erasable TS for the node test harness).
 *
 * The backend issues a frameId per telemetry frame (sequence + actionRevision embedded in the
 * frame). The frontend remembers observedAt -> frameId for the most recent rendered frames so a
 * snapshot can pin the exact frame on screen BEFORE capture starts, then send that frameId with
 * the capture request. Older clients without a frameId fall back to observedAt on the server.
 */
export const MAX_REMEMBERED_FRAME_IDS = 20;

export interface FrameIdSource {
  observedAt?: string | null | undefined;
  frameId?: string | null | undefined;
}

export interface StateFrameIdSource {
  telemetry?: FrameIdSource | null | undefined;
  telemetryHistory?: ReadonlyArray<FrameIdSource> | null | undefined;
}

/** Remember one observedAt -> frameId mapping, evicting the oldest entries beyond the bound. */
export function rememberFrameId(
  frameIds: Map<string, string>,
  observedAt: string | null | undefined,
  frameId: string | null | undefined,
): void {
  if (!observedAt || !frameId) return;
  frameIds.set(observedAt, frameId);
  while (frameIds.size > MAX_REMEMBERED_FRAME_IDS) {
    const oldest = frameIds.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    frameIds.delete(oldest);
  }
}

export function frameIdForObservedAt(
  frameIds: Map<string, string>,
  observedAt: string | null | undefined,
): string | undefined {
  if (!observedAt) return undefined;
  return frameIds.get(observedAt);
}

/** Remember frameIds carried by a state payload (live telemetry + compact history frames). */
export function rememberStateFrameIds(frameIds: Map<string, string>, state: StateFrameIdSource | null | undefined): void {
  if (!state) return;
  rememberFrameId(frameIds, state.telemetry?.observedAt, state.telemetry?.frameId);
  for (const frame of state.telemetryHistory ?? []) {
    rememberFrameId(frameIds, frame.observedAt, frame.frameId);
  }
}

/**
 * Resolve the frameId to pin for the currently rendered frame: the remembered mapping for the
 * rendered observedAt wins, then the telemetry frameId itself when it describes that same frame.
 */
export function resolvePinnedFrameId(
  frameIds: Map<string, string>,
  rendered: StateFrameIdSource | null | undefined,
): string | undefined {
  const observedAt = rendered?.telemetry?.observedAt;
  const remembered = frameIdForObservedAt(frameIds, observedAt);
  if (remembered) return remembered;
  if (observedAt && rendered?.telemetry?.frameId) return rendered.telemetry.frameId;
  return undefined;
}
