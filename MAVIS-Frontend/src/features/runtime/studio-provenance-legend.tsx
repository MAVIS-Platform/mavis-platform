"use client";

import { ChevronDown, X } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  STUDIO_PROVENANCE_KINDS,
  STUDIO_PROVENANCE_META,
  provenanceColor,
  provenanceCopy,
  type StudioEdgeEvidence,
  type StudioProvenanceKind,
  type StudioProvenanceLocale,
} from "./studio-provenance";

type Translate = (enText: string, viText?: string) => string;

export type StudioProvenanceLegendViewProps = {
  locale: StudioProvenanceLocale;
  t: Translate;
  isLight?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  className?: string | undefined;
  cardClassName?: string | undefined;
  subtleClassName?: string | undefined;
};

export function StudioProvenanceLegendView({
  locale,
  t,
  isLight = false,
  defaultOpen = true,
  className = "",
  cardClassName,
  subtleClassName,
}: StudioProvenanceLegendViewProps) {
  const [open, setOpen] = useState(defaultOpen);
  const subtle = subtleClassName ?? (isLight ? "text-slate-600" : "text-slate-300");
  const divider = isLight ? "border-slate-200/85" : "border-slate-700/70";
  const surface =
    cardClassName ??
    (isLight
      ? "rounded-lg border border-sky-200/90 bg-white/95 text-slate-900 shadow-[0_10px_28px_-10px_rgba(15,23,42,0.18)]"
      : "rounded-lg border border-slate-700/80 bg-slate-950/92 text-slate-100 shadow-[0_12px_32px_-10px_rgba(0,0,0,0.55)]");

  return (
    <details
      data-testid="studio-provenance-legend"
      data-provenance-open={open ? "true" : "false"}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={`pointer-events-auto max-h-[min(52vh,380px)] w-[320px] max-w-[calc(100%-16px)] overflow-y-auto overscroll-contain px-2.5 py-2 text-left backdrop-blur-md ${cardClassName ? "" : "rounded-lg border"} ${surface} ${className}`}
    >
      <summary
        data-testid="studio-provenance-legend-summary"
        title={t(
          "Hover or focus an edge on the graph for its evidence.",
          "Rê chuột hoặc focus cạnh trên sơ đồ để xem bằng chứng.",
        )}
        className="block cursor-pointer list-none rounded-sm px-0.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 [&::-webkit-details-marker]:hidden"
      >
        <span className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.07em]">
            {t("Edge provenance", "Nguồn gốc cạnh")}
          </span>
          <span className="ml-auto inline-flex items-center gap-1" aria-hidden="true">
            {STUDIO_PROVENANCE_KINDS.map((kind) => (
              <span
                key={kind}
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: provenanceColor(kind, isLight) }}
              />
            ))}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""} ${subtle}`}
          />
        </span>
        {!open && (
          <span
            data-testid="studio-provenance-legend-key"
            className="mt-1.5 grid grid-cols-1 gap-y-0.5"
          >
            {STUDIO_PROVENANCE_KINDS.map((kind) => (
              <span
                key={kind}
                data-provenance-key={kind}
                className="inline-flex min-w-0 items-center gap-1.5 text-[9.5px] leading-tight"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 22 8"
                  className="h-2 w-5 shrink-0 overflow-visible"
                >
                  <line
                    x1="1"
                    y1="4"
                    x2="21"
                    y2="4"
                    stroke={provenanceColor(kind, isLight)}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeDasharray={STUDIO_PROVENANCE_META[kind].dash}
                  />
                </svg>
                <span className="truncate">{provenanceCopy(kind, locale).label}</span>
              </span>
            ))}
          </span>
        )}
      </summary>

      <ul className={`mt-2 space-y-2 border-t pt-2 ${divider}`}>
        {STUDIO_PROVENANCE_KINDS.map((kind) => (
          <LegendItem key={kind} kind={kind} locale={locale} isLight={isLight} subtle={subtle} />
        ))}
      </ul>

      {open && (
        <p className={`mt-2 border-t pt-1.5 text-[9.5px] leading-snug ${divider} ${subtle}`}>
          {t(
            "Arrow: caller → callee. Hover or focus an edge for evidence.",
            "Mũi tên: bên gọi → bên được gọi. Rê chuột/focus cạnh để xem bằng chứng.",
          )}
        </p>
      )}
    </details>
  );
}

function LegendItem({
  kind,
  locale,
  isLight,
  subtle,
}: {
  kind: StudioProvenanceKind;
  locale: StudioProvenanceLocale;
  isLight: boolean;
  subtle: string;
}) {
  const meta = STUDIO_PROVENANCE_META[kind];
  const copy = provenanceCopy(kind, locale);
  const color = provenanceColor(kind, isLight);
  return (
    <li data-provenance-kind={kind} className="flex gap-2">
      <svg
        aria-hidden="true"
        viewBox="0 0 28 8"
        className="mt-[4px] h-2 w-7 shrink-0 overflow-visible"
      >
        <line
          x1="1"
          y1="4"
          x2="27"
          y2="4"
          stroke={color}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeDasharray={meta.dash}
        />
      </svg>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[11px] font-semibold leading-4">{copy.label}</span>
          <span className={`text-[10px] leading-4 ${subtle}`}>· {copy.meaning}</span>
        </div>
        <p className={`mt-0.5 text-[10px] leading-[1.35] ${subtle}`}>{copy.evidence}</p>
      </div>
    </li>
  );
}

export type StudioProvenanceLegendProps = {
  isLight?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  className?: string | undefined;
  cardClassName?: string | undefined;
  subtleClassName?: string | undefined;
};

export function StudioProvenanceLegend({
  isLight = false,
  defaultOpen = true,
  className,
  cardClassName,
  subtleClassName,
}: StudioProvenanceLegendProps) {
  const { locale, t } = useLocale();
  return (
    <StudioProvenanceLegendView
      locale={locale}
      t={t}
      isLight={isLight}
      defaultOpen={defaultOpen}
      className={className}
      cardClassName={cardClassName}
      subtleClassName={subtleClassName}
    />
  );
}

export type StudioEdgeEvidenceTooltipProps = {
  evidence: StudioEdgeEvidence;
  isLight?: boolean | undefined;
  testId?: string | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  onClose?: (() => void) | undefined;
  closeLabel?: string | undefined;
};

/**
 * Shared edge evidence card for the 2D SVG overlay and the 3D WebGL stage. Purely presentational
 * and pointer-events-none so it never steals hover, click, pan or zoom gestures from the canvas.
 */
export function StudioEdgeEvidenceTooltip({
  evidence,
  isLight = false,
  testId = "studio-edge-tooltip",
  className = "",
  style,
  onClose,
  closeLabel,
}: StudioEdgeEvidenceTooltipProps) {
  const accent = provenanceColor(evidence.kind, isLight);
  const subtle = isLight ? "text-slate-600" : "text-slate-300";
  const divider = isLight ? "border-slate-200/85" : "border-slate-700/70";
  const surface = isLight
    ? "border-sky-200/95 bg-white/97 text-slate-900 shadow-[0_12px_30px_-10px_rgba(15,23,42,0.24)]"
    : "border-slate-700/85 bg-slate-950/95 text-slate-100 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.65)]";

  return (
    <div
      data-testid={testId}
      data-provenance-kind={evidence.kind}
      role="tooltip"
      style={style}
      className={`pointer-events-none relative z-40 w-[292px] max-w-[calc(100%-24px)] rounded-lg border px-3 py-2 text-left backdrop-blur-md ${surface} ${className}`}
    >
      {onClose && (
        <button
          type="button"
          aria-label={closeLabel ?? "Close"}
          onClick={(event) => { event.stopPropagation(); onClose(); }}
          className="pointer-events-auto absolute right-1 top-1 inline-flex size-5 items-center justify-center rounded text-current opacity-60 transition-opacity hover:opacity-100"
        >
          <X size={12} aria-hidden="true" />
        </button>
      )}
      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-[4px] h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: accent }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span className="text-[11px] font-semibold leading-tight" style={{ color: accent }}>
              {evidence.label}
            </span>
            {evidence.protocol && (
              <span className={`font-mono text-[9.5px] leading-tight ${subtle}`}>
                {evidence.protocol}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate font-mono text-[10px] leading-tight">
            {evidence.route}
          </div>
        </div>
      </div>

      <p className={`mt-1.5 text-[10.5px] leading-snug ${subtle}`}>{evidence.meaning}</p>
      <p className="mt-1 text-[10px] leading-snug">
        <span className="font-semibold">{evidence.whyLabel}: </span>
        {evidence.why}
      </p>

      <dl
        className={`mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 border-t pt-1.5 text-[10px] leading-snug ${divider}`}
      >
        {evidence.details.map((detail) => (
          <div key={`${detail.label}:${detail.value}`} className="contents">
            <dt className={`font-medium ${subtle}`}>{detail.label}</dt>
            <dd className="m-0 break-words font-mono text-[9.5px]">{detail.value}</dd>
          </div>
        ))}
      </dl>

      <p className={`mt-1.5 border-t pt-1.5 text-[10px] leading-snug ${divider} ${subtle}`}>
        <span className="font-semibold">{evidence.evidenceLabel}: </span>
        {evidence.evidence}
      </p>
    </div>
  );
}
