"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Lock, Play, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/i18n/locale-context";
import type { Response } from "@/lib/api/contracts";

type Studio = Response<"studioState">;
type StudioActionKind = "START" | "STOP" | "SCALE" | "PAUSE" | "RESUME" | "THROTTLE_CPU" | "SET_LOAD";

type PrescribedChange = {
  action?: string;
  service?: string;
  replicas?: number | null;
  cpuPercent?: number | null;
  targetRps?: number | null;
};

// Human-readable action verb for the prescribed-action button; the wire value stays uppercase in EN.
function prescribedActionLabel(action: string | undefined, t: (enText: string, viText?: string) => string) {
  switch ((action ?? "").toUpperCase()) {
    case "START":
      return t("START", "KHỞI ĐỘNG");
    case "STOP":
      return t("STOP", "DỪNG");
    case "PAUSE":
      return t("PAUSE", "TẠM DỪNG");
    case "RESUME":
      return t("RESUME", "TIẾP TỤC");
    case "SCALE":
      return t("SCALE", "NHÂN BẢN");
    case "THROTTLE_CPU":
      return t("THROTTLE CPU", "BÓP CPU");
    case "SET_LOAD":
      return t("SET LOAD", "ĐẶT TẢI");
    default:
      return action ?? "";
  }
}

/**
 * C2 Change Impact prediction lock + live Precision/Recall/F1 diff + C3 Declarative Pass Criteria checklist.
 */
export function StudioExercisePanel({
  data,
  services,
  busy,
  submittingPrediction,
  onLockPrediction,
  onRunPrescribedChange,
  isLight = false,
}: {
  data: Studio;
  services: readonly string[];
  busy: boolean;
  submittingPrediction: boolean;
  onLockPrediction: (
    predictedServices: string[],
    rationale: string,
    tiers?: { directServices: string[]; cascadingServices: string[] },
  ) => Promise<void> | void;
  onRunPrescribedChange: (
    action: StudioActionKind,
    service: string,
    replicas?: number,
    cpuPercent?: number,
    targetRps?: number,
  ) => Promise<void> | void;
  isLight?: boolean | undefined;
}) {
  const { t } = useLocale();
  const [selectedPredicted, setSelectedPredicted] = useState<string[]>([]);
  const [hopByService, setHopByService] = useState<Record<string, number>>({});
  const [hopCount, setHopCount] = useState<number>(2);
  const [activeHop, setActiveHop] = useState<number>(1);
  const [rationale, setRationale] = useState("");

  const evaluation = data.exerciseEvaluation;
  const prediction = data.prediction;
  const criteria = data.exerciseCriteria as
    | {
        exerciseType?: string;
        predictionRequired?: boolean;
        blindMode?: boolean;
        predictionMode?: string;
        targetChangeAction?: PrescribedChange | null;
        targetChangeActions?: PrescribedChange[] | null;
      }
    | null
    | undefined;

  const hasConfirmedAction = data.actions.some((a) => a.status === "CONFIRMED");
  const predictionLocked = Boolean(prediction?.predictedServices?.length);
  const predictionRequired = Boolean(evaluation?.predictionRequired || criteria?.predictionRequired);
  const predictionMode = String(
    criteria?.predictionMode ?? evaluation?.predictionMode ?? "BLAST_RADIUS",
  ).toUpperCase();
  const isRootCauseMode = predictionMode === "ROOT_CAUSE";
  const exerciseType = (criteria?.exerciseType ?? evaluation?.exerciseType ?? "").toUpperCase();
  const isCompoundIncident =
    isRootCauseMode || Boolean(criteria?.blindMode);
  const isScaleUnderLoad = exerciseType === "SCALE_UNDER_LOAD";
  const isCpuDegradation = exerciseType === "CONFIG_REGRESSION";
  const isCompoundExam = exerciseType === "CUSTOM";
  const isOutageRecovery =
    exerciseType === "CIRCUIT_BREAKER" ||
    (!isCompoundExam && isCompoundIncident && !isCpuDegradation);
  // Scale-Out, Outage Recovery, CPU Degradation, and Compound Exam use manual Docker controls within Budget rather than 1-click shortcut buttons.
  const prescribedList: PrescribedChange[] =
    isOutageRecovery || isCpuDegradation || isScaleUnderLoad || isCompoundExam
      ? []
      : criteria?.targetChangeActions && criteria.targetChangeActions.length > 0
        ? criteria.targetChangeActions.filter((item) => Boolean(item?.action && item?.service))
        : criteria?.targetChangeAction?.action && criteria?.targetChangeAction?.service
          ? [criteria.targetChangeAction]
          : [];
  const prescribedTargetSet = new Set(
    prescribedList.map((item) => item.service).filter((s): s is string => Boolean(s)),
  );
  const isPrescribedDone = (item: PrescribedChange) =>
    Boolean(
      item.action &&
        item.service &&
        data.actions.some(
          (a) =>
            a.status === "CONFIRMED" &&
            a.action.toUpperCase() === item.action?.toUpperCase() &&
            a.service === item.service,
        ),
    );
  const canLockPrediction =
    !busy &&
    !submittingPrediction &&
    !predictionLocked &&
    !hasConfirmedAction &&
    data.executionStatus === "RUNNING";
  const [predictionError, setPredictionError] = useState(false);

  useEffect(() => {
    setSelectedPredicted([]);
    setHopByService({});
    setHopCount(2);
    setActiveHop(1);
    setRationale("");
    setPredictionError(false);
  }, [data.sessionId]);

  const toggleService = (svc: string) => {
    setPredictionError(false);
    if (isRootCauseMode) {
      setSelectedPredicted((prev) =>
        prev.includes(svc) ? prev.filter((item) => item !== svc) : [...prev, svc],
      );
      return;
    }
    const existingHop = hopByService[svc];
    if (selectedPredicted.includes(svc) && existingHop === activeHop) {
      setSelectedPredicted((prev) => prev.filter((item) => item !== svc));
      setHopByService((prev) => {
        const next = { ...prev };
        delete next[svc];
        return next;
      });
      return;
    }
    if (!selectedPredicted.includes(svc)) {
      setSelectedPredicted((prev) => [...prev, svc]);
    }
    setHopByService((prev) => ({ ...prev, [svc]: activeHop }));
  };

  const removeHop = (hopToRemove: number) => {
    if (hopToRemove < 3) return;
    setSelectedPredicted((prev) => prev.filter((svc) => (hopByService[svc] ?? 1) !== hopToRemove));
    setHopByService((prev) => {
      const next: Record<string, number> = {};
      for (const [svc, h] of Object.entries(prev)) {
        if (h === hopToRemove) continue;
        next[svc] = h > hopToRemove ? h - 1 : h;
      }
      return next;
    });
    setHopCount((prev) => Math.max(2, prev - 1));
    setActiveHop((prev) =>
      prev === hopToRemove ? Math.max(1, hopToRemove - 1) : prev > hopToRemove ? prev - 1 : prev,
    );
  };

  const handleLock = () => {
    if (selectedPredicted.length === 0) {
      setPredictionError(true);
      return;
    }
    setPredictionError(false);
    if (isRootCauseMode) {
      void onLockPrediction(selectedPredicted, rationale);
      return;
    }
    const direct = selectedPredicted.filter((svc) => (hopByService[svc] ?? 1) === 1);
    const indirect = selectedPredicted
      .filter((svc) => (hopByService[svc] ?? 1) >= 2)
      .sort((a, b) => (hopByService[a] ?? 2) - (hopByService[b] ?? 2));
    const ordered = [...direct, ...indirect];
    const usedHops = [...new Set(ordered.map((svc) => hopByService[svc] ?? 1))].sort((a, b) => a - b);
    const tierParts = usedHops.map((hop) => {
      const svcs = ordered.filter((svc) => (hopByService[svc] ?? 1) === hop);
      const label = hop === 1 ? "Hop 1 (Direct)" : `Hop ${hop}`;
      return `${label}: ${svcs.join(", ")}`;
    });
    const combinedRationale = [
      tierParts.length > 0 ? `[${tierParts.join(" | ")}]` : null,
      rationale.trim() || null,
    ]
      .filter(Boolean)
      .join(" — ");
    void onLockPrediction(ordered, combinedRationale, {
      directServices: direct,
      cascadingServices: indirect,
    });
  };

  const runPrescribedItem = (item: PrescribedChange) => {
    if (!item.action || !item.service) return;
    const kind = item.action.toUpperCase() as StudioActionKind;
    void onRunPrescribedChange(
      kind,
      item.service,
      item.replicas ?? undefined,
      item.cpuPercent ?? undefined,
      item.targetRps ?? undefined,
    );
  };

  // Scale-Out, direct Blind Outage Recovery, and direct Blind CPU Degradation use direct Docker controls;
  // hide this panel when there is no interactive prediction or prescribed-action widget to render.
  if (
    (isScaleUnderLoad || isOutageRecovery || isCpuDegradation) &&
    !predictionRequired &&
    !predictionLocked &&
    prescribedList.length === 0
  ) {
    return null;
  }

  return (
    <section
      aria-label={t("Studio Exercise", "Nhiệm vụ thực hành Studio")}
      className={`space-y-2.5 rounded-xl border p-3 text-xs ${
        isLight
          ? "border-indigo-200 bg-indigo-50/55 text-slate-900"
          : "border-indigo-500/30 bg-slate-900/75 text-slate-100"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${
            isLight ? "text-indigo-900" : "text-indigo-200"
          }`}
        >
          <Target className={`size-3.5 ${isLight ? "text-indigo-600" : "text-indigo-400"}`} aria-hidden="true" />
          {predictionRequired || predictionLocked
            ? isRootCauseMode
              ? t("Root Cause Diagnosis", "Chẩn đoán nguyên nhân gốc")
              : t("Change Impact Prediction", "Dự đoán phạm vi ảnh hưởng")
            : t("Lab Exercise Action", "Thao tác bài thực hành")}
        </span>
        {isRootCauseMode && !predictionLocked && data.executionStatus === "RUNNING" && (
          <span
            data-testid="studio-blind-mode-badge"
            className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              isLight
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-rose-500/40 bg-rose-500/15 text-rose-200"
            }`}
          >
            {t("Blind Mode", "Chế độ mù")}
          </span>
        )}
      </div>

      {/* Step 1: Student Change Impact Prediction (auto-check grading is reserved exclusively for Lecturer grading) */}
      {(predictionRequired || predictionLocked) &&
        (predictionLocked ? (
          <div
            className={`space-y-1.5 rounded-lg border p-2.5 ${
              isLight
                ? "border-indigo-200 bg-white"
                : "border-indigo-500/25 bg-indigo-950/30"
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  isLight ? "text-indigo-800" : "text-indigo-200"
                }`}
              >
                <Lock className={`size-3 ${isLight ? "text-indigo-600" : "text-indigo-400"}`} aria-hidden="true" />
                {isRootCauseMode
                  ? t("Diagnosis locked", "Đã khóa chẩn đoán")
                  : t("Prediction locked", "Đã khóa dự đoán")}
              </span>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {prediction?.predictedServices.length ?? 0}{" "}
                {prediction?.predictedServices.length === 1
                  ? t("service", "dịch vụ")
                  : t("services", "dịch vụ")}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {prediction?.predictedServices.map((svc) => (
                <span
                  key={svc}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${
                    isLight
                      ? "border-indigo-200 bg-indigo-50 text-indigo-800"
                      : "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                  }`}
                >
                  {svc}
                </span>
              ))}
            </div>
            {prediction?.rationale?.trim() && (
              <p
                className={`rounded border px-2 py-1 text-[11px] leading-snug ${
                  isLight
                    ? "border-slate-200 bg-slate-50 text-slate-700"
                    : "border-slate-700/80 bg-slate-900/70 text-slate-200"
                }`}
              >
                <span className="font-semibold">{t("Hypothesis:", "Giả thuyết:")} </span>
                {prediction.rationale.trim()}
              </p>
            )}
            <p className={`text-[10.5px] ${isLight ? "text-slate-600" : "text-slate-400"}`}>
              {t(
                "Saved with your lab submission for Lecturer review.",
                "Đã lưu kèm bài làm để Giảng viên đối chiếu khi chấm.",
              )}
            </p>
          </div>
        ) : (
          <div
            className={`space-y-1.5 rounded-lg border p-2.5 ${
              isLight
                ? "border-slate-200 bg-white"
                : "border-slate-800 bg-slate-950/60"
            }`}
          >
            <p className={`text-[11px] ${isLight ? "text-slate-600" : "text-slate-300"}`}>
              {hasConfirmedAction
                ? t(
                    "A change was already applied before locking a prediction.",
                    "Bạn đã chạy thao tác trước khi khóa dự đoán.",
                  )
                : isRootCauseMode
                  ? isCpuDegradation
                    ? t(
                        "1. Open Service Telemetry (p95 Latency) & Trace Waterfall (CPU quota & container stats stay masked until diagnosed), then select the CPU-throttled service(s) before fixing:",
                        "1. Mở Thông số dịch vụ (độ trễ p95) & Trace Waterfall (chỉ số CPU/quota đang ẩn), sau đó chọn đúng service bị bóp CPU trước khi sửa:",
                      )
                    : isCompoundExam
                      ? t(
                          "1. Inspect Logs (5xx/connection errors), Service Telemetry (p95 Latency), and Trace Waterfall (3D faults & CPU/RAM stats stay masked), then select all root-cause service(s) before remediating:",
                          "1. Kiểm tra Log (lỗi 5xx/kết nối), Thông số dịch vụ (độ trễ p95) và Trace Waterfall (trạng thái 0x và CPU/RAM đang ẩn), sau đó chọn đủ các service nguyên nhân gốc trước khi sửa:",
                        )
                      : t(
                          "1. Open Logs & Trace Waterfall and RED charts (3D faults stay hidden until diagnosed), then select the root-cause service(s) before fixing:",
                          "1. Mở Log, Trace Waterfall và biểu đồ lỗi (trạng thái lỗi trên 3D đang ẩn), sau đó chọn đúng service nguyên nhân gốc trước khi sửa:",
                        )
                  : t(
                      "1. Predict which services will degrade before applying a fault/change:",
                      "1. Chọn các service dự kiến bị ảnh hưởng trước khi thao tác:",
                    )}
            </p>
            {!hasConfirmedAction && (
              <>
                {!isRootCauseMode && (() => {
                  const hopColor = (hop: number, selected: boolean) => {
                    if (!selected) {
                      return isLight
                        ? "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                        : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600";
                    }
                    if (hop === 1) {
                      return isLight
                        ? "border-amber-400 bg-amber-50 text-amber-900"
                        : "border-amber-400/60 bg-amber-500/20 text-amber-200";
                    }
                    if (hop === 2) {
                      return isLight
                        ? "border-indigo-400 bg-indigo-50 text-indigo-900"
                        : "border-indigo-400/60 bg-indigo-500/25 text-indigo-100";
                    }
                    if (hop === 3) {
                      return isLight
                        ? "border-violet-400 bg-violet-50 text-violet-900"
                        : "border-violet-400/60 bg-violet-500/25 text-violet-100";
                    }
                    return isLight
                      ? "border-sky-400 bg-sky-50 text-sky-900"
                      : "border-sky-400/60 bg-sky-500/25 text-sky-100";
                  };
                  const hopDot = (hop: number) =>
                    hop === 1
                      ? "bg-amber-500"
                      : hop === 2
                        ? "bg-indigo-500"
                        : hop === 3
                          ? "bg-violet-500"
                          : "bg-sky-500";
                  const hopTabs = Array.from({ length: hopCount }, (_, i) => i + 1);
                  return (
                    <div
                      data-testid="studio-prediction-tier-toggle"
                      className={`space-y-1.5 rounded-md border p-2 ${
                        isLight ? "border-slate-200/90 bg-slate-50/70" : "border-slate-800 bg-slate-900/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[10px] font-semibold uppercase tracking-wide ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                          {t("Step A · Choose Hop", "Bước A · Chọn tầng Hop")}
                        </span>
                        <button
                          type="button"
                          data-testid="studio-add-hop-btn"
                          onClick={() => {
                            const next = hopCount + 1;
                            setHopCount(next);
                            setActiveHop(next);
                          }}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                            isLight
                              ? "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                              : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          }`}
                        >
                          + {t("Hop", "Tầng")} {hopCount + 1}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {hopTabs.map((hop) => {
                          const countInHop = selectedPredicted.filter((s) => (hopByService[s] ?? 1) === hop).length;
                          const isCurrent = activeHop === hop;
                          return (
                            <span
                              key={`hop-tab-${hop}`}
                              className={`inline-flex items-center rounded-md border text-[10.5px] font-semibold transition ${hopColor(hop, isCurrent)}`}
                            >
                              <button
                                type="button"
                                aria-pressed={isCurrent}
                                onClick={() => setActiveHop(hop)}
                                className="inline-flex items-center gap-1.5 px-2 py-1"
                              >
                                <span className={`size-1.5 rounded-full ${hopDot(hop)}`} aria-hidden="true" />
                                <span>{t(`Hop ${hop}`, `Tầng ${hop}`)}</span>
                                {countInHop > 0 && (
                                  <span className="rounded bg-black/15 px-1 font-mono text-[9.5px]">
                                    {countInHop}
                                  </span>
                                )}
                              </button>
                              {hop >= 3 && (
                                <button
                                  type="button"
                                  data-testid={`studio-remove-hop-${hop}`}
                                  aria-label={t(`Remove Hop ${hop}`, `Xóa Tầng ${hop}`)}
                                  title={t(`Remove Hop ${hop}`, `Xóa Tầng ${hop}`)}
                                  onClick={() => removeHop(hop)}
                                  className="pr-1.5 pl-0.5 py-1 text-[11px] leading-none opacity-65 hover:opacity-100"
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
                <div className="space-y-1.5 pt-0.5">
                  {!isRootCauseMode && (
                    <span className={`block text-[10px] font-semibold uppercase tracking-wide ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                      {t(`Step B · Pick services for Hop ${activeHop}`, `Bước B · Chọn service cho Tầng ${activeHop}`)}
                    </span>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {(isRootCauseMode
                      ? services
                      : services.filter((svc) => !prescribedTargetSet.has(svc))
                    ).map((svc) => {
                      const active = selectedPredicted.includes(svc);
                      const hop = !isRootCauseMode && active ? (hopByService[svc] ?? 1) : null;
                      const chipTone =
                        hop === 1
                          ? isLight
                            ? "border-amber-500 bg-amber-50 text-amber-900"
                            : "border-amber-400 bg-amber-500/25 text-amber-100"
                          : hop === 2
                            ? isLight
                              ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                              : "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                            : hop === 3
                              ? isLight
                                ? "border-violet-500 bg-violet-50 text-violet-900"
                                : "border-violet-400 bg-violet-500/25 text-violet-100"
                              : hop && hop >= 4
                                ? isLight
                                  ? "border-sky-500 bg-sky-50 text-sky-900"
                                  : "border-sky-400 bg-sky-500/25 text-sky-100"
                                : active
                                  ? isLight
                                    ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                                    : "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                                  : isLight
                                    ? "border-slate-300 bg-slate-50 text-slate-700 hover:border-slate-400"
                                    : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500";
                      return (
                        <button
                          key={svc}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleService(svc)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors ${chipTone}`}
                        >
                          <span>{svc}</span>
                          {hop != null && (
                            <span className="rounded bg-black/15 px-1 text-[9px] font-bold">
                              H{hop}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Input
                  value={rationale}
                  maxLength={1800}
                  onChange={(e) => setRationale(e.target.value)}
                  placeholder={t("Short hypothesis (optional)…", "Giả thuyết ngắn gọn (tùy chọn)…")}
                  className={`h-7 text-[11px] ${
                    isLight
                      ? "border-slate-300 bg-white text-slate-900"
                      : "border-slate-800 bg-slate-900 text-slate-100"
                  }`}
                />
                {predictionError && (
                  <p role="alert" className="text-[11px] font-medium text-rose-500">
                    {t(
                      "Select at least one affected service.",
                      "Chọn ít nhất một khối dự kiến bị ảnh hưởng.",
                    )}
                  </p>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={!canLockPrediction}
                  onClick={handleLock}
                  className="h-7 w-full bg-indigo-600 text-[11px] text-white hover:bg-indigo-500"
                >
                  <Lock className="mr-1 size-3" aria-hidden="true" />
                  {submittingPrediction
                    ? t("Locking…", "Đang khóa…")
                    : `${
                        isRootCauseMode
                          ? t("Lock Diagnosis", "Khóa chẩn đoán")
                          : t("Lock Prediction", "Khóa dự đoán")
                      } (${selectedPredicted.length})`}
                </Button>
              </>
            )}
          </div>
        ))}

      {/* Step 2: Show remediation cue only after diagnosis lock (avoids contradicting locked Docker buttons) */}
      {data.executionStatus === "RUNNING" && isCompoundExam && !(predictionRequired && !predictionLocked) ? (
        <div
          data-testid="studio-compound-exercise-guide"
          className={`space-y-1 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
            isLight
              ? "border-indigo-200 bg-indigo-50/75 text-indigo-950"
              : "border-indigo-500/35 bg-indigo-950/35 text-indigo-200"
          }`}
        >
          <p className="font-semibold">
            {t(
              "Phase 2: Capture Snapshot #1 (Before), then resolve all planted faults & scale targets",
              "Pha 2: Chụp Snapshot #1 (Before), sau đó xử lý đủ các sự cố và mục tiêu Scale của đề",
            )}
          </p>
          <p className="opacity-90">
            {typeof data.minLoadRps === "number" && data.minLoadRps >= 5
              ? t(
                  `3D faults & CPU/RAM stats are revealed (sustained load floor >= ${data.minLoadRps} RPS). Capture Snapshot #1 first, Start any 0x service, restore CPU to 100%, and Scale required targets within your Budget/Quota, wait for telemetry to settle, then capture Snapshot #2.`,
                  `Trạng thái lỗi 3D và CPU/RAM đã mở khóa (mức tải tối thiểu >= ${data.minLoadRps} RPS). Chụp Snapshot #1 trước, Start các service 0x, gỡ giới hạn CPU về 100% và Scale các mục tiêu yêu cầu trong ngân sách/kho pod, chờ telemetry ổn định rồi chụp Snapshot #2.`,
                )
              : t(
                  "3D faults & CPU/RAM stats are revealed. Capture Snapshot #1 first, Start any 0x service, restore CPU to 100%, and Scale required targets within your Budget/Quota, wait for telemetry to settle, then capture Snapshot #2.",
                  "Trạng thái lỗi 3D và CPU/RAM đã mở khóa. Chụp Snapshot #1 trước, Start các service 0x, gỡ giới hạn CPU về 100% và Scale các mục tiêu yêu cầu trong ngân sách/kho pod, chờ telemetry ổn định rồi chụp Snapshot #2.",
                )}
          </p>
        </div>
      ) : data.executionStatus === "RUNNING" && isCpuDegradation && !(predictionRequired && !predictionLocked) ? (
        <div
          data-testid="studio-cpu-exercise-guide"
          className={`space-y-1 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
            isLight
              ? "border-violet-200 bg-violet-50/75 text-violet-950"
              : "border-violet-500/35 bg-violet-950/35 text-violet-200"
          }`}
        >
          <p className="font-semibold">
            {t(
              "Phase 2: Capture Snapshot #1 (Before), then restore CPU quota to 100% on every throttled service",
              "Pha 2: Chụp Snapshot #1 (Before), sau đó gỡ giới hạn CPU về 100% cho toàn bộ service bị nghẽn",
            )}
          </p>
          <p className="opacity-90">
            {t(
              "CPU quota badges & container stats are now revealed. Capture Snapshot #1 first, select each throttled service and click CPU 100% below within your Change Budget, wait for p95 latency to stabilize, then capture Snapshot #2.",
              "Chỉ số giới hạn CPU và CPU/RAM container đã hé lộ. Hãy chụp Snapshot #1 trước, chọn từng service bị bóp CPU và bấm CPU 100% bên dưới trong ngân sách lệnh, chờ độ trễ p95 ổn định rồi chụp Snapshot #2.",
            )}
          </p>
        </div>
      ) : data.executionStatus === "RUNNING" && isOutageRecovery && !(predictionRequired && !predictionLocked) ? (
        <div
          data-testid="studio-outage-exercise-guide"
          className={`space-y-1 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
            isLight
              ? "border-rose-200 bg-rose-50/70 text-rose-900"
              : "border-rose-500/35 bg-rose-950/35 text-rose-200"
          }`}
        >
          <p className="font-semibold">
            {t(
              "Phase 2: Capture Snapshot #1 (Before), then recover every crashed (0x) service",
              "Pha 2: Chụp Snapshot #1 (Before), sau đó khởi động lại toàn bộ service tắt (0x)",
            )}
          </p>
          <p className="opacity-90">
            {isCompoundIncident && exerciseType !== "CIRCUIT_BREAKER"
              ? t(
                  "3D faults & CPU/RAM stats are now revealed. Capture Snapshot #1, repair every stopped (0x) or throttled service with the Docker controls below, wait for telemetry to settle, then capture Snapshot #2.",
                  "Trạng thái lỗi 3D và CPU/RAM đã mở khóa. Hãy chụp Snapshot #1, sửa toàn bộ service tắt (0x) hoặc nghẽn CPU bằng bảng Docker bên dưới, chờ telemetry ổn định rồi chụp Snapshot #2.",
                )
              : t(
                  "Red 0x blocks are now revealed on the 3D topology. Capture Snapshot #1 first, select each 0x service and click Start below within your Change Budget, wait for telemetry to stabilize, then capture Snapshot #2.",
                  "Các khối đỏ (0x) đã hé lộ trên sơ đồ 3D. Hãy chụp Snapshot #1 trước, chọn từng service 0x và bấm Khởi động (Start) trong ngân sách lệnh, chờ telemetry ổn định rồi chụp Snapshot #2.",
                )}
          </p>
        </div>
      ) : (
        prescribedList.length > 0 &&
        data.executionStatus === "RUNNING" && (
          <div className="space-y-1.5">
            {prescribedList.length > 1 && (
              <div className="flex items-center justify-between text-[10.5px] font-medium text-muted-foreground">
                <span>{t("Required target actions", "Thao tác mục tiêu bắt buộc")}</span>
                <span className="font-mono font-semibold">
                  {prescribedList.filter((item) => isPrescribedDone(item)).length}/{prescribedList.length}
                </span>
              </div>
            )}
            {prescribedList.map((item, idx) => {
              const done = isPrescribedDone(item);
              return (
                <Button
                  key={`${item.action}:${item.service}:${idx}`}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={done || busy || (predictionRequired && !predictionLocked)}
                  onClick={() => runPrescribedItem(item)}
                  className={`h-8 w-full whitespace-nowrap px-2.5 font-mono text-[11px] ${
                    done
                      ? isLight
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                      : isLight
                        ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="mr-1.5 size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Play className="mr-1.5 size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {prescribedActionLabel(item.action, t)} {item.service}
                    {item.cpuPercent ? ` (${item.cpuPercent}%)` : ""}
                    {item.targetRps ? ` (${item.targetRps} RPS)` : ""}
                    {item.replicas ? ` (×${item.replicas})` : ""}
                  </span>
                </Button>
              );
            })}
          </div>
        )
      )}
    </section>
  );
}
