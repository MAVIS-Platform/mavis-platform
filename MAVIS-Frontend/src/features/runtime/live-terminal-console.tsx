"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowDown, Search, Terminal } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Response } from "@/lib/api/contracts";
import { getStoredLocale } from "@/lib/errors/error-messages";
import { useLocale } from "@/lib/i18n/locale-context";
import { TraceWaterfallPanel } from "./studio-red-charts";
import { STUDIO_STYLES, type StudioStyleId } from "./studio-styles";

type Studio = Response<"studioState">;

export type TerminalLogLevel = "ERROR" | "WARN" | "INFO" | "PLAIN";

export type TerminalLogEntry = {
  id: string;
  seq: number;
  service: string;
  sourceLabel: string;
  timestampMs: number | null;
  timestampLabel: string;
  level: TerminalLogLevel;
  message: string;
  isNoise?: boolean;
  isAction?: boolean;
  friendlyMessage?: string;
};

const SERVICE_COLORS_DARK = [
  { text: "text-cyan-400", dot: "bg-cyan-400" },
  { text: "text-emerald-400", dot: "bg-emerald-400" },
  { text: "text-amber-300", dot: "bg-amber-300" },
  { text: "text-violet-400", dot: "bg-violet-400" },
  { text: "text-pink-400", dot: "bg-pink-400" },
  { text: "text-sky-300", dot: "bg-sky-300" },
] as const;

const SERVICE_COLORS_LIGHT = [
  { text: "text-cyan-700", dot: "bg-cyan-600" },
  { text: "text-emerald-700", dot: "bg-emerald-600" },
  { text: "text-amber-700", dot: "bg-amber-600" },
  { text: "text-violet-700", dot: "bg-violet-600" },
  { text: "text-pink-700", dot: "bg-pink-600" },
  { text: "text-sky-700", dot: "bg-sky-600" },
] as const;

const SYSTEM_SERVICE_COLORS_DARK: Record<string, { text: string; dot: string }> = {
  "mavis-runner": { text: "text-indigo-300", dot: "bg-indigo-400" },
  "otel-collector": { text: "text-amber-300", dot: "bg-amber-400" },
};

const SYSTEM_SERVICE_COLORS_LIGHT: Record<string, { text: string; dot: string }> = {
  "mavis-runner": { text: "text-indigo-700", dot: "bg-indigo-600" },
  "otel-collector": { text: "text-amber-700", dot: "bg-amber-600" },
};

const COMPOSE_PREFIX_RE = /^([a-zA-Z0-9_.-]+)\s*\|\s*(.*)$/;
const ISO_TS_RE =
  /^\[?(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s+(.*)$/;
const OTEL_AGENT_TS_RE =
  /^\[otel\.javaagent\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})[:.,](\d{1,3})\s*([+-]\d{2}:?\d{2}|Z)?\]\s*(.*)$/i;
const CLOCK_TS_RE = /^(\d{2}:\d{2}:\d{2}(?:[.,]\d{1,3})?)\s+(.*)$/;
const ERROR_LINE_RE =
  /\b(ERROR|FATAL|SEVERE|PANIC|EXCEPTION|ECONNREFUSED|OOMKILLED|CRASHED)\b/i;
const STACK_LINE_RE = /^\s*(at\s+[\w.$<>]+\(|Caused by:|\.\.\.\s+\d+\s+more)/;
const WARN_LINE_RE =
  /\b(WARN|WARNING|DEPRECATED|TIMEOUT|TIMED OUT|RETRYING|CIRCUIT[\s_-]?OPEN)\b/i;
const INFO_LINE_RE = /\b(INFO|STARTED|LISTENING|READY|HEALTHY|BOOTED)\b/i;
const JVM_CDS_NOISE_RE = /^OpenJDK 64-Bit Server VM warning:\s*Sharing is only supported/i;
const BOOT_NOISE_RE =
  /^(Picked up JAVA_TOOL_OPTIONS:|OpenJDK 64-Bit Server VM warning:\s*Sharing is only supported|\[otel\.javaagent\].*VersionLogger|ATTRIBUTES_EVENTS_AND_SPAN_NAMES_OMITTED_FOR_REDACTION$|MISSING_PARENT_SPAN$)|No active profile set, falling back to|opentelemetry-javaagent\s*-\s*version/i;

function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function isBootNoiseMessage(message: string): boolean {
  return BOOT_NOISE_RE.test(message.trim());
}

export function explainRuntimeDiagnostic(raw: string, locale: string = getStoredLocale()): string | null {
  const text = raw.trim();
  const isVi = locale === "vi";
  if (!text) return null;
  if (/BACKEND_RESTART_RECOVERY/i.test(text)) {
    return isVi
      ? "Phiên Docker trước đã dừng do máy chủ khởi động lại khi cập nhật. Bấm Chạy Docker để mở phiên mới."
      : "Previous Docker session stopped because the backend server restarted during deployment. Click Run to start a fresh Docker session.";
  }
  const imgMatch = text.match(/LOCAL_IMAGE_MISSING[:_]([A-Za-z0-9._-]+)/i);
  if (imgMatch) {
    const svc = imgMatch[1]!;
    return isVi
      ? `Máy chủ Runner chưa có Docker image cho dịch vụ "${svc}". Giảng viên hãy vào Cài đặt Studio -> Đồng bộ Docker để build lại trước khi chạy.`
      : `Runner host does not have the Docker image for "${svc}". Ask your lecturer to open Studio Setup -> Sync Docker to build images first.`;
  }
  if (/LOCAL_IMAGE_MISSING|SANDBOX_IMAGE_MISSING/i.test(text)) {
    return isVi
      ? "Máy chủ Runner chưa có đủ Docker image cho bài Lab. Giảng viên hãy vào Cài đặt Studio -> Đồng bộ Docker để build lại image."
      : "Runner host is missing required sandbox Docker images. Ask your lecturer to run Sync Docker in Studio Setup.";
  }
  if (/DOCKER_UP_OUT_OF_MEMORY|EXIT_137|\bOOM\b/i.test(text)) {
    return isVi
      ? "Container bị dừng đột ngột do vượt quá giới hạn bộ nhớ RAM (OOM 137). Hãy giảm bớt tải probe, giảm số replica hoặc nhờ Giảng viên tăng giới hạn RAM trong hồ sơ Runtime."
      : "A container stopped unexpectedly because it exceeded its RAM limit (OOM 137). Lower probe load/replicas or ask the lecturer to raise the memory limit.";
  }
  const exitedMatch = text.match(/CONTAINER_EXITED[:_]([A-Za-z0-9._-]+)(?::(\d+))?/i);
  if (exitedMatch) {
    const svc = exitedMatch[1]!;
    const code = exitedMatch[2] ? ` (exit ${exitedMatch[2]})` : "";
    return isVi
      ? `Container "${svc}" tự thoát ngoài dự kiến${code}. Hãy mở tab Log & Trace của dịch vụ này để xem lỗi khởi động hoặc thiếu biến môi trường.`
      : `Container "${svc}" exited unexpectedly${code}. Check its Logs & Traces output for startup or environment errors.`;
  }
  const readyMatch = text.match(/READINESS_FAILED[:_]([A-Za-z0-9._-]+)/i);
  if (readyMatch) {
    const svc = readyMatch[1]!;
    return isVi
      ? `Dịch vụ "${svc}" đã khởi chạy nhưng cổng kiểm tra sức khỏe (readiness probe) không phản hồi kịp thời gian. Hãy xem log khởi động của "${svc}" bên dưới.`
      : `Service "${svc}" started but its health readiness probe failed to respond in time. Inspect startup logs for "${svc}".`;
  }
  if (/DOCKER_UP_FAILED|DOCKER_UPDATE_FAILED/i.test(text)) {
    return isVi
      ? "Docker Compose chưa khởi chạy hoặc cập nhật được container trên máy chủ Runner. Hãy kiểm tra dòng lỗi chi tiết bên dưới rồi bấm Chạy lại."
      : "Docker Compose failed to start or update lab containers on the Runner host. Review the diagnostic lines below and click Run to retry.";
  }
  if (/DOCKER_DAEMON_UNAVAILABLE/i.test(text)) {
    return isVi
      ? "Không thể kết nối tới dịch vụ Docker (Docker daemon đang tắt hoặc không phản hồi). Vui lòng kiểm tra dịch vụ Docker trên Runner rồi thử lại."
      : "Cannot connect to Docker daemon on the Runner host. Check Runner service status and try again.";
  }
  if (/OCI_RUNTIME_UNAVAILABLE/i.test(text)) {
    return isVi
      ? "Môi trường chạy container bảo mật (OCI / gVisor runtime) chưa sẵn sàng trên máy chủ Runner. Hãy liên hệ Quản trị viên kiểm tra cấu hình nút Runner."
      : "Container isolation runtime (OCI / gVisor) is unavailable on the Runner host. Contact your administrator to verify Runner setup.";
  }
  if (/RUNNER_DISPATCH_TIMEOUT/i.test(text)) {
    return isVi
      ? "Máy chủ Runner không kịp tiếp nhận phiên Studio trong thời gian chờ. Hãy bấm Chạy để khởi chạy lại phiên mới."
      : "No Runner claimed this Studio session within the dispatch timeout. Click Run to launch a new session.";
  }
  if (/RUNNER_LOST_RECOVERY_REQUIRED|RUNNER_HEARTBEAT_LOST/i.test(text)) {
    return isVi
      ? "Mất tín hiệu từ máy chủ Runner giữa phiên chạy nên hệ thống đã thu hồi container an toàn. Bấm Chạy để mở phiên Studio mới."
      : "Runner heartbeat was lost mid-session and resources were cleaned up safely. Click Run to start a new Studio session.";
  }
  if (/INSTRUMENTATION_BUNDLE_UNAVAILABLE|INSTRUMENTATION_VERSION_MISMATCH/i.test(text)) {
    return isVi
      ? "Gói thu thập OpenTelemetry trên máy chủ Runner bị thiếu hoặc lệch phiên bản. Giảng viên/Quản trị viên cần đồng bộ lại volume telemetry."
      : "The OpenTelemetry instrumentation volume on the Runner host is missing or mismatched. Ask an operator to resync instrumentation.";
  }
  if (/PREFLIGHT_FAILED/i.test(text)) {
    return isVi
      ? "Cấu hình docker-compose của bài Lab không vượt qua kiểm tra an toàn trước khi chạy. Giảng viên hãy kiểm tra lại Bước 5 trong thiết lập Studio."
      : "The Lab docker-compose configuration failed Runner preflight validation. Ask the lecturer to check Studio setup.";
  }
  if (/LIVE_PROBE_UNAVAILABLE/i.test(text)) {
    return isVi
      ? "Không thể khởi chạy bộ phát tải HTTP kiểm thử (probe) trong phiên Studio. Hãy thử kết nối lại hoặc khởi chạy phiên mới."
      : "The live HTTP probe runner could not be started or queried in this Studio session. Retry launching a new session.";
  }
  if (/REPLICA_BOUNDS_EXCEEDED/i.test(text)) {
    return isVi
      ? "Số lượng bản sao (replica) phải nằm trong khoảng từ 1 đến 3. Vui lòng chọn số lượng hợp lệ."
      : "Replica count must be between 1 and 3.";
  }
  if (/CPU_THROTTLE_BOUNDS_EXCEEDED/i.test(text)) {
    return isVi
      ? "Giới hạn CPU phải nằm trong khoảng từ 10% đến 100%. Vui lòng chỉnh lại thông số hợp lệ."
      : "CPU throttle limit must be between 10% and 100%.";
  }
  if (/LOAD_BOUNDS_EXCEEDED/i.test(text)) {
    return isVi
      ? "Tải phát sinh (probe RPS) phải nằm trong khoảng từ 1 đến 50 RPS. Hãy nhập lại giá trị hợp lệ."
      : "Probe load (target RPS) must be between 1 and 50 RPS.";
  }
  if (/ENV_OVERRIDE_INVALID/i.test(text)) {
    return isVi
      ? "Biến môi trường thay đổi nằm ngoài danh sách cho phép hoặc chứa giá trị không hợp lệ cho dịch vụ này."
      : "The environment override key or value is not allowed for this service.";
  }
  if (/SWAP_IMAGE_INVALID/i.test(text)) {
    return isVi
      ? "Phiên bản Docker image thay thế không nằm trong danh sách an toàn được cấu hình sẵn cho bài Lab."
      : "The alternate image is not in the approved list for this service.";
  }
  if (/ACK_DELIVERY_FAILED/i.test(text)) {
    return isVi
      ? "Container đã chạy xong thao tác nhưng phản hồi xác nhận về máy chủ bị gián đoạn tạm thời. Hãy làm mới trạng thái hoặc kiểm tra lại telemetry hiện tại."
      : "The action executed on Runner, but acknowledgement delivery failed temporarily. Refresh state to verify live telemetry.";
  }
  if (/ACTION_TIMEOUT/i.test(text)) {
    return isVi
      ? "Thao tác Docker vượt quá thời gian chờ phản hồi hoặc container không kịp Ready. Hãy kiểm tra log dịch vụ rồi thử lại."
      : "Docker action timed out before completing or passing health checks. Inspect service logs and try again.";
  }
  if (/DOCKER_ACTION_FAILED/i.test(text)) {
    return isVi
      ? "Thao tác Docker trên container gặp sự cố khi thực thi. Hãy xem chi tiết log dịch vụ bên dưới trước khi thử lại."
      : "The Docker action encountered an execution error on the Runner host. Inspect container logs below before retrying.";
  }
  if (/STUDIO_MAX_DURATION_AUTO_FINISHED/i.test(text)) {
    return isVi
      ? "Phiên Docker đã đạt thời lượng tối đa và tự động niêm phong minh chứng. Hãy kiểm tra biên nhận hoặc bấm Chạy để mở phiên mới."
      : "Docker session reached its maximum session lease and automatically sealed your confirmed evidence. Review your receipt or click Run for a new session.";
  }
  if (/TIMED_?OUT|SESSION_TIMED_OUT/i.test(text)) {
    return isVi
      ? "Phiên Docker đã hết thời gian chờ hoặc không hoạt động nên được dọn sạch. Bấm Chạy để mở phiên mới."
      : "Docker session timed out or became inactive and was cleaned up. Click Run to launch a new session.";
  }
  if (/STUDIO_QUEUE_FULL|QUEUE_INACTIVE/i.test(text)) {
    return isVi
      ? "Tất cả slot Runner đang bận hoặc tab tạm ngưng khi xếp hàng. Bấm Chạy lại để vào hàng đợi."
      : "All Runner slots were busy or the tab stayed inactive while queued. Click Run again to rejoin the queue.";
  }
  if (/^ATTRIBUTES_EVENTS_AND_SPAN_NAMES_OMITTED_FOR_REDACTION$/i.test(text)) {
    return isVi
      ? "Bộ lọc bảo mật OTel đang bật: các thuộc tính nhạy cảm trong span đã được ẩn."
      : "OTel privacy filter active: sensitive span attributes and event payloads are redacted.";
  }
  if (/^MISSING_PARENT_SPAN$/i.test(text)) {
    return isVi
      ? "Thu thập một phần OTel trace (span con đến trước span cha gốc)."
      : "Partial OTel trace captured (child span arrived before root parent span).";
  }
  return null;
}

export function parseTimestampPrefix(line: string): {
  timestampMs: number | null;
  timestampLabel: string;
  body: string;
} {
  const otelMatch = line.match(OTEL_AGENT_TS_RE);
  if (otelMatch) {
    const dateTime = otelMatch[1]!.replace(" ", "T");
    const millis = otelMatch[2]!.padEnd(3, "0").slice(0, 3);
    const rawTz = otelMatch[3] ?? "Z";
    const tz =
      rawTz === "Z"
        ? "Z"
        : rawTz.includes(":")
          ? rawTz
          : `${rawTz.slice(0, 3)}:${rawTz.slice(3)}`;
    const parsed = new Date(`${dateTime}.${millis}${tz}`);
    const ms = parsed.getTime();
    const rest = (otelMatch[4] ?? "").trim();
    const cleanedBody = rest ? `[otel.javaagent] ${rest}` : "[otel.javaagent]";
    if (Number.isFinite(ms)) {
      return {
        timestampMs: ms,
        timestampLabel: formatClock(parsed),
        body: cleanedBody,
      };
    }
    return {
      timestampMs: null,
      timestampLabel: otelMatch[1]!.slice(11, 19),
      body: cleanedBody,
    };
  }
  const isoMatch = line.match(ISO_TS_RE);
  if (isoMatch) {
    const normalized = isoMatch[1]!.replace(",", ".").replace(" ", "T");
    // Linux container logs emit UTC timestamps without an explicit Z suffix; treat bare ISO as UTC.
    const rawTs = /([zZ]|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
    const parsed = new Date(rawTs);
    const ms = parsed.getTime();
    if (Number.isFinite(ms)) {
      return {
        timestampMs: ms,
        timestampLabel: formatClock(parsed),
        body: isoMatch[2] ?? "",
      };
    }
    const timePart = isoMatch[1]!.slice(11, 19);
    return { timestampMs: null, timestampLabel: timePart, body: isoMatch[2] ?? "" };
  }
  const clockMatch = line.match(CLOCK_TS_RE);
  if (clockMatch) {
    return {
      timestampMs: null,
      timestampLabel: clockMatch[1]!.slice(0, 8),
      body: clockMatch[2] ?? "",
    };
  }
  return { timestampMs: null, timestampLabel: "", body: line };
}

/** Strict weak ordering (null timestamps last) so interleaved container + runner logs never violate transitivity. */
export function compareTerminalEntries(
  a: Pick<TerminalLogEntry, "timestampMs" | "seq">,
  b: Pick<TerminalLogEntry, "timestampMs" | "seq">,
): number {
  const aTs = a.timestampMs ?? Number.MAX_SAFE_INTEGER;
  const bTs = b.timestampMs ?? Number.MAX_SAFE_INTEGER;
  if (aTs !== bTs) return aTs - bTs;
  return a.seq - b.seq;
}

function classifyLogLevel(
  message: string,
  previousLevel: TerminalLogLevel,
): TerminalLogLevel {
  if (JVM_CDS_NOISE_RE.test(message)) return "PLAIN";
  if (STACK_LINE_RE.test(message)) {
    return previousLevel === "WARN" ? "WARN" : "ERROR";
  }
  if (ERROR_LINE_RE.test(message)) return "ERROR";
  if (WARN_LINE_RE.test(message)) return "WARN";
  if (INFO_LINE_RE.test(message)) return "INFO";
  return "PLAIN";
}

function safeMetric(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? Number(value.toFixed(2)).toString()
    : "—";
}

export function buildTerminalEntries(
  data: Studio,
  diagnosticLines: readonly string[] = [],
  locale = "en",
): TerminalLogEntry[] {
  const entries: TerminalLogEntry[] = [];
  let seq = 0;

  const observedParsed = data.telemetry?.observedAt ? new Date(data.telemetry.observedAt) : null;
  const observedAtMs =
    observedParsed && Number.isFinite(observedParsed.getTime()) ? observedParsed.getTime() : null;
  const observedClockLabel = observedAtMs !== null ? formatClock(new Date(observedAtMs)) : "";

  for (const svc of data.telemetry?.services ?? []) {
    if (!svc.logs?.trim()) continue;
    const rawLines = svc.logs.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const parsedLines = rawLines.map((rawLine) => {
      const trimmedEnd = rawLine.trimEnd();
      const prefixMatch = trimmedEnd.match(COMPOSE_PREFIX_RE);
      const sourceLabel = prefixMatch ? prefixMatch[1]! : svc.service;
      const afterPrefix = prefixMatch ? prefixMatch[2]! : trimmedEnd;
      const parsed = parseTimestampPrefix(afterPrefix);
      return { sourceLabel, ...parsed };
    });
    const firstContainerTsMs =
      parsedLines.find((item) => item.timestampMs !== null)?.timestampMs ?? null;
    let lastTsMs: number | null = firstContainerTsMs;
    let lastLevel: TerminalLogLevel = "PLAIN";
    for (const item of parsedLines) {
      const effectiveTs = item.timestampMs ?? lastTsMs;
      if (item.timestampMs !== null) lastTsMs = item.timestampMs;
      const effectiveLabel =
        item.timestampLabel ||
        (effectiveTs !== null ? formatClock(new Date(effectiveTs)) : observedClockLabel);
      const level = classifyLogLevel(item.body, lastLevel);
      lastLevel = level;
      const noise = isBootNoiseMessage(item.body);
      const friendly = explainRuntimeDiagnostic(item.body, locale) ?? undefined;
      entries.push({
        id: `log-${svc.service}-${seq}`,
        seq: seq++,
        service: svc.service,
        sourceLabel: item.sourceLabel,
        timestampMs: effectiveTs,
        timestampLabel: effectiveLabel,
        level,
        message: item.body,
        isNoise: noise,
        ...(friendly ? { friendlyMessage: friendly } : {}),
      });
    }
  }

  for (const action of data.actions) {
    const rawIso = action.completedAt ?? action.requestedAt;
    const parsed = rawIso ? new Date(rawIso) : null;
    const tsMs = parsed && Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
    const summaryParts = [
      `[${action.status}]`,
      `${action.action} ${action.service}${action.replicas ? ` -> ${action.replicas}` : ""}`,
    ];
    if (action.result) {
      summaryParts.push(
        `(replicas ${action.result.replicasBefore}->${action.result.replicasAfter}, req ${safeMetric(action.result.metricsAfter["requestCount"])}, p95 ${safeMetric(action.result.metricsAfter["p95LatencyMs"])}ms, err ${safeMetric(action.result.metricsAfter["errorRatePercent"])}%)`,
      );
    }
    if (action.errorCode || action.errorMessage) {
      const diag = action.errorCode
        ? explainRuntimeDiagnostic(action.errorCode, locale)
        : null;
      const errDetail = diag ?? action.errorMessage ?? action.errorCode ?? "";
      if (errDetail) {
        summaryParts.push(`— ${errDetail}`);
      }
    }
    const level: TerminalLogLevel =
      action.status === "FAILED"
        ? "ERROR"
        : action.status === "INTERRUPTED"
          ? "WARN"
          : "INFO";
    const friendlyAction = action.errorCode
      ? (explainRuntimeDiagnostic(action.errorCode, locale) ?? undefined)
      : undefined;
    entries.push({
      id: `act-${action.actionId}`,
      seq: seq++,
      service: action.service,
      sourceLabel: "mavis-runner",
      timestampMs: tsMs,
      timestampLabel: tsMs !== null ? formatClock(new Date(tsMs)) : observedClockLabel,
      level,
      message: summaryParts.join(" "),
      isAction: true,
      ...(friendlyAction ? { friendlyMessage: friendlyAction } : {}),
    });
  }

  for (const warning of data.telemetry?.warnings ?? []) {
    const trimmed = warning.trim();
    if (!trimmed) continue;
    const noise = isBootNoiseMessage(trimmed);
    const friendly = explainRuntimeDiagnostic(trimmed) ?? undefined;
    entries.push({
      id: `warn-${seq}`,
      seq: seq++,
      service: "otel-collector",
      sourceLabel: "otel-collector",
      timestampMs: observedAtMs,
      timestampLabel: observedClockLabel,
      level: "WARN",
      message: trimmed,
      isNoise: noise,
      ...(friendly ? { friendlyMessage: friendly } : {}),
    });
  }

  // Only interleave chronologically when multiple sources carry parseable timestamps;
  // otherwise keep exact per-service emission order so untimestamped stdout stays intact.
  const timedServices = new Set(
    entries.filter((entry) => entry.timestampMs !== null).map((entry) => entry.sourceLabel),
  );
  if (timedServices.size >= 2) {
    entries.sort(compareTerminalEntries);
  }

  if (diagnosticLines.length > 0) {
    const seenDiagnostics = new Set<string>();
    for (const rawDiag of diagnosticLines) {
      const trimmed = rawDiag.trim();
      if (!trimmed || seenDiagnostics.has(trimmed)) continue;
      seenDiagnostics.add(trimmed);
      const friendly = explainRuntimeDiagnostic(trimmed, locale) ?? undefined;
      entries.push({
        id: `diag-${seq}`,
        seq: seq++,
        service: "mavis-runner",
        sourceLabel: "mavis-runner",
        timestampMs: null,
        timestampLabel: observedClockLabel,
        level: "ERROR",
        message: trimmed,
        ...(friendly ? { friendlyMessage: friendly } : {}),
      });
    }
  }

  return entries;
}

function serviceColorFor(name: string, orderedServices: readonly string[], isLight = false) {
  const sysMap = isLight ? SYSTEM_SERVICE_COLORS_LIGHT : SYSTEM_SERVICE_COLORS_DARK;
  const palette = isLight ? SERVICE_COLORS_LIGHT : SERVICE_COLORS_DARK;
  if (sysMap[name]) return sysMap[name]!;
  const baseIdx = orderedServices.findIndex(
    (svc) => name === svc || name.startsWith(`${svc}-`) || name.startsWith(`${svc}_`),
  );
  const idx =
    baseIdx >= 0
      ? baseIdx
      : [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return palette[idx % palette.length]!;
}

type LiveTerminalConsoleProps = {
  data: Studio;
  projectName?: string | undefined;
  isPreviewMode: boolean;
  isBooting?: boolean | undefined;
  waiting: boolean;
  statusLabel: string;
  systemError?: string | null | undefined;
  diagnosticLines?: readonly string[] | undefined;
  selectedTraceId?: string | null | undefined;
  onSelectTrace?: ((traceId: string | null) => void) | undefined;
  faultedServices?: ReadonlyArray<string> | undefined;
  staticEdges?: ReadonlyArray<{ from: string; to: string }> | undefined;
  isLight?: boolean | undefined;
  studioStyle?: StudioStyleId | undefined;
};

const MAX_VISIBLE_LOG_ROWS = 250;
const MAX_TERMINAL_CACHE_SESSIONS = 6;

type PersistedTerminalState = {
  runnerEvents: TerminalLogEntry[];
  hideNoise: boolean;
  view: "console" | "traces";
  lastTrackedState: string;
  lastTrackedError: string;
  eventSeq: number;
};

// Survives bottom-dock collapse and tab switches (which unmount LiveTerminalConsole).
const terminalSessionCache = new Map<string, PersistedTerminalState>();

function setTerminalCache(key: string, value: PersistedTerminalState): void {
  terminalSessionCache.delete(key);
  terminalSessionCache.set(key, value);
  while (terminalSessionCache.size > MAX_TERMINAL_CACHE_SESSIONS) {
    const oldest = terminalSessionCache.keys().next().value;
    if (oldest === undefined) break;
    terminalSessionCache.delete(oldest);
  }
}

export const LiveTerminalConsole = memo(function LiveTerminalConsole({
  data,
  projectName,
  isPreviewMode,
  isBooting = false,
  waiting,
  statusLabel,
  systemError = null,
  diagnosticLines = [],
  selectedTraceId,
  onSelectTrace,
  faultedServices,
  staticEdges,
  isLight = false,
  studioStyle,
}: LiveTerminalConsoleProps) {
  const { locale, t } = useLocale();
  const resolvedStyle: StudioStyleId = studioStyle ?? (isLight ? "daylight" : "control");
  const styleCfg = STUDIO_STYLES[resolvedStyle];
  const isLightTheme = !styleCfg.isDark;
  const sessionKey = data.sessionId || "__preview__";
  const initialCached = terminalSessionCache.get(sessionKey);
  const [view, setView] = useState<"console" | "traces">(() => initialCached?.view ?? "console");
  const [localTraceId, setLocalTraceId] = useState<string | null>(null);
  const activeTraceId = selectedTraceId !== undefined ? selectedTraceId : localTraceId;
  const setActiveTraceId = (tid: string | null) => {
    setLocalTraceId(tid);
    onSelectTrace?.(tid);
  };
  useEffect(() => {
    if (selectedTraceId) setView("traces");
  }, [selectedTraceId]);
  const [serviceFilter, setServiceFilter] = useState<string>("ALL");
  const [levelFilter, setLevelFilter] = useState<"ALL" | "ACT" | "WARN" | "ERROR">("ALL");
  const [hideNoise, setHideNoise] = useState(() => initialCached?.hideNoise ?? true);
  const [query, setQuery] = useState("");
  const [followLatest, setFollowLatest] = useState(true);
  const [showAllRows, setShowAllRows] = useState(false);
  const [runnerEvents, setRunnerEvents] = useState<TerminalLogEntry[]>(
    () => initialCached?.runnerEvents ?? [],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const tracesScrollRef = useRef<HTMLDivElement>(null);
  const lastTrackedStateRef = useRef<string>(initialCached?.lastTrackedState ?? "");
  const lastTrackedErrorRef = useRef<string>(initialCached?.lastTrackedError ?? "");
  const eventSeqRef = useRef(initialCached?.eventSeq ?? 0);
  const prevSessionKeyRef = useRef(sessionKey);

  // Hydrate or reset client-side runner timeline only when switching to a different live session
  useEffect(() => {
    if (prevSessionKeyRef.current === sessionKey) return;
    prevSessionKeyRef.current = sessionKey;
    const cached = terminalSessionCache.get(sessionKey);
    setView(cached?.view ?? "console");
    setHideNoise(cached?.hideNoise ?? true);
    setRunnerEvents(cached?.runnerEvents ?? []);
    setShowAllRows(false);
    lastTrackedStateRef.current = cached?.lastTrackedState ?? "";
    lastTrackedErrorRef.current = cached?.lastTrackedError ?? "";
    eventSeqRef.current = cached?.eventSeq ?? 0;
  }, [sessionKey]);

  // Persist runner timeline and display toggles across dock collapse / tab switch
  useEffect(() => {
    setTerminalCache(sessionKey, {
      runnerEvents,
      hideNoise,
      view,
      lastTrackedState: lastTrackedStateRef.current,
      lastTrackedError: lastTrackedErrorRef.current,
      eventSeq: eventSeqRef.current,
    });
  }, [sessionKey, runnerEvents, hideNoise, view]);

  // Stream real Docker provisioning / lifecycle transitions directly into the terminal
  useEffect(() => {
    const rawStatus =
      isBooting && data.executionStatus === "NOT_STARTED"
        ? "STARTING"
        : data.executionStatus;
    const stateKey = `${isBooting ? "BOOT" : "IDLE"}:${rawStatus}:${data.queuePosition ?? ""}`;
    if (stateKey === lastTrackedStateRef.current) return;
    lastTrackedStateRef.current = stateKey;

    if (isPreviewMode && !isBooting && rawStatus === "NOT_STARTED") return;

    let message = "";
    let level: TerminalLogLevel = "INFO";
    if (rawStatus === "QUEUED") {
      const posLabel = data.queuePosition ? `#${data.queuePosition} in line` : "waiting in FIFO queue";
      const slotInfo =
        data.activeSlots != null && data.maxSlots != null
          ? data.maxSlots > 0
            ? ` (${data.activeSlots}/${data.maxSlots} Runner slots active)`
            : ` (${data.activeSlots} active · elastic allocation)`
          : "";
      message = `Queued (${posLabel})${slotInfo} — containers will boot automatically as soon as a Runner slot frees up…`;
    } else if (isBooting) {
      message =
        rawStatus === "STARTING" || rawStatus === "PENDING"
          ? `Provisioning Docker Compose containers on Runner (${rawStatus}) — waiting for health checks (~15–45s)…`
          : `Runner stage -> ${rawStatus} (attaching stdout/stderr & OpenTelemetry collector)…`;
    } else if (rawStatus === "RUNNING") {
      message =
        "Containers ready (RUNNING) — streaming container stdout/stderr & OpenTelemetry traces.";
    } else if (rawStatus === "FAILED") {
      level = "ERROR";
      message =
        "Runner session FAILED — inspect container logs above or click Run to start a fresh session.";
    } else if (rawStatus === "TIMED_OUT" || rawStatus === "TIMEDOUT" || rawStatus === "TIMEOUT") {
      level = "ERROR";
      message =
        "Runner session TIMED OUT — inspect container logs above or click Run to start a fresh session.";
    } else if (rawStatus === "COMPLETED") {
      message = "Session completed and runtime evidence sealed.";
    } else if (rawStatus === "CANCELLED") {
      level = "WARN";
      message = "Session cancelled; containers cleaned up.";
    }
    if (!message) return;

    const now = new Date();
    const seq = eventSeqRef.current++;
    setRunnerEvents((prev) => [
      ...prev.slice(-49),
      {
        id: `runner-state-${seq}`,
        seq: -10000 + seq,
        service: "mavis-runner",
        sourceLabel: "mavis-runner",
        timestampMs: now.getTime(),
        timestampLabel: formatClock(now),
        level,
        message,
      },
    ]);
  }, [data.executionStatus, data.queuePosition, data.activeSlots, data.maxSlots, isBooting, isPreviewMode]);

  // Stream runtime / setup errors straight into the terminal instead of top page banners
  useEffect(() => {
    const trimmed = systemError?.trim() ?? "";
    if (!trimmed) {
      lastTrackedErrorRef.current = "";
      return;
    }
    if (trimmed === lastTrackedErrorRef.current) return;
    lastTrackedErrorRef.current = trimmed;
    const now = new Date();
    const seq = eventSeqRef.current++;
    setRunnerEvents((prev) => [
      ...prev.slice(-49),
      {
        id: `runner-err-${seq}`,
        seq: -10000 + seq,
        service: "mavis-runner",
        sourceLabel: "mavis-runner",
        timestampMs: now.getTime(),
        timestampLabel: formatClock(now),
        level: "ERROR",
        message: trimmed,
      },
    ]);
  }, [systemError]);

  const entries = useMemo(() => {
    const localizedRunnerEvents = runnerEvents.map((ev) => {
      if (ev.level !== "ERROR") return ev;
      const friendly = explainRuntimeDiagnostic(ev.message, locale) ?? undefined;
      return friendly ? { ...ev, friendlyMessage: friendly } : ev;
    });
    const base = buildTerminalEntries(data, diagnosticLines, locale);
    if (localizedRunnerEvents.length === 0) return base;
    return [...localizedRunnerEvents, ...base].sort(compareTerminalEntries);
  }, [data, diagnosticLines, runnerEvents, locale]);
  const spans = data.telemetry?.spans ?? [];

  const serviceList = useMemo(() => {
    const names = new Set<string>(data.services);
    for (const entry of entries) {
      if (
        entry.service &&
        entry.service !== "otel-collector" &&
        entry.service !== "mavis-runner"
      ) {
        names.add(entry.service);
      }
    }
    for (const span of spans) {
      if (span.runtimeService) names.add(span.runtimeService);
    }
    return [...names];
  }, [data.services, entries, spans]);

  const hiddenNoiseCount = useMemo(
    () => entries.filter((entry) => entry.isNoise).length,
    [entries],
  );
  const visibleBaseEntries = useMemo(
    () => (hideNoise ? entries.filter((entry) => !entry.isNoise) : entries),
    [entries, hideNoise],
  );
  const errorCount = useMemo(
    () => visibleBaseEntries.filter((entry) => entry.level === "ERROR").length,
    [visibleBaseEntries],
  );

  const normalizedQuery = query.trim().toLowerCase();
  const activeServiceFilter =
    serviceFilter !== "ALL" && serviceList.includes(serviceFilter) ? serviceFilter : "ALL";

  const filteredEntries = useMemo(() => {
    return visibleBaseEntries.filter((entry) => {
      if (activeServiceFilter !== "ALL" && entry.service !== activeServiceFilter) return false;
      if (levelFilter === "ACT" && !entry.isAction) return false;
      if (levelFilter === "ERROR" && entry.level !== "ERROR") return false;
      if (levelFilter === "WARN" && entry.level !== "WARN") return false;
      if (
        normalizedQuery &&
        !entry.message.toLowerCase().includes(normalizedQuery) &&
        !(entry.friendlyMessage ?? "").toLowerCase().includes(normalizedQuery) &&
        !entry.sourceLabel.toLowerCase().includes(normalizedQuery)
      ) {
        return false;
      }
      return true;
    });
  }, [visibleBaseEntries, activeServiceFilter, levelFilter, normalizedQuery]);

  const visibleEntries = useMemo(
    () =>
      showAllRows || filteredEntries.length <= MAX_VISIBLE_LOG_ROWS
        ? filteredEntries
        : filteredEntries.slice(-MAX_VISIBLE_LOG_ROWS),
    [filteredEntries, showAllRows],
  );
  const hiddenRowCount = filteredEntries.length - visibleEntries.length;

  const filteredSpans = useMemo(() => {
    return spans.filter((span) => {
      if (activeServiceFilter !== "ALL" && span.runtimeService !== activeServiceFilter) return false;
      if (normalizedQuery) {
        const hay = `${span.runtimeService} ${span.operationName ?? ""} ${span.traceId} ${span.httpStatusCode ?? ""}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [spans, activeServiceFilter, normalizedQuery]);

  // Newest spans first: the Runner sends spans oldest→newest, and only the recent window matters live.
  const visibleSpans = useMemo(() => filteredSpans.slice(-60).reverse(), [filteredSpans]);

  const maxSpanMs = useMemo(() => {
    let peak = 1;
    for (const span of visibleSpans) {
      const ns = span.durationNanoseconds ? Number(span.durationNanoseconds) : NaN;
      if (Number.isFinite(ns) && ns > 0) peak = Math.max(peak, ns / 1e6);
    }
    return peak;
  }, [visibleSpans]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || view !== "console" || !followLatest) return;
    el.scrollTop = el.scrollHeight;
  }, [filteredEntries.length, view, followLatest]);

  const handleConsoleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setFollowLatest(distanceFromBottom < 48);
  };

  const jumpToLatest = () => {
    setFollowLatest(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const projectSlug = useMemo(() => {
    if (projectName?.trim()) {
      const cleaned = projectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (cleaned) return cleaned;
    }
    if (data.sessionId) return `studio-${data.sessionId.slice(0, 8)}`;
    return "studio-live";
  }, [projectName, data.sessionId]);

  const observedClock = useMemo(() => {
    if (!data.telemetry?.observedAt) return null;
    const parsed = new Date(data.telemetry.observedAt);
    return Number.isFinite(parsed.getTime()) ? formatClock(parsed) : null;
  }, [data.telemetry?.observedAt]);

  const hasTimestamps = useMemo(
    () => filteredEntries.some((entry) => entry.timestampLabel.length > 0),
    [filteredEntries],
  );

  return (
    <section
      aria-label="Project runtime terminal"
      className={`flex h-full min-h-[168px] flex-col overflow-hidden border ${styleCfg.controlRadiusClass} ${
        resolvedStyle === "pop"
          ? "border-2 border-slate-900 bg-white text-slate-950"
          : resolvedStyle === "blueprint"
            ? "border-blue-300 bg-[#FAFDFE] text-slate-900"
            : isLightTheme
              ? "border-sky-200/85 bg-white text-slate-900"
              : "border-slate-800 bg-[#05080f] text-slate-100"
      }`}
    >
      {/* Terminal Toolbar */}
      <div
        className={`flex flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5 text-[11px] ${styleCfg.drawerTabBarClass} ${
          isLightTheme ? "text-slate-700" : "text-slate-200"
        }`}
      >
        <div
          role="tablist"
          aria-label="Console view mode"
          className={`inline-flex shrink-0 items-center p-0.5 ${styleCfg.tabTrackClass}`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={view === "console"}
            onClick={() => setView("console")}
            className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
              view === "console"
                ? `${styleCfg.controlRadiusClass} ${styleCfg.controlActiveClass}`
                : `border-transparent ${styleCfg.tabIdleClass}`
            }`}
          >
            <Terminal aria-hidden="true" className="size-3 opacity-85" />
            Logs ({visibleBaseEntries.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "traces"}
            onClick={() => setView("traces")}
            className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
              view === "traces"
                ? `${styleCfg.controlRadiusClass} ${styleCfg.controlActiveClass}`
                : `border-transparent ${styleCfg.tabIdleClass}`
            }`}
          >
            <Activity aria-hidden="true" className="size-3 opacity-85" />
            Traces ({spans.length})
          </button>
        </div>

        {/* Service filter dropdown */}
        <Select value={activeServiceFilter} onValueChange={setServiceFilter}>
          <SelectTrigger
            aria-label="Filter by service"
            className={`h-7 w-auto min-w-[138px] max-w-[220px] shrink-0 gap-1.5 px-2.5 py-0.5 font-mono text-[11px] font-medium transition focus:ring-1 focus:ring-offset-0 ${styleCfg.controlRadiusClass} ${
              activeServiceFilter !== "ALL"
                ? `border ${styleCfg.controlActiveClass}`
                : styleCfg.inputClass
            }`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            align="start"
            className={
              isLightTheme
                ? "border-slate-200 bg-white text-slate-900 shadow-lg"
                : "border-slate-700 bg-[#0c1322] text-slate-100 shadow-xl"
            }
          >
            <SelectItem
              value="ALL"
              className={`min-h-8 py-1.5 font-mono text-xs ${
                isLightTheme
                  ? "focus:bg-slate-100 focus:text-slate-900"
                  : "focus:bg-slate-800 focus:text-slate-100"
              }`}
            >
              {t("All services", "Tất cả service")} ({serviceList.length})
            </SelectItem>
            {serviceList.map((svc) => {
              const color = serviceColorFor(svc, serviceList, isLightTheme);
              return (
                <SelectItem
                  key={svc}
                  value={svc}
                  className={`min-h-8 py-1.5 font-mono text-xs ${
                    isLightTheme
                      ? "focus:bg-slate-100 focus:text-slate-900"
                      : "focus:bg-slate-800 focus:text-slate-100"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${color.dot}`} />
                    {svc}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {view === "console" && (
            <div
              className={`inline-flex items-center p-0.5 font-mono text-[10.5px] ${styleCfg.tabTrackClass}`}
            >
              {(
                [
                  ["ALL", t("All", "Tất cả")],
                  ["ERROR", errorCount > 0 ? `${t("Errors", "Lỗi")} (${errorCount})` : t("Errors", "Lỗi")],
                ] as const
              ).map(([lvl, label]) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`border px-2 py-0.5 font-medium transition ${
                    levelFilter === lvl
                      ? lvl === "ERROR"
                        ? isLightTheme
                          ? "rounded-sm border-rose-300 bg-rose-100 text-rose-700"
                          : "rounded-sm border-rose-500/40 bg-rose-500/20 text-rose-200"
                        : `${styleCfg.controlRadiusClass} ${styleCfg.controlActiveClass}`
                      : `border-transparent ${styleCfg.tabIdleClass}`
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <label className="relative flex items-center">
            <Search
              aria-hidden="true"
              className={`pointer-events-none absolute left-2 size-3 ${styleCfg.subtleTextClass}`}
            />
            <input
              type="search"
              aria-label="Filter terminal output"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                view === "traces"
                  ? t("filter traces…", "lọc trace…")
                  : t("filter logs…", "lọc log…")
              }
              className={`h-6 w-28 pl-6 pr-2 font-mono text-[11px] focus:outline-none sm:w-40 ${styleCfg.inputClass}`}
            />
          </label>
        </div>
      </div>

      {/* Terminal Body */}
      {view === "console" ? (
        <div
          ref={scrollRef}
          onScroll={handleConsoleScroll}
          style={{
            scrollbarWidth: "thin",
            scrollbarColor: isLight ? "#cbd5e1 #ffffff" : "#334155 #05080f",
          }}
          className={`min-h-0 flex-1 overflow-auto px-2.5 pt-2 pb-4 font-mono text-[11.5px] leading-[1.55] ${
            isLight ? "bg-[#F8FAFC] text-slate-800" : ""
          }`}
        >
          {filteredEntries.length > 0 ? (
            <div role="log" aria-live="polite" data-no-translate className="space-y-0.5">
              {hiddenRowCount > 0 && (
                <div className="px-1.5 pb-1">
                  <button
                    type="button"
                    data-testid="studio-logs-show-all"
                    onClick={() => setShowAllRows(true)}
                    className={`rounded border px-2 py-0.5 font-sans text-[10.5px] font-medium transition ${
                      isLight
                        ? "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                        : "border-sky-500/30 bg-sky-950/40 text-sky-300 hover:bg-sky-900/50"
                    }`}
                  >
                    {t(
                      `Show all ${filteredEntries.length} lines (${hiddenRowCount} older hidden)`,
                      `Hiện toàn bộ ${filteredEntries.length} dòng (đã ẩn ${hiddenRowCount} dòng cũ)`,
                    )}
                  </button>
                </div>
              )}
              {visibleEntries.map((entry, idx) => {
                const color = serviceColorFor(entry.sourceLabel, serviceList, isLight);
                const shortSource = entry.sourceLabel.replace(/-\d+$/, "");
                const badgeText = entry.isAction
                  ? "ACT"
                  : entry.level === "ERROR"
                    ? "ERR"
                    : entry.level === "WARN"
                      ? "WARN"
                      : "INFO";
                const badgeClass = entry.isAction
                  ? isLight
                    ? "bg-indigo-100 text-indigo-800"
                    : "bg-indigo-500/20 text-indigo-200"
                  : entry.level === "ERROR"
                    ? isLight
                      ? "bg-rose-100 text-rose-800"
                      : "bg-rose-500/25 text-rose-200"
                    : entry.level === "WARN"
                      ? isLight
                        ? "bg-amber-100 text-amber-800"
                        : "bg-amber-500/20 text-amber-200"
                      : isLight
                        ? "bg-slate-200/80 text-slate-600"
                        : "bg-slate-800 text-slate-400";
                const rowTone =
                  entry.level === "ERROR"
                    ? isLight
                      ? "bg-rose-50/90 text-rose-900"
                      : "bg-rose-500/[0.08] text-rose-200"
                    : entry.level === "WARN"
                      ? isLight
                        ? "bg-amber-50/80 text-amber-950"
                        : "bg-amber-500/[0.06] text-amber-200"
                      : entry.isAction
                        ? isLight
                          ? "bg-indigo-50/60 text-slate-900"
                          : "bg-indigo-500/[0.07] text-indigo-100"
                        : isLight
                          ? "text-slate-800"
                          : "text-slate-200";
                return (
                  <div
                    key={entry.id}
                    data-log-row
                    role={entry.level === "ERROR" ? "alert" : undefined}
                    className={`flex items-start gap-1.5 rounded-sm px-1.5 py-0.5 ${
                      isLight ? "hover:bg-slate-200/50" : "hover:bg-slate-800/40"
                    } ${rowTone}`}
                  >
                    <span
                      className={`w-6 shrink-0 select-none text-right text-[10px] tabular-nums ${
                        isLight ? "text-slate-400" : "text-slate-600"
                      }`}
                    >
                      {hiddenRowCount + idx + 1}
                    </span>
                    {hasTimestamps && (
                      <span
                        data-log-time
                        className={`w-[58px] shrink-0 select-none text-[10.5px] tabular-nums ${
                          isLight ? "text-slate-500" : "text-slate-400"
                        }`}
                      >
                        {entry.timestampLabel || observedClock || "boot"}
                      </span>
                    )}
                    <span
                      data-no-translate
                      className={`mt-0.5 inline-flex w-10 shrink-0 justify-center whitespace-nowrap rounded px-1 py-px text-[9.5px] font-bold tracking-wide ${badgeClass}`}
                    >
                      {badgeText}
                    </span>
                    {entry.service !== "mavis-runner" && activeServiceFilter === "ALL" && (
                      <span
                        title={entry.sourceLabel}
                        className={`max-w-[128px] shrink-0 truncate border-r pr-1.5 font-semibold ${
                          isLight ? "border-slate-200" : "border-slate-800/90"
                        } ${color.text}`}
                      >
                        {shortSource}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pl-1">
                      {entry.friendlyMessage ? (
                        <span className="font-sans font-medium">{entry.friendlyMessage}</span>
                      ) : (
                        entry.message
                      )}
                    </span>
                  </div>
                );
              })}
              {(isBooting || data.executionStatus === "RUNNING") && (
                <div className="flex items-center gap-1.5 px-1 pt-1 text-slate-500">
                  <span className={isLight ? "font-bold text-emerald-600" : "text-emerald-400"}>
                    {projectSlug}$
                  </span>
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-1.5 animate-pulse bg-emerald-500/80"
                  />
                </div>
              )}
            </div>
          ) : entries.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-slate-500">
              <span>
                {hideNoise && hiddenNoiseCount > 0 && levelFilter === "ALL" && !normalizedQuery
                  ? t(
                      `${hiddenNoiseCount} repetitive JVM/OTel startup lines are hidden in Clean view.`,
                      `Đã ẩn ${hiddenNoiseCount} dòng log khởi động JVM/OTel lặp lại ở chế độ Gọn.`,
                    )
                  : t("No terminal lines match the active filter.", "Không có dòng log nào khớp bộ lọc.")}
              </span>
              <div className="flex items-center gap-2">
                {hideNoise && hiddenNoiseCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setHideNoise(false)}
                    className={isLight ? "font-medium text-sky-700 hover:underline" : "font-medium text-sky-300 hover:underline"}
                  >
                    {t("Show raw boot logs", "Hiện log khởi động gốc")} ({hiddenNoiseCount})
                  </button>
                )}
                {(activeServiceFilter !== "ALL" || levelFilter !== "ALL" || normalizedQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setServiceFilter("ALL");
                      setLevelFilter("ALL");
                      setQuery("");
                    }}
                    className={isLight ? "text-sky-700 hover:underline" : "text-sky-300 hover:underline"}
                  >
                    {t("Reset filters", "Đặt lại bộ lọc")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-1 py-1 text-[11px]">
              <div className="px-1">
                <span className={isLight ? "text-slate-700" : "text-slate-300"}>
                  {isPreviewMode
                    ? t(
                        "Compose stack is in Lab Setup preview (containers not booted).",
                        "Đang ở chế độ xem trước cấu hình (chưa khởi chạy container Docker).",
                      )
                    : waiting
                      ? t(
                          `Session ${statusLabel} — booting Docker Compose containers and attaching stdout/stderr…`,
                          `Phiên ${statusLabel} — đang khởi động Docker Compose và kết nối stdout/stderr…`,
                        )
                      : t(
                          `Session ${statusLabel} — attached to container logs; waiting for stdout/stderr output.`,
                          `Phiên ${statusLabel} — đã kết nối log container, đang chờ dữ liệu stdout/stderr.`,
                        )}
                </span>
              </div>
              <div className="px-1">
                <span className={isLight ? "text-slate-600" : "text-slate-400"}>
                  {t("Services", "Danh sách service")} ({serviceList.length}):{" "}
                  <span className={isLight ? "font-medium text-slate-900" : "text-slate-200"}>
                    {serviceList.length > 0 ? serviceList.join(", ") : t("none configured", "chưa cấu hình")}
                  </span>
                </span>
              </div>
              {isPreviewMode && (
                <div className="px-1">
                  <span className={isLight ? "text-slate-600" : "text-slate-400"}>
                    {t("Click", "Bấm")}{" "}
                    <span className={isLight ? "font-semibold text-emerald-700" : "text-emerald-300"}>
                      {t("Run", "Chạy Docker")}
                    </span>{" "}
                    {t(
                      "in the command dock to boot containers and stream real service stdout/stderr + OpenTelemetry traces.",
                      "ở thanh điều khiển bên dưới để chạy container thật và xem log + OpenTelemetry trace trực tiếp.",
                    )}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-1.5 px-1 pt-1 text-slate-500">
                <span className={isLight ? "font-bold text-emerald-600" : "text-emerald-400"}>
                  {projectSlug}$
                </span>
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-1.5 animate-pulse bg-emerald-500/80"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          ref={tracesScrollRef}
          style={{
            scrollbarWidth: "thin",
            scrollbarColor: isLight ? "#cbd5e1 #ffffff" : "#334155 #05080f",
          }}
          className={`min-h-0 flex-1 overflow-auto pb-4 font-mono text-[11.5px] ${
            isLight ? "bg-white text-slate-800" : ""
          }`}
        >
          {activeTraceId && (
            <div className="p-2 pb-0">
              <TraceWaterfallPanel
                spans={spans}
                interactions={data.telemetry?.interactions}
                faultedServices={faultedServices}
                staticEdges={staticEdges}
                traceId={activeTraceId}
                isLight={isLight}
                onClose={() => setActiveTraceId(null)}
              />
            </div>
          )}
          {filteredSpans.length > 0 ? (
            <table className="mavis-tabular w-full whitespace-nowrap text-left">
              <thead
                className={`sticky top-0 text-[10.5px] uppercase tracking-wide ${
                  isLight
                    ? "bg-slate-50 text-slate-600 border-b border-slate-200"
                    : "bg-[#0a0f1a] text-slate-500"
                }`}
              >
                <tr>
                  <th className="px-2.5 py-1.5 font-semibold">Trace</th>
                  <th className="px-2.5 py-1.5 font-semibold">Service</th>
                  <th className="px-2.5 py-1.5 font-semibold">{t("Operation", "Tác vụ")}</th>
                  <th className="px-2.5 py-1.5 font-semibold">HTTP</th>
                  <th className="px-2.5 py-1.5 font-semibold">{t("Status", "Trạng thái")}</th>
                  <th className="px-2.5 py-1.5 font-semibold">{t("Duration", "Thời gian")}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isLight ? "divide-slate-200/80" : "divide-slate-800/70"}`}>
                {(() => {
                  const peerBySpanId = new Map<string, string>();
                  for (const candidate of spans) {
                    if (candidate.parentSpanId && candidate.runtimeService && !peerBySpanId.has(candidate.parentSpanId)) {
                      peerBySpanId.set(candidate.parentSpanId, candidate.runtimeService);
                    }
                  }
                  for (const edge of data.telemetry?.interactions ?? []) {
                    if (edge.parentSpanId && edge.toService && !peerBySpanId.has(edge.parentSpanId)) {
                      peerBySpanId.set(edge.parentSpanId, edge.toService);
                    }
                  }
                  return visibleSpans.map((span) => {
                  const ns = span.durationNanoseconds ? Number(span.durationNanoseconds) : NaN;
                  const ms = Number.isFinite(ns) && ns >= 0 ? ns / 1e6 : null;
                  const reportedStatus = span.spanStatus?.toUpperCase();
                  const derivedStatus =
                    reportedStatus && reportedStatus !== "UNSET"
                      ? reportedStatus
                      : typeof span.httpStatusCode === "number"
                        ? span.httpStatusCode >= 400
                          ? "ERROR"
                          : "OK"
                        : "OK";
                  const isErr = derivedStatus === "ERROR";
                  const color = serviceColorFor(span.runtimeService, serviceList, isLight);
                  const httpTone =
                    typeof span.httpStatusCode !== "number"
                      ? "text-slate-400"
                      : span.httpStatusCode >= 500
                        ? isLight ? "text-rose-600" : "text-rose-300"
                        : span.httpStatusCode >= 400
                          ? isLight ? "text-amber-700" : "text-amber-300"
                          : isLight ? "text-emerald-700" : "text-emerald-300";
                  const barPct = ms !== null ? Math.min(100, Math.max(4, (ms / maxSpanMs) * 100)) : 0;
                  const rowSelected = activeTraceId === span.traceId;
                  const peerCandidate = peerBySpanId.get(span.spanId);
                  const peerSvc = peerCandidate && peerCandidate !== span.runtimeService ? peerCandidate : null;
                  const rawOp = span.operationName?.trim() || "";
                  const cleanOp =
                    (rawOp && !/^HTTP\s+\d{3}$/i.test(rawOp) ? rawOp : null) ||
                    (span.route ? `${span.httpMethod ? `${span.httpMethod} ` : ""}${span.route}` : null) ||
                    (span.httpMethod ? span.httpMethod : "HTTP");
                  const opDisplay = peerSvc ? `${cleanOp} → ${peerSvc}` : cleanOp;
                  return (
                    <tr
                      key={`${span.traceId}:${span.spanId}`}
                      onClick={() => {
                        const nextId = rowSelected ? null : span.traceId;
                        setActiveTraceId(nextId);
                        if (nextId) {
                          requestAnimationFrame(() => {
                            tracesScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                          });
                        }
                      }}
                      title={t("Click to inspect full trace waterfall", "Bấm để mở sơ đồ Trace Waterfall chi tiết")}
                      className={`cursor-pointer ${
                        rowSelected
                          ? isLight ? "bg-sky-50" : "bg-sky-950/40"
                          : isLight ? "hover:bg-slate-50" : "hover:bg-slate-900/60"
                      }`}
                    >
                      <td className="px-2.5 py-1 text-slate-500">{span.traceId.slice(0, 8)}</td>
                      <td className={`px-2.5 py-1 font-semibold ${color.text}`}>
                        {span.runtimeService}
                      </td>
                      <td className={`max-w-[260px] truncate px-2.5 py-1 ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                        {opDisplay}
                        {span.circuitOpen && (
                          <span
                            className={`ml-1.5 rounded px-1 py-0.5 text-[9.5px] font-semibold ${
                              isLight
                                ? "bg-rose-100 text-rose-700"
                                : "bg-rose-500/20 text-rose-300"
                            }`}
                          >
                            CIRCUIT OPEN
                          </span>
                        )}
                      </td>
                      <td className={`px-2.5 py-1 font-semibold ${httpTone}`}>{span.httpStatusCode ?? "—"}</td>
                      <td
                        className={`px-2.5 py-1 font-semibold ${
                          isErr
                            ? isLight ? "text-rose-600" : "text-rose-300"
                            : isLight ? "text-emerald-700" : "text-emerald-300"
                        }`}
                      >
                        {derivedStatus}
                      </td>
                      <td className={`px-2.5 py-1 ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                        {ms !== null ? (
                          <div className="flex items-center gap-2">
                            <span className="w-16 text-right tabular-nums">
                              {ms.toFixed(1)} ms
                            </span>
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-16 overflow-hidden rounded-full ${
                                isLight ? "bg-slate-200" : "bg-slate-800"
                              }`}
                            >
                              <span
                                className={`block h-full rounded-full ${
                                  isErr ? "bg-rose-500" : "bg-sky-500"
                                }`}
                                style={{ width: `${barPct}%` }}
                              />
                            </span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                  });
                })()}
              </tbody>
            </table>
          ) : (
            <div className="px-3 py-4 text-slate-500">
              {spans.length > 0
                ? t(
                    "No OpenTelemetry spans match the active filter.",
                    "Không có OpenTelemetry span nào khớp bộ lọc.",
                  )
                : isPreviewMode
                  ? t(
                      "No OpenTelemetry spans yet — run Live Docker to capture distributed traces.",
                      "Chưa có OpenTelemetry span — hãy bấm Chạy Docker để thu thập trace phân tán.",
                    )
                  : t(
                      "Waiting for OpenTelemetry spans from the running services…",
                      "Đang chờ OpenTelemetry span từ các service đang chạy…",
                    )}
            </div>
          )}
        </div>
      )}
      {/* Fixed bottom guard bar shared across Logs and Traces to keep bottom rows clear of viewport edge / OS taskbar */}
      <div
        data-testid="studio-logs-bottom-guard"
        className={`flex h-9 shrink-0 items-center justify-between gap-2 border-t px-3 font-mono text-[10.5px] ${styleCfg.drawerTabBarClass} ${
          isLightTheme ? "text-slate-600" : "text-slate-400"
        }`}
      >
        {view === "console" ? (
          <>
            <span className="tabular-nums">
              {filteredEntries.length === visibleBaseEntries.length
                ? t(`${filteredEntries.length} lines`, `${filteredEntries.length} dòng`)
                : t(
                    `${filteredEntries.length} / ${visibleBaseEntries.length} lines`,
                    `${filteredEntries.length} / ${visibleBaseEntries.length} dòng`,
                  )}
            </span>
            {followLatest ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
                {t("Showing latest", "Đang hiện mới nhất")}
              </span>
            ) : (
              <button
                type="button"
                data-testid="studio-logs-jump-latest"
                onClick={jumpToLatest}
                className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10.5px] font-semibold transition ${styleCfg.controlRadiusClass} ${styleCfg.controlActiveClass}`}
              >
                <ArrowDown aria-hidden="true" className="size-3" />
                {t("Jump to latest", "Xuống mới nhất")}
              </button>
            )}
          </>
        ) : (
          <>
            <span className="tabular-nums">
              {filteredSpans.length === spans.length
                ? t(`${visibleSpans.length} / ${spans.length} spans`, `${visibleSpans.length} / ${spans.length} span`)
                : t(
                    `${visibleSpans.length} / ${filteredSpans.length} spans`,
                    `${visibleSpans.length} / ${filteredSpans.length} span`,
                  )}
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
              {t("Newest on top", "Mới nhất ở trên")}
            </span>
          </>
        )}
      </div>
    </section>
  );
});
