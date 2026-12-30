"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale } from "@/lib/i18n/locale-context";
import { DiagramViewportToolbar } from "./diagram-viewport-toolbar";
import { FloatingSymbolLegend, type FloatingLegendEntry } from "./floating-symbol-legend";
import { Hand, Link2, MousePointer2, Redo2, RotateCcw, Trash2, Type, Undo2 } from "lucide-react";

function formatLocalizedScopeMeta(
  raw: string,
  t: (en: string, vi?: string) => string,
): string {
  const match = /(\d+)\s+shapes?.*?(\d+)\s+displayed\s+relationships?/i.exec(raw);
  if (match) {
    return t(
      `${match[1]} elements · ${match[2]} relationships`,
      `${match[1]} thành phần · ${match[2]} quan hệ`,
    );
  }
  return raw.replace(/^Semantic review required\s*·?\s*/i, "").trim();
}

function parseMetadataIds(raw: string | null, field: "underlyingNodeIds" | "underlyingEdgeIds"): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const list = parsed?.[field];
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

interface ParsedSvgNode {
  id: string;
  mavisId: string;
  canonicalId?: string | undefined;
  underlyingIds?: string[] | undefined;
  role: string;
  parent: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  startSize: number;
  dashed: boolean;
  isGroup: boolean;
  shape: "boundary" | "cylinder" | "channel" | "ellipse" | "rhombus" | "card";
}

interface ParsedSvgEdgeLabel {
  id: string;
  edgeId: string;
  canonicalId?: string | undefined;
  underlyingIds?: string[] | undefined;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ParsedSvgEdge {
  id: string;
  mavisId: string;
  canonicalId?: string | undefined;
  underlyingIds?: string[] | undefined;
  source: string;
  target: string;
  sourcePoint: { x: number; y: number } | null;
  targetPoint: { x: number; y: number } | null;
  label: string;
  dashed: boolean;
  relationType?: string;
  exitX: number | null;
  exitY: number | null;
  entryX: number | null;
  entryY: number | null;
  points: Array<{ x: number; y: number }>;
}

interface ParsedDiagram {
  title: string;
  scopeMeta: string;
  hasLegend: boolean;
  nodes: ParsedSvgNode[];
  edges: ParsedSvgEdge[];
  edgeLabels: ParsedSvgEdgeLabel[];
  resolvedById: Map<string, ParsedSvgNode>;
  vbX: number;
  vbY: number;
  vbW: number;
  vbH: number;
  viewBox: string;
  hasBoundary: boolean;
  hasDatabase: boolean;
  hasCache: boolean;
  hasChannel: boolean;
  hasDashedEdge: boolean;
}

export interface ScenarioSvgRelationship {
  id: string;
  from: string;
  to: string;
  label?: string | undefined;
}

export function getSvgNodePalette(
  role: string,
  shape: ParsedSvgNode["shape"],
  isDark: boolean,
) {
  if (shape === "boundary" || role === "boundary") {
    return isDark
      ? {
          fill: "rgba(15, 23, 42, 0.52)",
          stroke: "#334155",
          accent: "#38bdf8",
          headerFill: "rgba(30, 41, 59, 0.72)",
          title: "#e2e8f0",
          tag: "#94a3b8",
          sub: "#94a3b8",
        }
      : {
          fill: "rgba(241, 245, 249, 0.88)",
          stroke: "#94a3b8",
          accent: "#2563eb",
          headerFill: "#dce5f0",
          title: "#0f172a",
          tag: "#334155",
          sub: "#475569",
        };
  }
  if (role === "CACHE_DATABASE") {
    return isDark
      ? {
          fill: "#2c0b16",
          stroke: "#fb7185",
          accent: "#fda4af",
          headerFill: "#4c0519",
          title: "#ffe4e6",
          tag: "#fda4af",
          sub: "#cbd5e1",
        }
      : {
          fill: "#fff1f2",
          stroke: "#e11d48",
          accent: "#e11d48",
          headerFill: "#ffe4e6",
          title: "#881337",
          tag: "#be123c",
          sub: "#475569",
        };
  }
  if (shape === "cylinder" || role === "DATABASE" || role === "DATASTORE_GROUP") {
    return isDark
      ? {
          fill: "#072019",
          stroke: "#10b981",
          accent: "#34d399",
          headerFill: "#0b2e24",
          title: "#ecfdf5",
          tag: "#6ee7b7",
          sub: "#94a3b8",
        }
      : {
          fill: "#ecfdf5",
          stroke: "#059669",
          accent: "#059669",
          headerFill: "#a7f3d0",
          title: "#064e3b",
          tag: "#047857",
          sub: "#334155",
        };
  }
  if (
    shape === "channel" ||
    role === "MESSAGE_CHANNEL" ||
    role === "QUEUE_BROKER" ||
    role === "CHANNEL_GROUP"
  ) {
    return isDark
      ? {
          fill: "#1a112d",
          stroke: "#a855f7",
          accent: "#c084fc",
          headerFill: "#251842",
          title: "#f5f3ff",
          tag: "#d8b4fe",
          sub: "#94a3b8",
        }
      : {
          fill: "#f5f3ff",
          stroke: "#7c3aed",
          accent: "#7c3aed",
          headerFill: "#ddd6fe",
          title: "#2e1065",
          tag: "#6d28d9",
          sub: "#334155",
        };
  }
  if (
    role === "COMPONENT" ||
    role === "LOGICAL_COMPONENT" ||
    role === "CLASS_INTERFACE" ||
    role === "PACKAGE"
  ) {
    return isDark
      ? {
          fill: "#0c2126",
          stroke: "#14b8a6",
          accent: "#2dd4bf",
          headerFill: "#112f36",
          title: "#f0fdfa",
          tag: "#5eead4",
          sub: "#94a3b8",
        }
      : {
          fill: "#ffffff",
          stroke: "#0d9488",
          accent: "#0d9488",
          headerFill: "#ccfbf1",
          title: "#0f172a",
          tag: "#0f766e",
          sub: "#475569",
        };
  }
  if (role === "EXTERNAL_SYSTEM" || shape === "rhombus") {
    return isDark
      ? {
          fill: "#1c1917",
          stroke: "#78716c",
          accent: "#f59e0b",
          headerFill: "#292524",
          title: "#f5f5f4",
          tag: "#fcd34d",
          sub: "#a8a29e",
        }
      : {
          fill: "#fffbeb",
          stroke: "#d97706",
          accent: "#d97706",
          headerFill: "#fde68a",
          title: "#451a03",
          tag: "#b45309",
          sub: "#57534e",
        };
  }
  if (role === "PERSON") {
    return isDark
      ? {
          fill: "#17153b",
          stroke: "#818cf8",
          accent: "#a5b4fc",
          headerFill: "#1e1b4b",
          title: "#e0e7ff",
          tag: "#a5b4fc",
          sub: "#94a3b8",
        }
      : {
          fill: "#eef2ff",
          stroke: "#4f46e5",
          accent: "#4f46e5",
          headerFill: "#e0e7ff",
          title: "#1e1b4b",
          tag: "#4338ca",
          sub: "#475569",
        };
  }
  if (role === "SYSTEM" || role === "SOFTWARE_SYSTEM") {
    return isDark
      ? {
          fill: "#0c1f36",
          stroke: "#38bdf8",
          accent: "#38bdf8",
          headerFill: "#102b4a",
          title: "#f0f9ff",
          tag: "#7dd3fc",
          sub: "#94a3b8",
        }
      : {
          fill: "#ffffff",
          stroke: "#2563eb",
          accent: "#2563eb",
          headerFill: "#dbeafe",
          title: "#0f172a",
          tag: "#1d4ed8",
          sub: "#475569",
        };
  }
  return isDark
    ? {
        fill: "#0f1b30",
        stroke: "#3b82f6",
        accent: "#60a5fa",
        headerFill: "#142642",
        title: "#f1f5f9",
        tag: "#93c5fd",
        sub: "#94a3b8",
      }
    : {
        fill: "#ffffff",
        stroke: "#2563eb",
        accent: "#2563eb",
        headerFill: "#dbeafe",
        title: "#0f172a",
        tag: "#1d4ed8",
        sub: "#475569",
      };
}

function clipRectEdge(
  from: { x: number; y: number; width: number; height: number },
  towards: { x: number; y: number },
) {
  const cx = from.x + from.width / 2;
  const cy = from.y + from.height / 2;
  const dx = towards.x - cx;
  const dy = towards.y - cy;
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return { x: cx, y: cy };
  const scale = Math.min(
    Math.abs(dx) > 0.01 ? from.width / 2 / Math.abs(dx) : Infinity,
    Math.abs(dy) > 0.01 ? from.height / 2 / Math.abs(dy) : Infinity,
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function buildRoundedPolylinePath(pts: Array<{ x: number; y: number }>, radius = 6): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  if (pts.length === 2) return `M ${pts[0]!.x} ${pts[0]!.y} L ${pts[1]!.x} ${pts[1]!.y}`;
  const cmds = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 1) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }
    const p1x = curr.x - ((curr.x - prev.x) / d1) * r;
    const p1y = curr.y - ((curr.y - prev.y) / d1) * r;
    const p2x = curr.x + ((next.x - curr.x) / d2) * r;
    const p2y = curr.y + ((next.y - curr.y) / d2) * r;
    cmds.push(`L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`);
  }
  const last = pts[pts.length - 1]!;
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(" ");
}

function wrapSvgLines(lines: string[], maxChars: number, maxLines: number): string[] {
  const out: string[] = [];
  for (const rawLine of lines) {
    if (rawLine.length <= maxChars) {
      out.push(rawLine);
    } else {
      const words = rawLine.split(/\s+/);
      let acc = "";
      for (const word of words) {
        if (!acc) {
          acc = word.length > maxChars ? word.slice(0, Math.max(4, maxChars - 1)) + "…" : word;
        } else if (acc.length + 1 + word.length <= maxChars) {
          acc += " " + word;
        } else {
          out.push(acc);
          acc = word.length > maxChars ? word.slice(0, Math.max(4, maxChars - 1)) + "…" : word;
        }
        if (out.length >= maxLines) break;
      }
      if (acc && out.length < maxLines) out.push(acc);
    }
    if (out.length >= maxLines) break;
  }
  return out.slice(0, maxLines);
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function parseDiagramXml(xml: string): ParsedDiagram | null {
  if (!xml || typeof DOMParser === "undefined") return null;
  try {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    if (doc.querySelector("parsererror")) return null;

    const nodesById = new Map<string, ParsedSvgNode>();
    const edgeLabels: ParsedSvgEdgeLabel[] = [];
    const edges: ParsedSvgEdge[] = [];
    let title = "";
    let scopeMeta = "";
    let hasLegend = false;

    const getStyleProp = (style: string, key: string, fallback: string): string => {
      const m = new RegExp(`(?:^|;)${key}=([^;]+)`).exec(style);
      return m?.[1]?.trim() || fallback;
    };
    const getStyleNum = (style: string, key: string): number | null => {
      const raw = getStyleProp(style, key, "");
      if (!raw) return null;
      const parsedNum = Number(raw);
      return Number.isFinite(parsedNum) ? parsedNum : null;
    };

    const cleanLabel = (raw: string): string =>
      raw
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/div>|<\/p>|<\/li>|<hr[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&laquo;/gi, "«")
        .replace(/&raquo;/gi, "»")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#xa;/g, "\n")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 8)
        .join("\n");

    const allElements = Array.from(doc.querySelectorAll("mxCell"));
    for (const cell of allElements) {
      const parentObj =
        cell.parentElement &&
        ["object", "UserObject"].includes(cell.parentElement.tagName)
          ? cell.parentElement
          : null;
      const id = parentObj?.getAttribute("id") || cell.getAttribute("id") || "";
      if (!id || id === "0" || id === "1") continue;
      const style = cell.getAttribute("style") || "";
      const rawLabel =
        parentObj?.getAttribute("label") || cell.getAttribute("value") || "";
      const label = cleanLabel(rawLabel);
      const parent = cell.getAttribute("parent") || "1";
      const role = cell.getAttribute("mavisRole") || "";
      const mavisId = cell.getAttribute("mavisId") || "";

      if (id === "mavis_title") {
        title = label.split("\n")[0] ?? "";
        continue;
      }
      if (id === "mavis_scope") {
        scopeMeta = (label.split("\n")[0] ?? "").replace(/^mavis-[a-z0-9-]+\s*·\s*/i, "");
        continue;
      }
      if (id === "mavis_legend" || role === "legend") {
        hasLegend = true;
        continue;
      }

      if (cell.getAttribute("vertex") === "1") {
        const geo = cell.querySelector("mxGeometry");
        if (!geo) continue;
        const x = Number(geo.getAttribute("x") || 0);
        const y = Number(geo.getAttribute("y") || 0);
        const width = Math.max(24, Number(geo.getAttribute("width") || 160));
        const height = Math.max(20, Number(geo.getAttribute("height") || 72));

        if (role === "edge-label" || id.startsWith("label_")) {
          if (label) {
            edgeLabels.push({
              id,
              edgeId: cell.getAttribute("mavisEdgeId") || "",
              label,
              x,
              y,
              width,
              height,
            });
          }
          continue;
        }

        const fillColor = getStyleProp(style, "fillColor", "#f8fafc");
        const dashed = getStyleProp(style, "dashed", "0") === "1";
        const startSize = getStyleNum(style, "startSize") ?? 36;
        const isGroup =
          role === "boundary" ||
          style.includes("swimlane") ||
          style.includes("container=1") ||
          fillColor === "none";
        const shape: ParsedSvgNode["shape"] = isGroup
          ? "boundary"
          : role === "DATABASE" || style.includes("cylinder")
            ? "cylinder"
            : role === "MESSAGE_CHANNEL" ||
                role === "QUEUE_BROKER" ||
                style.includes("shape=process")
              ? "channel"
              : style.includes("ellipse")
                ? "ellipse"
                : style.includes("rhombus")
                  ? "rhombus"
                  : "card";

        const mavisProps = cell.getAttribute("mavisProperties") || "";
        const underlyingIds = parseMetadataIds(
          cell.getAttribute("mavisNodeMetadata"),
          "underlyingNodeIds",
        );
        const canonicalId =
          mavisId &&
          /^(?:projection:|view:|external:)/.test(mavisId) &&
          underlyingIds.length > 0
            ? underlyingIds[0]!
            : mavisId.replace(/^projection:/, "");
        const isCache =
          (role === "DATABASE" || role === "DATASTORE_GROUP") &&
          (mavisProps.includes('"CACHE"') || /\bredis\b/i.test(label));
        const resolvedRole = isCache ? "CACHE_DATABASE" : role;

        nodesById.set(id, {
          id,
          mavisId,
          canonicalId,
          underlyingIds,
          role: resolvedRole,
          parent,
          label,
          x,
          y,
          width,
          height,
          startSize,
          dashed,
          isGroup,
          shape,
        });
      } else if (cell.getAttribute("edge") === "1") {
        const source = cell.getAttribute("source") || "";
        const target = cell.getAttribute("target") || "";
        const relationType = cell.getAttribute("mavisRelationType") || "";
        const underlyingIds = parseMetadataIds(
          cell.getAttribute("mavisEdgeMetadata"),
          "underlyingEdgeIds",
        );
        const canonicalId = underlyingIds[0] ?? mavisId.replace(/^projection:/, "");
        const dashed = getStyleProp(style, "dashed", "0") === "1";
        const pts: Array<{ x: number; y: number }> = [];
        const arr = cell.querySelector('mxGeometry > Array[as="points"]');
        if (arr) {
          for (const pt of Array.from(arr.querySelectorAll("mxPoint"))) {
            const px = Number(pt.getAttribute("x"));
            const py = Number(pt.getAttribute("y"));
            if (Number.isFinite(px) && Number.isFinite(py)) {
              pts.push({ x: px, y: py });
            }
          }
        }
        const readPoint = (asAttr: string) => {
          const el = cell.querySelector(`mxGeometry > mxPoint[as="${asAttr}"]`);
          if (!el) return null;
          const px = Number(el.getAttribute("x"));
          const py = Number(el.getAttribute("y"));
          return Number.isFinite(px) && Number.isFinite(py) ? { x: px, y: py } : null;
        };
        edges.push({
          id,
          mavisId,
          canonicalId,
          underlyingIds,
          source,
          target,
          sourcePoint: readPoint("sourcePoint"),
          targetPoint: readPoint("targetPoint"),
          label,
          dashed,
          relationType,
          exitX: getStyleNum(style, "exitX"),
          exitY: getStyleNum(style, "exitY"),
          entryX: getStyleNum(style, "entryX"),
          entryY: getStyleNum(style, "entryY"),
          points: pts,
        });
      }
    }

    const edgeByAnyId = new Map<string, ParsedSvgEdge>();
    for (const edge of edges) {
      edgeByAnyId.set(edge.id, edge);
      if (edge.mavisId) edgeByAnyId.set(edge.mavisId, edge);
    }
    for (const lbl of edgeLabels) {
      const matchedEdge = edgeByAnyId.get(lbl.edgeId);
      if (matchedEdge) {
        lbl.canonicalId = matchedEdge.canonicalId;
        lbl.underlyingIds = matchedEdge.underlyingIds;
      } else if (lbl.edgeId) {
        lbl.canonicalId = lbl.edgeId.replace(/^projection:/, "");
      }
    }

    const absCoords = new Map<string, { x: number; y: number }>();
    const resolveAbs = (id: string, visited = new Set<string>()): { x: number; y: number } => {
      if (absCoords.has(id)) return absCoords.get(id)!;
      const n = nodesById.get(id);
      if (!n) return { x: 0, y: 0 };
      if (n.parent && n.parent !== "1" && nodesById.has(n.parent) && !visited.has(n.parent)) {
        visited.add(id);
        const p = resolveAbs(n.parent, visited);
        const res = { x: p.x + n.x, y: p.y + n.y };
        absCoords.set(id, res);
        return res;
      }
      const res = { x: n.x, y: n.y };
      absCoords.set(id, res);
      return res;
    };

    const resolvedNodes: ParsedSvgNode[] = [];
    for (const n of nodesById.values()) {
      const pos = resolveAbs(n.id);
      resolvedNodes.push({ ...n, x: pos.x, y: pos.y });
    }

    if (resolvedNodes.length === 0) return null;

    const resolvedById = new Map(resolvedNodes.map((n) => [n.id, n]));
    const validEdges = edges.filter(
      (e) =>
        (resolvedById.has(e.source) || Boolean(e.sourcePoint)) &&
        (resolvedById.has(e.target) || Boolean(e.targetPoint)),
    );

    const xCoords = [
      ...resolvedNodes.flatMap((n) => [n.x, n.x + n.width]),
      ...edgeLabels.flatMap((l) => [l.x, l.x + l.width]),
      ...validEdges.flatMap((e) => [
        ...e.points.map((p) => p.x),
        ...(e.sourcePoint ? [e.sourcePoint.x] : []),
        ...(e.targetPoint ? [e.targetPoint.x] : []),
      ]),
    ];
    const yCoords = [
      ...resolvedNodes.flatMap((n) => [n.y, n.y + n.height]),
      ...edgeLabels.flatMap((l) => [l.y, l.y + l.height]),
      ...validEdges.flatMap((e) => [
        ...e.points.map((p) => p.y),
        ...(e.sourcePoint ? [e.sourcePoint.y] : []),
        ...(e.targetPoint ? [e.targetPoint.y] : []),
      ]),
    ];

    const padX = 48;
    const padY = 40;
    const rawMinX = Math.min(...xCoords);
    const rawMaxX = Math.max(...xCoords);
    const rawMinY = Math.min(...yCoords);
    const rawMaxY = Math.max(...yCoords);
    const contentW = rawMaxX - rawMinX;
    const contentH = rawMaxY - rawMinY;
    const vbW = Math.max(520, contentW + padX * 2);
    const vbH = Math.max(240, contentH + padY * 2);
    const vbX = rawMinX - (vbW - contentW) / 2;
    const vbY = rawMinY - (vbH - contentH) / 2;

    return {
      title,
      scopeMeta,
      hasLegend,
      nodes: resolvedNodes.sort((a, b) => (a.isGroup === b.isGroup ? 0 : a.isGroup ? -1 : 1)),
      edges: validEdges,
      edgeLabels,
      resolvedById,
      vbX,
      vbY,
      vbW,
      vbH,
      viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
      hasBoundary: resolvedNodes.some((n) => n.shape === "boundary"),
      hasDatabase: resolvedNodes.some(
        (n) => n.shape === "cylinder" && n.role !== "CACHE_DATABASE",
      ),
      hasCache: resolvedNodes.some((n) => n.role === "CACHE_DATABASE"),
      hasChannel: resolvedNodes.some((n) => n.shape === "channel"),
      hasDashedEdge: validEdges.some((e) => e.dashed),
    };
  } catch {
    return null;
  }
}

function resolveEdgePoints(edge: ParsedSvgEdge, resolvedById: Map<string, ParsedSvgNode>) {
  const s = edge.source ? resolvedById.get(edge.source) : undefined;
  const t = edge.target ? resolvedById.get(edge.target) : undefined;
  const firstTarget =
    edge.points[0] ??
    edge.targetPoint ??
    (t ? { x: t.x + t.width / 2, y: t.y + t.height / 2 } : { x: 0, y: 0 });
  const lastSource =
    edge.points.at(-1) ??
    edge.sourcePoint ??
    (s ? { x: s.x + s.width / 2, y: s.y + s.height / 2 } : { x: 0, y: 0 });
  const startPt = edge.sourcePoint
    ? edge.sourcePoint
    : s
      ? edge.exitX !== null && edge.exitY !== null
        ? { x: s.x + s.width * edge.exitX, y: s.y + s.height * edge.exitY }
        : clipRectEdge(s, firstTarget)
      : lastSource;
  const endPt = edge.targetPoint
    ? edge.targetPoint
    : t
      ? edge.entryX !== null && edge.entryY !== null
        ? { x: t.x + t.width * edge.entryX, y: t.y + t.height * edge.entryY }
        : clipRectEdge(t, lastSource)
      : firstTarget;
  return [startPt, ...edge.points, endPt];
}

/**
 * Pure client-side SVG string generator (zero external iframe or draw.io service required).
 */
export function renderDiagramXmlToSvgString(xml: string, isDark = false): string | null {
  const parsed = parseDiagramXml(xml);
  if (!parsed) return null;
  const bg = isDark ? "#080d17" : "#e8eef5";
  const edgeStroke = isDark ? "#7c8fa8" : "#64748b";
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${parsed.viewBox}" width="${Math.round(parsed.vbW)}" height="${Math.round(parsed.vbH)}">`,
    `<defs><marker id="mavis-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="${edgeStroke}"/></marker></defs>`,
    `<rect x="${parsed.vbX}" y="${parsed.vbY}" width="${parsed.vbW}" height="${parsed.vbH}" fill="${bg}"/>`,
  ];

  for (const node of parsed.nodes.filter((n) => n.shape === "boundary")) {
    const c = getSvgNodePalette(node.role, "boundary", isDark);
    const titleLine = escapeXml(node.label.split("\n")[0] ?? "");
    parts.push(
      `<g data-cell-id="${escapeXml(node.id)}" transform="translate(${node.x},${node.y})"><rect width="${node.width}" height="${node.height}" rx="12" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.4"${node.dashed ? ' stroke-dasharray="6,4"' : ""}/><text x="14" y="20" font-family="system-ui,sans-serif" font-size="12" font-weight="600" fill="${c.title}">${titleLine}</text></g>`,
    );
  }
  for (const edge of parsed.edges) {
    const pts = resolveEdgePoints(edge, parsed.resolvedById);
    const d = buildRoundedPolylinePath(pts, 6);
    parts.push(
      `<path data-cell-id="${escapeXml(edge.id)}" d="${d}" fill="none" stroke="${edgeStroke}" stroke-width="1.65"${edge.dashed ? ' stroke-dasharray="6,4"' : ""} marker-end="url(#mavis-arrow)"/>`,
    );
  }
  for (const node of parsed.nodes.filter((n) => n.shape !== "boundary")) {
    const c = getSvgNodePalette(node.role, node.shape, isDark);
    const lines = wrapSvgLines(
      node.label.split("\n").filter(Boolean),
      Math.max(24, Math.floor((node.width - 28) / 6.4)),
      6,
    );
    const textY = node.height / 2 - ((lines.length - 1) * 16) / 2;
    const textEls = lines
      .map(
        (line, idx) =>
          `<text x="${node.width / 2}" y="${textY + idx * 16}" text-anchor="middle" dominant-baseline="middle" font-family="system-ui,sans-serif" font-size="${idx === 0 ? 13 : 10.5}" font-weight="${idx === 0 ? 700 : 500}" fill="${idx === 0 ? c.title : c.sub}">${escapeXml(line)}</text>`,
      )
      .join("");
    parts.push(
      `<g data-cell-id="${escapeXml(node.id)}" transform="translate(${node.x},${node.y})"><rect width="${node.width}" height="${node.height}" rx="10" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5"/>${textEls}</g>`,
    );
  }
  for (const lbl of parsed.edgeLabels) {
    const lines = lbl.label.split("\n").slice(0, 3);
    const pillH = Math.max(22, lines.length * 14 + 8);
    const pillY = lbl.y + (lbl.height - pillH) / 2;
    const textEls = lines
      .map(
        (line, idx) =>
          `<text x="${lbl.x + lbl.width / 2}" y="${pillY + pillH / 2 - ((lines.length - 1) * 13) / 2 + idx * 13}" text-anchor="middle" dominant-baseline="middle" font-family="system-ui,sans-serif" font-size="10.5" fill="${isDark ? "#cbd5e1" : "#334155"}">${escapeXml(line)}</text>`,
      )
      .join("");
    parts.push(
      `<g><rect x="${lbl.x}" y="${pillY}" width="${lbl.width}" height="${pillH}" rx="6" fill="${isDark ? "#0f172a" : "#ffffff"}" stroke="${isDark ? "#334155" : "#cbd5e1"}"/>${textEls}</g>`,
    );
  }
  parts.push("</svg>");
  return parts.join("");
}

export interface DiagramFocusFilter {
  active: boolean;
  focusNodeIds: ReadonlySet<string>;
  focusEdgeIds: ReadonlySet<string>;
}

import { matchSvgNodeImpact, type ImpactHighlight } from "@/lib/architecture/reverse-bfs";

export { matchSvgNodeImpact, type ImpactHighlight };

export function isSvgNodeFocused(
  node: Pick<ParsedSvgNode, "id" | "mavisId" | "canonicalId" | "underlyingIds" | "shape">,
  filter?: DiagramFocusFilter | undefined,
): boolean {
  if (!filter?.active || filter.focusNodeIds.size === 0) return true;
  if (node.shape === "boundary") return true;
  const candidates = [
    node.canonicalId,
    node.mavisId,
    node.id,
    ...(node.underlyingIds ?? []),
  ].filter((v): v is string => Boolean(v));
  return candidates.some((id) => filter.focusNodeIds.has(id));
}

export function isSvgEdgeFocused(
  edge:
    | Pick<ParsedSvgEdge, "id" | "mavisId" | "canonicalId" | "underlyingIds" | "source" | "target">
    | undefined,
  filter?: DiagramFocusFilter | undefined,
  nodesById?: ReadonlyMap<string, ParsedSvgNode>,
): boolean {
  if (!filter?.active) return true;
  if (!edge) return true;
  if (filter.focusEdgeIds.size === 0 && filter.focusNodeIds.size === 0) return true;
  const candidates = [
    edge.canonicalId,
    edge.mavisId,
    edge.id,
    edge.mavisId.replace(/^(?:projection:|view:|ctx-edge:)/, ""),
    ...(edge.underlyingIds ?? []),
  ].filter((v): v is string => Boolean(v));
  if (candidates.some((id) => filter.focusEdgeIds.has(id))) {
    return true;
  }
  if (nodesById && filter.focusNodeIds.size > 0) {
    const srcNode = nodesById.get(edge.source);
    const dstNode = nodesById.get(edge.target);
    if (
      srcNode &&
      dstNode &&
      isSvgNodeFocused(srcNode, filter) &&
      isSvgNodeFocused(dstNode, filter)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure Native React SVG Architecture Diagram Viewer — zero Draw.io iframe, zero external embeds.
 * Adapts live to Dark/Light theme and renders distinct C4 & UML shapes with ELK port-anchored routes.
 */
export function ArchitectureSvgViewer({
  xml,
  selectedId,
  onSelect,
  onDoubleClickNode,
  scenarioEditing = false,
  onScenarioConnectionCreate,
  scenarioRelationships = [],
  scenarioLayout = {},
  onScenarioNodeMove,
  editable = false,
  onRelationshipCreate,
  onRelationshipDelete,
  onRelationshipReverse,
  onRelationshipLabelChange,
  onRelationshipRouteChange,
  onRelationshipReconnect,
  onRelationshipUndo,
  onRelationshipRedo,
  canRelationshipUndo = false,
  canRelationshipRedo = false,
  relationshipRoutes = {},
  focusFilter,
  impactHighlight,
}: {
  xml: string;
  selectedId?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onDoubleClickNode?: ((id: string) => void) | undefined;
  /** Lets the teaching layer draw relationships without changing analysed nodes or edges. */
  scenarioEditing?: boolean;
  onScenarioConnectionCreate?: ((fromId: string, toId: string) => void) | undefined;
  scenarioRelationships?: ReadonlyArray<ScenarioSvgRelationship>;
  scenarioLayout?: Readonly<Record<string, { x: number; y: number }>> | undefined;
  onScenarioNodeMove?: ((nodeId: string, position: { x: number; y: number }) => void) | undefined;
  editable?: boolean;
  onRelationshipCreate?: ((fromId: string, toId: string) => string | void) | undefined;
  onRelationshipDelete?: ((id: string) => void) | undefined;
  onRelationshipReverse?: ((id: string) => void) | undefined;
  onRelationshipLabelChange?: ((id: string, label: string) => void) | undefined;
  onRelationshipRouteChange?: ((id: string, route: Array<{ x: number; y: number }>) => void) | undefined;
  onRelationshipReconnect?: ((id: string, fromId: string, toId: string) => void) | undefined;
  onRelationshipUndo?: (() => void) | undefined;
  onRelationshipRedo?: (() => void) | undefined;
  canRelationshipUndo?: boolean;
  canRelationshipRedo?: boolean;
  relationshipRoutes?: Readonly<Record<string, ReadonlyArray<{ x: number; y: number }>>>;
  focusFilter?: DiagramFocusFilter | undefined;
  impactHighlight?: ImpactHighlight | null | undefined;
}) {
  const localeCtx = useLocale();
  const t = localeCtx.t;
  const uid = useId().replace(/:/g, "");
  const arrowId = `mavis-arrow-${uid}`;
  const arrowActiveId = `mavis-arrow-active-${uid}`;
  const arrowImpactId = `mavis-arrow-impact-${uid}`;
  const shadowId = `mavis-shadow-${uid}`;
  const impactGlowId = `mavis-impact-glow-${uid}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ zoom: number; pan: { x: number; y: number } }>({
    zoom: 1,
    pan: { x: 0, y: 0 },
  });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [isOverlayFullscreen, setIsOverlayFullscreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0, originX: 0, originY: 0, moved: false });
  const suppressClickRef = useRef(false);
  const [scenarioDrag, setScenarioDrag] = useState<{
    sourceId: string;
    start: { x: number; y: number };
    current: { x: number; y: number };
  } | null>(null);
  const [scenarioHoverId, setScenarioHoverId] = useState<string | null>(null);
  const [editTool, setEditTool] = useState<"select" | "pan" | "connect" | "label">("select");
  const [draftWire, setDraftWire] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
    sourceId: string | undefined;
    targetId: string | undefined;
    activeEndpoint: "start" | "end";
  } | null>(null);
  const [labelEditor, setLabelEditor] = useState<{ id: string; value: string; x: number; y: number } | null>(null);
  const labelCancelRef = useRef(false);
  const [draftRoutes, setDraftRoutes] = useState<Record<string, Array<{ x: number; y: number }>>>({});
  const [routeDrag, setRouteDrag] = useState<{ id: string; index: number; pointerId: number } | null>(null);
  const [reconnectDrag, setReconnectDrag] = useState<{ id: string; endpoint: "from" | "to" } | null>(null);
  const [scenarioNodeDrag, setScenarioNodeDrag] = useState<{
    id: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [draftLayout, setDraftLayout] = useState<Record<string, { x: number; y: number }>>(
    () => ({ ...scenarioLayout }),
  );
  useEffect(() => setDraftLayout({ ...scenarioLayout }), [scenarioLayout]);
  const [isDark, setIsDark] = useState(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  const parsed = useMemo(() => parseDiagramXml(xml), [xml]);
  const selectedParsedEdge = useMemo(
    () =>
      parsed?.edges.find(
        (edge) =>
          edge.id === selectedId ||
          edge.mavisId === selectedId ||
          edge.canonicalId === selectedId ||
          edge.underlyingIds?.includes(selectedId ?? ""),
      ),
    [parsed, selectedId],
  );

  const effectiveFocusFilter = useMemo<DiagramFocusFilter | undefined>(() => {
    if (!focusFilter?.active || !parsed) return focusFilter;
    if (focusFilter.focusNodeIds.size === 0) return focusFilter;
    const nonBoundary = parsed.nodes.filter((n) => n.shape !== "boundary");
    if (nonBoundary.length === 0) return focusFilter;
    const anyMatch = nonBoundary.some((n) => isSvgNodeFocused(n, focusFilter));
    return anyMatch ? focusFilter : undefined;
  }, [focusFilter, parsed]);

  const hasImpactHighlight = useMemo(
    () =>
      Boolean(
        impactHighlight &&
          parsed &&
          parsed.nodes.some(
            (n) => n.shape !== "boundary" && matchSvgNodeImpact(n, impactHighlight) !== null,
          ),
      ),
    [impactHighlight, parsed],
  );

  const fitToView = useCallback(() => {
    if (!parsed) return;
    const viewport = viewportRef.current;
    if (!viewport || viewport.clientWidth <= 0 || viewport.clientHeight <= 0) {
      setView({ zoom: 1, pan: { x: 0, y: 0 } });
      return;
    }
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const availW = Math.max(120, vw - 48);
    const availH = Math.max(120, vh - 48);
    const fitScale = Math.max(
      0.15,
      Math.min(2.2, Math.min(availW / Math.max(1, parsed.vbW), availH / Math.max(1, parsed.vbH))),
    );
    const roundedZoom = Math.round(fitScale * 1000) / 1000;
    const panX = Math.round((vw - parsed.vbW * roundedZoom) / 2);
    const panY = Math.round((vh - parsed.vbH * roundedZoom) / 2);
    setView({ zoom: roundedZoom, pan: { x: panX, y: panY } });
  }, [parsed]);

  const zoomAtPoint = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const viewport = viewportRef.current;
      const cur = viewRef.current;
      const nextZoom = Math.max(
        0.15,
        Math.min(4, Math.round(cur.zoom * factor * 1000) / 1000),
      );
      if (nextZoom === cur.zoom) return;
      if (!viewport) {
        setView({ zoom: nextZoom, pan: cur.pan });
        return;
      }
      const rect = viewport.getBoundingClientRect();
      const anchorX = clientX != null ? clientX - rect.left : viewport.clientWidth / 2;
      const anchorY = clientY != null ? clientY - rect.top : viewport.clientHeight / 2;
      const scaleRatio = nextZoom / Math.max(0.001, cur.zoom);
      const nextX = Math.round(anchorX - (anchorX - cur.pan.x) * scaleRatio);
      const nextY = Math.round(anchorY - (anchorY - cur.pan.y) * scaleRatio);
      setView({ zoom: nextZoom, pan: { x: nextX, y: nextY } });
    },
    [],
  );

  useEffect(() => {
    const id = requestAnimationFrame(() => fitToView());
    return () => cancelAnimationFrame(id);
  }, [fitToView, isOverlayFullscreen]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitToView());
    });
    observer.observe(viewport);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [fitToView]);

  useEffect(() => {
    if (!isOverlayFullscreen || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setIsOverlayFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOverlayFullscreen]);

  useEffect(() => {
    if (!editable || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) return;
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && key === "z") {
        event.preventDefault();
        if (event.shiftKey) onRelationshipRedo?.();
        else onRelationshipUndo?.();
        return;
      }
      if (modifier && key === "y") {
        event.preventDefault();
        onRelationshipRedo?.();
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && !labelEditor && selectedParsedEdge) {
        event.preventDefault();
        const id = selectedParsedEdge.canonicalId || selectedParsedEdge.mavisId || selectedParsedEdge.id;
        onRelationshipDelete?.(id);
        onSelect?.("");
        return;
      }
      if (modifier || labelEditor) return;
      const nextTool = ({ v: "select", h: "pan", c: "connect", l: "label" } as const)[key as "v" | "h" | "c" | "l"];
      if (nextTool) {
        event.preventDefault();
        setEditTool(nextTool);
        setDraftWire(null);
        if (nextTool === "connect") onSelect?.("");
        return;
      }
      if (key === "r" && selectedParsedEdge) {
        event.preventDefault();
        onRelationshipReverse?.(selectedParsedEdge.canonicalId || selectedParsedEdge.mavisId || selectedParsedEdge.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable, labelEditor, onRelationshipDelete, onRelationshipRedo, onRelationshipReverse, onRelationshipUndo, onSelect, selectedParsedEdge]);

  useEffect(() => {
    if (!editable || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (labelEditor) {
        labelCancelRef.current = true;
        setLabelEditor(null);
        return;
      }
      if (draftWire || reconnectDrag || routeDrag || editTool !== "select") {
        event.preventDefault();
        event.stopPropagation();
        setDraftWire(null);
        setReconnectDrag(null);
        setRouteDrag(null);
        setEditTool("select");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [draftWire, editable, labelEditor, reconnectDrag, routeDrag]);
  useEffect(() => setDraftRoutes({}), [xml]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomAtPoint(event.deltaY > 0 ? 1 / 1.15 : 1.15, event.clientX, event.clientY);
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [parsed, zoomAtPoint]);

  const toggleFullscreen = useCallback(() => {
    setIsOverlayFullscreen((prev) => !prev);
  }, []);

  const svgPointFromClient = useCallback((clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const current = viewRef.current;
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - current.pan.x) / current.zoom,
      y: (clientY - rect.top - current.pan.y) / current.zoom,
    };
  }, []);
  const beginLabelEdit = useCallback((id: string, value: string, x: number, y: number) => {
    labelCancelRef.current = false;
    setLabelEditor({ id, value, x, y });
  }, []);
  const resolveScenarioNode = useCallback(
    (id: string) =>
      parsed?.nodes.find(
        (node) => node.id === id || node.mavisId === id || node.canonicalId === id || node.underlyingIds?.includes(id),
      ),
    [parsed],
  );
  const effectivePosition = useCallback(
    (node: ParsedSvgNode) =>
      draftLayout[node.id] ??
      draftLayout[node.mavisId ?? ""] ??
      draftLayout[node.canonicalId ?? ""] ??
      { x: node.x, y: node.y },
    [draftLayout],
  );
  const nodeCenter = useCallback(
    (node: ParsedSvgNode) => {
      const position = effectivePosition(node);
      return { x: position.x + node.width / 2, y: position.y + node.height / 2 };
    },
    [effectivePosition],
  );
  const resolveNodeAtClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (!parsed) return undefined;
      const point = svgPointFromClient(clientX, clientY);
      const node = [...parsed.nodes].reverse().find((item) => {
        if (item.shape === "boundary") return false;
        const position = effectivePosition(item);
        return (
          point.x >= position.x &&
          point.x <= position.x + item.width &&
          point.y >= position.y &&
          point.y <= position.y + item.height
        );
      });
      if (!node) return undefined;
      return node && { id: node.canonicalId || node.mavisId || node.id, node };
    },
    [effectivePosition, parsed, svgPointFromClient],
  );
  const finishDraftWireEndpoint = useCallback(
    (wire: NonNullable<typeof draftWire>, clientX: number, clientY: number) => {
      const point = svgPointFromClient(clientX, clientY);
      const attached = resolveNodeAtClientPoint(clientX, clientY);
      const next = { ...wire };
      if (wire.activeEndpoint === "start") {
        next.start = attached ? nodeCenter(attached.node) : point;
        next.sourceId = attached?.id;
      } else {
        next.end = attached ? nodeCenter(attached.node) : point;
        next.targetId = attached?.id;
      }
      if (next.sourceId && next.targetId && next.sourceId !== next.targetId) {
        const createdId = onRelationshipCreate?.(next.sourceId, next.targetId);
        if (createdId) onSelect?.(createdId);
        setDraftWire(null);
        return;
      }
      setDraftWire({ ...next, activeEndpoint: wire.activeEndpoint === "start" ? "end" : "start" });
    },
    [nodeCenter, onRelationshipCreate, onSelect, resolveNodeAtClientPoint, svgPointFromClient],
  );
  const adjustedEdgePoints = useCallback(
    (edge: ParsedSvgEdge) => {
      const route = draftRoutes[edge.mavisId] ?? draftRoutes[edge.canonicalId ?? ""] ?? draftRoutes[edge.id] ?? relationshipRoutes[edge.mavisId] ?? relationshipRoutes[edge.canonicalId ?? ""] ?? relationshipRoutes[edge.id];
      if (route && route.length >= 2) return route.map((point) => ({ x: point.x, y: point.y }));
      const points = resolveEdgePoints(edge, parsed?.resolvedById ?? new Map());
      if (!parsed) return points;
      const source = parsed.resolvedById.get(edge.source);
      const target = parsed.resolvedById.get(edge.target);
      if (!source || !target || points.length === 0) return points;
      const sourcePos = effectivePosition(source);
      const targetPos = effectivePosition(target);
      const sourceDelta = { x: sourcePos.x - source.x, y: sourcePos.y - source.y };
      const targetDelta = { x: targetPos.x - target.x, y: targetPos.y - target.y };
      return points.map((point, index) => {
        if (index === 0) return { x: point.x + sourceDelta.x, y: point.y + sourceDelta.y };
        if (index === points.length - 1)
          return { x: point.x + targetDelta.x, y: point.y + targetDelta.y };
        return point;
      });
    },
    [draftRoutes, effectivePosition, parsed, relationshipRoutes],
  );

  const edgeStrokeDefault = isDark ? "#7c8fa8" : "#475569";
  const legendEntries = useMemo<FloatingLegendEntry[]>(() => {
    if (!parsed) return [];
    const palette = (role: string, shape: ParsedSvgNode["shape"]) => getSvgNodePalette(role, shape, isDark);
    const entries: FloatingLegendEntry[] = [];
    if (parsed.hasBoundary) {
      const c = palette("boundary", "boundary");
      entries.push({ id: "boundary", label: t("System Boundary", "Ranh giới hệ thống"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><rect x="2" y="3" width="24" height="14" rx="2" fill={c.fill} stroke={c.stroke} strokeDasharray="3 2" /></svg> });
    }
    const system = palette("SYSTEM", "card");
    entries.push({ id: "system", label: t("Service / System", "Dịch vụ / Hệ thống"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><rect x="2" y="3" width="24" height="14" rx="2" fill={system.fill} stroke={system.stroke} /></svg> });
    if (parsed.hasDatabase) {
      const c = palette("DATABASE", "cylinder");
      entries.push({ id: "database", label: t("Database", "Cơ sở dữ liệu"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><path d="M3 5c0-2 22-2 22 0v10c0 2-22 2-22 0Z" fill={c.fill} stroke={c.stroke} /><ellipse cx="14" cy="5" rx="11" ry="3" fill={c.headerFill} stroke={c.stroke} /></svg> });
    }
    if (parsed.hasCache) {
      const c = palette("CACHE_DATABASE", "cylinder");
      entries.push({ id: "cache", label: t("Cache", "Bộ nhớ đệm"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><path d="M3 5c0-2 22-2 22 0v10c0 2-22 2-22 0Z" fill={c.fill} stroke={c.stroke} /><ellipse cx="14" cy="5" rx="11" ry="3" fill={c.headerFill} stroke={c.stroke} /></svg> });
    }
    if (parsed.hasChannel) {
      const c = palette("MESSAGE_CHANNEL", "channel");
      entries.push({ id: "channel", label: t("Message Channel", "Kênh sự kiện / Hàng đợi"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><rect x="3" y="3" width="22" height="14" rx="2" fill={c.fill} stroke={c.stroke} /></svg> });
    }
    if (parsed.edges.length > 0) {
      entries.push({ id: "source-call", label: t("Source call", "Lệnh gọi mã nguồn"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><path d="M2 10h21" stroke={edgeStrokeDefault} strokeWidth="1.5" /><path d="m19 6 5 4-5 4" fill="none" stroke={edgeStrokeDefault} strokeWidth="1.5" /></svg> });
    }
    if (parsed.hasDashedEdge) {
      entries.push({ id: "config-call", label: t("Compose / Config", "Cấu hình / Compose"), preview: <svg width="28" height="20" viewBox="0 0 28 20"><path d="M2 10h21" stroke={edgeStrokeDefault} strokeWidth="1.5" strokeDasharray="4 3" /><path d="m19 6 5 4-5 4" fill="none" stroke={edgeStrokeDefault} strokeWidth="1.5" /></svg> });
    }
    return entries;
  }, [edgeStrokeDefault, isDark, parsed, t]);

  if (!parsed) {
    const hasXml = Boolean(xml?.trim());
    return (
      <div className="flex h-[320px] items-center justify-center bg-muted/15 p-6 text-sm text-muted-foreground">
        {hasXml
          ? t(
              "No elements in this diagram scope.",
              "Không có thành phần nào trong phạm vi sơ đồ này.",
            )
          : t("Preparing architecture diagram…", "Đang dựng sơ đồ kiến trúc…")}
      </div>
    );
  }

  const isFullscreen = isOverlayFullscreen;
  const edgeStrokeSelected = isDark ? "#38bdf8" : "#2563eb";
  const dotColor = isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(100, 116, 139, 0.28)";
  const cleanScopeMeta = parsed.scopeMeta ? formatLocalizedScopeMeta(parsed.scopeMeta, t) : "";

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? "fixed inset-0 z-[120] flex h-screen w-screen flex-col overflow-hidden bg-background"
          : "relative flex h-full min-h-[360px] min-w-0 flex-col overflow-hidden bg-transparent"
      }
    >
      {/* Drafting Canvas with Pan & Center/Cursor Zoom */}
      <div
        ref={viewportRef}
        onDoubleClick={(event) => {
          if (event.target instanceof Element && event.target.closest("[data-svg-node], [data-svg-edge]")) return;
          fitToView();
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if (editable && editTool === "connect") {
            const target = event.target instanceof Element ? event.target : null;
            if (!target?.closest("[data-svg-node], [data-svg-edge]")) {
              event.preventDefault();
              event.stopPropagation();
              const point = svgPointFromClient(event.clientX, event.clientY);
              setDraftWire({ start: point, end: point, sourceId: undefined, targetId: undefined, activeEndpoint: "end" });
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }
            return;
          }
          if (editable && editTool !== "pan") return;
          dragRef.current = {
            active: true,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: view.pan.x,
            originY: view.pan.y,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const d = dragRef.current;
          if (!d.active || d.pointerId !== event.pointerId) return;
          const dx = event.clientX - d.startX;
          const dy = event.clientY - d.startY;
          if (!d.moved && Math.hypot(dx, dy) > 5) {
            d.moved = true;
            setIsDragging(true);
            suppressClickRef.current = true;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }
          if (d.moved) {
            setView((prev) => ({
              ...prev,
              pan: { x: Math.round(d.originX + dx), y: Math.round(d.originY + dy) },
            }));
          }
        }}
        onPointerUp={(event) => {
          if (dragRef.current.pointerId === event.pointerId && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture?.(event.pointerId);
          }
          dragRef.current.active = false;
          setIsDragging(false);
          if (draftWire) finishDraftWireEndpoint(draftWire, event.clientX, event.clientY);
          if (reconnectDrag) setReconnectDrag(null);
        }}
        onPointerCancel={(event) => {
          if (dragRef.current.pointerId === event.pointerId && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture?.(event.pointerId);
          }
          dragRef.current.active = false;
          setIsDragging(false);
          setDraftWire(null);
          suppressClickRef.current = false;
        }}
        onClickCapture={(event) => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            event.stopPropagation();
          }
        }}
        onClick={(event) => {
          if (!editable) return;
          const target = event.target instanceof Element ? event.target : null;
          if (target?.closest("button, input, [data-svg-node], [data-svg-edge]")) return;
          onSelect?.("");
        }}
        className={`relative min-h-[360px] w-full flex-1 overflow-hidden ${isDragging ? "cursor-grabbing" : editable && editTool !== "pan" ? "cursor-default" : "cursor-grab"}`}
        style={{
          backgroundColor: isDark ? "#080d17" : "#FAFBFC",
          backgroundImage: `radial-gradient(${dotColor} 1px, transparent 1px)`,
          backgroundSize: "18px 18px",
        }}
      >
        {editable && (
          <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-border/70 bg-background/95 p-1.5 shadow-lg backdrop-blur" aria-label="Relationship editing toolbar">
            {([
              ["select", MousePointer2, "Select"],
              ["pan", Hand, "Pan"],
              ["connect", Link2, "Connect"],
              ["label", Type, "Label"],
            ] as const).map(([tool, Icon, label]) => (
              <button
                key={tool}
                type="button"
                className={`inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium ${editTool === tool ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                onClick={() => {
                  setEditTool(tool);
                  setDraftWire(null);
                  setLabelEditor(null);
                  if (tool === "connect") onSelect?.("");
                }}
                aria-pressed={editTool === tool}
                aria-keyshortcuts={tool === "select" ? "V" : tool === "pan" ? "H" : tool === "connect" ? "C" : "L"}
                title={`${label} (${tool === "select" ? "V" : tool === "pan" ? "H" : tool === "connect" ? "C" : "L"})`}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
            <span className="mx-0.5 h-5 w-px bg-border" />
            <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40" disabled={!selectedParsedEdge} onClick={() => selectedParsedEdge && onRelationshipReverse?.(selectedParsedEdge.canonicalId || selectedParsedEdge.mavisId || selectedParsedEdge.id)} aria-keyshortcuts="R" title="Reverse (R)">
              <RotateCcw className="size-3.5" aria-hidden="true" /> Reverse
            </button>
            <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40" disabled={!selectedParsedEdge} onClick={() => { if (!selectedParsedEdge) return; onRelationshipDelete?.(selectedParsedEdge.canonicalId || selectedParsedEdge.mavisId || selectedParsedEdge.id); onSelect?.(""); }} aria-keyshortcuts="Delete" title="Delete (Delete)">
              <Trash2 className="size-3.5" aria-hidden="true" /> Delete
            </button>
            <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40" disabled={!canRelationshipUndo} onClick={onRelationshipUndo} aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" title="Undo (Ctrl/Cmd+Z)">
              <Undo2 className="size-3.5" aria-hidden="true" />
            </button>
            <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40" disabled={!canRelationshipRedo} onClick={onRelationshipRedo} aria-label="Redo" aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Y Meta+Shift+Z" title="Redo (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z)">
              <Redo2 className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="absolute bottom-6 left-1/2 z-10 max-w-[calc(100%-3rem)] -translate-x-1/2 rounded-lg border border-border/70 bg-background/90 px-3 py-1.5 text-center text-xs shadow-sm backdrop-blur">
          {parsed.title && <span className="font-semibold text-foreground">{parsed.title}</span>}
          {cleanScopeMeta && <span className="ml-2 text-muted-foreground">{cleanScopeMeta}</span>}
        </div>
        <div className="absolute bottom-6 right-6 z-10 rounded-xl border border-border/70 bg-background/90 p-1.5 shadow-sm backdrop-blur">
          <DiagramViewportToolbar
            onZoomIn={() => zoomAtPoint(1.2)}
            onZoomOut={() => zoomAtPoint(1 / 1.2)}
            onFit={fitToView}
            onToggleFullscreen={() => void toggleFullscreen()}
            fullscreen={isFullscreen}
          />
        </div>
        <svg
          width={parsed.vbW}
          height={parsed.vbH}
          viewBox={parsed.viewBox}
          preserveAspectRatio="xMidYMid meet"
          className={`block shrink-0 select-none ${isDragging ? "transition-none" : ""}`}
          style={{
            width: `${parsed.vbW}px`,
            height: `${parsed.vbH}px`,
            transform: `translate3d(${view.pan.x}px, ${view.pan.y}px, 0) scale(${view.zoom})`,
            transformOrigin: "0 0",
          }}
          role="img"
          aria-label="Architecture diagram SVG preview"
          data-no-translate="true"
          onPointerMove={(event) => {
            if (draftWire) {
              event.stopPropagation();
              const point = svgPointFromClient(event.clientX, event.clientY);
              setDraftWire((current) => {
                if (!current) return current;
                return current.activeEndpoint === "start"
                  ? { ...current, start: point }
                  : { ...current, end: point };
              });
              return;
            }
            if (routeDrag) {
              event.stopPropagation();
              const point = svgPointFromClient(event.clientX, event.clientY);
              setDraftRoutes((current) => {
                const route = current[routeDrag.id];
                if (!route) return current;
                const next = route.map((item, index) => index === routeDrag.index ? point : item);
                return { ...current, [routeDrag.id]: next };
              });
              return;
            }
            if (scenarioNodeDrag) {
              event.stopPropagation();
              const point = svgPointFromClient(event.clientX, event.clientY);
              setDraftLayout((current) => ({
                ...current,
                [scenarioNodeDrag.id]: {
                  x: point.x - scenarioNodeDrag.offsetX,
                  y: point.y - scenarioNodeDrag.offsetY,
                },
              }));
              return;
            }
            if (!scenarioDrag) return;
            event.stopPropagation();
            setScenarioDrag((current) =>
              current ? { ...current, current: svgPointFromClient(event.clientX, event.clientY) } : null,
            );
          }}
        onPointerUp={(event) => {
          if (routeDrag) {
            event.stopPropagation();
            const route = draftRoutes[routeDrag.id];
            if (route) onRelationshipRouteChange?.(routeDrag.id, route);
            setRouteDrag(null);
            return;
          }
          if (draftWire) {
            event.stopPropagation();
            finishDraftWireEndpoint(draftWire, event.clientX, event.clientY);
            return;
          }
          if (reconnectDrag) {
            event.stopPropagation();
            setReconnectDrag(null);
            return;
          }
          if (scenarioNodeDrag) {
            event.stopPropagation();
            const position = draftLayout[scenarioNodeDrag.id];
            if (position) onScenarioNodeMove?.(scenarioNodeDrag.id, position);
            setScenarioNodeDrag(null);
            return;
          }
          if (!scenarioDrag) return;
            event.stopPropagation();
            setScenarioDrag(null);
          }}
        >
            <defs>
              <marker
                id={arrowId}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill={edgeStrokeDefault} />
              </marker>
              <marker
                id={arrowActiveId}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill={edgeStrokeSelected} />
              </marker>
              <marker
                id={arrowImpactId}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="#dc2626" />
              </marker>
              <filter id={shadowId} x="-8%" y="-10%" width="116%" height="126%">
                <feDropShadow
                  dx="0"
                  dy="4"
                  stdDeviation="5"
                  floodColor={isDark ? "#000000" : "#0f172a"}
                  floodOpacity={isDark ? 0.42 : 0.08}
                />
              </filter>
              <filter id={impactGlowId} x="-12%" y="-12%" width="124%" height="124%">
                <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#dc2626" floodOpacity="0.35" />
              </filter>
            </defs>

            {editable && draftWire && (
              <g data-draft-wire pointerEvents="visiblePainted">
                <path
                  d={`M ${draftWire.start.x} ${draftWire.start.y} L ${draftWire.end.x} ${draftWire.end.y}`}
                  fill="none"
                  stroke={edgeStrokeSelected}
                  strokeWidth={2.4}
                  strokeDasharray="7 4"
                  markerEnd={`url(#${arrowActiveId})`}
                />
                <circle
                  cx={draftWire.start.x}
                  cy={draftWire.start.y}
                  r={7}
                  fill={isDark ? "#0f172a" : "#ffffff"}
                  stroke={edgeStrokeSelected}
                  strokeWidth={2}
                  className="cursor-crosshair"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDraftWire((current) => current ? { ...current, activeEndpoint: "start" } : current);
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                  }}
                />
                <circle
                  cx={draftWire.end.x}
                  cy={draftWire.end.y}
                  r={7}
                  fill={isDark ? "#0f172a" : "#ffffff"}
                  stroke={edgeStrokeSelected}
                  strokeWidth={2}
                  className="cursor-crosshair"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDraftWire((current) => current ? { ...current, activeEndpoint: "end" } : current);
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                  }}
                />
              </g>
            )}

            {/* Layer 1: Boundaries / Swimlanes */}
            {parsed.nodes
              .filter((n) => n.shape === "boundary")
              .map((node) => {
                const c = getSvgNodePalette(node.role, "boundary", isDark);
                const headerH = Math.min(36, Math.max(28, node.startSize));
                const titleLine = node.label.split("\n")[0] ?? "";
                return (
                  <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                    <rect
                      width={node.width}
                      height={node.height}
                      rx={12}
                      fill={c.fill}
                      stroke={c.stroke}
                      strokeWidth={1.4}
                      strokeDasharray={node.dashed ? "6,4" : undefined}
                    />
                    <rect
                      x={1}
                      y={1}
                      width={Math.min(node.width - 2, Math.max(180, titleLine.length * 7.2 + 28))}
                      height={headerH - 4}
                      rx={10}
                      fill={c.headerFill}
                    />
                    <text
                      x={14}
                      y={headerH / 2}
                      dominantBaseline="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill={c.title}
                    >
                      {titleLine}
                    </text>
                  </g>
                );
              })}

            {/* Layer 2: Edges using exact ELK port anchors */}
            {parsed.edges.map((edge) => {
              const allPts = adjustedEdgePoints(edge);
              const pathD = buildRoundedPolylinePath(allPts, 6);
              // Some C1/C2/C3 relationships only have the parsed edge id.
              // Keep that id as the final fallback so the canvas can select
              // and edit every rendered relationship.
              const selectTarget = edge.canonicalId || edge.mavisId || edge.id;
              const isSelected = Boolean(
                selectedId &&
                  (selectedId === edge.id ||
                    selectedId === edge.mavisId ||
                    selectedId === selectTarget ||
                    edge.underlyingIds?.includes(selectedId)),
              );
              const isAsyncEdge =
                edge.relationType === "MESSAGE_PUBLISH" ||
                edge.relationType === "MESSAGE_SUBSCRIBE";
              const srcNode = parsed.resolvedById.get(edge.source);
              const dstNode = parsed.resolvedById.get(edge.target);
              const srcImpact = srcNode ? matchSvgNodeImpact(srcNode, impactHighlight) : null;
              const dstImpact = dstNode ? matchSvgNodeImpact(dstNode, impactHighlight) : null;
              const isImpactedEdge = Boolean(hasImpactHighlight && srcImpact && dstImpact);
              const strokeColor = isImpactedEdge
                ? "#dc2626"
                : isSelected
                  ? edgeStrokeSelected
                  : isAsyncEdge
                    ? isDark
                      ? "#a78bfa"
                      : "#7c3aed"
                    : edgeStrokeDefault;
              const startPt = allPts[0] ?? { x: 0, y: 0 };
              const endPt = allPts.at(-1) ?? startPt;
              const mid =
                allPts.length === 2
                  ? { x: (startPt.x + endPt.x) / 2, y: (startPt.y + endPt.y) / 2 }
                  : (allPts[Math.floor(allPts.length / 2)] ?? {
                      x: (startPt.x + endPt.x) / 2,
                    y: (startPt.y + endPt.y) / 2,
                  });
              const routePoints = allPts.length >= 3 ? allPts : [startPt, mid, endPt];
              const routeHandle = routePoints[Math.floor(routePoints.length / 2)] ?? mid;

              const isFocusedEdge = isSvgEdgeFocused(edge, effectiveFocusFilter, parsed.resolvedById);
              const edgeOpacity = hasImpactHighlight
                ? isImpactedEdge
                  ? 1
                  : 0.38
                : isFocusedEdge
                  ? 1
                  : effectiveFocusFilter?.active
                    ? 0.28
                    : 0.72;
              return (
                <g
                  key={edge.id}
                  data-svg-edge={edge.id}
                  opacity={edgeOpacity}
                  onClick={() => {
                    if (!selectTarget) return;
                    onSelect?.(selectTarget);
                    if (editable && editTool === "label") {
                      beginLabelEdit(selectTarget, edge.label ?? "", mid.x, mid.y - 6);
                    }
                  }}
                  onDoubleClick={(event) => {
                    if (!editable || !selectTarget) return;
                    event.stopPropagation();
                    onSelect?.(selectTarget);
                      beginLabelEdit(selectTarget, edge.label ?? "", mid.x, mid.y - 6);
                  }}
                  className={onSelect && selectTarget ? "cursor-pointer" : undefined}
                >
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isImpactedEdge ? 2.2 : isSelected ? 2.4 : isAsyncEdge ? 1.8 : 1.65}
                    strokeDasharray={edge.dashed ? "6,4" : isAsyncEdge ? "5,3" : undefined}
                    markerEnd={
                      isImpactedEdge
                        ? `url(#${arrowImpactId})`
                        : isSelected
                          ? `url(#${arrowActiveId})`
                          : `url(#${arrowId})`
                    }
                  />
                  {editable && isSelected && routePoints.length >= 3 && (
                    <circle
                      cx={routeHandle.x}
                      cy={routeHandle.y}
                      r={5}
                      fill={isDark ? "#0f172a" : "#ffffff"}
                      stroke={edgeStrokeSelected}
                      strokeWidth={2}
                      className="cursor-move"
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraftRoutes((current) => ({ ...current, [selectTarget]: routePoints }));
                        event.currentTarget.setPointerCapture?.(event.pointerId);
                        setRouteDrag({ id: selectTarget, index: Math.floor(routePoints.length / 2), pointerId: event.pointerId });
                      }}
                    />
                  )}
                  {editable && isSelected && (
                    <>
                      <circle
                        cx={startPt.x}
                        cy={startPt.y}
                        r={5}
                        fill={isDark ? "#0f172a" : "#ffffff"}
                        stroke={edgeStrokeSelected}
                        strokeWidth={2}
                        className="cursor-crosshair"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.setPointerCapture?.(event.pointerId);
                          setReconnectDrag({ id: selectTarget, endpoint: "from" });
                        }}
                      />
                      <circle
                        cx={endPt.x}
                        cy={endPt.y}
                        r={5}
                        fill={isDark ? "#0f172a" : "#ffffff"}
                        stroke={edgeStrokeSelected}
                        strokeWidth={2}
                        className="cursor-crosshair"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.setPointerCapture?.(event.pointerId);
                          setReconnectDrag({ id: selectTarget, endpoint: "to" });
                        }}
                      />
                    </>
                  )}
                  {edge.label && (
                    <g
                      transform={`translate(${mid.x}, ${mid.y - 6})`}
                      onClick={(event) => {
                        if (!editable || editTool !== "label" || !selectTarget) return;
                        event.stopPropagation();
                        onSelect?.(selectTarget);
                        beginLabelEdit(selectTarget, edge.label ?? "", mid.x, mid.y - 6);
                      }}
                      onDoubleClick={(event) => {
                        if (!editable || !selectTarget) return;
                        event.stopPropagation();
                        onSelect?.(selectTarget);
                    beginLabelEdit(selectTarget, edge.label ?? "", mid.x, mid.y - 6);
                      }}
                      className={editable && selectTarget ? "cursor-text" : undefined}
                    >
                      <rect
                        x={-Math.min(110, edge.label.length * 3.4 + 10)}
                        y={-11}
                        width={Math.min(220, edge.label.length * 6.8 + 20)}
                        height={20}
                        rx={6}
                        fill={isDark ? "#0f172a" : "#ffffff"}
                        fillOpacity={0.94}
                        stroke={isSelected ? edgeStrokeSelected : isDark ? "#334155" : "#cbd5e1"}
                        strokeWidth={1}
                      />
                      <text
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={10.5}
                        fontWeight={500}
                        fill={isDark ? "#cbd5e1" : "#334155"}
                      >
                        {edge.label.split("\n")[0]}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {scenarioRelationships.map((relationship) => {
              const source = resolveScenarioNode(relationship.from);
              const target = resolveScenarioNode(relationship.to);
              if (!source || !target) return null;
              const sourcePos = effectivePosition(source);
              const targetPos = effectivePosition(target);
              const x1 = sourcePos.x + source.width / 2;
              const y1 = sourcePos.y + source.height / 2;
              const x2 = targetPos.x + target.width / 2;
              const y2 = targetPos.y + target.height / 2;
              const selected = selectedId === relationship.id;
              return (
                <g
                  key={relationship.id}
                  data-svg-edge={relationship.id}
                  className="cursor-pointer"
                  onClick={() => onSelect?.(relationship.id)}
                >
                  <path d={`M ${x1} ${y1} L ${x2} ${y2}`} fill="none" stroke="transparent" strokeWidth={14} />
                  <path
                    d={`M ${x1} ${y1} L ${x2} ${y2}`}
                    fill="none"
                    stroke={selected ? edgeStrokeSelected : "#16a34a"}
                    strokeWidth={selected ? 3 : 2.2}
                    strokeDasharray="7 4"
                    markerEnd={`url(#${selected ? arrowActiveId : arrowId})`}
                  />
                  {relationship.label ? (
                    <text
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2 - 6}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={600}
                      fill={selected ? edgeStrokeSelected : "#15803d"}
                    >
                      {relationship.label}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {scenarioDrag && (
              <path
                d={`M ${scenarioDrag.start.x} ${scenarioDrag.start.y} L ${scenarioDrag.current.x} ${scenarioDrag.current.y}`}
                fill="none"
                stroke="#2563eb"
                strokeWidth={2.4}
                strokeDasharray="6 4"
                markerEnd={`url(#${arrowActiveId})`}
                pointerEvents="none"
              />
            )}

            {/* Layer 3: Architectural Nodes (Cards, Cylinders, Channels, Ellipses, Diamonds) */}
            {parsed.nodes
              .filter((n) => n.shape !== "boundary")
              .map((node) => {
                const c = getSvgNodePalette(node.role, node.shape, isDark);
                const selectTarget = node.canonicalId || node.mavisId;
                const isSelected = Boolean(
                  selectedId &&
                    (node.role === "SYSTEM"
                      ? selectedId === node.mavisId || selectedId === selectTarget
                      : selectedId === node.mavisId ||
                        selectedId === selectTarget ||
                        node.underlyingIds?.includes(selectedId)),
                );
                const maxChars = Math.max(20, Math.floor((node.width - 28) / 6.4));
                const rawLines = node.label.split("\n").filter(Boolean);
                const lines = wrapSvgLines(rawLines, maxChars, 6);
                const lineGap = 16;
                const textTopOffset = node.shape === "cylinder" ? 16 : 4;
                const blockH = (lines.length - 1) * lineGap;
                const startY = node.height / 2 + textTopOffset / 2 - blockH / 2;

                const cylRy = Math.min(14, node.height * 0.12);
                const cylPath = `M 0 ${cylRy} L 0 ${node.height - cylRy} A ${node.width / 2} ${cylRy} 0 0 0 ${node.width} ${node.height - cylRy} L ${node.width} ${cylRy} Z`;

                const isFocusedNode = isSvgNodeFocused(node, effectiveFocusFilter);
                const impactTier = hasImpactHighlight
                  ? matchSvgNodeImpact(node, impactHighlight)
                  : null;
                const nodeFill =
                  impactTier === "target"
                    ? isDark
                      ? "#450a0a"
                      : "#fef2f2"
                    : impactTier === "hop1"
                      ? isDark
                        ? "#4c0519"
                        : "#fff1f2"
                      : impactTier === "hop2"
                        ? isDark
                          ? "#451a03"
                          : "#fffbeb"
                        : c.fill;
                const nodeHeaderFill =
                  impactTier === "target"
                    ? isDark
                      ? "#7f1d1d"
                      : "#fee2e2"
                    : impactTier === "hop1"
                      ? isDark
                        ? "#881337"
                        : "#ffe4e6"
                      : impactTier === "hop2"
                        ? isDark
                          ? "#78350f"
                          : "#fef3c7"
                        : c.headerFill;
                const nodeStroke =
                  impactTier === "target"
                    ? "#dc2626"
                    : impactTier === "hop1"
                      ? "#e11d48"
                      : impactTier === "hop2"
                        ? "#d97706"
                        : isSelected
                          ? edgeStrokeSelected
                          : c.stroke;
                const nodeStrokeWidth =
                  impactTier === "target"
                    ? 3
                    : impactTier === "hop1"
                      ? 2.5
                      : impactTier === "hop2"
                        ? 2.2
                        : isSelected
                          ? 2.2
                          : 1.6;
                const nodeOpacity = hasImpactHighlight
                  ? impactTier
                    ? 1
                    : 0.38
                  : isFocusedNode
                    ? 1
                    : effectiveFocusFilter?.active
                      ? 0.28
                      : 1;
                const showFocusHalo = Boolean(
                  !hasImpactHighlight && effectiveFocusFilter?.active && isFocusedNode && !isSelected,
                );
                const isScenarioSource = scenarioDrag?.sourceId === selectTarget;
                const showScenarioPort = scenarioEditing && Boolean(selectTarget) &&
                  (scenarioHoverId === selectTarget || isScenarioSource);

                return (
                  <g
                    key={node.id}
                    data-svg-node={selectTarget || node.id}
                    opacity={nodeOpacity}
                    transform={`translate(${effectivePosition(node).x}, ${effectivePosition(node).y})`}
                    filter={impactTier === "target" ? `url(#${impactGlowId})` : `url(#${shadowId})`}
                    onClick={
                      !editable && onSelect && selectTarget ? () => onSelect(selectTarget) : undefined
                    }
                    onDoubleClick={
                      !editable && onDoubleClickNode && selectTarget
                        ? (event) => {
                            event.stopPropagation();
                            onDoubleClickNode(selectTarget);
                          }
                        : undefined
                    }
                    onPointerDown={(event) => {
                      if (!scenarioEditing || event.button !== 0 || !selectTarget) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const point = svgPointFromClient(event.clientX, event.clientY);
                      const position = effectivePosition(node);
                      setScenarioNodeDrag({
                        id: selectTarget,
                        pointerId: event.pointerId,
                        offsetX: point.x - position.x,
                        offsetY: point.y - position.y,
                      });
                    }}
                    onPointerEnter={() => {
                      if (scenarioEditing && selectTarget) setScenarioHoverId(selectTarget);
                    }}
                    onPointerLeave={() => {
                      if (scenarioEditing && !isScenarioSource) setScenarioHoverId(null);
                    }}
                    onPointerUp={(event) => {
                      if (editable && reconnectDrag && selectTarget) {
                        event.preventDefault();
                        event.stopPropagation();
                        const edge = parsed.edges.find((item) => item.id === reconnectDrag.id || item.mavisId === reconnectDrag.id || item.canonicalId === reconnectDrag.id);
                        if (edge && edge.source !== selectTarget && edge.target !== selectTarget) {
                          onRelationshipReconnect?.(
                            reconnectDrag.id,
                            reconnectDrag.endpoint === "from" ? selectTarget : edge.source,
                            reconnectDrag.endpoint === "to" ? selectTarget : edge.target,
                          );
                        }
                        setReconnectDrag(null);
                        return;
                      }
                      if (!scenarioDrag || !selectTarget || scenarioDrag.sourceId === selectTarget) return;
                      event.stopPropagation();
                      onScenarioConnectionCreate?.(scenarioDrag.sourceId, selectTarget);
                      setScenarioDrag(null);
                      setScenarioHoverId(null);
                    }}
                    className={!editable && onSelect && selectTarget ? "cursor-pointer" : undefined}
                  >
                    {(impactTier === "target" || isSelected || showFocusHalo) && (
                      <rect
                        x={-4}
                        y={-4}
                        width={node.width + 8}
                        height={node.height + 8}
                        rx={14}
                        fill="none"
                        stroke={impactTier === "target" ? "#dc2626" : edgeStrokeSelected}
                        strokeWidth={isSelected || impactTier === "target" ? 2 : 1.5}
                        strokeOpacity={isSelected || impactTier === "target" ? 0.85 : 0.45}
                      />
                    )}

                    {node.shape === "cylinder" ? (
                      <>
                        <path
                          d={cylPath}
                          fill={nodeFill}
                          stroke={nodeStroke}
                          strokeWidth={nodeStrokeWidth}
                        />
                        <ellipse
                          cx={node.width / 2}
                          cy={cylRy}
                          rx={node.width / 2}
                          ry={cylRy}
                          fill={nodeHeaderFill}
                          stroke={nodeStroke}
                          strokeWidth={nodeStrokeWidth}
                        />
                      </>
                    ) : node.shape === "channel" ? (
                      <>
                        <rect
                          width={node.width}
                          height={node.height}
                          rx={10}
                          fill={nodeFill}
                          stroke={nodeStroke}
                          strokeWidth={nodeStrokeWidth}
                        />
                        <line
                          x1={14}
                          y1={1}
                          x2={14}
                          y2={node.height - 1}
                          stroke={impactTier ? nodeStroke : c.accent}
                          strokeWidth={1.5}
                          strokeOpacity={0.55}
                        />
                        <line
                          x1={node.width - 14}
                          y1={1}
                          x2={node.width - 14}
                          y2={node.height - 1}
                          stroke={impactTier ? nodeStroke : c.accent}
                          strokeWidth={1.5}
                          strokeOpacity={0.55}
                        />
                      </>
                    ) : node.shape === "ellipse" ? (
                      <ellipse
                        cx={node.width / 2}
                        cy={node.height / 2}
                        rx={node.width / 2}
                        ry={node.height / 2}
                        fill={nodeFill}
                        stroke={nodeStroke}
                        strokeWidth={nodeStrokeWidth}
                      />
                    ) : node.shape === "rhombus" ? (
                      <polygon
                        points={`${node.width / 2},0 ${node.width},${node.height / 2} ${node.width / 2},${node.height} 0,${node.height / 2}`}
                        fill={nodeFill}
                        stroke={nodeStroke}
                        strokeWidth={nodeStrokeWidth}
                      />
                    ) : (
                      <>
                        <rect
                          width={node.width}
                          height={node.height}
                          rx={10}
                          fill={nodeFill}
                          stroke={nodeStroke}
                          strokeWidth={impactTier ? nodeStrokeWidth : isSelected ? 2.2 : 1.5}
                          strokeDasharray={node.dashed ? "6,4" : undefined}
                        />
                        <rect
                          x={12}
                          y={1}
                          width={Math.max(24, node.width - 24)}
                          height={3}
                          rx={1.5}
                          fill={impactTier ? nodeStroke : c.accent}
                        />
                      </>
                    )}

                    {lines.map((line, idx) => {
                      const isTagLine = idx > 0 && line.startsWith("[") && line.endsWith("]");
                      return (
                        <text
                          key={idx}
                          x={node.width / 2}
                          y={startY + idx * lineGap}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={idx === 0 ? 13 : 10.5}
                          fontWeight={idx === 0 ? 700 : isTagLine ? 600 : 400}
                          fill={idx === 0 ? c.title : isTagLine ? c.tag : c.sub}
                        >
                          {line}
                        </text>
                      );
                    })}
                    {showScenarioPort && (
                      <g
                        transform={`translate(${node.width + 12}, ${node.height / 2})`}
                        onPointerDown={(event) => {
                          if (!selectTarget) return;
                          event.preventDefault();
                          event.stopPropagation();
                          const start = { x: node.x + node.width + 12, y: node.y + node.height / 2 };
                          setScenarioDrag({
                            sourceId: selectTarget,
                            start,
                            current: svgPointFromClient(event.clientX, event.clientY),
                          });
                        }}
                        className="cursor-crosshair"
                      >
                        <circle r={10} fill="#ffffff" stroke="#2563eb" strokeWidth={2} />
                        <path d="M -4 0 H 4 M 0 -4 V 4" stroke="#2563eb" strokeWidth={1.8} strokeLinecap="round" />
                      </g>
                    )}
                  </g>
                );
              })}

            {/* Layer 4: Standalone Edge Labels (clean floating pills) */}
            {parsed.edgeLabels.map((lbl) => {
              const lines = lbl.label.split("\n").slice(0, 3);
              const selectTarget = lbl.canonicalId || lbl.edgeId;
              const isSelected = Boolean(
                selectedId &&
                  (selectedId === lbl.edgeId ||
                    selectedId === selectTarget ||
                    lbl.underlyingIds?.includes(selectedId)),
              );
              const pillH = Math.max(22, lines.length * 14 + 8);
              const pillY = lbl.y + (lbl.height - pillH) / 2;
              const linkedEdge =
                parsed.edges.find((e) => e.id === lbl.edgeId || e.mavisId === lbl.edgeId) ?? undefined;
              const isFocusedLabel = linkedEdge
                ? isSvgEdgeFocused(linkedEdge, effectiveFocusFilter, parsed.resolvedById)
                : !effectiveFocusFilter?.active ||
                  effectiveFocusFilter.focusEdgeIds.size === 0 ||
                  [lbl.canonicalId, lbl.edgeId, ...(lbl.underlyingIds ?? [])]
                    .filter((v): v is string => Boolean(v))
                    .some((id) => effectiveFocusFilter.focusEdgeIds.has(id));
              const lblSrcNode = linkedEdge ? parsed.resolvedById.get(linkedEdge.source) : undefined;
              const lblDstNode = linkedEdge ? parsed.resolvedById.get(linkedEdge.target) : undefined;
              const isImpactedLabel = Boolean(
                hasImpactHighlight &&
                  lblSrcNode &&
                  lblDstNode &&
                  matchSvgNodeImpact(lblSrcNode, impactHighlight) &&
                  matchSvgNodeImpact(lblDstNode, impactHighlight),
              );
              const labelOpacity = hasImpactHighlight
                ? isImpactedLabel
                  ? 1
                  : 0.38
                : isFocusedLabel
                  ? 1
                  : 0.28;
              return (
                <g
                  key={lbl.id}
                  opacity={labelOpacity}
                  onClick={
                    onSelect && selectTarget ? () => onSelect(selectTarget) : undefined
                  }
                  className={onSelect && selectTarget ? "cursor-pointer" : undefined}
                >
                  <rect
                    x={lbl.x}
                    y={pillY}
                    width={lbl.width}
                    height={pillH}
                    rx={6}
                    fill={isDark ? "#0f172a" : "#ffffff"}
                    fillOpacity={0.94}
                    stroke={
                      isImpactedLabel
                        ? "#dc2626"
                        : isSelected
                          ? edgeStrokeSelected
                          : isDark
                            ? "#334155"
                            : "#cbd5e1"
                    }
                    strokeWidth={1}
                  />
                  {lines.map((line, idx) => (
                    <text
                      key={idx}
                      x={lbl.x + lbl.width / 2}
                      y={pillY + pillH / 2 - ((lines.length - 1) * 13) / 2 + idx * 13}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={10.5}
                      fontWeight={500}
                      fill={isDark ? "#cbd5e1" : "#334155"}
                    >
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}
          </svg>
        {labelEditor && (
          <input
            autoFocus
            value={labelEditor.value}
            onChange={(event) => setLabelEditor((current) => (current ? { ...current, value: event.target.value } : current))}
            onBlur={() => {
              if (!labelCancelRef.current) onRelationshipLabelChange?.(labelEditor.id, labelEditor.value);
              setLabelEditor(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                labelCancelRef.current = false;
                onRelationshipLabelChange?.(labelEditor.id, labelEditor.value);
                setLabelEditor(null);
              }
              if (event.key === "Escape") {
                labelCancelRef.current = true;
                setLabelEditor(null);
              }
            }}
            className="absolute z-30 h-8 min-w-32 -translate-x-1/2 -translate-y-1/2 rounded-md border border-primary bg-background px-2 text-xs shadow-lg outline-none"
            style={{ left: view.pan.x + labelEditor.x * view.zoom, top: view.pan.y + labelEditor.y * view.zoom }}
            aria-label="Relationship label"
          />
        )}
        <FloatingSymbolLegend entries={legendEntries} />
      </div>
    </div>
  );
}
