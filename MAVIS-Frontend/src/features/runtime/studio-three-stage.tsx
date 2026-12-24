"use client";

import { memo, useEffect, useRef, useState } from "react";
import type * as THREE from "three";
import { useLocale } from "@/lib/i18n/locale-context";
import { STUDIO_STYLES, type StudioNodeVisualPalette, type StudioStyleId } from "./studio-styles";
import { computeFocusCameraFraming } from "./studio-smart-snapshot";
import { StudioEdgeEvidenceTooltip } from "./studio-provenance-legend";
import {
  buildStudioEdgeEvidence,
  clampStudioTooltipPosition,
  estimateStudioTextWidth,
  resolveStudioProvenanceKind,
  type StudioProvenanceKind,
} from "./studio-provenance";

export type StudioThreeNode = {
  id: string;
  label: string;
  archetype: "DATABASE" | "GATEWAY" | "QUEUE" | "SERVICE";
  stereotype?: string | undefined;
  tier?: number | undefined;
  wx: number;
  wz: number;
  replicas: number;
  isStopped: boolean;
  isPaused?: boolean | undefined;
  isCritical: boolean;
  isWarning: boolean;
  isSelected: boolean;
  isDropTarget: boolean;
  ramPct?: number | null | undefined;
  cpuPct?: number | null | undefined;
  cpuThrottlePct?: number | null | undefined;
  cpuQuotaUtilPct?: number | null | undefined;
  ramLabel?: string | null | undefined;
  badgeOverride?: string | null | undefined;
  palette: StudioNodeVisualPalette;
};

export type StudioThreeEdge = {
  id: string;
  from: string;
  to: string;
  kind: "static" | "observed";
  color: string;
  dashed: boolean;
  protocol?: string | null | undefined;
  isAsync?: boolean | undefined;
  rps?: number | null | undefined;
  label?: string | null;
  isSevered?: boolean;
  isDegraded?: boolean;
  speedSec?: number;
  uncertain?: boolean | undefined;
  resolutionStatus?: string | undefined;
  evidenceBasis?: string | undefined;
  originLayer?: string | undefined;
  serverMatch?: string | undefined;
  provenanceKind?: StudioProvenanceKind | undefined;
  httpStatus?: number | null | undefined;
  errorRatePercent?: number | null | undefined;
};

export type StudioThreeBounds = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

export type StudioThreeStageProps = {
  nodes: readonly StudioThreeNode[];
  edges: readonly StudioThreeEdge[];
  deckBounds: StudioThreeBounds;
  camera: { yaw: number; pitch: number };
  zoom: number;
  pan: { x: number; y: number };
  styleId: StudioStyleId;
  busy?: boolean;
  showNodeTags?: boolean;
  showEdgeTags?: boolean;
  onCameraChange: (next: { yaw: number; pitch: number }) => void;
  onZoomChange: (next: number) => void;
  onPanChange: (next: { x: number; y: number }) => void;
  onMoveNode?: (service: string, deltaWx: number, deltaWz: number) => void;
  onSelect: (service: string) => void;
  onSelectEdge?: (edge: { id: string; from: string; to: string }) => void;
  onDropTool?: (toolId: string, service: string) => void;
  onReadyChange?: (ready: boolean) => void;
  /** CSS pixels occupied by a floating right-side panel; the scene is shifted left by this much so buildings stay visible. */
  rightPanelInsetPx?: number;
  /** CSS pixels occupied by the floating left tool rail; the scene shifts right so top-left labels stay clear of it. */
  leftRailInsetPx?: number;
};

const WORLD_SCALE = 1 / 82;
const THREE_PITCH_MIN = 0.34;
const THREE_PITCH_MAX = 1.38;
const THREE_ZOOM_MIN = 0.45;
const THREE_ZOOM_MAX = 2.2;

export function computeNextWheelZoom(
  currentZoom: number,
  deltaY: number,
  deltaMode = 0,
  ctrlKey = false,
): number {
  const pixelDelta = deltaMode === 1 ? deltaY * 24 : deltaMode === 2 ? deltaY * 180 : deltaY;
  const clampedDelta = Math.max(-160, Math.min(160, pixelDelta));
  const sensitivity = ctrlKey ? 0.0045 : 0.0018;
  const next = currentZoom * Math.exp(-clampedDelta * sensitivity);
  return Math.max(THREE_ZOOM_MIN, Math.min(THREE_ZOOM_MAX, next));
}

/**
 * Base camera distance that fits the whole deck both vertically and horizontally.
 * The vertical term preserves the historical wide-aspect framing; the horizontal
 * term pulls the camera back on narrow (sidebar) viewports so edge buildings such
 * as payment are not cropped at session start. Capped so ultra-narrow panes stay usable.
 */
/**
 * Computes balanced camera distance & true half-delta horizontal shift for floating left/right panels.
 * Unlike shifting by 100% of the inset (which pushes the scene twice as far left and clips minX=0),
 * shifting by (rightInset - leftInset) / 2 centers the topology precisely inside the unobstructed band.
 * Zooming above 1.05 smoothly blends fitScale back to 1 so smart-focus zoom glides stay tight.
 */
export function computeInsetCameraFraming(
  viewW: number,
  rightInsetPx: number,
  leftInsetPx: number,
  dist: number,
  fovDeg: number,
  aspect: number,
  zoom = 1,
): { fitScale: number; effDist: number; shift: number } {
  const r = Math.max(0, Number.isFinite(rightInsetPx) ? rightInsetPx : 0);
  const l = Math.max(0, Number.isFinite(leftInsetPx) ? leftInsetPx : 0);
  const totalInset = r + l;
  if (totalInset <= 0.5) {
    return { fitScale: 1, effDist: dist, shift: 0 };
  }
  const safeViewW = Math.max(1, Number.isFinite(viewW) ? viewW : 1);
  const unobscuredW = Math.max(safeViewW * 0.42, safeViewW - totalInset);
  const rawFitScale = Math.min(1.65, Math.max(1, (safeViewW * 0.84) / unobscuredW));
  const zoomBlend = Math.max(0, Math.min(1, (1.35 - zoom) / 0.3));
  const fitScale = 1 + (rawFitScale - 1) * zoomBlend;
  const effDist = dist * fitScale;
  const tanHalfFov = Math.tan((fovDeg * Math.PI) / 360);
  const visibleW = 2 * effDist * tanHalfFov * Math.max(0.1, aspect);
  const shift = (((r - l) / 2) / safeViewW) * visibleW;
  return { fitScale, effDist, shift };
}

export function computeStudioBaseDistance(stageSpan: number, aspect: number): number {
  const vertical = Math.max(13.0, stageSpan * 1.32);
  const safeAspect = Math.max(0.5, Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6);
  const horizontal = Math.min(Math.max(13.0, (stageSpan * 2.05) / safeAspect), vertical * 1.9);
  return Math.max(vertical, horizontal);
}

export function computeNodeLabelPlacement(
  yaw: number,
  pitch: number,
  zoom: number,
  baseY: number,
): { x: number; y: number; z: number; scale: number } {
  const pitchFactor = Math.max(0, Math.min(1.2, (pitch - 0.42) / 0.72));
  const zoomFactor = Math.max(0, Math.min(1, (zoom - 1.15) / 0.85));
  // Slide floating service tag toward the block's upper-back rim (away from camera) so top-deck stats stay readable
  const rimShift = 0.24 + pitchFactor * 0.52 + zoomFactor * 0.34;
  return {
    x: -Math.sin(yaw) * rimShift,
    y: baseY + 0.06 + zoomFactor * 0.08,
    z: -Math.cos(yaw) * rimShift,
    scale: 1 - zoomFactor * 0.26,
  };
}

export function computeLiveDeckBounds(
  liveNodes: ReadonlyArray<{ wx: number; wz: number }>,
): StudioThreeBounds {
  const deckPadding = 150;
  let minNodeX = Infinity;
  let maxNodeX = -Infinity;
  let minNodeZ = Infinity;
  let maxNodeZ = -Infinity;
  for (const n of liveNodes) {
    minNodeX = Math.min(minNodeX, n.wx);
    maxNodeX = Math.max(maxNodeX, n.wx);
    minNodeZ = Math.min(minNodeZ, n.wz);
    maxNodeZ = Math.max(maxNodeZ, n.wz);
  }
  return Number.isFinite(minNodeX) && Number.isFinite(minNodeZ)
    ? {
        minX: Math.min(-220, minNodeX - deckPadding),
        maxX: Math.max(220, maxNodeX + deckPadding),
        minZ: Math.min(-180, minNodeZ - deckPadding),
        maxZ: Math.max(180, maxNodeZ + deckPadding),
      }
    : { minX: -260, maxX: 260, minZ: -200, maxZ: 200 };
}

export type LiveZoneLayout = {
  key: string;
  cx: number;
  cz: number;
  width: number;
  depth: number;
};

export function computeLiveZoneRects(
  zoneSpecs: ReadonlyArray<{ key: string; memberIds: readonly string[] }>,
  posById: ReadonlyMap<string, { wx: number; wz: number }>,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): LiveZoneLayout[] {
  type RawRect = {
    key: string;
    nodeMinX: number;
    nodeMaxX: number;
    bx0: number;
    bx1: number;
    bz0: number;
    bz1: number;
  };
  const padX = 0.96;
  const padTopZ = 1.08;
  const padBottomZ = 0.86;
  const rects: RawRect[] = [];
  for (const zone of zoneSpecs) {
    let zMinX = Infinity;
    let zMaxX = -Infinity;
    let zMinZ = Infinity;
    let zMaxZ = -Infinity;
    for (const id of zone.memberIds) {
      const pos = posById.get(id);
      if (!pos) continue;
      const mx = pos.wx * WORLD_SCALE;
      const mz = pos.wz * WORLD_SCALE;
      zMinX = Math.min(zMinX, mx);
      zMaxX = Math.max(zMaxX, mx);
      zMinZ = Math.min(zMinZ, mz);
      zMaxZ = Math.max(zMaxZ, mz);
    }
    if (!Number.isFinite(zMinX)) continue;
    rects.push({
      key: zone.key,
      nodeMinX: zMinX,
      nodeMaxX: zMaxX,
      bx0: Math.max(minX + 0.16, zMinX - padX),
      bx1: Math.min(maxX - 0.16, zMaxX + padX),
      bz0: Math.max(minZ + 0.16, zMinZ - padTopZ),
      bz1: Math.min(maxZ - 0.16, zMaxZ + padBottomZ),
    });
  }

  // Keep adjacent horizontal trust zones cleanly separated (EDGE vs CORE, CORE vs DATA, EDGE vs DATA) so dashed borders never collide
  const orderedPairs: ReadonlyArray<readonly [string, string]> = [
    ["EDGE", "CORE"],
    ["CORE", "DATA"],
    ["EDGE", "DATA"],
  ];
  for (const [leftKey, rightKey] of orderedPairs) {
    const leftRect = rects.find((z) => z.key === leftKey);
    const rightRect = rects.find((z) => z.key === rightKey);
    if (
      leftRect &&
      rightRect &&
      leftRect.nodeMaxX < rightRect.nodeMinX &&
      leftRect.bx1 > rightRect.bx0 - 0.16
    ) {
      const splitX = (leftRect.nodeMaxX + rightRect.nodeMinX) / 2;
      leftRect.bx1 = Math.max(leftRect.nodeMaxX + 0.68, splitX - 0.1);
      rightRect.bx0 = Math.min(rightRect.nodeMinX - 0.68, splitX + 0.1);
    }
  }

  return rects.map((zr) => ({
    key: zr.key,
    cx: (zr.bx0 + zr.bx1) / 2,
    cz: (zr.bz0 + zr.bz1) / 2,
    width: Math.max(1.75, zr.bx1 - zr.bx0),
    depth: Math.max(1.65, zr.bz1 - zr.bz0),
  }));
}

type ThreeModule = typeof import("three");

/** Maps live or preview RPS to visually distinct packet count and traversal speed (1 RPS calm -> 50 RPS intense stream). */
export function computeTrafficPacketDynamics(rps?: number | null): {
  packetCount: number;
  speedSec: number;
} {
  const v = typeof rps === "number" && Number.isFinite(rps) && rps > 0 ? rps : 1;
  if (v <= 2) return { packetCount: 1, speedSec: 2.6 };
  if (v <= 8) return { packetCount: 2, speedSec: 1.8 };
  if (v <= 20) return { packetCount: 4, speedSec: 1.15 };
  if (v <= 38) return { packetCount: 6, speedSec: 0.78 };
  return { packetCount: 8, speedSec: 0.52 };
}

const MAX_EDGE_PACKETS = 8;

type AnimatedPacket = {
  edgeKey: string;
  mesh: THREE.Object3D;
  curve: THREE.QuadraticBezierCurve3;
  speed: number;
  phase: number;
  coreMat: THREE.MeshBasicMaterial;
  haloMat?: THREE.SpriteMaterial | undefined;
};

type NodeMaterialSet = {
  coreMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.LineBasicMaterial;
  chassisMat: THREE.MeshPhysicalMaterial;
  haloMat: THREE.MeshBasicMaterial;
  floorGlowMat: THREE.MeshBasicMaterial;
  ledMat: THREE.MeshStandardMaterial;
  frontFillMat: THREE.MeshStandardMaterial;
  cpuFillMat: THREE.MeshStandardMaterial;
};

type FrontTelemetryBarHandle = {
  trackW: number;
  trackCenterX: number;
  frontFill: THREE.Mesh;
  cpuFill: THREE.Mesh;
  frontFillMat: THREE.MeshStandardMaterial;
  cpuFillMat: THREE.MeshStandardMaterial;
};

export type StudioDrawLabels2DOptions = {
  offsetX?: number | undefined;
  offsetY?: number | undefined;
  clipX?: number | undefined;
  clipY?: number | undefined;
  clipW?: number | undefined;
  clipH?: number | undefined;
  scale?: number | undefined;
  zoom?: number | undefined;
  recordHitRects?: Array<{ serviceId: string; x: number; y: number; w: number; h: number }> | undefined;
};

type EdgeRig = {
  from: string;
  to: string;
  kind: "static" | "observed";
  hasReverse: boolean;
  isAsync: boolean;
  tubeRadius: number;
  line?: THREE.Line | undefined;
  tubeMesh?: THREE.Mesh | undefined;
  arrowMesh?: THREE.Mesh | undefined;
  startPort?: THREE.Mesh | undefined;
  endPort?: THREE.Mesh | undefined;
  breakRing?: THREE.Mesh | undefined;
  badgeSprite?: THREE.Sprite | undefined;
  badgeMeta?:
    | {
        label: string;
        color: string;
        isSevered: boolean;
        isDegraded: boolean;
      }
    | undefined;
  curve?: THREE.QuadraticBezierCurve3 | undefined;
  isSevered?: boolean | undefined;
  conduitMat?: THREE.MeshPhysicalMaterial | undefined;
  lineMat?: THREE.LineDashedMaterial | undefined;
  arrowBasicMat?: THREE.MeshBasicMaterial | undefined;
  packetPool?: AnimatedPacket[] | undefined;
};

export function compute3DEdgeAnchors(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  allNodes: ReadonlyArray<{ id: string; wx: number; wz: number }>,
  fromId: string,
  toId: string,
  hasReverseEdge: boolean,
) {
  const dx = bx - ax;
  const dz = bz - az;
  const centerDist = Math.hypot(dx, dz);
  const nx = centerDist > 0.001 ? dx / centerDist : 1;
  const nz = centerDist > 0.001 ? dz / centerDist : 0;
  // Anchor port sockets flush against the outer Service Boundary Plinth rim (1.22x0.90)
  const rimOffset = Math.min(0.60, Math.max(0.18, centerDist * 0.24));
  const sx = ax + nx * rimOffset;
  const sz = az + nz * rimOffset;
  const ex = bx - nx * rimOffset;
  const ez = bz - nz * rimOffset;
  const spanDist = Math.max(0.1, centerDist - rimOffset * 2);

  // Deflect curves cleanly away from intermediate blocks or bidirectional partner edges
  const px = -nz;
  const pz = nx;
  let lateralBow = hasReverseEdge ? 0.36 : 0;
  let extraLift = 0;
  for (const other of allNodes) {
    if (other.id === fromId || other.id === toId) continue;
    const ox = other.wx * WORLD_SCALE;
    const oz = other.wz * WORLD_SCALE;
    const t = ((ox - sx) * nx + (oz - sz) * nz) / Math.max(0.1, spanDist);
    if (t <= 0.12 || t >= 0.88) continue;
    const projX = sx + nx * (t * spanDist);
    const projZ = sz + nz * (t * spanDist);
    const signedPerp = (ox - projX) * px + (oz - projZ) * pz;
    const perpDist = Math.abs(signedPerp);
    if (perpDist < 0.92) {
      const pushDir = signedPerp >= 0 ? -1 : 1;
      const strength = (0.92 - perpDist) * 1.15;
      if (Math.abs(strength) > Math.abs(lateralBow)) {
        lateralBow = pushDir * Math.max(0.58, strength);
      }
      extraLift = Math.max(extraLift, 0.34);
    }
  }

  const lift = Math.min(1.65, Math.max(0.54, spanDist * 0.24)) + extraLift;
  const midX = (sx + ex) / 2 + px * lateralBow;
  const midZ = (sz + ez) / 2 + pz * lateralBow;
  return { sx, sz, ex, ez, midX, midZ, lift, nx, nz };
}

type StageDrag =
  | { mode: "ORBIT"; x: number; y: number; moved: boolean; pointerId: number; lastSyncAt: number }
  | { mode: "PAN"; x: number; y: number; moved: boolean; pointerId: number }
  | {
      mode: "NODE";
      serviceId: string;
      x: number;
      y: number;
      grabOffsetX: number;
      grabOffsetZ: number;
      startWx: number;
      startWz: number;
      currentWx: number;
      currentWz: number;
      moved: boolean;
      pointerId: number;
    };

type AnimatedNodeRig = {
  id: string;
  group: THREE.Group;
  baseY: number;
  phase: number;
  active: boolean;
  halo?: THREE.Mesh | undefined;
  replicaPods: THREE.Object3D[];
  rotors: Array<{ obj: THREE.Object3D; axis: "x" | "y" | "z"; speed: number; baseSpeed: number }>;
  hoverCores: Array<{ obj: THREE.Object3D; baseY: number; amp: number; speed: number }>;
  pulseMaterials: Array<{
    mat: THREE.MeshStandardMaterial;
    baseIntensity: number;
    amp: number;
    speed: number;
  }>;
  streamCapsules: Array<{
    obj: THREE.Object3D;
    minX: number;
    maxX: number;
    speed: number;
    baseSpeed: number;
    phase: number;
  }>;
  smokeParticles: Array<{
    mesh: THREE.Mesh;
    baseX: number;
    baseZ: number;
    baseY: number;
    maxRise: number;
    speed: number;
    phase: number;
  }>;
  stasisRing?: THREE.Object3D | undefined;
  coreMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.LineBasicMaterial;
  chassisMat: THREE.MeshPhysicalMaterial;
  ledMat: THREE.MeshStandardMaterial;
  floorGlowMat: THREE.MeshBasicMaterial;
  topPlateCanvas: HTMLCanvasElement;
  topPlateTex: THREE.CanvasTexture;
  topPlateSig: string;
  telemetryBars: FrontTelemetryBarHandle[];
  labelSprite: THREE.Sprite;
  labelPin: THREE.Line;
  labelPriority: number;
  labelBaseY: number;
  labelBaseW: number;
  labelBaseH: number;
  labelMeta: {
    text: string;
    roleLabel: string;
    badge: string;
    pillBg: string;
    pillStroke: string;
    pillChipBg: string;
    pillTextFill: string;
    pillCountFill: string;
    isSelected: boolean;
    isCritical: boolean;
    isWarning: boolean;
    isStopped: boolean;
    isPaused: boolean;
    anchorY: number;
  };
};

export type VisualArchetype = "GATEWAY" | "DATABASE" | "QUEUE" | "WORKER" | "SERVICE";

export function resolveVisualArchetype(
  node: Pick<StudioThreeNode, "id" | "archetype">,
): VisualArchetype {
  if (node.archetype === "GATEWAY") return "GATEWAY";
  if (node.archetype === "DATABASE") return "DATABASE";
  if (node.archetype === "QUEUE") return "QUEUE";
  if (/(worker|consumer|processor|dispatcher|scheduler|notifier|cron|job)/i.test(node.id)) {
    return "WORKER";
  }
  return "SERVICE";
}

type SharedStageTextures = {
  contactShadow: THREE.CanvasTexture;
  softGlow: THREE.CanvasTexture;
};

function createContactShadowTexture(T: ThreeModule): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
    grad.addColorStop(0, "rgba(15, 23, 42, 0.42)");
    grad.addColorStop(0.55, "rgba(15, 23, 42, 0.18)");
    grad.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.userData = { __shared: true };
  return tex;
}

function createSoftGlowTexture(T: ThreeModule): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.98)");
    grad.addColorStop(0.28, "rgba(255, 255, 255, 0.55)");
    grad.addColorStop(0.62, "rgba(255, 255, 255, 0.16)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.userData = { __shared: true };
  return tex;
}

function buildTurbineRotor(
  T: ThreeModule,
  radius: number,
  bladeMat: THREE.Material,
  hubMat: THREE.Material,
  serviceId: string,
): THREE.Group {
  const rotor = new T.Group();
  rotor.userData = { serviceId };
  const hub = new T.Mesh(new T.CylinderGeometry(radius * 0.28, radius * 0.32, 0.032, 16), hubMat);
  hub.userData = { serviceId };
  rotor.add(hub);
  const bladeCount = 6;
  const bladeLen = radius * 0.72;
  const bladeGeo = new T.BoxGeometry(bladeLen, 0.012, radius * 0.24);
  for (let i = 0; i < bladeCount; i++) {
    const angle = (i / bladeCount) * Math.PI * 2;
    const holder = new T.Group();
    holder.rotation.y = angle;
    const blade = new T.Mesh(bladeGeo, bladeMat);
    blade.position.set(radius * 0.48, 0, 0);
    blade.rotation.x = 0.36;
    blade.userData = { serviceId };
    holder.add(blade);
    rotor.add(holder);
  }
  return rotor;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createNodeLabelSprite(
  T: ThreeModule,
  node: StudioThreeNode,
  styleId: StudioStyleId,
  maxAnisotropy = 4,
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const dpr = 3;
  const text = node.label.length > 22 ? `${node.label.slice(0, 20)}…` : node.label;
  const badge =
    node.badgeOverride ||
    (node.isStopped
      ? "0x"
      : node.isPaused
        ? "PAUSED"
        : node.cpuThrottlePct
          ? `×${node.replicas}·${node.cpuThrottlePct}%`
          : `×${node.replicas}`);
  const isMono = styleId === "blueprint";
  const font = `800 ${13 * dpr}px ${isMono ? "ui-monospace, SFMono-Regular, Menlo, monospace" : "Inter, system-ui, sans-serif"}`;
  const badgeFont = `800 ${10.5 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;

  const measureCtx = canvas.getContext("2d");
  if (!measureCtx) {
    return new T.Sprite();
  }
  measureCtx.font = font;
  const textW = Math.ceil(measureCtx.measureText(text).width);
  measureCtx.font = badgeFont;
  const badgeW = Math.max(22 * dpr, Math.ceil(measureCtx.measureText(badge).width) + 10 * dpr);

  const padX = 8 * dpr;
  const role = resolveVisualArchetype(node);
  const roleLabel = role === "DATABASE" ? "DB" : role === "GATEWAY" ? "GW" : role === "SERVICE" ? "SVC" : role;
  const chipW = Math.ceil(measureCtx.measureText(roleLabel).width) + 10 * dpr;
  const chipH = 16 * dpr;
  const gap = 6 * dpr;
  const pillW = padX + chipW + gap + textW + gap + badgeW + padX;
  const pillH = 26 * dpr;
  const shadowPad = 7 * dpr;

  canvas.width = pillW + shadowPad * 2;
  canvas.height = pillH + shadowPad * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const rx = styleId === "blueprint" ? 6 * dpr : pillH / 2;
  const x = shadowPad;
  const y = shadowPad;

  // Hard shadow for Tactile Pop, soft shadow otherwise
  if (styleId === "pop") {
    drawRoundedRect(ctx, x + 3 * dpr, y + 3 * dpr, pillW, pillH, rx);
    ctx.fillStyle = node.isCritical ? "#e11d48" : "#0f172a";
    ctx.fill();
  } else {
    ctx.save();
    ctx.shadowColor = styleId === "control" ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.16)";
    ctx.shadowBlur = 10 * dpr;
    ctx.shadowOffsetY = 3 * dpr;
    drawRoundedRect(ctx, x, y, pillW, pillH, rx);
    ctx.fillStyle = node.palette.pillBg;
    ctx.fill();
    ctx.restore();
  }

  drawRoundedRect(ctx, x, y, pillW, pillH, rx);
  ctx.fillStyle = styleId === "daylight" ? "#ffffff" : node.palette.pillBg;
  ctx.fill();
  ctx.lineWidth = (styleId === "pop" || node.isSelected || node.isCritical ? 2.4 : 1.8) * dpr;
  ctx.strokeStyle =
    styleId === "daylight" && !node.isSelected && !node.isCritical && !node.isWarning
      ? "#94a3b8"
      : node.palette.pillStroke;
  ctx.stroke();

  const chipX = x + padX;
  const chipY = y + (pillH - chipH) / 2;
  drawRoundedRect(ctx, chipX, chipY, chipW, chipH, 4 * dpr);
  ctx.fillStyle = node.palette.pillChipBg;
  ctx.fill();
  ctx.font = badgeFont;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = node.palette.pillTextFill;
  ctx.fillText(roleLabel, chipX + chipW / 2, y + pillH / 2);

  // Label text
  ctx.font = font;
  ctx.fillStyle = node.palette.pillTextFill;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, chipX + chipW + gap, y + pillH / 2 + 0.5 * dpr);

  // Right replica count chip
  const countX = x + pillW - padX - badgeW;
  const countH = 16 * dpr;
  const countY = y + (pillH - countH) / 2;
  drawRoundedRect(ctx, countX, countY, badgeW, countH, styleId === "blueprint" ? 3 * dpr : countH / 2);
  ctx.fillStyle = node.palette.pillChipBg;
  ctx.fill();
  ctx.font = badgeFont;
  ctx.fillStyle = node.palette.pillCountFill;
  ctx.textAlign = "center";
  ctx.fillText(badge, countX + badgeW / 2, y + pillH / 2 + 0.5 * dpr);

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = maxAnisotropy;
  const material = new T.SpriteMaterial({
    map: texture,
    transparent: true,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new T.Sprite(material);
  const aspect = canvas.width / canvas.height;
  const spriteH = 0.42;
  sprite.scale.set(spriteH * aspect, spriteH, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createEdgeBadgeSprite(
  T: ThreeModule,
  label: string,
  edge: StudioThreeEdge,
  isLight: boolean,
  maxAnisotropy = 4,
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const dpr = 3;
  const font = `800 ${11.5 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const mctx = canvas.getContext("2d");
  if (!mctx) return new T.Sprite();
  mctx.font = font;
  // Canvas measurement is authoritative, with a conservative glyph estimate guard for fallback
  // fonts so Vietnamese labels (e.g. "Cấu hình/triển khai") never clip against the pill edge.
  const measuredW = Math.ceil(mctx.measureText(label).width);
  const estimatedW = Math.ceil(estimateStudioTextWidth(label, 11.5, { bold: true, monospace: true }));
  const textW = Math.max(measuredW, estimatedW);
  const pillW = Math.max(46 * dpr, textW + 22 * dpr);
  const pillH = 22 * dpr;
  const pad = 4 * dpr;

  canvas.width = pillW + pad * 2;
  canvas.height = pillH + pad * 2;
  const ctx = canvas.getContext("2d")!;
  drawRoundedRect(ctx, pad, pad, pillW, pillH, pillH / 2);
  ctx.fillStyle = isLight
    ? edge.isSevered
      ? "#fff1f2"
      : edge.isDegraded
        ? "#fffbeb"
        : "#ffffff"
    : "#090d16";
  ctx.fill();
  ctx.lineWidth = 1.6 * dpr;
  ctx.strokeStyle = edge.color;
  ctx.stroke();

  ctx.font = font;
  ctx.fillStyle = isLight
    ? edge.isSevered
      ? "#be123c"
      : edge.isDegraded
        ? "#b45309"
        : "#0f172a"
    : edge.isSevered
      ? "#fda4af"
      : edge.isDegraded
        ? "#fde68a"
        : "#e2e8f0";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 0.5 * dpr);

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = maxAnisotropy;
  const material = new T.SpriteMaterial({
    map: texture,
    transparent: true,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new T.Sprite(material);
  const h = 0.34;
  sprite.scale.set(h * (canvas.width / canvas.height), h, 1);
  sprite.renderOrder = 18;
  return sprite;
}

/**
 * Creates a chamfered/beveled industrial CAD prism whose exact bounding box spans
 * X: [-w/2, +w/2], Y: [0, h], Z: [-d/2, +d/2].
 */
function createRoundedSlabGeo(
  T: ThreeModule,
  w: number,
  h: number,
  d: number,
  cornerRadius = 0.08,
  bevel = 0.014,
): THREE.BufferGeometry {
  const b = Math.min(bevel, w * 0.12, d * 0.12, h * 0.25);
  const iw = Math.max(0.02, w - b * 2);
  const id = Math.max(0.02, d - b * 2);
  const r = Math.min(cornerRadius, iw * 0.45, id * 0.45);
  const hw = iw / 2;
  const hd = id / 2;

  const shape = new T.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new T.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, h - b * 2),
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: b,
    bevelThickness: b,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, b, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-DPI engineering top nameplate texture rendered flush onto container/gateway top faces.
 * Shows Studio role labels («gateway», «service», «database», «broker»), crisp technical
 * schematic glyph, and real Docker RAM/lifecycle readout — zero decorative polygons.
 */
function computeTopPlateSig(node: StudioThreeNode, styleId: StudioStyleId): string {
  const ramBucket = node.ramPct != null ? Math.round(node.ramPct / 5) : "";
  const quotaBucket = node.cpuQuotaUtilPct != null ? Math.round(node.cpuQuotaUtilPct / 5) : "";
  return `${styleId}|${node.isStopped ? 1 : 0}${node.isPaused ? 1 : 0}${node.isCritical ? 1 : 0}${node.isWarning ? 1 : 0}${node.isSelected ? 1 : 0}${node.isDropTarget ? 1 : 0}|${node.replicas}|${node.cpuThrottlePct ?? ""}|${ramBucket}|${quotaBucket}|${node.palette.accent}|${node.palette.stroke}`;
}

function drawTopPlateCanvas(
  canvas: HTMLCanvasElement,
  node: StudioThreeNode,
  styleId: StudioStyleId,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(2, 2);

  const isDark = styleId === "control";
  const isPop = styleId === "pop";
  const selectColor = node.isDropTarget ? "#10b981" : isDark ? "#38bdf8" : "#0284c7";
  const strokeCol = node.isCritical
    ? "#e11d48"
    : node.isWarning
      ? "#d97706"
      : node.isSelected || node.isDropTarget
        ? selectColor
        : node.palette.stroke;
  const accentCol = node.isCritical
    ? "#f43f5e"
    : node.isWarning
      ? "#f59e0b"
      : node.isSelected || node.isDropTarget
        ? selectColor
        : node.palette.accent;
  const textCol = isDark ? "#e2e8f0" : "#0f172a";
  const mutedCol = isDark ? "#94a3b8" : "#64748b";

  // Subtle recessed engineering faceplate
  ctx.fillStyle =
    node.isSelected || node.isDropTarget
      ? isDark
        ? "#10233d"
        : "#f0f9ff"
      : isDark
        ? "#0f172a"
        : isPop
          ? "#fffdf8"
          : "#f8fafc";
  drawRoundedRect(ctx, 4, 4, 248, 168, 14);
  ctx.fill();
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = node.isSelected || node.isDropTarget ? 5 : isPop ? 3.5 : 2;
  ctx.stroke();

  // Corner CAD registration ticks
  ctx.strokeStyle = isDark ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.28)";
  ctx.lineWidth = 1.5;
  for (const [cx, cy, dx, dy] of [
    [16, 16, 10, 10],
    [240, 16, -10, 10],
    [16, 160, 10, -10],
    [240, 160, -10, -10],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx, cy);
    ctx.stroke();
  }

  // Top-left Studio role label («gateway» / «service» / «worker» / «database» / «broker»)
  const visualArchetype = resolveVisualArchetype(node);
  const stereotype =
    node.stereotype ??
    (visualArchetype === "GATEWAY"
      ? "«gateway»"
      : visualArchetype === "DATABASE"
        ? "«database»"
        : visualArchetype === "QUEUE"
          ? "«broker»"
          : visualArchetype === "WORKER"
            ? "«worker»"
            : "«service»");
  ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillStyle = accentCol;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(stereotype, 22, 32);

  // Top-right runtime status badge
  const statusTag = node.isStopped
    ? "STOPPED"
    : node.isPaused
      ? "PAUSED"
      : node.cpuThrottlePct
        ? `CPU ${node.cpuThrottlePct}%`
        : "LIVE";
  const statusBg = node.isStopped
    ? isDark
      ? "rgba(244,63,94,0.22)"
      : "#ffe4e6"
    : node.isPaused || node.cpuThrottlePct
      ? isDark
        ? "rgba(245,158,11,0.22)"
        : "#fef3c7"
      : isDark
        ? "rgba(16,185,129,0.22)"
        : "#d1fae5";
  const statusFg = node.isStopped
    ? isDark
      ? "#fda4af"
      : "#be123c"
    : node.isPaused || node.cpuThrottlePct
      ? isDark
        ? "#fcd34d"
        : "#b45309"
      : isDark
        ? "#6ee7b7"
        : "#047857";
  ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
  const tagW = Math.max(54, Math.ceil(ctx.measureText(statusTag).width) + 16);
  drawRoundedRect(ctx, 234 - tagW, 19, tagW, 26, 8);
  ctx.fillStyle = statusBg;
  ctx.fill();
  ctx.fillStyle = statusFg;
  ctx.textAlign = "center";
  ctx.fillText(statusTag, 234 - tagW / 2, 32.5);

  // Clean horizontal divider
  ctx.strokeStyle = isDark ? "rgba(148,163,184,0.2)" : "rgba(148,163,184,0.35)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(20, 54);
  ctx.lineTo(236, 54);
  ctx.stroke();

  // Center authoritative SE schematic symbol (CNCF / UML / C4 / EIP)
  ctx.save();
  ctx.strokeStyle = accentCol;
  ctx.fillStyle = accentCol;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const gx = 128;
  const gy = 92;
  if (node.archetype === "GATEWAY") {
    // Ingress router fan-out schematic (1 inbound -> 3 routed lanes)
    ctx.beginPath();
    ctx.moveTo(gx - 56, gy);
    ctx.lineTo(gx - 18, gy);
    ctx.moveTo(gx - 18, gy);
    ctx.lineTo(gx + 34, gy - 20);
    ctx.moveTo(gx - 18, gy);
    ctx.lineTo(gx + 46, gy);
    ctx.moveTo(gx - 18, gy);
    ctx.lineTo(gx + 34, gy + 20);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx - 18, gy, 7, 0, Math.PI * 2);
    ctx.fill();
    for (const [ax, ay] of [
      [gx + 34, gy - 20],
      [gx + 46, gy],
      [gx + 34, gy + 20],
    ] as const) {
      ctx.beginPath();
      ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (node.archetype === "DATABASE") {
    // Canonical C4/UML cylinder schematic
    ctx.beginPath();
    ctx.ellipse(gx, gy - 16, 30, 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gx - 30, gy - 16);
    ctx.lineTo(gx - 30, gy + 16);
    ctx.ellipse(gx, gy + 16, 30, 9, 0, Math.PI, 0, true);
    ctx.lineTo(gx + 30, gy - 16);
    ctx.stroke();
  } else if (node.archetype === "QUEUE") {
    // Canonical EIP message channel pipe with buffered slots
    drawRoundedRect(ctx, gx - 48, gy - 15, 96, 30, 15);
    ctx.stroke();
    for (let i = -1; i <= 1; i++) {
      drawRoundedRect(ctx, gx + i * 24 - 7, gy - 7, 14, 14, 3);
      ctx.fill();
    }
  } else {
    // UML 2.5 Deployment Component / Container Node schematic (isometric container icon + ports)
    drawRoundedRect(ctx, gx - 38, gy - 20, 76, 40, 8);
    ctx.stroke();
    // UML component twin port tabs on left edge
    ctx.fillStyle = isDark ? "#0f172a" : "#ffffff";
    ctx.fillRect(gx - 47, gy - 13, 16, 9);
    ctx.strokeRect(gx - 47, gy - 13, 16, 9);
    ctx.fillRect(gx - 47, gy + 4, 16, 9);
    ctx.strokeRect(gx - 47, gy + 4, 16, 9);
    // Internal pod count indicator bars
    ctx.fillStyle = accentCol;
    const pods = Math.max(1, Math.min(3, node.replicas || 1));
    const slotW = 14;
    const totalW = pods * slotW + (pods - 1) * 7;
    const startX = gx - totalW / 2 + 4;
    for (let i = 0; i < pods; i++) {
      drawRoundedRect(ctx, startX + i * (slotW + 7), gy - 9, slotW, 18, 3);
      ctx.fill();
    }
  }
  ctx.restore();

  // Bottom live telemetry strip (switches truthfully to CPU quota utilization when cgroup-throttled)
  const isCpuThrottled =
    !node.isStopped && node.cpuThrottlePct != null && node.cpuThrottlePct < 100;
  const ramPct = node.ramPct ?? null;
  const stripPct = isCpuThrottled
    ? (node.cpuQuotaUtilPct ?? node.cpuThrottlePct ?? null)
    : ramPct;
  ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillStyle = isCpuThrottled ? "#f59e0b" : mutedCol;
  ctx.textAlign = "left";
  ctx.fillText(isCpuThrottled ? "CPU" : "RAM", 22, 144);
  const barX = 62;
  const barW = 112;
  const barY = 138;
  const barH = 11;
  drawRoundedRect(ctx, barX, barY, barW, barH, 5.5);
  ctx.fillStyle = isDark ? "#1e293b" : "#e2e8f0";
  ctx.fill();
  if (stripPct !== null && stripPct > 0) {
    const fillW = Math.max(10, Math.round((barW * Math.min(100, stripPct)) / 100));
    drawRoundedRect(ctx, barX, barY, fillW, barH, 5.5);
    ctx.fillStyle = isCpuThrottled
      ? stripPct >= 85
        ? "#f43f5e"
        : "#f59e0b"
      : stripPct >= 85
        ? "#f43f5e"
        : stripPct >= 70
          ? "#f59e0b"
          : "#10b981";
    ctx.fill();
  }
  ctx.fillStyle = isCpuThrottled ? "#fbbf24" : textCol;
  ctx.textAlign = "right";
  ctx.fillText(
    isCpuThrottled
      ? `≤${node.cpuThrottlePct}%`
      : ramPct !== null
        ? `${ramPct}%`
        : `×${node.replicas}`,
    234,
    144,
  );
}

function createTopPlateTexture(
  T: ThreeModule,
  node: StudioThreeNode,
  styleId: StudioStyleId,
  maxAnisotropy = 8,
): { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; sig: string } {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 352;
  drawTopPlateCanvas(canvas, node, styleId);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = maxAnisotropy;
  return { canvas, texture, sig: computeTopPlateSig(node, styleId) };
}

type ZoneRig = {
  key: string;
  memberIds: string[];
  group: THREE.Group;
  fillMesh: THREE.Mesh;
  borderLine: THREE.Line;
  badgeMesh: THREE.Mesh;
  badgeNaturalW: number;
  width: number;
  depth: number;
};

type DeckRig = {
  mesh: THREE.Object3D;
  baseW: number;
  baseD: number;
  deckH: number;
  gridLine: THREE.LineSegments | null;
  lastMinX: number;
  lastMaxX: number;
  lastMinZ: number;
  lastMaxZ: number;
};

function buildZoneGeometries(T: ThreeModule, width: number, depth: number) {
  const hw = width / 2;
  const hd = depth / 2;
  const r = Math.min(0.24, hw * 0.25, hd * 0.25);
  const shape = new T.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const fillGeo = new T.ShapeGeometry(shape, 8);
  fillGeo.rotateX(-Math.PI / 2);
  const pts2d = shape.getPoints(12);
  const pts3d = pts2d.map((p) => new T.Vector3(p.x, 0.012, -p.y));
  const borderGeo = new T.BufferGeometry().setFromPoints(pts3d);
  return { fillGeo, borderGeo, hd };
}

function buildDeckGridGeometry(T: ThreeModule, minX: number, maxX: number, minZ: number, maxZ: number) {
  const gridVerts: number[] = [];
  const gridStep = 1.0;
  for (let gx = Math.ceil(minX / gridStep) * gridStep; gx <= maxX; gx += gridStep) {
    gridVerts.push(gx, 0.006, minZ, gx, 0.006, maxZ);
  }
  for (let gz = Math.ceil(minZ / gridStep) * gridStep; gz <= maxZ; gz += gridStep) {
    gridVerts.push(minX, 0.006, gz, maxX, 0.006, gz);
  }
  const gridGeo = new T.BufferGeometry();
  gridGeo.setAttribute("position", new T.Float32BufferAttribute(gridVerts, 3));
  return gridGeo;
}

/**
 * Crisp 3D vector architectural trust zone (UML Deployment Environment / CodeCity District).
 * Uses uniform-dash 3D vector lines + a fixed-scale non-stretched header tab centered on the
 * outer top rim so dashes never stretch and nodes never cover the zone label.
 */
function createZonePlateGroup(
  T: ThreeModule,
  key: string,
  memberIds: string[],
  title: string,
  width: number,
  depth: number,
  accentHex: string,
  isLight: boolean,
  maxAnisotropy = 4,
): ZoneRig {
  const group = new T.Group();
  const { fillGeo, borderGeo, hd } = buildZoneGeometries(T, width, depth);

  // Subtle tinted architectural floor fill
  const fillMesh = new T.Mesh(
    fillGeo,
    new T.MeshBasicMaterial({
      color: new T.Color(accentHex),
      transparent: true,
      opacity: isLight ? 0.055 : 0.11,
      depthWrite: false,
    }),
  );
  fillMesh.position.y = 0.008;
  fillMesh.renderOrder = 1;
  group.add(fillMesh);

  // Crisp uniform-dash 3D vector perimeter (identical dash size across every zone)
  const borderLine = new T.Line(
    borderGeo,
    new T.LineDashedMaterial({
      color: new T.Color(accentHex),
      dashSize: 0.16,
      gapSize: 0.11,
      transparent: true,
      opacity: isLight ? 0.58 : 0.72,
    }),
  );
  borderLine.computeLineDistances();
  borderLine.renderOrder = 2;
  group.add(borderLine);

  // Fixed world-scale header pill centered squarely on the outer top rim (never stretched or covered)
  const canvas = document.createElement("canvas");
  const dpr = 3;
  const font = `800 ${13 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const mctx = canvas.getContext("2d");
  let textW = 180 * dpr;
  if (mctx) {
    mctx.font = font;
    textW = Math.ceil(mctx.measureText(title).width);
  }
  const padX = 14 * dpr;
  const pillW = textW + padX * 2;
  const pillH = 26 * dpr;
  const margin = 4 * dpr;
  canvas.width = pillW + margin * 2;
  canvas.height = pillH + margin * 2;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    drawRoundedRect(ctx, margin, margin, pillW, pillH, pillH / 2);
    ctx.fillStyle = isLight ? "#ffffff" : "rgba(10,15,24,0.96)";
    ctx.fill();
    ctx.lineWidth = 2.2 * dpr;
    ctx.strokeStyle = accentHex;
    ctx.stroke();
    ctx.font = font;
    ctx.fillStyle = isLight ? "#0f172a" : "#f1f5f9";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(title, canvas.width / 2, canvas.height / 2 + 0.5 * dpr);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  const badgeH = 0.36;
  const badgeNaturalW = badgeH * (canvas.width / canvas.height);
  const badgeW = Math.min(Math.max(width - 0.1, 1.45), badgeNaturalW);
  const badgeMesh = new T.Mesh(
    new T.PlaneGeometry(1, badgeH),
    new T.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, depthWrite: false }),
  );
  badgeMesh.scale.set(badgeW, 1, 1);
  badgeMesh.rotation.x = -Math.PI / 2;
  // Place zone title on the camera-facing front rim (+hd) so back-row blocks never occlude it.
  badgeMesh.position.set(0, 0.018, hd);
  badgeMesh.renderOrder = 3;
  group.add(badgeMesh);

  return {
    key,
    memberIds,
    group,
    fillMesh,
    borderLine,
    badgeMesh,
    badgeNaturalW,
    width,
    depth,
  };
}

function updateFrontTelemetryBar(
  bar: FrontTelemetryBarHandle,
  node: StudioThreeNode,
): void {
  const isCpuThrottledFront =
    !node.isStopped && node.cpuThrottlePct != null && node.cpuThrottlePct < 100;
  const frontStripPct = isCpuThrottledFront
    ? (node.cpuQuotaUtilPct ?? node.cpuThrottlePct ?? null)
    : (node.ramPct ?? (node.isStopped ? 0 : null));
  if (frontStripPct !== null && frontStripPct > 0) {
    const fillW = Math.max(0.03, (bar.trackW * Math.min(100, frontStripPct)) / 100);
    const stripColor = isCpuThrottledFront
      ? frontStripPct >= 85
        ? "#f43f5e"
        : "#f59e0b"
      : frontStripPct >= 85
        ? "#f43f5e"
        : frontStripPct >= 70
          ? "#f59e0b"
          : "#10b981";
    bar.frontFill.visible = true;
    bar.frontFill.scale.x = fillW;
    bar.frontFill.position.x = bar.trackCenterX - bar.trackW / 2 + fillW / 2;
    bar.frontFillMat.color.set(stripColor);
    bar.frontFillMat.emissive.set(stripColor);
  } else {
    bar.frontFill.visible = false;
  }

  const cpuRatio = node.cpuThrottlePct
    ? node.cpuThrottlePct / 100
    : node.cpuPct != null
      ? Math.max(0.08, Math.min(1, node.cpuPct / 100))
      : 0;
  if (!node.isStopped && cpuRatio > 0) {
    const cpuFillW = Math.max(0.03, bar.trackW * cpuRatio);
    const cpuColor = node.cpuThrottlePct ? "#f59e0b" : "#38bdf8";
    bar.cpuFill.visible = true;
    bar.cpuFill.scale.x = cpuFillW;
    bar.cpuFill.position.x = bar.trackCenterX - bar.trackW / 2 + cpuFillW / 2;
    bar.cpuFillMat.color.set(cpuColor);
    bar.cpuFillMat.emissive.set(cpuColor);
  } else {
    bar.cpuFill.visible = false;
  }
}

function attachFrontTelemetryBar(
  T: ThreeModule,
  parent: THREE.Group,
  node: StudioThreeNode,
  panelW: number,
  panelY: number,
  frontZ: number,
  bezelMat: THREE.Material,
  trackMat: THREE.Material,
  ledMat: THREE.MeshStandardMaterial,
  frontFillMat: THREE.MeshStandardMaterial,
  cpuFillMat: THREE.MeshStandardMaterial,
): FrontTelemetryBarHandle {
  // Sleek machined telemetry bezel slot on front wall of container/gateway
  const bezel = new T.Mesh(new T.BoxGeometry(panelW, 0.082, 0.016), bezelMat);
  bezel.position.set(0, panelY, frontZ);
  bezel.userData = { serviceId: node.id };
  parent.add(bezel);

  // Status LED dot on left of bezel
  const led = new T.Mesh(new T.BoxGeometry(0.038, 0.038, 0.02), ledMat);
  led.position.set(-panelW / 2 + 0.048, panelY, frontZ + 0.004);
  led.userData = { serviceId: node.id };
  parent.add(led);

  // Data-driven RAM utilization bar inside front bezel (CodeCity / live Docker memory mapping)
  const trackW = Math.max(0.14, panelW - 0.15);
  const trackCenterX = 0.038;
  const track = new T.Mesh(new T.BoxGeometry(trackW, 0.028, 0.014), trackMat);
  track.position.set(trackCenterX, panelY - 0.01, frontZ + 0.005);
  track.userData = { serviceId: node.id };
  parent.add(track);

  // Unit-width bars updated in-place via scale.x & position.x (zero geometry/material churn on live SSE)
  const frontFill = new T.Mesh(new T.BoxGeometry(1, 0.03, 0.018), frontFillMat);
  frontFill.position.set(trackCenterX, panelY - 0.01, frontZ + 0.008);
  frontFill.userData = { serviceId: node.id };
  parent.add(frontFill);

  const cpuFill = new T.Mesh(new T.BoxGeometry(1, 0.014, 0.018), cpuFillMat);
  cpuFill.position.set(trackCenterX, panelY + 0.02, frontZ + 0.008);
  cpuFill.userData = { serviceId: node.id };
  parent.add(cpuFill);

  const handle: FrontTelemetryBarHandle = {
    trackW,
    trackCenterX,
    frontFill,
    cpuFill,
    frontFillMat,
    cpuFillMat,
  };
  updateFrontTelemetryBar(handle, node);
  return handle;
}

function updateTubeGeometryInPlace(
  geometry: THREE.BufferGeometry,
  curve: THREE.QuadraticBezierCurve3,
  tubularSegments: number,
  radius: number,
  radialSegments: number,
): boolean {
  const expectedVerts = (tubularSegments + 1) * (radialSegments + 1);
  const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normAttr = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  if (!posAttr || !normAttr || posAttr.count !== expectedVerts || normAttr.count !== expectedVerts) {
    return false;
  }
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;
  const p = curve.v0.clone();
  let ptr = 0;
  for (let i = 0; i <= tubularSegments; i++) {
    curve.getPointAt(i / tubularSegments, p);
    const N = frames.normals[i]!;
    const B = frames.binormals[i]!;
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      normArr[ptr] = nx;
      normArr[ptr + 1] = ny;
      normArr[ptr + 2] = nz;
      posArr[ptr] = p.x + radius * nx;
      posArr[ptr + 1] = p.y + radius * ny;
      posArr[ptr + 2] = p.z + radius * nz;
      ptr += 3;
    }
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geometry.computeBoundingSphere();
  return true;
}

function updateCurveLineGeometryInPlace(
  geometry: THREE.BufferGeometry,
  curve: THREE.QuadraticBezierCurve3,
  divisions: number,
): boolean {
  const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count !== divisions + 1) return false;
  const pts = curve.getPoints(divisions);
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i]!;
    posAttr.setXYZ(i, pt.x, pt.y, pt.z);
  }
  posAttr.needsUpdate = true;
  geometry.computeBoundingSphere();
  return true;
}

function getPooledMaterial<M extends THREE.Material>(
  pool: Map<string, THREE.Material>,
  key: string,
  create: () => M,
): M {
  const existing = pool.get(key);
  if (existing) return existing as M;
  const created = create();
  created.userData["__pooled"] = true;
  pool.set(key, created);
  return created;
}

function getNodeMaterialSet(
  T: ThreeModule,
  pool: Map<string, NodeMaterialSet>,
  nodeId: string,
  isDark: boolean,
): NodeMaterialSet {
  const existing = pool.get(nodeId);
  if (existing) return existing;
  const mark = <M extends THREE.Material>(m: M): M => {
    m.userData["__pooled"] = true;
    return m;
  };
  const set: NodeMaterialSet = {
    coreMat: mark(new T.MeshStandardMaterial({ roughness: 0.18, metalness: 0.2 })),
    accentMat: mark(new T.MeshStandardMaterial({ roughness: 0.24, metalness: isDark ? 0.48 : 0.24 })),
    edgeMat: mark(new T.LineBasicMaterial({ transparent: true, opacity: 0.8 })),
    chassisMat: mark(new T.MeshPhysicalMaterial({ clearcoat: 0.65, clearcoatRoughness: 0.16 })),
    haloMat: mark(new T.MeshBasicMaterial({ side: T.DoubleSide, transparent: true, opacity: 0.36 })),
    floorGlowMat: mark(new T.MeshBasicMaterial({ transparent: true, depthWrite: false })),
    ledMat: mark(new T.MeshStandardMaterial({ roughness: 0.2 })),
    frontFillMat: mark(new T.MeshStandardMaterial({ roughness: 0.25, emissiveIntensity: isDark ? 0.95 : 0.6 })),
    cpuFillMat: mark(new T.MeshStandardMaterial({ roughness: 0.3, emissiveIntensity: 0.7 })),
  };
  pool.set(nodeId, set);
  return set;
}

function applyNodeVisualStateInPlace(
  node: StudioThreeNode,
  styleId: StudioStyleId,
  mats: NodeMaterialSet,
  isDrop: boolean,
  pulseMaterials?: AnimatedNodeRig["pulseMaterials"],
): void {
  const isDark = styleId === "control";
  const isPop = styleId === "pop";
  const isBlueprint = styleId === "blueprint";
  const isSelected = Boolean(node.isSelected);
  const isFaulted = Boolean(node.isStopped || node.isPaused || node.isCritical || node.isWarning || node.cpuThrottlePct);
  const selectHex = isDrop ? "#10b981" : isDark ? "#38bdf8" : "#0284c7";
  const coreHex = node.isStopped
    ? "#f43f5e"
    : node.isPaused || node.cpuThrottlePct
      ? "#f59e0b"
      : node.isCritical
        ? "#f43f5e"
        : node.isWarning
          ? "#f59e0b"
          : isSelected || isDrop
            ? selectHex
            : node.palette.accent;

  mats.chassisMat.color.set(
    node.isStopped
      ? isDark
        ? "#1e293b"
        : "#cbd5e1"
      : isPop
        ? node.palette.cardFill
        : isDark
          ? "#131e36"
          : isBlueprint
            ? "#eff6ff"
            : "#f8fbff",
  );
  mats.chassisMat.roughness = isPop ? 0.34 : isDark ? 0.24 : isBlueprint ? 0.42 : 0.24;
  mats.chassisMat.metalness = isDark ? 0.52 : isPop ? 0.06 : isBlueprint ? 0.16 : 0.16;
  mats.chassisMat.clearcoat = isBlueprint ? 0.35 : 0.65;
  mats.chassisMat.emissive.set(
    isSelected || isDrop
      ? selectHex
      : isDark
        ? node.palette.iconBg
        : node.isCritical
          ? "#4c0519"
          : "#000000",
  );
  mats.chassisMat.emissiveIntensity =
    isSelected || isDrop
      ? isDark
        ? 0.42
        : 0.22
      : isDark
        ? 0.18
        : node.isCritical
          ? 0.12
          : 0;
  mats.chassisMat.transparent = isBlueprint;
  mats.chassisMat.opacity = isBlueprint ? 0.92 : 1;

  mats.coreMat.color.set(node.isStopped ? (isDark ? "#334155" : "#94a3b8") : coreHex);
  mats.coreMat.emissive.set(node.isStopped ? "#7f1d1d" : coreHex);
  const coreBase = node.isStopped
    ? 0.18
    : isSelected || isDrop
      ? isDark
        ? 1.95
        : 1.35
      : isDark
        ? 1.45
        : isPop
          ? 0.78
          : 0.9;
  mats.coreMat.emissiveIntensity = node.isStopped ? 0.18 : coreBase;
  if (pulseMaterials && pulseMaterials[0] && pulseMaterials[0].mat === mats.coreMat) {
    pulseMaterials[0].baseIntensity = coreBase;
    pulseMaterials[0].amp = node.isPaused ? 0.12 : isDark ? 0.45 : 0.28;
    pulseMaterials[0].speed = node.cpuThrottlePct ? 5.2 : 2.4;
  }

  mats.accentMat.color.set(coreHex);
  mats.accentMat.metalness = isDark ? 0.48 : 0.24;
  mats.accentMat.emissive.set(coreHex);
  mats.accentMat.emissiveIntensity = node.isStopped
    ? 0.12
    : isSelected || isDrop
      ? isDark
        ? 1.35
        : 0.85
      : isDark
        ? 0.85
        : node.isCritical || node.isWarning
          ? 0.45
          : 0.28;

  mats.edgeMat.color.set(
    isSelected || isDrop
      ? selectHex
      : isPop
        ? "#0f172a"
        : styleId === "daylight" && !node.isCritical && !node.isWarning
          ? "#334155"
          : node.palette.stroke,
  );
  mats.edgeMat.opacity =
    isSelected || isDrop ? 1 : isPop ? 0.96 : isDark ? 0.82 : isBlueprint ? 0.9 : 0.78;

  const ledColor = node.isStopped
    ? "#f43f5e"
    : node.isPaused || node.isWarning
      ? "#f59e0b"
      : "#10b981";
  mats.ledMat.color.set(ledColor);
  mats.ledMat.emissive.set(ledColor);
  mats.ledMat.emissiveIntensity = isDark ? 1.2 : 0.8;

  mats.floorGlowMat.color.set(coreHex);
  mats.floorGlowMat.opacity =
    isSelected || isDrop
      ? isDark
        ? 0.56
        : 0.34
      : isFaulted
        ? isDark
          ? 0.42
          : 0.24
        : isDark
          ? 0.34
          : isPop
            ? 0.16
            : 0.18;

  mats.frontFillMat.emissiveIntensity = isDark ? 0.95 : 0.6;
  const haloColor = node.isCritical
    ? "#f43f5e"
    : node.isWarning
      ? "#f59e0b"
      : isDrop
        ? "#10b981"
        : isDark
          ? "#38bdf8"
          : "#0284c7";
  mats.haloMat.color.set(haloColor);
  mats.haloMat.opacity = isSelected || isDrop ? 0.82 : 0.36;
}

function addOutlinedMesh(
  T: ThreeModule,
  parent: THREE.Group,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  edgeMaterial: THREE.LineBasicMaterial,
  position: [number, number, number],
  serviceId: string,
  rotation?: [number, number, number],
) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  if (rotation) mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { serviceId };
  const edges = new T.LineSegments(new T.EdgesGeometry(geometry, 22), edgeMaterial);
  edges.userData = { serviceId };
  mesh.add(edges);
  parent.add(mesh);
  return mesh;
}

/**
 * Studio-Grade Living 3D Architectural Diorama Node Builder:
 * - Sculpted PBR clearcoat ceramic, brushed anodized titanium & frosted crystal glass enclosures
 * - Distinct SE/C4/CNCF silhouettes: Octagonal Ingress Portal (GATEWAY), Glass-Atrium Compute Reactor
 *   with live 1..3x replica chambers & spinning 6-blade cooling turbine (SERVICE), Asymmetric Kinetic
 *   Flywheel Processor (WORKER), Crystalline Vault Silo (DATABASE), and Pressurized Glass Stream Hub (QUEUE)
 * - Telemetry-reactive 60fps animations: rotor speed from CPU/RPS, glowing breathing cores, sliding queue
 *   capsules, crystalline amber stasis dome on PAUSE, and rising smoke/ember motes on STOP
 */
function buildServiceRig(
  T: ThreeModule,
  node: StudioThreeNode,
  styleId: StudioStyleId,
  sharedTex: SharedStageTextures | null,
  sharedPool: Map<string, THREE.Material>,
  nodeMats: NodeMaterialSet,
  maxAnisotropy = 4,
): AnimatedNodeRig {
  const group = new T.Group();
  const wx = node.wx * WORLD_SCALE;
  const wz = node.wz * WORLD_SCALE;
  group.position.set(wx, 0, wz);
  group.userData = { serviceId: node.id };

  const isDark = styleId === "control";
  const isPop = styleId === "pop";
  const isBlueprint = styleId === "blueprint";
  const visualArchetype = resolveVisualArchetype(node);

  const rotors: AnimatedNodeRig["rotors"] = [];
  const hoverCores: AnimatedNodeRig["hoverCores"] = [];
  const pulseMaterials: AnimatedNodeRig["pulseMaterials"] = [];
  const streamCapsules: AnimatedNodeRig["streamCapsules"] = [];
  const smokeParticles: AnimatedNodeRig["smokeParticles"] = [];
  const telemetryBars: FrontTelemetryBarHandle[] = [];
  let stasisRing: THREE.Object3D | undefined;

  const isAlive = !node.isStopped && !node.isPaused;
  const loadFactor =
    node.cpuPct != null ? Math.max(0.6, Math.min(2.4, 0.75 + node.cpuPct / 55)) : 1.0;
  const rotorSpeedScale = node.isStopped || node.isPaused ? 0 : node.cpuThrottlePct ? 0.35 : loadFactor;

  // Curated Studio PBR Materials: structural metals/glass are shared & immutable; node accent/highlight materials are dedicated per node.id and pooled across rebuilds.
  const metalMat = getPooledMaterial(
    sharedPool,
    `metal:${styleId}`,
    () =>
      new T.MeshPhysicalMaterial({
        color: new T.Color(isDark ? "#334155" : isBlueprint ? "#bfdbfe" : isPop ? "#334155" : "#cbd5e1"),
        roughness: isDark ? 0.24 : isPop ? 0.34 : 0.22,
        metalness: isPop ? 0.38 : isBlueprint ? 0.45 : 0.78,
        clearcoat: isDark ? 0.5 : 0.35,
        clearcoatRoughness: 0.2,
      }),
  );

  const darkMetalMat = getPooledMaterial(
    sharedPool,
    `darkMetal:${styleId}`,
    () =>
      new T.MeshPhysicalMaterial({
        color: new T.Color(isDark ? "#0f172a" : isBlueprint ? "#1e3a8a" : "#1e293b"),
        roughness: 0.32,
        metalness: 0.65,
        clearcoat: 0.4,
      }),
  );

  const plinthMat = getPooledMaterial(
    sharedPool,
    `plinth:${styleId}`,
    () =>
      new T.MeshPhysicalMaterial({
        color: new T.Color(isDark ? "#172033" : isBlueprint ? "#dbeafe" : isPop ? "#fffdf7" : "#dbe6f3"),
        roughness: isDark ? 0.36 : isPop ? 0.4 : 0.32,
        metalness: isDark ? 0.38 : isPop ? 0.08 : 0.18,
        clearcoat: isDark ? 0.45 : 0.48,
        clearcoatRoughness: 0.24,
      }),
  );

  const glassColor = isDark ? "#93c5fd" : isBlueprint ? "#bfdbfe" : isPop ? node.palette.iconBg : "#e0f2fe";
  const glassMat = getPooledMaterial(
    sharedPool,
    `glass:${styleId}:${glassColor}`,
    () =>
      new T.MeshPhysicalMaterial({
        color: new T.Color(glassColor),
        roughness: 0.08,
        metalness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        transparent: true,
        opacity: isDark ? 0.28 : isBlueprint ? 0.32 : isPop ? 0.34 : 0.3,
        depthWrite: false,
      }),
  );

  const bezelMat = getPooledMaterial(
    sharedPool,
    `bezel:${isDark ? 1 : 0}`,
    () =>
      new T.MeshStandardMaterial({
        color: new T.Color(isDark ? "#020617" : "#0f172a"),
        roughness: 0.35,
        metalness: 0.45,
      }),
  );
  const trackMat = getPooledMaterial(
    sharedPool,
    "track",
    () => new T.MeshBasicMaterial({ color: new T.Color("#334155") }),
  );

  const { chassisMat, coreMat, accentMat, edgeMat, haloMat, floorGlowMat, ledMat, frontFillMat, cpuFillMat } = nodeMats;
  applyNodeVisualStateInPlace(node, styleId, nodeMats, Boolean(node.isDropTarget));

  if (!node.isStopped) {
    pulseMaterials.push({
      mat: coreMat,
      baseIntensity: node.isSelected || node.isDropTarget ? (isDark ? 1.95 : 1.35) : isDark ? 1.45 : isPop ? 0.78 : 0.9,
      amp: node.isPaused ? 0.12 : isDark ? 0.45 : 0.28,
      speed: node.cpuThrottlePct ? 5.2 : 2.4,
    });
  }

  const sculptureGroup = new T.Group();
  group.add(sculptureGroup);

  // 0. Grounded Soft Contact AO Shadow + Subtle Emissive Floor Bounce-Glow Pool
  const plinthW = 1.24;
  const plinthH = 0.095;
  const plinthD = 0.92;
  if (sharedTex) {
    const aoMat = getPooledMaterial(
      sharedPool,
      `ao:${styleId}`,
      () =>
        new T.MeshBasicMaterial({
          map: sharedTex.contactShadow,
          transparent: true,
          opacity: isDark ? 0.78 : isPop ? 0.35 : 0.52,
          depthWrite: false,
        }),
    );
    const aoMesh = new T.Mesh(
      new T.PlaneGeometry(plinthW + 0.56, plinthD + 0.52),
      aoMat,
    );
    aoMesh.rotation.x = -Math.PI / 2;
    aoMesh.position.y = 0.004;
    aoMesh.renderOrder = 1;
    group.add(aoMesh);

    if (!node.isStopped) {
      floorGlowMat.map = sharedTex.softGlow;
      floorGlowMat.blending = isDark ? T.AdditiveBlending : T.NormalBlending;
      floorGlowMat.needsUpdate = true;
      const floorGlow = new T.Mesh(
        new T.PlaneGeometry(plinthW + 0.72, plinthD + 0.64),
        floorGlowMat,
      );
      floorGlow.rotation.x = -Math.PI / 2;
      floorGlow.position.y = 0.006;
      floorGlow.renderOrder = 2;
      group.add(floorGlow);
    }
  }

  // 1. Sculpted 2-Tier Architectural Foundation Pedestal + Corner Anchor Feet + Glowing Trim Rail
  addOutlinedMesh(
    T,
    sculptureGroup,
    createRoundedSlabGeo(T, plinthW, 0.052, plinthD, 0.11, 0.012),
    metalMat,
    edgeMat,
    [0, 0, 0],
    node.id,
  );
  addOutlinedMesh(
    T,
    sculptureGroup,
    createRoundedSlabGeo(T, plinthW - 0.07, 0.045, plinthD - 0.07, 0.085, 0.01),
    plinthMat,
    edgeMat,
    [0, 0.05, 0],
    node.id,
  );
  // 4 brushed metallic corner docking pads
  const footGeo = new T.CylinderGeometry(0.048, 0.056, 0.042, 10);
  for (const [fx, fz] of [
    [-plinthW / 2 + 0.1, -plinthD / 2 + 0.1],
    [plinthW / 2 - 0.1, -plinthD / 2 + 0.1],
    [-plinthW / 2 + 0.1, plinthD / 2 - 0.1],
    [plinthW / 2 - 0.1, plinthD / 2 - 0.1],
  ] as const) {
    const foot = new T.Mesh(footGeo, darkMetalMat);
    foot.position.set(fx, 0.024, fz);
    foot.userData = { serviceId: node.id };
    sculptureGroup.add(foot);
  }
  // Luminous fiber-optic status strip wrapped around the front plinth rim
  const rail = new T.Mesh(new T.BoxGeometry(plinthW - 0.24, 0.024, 0.026), accentMat);
  rail.position.set(0, 0.052, plinthD / 2 + 0.002);
  rail.userData = { serviceId: node.id };
  sculptureGroup.add(rail);

  let topY = 0.72;
  const { canvas: topPlateCanvas, texture: topPlateTex, sig: topPlateSig } = createTopPlateTexture(T, node, styleId, maxAnisotropy);
  const topPlateMat = new T.MeshBasicMaterial({
    map: topPlateTex,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  if (visualArchetype === "GATEWAY") {
    // Open frame signals ingress without claiming an actual port or traffic direction.
    const uprightH = 0.44;
    for (const side of [-1, 1]) {
      addOutlinedMesh(
        T, sculptureGroup, createRoundedSlabGeo(T, 0.14, uprightH, 0.34),
        metalMat, edgeMat, [side * 0.35, plinthH, -0.04], node.id,
      );
    }
    addOutlinedMesh(
      T, sculptureGroup, createRoundedSlabGeo(T, 0.84, 0.095, 0.34),
      chassisMat, edgeMat, [0, plinthH + uprightH, -0.04], node.id,
    );
    const routingMark = new T.Mesh(new T.BoxGeometry(0.44, 0.018, 0.025), accentMat);
    routingMark.position.set(0, plinthH + uprightH + 0.047, 0.135);
    routingMark.userData = { serviceId: node.id };
    sculptureGroup.add(routingMark);

    const lectern = new T.Group();
    lectern.position.set(0, plinthH + 0.145, 0.44);
    lectern.rotation.x = -Math.PI / 3.8;
    const lecternBack = new T.Mesh(new T.BoxGeometry(0.36, 0.23, 0.016), darkMetalMat);
    lecternBack.userData = { serviceId: node.id };
    lectern.add(lecternBack);
    const gwPlate = new T.Mesh(new T.PlaneGeometry(0.34, 0.21), topPlateMat);
    gwPlate.position.z = 0.01;
    gwPlate.userData = { serviceId: node.id };
    lectern.add(gwPlate);
    sculptureGroup.add(lectern);

    if (!node.isStopped) {
      telemetryBars.push(
        attachFrontTelemetryBar(T, sculptureGroup, node, 0.74, plinthH * 0.56, plinthD / 2 + 0.012, bezelMat, trackMat, ledMat, frontFillMat, cpuFillMat),
      );
    }
    topY = plinthH + uprightH + 0.095;
  } else if (visualArchetype === "DATABASE") {
    // ── SCULPTED CRYSTALLINE DATA VAULT SILO ─────────────────────────────────────────
    const siloH = node.isStopped ? 0.22 : 0.56;
    const siloCenterY = plinthH + siloH / 2 + 0.02;

    // Continuous glowing crystalline vertical data-core inside glass sleeve
    const dataCore = new T.Mesh(
      new T.CylinderGeometry(0.2, 0.2, Math.max(0.14, siloH - 0.06), 24),
      metalMat,
    );
    dataCore.position.set(0, siloCenterY, 0);
    dataCore.userData = { serviceId: node.id };
    sculptureGroup.add(dataCore);

    // Frosted crystal glass cylindrical containment sleeve
    const glassSleeve = new T.Mesh(
      new T.CylinderGeometry(0.35, 0.35, siloH, 28),
      glassMat,
    );
    glassSleeve.position.set(0, siloCenterY, 0);
    glassSleeve.userData = { serviceId: node.id };
    sculptureGroup.add(glassSleeve);

    // 3 sculpted beveled metallic vault rings wrapping the glass silo
    const ringCount = node.isStopped ? 1 : 3;
    for (let i = 0; i < ringCount; i++) {
      const ry = plinthH + 0.07 + i * ((siloH - 0.08) / Math.max(1, ringCount - 1));
      const disc = addOutlinedMesh(
        T,
        sculptureGroup,
        new T.CylinderGeometry(0.41, 0.41, 0.055, 24),
        i === ringCount - 1 ? chassisMat : metalMat,
        edgeMat,
        [0, ry, 0],
        node.id,
      );
      disc.castShadow = true;
    }

    // 4 vertical brushed-titanium clamping ribs
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const rib = new T.Mesh(new T.BoxGeometry(0.045, siloH + 0.02, 0.055), darkMetalMat);
      rib.position.set(Math.cos(a) * 0.39, siloCenterY, Math.sin(a) * 0.39);
      rib.rotation.y = -a;
      rib.castShadow = true;
      rib.userData = { serviceId: node.id };
      sculptureGroup.add(rib);
    }

    // Orbiting horizontal data-sync halo ring
    if (!node.isStopped) {
      const syncRing = new T.Mesh(new T.TorusGeometry(0.45, 0.013, 10, 40), accentMat);
      syncRing.rotation.x = Math.PI / 2;
      syncRing.position.set(0, siloCenterY, 0);
      syncRing.userData = { serviceId: node.id };
      sculptureGroup.add(syncRing);
      if (isAlive) {
        hoverCores.push({ obj: syncRing, baseY: siloCenterY, amp: 0.12, speed: 1.6 });
      }
    }

    const stackTop = plinthH + siloH + 0.06;
    const topDisk = new T.Mesh(new T.CircleGeometry(0.36, 28), topPlateMat);
    topDisk.rotation.x = -Math.PI / 2;
    topDisk.position.set(0, stackTop + 0.004, 0);
    topDisk.userData = { serviceId: node.id };
    sculptureGroup.add(topDisk);

    if (!node.isStopped) {
      telemetryBars.push(
        attachFrontTelemetryBar(T, sculptureGroup, node, 0.72, plinthH * 0.62, plinthD / 2 + 0.012, bezelMat, trackMat, ledMat, frontFillMat, cpuFillMat),
      );
    }
    topY = stackTop + 0.08;
  } else if (visualArchetype === "QUEUE") {
    // ── SCULPTED PRESSURIZED GLASS STREAM CONDUIT HUB ────────────────────────────────
    for (const cx of [-0.34, 0.34]) {
      addOutlinedMesh(
        T,
        sculptureGroup,
        createRoundedSlabGeo(T, 0.16, 0.22, 0.56, 0.04, 0.01),
        metalMat,
        edgeMat,
        [cx, plinthH, 0],
        node.id,
      );
    }
    const pipeY = plinthH + 0.34;
    // Transparent pressurized glass horizontal tube
    const glassPipe = new T.Mesh(
      new T.CylinderGeometry(0.22, 0.22, 0.96, 28),
      glassMat,
    );
    glassPipe.rotation.z = Math.PI / 2;
    glassPipe.position.set(0, pipeY, 0);
    glassPipe.userData = { serviceId: node.id };
    sculptureGroup.add(glassPipe);

    // Inner glowing energy guide rail + 3 animated sliding message capsules
    const guideRail = new T.Mesh(
      new T.CylinderGeometry(0.032, 0.032, 0.9, 12),
      accentMat,
    );
    guideRail.rotation.z = Math.PI / 2;
    guideRail.position.set(0, pipeY, 0);
    guideRail.userData = { serviceId: node.id };
    sculptureGroup.add(guideRail);

    const capsuleGeo = new T.CapsuleGeometry(0.068, 0.08, 8, 12);
    for (let i = 0; i < 3; i++) {
      const cap = new T.Mesh(capsuleGeo, coreMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(-0.34 + i * 0.34, pipeY, 0);
      cap.userData = { serviceId: node.id };
      sculptureGroup.add(cap);
      if (isAlive) {
        const baseSpeed = 0.42;
        streamCapsules.push({
          obj: cap,
          minX: -0.36,
          maxX: 0.36,
          speed: baseSpeed * rotorSpeedScale,
          baseSpeed,
          phase: i / 3,
        });
      }
    }

    // 3 brushed-metal flanged pressure collars
    for (const rx of [-0.43, 0, 0.43]) {
      const flange = new T.Mesh(new T.TorusGeometry(0.235, 0.028, 12, 28), metalMat);
      flange.rotation.y = Math.PI / 2;
      flange.position.set(rx, pipeY, 0);
      flange.castShadow = true;
      flange.userData = { serviceId: node.id };
      sculptureGroup.add(flange);

      const glowRing = new T.Mesh(new T.TorusGeometry(0.245, 0.01, 8, 28), accentMat);
      glowRing.rotation.y = Math.PI / 2;
      glowRing.position.set(rx, pipeY, 0);
      glowRing.userData = { serviceId: node.id };
      sculptureGroup.add(glowRing);
    }
    if (!node.isStopped) {
      telemetryBars.push(
        attachFrontTelemetryBar(T, sculptureGroup, node, 0.72, plinthH * 0.62, plinthD / 2 + 0.012, bezelMat, trackMat, ledMat, frontFillMat, cpuFillMat),
      );
    }
    topY = pipeY + 0.28;
  } else if (visualArchetype === "WORKER") {
    // ── SCULPTED ASYMMETRIC ASYNC RELAY & KINETIC FLYWHEEL PROCESSOR ─────────────────
    // Left intake chamber with hovering crystalline message prism + compact status plate
    const intakeH = node.isStopped ? 0.12 : 0.22;
    addOutlinedMesh(
      T,
      sculptureGroup,
      createRoundedSlabGeo(T, 0.44, intakeH, 0.62, 0.055, 0.012),
      chassisMat,
      edgeMat,
      [-0.28, plinthH, 0],
      node.id,
    );
    const intakeCollar = new T.Mesh(new T.TorusGeometry(0.145, 0.018, 10, 24), metalMat);
    intakeCollar.rotation.x = Math.PI / 2;
    intakeCollar.position.set(-0.28, plinthH + intakeH + 0.01, -0.11);
    intakeCollar.userData = { serviceId: node.id };
    sculptureGroup.add(intakeCollar);

    const intakePrism = new T.Mesh(
      new T.OctahedronGeometry(node.isStopped ? 0.065 : 0.095, 0),
      coreMat,
    );
    const prismBaseY = plinthH + intakeH + 0.13;
    intakePrism.position.set(-0.28, node.isStopped ? plinthH + intakeH + 0.05 : prismBaseY, -0.11);
    intakePrism.userData = { serviceId: node.id };
    sculptureGroup.add(intakePrism);
    if (isAlive) {
      rotors.push({ obj: intakePrism, axis: "y", speed: -2.0 * rotorSpeedScale, baseSpeed: -2.0 });
      hoverCores.push({ obj: intakePrism, baseY: prismBaseY, amp: 0.028, speed: 3.1 });
    }

    // Crisp compact «worker» nameplate on front-left terrace
    const wPlate = new T.Mesh(new T.PlaneGeometry(0.36, 0.24), topPlateMat);
    wPlate.rotation.x = -Math.PI / 2;
    wPlate.position.set(-0.28, plinthH + intakeH + 0.005, 0.15);
    wPlate.userData = { serviceId: node.id };
    sculptureGroup.add(wPlate);

    // Connecting pressurized bridge conduit from intake to kinetic flywheel drum
    const bridge = new T.Mesh(new T.CylinderGeometry(0.055, 0.055, 0.24, 14), metalMat);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0.0, plinthH + 0.18, 0);
    bridge.castShadow = true;
    bridge.userData = { serviceId: node.id };
    sculptureGroup.add(bridge);

    // A low rectangular processing module keeps the storage silhouette exclusive to databases.
    const processorX = 0.25;
    const processorTop = plinthH + 0.29;
    addOutlinedMesh(
      T, sculptureGroup, createRoundedSlabGeo(T, 0.57, 0.29, 0.62),
      chassisMat, edgeMat, [processorX, plinthH, 0], node.id,
    );
    // Parallel processing lanes distinguish the worker from a service cooling fan.
    for (const offset of [-0.12, 0, 0.12]) {
      addOutlinedMesh(
        T, sculptureGroup, createRoundedSlabGeo(T, 0.055, 0.055, 0.40, 0.018),
        metalMat, edgeMat, [processorX + offset, processorTop, 0], node.id,
      );
    }

    if (!node.isStopped) {
      telemetryBars.push(
        attachFrontTelemetryBar(T, sculptureGroup, node, 0.84, plinthH * 0.62, plinthD / 2 + 0.012, bezelMat, trackMat, ledMat, frontFillMat, cpuFillMat),
      );
    }
    topY = Math.max(processorTop + 0.07, prismBaseY + 0.13);
  } else {
    // ── SCULPTED GLASS-ATRIUM COMPUTE REACTOR (1..3x LIVE PHYSICAL REPLICAS + SPINNING TURBINE) ──
    const podCount = node.isStopped ? 1 : Math.max(1, Math.min(3, node.replicas || 1));
    const lowerH = 0.085;
    const chamberH = node.isStopped ? 0.11 : 0.27;
    const topCapH = 0.075;
    const totalPodH = lowerH + chamberH + topCapH;
    const podD = 0.70;
    const spanW = 1.04;
    const gap = 0.065;
    const podW = (spanW - gap * (podCount - 1)) / podCount;

    for (let i = 0; i < podCount; i++) {
      const px = -spanW / 2 + podW / 2 + i * (podW + gap);

      // A. Chamfered lower ceramic/titanium manifold deck
      addOutlinedMesh(
        T,
        sculptureGroup,
        createRoundedSlabGeo(T, podW, lowerH, podD, 0.055, 0.012),
        chassisMat,
        edgeMat,
        [px, plinthH, 0],
        node.id,
      );

      // B. Open-frame crystal glass atrium chamber (visible glowing compute wafers inside!)
      const chamberBaseY = plinthH + lowerH;
      const chamberCenterY = chamberBaseY + chamberH / 2;
      const glassShell = new T.Mesh(
        createRoundedSlabGeo(T, Math.max(0.18, podW - 0.07), chamberH, podD - 0.08, 0.04, 0.008),
        glassMat,
      );
      glassShell.position.set(px, chamberBaseY, 0);
      glassShell.userData = { serviceId: node.id };
      sculptureGroup.add(glassShell);

      // 4 brushed aluminum corner pillars framing the glass chamber
      const pillarGeo = new T.CylinderGeometry(0.022, 0.024, chamberH + 0.01, 10);
      const colDx = Math.max(0.08, podW / 2 - 0.048);
      const colDz = podD / 2 - 0.052;
      for (const [cx, cz] of [
        [-colDx, -colDz],
        [colDx, -colDz],
        [-colDx, colDz],
        [colDx, colDz],
      ] as const) {
        const pillar = new T.Mesh(pillarGeo, metalMat);
        pillar.position.set(px + cx, chamberCenterY, cz);
        pillar.castShadow = true;
        pillar.userData = { serviceId: node.id };
        sculptureGroup.add(pillar);
      }

      // Luminous horizontally-stacked compute core wafers visible inside the crystal chamber
      const waferCount = node.isStopped ? 1 : 3;
      const waferW = Math.max(0.12, podW - 0.18);
      const waferD = podD - 0.22;
      for (let w = 0; w < waferCount; w++) {
        const wy = chamberBaseY + 0.045 + w * ((chamberH - 0.09) / Math.max(1, waferCount - 1));
        const wafer = new T.Mesh(
          createRoundedSlabGeo(T, waferW, 0.036, waferD, 0.03, 0.006),
          coreMat,
        );
        wafer.position.set(px, wy - 0.018, 0);
        wafer.userData = { serviceId: node.id };
        sculptureGroup.add(wafer);
      }

      // Sculpted side brushed-metal heatsink louver fins on outer left/right edges
      if (podCount === 1 || i === 0 || i === podCount - 1) {
        const finGeo = new T.BoxGeometry(0.045, 0.018, podD - 0.22);
        const sides = podCount === 1 ? [-1, 1] : i === 0 ? [-1] : [1];
        for (const side of sides) {
          for (let f = 0; f < 3; f++) {
            const fin = new T.Mesh(finGeo, metalMat);
            fin.position.set(
              px + side * (podW / 2 + 0.006),
              chamberBaseY + 0.055 + f * ((chamberH - 0.11) / 2),
              0,
            );
            fin.castShadow = true;
            fin.userData = { serviceId: node.id };
            sculptureGroup.add(fin);
          }
        }
      }

      // C. Upper chamfered ceramic/titanium shroud crown
      const crownBaseY = chamberBaseY + chamberH;
      addOutlinedMesh(
        T,
        sculptureGroup,
        createRoundedSlabGeo(T, podW, topCapH, podD, 0.055, 0.012),
        chassisMat,
        edgeMat,
        [px, crownBaseY, 0],
        node.id,
      );

      // D. Recessed circular brushed-metal intake shroud + REAL SPINNING 6-BLADE 3D COOLING TURBINE
      const turbineR = podCount === 1 ? 0.15 : podCount === 2 ? 0.12 : 0.09;
      const turbineX = podCount === 1 ? px - 0.24 : px;
      const turbineZ = podCount === 1 ? 0 : -0.02;
      const topSurfaceY = crownBaseY + topCapH;

      const fanWell = new T.Mesh(
        new T.CylinderGeometry(turbineR, turbineR, 0.014, 22),
        darkMetalMat,
      );
      fanWell.position.set(turbineX, topSurfaceY + 0.002, turbineZ);
      fanWell.userData = { serviceId: node.id };
      sculptureGroup.add(fanWell);

      const fanShroud = new T.Mesh(
        new T.TorusGeometry(turbineR + 0.012, 0.02, 10, 26),
        metalMat,
      );
      fanShroud.rotation.x = Math.PI / 2;
      fanShroud.position.set(turbineX, topSurfaceY + 0.012, turbineZ);
      fanShroud.userData = { serviceId: node.id };
      sculptureGroup.add(fanShroud);

      const rotor = buildTurbineRotor(T, turbineR * 0.88, accentMat, darkMetalMat, node.id);
      rotor.position.set(turbineX, topSurfaceY + 0.016, turbineZ);
      sculptureGroup.add(rotor);
      if (isAlive) {
        const baseSpeed = 2.6 + i * 0.35;
        rotors.push({ obj: rotor, axis: "y", speed: baseSpeed * rotorSpeedScale, baseSpeed });
      }

      // E. Crisp engineering top nameplate mounted cleanly beside the turbine (1x) or on front rim (2x/3x)
      if (podCount === 1) {
        const plate = new T.Mesh(new T.PlaneGeometry(0.46, 0.44), topPlateMat);
        plate.rotation.x = -Math.PI / 2;
        plate.position.set(px + 0.22, topSurfaceY + 0.005, 0);
        plate.userData = { serviceId: node.id };
        sculptureGroup.add(plate);
      } else {
        const miniPlate = new T.Mesh(
          new T.PlaneGeometry(Math.max(0.18, podW - 0.08), 0.16),
          topPlateMat,
        );
        miniPlate.rotation.x = -Math.PI / 2;
        miniPlate.position.set(px, topSurfaceY + 0.005, podD / 2 - 0.12);
        miniPlate.userData = { serviceId: node.id };
        sculptureGroup.add(miniPlate);
      }

      // F. Front recessed RAM + CPU telemetry bezel bar on each pod
      if (!node.isStopped) {
        const gaugeHolder = new T.Group();
        gaugeHolder.position.set(px, 0, 0);
        telemetryBars.push(
          attachFrontTelemetryBar(
            T,
            gaugeHolder,
            node,
            Math.max(0.22, podW - 0.08),
            plinthH + lowerH * 0.65,
            podD / 2 + 0.004,
            bezelMat,
            trackMat,
            ledMat,
            frontFillMat,
            cpuFillMat,
          ),
        );
        sculptureGroup.add(gaugeHolder);
      }
    }

    topY = plinthH + totalPodH + 0.08;
  }

  // ── REACTIVE FAULT FX: Crystalline Amber Stasis Field (PAUSE) ───────────────────────
  if (node.isPaused) {
    const stasisH = Math.max(0.48, topY - plinthH + 0.08);
    const domeGeo = new T.CylinderGeometry(0.64, 0.68, stasisH, 6, 1, false);
    const stasisDomeMat = getPooledMaterial(
      sharedPool,
      "stasisDome",
      () =>
        new T.MeshPhysicalMaterial({
          color: new T.Color("#f59e0b"),
          emissive: new T.Color("#d97706"),
          emissiveIntensity: 0.22,
          roughness: 0.12,
          clearcoat: 1.0,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
        }),
    );
    const domeFill = new T.Mesh(domeGeo, stasisDomeMat);
    domeFill.position.set(0, plinthH + stasisH / 2, 0);
    domeFill.userData = { serviceId: node.id };
    domeFill.add(
      new T.LineSegments(
        new T.EdgesGeometry(domeGeo, 12),
        new T.LineBasicMaterial({ color: new T.Color("#f59e0b"), transparent: true, opacity: 0.78 }),
      ),
    );
    sculptureGroup.add(domeFill);

    const scanRing = new T.Mesh(
      new T.TorusGeometry(0.67, 0.014, 8, 6),
      new T.MeshBasicMaterial({ color: new T.Color("#fbbf24"), transparent: true, opacity: 0.9 }),
    );
    scanRing.rotation.x = Math.PI / 2;
    scanRing.position.set(0, plinthH + stasisH * 0.55, 0);
    scanRing.userData = { serviceId: node.id };
    sculptureGroup.add(scanRing);
    stasisRing = scanRing;
  }

  // ── REACTIVE FAULT FX: Rising Smoke / Ember Motes & Crimson Hazard Beacon (STOPPED) ──
  if (node.isStopped) {
    const hazardMat = new T.MeshStandardMaterial({
      color: new T.Color("#f43f5e"),
      emissive: new T.Color("#f43f5e"),
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    pulseMaterials.push({ mat: hazardMat, baseIntensity: 1.0, amp: 0.85, speed: 5.5 });
    const hazardBeacon = new T.Mesh(new T.SphereGeometry(0.055, 12, 12), hazardMat);
    hazardBeacon.position.set(0, topY + 0.04, 0);
    hazardBeacon.userData = { serviceId: node.id };
    sculptureGroup.add(hazardBeacon);

    for (let s = 0; s < 5; s++) {
      const isEmber = s % 2 === 1;
      const mote = new T.Mesh(
        new T.SphereGeometry(isEmber ? 0.028 : 0.058, 10, 10),
        new T.MeshBasicMaterial({
          color: new T.Color(isEmber ? "#fb7185" : isDark ? "#64748b" : "#94a3b8"),
          transparent: true,
          opacity: isEmber ? 0.85 : 0.42,
          depthWrite: false,
        }),
      );
      const bx = Math.cos(s * 1.4) * 0.18;
      const bz = Math.sin(s * 1.4) * 0.14;
      mote.position.set(bx, topY + 0.06, bz);
      sculptureGroup.add(mote);
      smokeParticles.push({
        mesh: mote,
        baseX: bx,
        baseZ: bz,
        baseY: topY + 0.04,
        maxRise: 0.52 + (s % 3) * 0.12,
        speed: 0.36 + (s % 3) * 0.1,
        phase: s * 0.21,
      });
    }
  }

  // Always allocate the lightweight halo mesh so selection/drop-target toggles update in-place
  // with zero scene rebuild or GLSL shader recompilation.
  const outerW = plinthW + 0.18;
  const outerD = plinthD + 0.18;
  const innerW = plinthW + 0.06;
  const innerD = plinthD + 0.06;
  const makeRoundedPath = (w: number, d: number, r: number) => {
    const hw = w / 2;
    const hd = d / 2;
    const p = new T.Shape();
    p.moveTo(-hw + r, -hd);
    p.lineTo(hw - r, -hd);
    p.quadraticCurveTo(hw, -hd, hw, -hd + r);
    p.lineTo(hw, hd - r);
    p.quadraticCurveTo(hw, hd, hw - r, hd);
    p.lineTo(-hw + r, hd);
    p.quadraticCurveTo(-hw, hd, -hw, hd - r);
    p.lineTo(-hw, -hd + r);
    p.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
    return p;
  };
  const outerShape = makeRoundedPath(outerW, outerD, 0.16);
  const hole = makeRoundedPath(innerW, innerD, 0.12);
  outerShape.holes.push(hole);

  const haloGeo = new T.ShapeGeometry(outerShape, 8);
  const halo: THREE.Mesh = new T.Mesh(haloGeo, haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.016;
  halo.visible = Boolean(node.isSelected || node.isDropTarget || node.isCritical || node.isWarning);
  halo.userData = { serviceId: node.id };
  group.add(halo);

  // Crisp 3D Floating Service Pill Sprite + subtle vertical anchor pin tying label to its exact block
  const labelSprite = createNodeLabelSprite(T, node, styleId, maxAnisotropy);
  const labelBaseY = topY + 0.28;
  labelSprite.position.set(0, labelBaseY, 0);
  labelSprite.userData = { serviceId: node.id };
  group.add(labelSprite);

  const pinGeo = new T.BufferGeometry().setFromPoints([
    new T.Vector3(0, topY + 0.04, 0),
    new T.Vector3(0, labelBaseY - 0.14, 0),
  ]);
  const pinMat = new T.LineBasicMaterial({
    color: new T.Color(node.palette.pillStroke),
    transparent: true,
    opacity: isDark ? 0.55 : 0.45,
  });
  const labelPin = new T.Line(pinGeo, pinMat);
  labelPin.renderOrder = 19;
  labelPin.userData = { serviceId: node.id };
  group.add(labelPin);

  const labelPriority = node.isSelected
    ? 3
    : node.isCritical
      ? 2
      : node.isWarning
        ? 1
        : 0;
  const labelText = node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label;
  const labelRole =
    visualArchetype === "DATABASE"
      ? "DB"
      : visualArchetype === "GATEWAY"
        ? "GW"
        : visualArchetype === "SERVICE"
          ? "SVC"
          : visualArchetype;
  const labelBadge =
    node.badgeOverride ||
    (node.isStopped
      ? "0x"
      : node.isPaused
        ? "PAUSED"
        : node.cpuThrottlePct
          ? `×${node.replicas}·${node.cpuThrottlePct}%`
          : `×${node.replicas}`);

  return {
    id: node.id,
    group,
    baseY: 0,
    phase: (node.wx * 0.013 + node.wz * 0.017) % (Math.PI * 2),
    active: isAlive,
    halo,
    replicaPods: [],
    rotors,
    hoverCores,
    pulseMaterials,
    streamCapsules,
    smokeParticles,
    stasisRing,
    coreMat,
    accentMat,
    edgeMat,
    chassisMat,
    ledMat,
    floorGlowMat,
    topPlateCanvas,
    topPlateTex,
    topPlateSig,
    telemetryBars,
    labelSprite,
    labelPin,
    labelPriority,
    labelBaseY,
    labelBaseW: labelSprite.scale.x,
    labelBaseH: labelSprite.scale.y,
    labelMeta: {
      text: labelText,
      roleLabel: labelRole,
      badge: labelBadge,
      pillBg: node.palette.pillBg,
      pillStroke: node.palette.pillStroke,
      pillChipBg: node.palette.pillChipBg,
      pillTextFill: node.palette.pillTextFill,
      pillCountFill: node.palette.pillCountFill,
      isSelected: node.isSelected,
      isCritical: node.isCritical,
      isWarning: node.isWarning,
      isStopped: node.isStopped,
      isPaused: Boolean(node.isPaused),
      anchorY: topY + 0.04,
    },
  };
}

/**
 * Pixel-exact 2D vector overlay renderer shared identically by Live View, Smart Snapshots, and 3D WebGL Videos.
 * Keeps service tags & edge latency badges crisp at native OS typography across all zoom levels without
 * WebGL mipmap blur, ACESFilmic tone-mapping washout, or distance shrinkage.
 */
function renderSharp2DLabels(
  T: ThreeModule,
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  perspCam: THREE.PerspectiveCamera,
  nodeRigs: readonly AnimatedNodeRig[],
  edgeRigs: readonly EdgeRig[],
  styleId: StudioStyleId,
  showNodeTags: boolean,
  showEdgeTags: boolean,
  camZoom: number,
  options?: StudioDrawLabels2DOptions,
) {
  if (viewW <= 0 || viewH <= 0) return;
  const hitRects = options?.recordHitRects;
  if (hitRects) hitRects.length = 0;
  if (!showNodeTags && !showEdgeTags) return;

  const offsetX = options?.offsetX ?? 0;
  const offsetY = options?.offsetY ?? 0;
  const boundsX = options?.clipX ?? 0;
  const boundsY = options?.clipY ?? 0;
  const boundsW = options?.clipW ?? viewW;
  const boundsH = options?.clipH ?? viewH;
  const s = options?.scale ?? 1;
  const compact = camZoom < 0.72 || nodeRigs.length >= 13;
  const isMono = styleId === "blueprint";
  const isLight = !STUDIO_STYLES[styleId].isDark;

  const textSize = Math.round((compact ? 11.5 : 12.5) * s * 2) / 2;
  const chipSize = Math.round((compact ? 9.5 : 10) * s * 2) / 2;
  const pillH = Math.round((compact ? 22 : 25) * s);
  const chipH = Math.round((compact ? 15 : 16.5) * s);
  const padX = Math.round((compact ? 6 : 7.5) * s);
  const gap = Math.round((compact ? 5 : 6) * s);
  const margin = Math.round(4 * s);

  const labelFont = `700 ${textSize}px ${
    isMono
      ? "ui-monospace, SFMono-Regular, Menlo, monospace"
      : "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
  }`;
  const chipFont = `700 ${chipSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;

  ctx.save();
  if (options?.clipW && options?.clipH) {
    ctx.beginPath();
    ctx.rect(boundsX, boundsY, boundsW, boundsH);
    ctx.clip();
  }

  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  const proj = new T.Vector3();
  const anchorProj = new T.Vector3();
  const overlapArea = (x: number, y: number, w: number, h: number) => {
    let area = 0;
    for (const r of placed) {
      const ox = Math.max(0, Math.min(x + w + margin, r.x + r.w + margin) - Math.max(x, r.x));
      const oy = Math.max(0, Math.min(y + h + margin, r.y + r.h + margin) - Math.max(y, r.y));
      area += ox * oy;
    }
    return area;
  };

  if (showNodeTags && nodeRigs.length > 0) {
    type ProjectedNodeLabel = {
      rig: AnimatedNodeRig;
      depth: number;
      anchorX: number;
      anchorY: number;
      baseX: number;
      baseY: number;
      pillW: number;
      chipW: number;
      badgeW: number;
      x: number;
      y: number;
    };
    const items: ProjectedNodeLabel[] = [];
    for (const rig of nodeRigs) {
      proj.set(rig.group.position.x, rig.labelBaseY + 0.08, rig.group.position.z).project(perspCam);
      if (proj.z < -1 || proj.z > 1) continue;
      anchorProj
        .set(rig.group.position.x, rig.labelMeta.anchorY, rig.group.position.z)
        .project(perspCam);
      const baseX = offsetX + (proj.x * 0.5 + 0.5) * viewW;
      const baseY = offsetY + (-proj.y * 0.5 + 0.5) * viewH;
      const anchorX = offsetX + (anchorProj.x * 0.5 + 0.5) * viewW;
      const anchorY = offsetY + (-anchorProj.y * 0.5 + 0.5) * viewH;
      if (options?.clipY !== undefined && options.clipY > 0 && anchorY < boundsY - 6) {
        continue;
      }
      if (
        anchorX < boundsX - 120 ||
        anchorX > boundsX + boundsW + 120 ||
        anchorY < boundsY - 120 ||
        anchorY > boundsY + boundsH + 120
      ) {
        continue;
      }

      ctx.font = labelFont;
      const textW = Math.ceil(ctx.measureText(rig.labelMeta.text).width);
      ctx.font = chipFont;
      const chipW = Math.ceil(ctx.measureText(rig.labelMeta.roleLabel).width) + Math.round(9 * s);
      const badgeW = Math.max(
        Math.round(21 * s),
        Math.ceil(ctx.measureText(rig.labelMeta.badge).width) + Math.round(9 * s),
      );
      const pillW = padX + chipW + gap + textW + gap + badgeW + padX;
      items.push({
        rig,
        depth: proj.z,
        anchorX,
        anchorY,
        baseX,
        baseY,
        pillW,
        chipW,
        badgeW,
        x: 0,
        y: 0,
      });
    }

    items.sort((a, b) => {
      if (b.rig.labelPriority !== a.rig.labelPriority) {
        return b.rig.labelPriority - a.rig.labelPriority;
      }
      return a.depth - b.depth;
    });

    const candidateOffsets: ReadonlyArray<readonly [number, number]> = [
      [0, -10],
      [0, -28],
      [-44, -16],
      [44, -16],
      [0, -46],
      [-68, -30],
      [68, -30],
      [0, 14],
      [-86, -12],
      [86, -12],
    ];

    for (const item of items) {
      let bestX = item.baseX - item.pillW / 2;
      let bestY = item.baseY - pillH;
      let bestOverlap = Number.POSITIVE_INFINITY;
      const minX = boundsX + 6;
      const maxX = Math.max(minX, boundsX + boundsW - 6 - item.pillW);
      const minY = boundsY + 6;
      const maxY = Math.max(minY, boundsY + boundsH - 6 - pillH);

      for (const [dx, dy] of candidateOffsets) {
        const cx = Math.max(minX, Math.min(maxX, Math.round(item.baseX + dx * s - item.pillW / 2)));
        const cy = Math.max(minY, Math.min(maxY, Math.round(item.baseY + dy * s - pillH / 2)));
        const area = overlapArea(cx, cy, item.pillW, pillH);
        if (area === 0) {
          bestX = cx;
          bestY = cy;
          bestOverlap = 0;
          break;
        }
        if (area < bestOverlap) {
          bestOverlap = area;
          bestX = cx;
          bestY = cy;
        }
      }
      item.x = Math.round(bestX);
      item.y = Math.round(bestY);
      placed.push({ x: item.x, y: item.y, w: item.pillW, h: pillH });
      if (hitRects) {
        hitRects.push({
          serviceId: item.rig.id,
          x: item.x,
          y: item.y,
          w: item.pillW,
          h: pillH,
        });
      }
    }

    // Pass A: crisp 1.25px tether pins from each 3D block top to its pill edge
    for (const item of items) {
      const m = item.rig.labelMeta;
      const targetX = Math.max(item.x + 8, Math.min(item.x + item.pillW - 8, item.anchorX));
      const targetY = item.y + pillH < item.anchorY ? item.y + pillH : item.y;
      const pinColor = m.isCritical
        ? "#e11d48"
        : m.isWarning
          ? "#d97706"
          : m.isSelected
            ? "#0284c7"
            : styleId === "control"
              ? "rgba(148,163,184,0.72)"
              : "rgba(51,65,85,0.62)";
      ctx.beginPath();
      ctx.moveTo(Math.round(item.anchorX) + 0.5, Math.round(item.anchorY) + 0.5);
      ctx.lineTo(Math.round(targetX) + 0.5, Math.round(targetY) + 0.5);
      ctx.strokeStyle = pinColor;
      ctx.lineWidth = Math.max(1, 1.25 * s);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(Math.round(item.anchorX), Math.round(item.anchorY), Math.max(2, 2.4 * s), 0, Math.PI * 2);
      ctx.fillStyle = pinColor;
      ctx.fill();
    }

    // Pass B: native-pixel crisp vector service tag pills
    for (const item of items) {
      const m = item.rig.labelMeta;
      const rx = styleId === "blueprint" ? Math.round(5 * s) : pillH / 2;
      const x = item.x;
      const y = item.y;

      const bgFill =
        styleId === "daylight"
          ? m.isCritical
            ? "#fff1f2"
            : m.isWarning
              ? "#fffbeb"
              : "#ffffff"
          : styleId === "control"
            ? m.isCritical
              ? "#240a14"
              : m.isWarning
                ? "#221706"
                : "#0b1220"
            : m.pillBg;
      const borderStroke =
        styleId === "daylight"
          ? m.isCritical
            ? "#e11d48"
            : m.isWarning
              ? "#d97706"
              : m.isSelected
                ? "#0284c7"
                : "#475569"
          : styleId === "control"
            ? m.isCritical
              ? "#fb7185"
              : m.isWarning
                ? "#fbbf24"
                : m.isSelected
                  ? "#38bdf8"
                  : "#64748b"
            : m.pillStroke;
      const textFill =
        styleId === "daylight"
          ? m.isCritical
            ? "#9f1239"
            : "#0f172a"
          : styleId === "control"
            ? "#f8fafc"
            : m.pillTextFill;
      const chipBg =
        styleId === "daylight"
          ? m.isCritical
            ? "#ffe4e6"
            : m.isWarning
              ? "#fef3c7"
              : "#e2e8f0"
          : styleId === "control"
            ? "rgba(148,163,184,0.22)"
            : m.pillChipBg;
      const countFill =
        styleId === "daylight"
          ? m.isCritical
            ? "#be123c"
            : m.isWarning
              ? "#b45309"
              : "#0f172a"
          : styleId === "control"
            ? m.isCritical
              ? "#fda4af"
              : m.isWarning
                ? "#fde68a"
                : "#7dd3fc"
            : m.pillCountFill;

      if (styleId === "pop") {
        drawRoundedRect(ctx, x + Math.round(2.5 * s), y + Math.round(2.5 * s), item.pillW, pillH, rx);
        ctx.fillStyle = m.isCritical ? "#e11d48" : "#0f172a";
        ctx.fill();
      } else {
        ctx.save();
        ctx.shadowColor = styleId === "control" ? "rgba(0,0,0,0.58)" : "rgba(15,23,42,0.18)";
        ctx.shadowBlur = Math.round(7 * s);
        ctx.shadowOffsetY = Math.round(2 * s);
        drawRoundedRect(ctx, x, y, item.pillW, pillH, rx);
        ctx.fillStyle = bgFill;
        ctx.fill();
        ctx.restore();
      }

      drawRoundedRect(ctx, x, y, item.pillW, pillH, rx);
      ctx.fillStyle = bgFill;
      ctx.fill();
      ctx.lineWidth = (styleId === "pop" || m.isSelected || m.isCritical ? 2 : 1.45) * s;
      ctx.strokeStyle = borderStroke;
      ctx.stroke();

      const midY = y + pillH / 2 + 0.5;
      const chipX = x + padX;
      const chipY = Math.round(y + (pillH - chipH) / 2);
      drawRoundedRect(ctx, chipX, chipY, item.chipW, chipH, Math.round(4 * s));
      ctx.fillStyle = chipBg;
      ctx.fill();
      ctx.font = chipFont;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = textFill;
      ctx.fillText(m.roleLabel, chipX + item.chipW / 2, midY);

      ctx.font = labelFont;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = textFill;
      ctx.fillText(m.text, chipX + item.chipW + gap, midY);

      const countX = x + item.pillW - padX - item.badgeW;
      drawRoundedRect(
        ctx,
        countX,
        chipY,
        item.badgeW,
        chipH,
        styleId === "blueprint" ? Math.round(3 * s) : chipH / 2,
      );
      ctx.fillStyle = chipBg;
      ctx.fill();
      ctx.font = chipFont;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = countFill;
      ctx.fillText(m.badge, countX + item.badgeW / 2, midY);
    }
  }

  if (showEdgeTags && edgeRigs.length > 0) {
    const edgeFontSize = Math.round((compact ? 9.5 : 10.5) * s * 2) / 2;
    const edgeFont = `700 ${edgeFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const bh = Math.round((compact ? 18 : 20) * s);
    ctx.font = edgeFont;
    for (const edge of edgeRigs) {
      const bm = edge.badgeMeta;
      if (!bm || !edge.curve) continue;
      const measuredEdgeLabelW = Math.ceil(ctx.measureText(bm.label).width);
      const estimatedEdgeLabelW = Math.ceil(
        estimateStudioTextWidth(bm.label, edgeFontSize, { bold: true, monospace: true }),
      );
      const bw = Math.max(
        Math.round(42 * s),
        Math.max(measuredEdgeLabelW, estimatedEdgeLabelW) + Math.round(16 * s),
      );
      for (const fraction of [0.5, 0.34, 0.66]) {
        edge.curve.getPoint(fraction, proj);
        proj.y += 0.19;
        proj.project(perspCam);
        if (proj.z < -1 || proj.z > 1) continue;
        const ex = Math.round(offsetX + (proj.x * 0.5 + 0.5) * viewW - bw / 2);
        const ey = Math.round(offsetY + (-proj.y * 0.5 + 0.5) * viewH - bh / 2);
        if (
          ex < boundsX + 4 ||
          ex + bw > boundsX + boundsW - 4 ||
          ey < boundsY + 4 ||
          ey + bh > boundsY + boundsH - 4
        ) {
          continue;
        }
        if (overlapArea(ex, ey, bw, bh) > 0) continue;
        placed.push({ x: ex, y: ey, w: bw, h: bh });

        drawRoundedRect(ctx, ex, ey, bw, bh, bh / 2);
        ctx.fillStyle = isLight
          ? bm.isSevered
            ? "#fff1f2"
            : bm.isDegraded
              ? "#fffbeb"
              : "#ffffff"
          : "#090d16";
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, 1.5 * s);
        ctx.strokeStyle = bm.color;
        ctx.stroke();

        ctx.font = edgeFont;
        ctx.fillStyle = isLight
          ? bm.isSevered
            ? "#be123c"
            : bm.isDegraded
              ? "#b45309"
              : "#0f172a"
          : bm.isSevered
            ? "#fda4af"
            : bm.isDegraded
              ? "#fde68a"
              : "#f1f5f9";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(bm.label, ex + bw / 2, ey + bh / 2 + 0.5);
        break;
      }
    }
  }

  ctx.restore();
}

function disposeObjectTree(T: ThreeModule, obj: THREE.Object3D) {
  obj.traverse((child) => {
    const meshLike = child as THREE.Mesh;
    if (meshLike.geometry) {
      meshLike.geometry.dispose();
    }
    const mat = meshLike.material;
    const disposeMat = (m: THREE.Material) => {
      if (m.userData?.["__pooled"]) return;
      const spriteMat = m as THREE.SpriteMaterial;
      if (spriteMat.map && !spriteMat.map.userData?.["__shared"]) {
        spriteMat.map.dispose();
      }
      m.dispose();
    };
    if (Array.isArray(mat)) {
      mat.forEach(disposeMat);
    } else if (mat) {
      disposeMat(mat);
    }
  });
}

export const StudioThreeStage = memo(function StudioThreeStage({
  nodes,
  edges,
  deckBounds,
  camera,
  zoom,
  pan,
  styleId,
  busy = false,
  showNodeTags = true,
  showEdgeTags = true,
  onCameraChange,
  onZoomChange,
  onPanChange,
  onMoveNode,
  onSelect,
  onSelectEdge,
  onDropTool,
  onReadyChange,
  rightPanelInsetPx = 0,
  leftRailInsetPx = 0,
}: StudioThreeStageProps) {
  const { t, locale } = useLocale();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelCanvasRef = useRef<HTMLCanvasElement>(null);
  const labelHitRectsRef = useRef<Array<{ serviceId: string; x: number; y: number; w: number; h: number }>>([]);
  const styleIdRef = useRef<StudioStyleId>(styleId);
  styleIdRef.current = styleId;
  const rightPanelInsetRef = useRef(rightPanelInsetPx);
  rightPanelInsetRef.current = rightPanelInsetPx;
  const leftRailInsetRef = useRef(leftRailInsetPx);
  leftRailInsetRef.current = leftRailInsetPx;
  const smoothedInsetRef = useRef(0);
  const smoothedLeftInsetRef = useRef(0);
  const tourBoxRef = useRef<HTMLDivElement>(null);
  const hoveredServiceRef = useRef<string | null>(null);
  const [edgeHover, setEdgeHover] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const edgeHoverIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!edgeHover) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        edgeHoverIdRef.current = null;
        setEdgeHover(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [edgeHover]);
  const lastSceneSigRef = useRef("");
  const labelsDirtyRef = useRef(true);
  const [isDragging, setIsDragging] = useState(false);
  const [dropHoverService, setDropHoverService] = useState<string | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [webglRecoveryEpoch, setWebglRecoveryEpoch] = useState(0);
  const webglRecoveryCountRef = useRef(0);

  const threeRef = useRef<ThreeModule | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const lightsRef = useRef<{
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
  } | null>(null);
  const envTargetRef = useRef<THREE.WebGLRenderTarget | null>(null);
  const sharedTexRef = useRef<SharedStageTextures | null>(null);
  const sharedMaterialPoolRef = useRef<Map<string, THREE.Material>>(new Map());
  const nodeMaterialPoolRef = useRef<Map<string, NodeMaterialSet>>(new Map());
  const edgeMaterialPoolRef = useRef<Map<string, THREE.Material>>(new Map());
  const pendingNodeDragRef = useRef<{ serviceId: string; wx: number; wz: number } | null>(null);
  const upVecRef = useRef<THREE.Vector3 | null>(null);
  const updateLiveNodeAndEdgesRef = useRef<
    (serviceId: string, wx: number, wz: number, options?: { updateShadows?: boolean }) => void
  >(() => {});
  const packetsRef = useRef<AnimatedPacket[]>([]);
  const nodeRigsRef = useRef<AnimatedNodeRig[]>([]);
  const edgeRigsRef = useRef<EdgeRig[]>([]);
  const zoneRigsRef = useRef<ZoneRig[]>([]);
  const deckRigRef = useRef<DeckRig | null>(null);
  const liveNodePosRef = useRef<Map<string, { wx: number; wz: number }>>(new Map());
  const raycasterRef = useRef<THREE.Raycaster | null>(null);
  const ndcRef = useRef<THREE.Vector2 | null>(null);
  const groundPlaneRef = useRef<THREE.Plane | null>(null);
  const hitVecRef = useRef<THREE.Vector3 | null>(null);
  const lastTourRectRef = useRef({ l: -1, t: -1, w: -1, h: -1 });
  const viewportSizeRef = useRef({ w: 1, h: 1 });
  const wheelActiveUntilRef = useRef(0);
  const zoomSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNodeTagsRef = useRef(showNodeTags);
  const showEdgeTagsRef = useRef(showEdgeTags);
  showNodeTagsRef.current = showNodeTags;
  showEdgeTagsRef.current = showEdgeTags;

  // Smooth target vs current camera state (mutated inside RAF with zero React re-renders)
  const targetCamRef = useRef({ yaw: camera.yaw, pitch: camera.pitch, zoom, panX: pan.x, panY: pan.y });
  const liveCamRef = useRef({ yaw: camera.yaw, pitch: camera.pitch, zoom, panX: pan.x, panY: pan.y });
  const dragRef = useRef<StageDrag | null>(null);
  const callbacksRef = useRef({ onCameraChange, onZoomChange, onPanChange, onMoveNode, onSelect, onSelectEdge, onDropTool });
  callbacksRef.current = { onCameraChange, onZoomChange, onPanChange, onMoveNode, onSelect, onSelectEdge, onDropTool };

  useEffect(() => {
    // Do not fight active pointer drag or wheel zoom with throttled/stale React camera props
    const isWheeling = performance.now() < wheelActiveUntilRef.current;
    if (dragRef.current && (dragRef.current.mode === "ORBIT" || dragRef.current.mode === "PAN")) {
      if (!isWheeling) targetCamRef.current.zoom = zoom;
      return;
    }
    targetCamRef.current = {
      yaw: camera.yaw,
      pitch: Math.max(THREE_PITCH_MIN, Math.min(THREE_PITCH_MAX, camera.pitch)),
      zoom: isWheeling ? targetCamRef.current.zoom : zoom,
      panX: pan.x,
      panY: pan.y,
    };
  }, [camera.yaw, camera.pitch, zoom, pan.x, pan.y]);

  // Boot Three.js WebGL renderer once (dynamic import so non-3D routes pay 0 KB)
  useEffect(() => {
    let cancelled = false;
    let contextLost = false;
    let rafId = 0;
    let resizeRafId = 0;
    let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const boundCanvas = canvasRef.current;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      setEngineReady(false);
      onReadyChange?.(false);
      // If browser does not restore WebGL automatically, re-boot once on a fresh canvas element.
      if (webglRecoveryCountRef.current < 2 && !recoveryTimer) {
        recoveryTimer = setTimeout(() => {
          recoveryTimer = null;
          if (!cancelled && contextLost && webglRecoveryCountRef.current < 2) {
            webglRecoveryCountRef.current += 1;
            setWebglRecoveryEpoch((epoch) => epoch + 1);
          } else if (!cancelled && contextLost) {
            setWebglUnavailable(true);
          }
        }, 1200);
      } else if (webglRecoveryCountRef.current >= 2) {
        setWebglUnavailable(true);
      }
    };
    const handleContextRestored = () => {
      contextLost = false;
      setWebglUnavailable(false);
      if (recoveryTimer) {
        clearTimeout(recoveryTimer);
        recoveryTimer = null;
      }
      const r = rendererRef.current;
      const sc = sceneRef.current;
      const cam = cameraRef.current;
      if (r && sc && cam) {
        r.shadowMap.needsUpdate = true;
        r.render(sc, cam);
      }
      setEngineReady(true);
      onReadyChange?.(true);
    };
    boundCanvas?.addEventListener("webglcontextlost", handleContextLost, false);
    boundCanvas?.addEventListener("webglcontextrestored", handleContextRestored, false);

    // Native non-passive wheel listener: zero React re-renders mid-scroll, smooth delta-proportional zoom
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const nextZoom = computeNextWheelZoom(
        targetCamRef.current.zoom,
        event.deltaY,
        event.deltaMode,
        event.ctrlKey,
      );
      targetCamRef.current.zoom = nextZoom;
      wheelActiveUntilRef.current = performance.now() + 260;
      if (zoomSyncTimerRef.current) clearTimeout(zoomSyncTimerRef.current);
      zoomSyncTimerRef.current = setTimeout(() => {
        zoomSyncTimerRef.current = null;
        callbacksRef.current.onZoomChange(Number(targetCamRef.current.zoom.toFixed(3)));
      }, 180);
    };
    boundCanvas?.addEventListener("wheel", handleWheel, { passive: false });

    void Promise.all([
      import("three"),
      import("three/examples/jsm/environments/RoomEnvironment.js").catch(() => null),
    ])
      .then(([T, envMod]) => {
        if (cancelled) return;
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) return;

        let renderer: THREE.WebGLRenderer;
        try {
          renderer = new T.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            preserveDrawingBuffer: false,
            powerPreference: "high-performance",
          });
        } catch {
          setWebglUnavailable(true);
          onReadyChange?.(false);
          return;
        }

        // Cap pixel ratio at 1.5x to keep integrated GPUs/laptops crisp without fill-rate stalls.
        const livePixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
        renderer.setPixelRatio(livePixelRatio);
        // Disable synchronous GLSL shader log readbacks in production (eliminates 1-2s driver stalls).
        renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = T.PCFSoftShadowMap;
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = true;
        renderer.outputColorSpace = T.SRGBColorSpace;
        renderer.toneMapping = T.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.98;

        const scene = new T.Scene();
        // Bake studio softbox PBR environment reflections once via PMREMGenerator (zero external HDR files)
        if (envMod?.RoomEnvironment) {
          try {
            const pmrem = new T.PMREMGenerator(renderer);
            const roomEnv = new envMod.RoomEnvironment();
            const envRT = pmrem.fromScene(roomEnv, 0.04);
            scene.environment = envRT.texture;
            scene.environmentIntensity = 0.44;
            envTargetRef.current = envRT;
            roomEnv.dispose();
            pmrem.dispose();
          } catch {
            // Fallback cleanly to directional + hemisphere lighting on constrained GPUs
          }
        }
        sharedTexRef.current = {
          contactShadow: createContactShadowTexture(T),
          softGlow: createSoftGlowTexture(T),
        };

        const width = Math.max(1, container.clientWidth);
        const height = Math.max(1, container.clientHeight);
        viewportSizeRef.current = { w: width, h: height };
        renderer.setSize(width, height, false);

        const syncLabelCanvasSize = (w: number, h: number) => {
          const lc = labelCanvasRef.current;
          if (!lc) return;
          const labelDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
          const nextW = Math.max(1, Math.round(w * labelDpr));
          const nextH = Math.max(1, Math.round(h * labelDpr));
          if (lc.width !== nextW) lc.width = nextW;
          if (lc.height !== nextH) lc.height = nextH;
        };
        syncLabelCanvasSize(width, height);

        const perspCam = new T.PerspectiveCamera(34, width / height, 0.1, 140);

        const hemi = new T.HemisphereLight(0xf8fafc, 0xcbd5e1, 0.88);
        scene.add(hemi);

        const key = new T.DirectionalLight(0xffffff, 1.42);
        key.position.set(6.5, 11, 7.5);
        key.castShadow = true;
        key.shadow.mapSize.width = 1024;
        key.shadow.mapSize.height = 1024;
        key.shadow.camera.near = 1;
        key.shadow.camera.far = 32;
        key.shadow.camera.left = -7.5;
        key.shadow.camera.right = 7.5;
        key.shadow.camera.top = 7.5;
        key.shadow.camera.bottom = -7.5;
        key.shadow.bias = -0.0003;
        scene.add(key);

        const rim = new T.DirectionalLight(0x60a5fa, 0.52);
        rim.position.set(-7, 6, -7);
        scene.add(rim);

        const contentGroup = new T.Group();
        scene.add(contentGroup);

        threeRef.current = T;
        rendererRef.current = renderer;
        sceneRef.current = scene;
        cameraRef.current = perspCam;
        contentGroupRef.current = contentGroup;
        lightsRef.current = { hemi, key, rim };

        resizeObserver = new ResizeObserver(() => {
          if (resizeRafId) return;
          resizeRafId = requestAnimationFrame(() => {
            resizeRafId = 0;
            if (cancelled || contextLost) return;
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (w < 16 || h < 16) return;
            if (w === viewportSizeRef.current.w && h === viewportSizeRef.current.h) return;
            viewportSizeRef.current = { w, h };
            renderer.setSize(w, h, false);
            syncLabelCanvasSize(w, h);
            perspCam.aspect = w / h;
            perspCam.updateProjectionMatrix();
            labelsDirtyRef.current = true;
            if (!contextLost && !renderer.getContext().isContextLost()) {
              renderer.render(scene, perspCam);
              paintLive2DLabels(liveCamRef.current.zoom);
              labelsDirtyRef.current = false;
            }
          });
        });
        resizeObserver.observe(container);

        setWebglUnavailable(false);
        setEngineReady(true);
        onReadyChange?.(true);

        let lastTime = performance.now();
        const scratchVec = new T.Vector3();

        // Compare billboard bounds in camera space so overlap follows orbit and zoom.
        const projected = new T.Vector3();
        const occupied: Array<{ x: number; y: number; w: number; h: number }> = [];
        const rigDepths = new Map<AnimatedNodeRig, number>();
        const sortedRigs: AnimatedNodeRig[] = [];
        function reserveLabel(position: THREE.Vector3, width: number, height: number, forceCommit = false) {
          projected.copy(position).applyMatrix4(perspCam.matrixWorldInverse);
          const depth = -projected.z;
          if (depth <= 0) return false;
          const x = projected.x / depth;
          const y = projected.y / depth;
          const w = (width * 1.04) / (2 * depth);
          const h = (height * 1.06) / (2 * depth);
          const overlaps = occupied.some(
            (r) => Math.abs(r.x - x) < r.w + w && Math.abs(r.y - y) < r.h + h,
          );
          if (overlaps && !forceCommit) return false;
          occupied.push({ x, y, w, h });
          return !overlaps;
        }

        const paintLive2DLabels = (camZoom: number) => {
          const lc = labelCanvasRef.current;
          if (!lc) return;
          const { w, h } = viewportSizeRef.current;
          syncLabelCanvasSize(w, h);
          const lctx = lc.getContext("2d");
          if (!lctx) return;
          const labelDpr = lc.width / Math.max(1, w);
          lctx.setTransform(1, 0, 0, 1, 0, 0);
          lctx.clearRect(0, 0, lc.width, lc.height);
          lctx.setTransform(labelDpr, 0, 0, labelDpr, 0, 0);
          renderSharp2DLabels(
            T,
            lctx,
            w,
            h,
            perspCam,
            nodeRigsRef.current,
            edgeRigsRef.current,
            styleIdRef.current,
            showNodeTagsRef.current,
            showEdgeTagsRef.current,
            camZoom,
            { recordHitRects: labelHitRectsRef.current },
          );
        };

        function layoutLabelsForCamera(camYaw: number, camPitch: number, camZoom: number) {
          // When the pixel-exact 2D vector overlay canvas is mounted, keep WebGL bitmap sprites hidden.
          if (labelCanvasRef.current) {
            for (const rig of nodeRigsRef.current) {
              rig.labelSprite.visible = false;
              rig.labelPin.visible = false;
            }
            for (const edge of edgeRigsRef.current) {
              if (edge.badgeSprite) edge.badgeSprite.visible = false;
            }
            return;
          }
          rigDepths.clear();
          const lpBase = computeNodeLabelPlacement(camYaw, camPitch, camZoom, 0);
          for (const rig of nodeRigsRef.current) {
            // Distance-compensated billboard sizing keeps foreground & background pills visually uniform.
            scratchVec.set(
              rig.group.position.x + lpBase.x,
              rig.labelBaseY + lpBase.y,
              rig.group.position.z + lpBase.z,
            );
            projected.copy(scratchVec).applyMatrix4(perspCam.matrixWorldInverse);
            const camDepth = Math.max(3.5, -projected.z);
            rigDepths.set(rig, camDepth);
            const depthComp = Math.max(0.84, Math.min(1.75, camDepth / 11.4));
            const finalScale = lpBase.scale * depthComp;
            rig.labelSprite.position.set(lpBase.x, rig.labelBaseY + lpBase.y, lpBase.z);
            rig.labelSprite.scale.set(rig.labelBaseW * finalScale, rig.labelBaseH * finalScale, 1);
          }

          occupied.length = 0;
          sortedRigs.length = 0;
          for (const rig of nodeRigsRef.current) sortedRigs.push(rig);
          sortedRigs.sort((a, b) => {
            if (b.labelPriority !== a.labelPriority) return b.labelPriority - a.labelPriority;
            return (rigDepths.get(a) ?? 12) - (rigDepths.get(b) ?? 12);
          });

          const rightX = Math.cos(camYaw);
          const rightZ = -Math.sin(camYaw);
          const candidates: ReadonlyArray<readonly [number, number]> = [
            [0, 0],
            [0, 0.2],
            [-0.36, 0.1],
            [0.36, 0.1],
            [0, 0.36],
            [-0.48, 0.26],
            [0.48, 0.26],
          ];
          for (const rig of sortedRigs) {
            const tag = rig.labelSprite;
            rig.labelPin.visible = tag.visible;
            if (!tag.visible) continue;
            const originX = tag.position.x;
            const originY = tag.position.y;
            const originZ = tag.position.z;
            let placed = false;
            for (const [lat, lift] of candidates) {
              const cx = originX + rightX * lat;
              const cy = originY + lift;
              const cz = originZ + rightZ * lat;
              scratchVec.set(
                rig.group.position.x + cx,
                rig.group.position.y + cy,
                rig.group.position.z + cz,
              );
              if (reserveLabel(scratchVec, tag.scale.x, tag.scale.y)) {
                tag.position.set(cx, cy, cz);
                placed = true;
                break;
              }
            }
            if (!placed) {
              // Keep label tethered closely above its own block instead of flying onto a neighbor.
              const fallbackY = originY + 0.18;
              tag.position.set(originX, fallbackY, originZ);
              scratchVec.set(
                rig.group.position.x + originX,
                rig.group.position.y + fallbackY,
                rig.group.position.z + originZ,
              );
              reserveLabel(scratchVec, tag.scale.x, tag.scale.y, true);
            }
            const pinPos = rig.labelPin.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
            if (pinPos) {
              pinPos.setXYZ(0, 0, Math.max(0.45, rig.labelBaseY - 0.24), 0);
              pinPos.setXYZ(1, tag.position.x, tag.position.y - tag.scale.y * 0.44, tag.position.z);
              pinPos.needsUpdate = true;
            }
          }
          for (const edge of edgeRigsRef.current) {
            const badge = edge.badgeSprite;
            if (!badge || !edge.curve) continue;
            badge.visible = false;
            if (!showEdgeTagsRef.current) continue;
            for (const fraction of [0.5, 0.32, 0.68]) {
              edge.curve.getPoint(fraction, badge.position);
              badge.position.y += 0.21;
              if (reserveLabel(badge.position, badge.scale.x, badge.scale.y)) {
                badge.visible = true;
                break;
              }
            }
          }
        }

        let captureZoomOverride: number | null = null;
        // Shared 2D vector label overlay renderer invoked by Smart Snapshots and 3D WebGL Video capture.
        (
          canvas as HTMLCanvasElement & {
            __mavisDrawLabels2D?: (
              ctx: CanvasRenderingContext2D,
              viewW: number,
              viewH: number,
              options?: StudioDrawLabels2DOptions,
            ) => void;
          }
        ).__mavisDrawLabels2D = (
          ctx: CanvasRenderingContext2D,
          viewW: number,
          viewH: number,
          options?: StudioDrawLabels2DOptions,
        ) => {
          if (contextLost) return;
          renderSharp2DLabels(
            T,
            ctx,
            viewW,
            viewH,
            perspCam,
            nodeRigsRef.current,
            edgeRigsRef.current,
            styleIdRef.current,
            showNodeTagsRef.current,
            showEdgeTagsRef.current,
            options?.zoom ?? captureZoomOverride ?? liveCamRef.current.zoom,
            options,
          );
        };

        // Synchronous on-demand render hook used by captureStudioImage() and video capture, with optional
        // supersampled capture resolution (1.5x SSAA) and smart exercise auto-focus.
        (
          canvas as HTMLCanvasElement & {
            __mavisRenderNow?: (
              focusServices?: readonly string[],
              options?: {
                maxAspect?: number;
                captureWidth?: number;
                captureHeight?: number;
                capturePixelRatio?: number;
                safeTop?: number;
                safeBottom?: number;
                safeLeft?: number;
                safeRight?: number;
              },
            ) => { focusedIds: string[]; restore?: (() => void) | undefined } | void;
          }
        ).__mavisRenderNow = (
          focusServices?: readonly string[],
          options?: {
            maxAspect?: number;
            captureWidth?: number;
            captureHeight?: number;
            capturePixelRatio?: number;
            safeTop?: number;
            safeBottom?: number;
            safeLeft?: number;
            safeRight?: number;
          },
        ) => {
          if (contextLost || renderer.getContext().isContextLost()) return undefined;
          const prevW = viewportSizeRef.current.w;
          const prevH = viewportSizeRef.current.h;
          const prevAspect = perspCam.aspect;
          const prevDpr = renderer.getPixelRatio();
          const prevCamPos = perspCam.position.clone();
          const prevCamQuat = perspCam.quaternion.clone();
          const prevHaloVisibility: Array<{ halo: THREE.Object3D; visible: boolean }> = [];
          let resizedForCapture = false;
          if (options?.captureWidth && options?.captureHeight) {
            const capW = options.captureWidth;
            const capH = options.captureHeight;
            const capDpr = Math.min(2, Math.max(1, options.capturePixelRatio ?? 1.5));
            renderer.setPixelRatio(capDpr);
            renderer.setSize(capW, capH, false);
            perspCam.aspect = capW / capH;
            perspCam.updateProjectionMatrix();
            resizedForCapture = true;
          }
          const restore = () => {
            captureZoomOverride = null;
            for (const entry of prevHaloVisibility) {
              entry.halo.visible = entry.visible;
            }
            if (!resizedForCapture) return;
            if (contextLost || renderer.getContext().isContextLost()) return;
            perspCam.clearViewOffset();
            renderer.setPixelRatio(prevDpr);
            renderer.setSize(prevW, prevH, false);
            perspCam.aspect = prevAspect;
            perspCam.updateProjectionMatrix();
            perspCam.position.copy(prevCamPos);
            perspCam.quaternion.copy(prevCamQuat);
            perspCam.updateMatrixWorld();
            layoutLabelsForCamera(
              liveCamRef.current.yaw,
              Math.max(THREE_PITCH_MIN, Math.min(THREE_PITCH_MAX, liveCamRef.current.pitch)),
              liveCamRef.current.zoom,
            );
            renderer.render(scene, perspCam);
            paintLive2DLabels(liveCamRef.current.zoom);
          };

          const capW = options?.captureWidth ?? prevW;
          const capH = options?.captureHeight ?? prevH;
          const safeTop = resizedForCapture
            ? Math.max(0, Math.min(capH * 0.35, options?.safeTop ?? capH * 0.14))
            : 0;
          const safeBottom = resizedForCapture
            ? Math.max(safeTop + 120, Math.min(capH, options?.safeBottom ?? capH * 0.935))
            : capH;
          const safeLeft = resizedForCapture
            ? Math.max(0, Math.min(capW * 0.18, options?.safeLeft ?? capW * 0.03))
            : 0;
          const safeRight = resizedForCapture
            ? Math.max(safeLeft + 200, Math.min(capW, options?.safeRight ?? capW * 0.97))
            : capW;

          const applySafeViewOffset = () => {
            if (!resizedForCapture) return;
            const verticalOffsetPx = Math.round(capH / 2 - (safeTop + safeBottom) / 2);
            perspCam.setViewOffset(capW, capH, 0, verticalOffsetPx, capW, capH);
            perspCam.updateProjectionMatrix();
          };

          const fitCaptureCameraToSafeZone = (
            targetRigs: readonly AnimatedNodeRig[],
            lookX: number,
            lookZ: number,
            yaw: number,
            pitch: number,
            initialDist: number,
            maxAllowedDist: number,
          ): number => {
            let d = initialDist;
            const place = (dist: number) => {
              perspCam.position.set(
                lookX + dist * Math.cos(pitch) * Math.sin(yaw),
                0.32 + dist * Math.sin(pitch),
                lookZ + dist * Math.cos(pitch) * Math.cos(yaw),
              );
              perspCam.lookAt(lookX, 0.32, lookZ);
              perspCam.updateMatrixWorld();
            };
            if (!resizedForCapture || targetRigs.length === 0) {
              place(d);
              return d;
            }
            applySafeViewOffset();
            const tmpBase = new T.Vector3();
            const tmpTop = new T.Vector3();
            for (let iter = 0; iter < 5; iter++) {
              place(d);
              let scaleNeeded = 1;
              for (const rig of targetRigs) {
                tmpBase.set(rig.group.position.x, 0, rig.group.position.z).project(perspCam);
                tmpTop.set(rig.group.position.x, rig.labelBaseY + 0.35, rig.group.position.z).project(perspCam);
                const bx = (tmpBase.x * 0.5 + 0.5) * capW;
                const by = (-tmpBase.y * 0.5 + 0.5) * capH;
                const tx = (tmpTop.x * 0.5 + 0.5) * capW;
                const ty = (-tmpTop.y * 0.5 + 0.5) * capH;
                const halfH = Math.max(1, (safeBottom - safeTop) / 2);
                const midY = (safeTop + safeBottom) / 2;
                const halfW = Math.max(1, (safeRight - safeLeft) / 2);
                const midX = (safeLeft + safeRight) / 2;
                const topNeed = ty - 44 < safeTop ? (midY - (ty - 44)) / halfH : 1;
                const botNeed = by + 18 > safeBottom ? (by + 18 - midY) / halfH : 1;
                const leftNeed = Math.min(bx, tx) - 108 < safeLeft ? (midX - (Math.min(bx, tx) - 108)) / halfW : 1;
                const rightNeed = Math.max(bx, tx) + 108 > safeRight ? (Math.max(bx, tx) + 108 - midX) / halfW : 1;
                scaleNeeded = Math.max(scaleNeeded, topNeed, botNeed, leftNeed, rightNeed);
              }
              if (scaleNeeded <= 1.02) break;
              const nextD = Math.min(maxAllowedDist, d * Math.min(1.45, scaleNeeded + 0.04));
              if (nextD <= d + 0.01) break;
              d = nextD;
            }
            // Gently pull back up to 1.25x if an upper non-focused node peeks behind the HUD strip.
            if (targetRigs.length < nodeRigsRef.current.length) {
              let hasHudCollision = false;
              for (const rig of nodeRigsRef.current) {
                tmpTop.set(rig.group.position.x, rig.labelBaseY + 0.25, rig.group.position.z).project(perspCam);
                const tx = (tmpTop.x * 0.5 + 0.5) * capW;
                const ty = (-tmpTop.y * 0.5 + 0.5) * capH;
                if (tx >= 0 && tx <= capW && ty >= 0 && ty < safeTop - 4) {
                  hasHudCollision = true;
                  break;
                }
              }
              if (hasHudCollision) {
                const softD = Math.min(maxAllowedDist, d * 1.22);
                place(softD);
                d = softD;
              }
            }
            return d;
          };

          if (focusServices && focusServices.length > 0 && nodeRigsRef.current.length > 0) {
            const deck = deckRigRef.current;
            const stageSpan = deck ? Math.max(deck.baseW, deck.baseD * 1.15) : 7.5;
            const baseDist = computeStudioBaseDistance(stageSpan, perspCam.aspect);
            const framing = computeFocusCameraFraming(
              nodeRigsRef.current.map((rig) => ({
                id: rig.id,
                x: rig.group.position.x,
                z: rig.group.position.z,
              })),
              focusServices,
              {
                aspect: perspCam.aspect,
                fovDeg: perspCam.fov,
                currentYaw: liveCamRef.current.yaw,
                baseDist,
                safeTopRatio: safeTop / Math.max(1, capH),
                safeBottomRatio: (capH - safeBottom) / Math.max(1, capH),
              },
            );
            if (framing) {
              const focusSet = new Set(framing.focusedIds);
              const focusedRigs = nodeRigsRef.current.filter((rig) => focusSet.has(rig.id));
              for (const rig of focusedRigs) {
                if (rig.halo) {
                  prevHaloVisibility.push({ halo: rig.halo, visible: rig.halo.visible });
                  rig.halo.visible = true;
                }
              }
              const fittedDist = fitCaptureCameraToSafeZone(
                focusedRigs,
                framing.lookX,
                framing.lookZ,
                framing.yaw,
                framing.pitch,
                framing.dist,
                Math.max(framing.dist, baseDist * 1.65),
              );
              const fittedZoom = Math.max(
                0.5,
                Math.min(2.1, Number((baseDist / Math.max(0.1, fittedDist)).toFixed(3))),
              );
              captureZoomOverride = fittedZoom;
              layoutLabelsForCamera(framing.yaw, framing.pitch, fittedZoom);
              renderer.render(scene, perspCam);

              // Glide the live viewport to match the smart focused framing so the user sees the focus confirmation.
              targetCamRef.current = {
                yaw: framing.yaw,
                pitch: framing.pitch,
                zoom: fittedZoom,
                panX: framing.panX,
                panY: framing.panY,
              };
              callbacksRef.current.onCameraChange({ yaw: framing.yaw, pitch: framing.pitch });
              callbacksRef.current.onZoomChange(fittedZoom);
              callbacksRef.current.onPanChange({ x: framing.panX, y: framing.panY });
              return { focusedIds: framing.focusedIds, restore };
            }
          }
          if (resizedForCapture) {
            const clampedPitch = Math.max(THREE_PITCH_MIN, Math.min(THREE_PITCH_MAX, liveCamRef.current.pitch));
            const yaw = liveCamRef.current.yaw;
            const rigs = nodeRigsRef.current;
            let cx = 0;
            let cz = 0;
            if (rigs.length > 0) {
              let minX = Infinity;
              let maxX = -Infinity;
              let minZ = Infinity;
              let maxZ = -Infinity;
              for (const rig of rigs) {
                minX = Math.min(minX, rig.group.position.x);
                maxX = Math.max(maxX, rig.group.position.x);
                minZ = Math.min(minZ, rig.group.position.z);
                maxZ = Math.max(maxZ, rig.group.position.z);
              }
              cx = (minX + maxX) / 2;
              cz = (minZ + maxZ) / 2;
            }
            const deck = deckRigRef.current;
            const stageSpan = deck ? Math.max(deck.baseW, deck.baseD * 1.15) : 7.5;
            // Always center full 1600x960 Snapshots cleanly inside the HUD safe zone with ZERO panel inset.
            const captureDist = computeStudioBaseDistance(stageSpan, perspCam.aspect);
            fitCaptureCameraToSafeZone(
              rigs,
              cx,
              cz,
              yaw,
              clampedPitch,
              captureDist,
              captureDist * 1.65,
            );
            captureZoomOverride = 1;
            layoutLabelsForCamera(yaw, clampedPitch, 1);
          }
          renderer.render(scene, perspCam);
          return { focusedIds: [], restore };
        };

        const animate = (now: number) => {
          if (cancelled) return;
          rafId = requestAnimationFrame(animate);
          if (typeof document !== "undefined" && document.hidden) return;
          const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
          lastTime = now;

          // Frame-rate independent exponential inertial damping (OrbitControls-grade silky glide)
          const target = targetCamRef.current;
          const live = liveCamRef.current;
          const isWheeling = now < wheelActiveUntilRef.current;
          const smooth = dragRef.current
            ? 1 - Math.exp(-dt * 20)
            : isWheeling
              ? 1 - Math.exp(-dt * 18)
              : 1 - Math.exp(-dt * 11);
          live.yaw += (target.yaw - live.yaw) * smooth;
          live.pitch += (target.pitch - live.pitch) * smooth;
          live.zoom += (target.zoom - live.zoom) * smooth;
          live.panX += (target.panX - live.panX) * smooth;
          live.panY += (target.panY - live.panY) * smooth;

          const clampedPitch = Math.max(THREE_PITCH_MIN, Math.min(THREE_PITCH_MAX, live.pitch));
          const deck = deckRigRef.current;
          const stageSpan = deck ? Math.max(deck.baseW, deck.baseD * 1.15) : 7.5;
          const baseDist = computeStudioBaseDistance(stageSpan, perspCam.aspect);
          const dist = baseDist / Math.max(0.4, Math.min(2.2, live.zoom));
          const panScale = 0.0085;
          let lookX = -live.panX * panScale;
          let lookZ = -live.panY * panScale;
          // Shift the scene left while a floating service panel overlays the right edge,
          // so right-side buildings (e.g. payment) are not hidden under the panel.
          const insetTarget = Math.max(0, rightPanelInsetRef.current || 0);
          smoothedInsetRef.current += (insetTarget - smoothedInsetRef.current) * smooth;
          // Same framing treatment for the floating left tool rail: shift the scene right so top-left labels do not sit under it.
          const leftInsetTarget = Math.max(0, leftRailInsetRef.current || 0);
          smoothedLeftInsetRef.current += (leftInsetTarget - smoothedLeftInsetRef.current) * smooth;
          const totalInset = smoothedInsetRef.current + smoothedLeftInsetRef.current;
          let effDist = dist;
          if (totalInset > 0.5) {
            const viewW = Math.max(1, viewportSizeRef.current.w);
            const insetFraming = computeInsetCameraFraming(
              viewW,
              smoothedInsetRef.current,
              smoothedLeftInsetRef.current,
              dist,
              perspCam.fov,
              perspCam.aspect,
              live.zoom,
            );
            const fitScale = insetFraming.fitScale;
            effDist = dist * fitScale;
            lookX += Math.cos(live.yaw) * insetFraming.shift;
            lookZ -= Math.sin(live.yaw) * insetFraming.shift;
          }
          const camX = lookX + effDist * Math.cos(clampedPitch) * Math.sin(live.yaw);
          const camY = 0.32 + effDist * Math.sin(clampedPitch);
          const camZ = lookZ + effDist * Math.cos(clampedPitch) * Math.cos(live.yaw);

          perspCam.position.set(camX, camY, camZ);
          perspCam.lookAt(lookX, 0.32, lookZ);
          perspCam.updateMatrixWorld();

          // Flush any rAF-coalesced 3D node drag move before computing camera & rendering (1 update per frame, zero pointermove thrash)
          const pendingDrag = pendingNodeDragRef.current;
          if (pendingDrag) {
            pendingNodeDragRef.current = null;
            updateLiveNodeAndEdgesRef.current(pendingDrag.serviceId, pendingDrag.wx, pendingDrag.wz, {
              updateShadows: false,
            });
          }

          // Living 60fps diorama animations (zero per-frame allocations)
          const tSec = now * 0.001;
          for (const pkt of packetsRef.current) {
            if (!pkt.mesh.visible) continue;
            const u = (tSec * pkt.speed + pkt.phase) % 1;
            pkt.curve.getPoint(u, pkt.mesh.position);
          }
          for (const rig of nodeRigsRef.current) {
            if (rig.halo) {
              const pulse = 1 + Math.sin(tSec * 3.2 + rig.phase) * 0.028;
              rig.halo.scale.set(pulse, pulse, 1);
            }
            for (const rotor of rig.rotors) {
              if (rotor.axis === "y") rotor.obj.rotation.y += rotor.speed * dt;
              else if (rotor.axis === "x") rotor.obj.rotation.x += rotor.speed * dt;
              else rotor.obj.rotation.z += rotor.speed * dt;
            }
            for (const hc of rig.hoverCores) {
              hc.obj.position.y = hc.baseY + Math.sin(tSec * hc.speed + rig.phase) * hc.amp;
            }
            for (const pm of rig.pulseMaterials) {
              pm.mat.emissiveIntensity = Math.max(
                0.08,
                pm.baseIntensity + Math.sin(tSec * pm.speed + rig.phase) * pm.amp,
              );
            }
            for (const sc of rig.streamCapsules) {
              const u = (tSec * sc.speed + sc.phase) % 1;
              sc.obj.position.x = sc.minX + (sc.maxX - sc.minX) * u;
            }
            if (rig.stasisRing) {
              rig.stasisRing.rotation.z += 0.65 * dt;
            }
            for (const sp of rig.smokeParticles) {
              const u = (tSec * sp.speed + sp.phase) % 1;
              sp.mesh.position.set(
                sp.baseX + Math.sin(tSec * 2.0 + sp.phase * 6) * 0.05 * u,
                sp.baseY + u * sp.maxRise,
                sp.baseZ + Math.cos(tSec * 1.7 + sp.phase * 6) * 0.05 * u,
              );
              const s = 0.65 + u * 0.9;
              sp.mesh.scale.set(s, s, s);
              const m = sp.mesh.material as THREE.MeshBasicMaterial;
              m.opacity = (1 - u) * 0.55;
            }
          }
          layoutLabelsForCamera(live.yaw, clampedPitch, live.zoom);

          const isCameraSettling =
            Math.abs(target.zoom - live.zoom) > 0.004 ||
            Math.abs(target.yaw - live.yaw) > 0.002 ||
            Math.abs(target.pitch - live.pitch) > 0.002 ||
            Math.abs(target.panX - live.panX) > 0.5 ||
            Math.abs(target.panY - live.panY) > 0.5;
          const isInsetSettling =
            Math.abs(insetTarget - smoothedInsetRef.current) > 0.5 ||
            Math.abs(leftInsetTarget - smoothedLeftInsetRef.current) > 0.5;
          // Repaint the vector label canvas only when something it renders has actually changed. The old
          // 150 ms heartbeat re-rasterised every pill and edge badge (with shadow blur) 6-7 times/second even
          // while the camera and data were completely idle, stealing frame time from the 3D packet loop.
          const shouldPaintLabels =
            labelsDirtyRef.current ||
            isCameraSettling ||
            isInsetSettling ||
            Boolean(dragRef.current) ||
            isWheeling;

          if (!contextLost && !renderer.getContext().isContextLost()) {
            renderer.render(scene, perspCam);
            if (shouldPaintLabels) {
              paintLive2DLabels(live.zoom);
              labelsDirtyRef.current = false;
            }
          }

          // Update invisible projected bounding box for Guided Tour step 2 only once camera has settled (zero layout reflow during zoom/orbit)
          const tourBox = tourBoxRef.current;
          const rigs = nodeRigsRef.current;
          if (tourBox && rigs.length > 0 && !dragRef.current && !isWheeling && !isCameraSettling) {
            const { w, h } = viewportSizeRef.current;
            let minX = w;
            let maxX = 0;
            let minY = h;
            let maxY = 0;
            for (const rig of rigs) {
              for (const yOff of [0, 1.15]) {
                scratchVec.set(rig.group.position.x, yOff, rig.group.position.z);
                scratchVec.project(perspCam);
                const sx = (scratchVec.x * 0.5 + 0.5) * w;
                const sy = (-scratchVec.y * 0.5 + 0.5) * h;
                minX = Math.min(minX, sx);
                maxX = Math.max(maxX, sx);
                minY = Math.min(minY, sy);
                maxY = Math.max(maxY, sy);
              }
            }
            const padX = 76;
            const padY = 44;
            const nextL = Math.round(Math.max(8, minX - padX));
            const nextT = Math.round(Math.max(8, minY - padY));
            const nextW = Math.max(40, Math.round(Math.min(w - 8, maxX + padX) - nextL));
            const nextH = Math.max(40, Math.round(Math.min(h - 8, maxY + padY) - nextT));
            const prev = lastTourRectRef.current;
            if (
              Math.abs(nextL - prev.l) >= 2 ||
              Math.abs(nextT - prev.t) >= 2 ||
              Math.abs(nextW - prev.w) >= 2 ||
              Math.abs(nextH - prev.h) >= 2
            ) {
              lastTourRectRef.current = { l: nextL, t: nextT, w: nextW, h: nextH };
              tourBox.style.left = `${nextL}px`;
              tourBox.style.top = `${nextT}px`;
              tourBox.style.width = `${nextW}px`;
              tourBox.style.height = `${nextH}px`;
            }
          }
        };

        rafId = requestAnimationFrame(animate);
      })
      .catch(() => {
        if (!cancelled) {
          setWebglUnavailable(true);
          onReadyChange?.(false);
        }
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (resizeRafId) cancelAnimationFrame(resizeRafId);
      if (recoveryTimer) clearTimeout(recoveryTimer);
      boundCanvas?.removeEventListener("wheel", handleWheel);
      boundCanvas?.removeEventListener("webglcontextlost", handleContextLost);
      boundCanvas?.removeEventListener("webglcontextrestored", handleContextRestored);
      if (zoomSyncTimerRef.current) {
        clearTimeout(zoomSyncTimerRef.current);
        zoomSyncTimerRef.current = null;
      }
      resizeObserver?.disconnect();
      if (threeRef.current && contentGroupRef.current) {
        disposeObjectTree(threeRef.current, contentGroupRef.current);
      }
      for (const mat of sharedMaterialPoolRef.current.values()) mat.dispose();
      sharedMaterialPoolRef.current.clear();
      for (const set of nodeMaterialPoolRef.current.values()) {
        set.coreMat.dispose();
        set.accentMat.dispose();
        set.edgeMat.dispose();
        set.chassisMat.dispose();
        set.haloMat.dispose();
        set.floorGlowMat.dispose();
        set.ledMat.dispose();
        set.frontFillMat.dispose();
        set.cpuFillMat.dispose();
      }
      nodeMaterialPoolRef.current.clear();
      for (const mat of edgeMaterialPoolRef.current.values()) mat.dispose();
      edgeMaterialPoolRef.current.clear();
      pendingNodeDragRef.current = null;
      upVecRef.current = null;
      envTargetRef.current?.dispose();
      envTargetRef.current = null;
      if (sharedTexRef.current) {
        sharedTexRef.current.contactShadow.dispose();
        sharedTexRef.current.softGlow.dispose();
        sharedTexRef.current = null;
      }
      rendererRef.current?.forceContextLoss();
      rendererRef.current?.dispose();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      contentGroupRef.current = null;
      lightsRef.current = null;
      packetsRef.current = [];
      nodeRigsRef.current = [];
      edgeRigsRef.current = [];
      zoneRigsRef.current = [];
      deckRigRef.current = null;
      liveNodePosRef.current.clear();
      lastSceneSigRef.current = "";
    };
  }, [onReadyChange, webglRecoveryEpoch]);

  // Rebuild 3D meshes, deck, edges, and lights ONLY when visual scene signature actually changes
  useEffect(() => {
    const T = threeRef.current;
    const contentGroup = contentGroupRef.current;
    const lights = lightsRef.current;
    if (!engineReady || !T || !contentGroup || !lights) return;

    // Rebuild ONLY on structural topology/style/replica/pause/stop changes — never on position, telemetry metrics, selection, or packet RPS.
    const sceneSignature = [
      styleId,
      nodes
        .map(
          (n) =>
            `${n.id}|${n.label}|${n.archetype}|${n.tier ?? ""}|${n.replicas}|${n.isStopped ? 1 : 0}${n.isPaused ? 1 : 0}|${n.cpuThrottlePct ?? ""}|${n.badgeOverride ?? ""}`,
        )
        .sort()
        .join(";"),
      edges
        .map(
          (e) =>
            `${e.from}>${e.to}|${e.kind}|${e.dashed ? 1 : 0}${e.isAsync ? 1 : 0}`,
        )
        .sort()
        .join(";"),
    ].join("#");
    if (sceneSignature === lastSceneSigRef.current) return;
    lastSceneSigRef.current = sceneSignature;

    // Preserve live orb phase per edge so genuine state rebuilds never snap/jitter flowing packets
    const prevPhaseByEdge = new Map<string, number>();
    for (const pkt of packetsRef.current) {
      if (!prevPhaseByEdge.has(pkt.edgeKey)) {
        prevPhaseByEdge.set(pkt.edgeKey, pkt.phase);
      }
    }

    while (contentGroup.children.length > 0) {
      const child = contentGroup.children[0]!;
      contentGroup.remove(child);
      disposeObjectTree(T, child);
    }
    packetsRef.current = [];
    nodeRigsRef.current = [];
    edgeRigsRef.current = [];
    zoneRigsRef.current = [];
    deckRigRef.current = null;
    liveNodePosRef.current.clear();

    const styleCfg = STUDIO_STYLES[styleId];
    const isLight = !styleCfg.isDark;

    // Theme-tuned lighting rig + PBR studio environment intensity
    const scene = sceneRef.current;
    if (styleId === "control") {
      lights.hemi.color.set("#cbd5e1");
      lights.hemi.groundColor.set("#0f172a");
      lights.hemi.intensity = 1.0;
      lights.key.color.set("#e0f2fe");
      lights.key.intensity = 1.25;
      lights.rim.color.set("#38bdf8");
      lights.rim.intensity = 0.85;
      if (scene) scene.environmentIntensity = 0.72;
    } else if (styleId === "pop") {
      lights.hemi.color.set("#ffffff");
      lights.hemi.groundColor.set("#fef3c7");
      lights.hemi.intensity = 1.3;
      lights.key.color.set("#ffffff");
      lights.key.intensity = 1.1;
      lights.rim.color.set("#bae6fd");
      lights.rim.intensity = 0.45;
      if (scene) scene.environmentIntensity = 0.32;
    } else if (styleId === "blueprint") {
      lights.hemi.color.set("#f0f9ff");
      lights.hemi.groundColor.set("#bfdbfe");
      lights.hemi.intensity = 1.25;
      lights.key.color.set("#ffffff");
      lights.key.intensity = 1.1;
      lights.rim.color.set("#60a5fa");
      lights.rim.intensity = 0.58;
      if (scene) scene.environmentIntensity = 0.38;
    } else {
      lights.hemi.color.set("#f8fafc");
      lights.hemi.groundColor.set("#cbd5e1");
      lights.hemi.intensity = 0.88;
      lights.key.color.set("#ffffff");
      lights.key.intensity = 1.42;
      lights.rim.color.set("#60a5fa");
      lights.rim.intensity = 0.52;
      if (scene) scene.environmentIntensity = 0.44;
    }

    // 1. Sculpted 2-Tier Beveled Architectural Diorama Deck + Surface Grid Lines
    const minX = deckBounds.minX * WORLD_SCALE;
    const maxX = deckBounds.maxX * WORLD_SCALE;
    const minZ = deckBounds.minZ * WORLD_SCALE;
    const maxZ = deckBounds.maxZ * WORLD_SCALE;
    const deckW = Math.max(4.6, maxX - minX);
    const deckD = Math.max(3.6, maxZ - minZ);
    const deckCx = (minX + maxX) / 2;
    const deckCz = (minZ + maxZ) / 2;
    const deckH = 0.16;

    const deckGroup = new T.Group();
    deckGroup.position.set(deckCx, 0, deckCz);

    const maxAnisotropy = Math.min(16, rendererRef.current?.capabilities.getMaxAnisotropy() ?? 8);
    const sharedPool = sharedMaterialPoolRef.current;
    const deckTopMat = getPooledMaterial(
      sharedPool,
      `deckTop:${styleId}`,
      () =>
        new T.MeshPhysicalMaterial({
          color: new T.Color(styleId === "control" ? "#070c18" : styleCfg.deckTopFill),
          roughness: styleId === "control" ? 0.64 : styleId === "pop" ? 0.55 : 0.48,
          metalness: styleId === "control" ? 0.16 : 0.06,
          clearcoat: styleId === "control" ? 0.2 : styleId === "daylight" ? 0.38 : 0.18,
          clearcoatRoughness: styleId === "control" ? 0.45 : 0.32,
          envMapIntensity: styleId === "control" ? 0.32 : 0.8,
        }),
    );
    const deckSkirtMat = getPooledMaterial(
      sharedPool,
      `deckSkirt:${styleId}`,
      () =>
        new T.MeshPhysicalMaterial({
          color: new T.Color(styleId === "control" ? "#0f172a" : styleId === "blueprint" ? "#93c5fd" : styleId === "pop" ? "#0f172a" : "#cbd5e1"),
          roughness: styleId === "control" ? 0.28 : 0.45,
          metalness: styleId === "control" ? 0.65 : 0.28,
        }),
    );

    const upperDeckGeo = createRoundedSlabGeo(
      T,
      deckW,
      deckH,
      deckD,
      styleId === "blueprint" ? 0.06 : 0.22,
      0.028,
    );
    const upperDeck = new T.Mesh(upperDeckGeo, deckTopMat);
    upperDeck.position.set(0, -deckH, 0);
    upperDeck.receiveShadow = true;
    const deckEdgeMat = new T.LineBasicMaterial({
      color: new T.Color(styleCfg.deckStroke),
      transparent: styleId !== "pop",
      opacity: styleId === "pop" ? 1 : isLight ? 0.72 : 0.68,
    });
    upperDeck.add(new T.LineSegments(new T.EdgesGeometry(upperDeckGeo, 28), deckEdgeMat));
    deckGroup.add(upperDeck);

    // Floating lower recessed brushed-metal architectural plinth skirt
    const skirtH = 0.11;
    const skirtGeo = createRoundedSlabGeo(
      T,
      Math.max(3.8, deckW - 0.26),
      skirtH,
      Math.max(2.8, deckD - 0.26),
      styleId === "blueprint" ? 0.04 : 0.16,
      0.018,
    );
    const skirtMesh = new T.Mesh(skirtGeo, deckSkirtMat);
    skirtMesh.position.set(0, -(deckH + skirtH - 0.01), 0);
    deckGroup.add(skirtMesh);

    contentGroup.add(deckGroup);

    // Uniform subtle CAD drafting grid across the deck surface
    const gridGeo = buildDeckGridGeometry(T, minX, maxX, minZ, maxZ);
    const gridLine = new T.LineSegments(
      gridGeo,
      new T.LineBasicMaterial({
        color: new T.Color(styleCfg.deckGridStroke),
        transparent: true,
        opacity: isLight ? 0.14 : 0.13,
      }),
    );
    contentGroup.add(gridLine);
    deckRigRef.current = {
      mesh: deckGroup,
      baseW: deckW,
      baseD: deckD,
      deckH,
      gridLine,
      lastMinX: minX,
      lastMaxX: maxX,
      lastMinZ: minZ,
      lastMaxZ: maxZ,
    };

    // Dynamic Architectural Trust Zones (UML 2.5 Deployment Environment / C4 System Boundary / CodeCity Districts)
    const rawZones = [
      {
        key: "EDGE",
        title: "EDGE / INGRESS",
        accent: isLight ? "#0284c7" : "#38bdf8",
        memberIds: nodes.filter((n) => n.archetype === "GATEWAY").map((n) => n.id),
      },
      {
        key: "CORE",
        title: "CORE SERVICES · DOCKER NET",
        accent: isLight ? "#4f46e5" : "#818cf8",
        memberIds: nodes.filter((n) => n.archetype === "SERVICE").map((n) => n.id),
      },
      {
        key: "DATA",
        title: "DATA & MESSAGING",
        accent: isLight ? "#0d9488" : "#2dd4bf",
        memberIds: nodes
          .filter((n) => n.archetype === "DATABASE" || n.archetype === "QUEUE")
          .map((n) => n.id),
      },
    ].filter((z) => z.memberIds.length > 0);

    const initialPosById = new Map<string, { wx: number; wz: number }>(
      nodes.map((n) => [n.id, { wx: n.wx, wz: n.wz }]),
    );
    const zoneLayouts = computeLiveZoneRects(rawZones, initialPosById, minX, maxX, minZ, maxZ);
    const zoneSpecByKey = new Map(rawZones.map((z) => [z.key, z]));

    for (const zl of zoneLayouts) {
      const spec = zoneSpecByKey.get(zl.key);
      if (!spec) continue;
      const zoneRig = createZonePlateGroup(
        T,
        spec.key,
        spec.memberIds,
        spec.title,
        zl.width,
        zl.depth,
        spec.accent,
        isLight,
        maxAnisotropy,
      );
      zoneRig.group.position.set(zl.cx, 0, zl.cz);
      contentGroup.add(zoneRig.group);
      zoneRigsRef.current.push(zoneRig);
    }

    // 2. Real 3D SE-Standard Service Deployment Nodes
    const nodeById = new Map<string, StudioThreeNode>();
    for (const node of nodes) {
      const activeNodeDrag =
        dragRef.current?.mode === "NODE" && dragRef.current.serviceId === node.id
          ? dragRef.current
          : null;
      const posWx = activeNodeDrag ? activeNodeDrag.currentWx : node.wx;
      const posWz = activeNodeDrag ? activeNodeDrag.currentWz : node.wz;
      const positionedNode = activeNodeDrag ? { ...node, wx: posWx, wz: posWz } : node;
      nodeById.set(node.id, positionedNode);
      liveNodePosRef.current.set(node.id, { wx: posWx, wz: posWz });
      const effectiveNode =
        dropHoverService === node.id
          ? { ...positionedNode, isDropTarget: true }
          : positionedNode;
      const nodeMats = getNodeMaterialSet(T, nodeMaterialPoolRef.current, node.id, styleId === "control");
      const rig = buildServiceRig(T, effectiveNode, styleId, sharedTexRef.current, sharedPool, nodeMats, maxAnisotropy);
      const use2DOverlay = Boolean(labelCanvasRef.current);
      rig.labelSprite.visible = !use2DOverlay && showNodeTagsRef.current;
      rig.labelPin.visible = !use2DOverlay && showNodeTagsRef.current;
      contentGroup.add(rig.group);
      nodeRigsRef.current.push(rig);
    }

    // 3. Semantic SE Connectors (Port Socket Collars + Throughput-Encoded Sync/Async Conduits + Fault Indicators)
    const edgePairSet = new Set(edges.map((e) => `${e.from}->${e.to}`));
    const upVec = new T.Vector3(0, 1, 0);
    for (const edge of edges) {
      const from = nodeById.get(edge.from);
      const to = nodeById.get(edge.to);
      if (!from || !to) continue;

      const ax = from.wx * WORLD_SCALE;
      const az = from.wz * WORLD_SCALE;
      const bx = to.wx * WORLD_SCALE;
      const bz = to.wz * WORLD_SCALE;
      if (Math.hypot(bx - ax, bz - az) < 0.05) continue;

      const hasReverse = edgePairSet.has(`${edge.to}->${edge.from}`);
      const isAsync = Boolean(edge.isAsync);
      const anchor = compute3DEdgeAnchors(ax, az, bx, bz, nodes, edge.from, edge.to, hasReverse);

      if (edge.kind === "static") {
        // Low-arch deflected dashed connector keeps static SE dependency direction legible on dark & light decks without piercing intermediate blocks.
        const staticCurve = new T.QuadraticBezierCurve3(
          new T.Vector3(anchor.sx, 0.055, anchor.sz),
          new T.Vector3(anchor.midX, 0.14, anchor.midZ),
          new T.Vector3(anchor.ex, 0.055, anchor.ez),
        );
        const lineGeo = new T.BufferGeometry().setFromPoints(staticCurve.getPoints(20));
        const staticOpacity = edge.isSevered ? 0.95 : isLight ? 0.74 : 0.84;
        const edgeKey = `${edge.from}->${edge.to}`;
        const lineMat = getPooledMaterial(
          edgeMaterialPoolRef.current,
          `static-line:${edgeKey}`,
          () =>
            new T.LineDashedMaterial({
              color: new T.Color(edge.color),
              dashSize: 0.16,
              gapSize: 0.1,
              transparent: true,
              opacity: staticOpacity,
            }),
        );
        lineMat.color.set(edge.color);
        lineMat.opacity = staticOpacity;
        const line = new T.Line(lineGeo, lineMat);
        line.computeLineDistances();
        line.userData["edgeHit"] = { id: edge.id, from: edge.from, to: edge.to };
        contentGroup.add(line);

        const tipGeo = new T.ConeGeometry(0.072, 0.19, 8);
        const tipMat = getPooledMaterial(
          edgeMaterialPoolRef.current,
          `static-tip:${edgeKey}`,
          () =>
            new T.MeshBasicMaterial({
              color: new T.Color(edge.color),
              transparent: true,
              opacity: staticOpacity,
            }),
        );
        tipMat.color.set(edge.color);
        tipMat.opacity = staticOpacity;
        const tipMesh = new T.Mesh(tipGeo, tipMat);
        const tipPos = staticCurve.getPoint(0.93);
        const tipTan = staticCurve.getTangent(0.93).normalize();
        tipMesh.position.copy(tipPos);
        tipMesh.quaternion.setFromUnitVectors(upVec, tipTan);
        tipMesh.userData["edgeHit"] = { id: edge.id, from: edge.from, to: edge.to };
        contentGroup.add(tipMesh);

        edgeRigsRef.current.push({
          from: edge.from,
          to: edge.to,
          kind: "static",
          hasReverse,
          isAsync,
          tubeRadius: 0.02,
          line,
          arrowMesh: tipMesh,
          curve: staticCurve,
          lineMat,
          arrowBasicMat: tipMat,
        });
        continue;
      }

      // Observed Live OTel 3D Conduit anchored to Port Socket Collars on plinth rims
      const portY = 0.15;
      const p0 = new T.Vector3(anchor.sx, portY, anchor.sz);
      const mid = new T.Vector3(anchor.midX, anchor.lift, anchor.midZ);
      const p2 = new T.Vector3(anchor.ex, portY, anchor.ez);
      const curve = new T.QuadraticBezierCurve3(p0, mid, p2);

      // Encode live OTel RPS throughput in conduit radius (Kiali / Service Mesh convention)
      const rpsVal = edge.rps ?? 0;
      const tubeRadius = edge.isSevered
        ? 0.032
        : rpsVal > 0
          ? Math.min(0.052, Math.max(0.028, 0.024 + Math.log2(rpsVal + 1) * 0.0095))
          : 0.027;

      const edgeKey = `${edge.from}->${edge.to}`;
      const conduitMat = getPooledMaterial(
        edgeMaterialPoolRef.current,
        `obs:${edgeKey}`,
        () =>
          new T.MeshPhysicalMaterial({
            color: new T.Color(edge.color),
            emissive: new T.Color(edge.color),
            emissiveIntensity: styleId === "control" ? 0.72 : 0.28,
            roughness: 0.16,
            metalness: 0.22,
            clearcoat: 0.9,
            clearcoatRoughness: 0.1,
          }),
      );
      conduitMat.color.set(edge.color);
      conduitMat.emissive.set(edge.color);
      conduitMat.emissiveIntensity = styleId === "control" ? 0.72 : 0.28;

      // Hardware Port Socket Collars at source & destination Service Boundary rims
      const portGeo = new T.CylinderGeometry(0.068, 0.075, 0.05, 14);
      const startPort = new T.Mesh(portGeo, conduitMat);
      startPort.position.set(anchor.sx, portY - 0.015, anchor.sz);
      contentGroup.add(startPort);
      const endPort = new T.Mesh(portGeo, conduitMat);
      endPort.position.set(anchor.ex, portY - 0.015, anchor.ez);
      contentGroup.add(endPort);

      let tubeMesh: THREE.Mesh | undefined;
      let asyncLine: THREE.Line | undefined;
      let asyncLineMat: THREE.LineDashedMaterial | undefined;
      if (isAsync) {
        // UML Async Event/Message connector: dashed elevated arch
        const pts = curve.getPoints(28);
        const asyncGeo = new T.BufferGeometry().setFromPoints(pts);
        asyncLineMat = getPooledMaterial(
          edgeMaterialPoolRef.current,
          `async-line:${edgeKey}`,
          () =>
            new T.LineDashedMaterial({
              color: new T.Color(edge.color),
              dashSize: 0.18,
              gapSize: 0.12,
            }),
        );
        asyncLineMat.color.set(edge.color);
        asyncLine = new T.Line(asyncGeo, asyncLineMat);
        asyncLine.computeLineDistances();
        asyncLine.userData["edgeHit"] = { id: edge.id, from: edge.from, to: edge.to };
        contentGroup.add(asyncLine);
      } else {
        // UML Sync HTTP/gRPC connector: solid continuous conduit (fixed 24x8 segments for in-place drag deformation)
        const tubeGeo = new T.TubeGeometry(curve, 24, tubeRadius, 8, false);
        tubeMesh = new T.Mesh(tubeGeo, conduitMat);
        tubeMesh.userData["edgeHit"] = { id: edge.id, from: edge.from, to: edge.to };
        contentGroup.add(tubeMesh);
      }

      // Directional tip: filled cone (Sync) vs open ring/chevron (Async)
      const arrowPos = curve.getPoint(0.91);
      const arrowTan = curve.getTangent(0.91).normalize();
      const arrowGeo = isAsync
        ? new T.TorusGeometry(0.075, 0.022, 8, 16)
        : new T.ConeGeometry(Math.max(0.075, tubeRadius * 2.2), 0.2, 10);
      const arrowMesh = new T.Mesh(arrowGeo, conduitMat);
      arrowMesh.position.copy(arrowPos);
      arrowMesh.quaternion.setFromUnitVectors(upVec, arrowTan);
      contentGroup.add(arrowMesh);

      // Pre-allocate Mid-span Fault Break Ring so severed transitions toggle visibility in-place (0 rebuilds)
      const breakRing = new T.Mesh(new T.TorusGeometry(0.105, 0.022, 8, 18), conduitMat);
      breakRing.position.copy(curve.getPoint(0.5));
      breakRing.quaternion.setFromUnitVectors(upVec, curve.getTangent(0.5).normalize());
      breakRing.visible = Boolean(edge.isSevered);
      contentGroup.add(breakRing);

      // Pre-allocate pooled traffic packets per observed edge so live RPS changes toggle visibility/speed in-place
      const pktColor = edge.isSevered
        ? "#f43f5e"
        : edge.isDegraded
          ? "#f59e0b"
          : styleId === "control"
            ? "#34d399"
            : "#10b981";
      const pktRadius = Math.max(0.054, tubeRadius * 1.6);
      let activeCount = 0;
      let pktSpeed = 1 / 2.6;
      if (edge.rps != null && edge.rps > 0) {
        const { packetCount: rpsPackets, speedSec: rpsSpeedSec } = computeTrafficPacketDynamics(edge.rps);
        activeCount = edge.isSevered ? Math.min(2, rpsPackets) : rpsPackets;
        pktSpeed = 1 / Math.max(0.45, edge.speedSec ?? rpsSpeedSec);
      }
      const basePhase = prevPhaseByEdge.get(edgeKey) ?? ((edgeKey.length * 0.19) % 1);
      const packetPool: AnimatedPacket[] = [];
      for (let p = 0; p < MAX_EDGE_PACKETS; p++) {
        const pktGroup = new T.Group();
        const coreMat = new T.MeshBasicMaterial({ color: new T.Color(styleId === "control" ? "#ffffff" : pktColor) });
        const coreSphere = new T.Mesh(new T.SphereGeometry(pktRadius, 10, 10), coreMat);
        pktGroup.add(coreSphere);
        let haloMat: THREE.SpriteMaterial | undefined;
        if (sharedTexRef.current) {
          haloMat = new T.SpriteMaterial({
            map: sharedTexRef.current.softGlow,
            color: new T.Color(pktColor),
            transparent: true,
            opacity: styleId === "control" ? 0.95 : 0.72,
            blending: T.AdditiveBlending,
            depthWrite: false,
          });
          const haloSprite = new T.Sprite(haloMat);
          const hs = pktRadius * 5.2;
          haloSprite.scale.set(hs, hs, 1);
          pktGroup.add(haloSprite);
        }
        pktGroup.visible = p < activeCount;
        contentGroup.add(pktGroup);
        const pktEntry: AnimatedPacket = {
          edgeKey,
          mesh: pktGroup,
          curve,
          speed: pktSpeed,
          phase: (basePhase + p / Math.max(1, activeCount)) % 1,
          coreMat,
          haloMat,
        };
        packetPool.push(pktEntry);
        packetsRef.current.push(pktEntry);
      }

      // Floating Traffic Metric Badge at Cleared Apex
      let badgeSprite: THREE.Sprite | undefined;
      if (edge.label) {
        badgeSprite = createEdgeBadgeSprite(T, edge.label, edge, isLight, maxAnisotropy);
        badgeSprite.visible = !labelCanvasRef.current && showEdgeTagsRef.current;
        const apex = curve.getPoint(0.5);
        badgeSprite.position.set(apex.x, apex.y + 0.21, apex.z);
        contentGroup.add(badgeSprite);
      }

      edgeRigsRef.current.push({
        from: edge.from,
        to: edge.to,
        kind: "observed",
        hasReverse,
        isAsync,
        tubeRadius,
        line: asyncLine,
        tubeMesh,
        arrowMesh,
        startPort,
        endPort,
        breakRing,
        badgeSprite,
        badgeMeta: edge.label
          ? {
              label: edge.label,
              color: edge.color,
              isSevered: Boolean(edge.isSevered),
              isDegraded: Boolean(edge.isDegraded),
            }
          : undefined,
        curve,
        isSevered: edge.isSevered,
        conduitMat,
        lineMat: asyncLineMat,
        packetPool,
      });
    }
    if (rendererRef.current) {
      rendererRef.current.shadowMap.needsUpdate = true;
    }
    labelsDirtyRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineReady, nodes, edges, deckBounds, styleId]);

  // Update positions, selection/drop highlights, telemetry bars, rotor speeds, top plates, and edge traffic in-place (zero rebuild or shader recompile).
  useEffect(() => {
    if (!engineReady || nodeRigsRef.current.length === 0) return;
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const isLight = !STUDIO_STYLES[styleId].isDark;
    const isDark = styleId === "control";
    let anyLabelDirty = false;
    let movedAny = false;
    const activeDragId = dragRef.current?.mode === "NODE" ? dragRef.current.serviceId : null;
    for (const rig of nodeRigsRef.current) {
      const node = nodeById.get(rig.id);
      if (!node) continue;
      if (rig.id !== activeDragId) {
        const curPos = liveNodePosRef.current.get(rig.id);
        if (!curPos || Math.abs(curPos.wx - node.wx) > 0.01 || Math.abs(curPos.wz - node.wz) > 0.01) {
          updateLiveNodeAndEdgesRef.current(rig.id, node.wx, node.wz, { updateShadows: false });
          movedAny = true;
        }
      }
      const isDrop = dropHoverService === node.id || node.isDropTarget;
      const effectiveNode = isDrop === node.isDropTarget ? node : { ...node, isDropTarget: isDrop };
      const nodeMats = nodeMaterialPoolRef.current.get(node.id);
      if (nodeMats) {
        applyNodeVisualStateInPlace(effectiveNode, styleId, nodeMats, isDrop, rig.pulseMaterials);
      }
      const nextTopSig = computeTopPlateSig(effectiveNode, styleId);
      if (nextTopSig !== rig.topPlateSig) {
        drawTopPlateCanvas(rig.topPlateCanvas, effectiveNode, styleId);
        rig.topPlateTex.needsUpdate = true;
        rig.topPlateSig = nextTopSig;
      }
      for (const bar of rig.telemetryBars) {
        updateFrontTelemetryBar(bar, effectiveNode);
      }
      const loadFactor =
        node.cpuPct != null ? Math.max(0.6, Math.min(2.4, 0.75 + node.cpuPct / 55)) : 1.0;
      const rotorSpeedScale = node.isStopped || node.isPaused ? 0 : node.cpuThrottlePct ? 0.35 : loadFactor;
      for (const rotor of rig.rotors) {
        rotor.speed = rotor.baseSpeed * rotorSpeedScale;
      }
      for (const sc of rig.streamCapsules) {
        sc.speed = sc.baseSpeed * rotorSpeedScale;
      }
      const visible = Boolean(node.isSelected || isDrop || node.isCritical || node.isWarning);
      if (rig.halo) {
        rig.halo.visible = visible;
      }
      if (
        rig.labelMeta.isSelected !== node.isSelected ||
        rig.labelMeta.isCritical !== node.isCritical ||
        rig.labelMeta.isWarning !== node.isWarning ||
        rig.labelMeta.pillBg !== node.palette.pillBg ||
        rig.labelMeta.pillStroke !== node.palette.pillStroke
      ) {
        anyLabelDirty = true;
      }
      rig.labelMeta.isSelected = node.isSelected;
      rig.labelMeta.isCritical = node.isCritical;
      rig.labelMeta.isWarning = node.isWarning;
      rig.labelMeta.pillBg = node.palette.pillBg;
      rig.labelMeta.pillStroke = node.palette.pillStroke;
      rig.labelMeta.pillChipBg = node.palette.pillChipBg;
      rig.labelMeta.pillTextFill = node.palette.pillTextFill;
      rig.labelMeta.pillCountFill = node.palette.pillCountFill;
      rig.labelPriority = node.isSelected
        ? 3
        : node.isCritical
          ? 2
          : node.isWarning
            ? 1
            : 0;
    }

    const edgeByKey = new Map(edges.map((e) => [`${e.from}>${e.to}|${e.kind}`, e]));
    for (const edgeRig of edgeRigsRef.current) {
      const edge = edgeByKey.get(`${edgeRig.from}>${edgeRig.to}|${edgeRig.kind}`);
      if (!edge) continue;
      if (edgeRig.kind === "static") {
        const staticOpacity = edge.isSevered ? 0.95 : isLight ? 0.74 : 0.84;
        if (edgeRig.lineMat) {
          edgeRig.lineMat.color.set(edge.color);
          edgeRig.lineMat.opacity = staticOpacity;
        }
        if (edgeRig.arrowBasicMat) {
          edgeRig.arrowBasicMat.color.set(edge.color);
          edgeRig.arrowBasicMat.opacity = staticOpacity;
        }
      } else {
        edgeRig.isSevered = edge.isSevered;
        if (edgeRig.conduitMat) {
          edgeRig.conduitMat.color.set(edge.color);
          edgeRig.conduitMat.emissive.set(edge.color);
          edgeRig.conduitMat.emissiveIntensity = isDark ? 0.72 : 0.28;
        }
        if (edgeRig.lineMat) {
          edgeRig.lineMat.color.set(edge.color);
        }
        if (edgeRig.breakRing) {
          edgeRig.breakRing.visible = Boolean(edge.isSevered);
        }
        if (edgeRig.packetPool) {
          const pktColor = edge.isSevered
            ? "#f43f5e"
            : edge.isDegraded
              ? "#f59e0b"
              : isDark
                ? "#34d399"
                : "#10b981";
          const hasRps = edge.rps != null && edge.rps > 0;
          const { packetCount: rpsPackets, speedSec: rpsSpeedSec } = computeTrafficPacketDynamics(edge.rps);
          const activeCount = hasRps ? (edge.isSevered ? Math.min(2, rpsPackets) : rpsPackets) : 0;
          const pktSpeed = 1 / Math.max(0.45, edge.speedSec ?? rpsSpeedSec);
          for (let p = 0; p < edgeRig.packetPool.length; p++) {
            const pkt = edgeRig.packetPool[p]!;
            pkt.mesh.visible = p < activeCount;
            pkt.speed = pktSpeed;
            pkt.coreMat.color.set(isDark ? "#ffffff" : pktColor);
            if (pkt.haloMat) {
              pkt.haloMat.color.set(pktColor);
              pkt.haloMat.opacity = isDark ? 0.95 : 0.72;
            }
          }
        }
        const nextBadge = edge.label
          ? {
              label: edge.label,
              color: edge.color,
              isSevered: Boolean(edge.isSevered),
              isDegraded: Boolean(edge.isDegraded),
            }
          : undefined;
        if (
          edgeRig.badgeMeta?.label !== nextBadge?.label ||
          edgeRig.badgeMeta?.color !== nextBadge?.color ||
          edgeRig.badgeMeta?.isSevered !== nextBadge?.isSevered ||
          edgeRig.badgeMeta?.isDegraded !== nextBadge?.isDegraded
        ) {
          edgeRig.badgeMeta = nextBadge;
          anyLabelDirty = true;
        }
      }
    }

    if (movedAny && rendererRef.current) {
      rendererRef.current.shadowMap.needsUpdate = true;
    }
    if (anyLabelDirty || movedAny) {
      labelsDirtyRef.current = true;
    }
  }, [engineReady, nodes, edges, dropHoverService, styleId]);

  useEffect(() => {
    const use2DOverlay = Boolean(labelCanvasRef.current);
    for (const rig of nodeRigsRef.current) {
      rig.labelSprite.visible = !use2DOverlay && showNodeTags;
      rig.labelPin.visible = !use2DOverlay && showNodeTags;
    }
    for (const edge of edgeRigsRef.current) {
      if (edge.badgeSprite) {
        edge.badgeSprite.visible = !use2DOverlay && showEdgeTags;
      }
    }
    labelsDirtyRef.current = true;
  }, [engineReady, showNodeTags, showEdgeTags]);

  function raycastServiceAt(clientX: number, clientY: number): string | null {
    const T = threeRef.current;
    const canvas = canvasRef.current;
    const perspCam = cameraRef.current;
    const rigs = nodeRigsRef.current;
    if (!T || !canvas || !perspCam || rigs.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    // Check crisp 2D vector service tag pills first (top-most painted pill wins) so clicking a tag selects/drags its service.
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const labelHits = labelHitRectsRef.current;
    for (let i = labelHits.length - 1; i >= 0; i--) {
      const box = labelHits[i]!;
      if (
        localX >= box.x &&
        localX <= box.x + box.w &&
        localY >= box.y &&
        localY <= box.y + box.h
      ) {
        return box.serviceId;
      }
    }
    const ndc = ndcRef.current ?? (ndcRef.current = new T.Vector2());
    const raycaster = raycasterRef.current ?? (raycasterRef.current = new T.Raycaster());
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, perspCam);
    const hits = raycaster.intersectObjects(
      rigs.map((r) => r.group),
      true,
    );
    for (const hit of hits) {
      if (!hit.object.visible) continue;
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        const sid = cur.userData?.["serviceId"];
        if (typeof sid === "string") {
          return sid;
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  function raycastEdgeAt(clientX: number, clientY: number): { id: string; from: string; to: string } | null {
    const T = threeRef.current;
    const canvas = canvasRef.current;
    const perspCam = cameraRef.current;
    const rigs = edgeRigsRef.current;
    if (!T || !canvas || !perspCam || rigs.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = ndcRef.current ?? (ndcRef.current = new T.Vector2());
    const raycaster = raycasterRef.current ?? (raycasterRef.current = new T.Raycaster());
    raycaster.params.Line.threshold = 0.42;
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, perspCam);
    const targets: THREE.Object3D[] = [];
    for (const r of rigs) {
      if (r.tubeMesh) targets.push(r.tubeMesh);
      if (r.line) targets.push(r.line);
      if (r.arrowMesh) targets.push(r.arrowMesh);
    }
    const hits = raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      const edgeHit = hit.object.userData?.["edgeHit"] as
        | { id: string; from: string; to: string }
        | undefined;
      if (edgeHit?.from && edgeHit?.to) return edgeHit;
    }
    return null;
  }

  function raycastGroundWorld(clientX: number, clientY: number): { wx: number; wz: number } | null {
    const T = threeRef.current;
    const canvas = canvasRef.current;
    const perspCam = cameraRef.current;
    if (!T || !canvas || !perspCam) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = ndcRef.current ?? (ndcRef.current = new T.Vector2());
    const raycaster = raycasterRef.current ?? (raycasterRef.current = new T.Raycaster());
    const plane =
      groundPlaneRef.current ?? (groundPlaneRef.current = new T.Plane(new T.Vector3(0, 1, 0), 0));
    const hit = hitVecRef.current ?? (hitVecRef.current = new T.Vector3());
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, perspCam);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return { wx: hit.x / WORLD_SCALE, wz: hit.z / WORLD_SCALE };
  }

  function updateLiveNodeAndEdges(
    serviceId: string,
    wx: number,
    wz: number,
    options?: { updateShadows?: boolean },
  ) {
    const T = threeRef.current;
    if (!T) return;
    const prevPos = liveNodePosRef.current.get(serviceId);
    const oldX = (prevPos?.wx ?? wx) * WORLD_SCALE;
    const oldZ = (prevPos?.wz ?? wz) * WORLD_SCALE;
    const newX = wx * WORLD_SCALE;
    const newZ = wz * WORLD_SCALE;
    liveNodePosRef.current.set(serviceId, { wx, wz });
    const rig = nodeRigsRef.current.find((item) => item.id === serviceId);
    if (rig) {
      rig.group.position.set(newX, 0, newZ);
    }
    const allLiveNodes = [...liveNodePosRef.current.entries()].map(([id, pos]) => ({
      id,
      wx: pos.wx,
      wz: pos.wz,
    }));
    const up = upVecRef.current ?? (upVecRef.current = new T.Vector3(0, 1, 0));
    const pad = 1.6;
    for (const edge of edgeRigsRef.current) {
      const a = liveNodePosRef.current.get(edge.from);
      const b = liveNodePosRef.current.get(edge.to);
      if (!a || !b) continue;
      const ax = a.wx * WORLD_SCALE;
      const az = a.wz * WORLD_SCALE;
      const bx = b.wx * WORLD_SCALE;
      const bz = b.wz * WORLD_SCALE;
      if (edge.from !== serviceId && edge.to !== serviceId) {
        const eMinX = Math.min(ax, bx) - pad;
        const eMaxX = Math.max(ax, bx) + pad;
        const eMinZ = Math.min(az, bz) - pad;
        const eMaxZ = Math.max(az, bz) + pad;
        const oldIn = oldX >= eMinX && oldX <= eMaxX && oldZ >= eMinZ && oldZ <= eMaxZ;
        const newIn = newX >= eMinX && newX <= eMaxX && newZ >= eMinZ && newZ <= eMaxZ;
        if (!oldIn && !newIn) continue;
      }
      const anchor = compute3DEdgeAnchors(
        ax,
        az,
        bx,
        bz,
        allLiveNodes,
        edge.from,
        edge.to,
        edge.hasReverse,
      );
      if (edge.kind === "static" && edge.line) {
        const staticCurve =
          edge.curve ??
          new T.QuadraticBezierCurve3(
            new T.Vector3(anchor.sx, 0.055, anchor.sz),
            new T.Vector3(anchor.midX, 0.14, anchor.midZ),
            new T.Vector3(anchor.ex, 0.055, anchor.ez),
          );
        staticCurve.v0.set(anchor.sx, 0.055, anchor.sz);
        staticCurve.v1.set(anchor.midX, 0.14, anchor.midZ);
        staticCurve.v2.set(anchor.ex, 0.055, anchor.ez);
        edge.curve = staticCurve;
        if (!updateCurveLineGeometryInPlace(edge.line.geometry, staticCurve, 20)) {
          edge.line.geometry.dispose();
          edge.line.geometry = new T.BufferGeometry().setFromPoints(staticCurve.getPoints(20));
        }
        edge.line.computeLineDistances();
        if (edge.arrowMesh) {
          edge.arrowMesh.position.copy(staticCurve.getPoint(0.93));
          edge.arrowMesh.quaternion.setFromUnitVectors(
            up,
            staticCurve.getTangent(0.93).normalize(),
          );
        }
      } else if (edge.kind === "observed" && edge.curve) {
        const portY = 0.15;
        edge.curve.v0.set(anchor.sx, portY, anchor.sz);
        edge.curve.v1.set(anchor.midX, anchor.lift, anchor.midZ);
        edge.curve.v2.set(anchor.ex, portY, anchor.ez);
        if (edge.startPort) edge.startPort.position.set(anchor.sx, portY - 0.015, anchor.sz);
        if (edge.endPort) edge.endPort.position.set(anchor.ex, portY - 0.015, anchor.ez);
        if (edge.isAsync && edge.line) {
          if (!updateCurveLineGeometryInPlace(edge.line.geometry, edge.curve, 28)) {
            edge.line.geometry.dispose();
            edge.line.geometry = new T.BufferGeometry().setFromPoints(edge.curve.getPoints(28));
          }
          edge.line.computeLineDistances();
        } else if (edge.tubeMesh) {
          if (!updateTubeGeometryInPlace(edge.tubeMesh.geometry, edge.curve, 24, edge.tubeRadius, 8)) {
            edge.tubeMesh.geometry.dispose();
            edge.tubeMesh.geometry = new T.TubeGeometry(edge.curve, 24, edge.tubeRadius, 8, false);
          }
        }
        if (edge.arrowMesh) {
          edge.arrowMesh.position.copy(edge.curve.getPoint(0.91));
          edge.arrowMesh.quaternion.setFromUnitVectors(up, edge.curve.getTangent(0.91).normalize());
        }
        if (edge.breakRing) {
          edge.breakRing.position.copy(edge.curve.getPoint(0.5));
          edge.breakRing.quaternion.setFromUnitVectors(up, edge.curve.getTangent(0.5).normalize());
        }
        if (edge.badgeSprite) {
          const apex = edge.curve.getPoint(0.5);
          edge.badgeSprite.position.set(apex.x, apex.y + 0.21, apex.z);
        }
      }
    }

    // Live-track 3D deck floor + grid and every architectural trust zone plate smoothly at 60fps
    const liveBounds = computeLiveDeckBounds(allLiveNodes);
    const minX = liveBounds.minX * WORLD_SCALE;
    const maxX = liveBounds.maxX * WORLD_SCALE;
    const minZ = liveBounds.minZ * WORLD_SCALE;
    const maxZ = liveBounds.maxZ * WORLD_SCALE;
    const deck = deckRigRef.current;
    if (deck) {
      const deckW = Math.max(4.6, maxX - minX);
      const deckD = Math.max(3.6, maxZ - minZ);
      deck.mesh.scale.set(deckW / deck.baseW, 1, deckD / deck.baseD);
      deck.mesh.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
      const boundsChanged =
        Math.abs(minX - deck.lastMinX) > 0.01 ||
        Math.abs(maxX - deck.lastMaxX) > 0.01 ||
        Math.abs(minZ - deck.lastMinZ) > 0.01 ||
        Math.abs(maxZ - deck.lastMaxZ) > 0.01;
      if (boundsChanged && deck.gridLine) {
        const nextGridGeo = buildDeckGridGeometry(T, minX, maxX, minZ, maxZ);
        deck.gridLine.geometry.dispose();
        deck.gridLine.geometry = nextGridGeo;
        deck.lastMinX = minX;
        deck.lastMaxX = maxX;
        deck.lastMinZ = minZ;
        deck.lastMaxZ = maxZ;
      }
    }

    const zoneRigs = zoneRigsRef.current;
    if (zoneRigs.length > 0) {
      const liveLayouts = computeLiveZoneRects(zoneRigs, liveNodePosRef.current, minX, maxX, minZ, maxZ);
      const layoutByKey = new Map(liveLayouts.map((z) => [z.key, z]));
      for (const zone of zoneRigs) {
        const next = layoutByKey.get(zone.key);
        if (!next) continue;
        zone.group.position.set(next.cx, 0, next.cz);
        if (Math.abs(next.width - zone.width) > 0.002 || Math.abs(next.depth - zone.depth) > 0.002) {
          const { fillGeo, borderGeo, hd } = buildZoneGeometries(T, next.width, next.depth);
          zone.fillMesh.geometry.dispose();
          zone.fillMesh.geometry = fillGeo;
          zone.borderLine.geometry.dispose();
          zone.borderLine.geometry = borderGeo;
          zone.borderLine.computeLineDistances();
          zone.badgeMesh.position.set(0, 0.018, hd);
          zone.badgeMesh.scale.set(
            Math.min(Math.max(next.width - 0.1, 1.45), zone.badgeNaturalW),
            1,
            1,
          );
          zone.width = next.width;
          zone.depth = next.depth;
        }
      }
    }

    labelsDirtyRef.current = true;
    if (options?.updateShadows && rendererRef.current) {
      rendererRef.current.shadowMap.needsUpdate = true;
    }
  }
  updateLiveNodeAndEdgesRef.current = updateLiveNodeAndEdges;

  function clearEdgeHover() {
    if (edgeHoverIdRef.current === null) return;
    edgeHoverIdRef.current = null;
    setEdgeHover(null);
  }

  function showEdgeHoverAt(hit: { id: string }, clientX: number, clientY: number) {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (edgeHoverIdRef.current === hit.id) {
      setEdgeHover((prev) =>
        prev && Math.abs(prev.x - x) < 3 && Math.abs(prev.y - y) < 3 ? prev : { edgeId: hit.id, x, y },
      );
    } else {
      edgeHoverIdRef.current = hit.id;
      setEdgeHover({ edgeId: hit.id, x, y });
    }
  }

  const hoveredEdge = edgeHover ? edges.find((edge) => edge.id === edgeHover.edgeId) : undefined;
  const hoveredEdgeEvidence = (() => {
    if (!hoveredEdge || !edgeHover) return null;
    const fromNode = nodes.find((node) => node.id === hoveredEdge.from);
    const toNode = nodes.find((node) => node.id === hoveredEdge.to);
    const kind = resolveStudioProvenanceKind(
      {
        protocol: hoveredEdge.protocol,
        originLayer: hoveredEdge.originLayer,
        resolutionStatus: hoveredEdge.resolutionStatus,
        uncertain: hoveredEdge.uncertain,
        evidenceBasis: hoveredEdge.evidenceBasis,
        serverMatch: hoveredEdge.serverMatch,
      },
      {
        explicitKind: hoveredEdge.provenanceKind,
        observedTransport: hoveredEdge.kind === "observed",
      },
    );
    return buildStudioEdgeEvidence(
      {
        kind,
        from: hoveredEdge.from,
        to: hoveredEdge.to,
        fromLabel: fromNode?.label,
        toLabel: toNode?.label,
        protocol: hoveredEdge.protocol,
        originLayer: hoveredEdge.originLayer,
        resolutionStatus: hoveredEdge.resolutionStatus,
        uncertain: hoveredEdge.uncertain,
        evidenceBasis: hoveredEdge.evidenceBasis,
        serverMatch: hoveredEdge.serverMatch,
        label: hoveredEdge.label,
        rps: hoveredEdge.rps,
        errorRatePercent: hoveredEdge.errorRatePercent,
        httpStatus: hoveredEdge.httpStatus,
        isSevered: hoveredEdge.isSevered,
        isDegraded: hoveredEdge.isDegraded,
      },
      locale,
    );
  })();
  const edgeTooltipPosition =
    edgeHover && hoveredEdgeEvidence
      ? clampStudioTooltipPosition({
          anchorX: edgeHover.x,
          anchorY: edgeHover.y,
          containerWidth: containerRef.current?.clientWidth || viewportSizeRef.current.w || 360,
          containerHeight: containerRef.current?.clientHeight || viewportSizeRef.current.h || 280,
          tooltipWidth: 292,
          tooltipHeight: 280,
          padding: 12,
          offset: 14,
        })
      : null;

  return (
    <>
      {webglUnavailable && !engineReady && (
        <div
          role="status"
          className="pointer-events-auto absolute right-3 top-3 z-30 flex items-center gap-2 rounded-lg border border-amber-400/60 bg-amber-950/90 px-3 py-1.5 text-xs font-medium text-amber-100 shadow-lg"
        >
          <span>
            {t(
              "3D view unavailable; switched to 2D.",
              "Trình duyệt không bật tăng tốc 3D, đang hiển thị chế độ 2D.",
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              webglRecoveryCountRef.current = 0;
              setWebglUnavailable(false);
              setWebglRecoveryEpoch((epoch) => epoch + 1);
            }}
            className="rounded border border-amber-300/50 bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold hover:bg-amber-500/30"
          >
            {t("Retry 3D", "Thử lại 3D")}
          </button>
        </div>
      )}
      <div
        ref={containerRef}
        data-no-translate
        onWheel={() => clearEdgeHover()}
        className={`absolute inset-0 z-10 overflow-hidden transition-opacity duration-200 ${
          engineReady ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
      <div
        ref={tourBoxRef}
        data-tour={engineReady ? "studio-services-graph" : undefined}
        className="pointer-events-none absolute"
      />
      <canvas
        key={webglRecoveryEpoch}
        ref={canvasRef}
        data-testid="studio-3d-webgl"
        data-studio-webgl-canvas
        data-studio-engine="three-webgl"
        data-studio-style={styleId}
        data-show-node-tags={String(showNodeTags)}
        data-show-edge-tags={String(showEdgeTags)}
        data-camera-yaw={String(Math.round(((((camera.yaw * 180) / Math.PI) % 360) + 360) % 360))}
        data-camera-pitch={String(Math.round((Math.max(THREE_PITCH_MIN, Math.min(THREE_PITCH_MAX, camera.pitch)) * 180) / Math.PI))}
        aria-label="Live 3D WebGL runtime topology"
        className={`block h-full w-full touch-none select-none ${
          isDragging ? "cursor-grabbing" : "cursor-default"
        }`}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (![0, 1, 2].includes(event.button)) return;
          event.preventDefault();
          clearEdgeHover();
          event.currentTarget.style.cursor = "grabbing";

          // Right mouse button = Orbit 3D camera 360°
          if (event.button === 2) {
            dragRef.current = {
              mode: "ORBIT",
              x: event.clientX,
              y: event.clientY,
              moved: false,
              pointerId: event.pointerId,
              lastSyncAt: performance.now(),
            };
            setIsDragging(true);
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
          }

          // Left mouse button on a 3D service block = Drag block smoothly across the 3D deck
          if (event.button === 0 && !event.shiftKey) {
            const hitService = raycastServiceAt(event.clientX, event.clientY);
            if (hitService) {
              const current = liveNodePosRef.current.get(hitService);
              const floor = raycastGroundWorld(event.clientX, event.clientY);
              if (current && floor) {
                dragRef.current = {
                  mode: "NODE",
                  serviceId: hitService,
                  x: event.clientX,
                  y: event.clientY,
                  grabOffsetX: current.wx - floor.wx,
                  grabOffsetZ: current.wz - floor.wz,
                  startWx: current.wx,
                  startWz: current.wz,
                  currentWx: current.wx,
                  currentWz: current.wz,
                  moved: false,
                  pointerId: event.pointerId,
                };
                setIsDragging(true);
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
              }
            }
          }

          // Left-drag on empty floor or Middle-drag = Pan camera along deck plane
          dragRef.current = {
            mode: "PAN",
            x: event.clientX,
            y: event.clientY,
            moved: false,
            pointerId: event.pointerId,
          };
          setIsDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) {
            const hit = raycastServiceAt(event.clientX, event.clientY);
            if (hit !== hoveredServiceRef.current) {
              hoveredServiceRef.current = hit;
            }
            if (hit) {
              clearEdgeHover();
              event.currentTarget.style.cursor = "grab";
              return;
            }
            const hitEdge = raycastEdgeAt(event.clientX, event.clientY);
            if (hitEdge) {
              showEdgeHoverAt(hitEdge, event.clientX, event.clientY);
              event.currentTarget.style.cursor = callbacksRef.current.onSelectEdge ? "pointer" : "default";
            } else {
              clearEdgeHover();
              event.currentTarget.style.cursor = "default";
            }
            return;
          }
          if (edgeHoverIdRef.current !== null) clearEdgeHover();
          if (drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.x;
          const dy = event.clientY - drag.y;
          drag.x = event.clientX;
          drag.y = event.clientY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;

          if (drag.mode === "ORBIT") {
            const nextYaw = targetCamRef.current.yaw - dx * 0.0085;
            const nextPitch = Math.max(
              THREE_PITCH_MIN,
              Math.min(THREE_PITCH_MAX, targetCamRef.current.pitch + dy * 0.006),
            );
            targetCamRef.current.yaw = nextYaw;
            targetCamRef.current.pitch = nextPitch;
          } else if (drag.mode === "NODE") {
            const floor = raycastGroundWorld(event.clientX, event.clientY);
            if (!floor) return;
            const nextWx = Math.max(-520, Math.min(520, floor.wx + drag.grabOffsetX));
            const nextWz = Math.max(-420, Math.min(420, floor.wz + drag.grabOffsetZ));
            drag.currentWx = nextWx;
            drag.currentWz = nextWz;
            pendingNodeDragRef.current = { serviceId: drag.serviceId, wx: nextWx, wz: nextWz };
          } else {
            const cosY = Math.cos(liveCamRef.current.yaw);
            const sinY = Math.sin(liveCamRef.current.yaw);
            const invZoom = 1 / Math.max(0.45, liveCamRef.current.zoom);
            const worldDx = (dx * cosY + dy * sinY) * invZoom;
            const worldDz = (-dx * sinY + dy * cosY) * invZoom;
            targetCamRef.current.panX = Math.max(-900, Math.min(900, targetCamRef.current.panX + worldDx));
            targetCamRef.current.panY = Math.max(-600, Math.min(600, targetCamRef.current.panY + worldDz));
          }
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          dragRef.current = null;
          setIsDragging(false);
          event.currentTarget.style.cursor = hoveredServiceRef.current ? "grab" : "default";
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          if (drag.mode === "ORBIT") {
            callbacksRef.current.onCameraChange({
              yaw: targetCamRef.current.yaw,
              pitch: targetCamRef.current.pitch,
            });
          } else if (drag.mode === "NODE") {
            const pendingDrag = pendingNodeDragRef.current;
            pendingNodeDragRef.current = null;
            if (pendingDrag && pendingDrag.serviceId === drag.serviceId) {
              updateLiveNodeAndEdges(pendingDrag.serviceId, pendingDrag.wx, pendingDrag.wz, {
                updateShadows: true,
              });
            } else if (drag.moved && rendererRef.current) {
              rendererRef.current.shadowMap.needsUpdate = true;
            }
            if (!drag.moved) {
              callbacksRef.current.onSelect(drag.serviceId);
            } else {
              const deltaWx = drag.currentWx - drag.startWx;
              const deltaWz = drag.currentWz - drag.startWz;
              if (Math.abs(deltaWx) >= 1 || Math.abs(deltaWz) >= 1) {
                callbacksRef.current.onMoveNode?.(drag.serviceId, deltaWx, deltaWz);
              }
            }
          } else {
            if (!drag.moved && event.button === 0) {
              const hitEdge = callbacksRef.current.onSelectEdge
                ? raycastEdgeAt(event.clientX, event.clientY)
                : null;
              if (hitEdge) {
                callbacksRef.current.onSelectEdge?.(hitEdge);
              } else {
                callbacksRef.current.onSelect("");
              }
            } else if (drag.moved) {
              callbacksRef.current.onPanChange({
                x: Math.round(targetCamRef.current.panX),
                y: Math.round(targetCamRef.current.panY),
              });
            }
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setIsDragging(false);
          clearEdgeHover();
        }}
        onPointerLeave={(event) => {
          clearEdgeHover();
          if (!dragRef.current && hoveredServiceRef.current !== null) {
            hoveredServiceRef.current = null;
            event.currentTarget.style.cursor = "default";
          }
        }}
        onDragOver={(event) => {
          if (busy) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          const hit = raycastServiceAt(event.clientX, event.clientY);
          if (hit !== dropHoverService) setDropHoverService(hit);
        }}
        onDragLeave={() => {
          setDropHoverService(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          const hit = raycastServiceAt(event.clientX, event.clientY) ?? dropHoverService;
          setDropHoverService(null);
          const toolId =
            event.dataTransfer.getData("application/x-mavis-studio-tool") ||
            event.dataTransfer.getData("text/plain");
          if (hit && toolId && callbacksRef.current.onDropTool) {
            callbacksRef.current.onDropTool(toolId, hit);
          }
        }}
      />
      <canvas
        ref={labelCanvasRef}
        data-studio-label-canvas
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      {edgeHover && hoveredEdge && hoveredEdgeEvidence && edgeTooltipPosition && (
        <StudioEdgeEvidenceTooltip
          evidence={hoveredEdgeEvidence}
          isLight={!STUDIO_STYLES[styleId].isDark}
          testId="studio-3d-edge-tooltip"
          onClose={clearEdgeHover}
          closeLabel={t("Close", "Đóng")}
          style={{
            position: "absolute",
            left: edgeTooltipPosition.left,
            top: edgeTooltipPosition.top,
          }}
        />
      )}
    </div>
    </>
  );
});
