const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "src", "features", "runtime", name), "utf8");

test("Studio recording: pause-safe clock, robust stop and live HUD", () => {
  const recording = read("studio-recording.ts");

  // Overlay is resolved every frame so action captions update while the clip is recording.
  assert.ok(recording.includes("getSmartOverlay?: () => SmartSnapshotOverlay | undefined;"));
  assert.ok(recording.includes("const currentOverlay = () => options?.getSmartOverlay?.() ?? options?.smartOverlay;"));

  // Hidden tabs throttle timers; pause the recorder/clock rather than producing a 1fps frozen clip.
  assert.ok(recording.includes("recorder.pause();"));
  assert.ok(recording.includes("recorder.resume();"));
  assert.ok(recording.includes("const pausedAt = elapsedMs();"));
  assert.ok(recording.includes("activeElapsedMs = pausedAt;"));
  assert.ok(recording.includes('document.addEventListener("visibilitychange", handleVisibilityChange);'));
  assert.ok(recording.includes("elapsedMs,"));
  assert.ok(recording.includes("isPaused: () => hiddenPaused,"));

  // stop() no longer depends on a successful final draw or on a browser onstop event arriving.
  assert.ok(recording.includes("async function waitForRecorderStop()"));
  assert.ok(recording.includes("if (stopped && stopped.size > 0) blob = stopped;"));
  assert.ok(recording.includes("if (blob.size === 0 && chunks.length > 0)"));
  assert.ok(recording.includes("void complete.catch(() => undefined);"));
  assert.ok(recording.includes("const stopTracks = () => stream.getTracks().forEach((track) => track.stop());"));
  assert.ok(recording.includes("frozenElapsedMs = durationMs;"));
  assert.ok(recording.includes("capturePosterSnapshot();"));
  assert.ok(recording.includes("timer = window.setTimeout(tick, delay);"));

  // Optional microphone narration is mixed into the same MediaRecorder stream with audio codecs.
  assert.ok(recording.includes("audioTrack?: MediaStreamTrack | null;"));
  assert.ok(recording.includes("stream.addTrack(requestedAudio);"));
  assert.ok(recording.includes("audioBitsPerSecond: 64_000"));
  assert.ok(recording.includes('"video/webm;codecs=vp8,opus"'));
  assert.ok(recording.includes('"video/mp4;codecs=avc1.42E01E,mp4a.40.2"'));
});

test("Studio recording: auto-stop uses latest state and never discards an active clip", () => {
  const workbench = read("live-studio-workbench.tsx");

  // The interval is created once; using the render closure directly uploaded the old state after 20s.
  assert.ok(workbench.includes("const stopAndSaveLiveReplayRef = useRef<() => Promise<void>>(async () => {});"));
  assert.ok(workbench.includes("void stopAndSaveLiveReplayRef.current();"));
  assert.ok(workbench.includes("stopAndSaveLiveReplayRef.current = stopAndSaveLiveReplay;"));
  assert.ok(workbench.includes("videoRecorderRef.current?.elapsedMs?.() ?? Math.max(0, performance.now() - started)"));

  // Finish cannot silently destroy the recorder: the user must stop & save the clip first.
  assert.ok(workbench.includes("Stop and save the 3D recording before finishing Studio."));
  assert.match(workbench, /recordingSteps > 0 \|\|\s+waiting \|\|/);
  assert.ok(workbench.includes("window.addEventListener(\"beforeunload\", onBeforeUnload);"));

  // Saving resets the recording UI in finally, including failures, and reports real fallback reasons.
  assert.match(workbench, /setRecordingSteps\(0\);\s+setRecordingSeconds\(0\);\s+savingReplayRef\.current = false;/);
  assert.ok(workbench.includes("REPLAY_VIDEO_FAILED_LOCAL_ONLY"));
  assert.ok(workbench.includes("if (savingReplayRef.current || videoRecorderRef.current || startingRecordingRef.current) return;"));
  assert.ok(workbench.includes("if (savingReplayRef.current || videoRecorderRef.current) {"));
  assert.ok(workbench.includes("recordingSessionRef.current = activeSessionId;"));
  assert.ok(workbench.includes("getSmartOverlay: () => activeSmartOverlayRef.current,"));
});


test("WebM duration repair adds finite duration and keeps the unknown Segment size", async () => {
  const { withWebmDuration } = require("../src/features/runtime/studio-webm-duration.ts");
  const header = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0, 0, 0, 0];
  const segmentId = [0x18, 0x53, 0x80, 0x67];
  const unknownSegmentSize = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  const infoId = [0x15, 0x49, 0xa9, 0x66];
  // Info: TimecodeScale = 1,000,000ns (1ms) + a minimal WritingApp "abc".
  const infoPayload = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x4d, 0x80, 0x83, 0x61, 0x62, 0x63];
  const raw = Uint8Array.from([...header, ...segmentId, ...unknownSegmentSize, ...infoId, 0x80 | infoPayload.length, ...infoPayload]);
  const original = new Blob([raw], { type: "video/webm" });
  const repaired = await withWebmDuration(original, 1500);
  assert.notEqual(repaired, original);
  const bytes = new Uint8Array(await repaired.arrayBuffer());
  assert.equal(bytes.length, raw.length + 11);

  // Segment size stays the original unknown-size VINT; MediaRecorder Clusters inside are unknown-size too.
  const segSizePos = header.length + segmentId.length;
  assert.deepEqual(Array.from(bytes.slice(segSizePos, segSizePos + 8)), [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  // Info size 13 -> 24 (still a one-byte VINT): 0x80 | 24 = 0x98.
  assert.equal(bytes[segSizePos + 8 + 4], 0x98);
  const durationPos = segSizePos + 8 + 4 + 1 + infoPayload.length;
  assert.deepEqual(Array.from(bytes.slice(durationPos, durationPos + 3)), [0x44, 0x89, 0x88]);
  const durationValue = new DataView(bytes.buffer, bytes.byteOffset + durationPos + 3, 8).getFloat64(0, false);
  assert.equal(durationValue, 1500);

  // A second pass updates the existing Duration instead of inserting another element.
  const updated = await withWebmDuration(repaired, 2000);
  assert.equal(updated.size, repaired.size);
  const updatedBytes = new Uint8Array(await updated.arrayBuffer());
  const updatedDuration = new DataView(updatedBytes.buffer, updatedBytes.byteOffset + durationPos + 3, 8).getFloat64(0, false);
  assert.equal(updatedDuration, 2000);
  const notWebm = new Blob(["not a webm"], { type: "video/mp4" });
  assert.equal(await withWebmDuration(notWebm, 1000), notWebm);
});


test("Studio recording: microphone narration and SPA unmount save", () => {
  const workbench = read("live-studio-workbench.tsx");
  assert.ok(workbench.includes("const [micEnabled, setMicEnabled] = useState(false);"));
  assert.ok(workbench.includes("navigator.mediaDevices?.getUserMedia"));
  assert.ok(workbench.includes("audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }"));
  assert.ok(workbench.includes("if (!audioTrack) {"));
  assert.ok(workbench.includes("beginLiveReplayRecordingRef.current(audioTrack);"));
  assert.ok(workbench.includes("recordingStarting"));
  assert.ok(workbench.includes("aria-pressed={micEnabled}"));
  assert.ok(workbench.includes("activeSessionIdRef.current !== requestedSession"));
  // Route changes unmount the workbench; the cleanup must use the real save flow instead of only stopping tracks.
  assert.match(workbench, /if \(replayCaptureRef\.current\) \{[\s\S]{0,240}void stopAndSaveLiveReplayRef\.current\(\);/);
});
