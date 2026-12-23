const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "src", "features", "runtime", name), "utf8");
const readContracts = () => fs.readFileSync(path.join(__dirname, "..", "src", "lib", "api", "contracts.ts"), "utf8");

const {
  MAX_REMEMBERED_FRAME_IDS,
  rememberFrameId,
  frameIdForObservedAt,
  rememberStateFrameIds,
  resolvePinnedFrameId,
} = require("../src/features/runtime/studio-frame-pin.ts");

test("frame pin helper remembers exact observedAt -> frameId and stays bounded", () => {
  const map = new Map();
  rememberFrameId(map, "2026-12-20T10:00:01Z", "session-1");
  assert.equal(frameIdForObservedAt(map, "2026-12-20T10:00:01Z"), "session-1");
  assert.equal(frameIdForObservedAt(map, "2026-12-20T10:00:02Z"), undefined);
  assert.equal(frameIdForObservedAt(map, undefined), undefined);
  // Blank ids never overwrite a known mapping.
  rememberFrameId(map, "2026-12-20T10:00:01Z", "");
  rememberFrameId(map, "", "session-2");
  assert.equal(frameIdForObservedAt(map, "2026-12-20T10:00:01Z"), "session-1");
  for (let i = 2; i <= MAX_REMEMBERED_FRAME_IDS + 5; i++) {
    rememberFrameId(map, `t-${i}`, `session-${i}`);
  }
  assert.equal(map.size, MAX_REMEMBERED_FRAME_IDS);
  assert.equal(frameIdForObservedAt(map, "2026-12-20T10:00:01Z"), undefined);
});

test("frame pin helper seeds from state telemetry and history frames", () => {
  const map = new Map();
  rememberStateFrameIds(map, {
    telemetry: { observedAt: "t2", frameId: "session-2" },
    telemetryHistory: [
      { observedAt: "t1", frameId: "session-1" },
      { observedAt: "t2", frameId: "session-2" },
    ],
  });
  assert.equal(frameIdForObservedAt(map, "t1"), "session-1");
  assert.equal(resolvePinnedFrameId(map, { telemetry: { observedAt: "t2" } }), "session-2");
  // Telemetry frameId is the fallback when the map has no entry for the rendered frame.
  assert.equal(
    resolvePinnedFrameId(new Map(), { telemetry: { observedAt: "t9", frameId: "session-9" } }),
    "session-9",
  );
  // A frameId belonging to a different rendered frame must never be pinned.
  assert.equal(
    resolvePinnedFrameId(map, { telemetry: { observedAt: "t-other", frameId: undefined } }),
    undefined,
  );
});

test("capture pins the rendered frame before encoding and always unfreezes", () => {
  const hook = read("use-studio-session.ts");
  // Pin is resolved from the rendered state before the capture task encodes the image.
  assert.ok(hook.includes("resolvePinnedFrameId(frameIdsByObservedAtRef.current, data)"));
  assert.ok(hook.includes("...(pinnedFrameId ? { frameId: pinnedFrameId } : {}),"));
  assert.ok(hook.includes("observedAt: pinnedObservedAt,"));
  // The render wait happens inside the task, before captureStudioImage encodes the SVG.
  const renderWait = hook.indexOf("requestAnimationFrame(() => resolve())");
  const encode = hook.indexOf("captureStudioImage(graph");
  assert.ok(renderWait > -1 && encode > -1 && renderWait < encode);
  // Freeze is released in a finally covering render, encode and upload failures.
  assert.ok(hook.includes("captureFreezeRef.current = false;"));
  assert.match(hook, /} finally \{[^}]*captureFreezeRef\.current = false;/s);
  // SSE telemetry and state events keep arriving while frozen without mutating the image...
  assert.ok(hook.includes("frozenStateRef.current = parsed.data;"));
  assert.ok(hook.includes("drainFrozenTelemetryRef.current?.();"));
  // ...but their frameIds are still remembered for pinning and video markers.
  assert.ok(hook.includes("payload.frameId ?? nextTelemetry.frameId"));
  assert.ok(hook.includes("videoFirstFrameId"));
  assert.ok(hook.includes("videoLastFrameId"));
});

test("video start/end frame markers flow workbench -> hook -> contracts", () => {
  const workbench = read("live-studio-workbench.tsx");
  assert.ok(workbench.includes("firstFrameId: data.telemetry?.frameId ?? \"\""));
  assert.ok(workbench.includes("...(rec.firstFrameId ? { videoFirstFrameId: rec.firstFrameId } : {})"));
  assert.ok(workbench.includes("...(videoLastFrameId ? { videoLastFrameId } : {})"));
  const contracts = readContracts();
  assert.ok(contracts.includes("videoFirstFrameId: z.string().max(128).optional(),"));
  assert.ok(contracts.includes("videoLastFrameId: z.string().max(128).optional(),"));
  assert.ok(contracts.includes("frameId: z.string().optional(),"));
});
