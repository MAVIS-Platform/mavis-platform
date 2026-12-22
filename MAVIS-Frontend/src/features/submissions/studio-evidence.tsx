"use client";

import { useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Download,
  Film,
  Maximize2,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { z } from "zod";
import { useApiQuery, usePermission } from "@/hooks/use-api";
import { DetailPanel } from "@/components/shared/data";
import { ErrorState } from "@/components/shared/request-state";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/locale-context";
import { studioEvidenceProvenanceCaveat } from "@/features/runtime/studio-live-status";
import { stripLegacySubmissionNoise } from "./submission-text";

const evaluationRuleSchema = z
  .object({
    label: z.string(),
    passed: z.boolean(),
    reason: z.string().optional(),
    observedValue: z.number().nullish(),
  })
  .passthrough();

const evaluationTierSchema = z
  .object({
    directObserved: z.array(z.string()).default([]),
    cascadingObserved: z.array(z.string()).default([]),
    directCorrect: z.array(z.string()).default([]),
    cascadingCorrect: z.array(z.string()).default([]),
    tierSwapped: z.array(z.string()).default([]),
    tierAccuracy: z.number(),
  })
  .passthrough();

const evaluationImpactSchema = z
  .object({
    precision: z.number(),
    recall: z.number(),
    f1Score: z.number(),
    truePositives: z.array(z.string()).default([]),
    falsePositives: z.array(z.string()).default([]),
    falseNegatives: z.array(z.string()).default([]),
    tierEvaluation: evaluationTierSchema.nullish(),
  })
  .passthrough();

const impactDetailSchema = z
  .object({
    service: z.string(),
    reasons: z.array(z.string()).default([]),
    errorDeltaPct: z.number().nullish(),
    p95DeltaMs: z.number().nullish(),
    replicasBefore: z.number().nullish(),
    replicasAfter: z.number().nullish(),
  })
  .passthrough();

const scaleSummarySchema = z
  .object({
    requiredLoadRps: z.number().nullish(),
    finalTargetRps: z.number().nullish(),
    finalActualRps: z.number().nullish(),
    p95BeforeMs: z.number().nullish(),
    p95AfterMs: z.number().nullish(),
    errorRateBeforePct: z.number().nullish(),
    errorRateAfterPct: z.number().nullish(),
    targets: z
      .array(
        z
          .object({
            service: z.string(),
            requiredReplicas: z.number(),
            observedReplicas: z.number().nullish(),
            passed: z.boolean(),
          })
          .passthrough(),
      )
      .default([]),
    actionsUsed: z.number().optional(),
    maxActions: z.number().nullish(),
    extraPodsUsed: z.number().optional(),
    maxExtraReplicas: z.number().nullish(),
  })
  .passthrough();

const outageSummarySchema = z
  .object({
    errorRateBeforePct: z.number().nullish(),
    errorRateAfterPct: z.number().nullish(),
    p95BeforeMs: z.number().nullish(),
    p95AfterMs: z.number().nullish(),
    targets: z
      .array(
        z
          .object({
            service: z.string(),
            requiredReplicas: z.number(),
            observedReplicas: z.number().nullish(),
            recovered: z.boolean(),
          })
          .passthrough(),
      )
      .default([]),
    actionsUsed: z.number().optional(),
    maxActions: z.number().nullish(),
    mttrSeconds: z.number().nullish(),
  })
  .passthrough();

const cpuSummarySchema = z
  .object({
    requiredLoadRps: z.number().nullish(),
    finalTargetRps: z.number().nullish(),
    finalActualRps: z.number().nullish(),
    p95BeforeMs: z.number().nullish(),
    p95AfterMs: z.number().nullish(),
    errorRateBeforePct: z.number().nullish(),
    errorRateAfterPct: z.number().nullish(),
    targets: z
      .array(
        z
          .object({
            service: z.string(),
            initialCpuPercent: z.number(),
            observedCpuPercent: z.number().nullish(),
            restored: z.boolean(),
          })
          .passthrough(),
      )
      .default([]),
    actionsUsed: z.number().optional(),
    maxActions: z.number().nullish(),
    mttrSeconds: z.number().nullish(),
  })
  .passthrough();

const exerciseEvaluationSchema = z
  .object({
    exerciseType: z.string().optional(),
    predictionMode: z.string().optional(),
    predictionLocked: z.boolean().optional(),
    predictedServices: z.array(z.string()).optional(),
    observedAffectedServices: z.array(z.string()).optional(),
    missingTargetActions: z.array(z.string()).optional(),
    upstreamDegradationObserved: z.boolean().optional(),
    impactDetails: z.array(impactDetailSchema).optional(),
    impact: evaluationImpactSchema.nullish(),
    scaleSummary: scaleSummarySchema.nullish(),
    outageSummary: outageSummarySchema.nullish(),
    cpuSummary: cpuSummarySchema.nullish(),
    rules: z.array(evaluationRuleSchema).optional(),
    passedRules: z.number().optional(),
    totalRules: z.number().optional(),
    autoScorePercent: z.number().optional(),
    passed: z.boolean().optional(),
  })
  .passthrough();

const studioActionSchema = z
  .object({
    action: z.string(),
    service: z.string().optional(),
    serviceName: z.string().optional(),
    status: z.string().optional(),
    replicas: z.number().nullish(),
    targetReplicas: z.number().nullish(),
    cpuPercent: z.number().nullish(),
    targetRps: z.number().nullish(),
    createdAt: z.string().optional(),
  })
  .passthrough();

const frozenStudio = z
  .object({
      studioEvidence: z
      .object({
        receiptDigest: z.string(),
        receiptSignature: z.string().nullable().optional(),
        actions: z.array(studioActionSchema).optional(),
        prediction: z
          .object({
            predictedServices: z.array(z.string()).optional(),
            directServices: z.array(z.string()).optional(),
            cascadingServices: z.array(z.string()).optional(),
            rationale: z.string().nullish(),
          })
          .passthrough()
          .nullish(),
        requiredTargetActions: z
          .array(
            z
              .object({
                action: z.string().optional(),
                service: z.string(),
              })
              .passthrough(),
          )
          .optional(),
        attemptSummary: z
          .object({
            totalSessions: z.number(),
            currentAttemptNumber: z.number(),
            priorSessionsWithFaults: z.number().default(0),
          })
          .passthrough()
          .nullish(),
        finalExerciseEvaluation: exerciseEvaluationSchema.nullish(),
        snapshots: z.array(
          z
            .object({
              id: z.string(),
              capturedAt: z.string(),
              explanation: z.string(),
              digest: z.string(),
              actions: z.array(studioActionSchema).optional(),
              imageData: z
                .string()
                .refine(
                  (val) =>
                    val.startsWith("data:image/png;base64,") ||
                    val.startsWith("data:image/webp;base64,"),
                )
                .optional(),
              videoData: z
                .string()
                .refine(
                  (val) =>
                    val.startsWith("data:video/webm") || val.startsWith("data:video/mp4"),
                )
                .optional(),
              hasVideo: z.boolean().optional(),
              telemetry: z
                .object({
                  p95LatencyMs: z.number().nullish(),
                  errorRate: z.number().nullish(),
                  rps: z.number().nullish(),
                })
                .passthrough()
                .nullish(),
              prediction: z
                .object({
                  predictedServices: z.array(z.string()).optional(),
                  rationale: z.string().nullish(),
                })
                .passthrough()
                .nullish(),
              exerciseEvaluation: exerciseEvaluationSchema.nullish(),
            })
            .passthrough(),
        ),
      })
      .passthrough(),
  })
  .passthrough();

function formatSnapshotTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale === "vi" ? "vi-VN" : "en-US", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function localizeRuleTarget(target: string, locale: string): string {
  const clean = target.trim();
  if (locale === "vi" && (clean.toUpperCase() === "ALL" || clean.toLowerCase() === "gateway" || clean === "*")) {
    return "toàn hệ thống";
  }
  return clean;
}

function localizeRuleLabel(label: string, locale: string): string {
  if (locale !== "vi") return label;
  return label
    .replace(/^Global error rate\b/i, "Tỉ lệ lỗi toàn hệ thống")
    .replace(/^Global p95 latency\b/i, "Độ trễ p95 toàn hệ thống")
    .replace(/^Replicas\(([^)]+)\)/i, "Số bản sao ($1)")
    .replace(/^Recovered\(([^)]+)\)/i, "Phục hồi service ($1)")
    .replace(/^CPU Restored\(([^)]+)\)/i, "Gỡ giới hạn CPU ($1)")
    .replace(/^CPU_QUOTA\(([^)]+)\)/i, "Hạn mức CPU ($1)")
    .replace(/^REPLICAS\(([^)]+)\)/i, "Số bản sao ($1)")
    .replace(/^ERROR_RATE\(([^)]+)\)/i, (_, tgt: string) => `Tỉ lệ lỗi (${localizeRuleTarget(tgt, locale)})`)
    .replace(/^EDGE_ERROR_RATE\(([^)]+)\)/i, "Tỉ lệ lỗi nhánh ($1)")
    .replace(/^P95_MS\(([^)]+)\)/i, (_, tgt: string) => `Độ trễ p95 (${localizeRuleTarget(tgt, locale)})`)
    .replace(/^P95_DELTA_PCT\(([^)]+)\)/i, (_, tgt: string) => `Giảm độ trễ p95 (${localizeRuleTarget(tgt, locale)})`)
    .replace(/^TRACE_EDGE\(([^)]+)\)/i, "Luồng gọi đã quan sát ($1)")
    .replace(/^Root Cause Diagnosis F1\b/i, "Chẩn đoán nguyên nhân gốc (F1)")
    .replace(/^Change Impact F1\b/i, "Độ chính xác dự đoán (F1)")
    .replace(/^Required target actions executed\b/i, "Thực thi đủ thao tác mục tiêu")
    .replace(/^Active load\b/i, "Tải kiểm thử duy trì")
    .replace(/^LOAD_RPS\(([^)]+)\)/i, "Tải kiểm thử (RPS)")
    .replace(/^Observed trace\b/i, "Luồng gọi đã quan sát")
    .replace(/^Required trace\b/i, "Luồng gọi bắt buộc")
    .replace(/<=/g, "≤")
    .replace(/>=/g, "≥");
}

function localizeRuleReason(reason: string, locale: string): string {
  if (locale !== "vi") return reason;
  return reason
    .replace(
      /^Lock your Change Impact prediction before running the change$/i,
      "Chưa khóa dự đoán ảnh hưởng trước khi chạy thao tác",
    )
    .replace(
      /^Lock your Root Cause diagnosis before recovering the (?:outage|incident)$/i,
      "Chưa khóa chẩn đoán nguyên nhân gốc trước khi phục hồi sự cố",
    )
    .replace(
      /^Lock your Root Cause diagnosis before restoring CPU quota$/i,
      "Chưa khóa chẩn đoán nguyên nhân gốc trước khi gỡ giới hạn CPU",
    )
    .replace(
      /^Run START on the diagnosed service\(s\) to recover the outage$/i,
      "Chưa bấm START trên service đã chẩn đoán để phục hồi sự cố",
    )
    .replace(
      /^Restore CPU quota to 100% on the throttled service\(s\)$/i,
      "Chưa gỡ giới hạn CPU về 100% trên service bị nghẽn",
    )
    .replace(
      /^Remediate the diagnosed outage \(START\) and CPU-throttled service\(s\) \(100% CPU\)$/i,
      "Chưa xử lý đủ sự cố tắt service (START) và gỡ giới hạn CPU (100%) trên các service đã chẩn đoán",
    )
    .replace(
      /^Apply the (?:required )?change action(?:\(s\))? to measure real impact$/i,
      "Chưa thực thi thao tác mục tiêu để đo ảnh hưởng thực tế",
    )
    .replace(
      /^No upstream degradation observed in runtime telemetry.*$/i,
      "Chưa ghi nhận lan truyền lỗi/độ trễ lên các nhánh upstream trong telemetry thực tế",
    )
    .replace(
      /^Executed all (\d+)\/(\d+) required target actions$/i,
      "Đã thực thi đủ $1/$2 thao tác mục tiêu",
    )
    .replace(
      /^Executed (\d+)\/(\d+) target actions \(missing: ([^)]+)\)$/i,
      "Mới chạy $1/$2 thao tác mục tiêu (thiếu: $3)",
    )
    .replace(/^Waiting for impact telemetry$/i, "Đang chờ số liệu telemetry lan truyền")
    .replace(/^No observed samples yet for\s+/i, "Chưa có mẫu quan sát cho ")
    .replace(/^Observed\s+/i, "Thực tế: ")
    .replace(/\(expected\s+([^)]+)\)/i, "(yêu cầu $1)")
    .replace(/<=/g, "≤")
    .replace(/>=/g, "≥");
}

function detectSupportedExerciseLabel(
  latestEval: z.infer<typeof exerciseEvaluationSchema> | null,
  actions: ReadonlyArray<z.infer<typeof studioActionSchema>>,
  t: (en: string, vi?: string) => string,
): string {
  const explicitType = latestEval?.exerciseType?.toUpperCase();
  if (explicitType === "CUSTOM") {
    return t("Compound Exam", "Đề thi tổng hợp");
  }
  if (explicitType === "CHANGE_IMPACT") {
    return t("Change Impact Analysis", "Phân tích ảnh hưởng (Change Impact)");
  }
  if (explicitType === "SCALE_UNDER_LOAD") {
    return t("Load & Horizontal Scaling", "Chịu tải & Scale ngang");
  }
  if (explicitType === "CIRCUIT_BREAKER" || explicitType === "CASCADING_FAILURE") {
    return t("Outage Recovery", "Khôi phục sự cố (Outage Recovery)");
  }
  if (explicitType === "CONFIG_REGRESSION") {
    return t("CPU Bottleneck & Latency", "Tắc nghẽn CPU & Độ trễ");
  }
  if (latestEval?.outageSummary) {
    return t("Outage Recovery", "Khôi phục sự cố (Outage Recovery)");
  }
  if (latestEval?.cpuSummary) {
    return t("CPU Bottleneck & Latency", "Tắc nghẽn CPU & Độ trễ");
  }
  if (latestEval?.scaleSummary) {
    return t("Load & Horizontal Scaling", "Chịu tải & Scale ngang");
  }
  if (latestEval?.impact || latestEval?.predictionLocked) {
    return latestEval?.predictionMode?.toUpperCase() === "ROOT_CAUSE"
      ? t("Outage Recovery", "Khôi phục sự cố (Outage Recovery)")
      : t("Change Impact Analysis", "Phân tích ảnh hưởng (Change Impact)");
  }
  const labels = (latestEval?.rules ?? []).map((r) => r.label.toLowerCase()).join(" ");
  if (labels.includes("replicas") || actions.some((a) => a.action.toUpperCase() === "SCALE")) {
    return t("Load & Horizontal Scaling", "Chịu tải & Scale ngang");
  }
  if (actions.some((a) => a.action.toUpperCase() === "THROTTLE_CPU")) {
    return t("CPU Bottleneck & Latency", "Tắc nghẽn CPU & Độ trễ");
  }
  if (
    actions.some((a) => ["START", "RESUME", "PAUSE", "STOP"].includes(a.action.toUpperCase()))
  ) {
    return t("Outage Recovery", "Khôi phục sự cố (Outage Recovery)");
  }
  return t("Studio Practice", "Thực hành Studio");
}

function downloadDataUrl(filename: string, dataUrl: string) {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.click();
}

export function StudioSubmissionEvidence({
  submissionId,
  available,
  mode = "full",
  showGradedBreakdown = false,
}: {
  submissionId: string;
  available: boolean;
  mode?: "full" | "media" | "assistant" | undefined;
  showGradedBreakdown?: boolean | undefined;
}) {
  const { locale, t } = useLocale();
  const canReview = usePermission("submission:review");
  const canSeeEvaluation = canReview || Boolean(showGradedBreakdown);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    note?: string | undefined;
  } | null>(null);
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);
  const exported = useApiQuery(
    "submissionExport",
    { submissionId },
    { enabled: available && (mode !== "assistant" || canSeeEvaluation) },
  );
  const evidence = frozenStudio.safeParse(exported.data);
  if (!available) return null;
  if (mode === "assistant" && !canSeeEvaluation) return null;

  const snapshots = evidence.success ? evidence.data.studioEvidence.snapshots : [];
  const rawActions = evidence.success
    ? (evidence.data.studioEvidence.actions?.length
        ? evidence.data.studioEvidence.actions
        : [...snapshots].reverse().find((s) => (s.actions?.length ?? 0) > 0)?.actions ?? [])
    : [];
  const actions = rawActions.filter((a) => !a.status || a.status.toUpperCase() === "CONFIRMED");
  const latestEval = evidence.success
    ? (evidence.data.studioEvidence.finalExerciseEvaluation ??
      [...snapshots]
        .reverse()
        .find((snapshot) => snapshot.exerciseEvaluation)?.exerciseEvaluation ??
      null)
    : null;
  const predictionRationale = evidence.success
    ? (evidence.data.studioEvidence.prediction?.rationale?.trim() ||
        [...snapshots]
          .reverse()
          .find((snapshot) => snapshot.prediction?.rationale?.trim())?.prediction?.rationale?.trim() ||
        null)
    : null;
  const requiredTargetActions = evidence.success
    ? (evidence.data.studioEvidence.requiredTargetActions ?? [])
    : [];
  const attemptSummary = evidence.success
    ? (evidence.data.studioEvidence.attemptSummary ?? null)
    : null;
  const throttleAction = actions.find((a) => a.action.toUpperCase() === "THROTTLE_CPU");
  const displayRules =
    latestEval?.rules && latestEval.rules.length > 0
      ? latestEval.rules
      : latestEval?.exerciseType?.toUpperCase() === "CONFIG_REGRESSION" && throttleAction
        ? [
            {
              label: t(
                `CPU throttle executed on ${throttleAction.service ?? throttleAction.serviceName ?? "service"}`,
                `Đã áp dụng giới hạn CPU trên ${throttleAction.service ?? throttleAction.serviceName ?? "service"}`,
              ),
              passed: true,
              reason:
                typeof throttleAction.cpuPercent === "number"
                  ? t(`Quota ${throttleAction.cpuPercent}% CPU`, `Giới hạn ${throttleAction.cpuPercent}% CPU`)
                  : undefined,
            },
          ]
        : [];
  const videoCount = snapshots.filter((s) => Boolean(s.videoData || s.hasVideo)).length;
  const imageCount = snapshots.length - videoCount;
  const exerciseTypeLabel = detectSupportedExerciseLabel(latestEval, actions, t);

  const assistantInner = canSeeEvaluation && evidence.success && (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full border border-indigo-300/80 bg-white px-2.5 py-0.5 text-[11px] font-medium text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {exerciseTypeLabel}
        </span>

        {latestEval && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
            {latestEval.impact && (
              <span className="rounded-full border border-indigo-300 bg-white px-2.5 py-0.5 font-mono text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">
                F1 {Math.round(latestEval.impact.f1Score * 100)}%
              </span>
            )}
            {typeof latestEval.totalRules === "number" && latestEval.totalRules > 0 && (
              <span
                className={`rounded-full border px-2.5 py-0.5 ${
                  latestEval.passed
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                    : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                }`}
              >
                {latestEval.passedRules ?? 0}/{latestEval.totalRules}{" "}
                {t("criteria", "tiêu chí")}
                {typeof latestEval.autoScorePercent === "number"
                  ? ` (${latestEval.autoScorePercent}%)`
                  : ""}
              </span>
            )}
          </div>
        )}
      </div>

      {canReview && attemptSummary && attemptSummary.totalSessions > 1 && (
        <div
          data-testid="studio-attempt-integrity-banner"
          className="rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-2 text-[11.5px] text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <span className="font-semibold">
            {t(
              `Session attempt #${attemptSummary.currentAttemptNumber} of ${attemptSummary.totalSessions}`,
              `Phiên thực hành lần #${attemptSummary.currentAttemptNumber}/${attemptSummary.totalSessions}`,
            )}
          </span>
          {attemptSummary.priorSessionsWithFaults > 0 && (
            <span className="ml-1.5">
              ·{" "}
              {t(
                `${attemptSummary.priorSessionsWithFaults} prior session(s) already locked a prediction or injected faults before this submission.`,
                `Đã có ${attemptSummary.priorSessionsWithFaults} phiên trước đó khóa dự đoán hoặc chạy sự cố trước lần nộp này.`,
              )}
            </span>
          )}
        </div>
      )}

      {requiredTargetActions.length > 0 && (
        <div
          data-testid="studio-required-targets-checklist"
          className="flex flex-wrap items-center gap-1.5 text-[11px]"
        >
          <span className="font-medium text-muted-foreground">
            {t("Required targets:", "Mục tiêu đề yêu cầu:")}
          </span>
          {requiredTargetActions.map((req, idx) => {
            const wantAct = (req.action ?? "").toUpperCase();
            const matched = actions.some(
              (a) =>
                (a.service ?? a.serviceName ?? "") === req.service &&
                (!wantAct || a.action.toUpperCase() === wantAct),
            );
            return (
              <span
                key={`req-${wantAct}-${req.service}-${idx}`}
                className={`rounded-md border px-2 py-0.5 font-mono font-medium ${
                  matched
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                    : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                }`}
              >
                {matched ? "✓" : "✕"} {wantAct ? `${wantAct} ` : ""}
                {req.service}
                {!matched ? ` · ${t("Missing", "Thiếu")}` : ""}
              </span>
            );
          })}
        </div>
      )}

      {actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-medium text-muted-foreground">
            {t("Executed actions:", "Thao tác đã chạy:")}
          </span>
          {actions.length > 6 && (
            <span className="rounded-md border border-dashed px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
              +{actions.length - 6} {t("earlier", "trước đó")}
            </span>
          )}
          {actions.slice(-6).map((act, idx) => {
            const svc = act.service ?? act.serviceName ?? "";
            const reps = act.replicas ?? act.targetReplicas;
            return (
              <span
                key={`${act.action}-${svc}-${idx}`}
                className="rounded-md border bg-background px-2 py-0.5 font-mono font-medium text-foreground"
              >
                {act.action} {svc}
                {typeof reps === "number" ? ` → ×${reps}` : ""}
                {typeof act.cpuPercent === "number" ? ` (${act.cpuPercent}% CPU)` : ""}
                {typeof act.targetRps === "number" ? ` (${act.targetRps} RPS)` : ""}
              </span>
            );
          })}
        </div>
      )}

      {latestEval?.impact && (
        <div className="space-y-1.5 rounded-lg border bg-background p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              {latestEval.predictionMode?.toUpperCase() === "ROOT_CAUSE"
                ? t(
                    "Root cause diagnosis vs. planted faults",
                    "Chẩn đoán nguyên nhân gốc so với sự cố đã cài",
                  )
                : t(
                    "Prediction / diagnosis vs. observed runtime",
                    "Dự đoán / chẩn đoán so với thực tế chạy Docker",
                  )}
            </span>
            <span className="font-mono font-semibold text-foreground">
              P {Math.round(latestEval.impact.precision * 100)}% · R{" "}
              {Math.round(latestEval.impact.recall * 100)}% · F1{" "}
              {Math.round(latestEval.impact.f1Score * 100)}%
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {latestEval.impact.truePositives.map((svc) => (
              <span
                key={`tp-${svc}`}
                className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                {svc} ✓ {t("Correct", "Đúng")}
              </span>
            ))}
            {latestEval.impact.falsePositives.map((svc) => (
              <span
                key={`fp-${svc}`}
                className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
              >
                {svc} · {t("Extra", "Dư")}
              </span>
            ))}
            {latestEval.impact.falseNegatives.map((svc) => (
              <span
                key={`fn-${svc}`}
                className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
              >
                {svc} · {t("Missed", "Thiếu")}
              </span>
            ))}
          </div>
          {predictionRationale && (
            <p className="rounded border bg-muted/25 px-2.5 py-1.5 text-xs text-foreground">
              <span className="font-semibold text-muted-foreground">
                {t("Student hypothesis:", "Giả thuyết sinh viên:")}{" "}
              </span>
              {predictionRationale}
            </p>
          )}
          {latestEval.impact.tierEvaluation && (
            <div
              data-testid="studio-tier-priority-breakdown"
              className="rounded border bg-muted/20 px-2.5 py-1.5 text-[11px] text-foreground"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-muted-foreground">
                  {t("Hop 1 / Hop 2+ priority check:", "Đối chiếu tầng ưu tiên Hop 1 / Hop 2+:")}
                </span>
                <span className="font-mono font-semibold">
                  {Math.round(latestEval.impact.tierEvaluation.tierAccuracy * 100)}%
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
                <span>
                  {t("Observed Hop 1:", "Thực tế Tầng 1:")}{" "}
                  <code className="font-mono text-foreground">
                    {latestEval.impact.tierEvaluation.directObserved.join(", ") || t("None", "Không có")}
                  </code>
                </span>
                <span>
                  {t("Observed Hop 2+:", "Thực tế Tầng 2+:")}{" "}
                  <code className="font-mono text-foreground">
                    {latestEval.impact.tierEvaluation.cascadingObserved.join(", ") || t("None", "Không có")}
                  </code>
                </span>
                {latestEval.impact.tierEvaluation.tierSwapped.length > 0 && (
                  <span className="text-amber-700 dark:text-amber-300">
                    {t("Swapped tier:", "Nhầm tầng:")}{" "}
                    <code className="font-mono">
                      {latestEval.impact.tierEvaluation.tierSwapped.join(", ")}
                    </code>
                  </span>
                )}
              </div>
            </div>
          )}
          {latestEval.impactDetails && latestEval.impactDetails.length > 0 && (
            <details className="rounded border bg-muted/15 px-2.5 py-1.5 text-[11px]">
              <summary className="cursor-pointer font-medium text-muted-foreground">
                {t(
                  `Runtime impact evidence (${latestEval.impactDetails.length} services)`,
                  `Bằng chứng ảnh hưởng Docker (${latestEval.impactDetails.length} dịch vụ)`,
                )}
              </summary>
              <ul className="mt-1.5 space-y-1 font-mono text-[10.5px] text-foreground">
                {latestEval.impactDetails.map((item) => (
                  <li key={`detail-${item.service}`} className="flex flex-wrap items-baseline gap-1.5">
                    <span className="font-semibold">{item.service}:</span>
                    {typeof item.errorDeltaPct === "number" && (
                      <span className="text-rose-700 dark:text-rose-300">
                        +{item.errorDeltaPct}% err
                      </span>
                    )}
                    {typeof item.p95DeltaMs === "number" && (
                      <span className="text-amber-700 dark:text-amber-300">
                        +{item.p95DeltaMs}ms p95
                      </span>
                    )}
                    {typeof item.replicasBefore === "number" && typeof item.replicasAfter === "number" && (
                      <span>
                        {item.replicasBefore}→{item.replicasAfter}x
                      </span>
                    )}
                    {item.reasons.length > 0 && (
                      <span className="text-muted-foreground">({item.reasons.join(", ")})</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {latestEval?.scaleSummary && (
        <div
          data-testid="studio-scale-runtime-summary"
          className="space-y-2 rounded-lg border bg-background p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-muted-foreground">
              {t("Scale-Out runtime verification", "Đối chiếu chịu tải & Scale thực tế")}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              {typeof latestEval.scaleSummary.actionsUsed === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  {t("Changes", "Can thiệp")}: {latestEval.scaleSummary.actionsUsed}
                  {typeof latestEval.scaleSummary.maxActions === "number"
                    ? `/${latestEval.scaleSummary.maxActions}`
                    : ""}
                </span>
              )}
              {typeof latestEval.scaleSummary.extraPodsUsed === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  {t("Extra pods", "Pod mở rộng")}: +{latestEval.scaleSummary.extraPodsUsed}
                  {typeof latestEval.scaleSummary.maxExtraReplicas === "number"
                    ? `/+${latestEval.scaleSummary.maxExtraReplicas}`
                    : ""}
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-1.5 sm:grid-cols-3 text-[11px]">
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Sustained Load", "Tải duy trì")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.scaleSummary.finalTargetRps === "number"
                  ? `${latestEval.scaleSummary.finalTargetRps} RPS`
                  : "—"}
                {typeof latestEval.scaleSummary.requiredLoadRps === "number"
                  ? ` (${t("min", "yêu cầu")} ${latestEval.scaleSummary.requiredLoadRps})`
                  : ""}
              </span>
              {typeof latestEval.scaleSummary.finalActualRps === "number" && (
                <span className="block font-mono text-[10px] text-muted-foreground">
                  {t("Actual", "Thực đo")}: {latestEval.scaleSummary.finalActualRps} req/s
                </span>
              )}
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("p95 Before → After Scale", "p95 Trước → Sau Scale")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.scaleSummary.p95BeforeMs === "number" &&
                typeof latestEval.scaleSummary.p95AfterMs === "number"
                  ? `${Math.round(latestEval.scaleSummary.p95BeforeMs)} → ${Math.round(latestEval.scaleSummary.p95AfterMs)} ms`
                  : typeof latestEval.scaleSummary.p95AfterMs === "number"
                    ? `${Math.round(latestEval.scaleSummary.p95AfterMs)} ms`
                    : "—"}
              </span>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Error Before → After Scale", "Lỗi Trước → Sau Scale")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.scaleSummary.errorRateBeforePct === "number" &&
                typeof latestEval.scaleSummary.errorRateAfterPct === "number"
                  ? `${latestEval.scaleSummary.errorRateBeforePct}% → ${latestEval.scaleSummary.errorRateAfterPct}%`
                  : typeof latestEval.scaleSummary.errorRateAfterPct === "number"
                    ? `${latestEval.scaleSummary.errorRateAfterPct}%`
                    : "—"}
              </span>
            </div>
          </div>

          {latestEval.scaleSummary.targets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-muted-foreground">
                {t("Scale targets:", "Mục tiêu Scale:")}
              </span>
              {latestEval.scaleSummary.targets.map((tgt) => (
                <span
                  key={`scale-tgt-${tgt.service}`}
                  className={`rounded-md border px-2 py-0.5 font-mono font-medium ${
                    tgt.passed
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                  }`}
                >
                  {tgt.passed ? "✓" : "✕"} {tgt.service} ≥ {tgt.requiredReplicas}x
                  {typeof tgt.observedReplicas === "number"
                    ? ` (${t("actual", "thực tế")} ${tgt.observedReplicas}x)`
                    : ""}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {latestEval?.outageSummary && (
        <div
          data-testid="studio-outage-runtime-summary"
          className="space-y-2 rounded-lg border bg-background p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-muted-foreground">
              {t("Outage Recovery runtime verification", "Đối chiếu khôi phục sự cố thực tế")}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              {typeof latestEval.outageSummary.actionsUsed === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  {t("Changes", "Can thiệp")}: {latestEval.outageSummary.actionsUsed}
                  {typeof latestEval.outageSummary.maxActions === "number"
                    ? `/${latestEval.outageSummary.maxActions}`
                    : ""}
                </span>
              )}
              {typeof latestEval.outageSummary.mttrSeconds === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  MTTR: {latestEval.outageSummary.mttrSeconds}s
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-1.5 sm:grid-cols-3 text-[11px]">
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Error Before → After Recovery", "Lỗi Trước → Sau phục hồi")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.outageSummary.errorRateBeforePct === "number" &&
                typeof latestEval.outageSummary.errorRateAfterPct === "number"
                  ? `${latestEval.outageSummary.errorRateBeforePct}% → ${latestEval.outageSummary.errorRateAfterPct}%`
                  : typeof latestEval.outageSummary.errorRateAfterPct === "number"
                    ? `${latestEval.outageSummary.errorRateAfterPct}%`
                    : "—"}
              </span>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("p95 Before → After Recovery", "p95 Trước → Sau phục hồi")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.outageSummary.p95BeforeMs === "number" &&
                typeof latestEval.outageSummary.p95AfterMs === "number"
                  ? `${Math.round(latestEval.outageSummary.p95BeforeMs)} → ${Math.round(latestEval.outageSummary.p95AfterMs)} ms`
                  : typeof latestEval.outageSummary.p95AfterMs === "number"
                    ? `${Math.round(latestEval.outageSummary.p95AfterMs)} ms`
                    : "—"}
              </span>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Services Recovered", "Service đã phục hồi")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {latestEval.outageSummary.targets.filter((tgt) => tgt.recovered).length}/
                {latestEval.outageSummary.targets.length}
              </span>
            </div>
          </div>

          {latestEval.outageSummary.targets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-muted-foreground">
                {t("Planted outage services:", "Service tắt sẵn:")}
              </span>
              {latestEval.outageSummary.targets.map((tgt) => (
                <span
                  key={`outage-tgt-${tgt.service}`}
                  className={`rounded-md border px-2 py-0.5 font-mono font-medium ${
                    tgt.recovered
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                  }`}
                >
                  {tgt.recovered ? "✓" : "✕"} {tgt.service}{" "}
                  {tgt.recovered
                    ? `UP (${tgt.observedReplicas ?? 1}x)`
                    : `DOWN (${tgt.observedReplicas ?? 0}x)`}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {latestEval?.cpuSummary && (
        <div
          data-testid="studio-cpu-runtime-summary"
          className="space-y-2 rounded-lg border bg-background p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-muted-foreground">
              {t("CPU Degradation runtime verification", "Đối chiếu gỡ nghẽn CPU thực tế")}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              {typeof latestEval.cpuSummary.actionsUsed === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  {t("Changes", "Can thiệp")}: {latestEval.cpuSummary.actionsUsed}
                  {typeof latestEval.cpuSummary.maxActions === "number"
                    ? `/${latestEval.cpuSummary.maxActions}`
                    : ""}
                </span>
              )}
              {typeof latestEval.cpuSummary.mttrSeconds === "number" && (
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
                  MTTR: {latestEval.cpuSummary.mttrSeconds}s
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-1.5 sm:grid-cols-4 text-[11px]">
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Sustained Load", "Tải duy trì")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.cpuSummary.finalTargetRps === "number"
                  ? `${latestEval.cpuSummary.finalTargetRps} RPS`
                  : "—"}
                {typeof latestEval.cpuSummary.requiredLoadRps === "number"
                  ? ` (${t("min", "yêu cầu")} ${latestEval.cpuSummary.requiredLoadRps})`
                  : ""}
              </span>
              {typeof latestEval.cpuSummary.finalActualRps === "number" && (
                <span className="block font-mono text-[10px] text-muted-foreground">
                  {t("Actual", "Thực đo")}: {latestEval.cpuSummary.finalActualRps} req/s
                </span>
              )}
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("p95 Before → After Fix", "p95 Trước → Sau gỡ CPU")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.cpuSummary.p95BeforeMs === "number" &&
                typeof latestEval.cpuSummary.p95AfterMs === "number"
                  ? `${Math.round(latestEval.cpuSummary.p95BeforeMs)} → ${Math.round(latestEval.cpuSummary.p95AfterMs)} ms`
                  : typeof latestEval.cpuSummary.p95AfterMs === "number"
                    ? `${Math.round(latestEval.cpuSummary.p95AfterMs)} ms`
                    : "—"}
              </span>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("Error Before → After Fix", "Lỗi Trước → Sau gỡ CPU")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {typeof latestEval.cpuSummary.errorRateBeforePct === "number" &&
                typeof latestEval.cpuSummary.errorRateAfterPct === "number"
                  ? `${latestEval.cpuSummary.errorRateBeforePct}% → ${latestEval.cpuSummary.errorRateAfterPct}%`
                  : typeof latestEval.cpuSummary.errorRateAfterPct === "number"
                    ? `${latestEval.cpuSummary.errorRateAfterPct}%`
                    : "—"}
              </span>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                {t("CPU Quotas Restored", "Service đã gỡ CPU")}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {latestEval.cpuSummary.targets.filter((tgt) => tgt.restored).length}/
                {latestEval.cpuSummary.targets.length}
              </span>
            </div>
          </div>

          {latestEval.cpuSummary.targets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-muted-foreground">
                {t("Throttled services:", "Service bị bóp CPU:")}
              </span>
              {latestEval.cpuSummary.targets.map((tgt) => (
                <span
                  key={`cpu-tgt-${tgt.service}`}
                  className={`rounded-md border px-2 py-0.5 font-mono font-medium ${
                    tgt.restored
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                  }`}
                >
                  {tgt.restored ? "✓" : "✕"} {tgt.service} {tgt.initialCpuPercent}% →{" "}
                  {typeof tgt.observedCpuPercent === "number" ? `${tgt.observedCpuPercent}%` : "—"}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {displayRules.length > 0 && (
        <ul className="space-y-1.5 rounded-lg border bg-background p-3">
          {displayRules.map((rule, index) => (
            <li
              key={`${rule.label}-${index}`}
              className="flex items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <span
                  className={`mr-1.5 font-bold ${
                    rule.passed
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {rule.passed ? "✓" : "✕"}
                </span>
                <span className="font-medium text-foreground">
                  {localizeRuleLabel(rule.label, locale)}
                </span>
                {rule.reason && (
                  <span className="ml-1.5 text-muted-foreground">
                    · {localizeRuleReason(rule.reason, locale)}
                  </span>
                )}
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  rule.passed
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {rule.passed ? t("Pass", "Đạt") : t("Fail", "Chưa đạt")}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!latestEval && (
        <p className="text-xs text-muted-foreground">
          {t(
            "This lab has no automated check rules — review the student's written answer, screenshots, and video to grade.",
            "Bài thực hành này không bật tiêu chí kiểm tra tự động — giảng viên chấm dựa trên bài viết và ảnh/video minh chứng.",
          )}
        </p>
      )}
    </div>
  );

  if (mode === "assistant") {
    if (!canSeeEvaluation) return null;
    if (!exported.isPending && !exported.isError && !latestEval) return null;
    return (
      <details
        open={!canReview}
        data-testid={canReview ? "studio-lecturer-assistant" : "studio-student-graded-breakdown"}
        className="rounded-xl border border-indigo-200 bg-indigo-50/45 p-3 text-xs dark:border-indigo-900 dark:bg-indigo-950/25"
      >
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-semibold text-indigo-950 dark:text-indigo-200">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            {canReview
              ? t("Studio automated check", "Hỗ trợ kiểm tra Studio")
              : t("Studio grading breakdown", "Kết quả đối chiếu đáp án Studio")}
          </span>
          {latestEval && typeof latestEval.totalRules === "number" && latestEval.totalRules > 0 && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                latestEval.passed
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
              }`}
            >
              {latestEval.passedRules ?? 0}/{latestEval.totalRules}{" "}
              {t("criteria", "tiêu chí")}
            </span>
          )}
        </summary>
        <div className="mt-3 border-t border-indigo-200/70 pt-3 dark:border-indigo-900/70">
          {exported.isPending ? (
            <p className="text-xs text-muted-foreground">
              {t("Loading automated Studio checks…", "Đang tải kiểm tra Studio…")}
            </p>
          ) : exported.isError ? (
            <ErrorState error={exported.error} />
          ) : (
            assistantInner
          )}
        </div>
      </details>
    );
  }

  const mediaBody = (
    <>
      {exported.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Loading snapshots and videos…", "Đang tải ảnh chụp & video thực hành…")}
        </p>
      )}
      {exported.isError && <ErrorState error={exported.error} />}
      {evidence.success && snapshots.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              {videoCount > 0 ? (
                <Film className="size-3.5" aria-hidden="true" />
              ) : (
                <Camera className="size-3.5" aria-hidden="true" />
              )}
              {videoCount > 0
                ? t(
                    `${imageCount} snapshot${imageCount === 1 ? "" : "s"} · ${videoCount} video${videoCount === 1 ? "" : "s"} from the Studio session`,
                    `${imageCount} ảnh chụp · ${videoCount} video từ phiên thực hành Studio`,
                  )
                : t(
                    `${snapshots.length} snapshot${snapshots.length === 1 ? "" : "s"} captured during the Studio session`,
                    `${snapshots.length} ảnh chụp từ phiên thực hành Studio của sinh viên`,
                  )}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              {t("Snapshot integrity verified by MAVIS", "Đã xác thực toàn vẹn ảnh chụp bởi MAVIS")}
            </span>
          </div>

          {snapshots.map((snapshot, index) => {
            const note = stripLegacySubmissionNoise(snapshot.explanation);
            const isVideo = Boolean(snapshot.videoData);
            const title = isVideo
              ? t(`Studio Video #${index + 1}`, `Video Studio #${index + 1}`)
              : t(`Snapshot #${index + 1}`, `Ảnh chụp #${index + 1}`);

            return (
              <figure
                key={snapshot.id}
                className="overflow-hidden rounded-xl border bg-card shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3.5 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                        isVideo
                          ? "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                          : "bg-sky-500/15 text-sky-800 dark:text-sky-300"
                      }`}
                    >
                      {isVideo ? (
                        <Film className="size-3" aria-hidden="true" />
                      ) : (
                        <Camera className="size-3" aria-hidden="true" />
                      )}
                      {title}
                    </span>
                    <span className="text-muted-foreground">
                      {formatSnapshotTime(snapshot.capturedAt, locale)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isVideo && snapshot.videoData && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        onClick={() =>
                          downloadDataUrl(
                            `studio-video-${index + 1}.${snapshot.videoData!.includes("mp4") ? "mp4" : "webm"}`,
                            snapshot.videoData!,
                          )
                        }
                      >
                        <Download className="mr-1 size-3" aria-hidden="true" />
                        {t("Download video", "Tải video")}
                      </Button>
                    )}
                    {!isVideo && snapshot.imageData && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            setLightbox({
                              src: snapshot.imageData!,
                              title,
                              note: note || undefined,
                            })
                          }
                        >
                          <Maximize2 className="mr-1 size-3" aria-hidden="true" />
                          {t("Zoom", "Phóng to")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            downloadDataUrl(
                              `studio-snapshot-${index + 1}.${snapshot.imageData!.startsWith("data:image/webp") ? "webp" : "png"}`,
                              snapshot.imageData!,
                            )
                          }
                        >
                          <Download className="mr-1 size-3" aria-hidden="true" />
                          {t("Download", "Tải ảnh")}
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {isVideo && snapshot.videoData ? (
                  <div className="bg-muted/20 p-2.5">
                    <video
                      controls
                      playsInline
                      preload="metadata"
                      poster={snapshot.imageData}
                      src={snapshot.videoData}
                      aria-label={title}
                      className="max-h-[540px] w-full rounded-lg border bg-black"
                    />
                  </div>
                ) : snapshot.imageData ? (
                  <div className="bg-muted/15 p-2">
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          src: snapshot.imageData!,
                          title,
                          note: note || undefined,
                        })
                      }
                      className="group relative block w-full cursor-zoom-in overflow-hidden rounded-lg border bg-background text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      aria-label={t(`Zoom ${title}`, `Phóng to ${title}`)}
                    >
                      <img
                        src={snapshot.imageData}
                        alt={title}
                        width={1440}
                        height={860}
                        className="h-auto w-full object-contain transition-transform duration-150 group-hover:scale-[1.005]"
                      />
                    </button>
                  </div>
                ) : null}

                <figcaption className="space-y-1.5 border-t bg-background/80 px-3.5 py-2.5">
                  {note && (
                    <>
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {t("Student note when capturing", "Ghi chú của sinh viên lúc chụp")}
                      </p>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                        {note}
                      </p>
                    </>
                  )}
                  <p
                    data-testid="submission-snapshot-provenance-caveat"
                    className="text-[11px] leading-relaxed text-muted-foreground"
                  >
                    <span className="font-semibold">{t("Edge evidence: ", "Bằng chứng cạnh: ")}</span>
                    {studioEvidenceProvenanceCaveat(locale === "vi" ? "vi" : "en")}
                  </p>
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {mode === "full" && canReview && evidence.success && (
        <section
          aria-label={t(
            "Automated grading assistant (Lecturer only)",
            "Hỗ trợ chấm tự động cho Giảng viên",
          )}
          className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/45 p-4 text-xs dark:border-indigo-900 dark:bg-indigo-950/25"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-950 dark:text-indigo-200">
              <Sparkles className="size-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              {t("Studio automated check", "Hỗ trợ kiểm tra Studio")}
            </span>
          </div>
          {assistantInner}
        </section>
      )}

      {mode === "media" ? (
        mediaBody
      ) : (
        <DetailPanel
          title={t("Studio evidence (Snapshots & Videos)", "Minh chứng Studio (Ảnh & Video)")}
        >
          {mediaBody}
        </DetailPanel>
      )}

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={() => setLightbox(null)}
        >
          <div
            className="relative flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5">
              <span className="text-sm font-semibold">{lightbox.title}</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    downloadDataUrl(
                      `${lightbox.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${lightbox.src.startsWith("data:image/webp") ? "webp" : "png"}`,
                      lightbox.src,
                    )
                  }
                >
                  <Download className="mr-1.5 size-3.5" aria-hidden="true" />
                  {t("Download image", "Tải ảnh")}
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t("Close preview", "Đóng xem ảnh")}
                  onClick={() => setLightbox(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/20 p-3">
              <img
                src={lightbox.src}
                alt={lightbox.title}
                className="block max-h-[calc(92vh-148px)] w-auto max-w-full rounded-lg border object-contain"
              />
            </div>
            {lightbox.note && (
              <p className="shrink-0 border-t bg-muted/20 px-4 py-2.5 text-xs text-foreground">
                {lightbox.note}
              </p>
            )}
            <p
              data-testid="submission-snapshot-lightbox-provenance-caveat"
              className="shrink-0 border-t bg-muted/20 px-4 py-2 text-[11px] leading-relaxed text-muted-foreground"
            >
              {studioEvidenceProvenanceCaveat(locale === "vi" ? "vi" : "en")}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
