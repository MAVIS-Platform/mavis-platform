"use client";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  ENDPOINT_ORIGIN_LABELS,
  endpointOriginOf,
  type EndpointOption,
  type EndpointOrigin,
} from "./studio-authoring-helpers";

const ORIGIN_CLASS: Record<EndpointOrigin, string> = {
  repo: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  ai: "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  manual: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  fallback: "border-border bg-muted text-muted-foreground",
};

/**
 * Visible endpoint provenance + verification state.
 * Origin is never tooltip-only: repo-scanned, AI-assisted, manual and fallback paths are readable text.
 */
export function StudioEndpointOriginBadge({
  option,
  className = "",
}: {
  option: Pick<EndpointOption, "origin" | "verified" | "path">;
  className?: string | undefined;
}) {
  const { t } = useLocale();
  const origin = endpointOriginOf(option);
  const label = ENDPOINT_ORIGIN_LABELS[origin];
  const verified = option.verified === true;
  return (
    <span
      data-testid="studio-endpoint-origin-badge"
      data-origin={origin}
      data-verified={verified ? "true" : "false"}
      className={"inline-flex shrink-0 flex-wrap items-center gap-1 " + className}
    >
      <span
        className={
          "inline-flex items-center rounded border px-1 py-0.5 text-[9.5px] font-semibold leading-none " +
          ORIGIN_CLASS[origin]
        }
      >
        {t(label.en, label.vi)}
      </span>
      <span
        data-testid="studio-endpoint-verification-badge"
        className={
          "inline-flex items-center rounded border px-1 py-0.5 text-[9.5px] font-semibold leading-none " +
          (verified
            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300")
        }
      >
        {verified ? t("Verified", "Đã xác minh") : t("Unverified", "Chưa xác minh")}
      </span>
    </span>
  );
}
