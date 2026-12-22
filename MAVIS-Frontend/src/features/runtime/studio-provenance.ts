import {
  classifyStaticStudioEdge,
  type StaticEdgeProvenance,
  type StaticEdgeVisualKind,
} from "./studio-authoring-helpers";

export type StudioProvenanceKind = StaticEdgeVisualKind;
export type StudioProvenanceLocale = "en" | "vi";

export type LocalizedCopy = {
  en: string;
  vi: string;
};

export type StudioProvenanceMeta = {
  kind: StudioProvenanceKind;
  color: string;
  colorLight: string;
  dash: string | undefined;
  label: LocalizedCopy;
  meaning: LocalizedCopy;
  evidence: LocalizedCopy;
};

export const STUDIO_PROVENANCE_KINDS: readonly StudioProvenanceKind[] = [
  "verified",
  "ai",
  "unverified",
  "config",
  "runtime",
] as const;

export const STUDIO_PROVENANCE_META: Record<StudioProvenanceKind, StudioProvenanceMeta> = {
  verified: {
    kind: "verified",
    color: "#94a3b8",
    colorLight: "#64748b",
    dash: "5 5",
    label: { en: "Static verified", vi: "Tĩnh đã xác minh" },
    meaning: {
      en: "Source-proven static wiring",
      vi: "Nối tĩnh có bằng chứng mã nguồn",
    },
    evidence: {
      en: "Resolved source route/handler mapping; static code evidence, not runtime proof.",
      vi: "Khớp route/handler trong mã nguồn đã phân giải; bằng chứng tĩnh, không phải runtime.",
    },
  },
  ai: {
    kind: "ai",
    color: "#a855f7",
    colorLight: "#9333ea",
    dash: "7 4",
    label: { en: "AI inferred", vi: "AI suy luận" },
    meaning: {
      en: "AI suggestion, not source proof",
      vi: "AI đề xuất, chưa phải bằng chứng mã nguồn",
    },
    evidence: {
      en: "AI_C4_SKILL / AI-generated C4 proposal; a hypothesis until source, config or trace confirms it.",
      vi: "Đề xuất AI_C4_SKILL / C4 do AI tạo; là giả thuyết tới khi mã nguồn, cấu hình hoặc trace xác nhận.",
    },
  },
  unverified: {
    kind: "unverified",
    color: "#d97706",
    colorLight: "#b45309",
    dash: "2 4",
    label: { en: "Unverified edge", vi: "Cạnh chưa xác minh" },
    meaning: {
      en: "Unresolved or ambiguous relation",
      vi: "Quan hệ chưa phân giải hoặc còn mơ hồ",
    },
    evidence: {
      en: "Uncertain, unresolved/ambiguous or server/method/path mismatch; not a proven HTTP call.",
      vi: "Chưa chắc chắn, chưa phân giải/mơ hồ hoặc server/method/path chưa khớp; không phải lời gọi HTTP đã chứng minh.",
    },
  },
  config: {
    kind: "config",
    color: "#38bdf8",
    colorLight: "#0284c7",
    dash: "5 5",
    label: { en: "Config/deploy", vi: "Cấu hình/triển khai" },
    meaning: {
      en: "Declared in config, not an HTTP call",
      vi: "Khai báo cấu hình, chưa chứng minh lời gọi HTTP",
    },
    evidence: {
      en: "Compose, env URLs, gateway routes or deploy config; declared intent, not live traffic.",
      vi: "Compose, URL môi trường, gateway route hoặc cấu hình triển khai; ý định khai báo, không phải traffic thật.",
    },
  },
  runtime: {
    kind: "runtime",
    color: "#10b981",
    colorLight: "#059669",
    dash: undefined,
    label: { en: "Runtime verified", vi: "Runtime xác minh" },
    meaning: {
      en: "Observed in runtime traffic",
      vi: "Đã quan sát trong lưu lượng runtime",
    },
    evidence: {
      en: "Captured trace/span pair, OTel service-graph edge or live telemetry; observed this session.",
      vi: "Cặp trace/span, cạnh service-graph OTel hoặc telemetry trực tiếp; đã quan sát trong phiên này.",
    },
  },
};

export const STUDIO_PROVENANCE_COLORS: readonly string[] = STUDIO_PROVENANCE_KINDS.map(
  (kind) => STUDIO_PROVENANCE_META[kind].color,
);

export function provenanceCopy(kind: StudioProvenanceKind, locale: StudioProvenanceLocale) {
  const meta = STUDIO_PROVENANCE_META[kind];
  return {
    kind,
    label: locale === "vi" ? meta.label.vi : meta.label.en,
    meaning: locale === "vi" ? meta.meaning.vi : meta.meaning.en,
    evidence: locale === "vi" ? meta.evidence.vi : meta.evidence.en,
  };
}

export function provenanceColor(kind: StudioProvenanceKind, isLight = false): string {
  const meta = STUDIO_PROVENANCE_META[kind];
  return isLight ? meta.colorLight : meta.color;
}

export type StudioTextWidthOptions = {
  bold?: boolean | undefined;
  monospace?: boolean | undefined;
  safety?: number | undefined;
};

const NARROW_CHARS = new Set("ilIjtf.,:;'\`|![](){}");
const WIDE_CHARS = new Set("mwMW@%&");

function glyphWidthEm(char: string, monospace: boolean): number {
  if (/\p{M}/u.test(char)) return 0;
  if (/\s/u.test(char)) return monospace ? 0.62 : 0.32;
  if ((char.codePointAt(0) ?? 0) > 0x2e80) return monospace ? 0.62 : 1.0;
  if (monospace) return 0.62;
  if (NARROW_CHARS.has(char)) return 0.34;
  if (WIDE_CHARS.has(char)) return 0.92;
  const upper = char.toUpperCase();
  const lower = char.toLowerCase();
  if (upper !== lower && char === upper) return 0.68;
  if (/[0-9]/.test(char)) return 0.6;
  if (/[A-Za-z\u00C0-\u1EF9]/u.test(char)) return 0.57;
  return 0.42;
}

/**
 * Conservative text-width estimate for SVG labels and canvas pills. Precomposed Vietnamese
 * diacritics stay one glyph; combining marks are zero-width. Canvas measurement remains
 * authoritative in the browser, while this helper protects fallback fonts and 2D SVG badges.
 */
export function estimateStudioTextWidth(
  label: string,
  fontSizePx: number,
  options?: StudioTextWidthOptions,
): number {
  const safeLabel = label ?? "";
  const size = Math.max(0, Number.isFinite(fontSizePx) ? fontSizePx : 0);
  const monospace = Boolean(options?.monospace);
  let em = 0;
  for (const char of Array.from(safeLabel)) {
    em += glyphWidthEm(char, monospace);
  }
  const boldFactor = options?.bold ? 1.05 : 1;
  const safety = options?.safety ?? 1.06;
  return Math.ceil(em * size * boldFactor * safety * 100) / 100;
}

export type StudioBadgeWidthOptions = {
  fontSizePx?: number | undefined;
  bold?: boolean | undefined;
  monospace?: boolean | undefined;
  horizontalPadding?: number | undefined;
  minWidth?: number | undefined;
};

export function measureStudioBadgeWidth(label: string, options?: StudioBadgeWidthOptions): number {
  const fontSizePx = options?.fontSizePx ?? 9.5;
  const padding = options?.horizontalPadding ?? 20;
  const textWidth = estimateStudioTextWidth(label, fontSizePx, {
    bold: options?.bold ?? true,
    monospace: options?.monospace ?? false,
  });
  return Math.max(options?.minWidth ?? 0, Math.ceil(textWidth + padding));
}

export type StudioEdgeEvidenceInput = {
  kind?: StudioProvenanceKind | null | undefined;
  from?: string | null | undefined;
  to?: string | null | undefined;
  fromLabel?: string | null | undefined;
  toLabel?: string | null | undefined;
  label?: string | null | undefined;
  protocol?: string | null | undefined;
  originLayer?: string | null | undefined;
  resolutionStatus?: string | null | undefined;
  uncertain?: boolean | null | undefined;
  evidenceBasis?: string | null | undefined;
  serverMatch?: string | null | undefined;
  observed?: boolean | null | undefined;
  configured?: boolean | null | undefined;
  rps?: number | null | undefined;
  errorRatePercent?: number | null | undefined;
  httpStatus?: number | null | undefined;
  isSevered?: boolean | null | undefined;
  isDegraded?: boolean | null | undefined;
};

export type StudioEvidenceDetail = {
  label: string;
  value: string;
};

export type StudioEdgeEvidence = {
  kind: StudioProvenanceKind;
  label: string;
  meaning: string;
  evidence: string;
  why: string;
  whyLabel: string;
  evidenceLabel: string;
  from: string;
  to: string;
  route: string;
  protocol?: string | undefined;
  originLayer?: string | undefined;
  resolutionStatus?: string | undefined;
  serverMatch?: string | undefined;
  evidenceBasis?: string | undefined;
  details: StudioEvidenceDetail[];
  title: string;
  ariaLabel: string;
};

function localized(locale: StudioProvenanceLocale, en: string, vi: string): string {
  return locale === "vi" ? vi : en;
}

function nonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolve the displayed/internal provenance kind for a static edge. Explicit kind wins because
 * Studio can highlight required/impact edges with a different visual treatment.
 */
export function resolveStudioProvenanceKind(
  edge: StaticEdgeProvenance,
  options?: {
    explicitKind?: StudioProvenanceKind | null | undefined;
    observedTransport?: boolean | null | undefined;
  },
): StudioProvenanceKind {
  if (options?.explicitKind) return options.explicitKind;
  const basis = String(edge.evidenceBasis ?? "").toUpperCase();
  if (options?.observedTransport && !basis.includes("AI_C4_SKILL")) return "runtime";
  return classifyStaticStudioEdge(edge);
}

export function buildStudioEdgeEvidence(
  input: StudioEdgeEvidenceInput,
  locale: StudioProvenanceLocale = "en",
): StudioEdgeEvidence {
  const edgeLike: StaticEdgeProvenance = {
    protocol: input.protocol,
    originLayer: input.originLayer,
    resolutionStatus: input.resolutionStatus,
    uncertain: input.uncertain,
    evidenceBasis: input.evidenceBasis,
    serverMatch: input.serverMatch,
  };
  const kind = resolveStudioProvenanceKind(edgeLike, {
    explicitKind: input.kind,
    observedTransport: input.observed,
  });
  const copy = provenanceCopy(kind, locale);
  const from = nonEmpty(input.fromLabel) ?? nonEmpty(input.from) ?? "?";
  const to = nonEmpty(input.toLabel) ?? nonEmpty(input.to) ?? "?";
  const route = `${from} → ${to}`;
  const protocol = nonEmpty(input.protocol);
  const originLayer = nonEmpty(input.originLayer);
  const resolutionStatus = nonEmpty(input.resolutionStatus);
  const evidenceBasis = nonEmpty(input.evidenceBasis);
  const serverMatch = nonEmpty(input.serverMatch);
  const uncertain = input.uncertain === true;
  const normalizedResolution = (resolutionStatus ?? "").toUpperCase();
  const normalizedServerMatch = (serverMatch ?? "").toUpperCase();
  const basisUpper = (evidenceBasis ?? "").toUpperCase();

  const whyParts: string[] = [];
  if (kind === "ai") {
    whyParts.push(
      basisUpper.includes("AI_C4_SKILL")
        ? localized(
            locale,
            "Evidence basis contains AI_C4_SKILL (AI-generated C4 relation), not resolved source proof.",
            "Cơ sở bằng chứng chứa AI_C4_SKILL (quan hệ C4 do AI tạo), không phải bằng chứng mã nguồn đã phân giải.",
          )
        : localized(
            locale,
            "Classified as AI-inferred from relation evidence; treat as a suggestion, not source proof.",
            "Được phân loại AI suy luận từ dữ liệu quan hệ; chỉ là gợi ý, không phải bằng chứng mã nguồn.",
          ),
    );
  } else if (kind === "unverified") {
    if (uncertain) {
      whyParts.push(
        localized(locale, "Relation is flagged uncertain.", "Quan hệ bị đánh dấu chưa chắc chắn."),
      );
    }
    if (resolutionStatus && normalizedResolution !== "RESOLVED") {
      whyParts.push(
        localized(
          locale,
          `Resolution status is ${resolutionStatus} (not RESOLVED).`,
          `Trạng thái phân giải là ${resolutionStatus} (không phải RESOLVED).`,
        ),
      );
    }
    if (serverMatch && normalizedServerMatch !== "MATCHED_METHOD_PATH") {
      whyParts.push(
        localized(
          locale,
          `Server match is ${serverMatch} (expected MATCHED_METHOD_PATH).`,
          `Khớp server là ${serverMatch} (cần MATCHED_METHOD_PATH).`,
        ),
      );
    }
    if (whyParts.length === 0) {
      whyParts.push(
        localized(
          locale,
          "Relation is unresolved or ambiguous; the endpoint/call path is not proven.",
          "Quan hệ chưa phân giải hoặc còn mơ hồ; đường dẫn endpoint/lời gọi chưa được chứng minh.",
        ),
      );
    }
  } else if (kind === "config") {
    const triggers: string[] = [];
    if (originLayer) triggers.push(`originLayer=${originLayer}`);
    if (protocol) triggers.push(`protocol=${protocol}`);
    whyParts.push(
      localized(
        locale,
        `Declared in config/deploy evidence${triggers.length ? ` (${triggers.join(", ")})` : ""}; proves declared wiring, not an observed HTTP call.`,
        `Được khai báo trong bằng chứng cấu hình/triển khai${triggers.length ? ` (${triggers.join(", ")})` : ""}; chứng minh cách nối được khai báo, không phải lời gọi HTTP đã quan sát.`,
      ),
    );
  } else if (kind === "runtime") {
    const origin = originLayer ? `originLayer=${originLayer}` : "";
    const basis = evidenceBasis ? `evidenceBasis=${evidenceBasis}` : "";
    const triggers = [origin, basis].filter(Boolean).join(", ");
    whyParts.push(
      localized(
        locale,
        `Observed in runtime telemetry${triggers ? ` (${triggers})` : ""}; confirms traffic for this session window.`,
        `Được quan sát trong telemetry runtime${triggers ? ` (${triggers})` : ""}; xác nhận lưu lượng trong khoảng thời gian của phiên này.`,
      ),
    );
  } else if (input.configured) {
    whyParts.push(
      localized(
        locale,
        "Author-configured route awaiting observed runtime traces; this does not imply a source-matched call was found.",
        "Route do người dùng cấu hình, đang chờ trace runtime quan sát được; không có nghĩa đã tìm thấy lời gọi khớp mã nguồn.",
      ),
    );
  } else {
    whyParts.push(
      localized(
        locale,
        `Resolved static source relation${originLayer ? ` from ${originLayer}` : ""} with no unresolved, ambiguous or AI-only flags.`,
        `Quan hệ tĩnh đã phân giải${originLayer ? ` từ ${originLayer}` : ""}, không có cờ chưa phân giải, mơ hồ hay chỉ do AI.`,
      ),
    );
  }
  const why = whyParts.join(" ");

  const details: StudioEvidenceDetail[] = [];
  if (protocol)
    details.push({ label: localized(locale, "Protocol", "Giao thức"), value: protocol });
  if (input.label && input.label.trim() && input.label.trim() !== copy.label) {
    details.push({
      label: localized(locale, "Edge label", "Nhãn cạnh"),
      value: input.label.trim(),
    });
  }
  if (originLayer) {
    details.push({ label: localized(locale, "Origin layer", "Tầng nguồn"), value: originLayer });
  }
  if (resolutionStatus) {
    details.push({ label: localized(locale, "Resolution", "Phân giải"), value: resolutionStatus });
  }
  if (serverMatch) {
    details.push({ label: localized(locale, "Server match", "Khớp server"), value: serverMatch });
  }
  details.push({
    label: localized(locale, "Evidence basis", "Cơ sở bằng chứng"),
    value:
      evidenceBasis ??
      localized(
        locale,
        kind === "runtime"
          ? "Runtime telemetry (no basis token supplied)"
          : "Static relation metadata (no basis token supplied)",
        kind === "runtime"
          ? "Telemetry runtime (không có mã basis)"
          : "Siêu dữ liệu quan hệ tĩnh (không có mã basis)",
      ),
  });
  if (uncertain) {
    details.push({
      label: localized(locale, "Confidence flag", "Cờ tin cậy"),
      value: localized(locale, "uncertain=true", "uncertain=true"),
    });
  }
  if (typeof input.httpStatus === "number" && Number.isFinite(input.httpStatus)) {
    details.push({
      label: localized(locale, "HTTP status", "Mã HTTP"),
      value: String(input.httpStatus),
    });
  }
  if (typeof input.rps === "number" && Number.isFinite(input.rps) && input.rps >= 0) {
    details.push({
      label: localized(locale, "Observed traffic", "Lưu lượng quan sát"),
      value: `${Number(input.rps.toFixed(1))} rps`,
    });
  }
  if (typeof input.errorRatePercent === "number" && Number.isFinite(input.errorRatePercent)) {
    details.push({
      label: localized(locale, "Error rate", "Tỷ lệ lỗi"),
      value: `${Number(input.errorRatePercent.toFixed(1))}%`,
    });
  }
  if (input.isSevered === true) {
    details.push({
      label: localized(locale, "Traffic state", "Trạng thái lưu lượng"),
      value: localized(locale, "Severed / failed", "Đứt / lỗi"),
    });
  } else if (input.isDegraded === true) {
    details.push({
      label: localized(locale, "Traffic state", "Trạng thái lưu lượng"),
      value: localized(locale, "Degraded / slowed", "Suy giảm / chậm"),
    });
  }

  const titleLines = [
    `${copy.label} · ${route}`,
    copy.meaning,
    `${localized(locale, "Why", "Lý do")}: ${why}`,
    ...details.map((item) => `${item.label}: ${item.value}`),
    `${localized(locale, "Evidence", "Bằng chứng")}: ${copy.evidence}`,
  ];
  const title = titleLines.join("\n");
  const ariaLabel = `${copy.label}: ${route}. ${copy.meaning}. ${why}`;

  return {
    kind,
    label: copy.label,
    meaning: copy.meaning,
    evidence: copy.evidence,
    why,
    whyLabel: localized(locale, "Why flagged", "Lý do gắn cờ"),
    evidenceLabel: localized(locale, "Evidence", "Bằng chứng"),
    from,
    to,
    route,
    protocol,
    originLayer,
    resolutionStatus,
    serverMatch,
    evidenceBasis,
    details,
    title,
    ariaLabel,
  };
}

export type StudioTooltipClampInput = {
  anchorX: number;
  anchorY: number;
  containerWidth: number;
  containerHeight: number;
  tooltipWidth: number;
  tooltipHeight: number;
  offset?: number | undefined;
  padding?: number | undefined;
};

/**
 * Keep an edge tooltip inside the canvas/stage box. Prefer right/below the pointer, flip to
 * left/above when needed, and clamp to padding so it never gets clipped by overflow-hidden.
 */
export function clampStudioTooltipPosition(input: StudioTooltipClampInput): {
  left: number;
  top: number;
} {
  const padding = Math.max(0, input.padding ?? 12);
  const offset = Math.max(0, input.offset ?? 16);
  const containerW = Math.max(0, input.containerWidth || 0);
  const containerH = Math.max(0, input.containerHeight || 0);
  const tipW = Math.max(
    0,
    Math.min(input.tooltipWidth || 0, Math.max(0, containerW - padding * 2)),
  );
  const tipH = Math.max(
    0,
    Math.min(input.tooltipHeight || 0, Math.max(0, containerH - padding * 2)),
  );
  const anchorX = Number.isFinite(input.anchorX) ? input.anchorX : padding;
  const anchorY = Number.isFinite(input.anchorY) ? input.anchorY : padding;

  let left = anchorX + offset;
  if (left + tipW > containerW - padding) left = anchorX - tipW - offset;
  let top = anchorY + offset;
  if (top + tipH > containerH - padding) top = anchorY - tipH - offset;

  const maxLeft = Math.max(padding, containerW - tipW - padding);
  const maxTop = Math.max(padding, containerH - tipH - padding);
  left = Math.min(maxLeft, Math.max(padding, left));
  top = Math.min(maxTop, Math.max(padding, top));
  return { left: Math.round(left), top: Math.round(top) };
}
