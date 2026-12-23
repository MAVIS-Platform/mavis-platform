"use client";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  ENDPOINT_ORIGIN_LABELS,
  normalizedAdjustedStepCount,
  summarizeScenarioTrust,
  type DetectedEndpointLike,
  type ScenarioStepLike,
  type ScenarioStepTrust,
} from "./studio-authoring-helpers";

export type StudioScenarioPreviewStep = ScenarioStepLike & {
  service: string;
  method: string;
  path: string;
};

export type StudioScenarioPreviewProps = {
  steps: readonly StudioScenarioPreviewStep[];
  detectedEndpoints?: readonly DetectedEndpointLike[] | null | undefined;
  environment?: Readonly<Record<string, string>> | null | undefined;
  /** Best-available request body text per step index (from env or inferred sample body). */
  bodyPreviewByStep?: Readonly<Record<number, string>> | null | undefined;
  /** Count parsed from backend summary evidence (0 when backend reported no rejects). */
  groundingRejectedCount?: number | undefined;
  /** Structured rejected routes from backend grounding (method/path/service labels), when available. */
  groundingRejectedRoutes?: string[] | undefined;
  /** Backend grounding-adjusted steps (route corrected to a verified endpoint); hidden when absent/0. */
  groundingAdjustedCount?: number | undefined;
};

const METHOD_CLASS: Record<string, string> = {
  GET: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  POST: "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  PUT: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  PATCH: "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  DELETE: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

function originBadgeLabel(origin: ScenarioStepTrust["origin"]): { en: string; vi: string } {
  if (origin === "static") return { en: "Static analysis", vi: "Phân tích tĩnh" };
  return ENDPOINT_ORIGIN_LABELS[origin];
}

/** Accessible per-step trust badge: repo-verified, or unverified with its visible AI/manual/static origin. */
export function ScenarioStepTrustBadge({ trust }: { trust: ScenarioStepTrust }) {
  const { t } = useLocale();
  const originLabel = originBadgeLabel(trust.origin);
  if (trust.verified) {
    return (
      <span
        data-testid="studio-scenario-step-badge-verified"
        className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        {t("Repo-verified", "Đã khớp repo")}
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center gap-1">
      <span
        data-testid="studio-scenario-step-badge-unverified"
        className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300"
      >
        <AlertTriangle className="size-3" aria-hidden="true" />
        {t("Unverified", "Chưa xác minh")}
      </span>
      <span
        data-testid="studio-scenario-step-badge-origin"
        data-origin={trust.origin}
        className={
          "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold " +
          (trust.origin === "ai"
            ? "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300"
            : trust.origin === "manual"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : "border-border bg-muted text-muted-foreground")
        }
      >
        {t(originLabel.en, originLabel.vi)}
      </span>
    </span>
  );
}

function prettyBodyPreview(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  try {
    const pretty = JSON.stringify(JSON.parse(text), null, 2);
    return pretty.length > 420 ? pretty.slice(0, 417) + "…" : pretty;
  } catch {
    return text.length > 420 ? text.slice(0, 417) + "…" : text;
  }
}

/**
 * Human-readable, pre-save scenario preview. Never blocks custom routes: mismatches are explicit warnings
 * so lecturers can confirm before saving/running, but the final action remains enabled.
 */
export function StudioScenarioPreview({
  steps,
  detectedEndpoints = [],
  environment = {},
  bodyPreviewByStep = {},
  groundingRejectedCount = 0,
  groundingRejectedRoutes = [],
  groundingAdjustedCount = 0,
}: StudioScenarioPreviewProps) {
  const { t } = useLocale();
  if (steps.length === 0) return null;
  const summary = summarizeScenarioTrust(steps, detectedEndpoints);
  const rejected = Math.max(0, Math.trunc(groundingRejectedCount));
  const adjusted = normalizedAdjustedStepCount(groundingAdjustedCount, steps.length);

  return (
    <section
      data-testid="studio-scenario-preview"
      aria-label={t("Scenario preview", "Xem trước kịch bản")}
      className="space-y-2.5 rounded-lg border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">{t("Scenario preview", "Xem trước kịch bản")}</h4>
          <p className="text-[11px] text-muted-foreground">
            {t(
              "Review method, path, service, expected status and payload before saving or running.",
              "Kiểm tra method, đường dẫn, service, status mong đợi và body trước khi lưu hoặc chạy.",
            )}
          </p>
        </div>
        <span
          data-testid="studio-scenario-preview-counts"
          className={
            "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold " +
            (summary.unverifiedCount > 0
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")
          }
        >
          {t(
            summary.verifiedCount + "/" + summary.total + " repo-verified",
            summary.verifiedCount + "/" + summary.total + " khớp repo",
          )}
        </span>
      </div>

      {rejected > 0 && (
        <div
          role="alert"
          data-testid="studio-grounding-rejected-banner"
          className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              {t(
                "Repository grounding rejected " + rejected + " AI step(s)",
                "Đối chiếu repo đã loại " + rejected + " bước AI",
              )}
            </p>
            <p>
              {t(
                "Those routes were not found in discovered repository endpoints and were removed before this preview. Review the remaining steps before running.",
                "Các đường dẫn đó không khớp endpoint nào được quét từ repo và đã bị loại trước phần xem trước này. Hãy kiểm tra các bước còn lại trước khi chạy.",
              )}
            </p>
            {groundingRejectedRoutes.length > 0 && (
              <ul
                data-testid="studio-grounding-rejected-routes"
                className="list-disc space-y-0.5 pl-4 font-mono text-[11px]"
              >
                {groundingRejectedRoutes.map((route, idx) => (
                  <li key={route + "-" + idx} className="break-all">
                    {route}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {adjusted && (
        <div
          role="status"
          data-testid="studio-grounding-adjusted-notice"
          className="rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground"
        >
          <p>
            {t(
              adjusted.adjusted + " of " + adjusted.total + " preview step(s) had their route adjusted to a verified repository endpoint during grounding (service, path prefix, or method corrected); the rest were kept as generated. Review the adjusted paths before running.",
              adjusted.adjusted + "/" + adjusted.total + " bước xem trước đã được chỉnh route về endpoint đã khớp repo khi đối chiếu; các bước còn lại giữ nguyên như sinh ra. Hãy kiểm tra lại các đường dẫn đã chỉnh trước khi chạy.",
            )}
          </p>
        </div>
      )}

      {summary.unverifiedCount > 0 && (
        <div
          role="status"
          data-testid="studio-scenario-unverified-banner"
          className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              {t(
                summary.unverifiedCount + " step(s) are not matched to a scanned repository endpoint",
                summary.unverifiedCount + " bước chưa khớp endpoint nào được quét từ repo",
              )}
            </p>
            <p>
              {t(
                "You can still save/run custom routes. HTTP 404/405/501 on these paths may mean the route is wrong — check the path instead of blaming service health.",
                "Bạn vẫn có thể lưu/chạy route tùy chỉnh. HTTP 404/405/501 trên các đường dẫn này có thể do sai route — hãy kiểm tra lại đường dẫn thay vì kết luận service lỗi.",
              )}
            </p>
          </div>
        </div>
      )}

      <ol className="space-y-1.5">
        {steps.map((step, index) => {
          const trust = summary.items[index]!;
          const method = String(step.method || "GET").toUpperCase();
          const isWrite = ["POST", "PUT", "PATCH"].includes(method);
          const expected = step.status ?? step.expectedStatus ?? "200";
          const bodyRef = step.bodyReference ?? null;
          const bodyText =
            bodyPreviewByStep?.[index] ?? (bodyRef ? environment?.[bodyRef] : undefined) ?? "";
          const bodyPreview = isWrite ? prettyBodyPreview(bodyText) : "";
          return (
            <li
              key={index}
              data-testid={"studio-scenario-preview-step-" + (index + 1)}
              data-verified={trust.verified ? "true" : "false"}
              data-origin={trust.origin}
              className={
                "space-y-1.5 rounded-md border px-2.5 py-2 text-xs " +
                (trust.verified
                  ? "border-border bg-muted/20"
                  : "border-amber-500/35 bg-amber-500/[0.04]")
              }
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold text-muted-foreground">
                  #{index + 1}
                </span>
                <span
                  className={
                    "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-bold " +
                    (METHOD_CLASS[method] ?? "border-border bg-muted text-foreground")
                  }
                >
                  {method}
                </span>
                <code className="break-all font-mono text-[11.5px] font-semibold text-foreground">
                  {step.path}
                </code>
                <span className="text-muted-foreground">·</span>
                <span className="font-mono text-[11px] text-foreground">{step.service}</span>
                <span className="text-muted-foreground">→</span>
                <span className="font-mono text-[11px] text-foreground">{expected}</span>
                {step.allowClientError !== false && (
                  <span className="text-[10px] text-muted-foreground">
                    {t("(2xx–4xx accepted)", "(chấp nhận 2xx–4xx)")}
                  </span>
                )}
                <span className="ml-auto">
                  <ScenarioStepTrustBadge trust={trust} />
                </span>
              </div>
              {!trust.verified && (
                <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                  {t(trust.messageEn, trust.messageVi)}
                </p>
              )}
              {bodyPreview && (
                <div className="space-y-1">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("Request body preview", "Xem trước body gửi đi")}
                  </p>
                  <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded border bg-background/70 p-2 font-mono text-[10.5px] leading-relaxed text-foreground">
                    {bodyPreview}
                  </pre>
                </div>
              )}
              {isWrite && !bodyPreview && (
                <p className="text-[11px] text-muted-foreground">
                  {t("No request body set yet.", "Chưa có body gửi đi.")}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
