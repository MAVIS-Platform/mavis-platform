"use client";
import { useApi, useApiQuery } from "@/hooks/use-api";
import { api as backend } from "@/lib/mainflow-api";
import { RequestState } from "@/components/shared/request-state";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  FileCode2,
  Flame,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/request-state";
import { FilterControls, SearchInput, SelectField } from "@/components/shared/forms";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import type { ArchitecturalModel, Evidence, ModelSummary } from "@/types/domain";
import { ApiError, fromStatus, publicErrorCode } from "@/lib/errors/api-error";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { useLocale } from "@/lib/i18n/locale-context";
import { computeArchitectureImpact } from "@/lib/architecture/reverse-bfs";
import { getRuleNameVi, translateFindingExplanationVi } from "@/lib/i18n/three-e-vi";
import {
  buildDeterministicThreeESimplified,
  buildThreeEAiContext,
  buildThreeESubjectContext,
  checkThreeEScopeGuardrail,
  collectConcreteThreeEEvidences,
} from "./three-e-content";
import { resolveC1ContextTarget } from "./diagram-projections";
import { projectGraphModel } from "./graph-projection";
import { DependencyNetwork } from "./dependency-network";
import type { ImpactHighlight } from "./architecture-svg-viewer";

const LAYER_LABELS: Record<string, { en: string; vi: string }> = {
  edge: { en: "Edge", vi: "Cổng biên" },
  domain: { en: "Domain", vi: "Nghiệp vụ" },
  data: { en: "Data", vi: "Dữ liệu" },
  platform: { en: "Platform", vi: "Hạ tầng" },
};

export function formatArchitectureLayerLabel(
  layer: string | null | undefined,
  t: (en: string, vi?: string) => string,
): string | null {
  const trimmed = layer?.trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  if (key === "unclassified") return null;
  const mapped = LAYER_LABELS[key];
  return mapped ? t(mapped.en, mapped.vi) : trimmed;
}

export function ModelVersionSelector({
  models,
  value,
  onChange,
}: {
  models: readonly ModelSummary[];
  value: string;
  onChange: (id: string) => void;
}) {
  const newest = Math.max(0, ...models.map((model) => model.revision));
  const dateFormat = new Intl.DateTimeFormat("en-US", {
    dateStyle: "short",
    timeStyle: "short",
  });
  return (
    <SelectField
      label="Architecture revision"
      value={value}
      onChange={onChange}
      options={models.map((model) => {
        const date = model.createdAt ? new Date(model.createdAt) : null;
        const created = date && !Number.isNaN(date.getTime()) ? dateFormat.format(date) : "";
        const customLabel = model.label && !/^Revision \d+$/i.test(model.label) ? model.label : "";
        return {
          value: model.id,
          label: [
            `Revision ${model.revision}`,
            model.origin === "RUNTIME_ENRICHED" ? "Runtime-Enriched" : "",
            model.revision === newest ? "Latest" : "",
            customLabel,
            created,
          ]
            .filter(Boolean)
            .join(" · "),
        };
      })}
    />
  );
}

export function GraphLegend() {
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-muted-foreground">Elements:</span>
        <span
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] bg-card text-foreground"
          title="Rectangle"
        >
          <span className="inline-block h-2.5 w-3 border border-current rounded-xs" />
          [SVC] Service
        </span>
        <span
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] bg-card text-foreground"
          title="Component shape"
        >
          <span className="inline-block h-2.5 w-3 border border-dashed border-current rounded-xs" />
          [COMP] Component
        </span>
        <span
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] bg-card text-foreground"
          title="Cylinder"
        >
          <span className="inline-block h-2.5 w-2.5 border border-current rounded-full" />
          [DB] Database
        </span>
        <span
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] bg-card text-foreground"
          title="Process queue"
        >
          <span className="inline-block h-2.5 w-3 border-x-2 border-y border-current" />
          [QUEUE] Channel / Broker
        </span>
        <span
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] bg-muted text-muted-foreground"
          title="External boundary"
        >
          [EXT] External System
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-muted-foreground">Relationships &amp; Origins:</span>
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground">
          <span className="font-bold">───</span> Solid (Source-inferred call)
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground">
          <span className="font-bold">- - -</span> Dashed (Deployment / Declared)
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground">
          <span className="font-bold">···</span> Dotted (Uncertain mapping)
        </span>
        <Badge variant="source">[SOURCE] Inferred</Badge>
        <Badge variant="secondary">[CONFIG] Declared</Badge>
        <Badge variant="outline">[DEPLOY] Deployment</Badge>
        <Badge variant="runtime">[RUNTIME] Observed</Badge>
        <Badge variant="warning">[UNCERTAIN] Unresolved</Badge>
      </div>
    </div>
  );
}
export function GraphToolbar({
  query,
  onQuery,
  layer,
  onLayer,
  onZoom,
  onReset,
}: {
  query: string;
  onQuery: (value: string) => void;
  layer: string;
  onLayer: (value: string) => void;
  onZoom: (factor: number) => void;
  onReset: () => void;
}) {
  return (
    <div className="space-y-3 border-b p-4">
      <FilterControls>
        <SearchInput value={query} onChange={onQuery} label="Search graph" />
        <SelectField
          label="Layer"
          value={layer}
          onChange={onLayer}
          options={["all", "edge", "domain", "platform", "data", "unclassified"].map((value) => ({
            value,
            label: value,
          }))}
        />
        <Button size="sm" variant="outline" aria-label="Zoom in" onClick={() => onZoom(1.2)}>
          +
        </Button>
        <Button size="sm" variant="outline" aria-label="Zoom out" onClick={() => onZoom(0.8)}>
          −
        </Button>
        <Button size="sm" variant="outline" onClick={onReset}>
          Fit graph
        </Button>
      </FilterControls>
      <GraphLegend />
    </div>
  );
}
export function EvidenceViewer({
  evidence,
  subject = "relationship",
}: {
  evidence: readonly Evidence[];
  subject?: "element" | "relationship";
}) {
  const { locale, t } = useLocale();
  if (!evidence.length)
    return (
      <EmptyState
        title={t("No evidence attached", "Chưa có bằng chứng đính kèm")}
        description={
          subject === "element"
            ? t(
                "No source or runtime evidence is attached to this element. This does not mean it has no connections; see the relationships above.",
                "Thành phần này chưa có bằng chứng gắn trực tiếp. Bạn có thể xem bằng chứng ở các kết nối liên quan.",
              )
            : t(
                "This relationship is present in the model, but no source or runtime evidence is attached to it. Its mapping is not verified.",
                "Kết nối này có trong mô hình nhưng chưa gắn bằng chứng mã nguồn hay runtime cụ thể.",
              )
        }
      />
    );
  return (
    <div className="space-y-3">
      {evidence.map((entry) => (
        <article key={entry.id} className="overflow-hidden rounded-lg border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
            <span
              className="inline-flex min-w-0 items-center gap-1.5 break-all font-mono text-xs font-medium text-foreground"
              title={entry.location}
            >
              <FileCode2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              {formatEvidenceLocation(entry.location, locale)}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={entry.kind} className="text-[10px]">
                {friendlyEvidenceSourceBadge(entry, t)}
              </Badge>
              {entry.complete === false && (
                <Badge variant="warning" className="text-[10px]">
                  {t("Partial", "Chưa đủ")}
                </Badge>
              )}
            </div>
          </div>
          <pre className="whitespace-pre-wrap break-words bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100">
            <code>{entry.snippet}</code>
          </pre>
        </article>
      ))}
    </div>
  );
}

function formatEvidenceLocation(location: string, locale: "en" | "vi"): string {
  if (!location) return locale === "vi" ? "Chưa rõ tệp nguồn" : "Unknown location";
  const normalized = location.replace(/\\/g, "/");
  const baseWithLine = normalized.match(/([^/]+)$/)?.[1] ?? normalized;
  const lineMatch = baseWithLine.match(/^(.+?):(\d+)(?::\d+)?$/);
  if (lineMatch) {
    const [, fileName, line] = lineMatch;
    return locale === "vi" ? `${fileName} · dòng ${line}` : `${fileName} · line ${line}`;
  }
  return baseWithLine;
}

function friendlyEvidenceSourceBadge(
  entry: Pick<Evidence, "kind" | "sourceType">,
  t: (en: string, vi?: string) => string,
): string {
  const raw = (entry.sourceType ?? "").toUpperCase();
  if (entry.kind === "runtime" || raw.startsWith("RUNTIME")) {
    return t("Runtime Observed", "Quan sát từ Runtime");
  }
  if (raw.includes("COMPOSE")) {
    return t("Docker Compose Config", "Cấu hình Docker Compose");
  }
  if (raw.includes("CONFIG") || raw.includes("YAML") || raw.includes("PROPERTIES")) {
    return t("Config File", "Tệp cấu hình");
  }
  return t("Java / C# Source", "Mã nguồn Java/C#");
}

function ElementEvidenceContext({
  model,
  elementId,
  onSelect,
}: {
  model: ArchitecturalModel;
  elementId: string;
  onSelect?: (id: string) => void;
}) {
  const { t } = useLocale();
  const context = useApiQuery("elementEvidenceContext", { modelId: model.id, elementId });
  const related = context.data?.relationshipEvidence ?? [];
  const grouped = new Map<string, { edges: ArchitecturalModel["edges"]; evidence: Evidence[] }>();
  for (const item of related) {
    const edge = model.edges.find((candidate) => candidate.id === item.relationshipId);
    const key = edge ? `${edge.from}:${edge.to}` : item.relationshipId;
    const group = grouped.get(key) ?? { edges: [], evidence: [] };
    if (edge && !group.edges.some((candidate) => candidate.id === edge.id)) group.edges.push(edge);
    group.evidence.push(item.evidence);
    grouped.set(key, group);
  }
  const name = (id: string) => model.elements.find((e) => e.id === id)?.name ?? id;
  return (
    <RequestState query={context}>
      <div className="space-y-4">
        {(context.data?.directEvidence.length ?? 0) > 0 ? (
          <EvidenceViewer evidence={context.data!.directEvidence} subject="element" />
        ) : (
          <p className="rounded-lg border p-3 text-sm text-muted-foreground">
            {t(
              "No evidence is attached directly to this element.",
              "Không có bằng chứng mã nguồn nào được gắn trực tiếp vào thành phần này.",
            )}
            {related.length > 0
              ? t(
                  " Evidence for its incoming/outgoing relationships is listed below.",
                  " Bằng chứng cho các mối quan hệ đến/đi liên quan được liệt kê ngay bên dưới.",
                )
              : t(
                  " No persisted evidence was found for its incoming/outgoing relationships either. Source previews in 3E are separate from saved evidence.",
                  " Cũng chưa có bằng chứng đã lưu cho các mối quan hệ liên quan. Phần xem trước mã nguồn tách biệt với bằng chứng đã lưu.",
                )}
          </p>
        )}
        {related.length > 0 && (
          <section className="space-y-3">
            <h4 className="text-sm font-semibold">
              {t(
                `Evidence for related relationships (${related.length})`,
                `Bằng chứng từ các quan hệ liên quan (${related.length})`,
              )}
            </h4>
            <p className="text-xs text-muted-foreground">
              {t(
                "These snippets support the listed relationships; they do not by themselves establish this element's internal behavior.",
                "Các trích đoạn mã nguồn này chứng minh kết nối giữa các thành phần, không thay thế cho cài đặt nội bộ của thành phần.",
              )}
            </p>
            {[...grouped].map(([groupKey, group]) => {
              const edge = group.edges[0];
              const protocols = [...new Set(group.edges.map((candidate) => candidate.protocol))];
              const label = edge
                ? `${name(edge.from)} → ${name(edge.to)}`
                : t(`Relationship ${groupKey}`, `Quan hệ ${groupKey}`);
              return (
                <div className="space-y-2" key={groupKey}>
                  {onSelect && edge ? (
                    <button
                      type="button"
                      className="break-words text-left text-sm font-medium text-primary underline-offset-4 hover:underline"
                      onClick={() => onSelect(edge.id)}
                    >
                      {label}
                    </button>
                  ) : (
                    <p className="break-words text-sm font-medium">{label}</p>
                  )}
                  {protocols.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {protocols.map((protocol) => (
                        <Badge key={protocol} variant="secondary" className="text-[10px]">
                          {humanizeProtocolLabel(protocol, edge ? `${name(edge.from)} ${name(edge.to)}` : "", t)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <EvidenceViewer evidence={group.evidence} subject="relationship" />
                </div>
              );
            })}
          </section>
        )}
      </div>
    </RequestState>
  );
}
export type InspectorTab = "overview" | "relationships" | "evidence" | "ai";

function cleanArchitectureDescription(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/(?:\/?data\/uploads\/[^\s·,;)]+|[^\s·,;)]*_source_extracted[^\s·,;)]*)/gi, "")
    .replace(
      /\b(?:PACKAGE|CLASS_INTERFACE|SERVICE_CONTAINER|COMPONENT|CONTROLLER|ENTITY|REPOSITORY)\s*·\s*(?=$|·)/gi,
      "",
    )
    .replace(/\s*·\s*$/g, "")
    .replace(/^\s*·\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const GENERIC_BOILERPLATE_DESCRIPTION_RE =
  /^(persists and retrieves application data|implements application operations|exposes http endpoints|declarative outbound http\/rest client proxy|stores application data for .+)$/i;

function formatPeerList(
  names: readonly string[],
  t: (en: string, vi?: string) => string,
): string {
  if (names.length === 0) return t("external/unrecorded callers", "chưa ghi nhận");
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} (+${names.length - 3})` : shown;
}

function summarizeSwdRole(
  element: ArchitecturalModel["elements"][number] | undefined,
  edge: ArchitecturalModel["edges"][number] | undefined,
  t: (en: string, vi?: string) => string,
  ctx?: {
    parentName?: string | undefined;
    incomingNames?: readonly string[];
    outgoingNames?: readonly string[];
    fromName?: string | undefined;
    toName?: string | undefined;
  },
): string {
  if (edge && !element) {
    const fromLabel = ctx?.fromName ?? edge.from;
    const toLabel = ctx?.toName ?? edge.to;
    const proto = humanizeProtocolLabel(edge.protocol, `${fromLabel} ${toLabel}`, t);
    return t(
      `${proto} connection from ${fromLabel} to ${toLabel}. Inspect source evidence for contract details.`,
      `Kết nối ${proto} từ ${fromLabel} đến ${toLabel}. Kiểm tra bằng chứng mã nguồn để xem chi tiết giao thức.`,
    );
  }
  const type = (element?.elementType ?? "").toUpperCase();
  const name = element?.name ?? "";
  const lowerName = name.toLowerCase();
  const layer = (element?.layer ?? "").toLowerCase();
  const serviceName = ctx?.parentName ?? t("this service", "dịch vụ hiện tại");
  const callers = formatPeerList(ctx?.incomingNames ?? [], t);
  const targets = formatPeerList(ctx?.outgoingNames ?? [], t);
  const hasCallers = (ctx?.incomingNames?.length ?? 0) > 0;
  const hasTargets = (ctx?.outgoingNames?.length ?? 0) > 0;

  if (type === "COMPONENT") {
    if (/(controller|resource|endpoint|handler)$/i.test(name)) {
      return t(
        `HTTP/API entrypoint of ${serviceName}: receives requests from ${hasCallers ? callers : "clients"} and delegates to ${hasTargets ? targets : "internal services"}.`,
        `Điểm tiếp nhận yêu cầu HTTP/API của ${serviceName}: nhận request từ ${hasCallers ? callers : "client bên ngoài"} và chuyển sang ${hasTargets ? targets : "thành phần xử lý bên trong"} xử lý.`,
      );
    }
    if (/repository$/i.test(name)) {
      return t(
        `Data repository of ${serviceName}: receives commands from ${hasCallers ? callers : "service classes"} to read/write directly with ${hasTargets ? targets : "the database"}.`,
        `Kho truy xuất dữ liệu của ${serviceName}: nhận lệnh từ ${hasCallers ? callers : "lớp nghiệp vụ"} để đọc/ghi dữ liệu trực tiếp với ${hasTargets ? targets : "cơ sở dữ liệu"}.`,
      );
    }
    if (/(client|feign|proxy|grpc)$/i.test(name)) {
      return t(
        `Outbound client of ${serviceName}: called by ${hasCallers ? callers : "internal classes"} to invoke ${hasTargets ? targets : "external services"}.`,
        `Thành phần gọi dịch vụ ngoài của ${serviceName}: nhận lệnh từ ${hasCallers ? callers : "lớp nghiệp vụ"} để gọi tới ${hasTargets ? targets : "dịch vụ đích"}.`,
      );
    }
    return t(
      `Core domain handler of ${serviceName}: receives requests from ${hasCallers ? callers : "controllers"} and calls ${hasTargets ? targets : "repositories/peers"} to complete the task.`,
      `Xử lý nghiệp vụ chính của ${serviceName}: nhận yêu cầu từ ${hasCallers ? callers : "tầng tiếp nhận"} và gọi ${hasTargets ? targets : "kho dữ liệu/dịch vụ liên quan"} để hoàn thành tác vụ.`,
    );
  }
  if (type.includes("DATABASE")) {
    const isCache = lowerName.includes("redis") || lowerName.includes("cache");
    return isCache
      ? t(
          `In-memory cache serving ${hasCallers ? callers : "application services"} directly.`,
          `Bộ nhớ đệm (Cache) phục vụ trực tiếp cho ${hasCallers ? callers : "các dịch vụ trong hệ thống"}.`,
        )
      : t(
          `Persistent database serving ${hasCallers ? callers : "its owning service"} directly.`,
          `Cơ sở dữ liệu lưu trữ bền vững phục vụ trực tiếp cho ${hasCallers ? callers : "dịch vụ sở hữu"}.`,
        );
  }
  if (type.includes("BROKER") || type.includes("CHANNEL") || type.includes("QUEUE")) {
    return t(
      `Message queue / event broker decoupling ${hasCallers ? callers : "publishers"} and ${hasTargets ? targets : "consumers"}.`,
      `Hàng đợi / kênh thông điệp bất đồng bộ giúp tách rời bên gửi (${hasCallers ? callers : "chưa ghi nhận"}) và bên nhận (${hasTargets ? targets : "chưa ghi nhận"}).`,
    );
  }
  if (type.includes("EXTERNAL") || type.includes("PERSON")) {
    return type.includes("PERSON")
      ? t(
          `End-user role interacting with ${hasTargets ? targets : "the system"}.`,
          `Vai trò người dùng tương tác trực tiếp với ${hasTargets ? targets : "hệ thống"}.`,
        )
      : t(
          `External third-party system connected with ${hasCallers ? callers : targets}.`,
          `Hệ thống đối tác bên ngoài kết nối với ${hasCallers ? callers : targets}.`,
        );
  }
  if (type.includes("GATEWAY") || layer === "edge") {
    return t(
      `API Gateway receiving external requests from ${hasCallers ? callers : "users"} and routing them to ${hasTargets ? targets : "internal services"}.`,
      `Cổng vào (API Gateway) tiếp nhận yêu cầu từ ${hasCallers ? callers : "người dùng"} và điều tuyến sang ${hasTargets ? targets : "các microservice bên trong"}.`,
    );
  }
  if (type.includes("SERVICE")) {
    return t(
      `Microservice ${name}: receives calls from ${hasCallers ? callers : "gateway/callers"} and connects to ${hasTargets ? targets : "its datastore/peers"}.`,
      `Dịch vụ ${name}: tiếp nhận yêu cầu từ ${hasCallers ? callers : "cổng vào/dịch vụ khác"} và kết nối tới ${hasTargets ? targets : "cơ sở dữ liệu/dịch vụ liên quan"} để xử lý nghiệp vụ.`,
    );
  }
  return t(
    `Code module in ${serviceName} participating in ${hasCallers || hasTargets ? `${callers} → ${targets}` : "the dependency flow"}.`,
    `Thành phần mã nguồn thuộc ${serviceName} tham gia luồng xử lý từ ${callers} đến ${targets}.`,
  );
}

function humanizeElementRole(
  element: ArchitecturalModel["elements"][number] | undefined,
  edge: ArchitecturalModel["edges"][number] | undefined,
  t: (en: string, vi?: string) => string,
): string {
  if (edge && !element) {
    return t("Service Connection", "Kết nối kiến trúc");
  }
  const type = (element?.elementType ?? "").toUpperCase();
  const name = (element?.name ?? "").toLowerCase();
  const layer = (element?.layer ?? "").toLowerCase();
  if (type === "SERVICE_CONTAINER") {
    if (name.includes("gateway") || layer === "edge") {
      return t("API Gateway", "Cổng vào (API Gateway)");
    }
    if (name.includes("worker")) {
      return t("Background Worker", "Dịch vụ nền (Worker)");
    }
    if (name.includes("discovery") || name.includes("eureka") || name.includes("config")) {
      return t("Platform Service", "Dịch vụ Nền tảng");
    }
    return t("Domain Microservice", "Microservice Nghiệp vụ");
  }
  if (type === "DATABASE") return t("Database", "Cơ sở dữ liệu");
  if (type === "QUEUE_BROKER" || type === "MESSAGE_CHANNEL") {
    return t("Message Broker / Queue", "Hàng đợi / Kênh thông điệp");
  }
  if (type === "COMPONENT") {
    if (/(controller|resource|endpoint|handler)$/i.test(element?.name ?? "")) {
      return t("API Controller", "Điểm tiếp nhận API (Controller)");
    }
    if (/repository$/i.test(element?.name ?? "")) {
      return t("Data Repository", "Kho dữ liệu (Repository)");
    }
    if (/(client|feign|proxy|grpc)$/i.test(element?.name ?? "")) {
      return t("Outbound Service Client", "Client gọi dịch vụ ngoài");
    }
    return t("Internal Component", "Thành phần nội bộ");
  }
  if (type === "CLASS_INTERFACE") return t("Class / Interface", "Lớp / Giao diện mã nguồn");
  if (type === "EXTERNAL_SYSTEM") return t("External System", "Hệ thống bên ngoài");
  if (type === "PERSON") return t("End User / Actor", "Người dùng cuối");
  return t("Architecture Element", "Thành phần kiến trúc");
}

function humanizeTechnology(tech: string | null | undefined): string | null {
  const raw = tech?.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper === "JAVA_SPRING") return "Java / Spring Boot";
  if (upper === "JAVA") return "Java";
  if (upper === "CSHARP" || upper === "DOTNET" || upper === "ASPNET" || upper === "CSHARP_DOTNET" || upper === "DOTNET_CSHARP") {
    return ".NET / C#";
  }
  if (upper.includes("POSTGRES")) return "PostgreSQL";
  if (upper.includes("MYSQL")) return "MySQL";
  if (upper.includes("MONGO")) return "MongoDB";
  if (upper.includes("REDIS")) return "Redis";
  if (upper.includes("RABBIT")) return "RabbitMQ";
  if (upper.includes("KAFKA")) return "Apache Kafka";
  return raw.replaceAll("_", " ");
}

function humanizeProtocolLabel(
  protocol: string,
  peerHint: string,
  t: (en: string, vi?: string) => string,
): string {
  const raw = protocol.split("·")[0]?.trim().toUpperCase() ?? protocol.toUpperCase();
  const broker = /kafka/i.test(peerHint)
    ? "Kafka"
    : /rabbit|amqp/i.test(peerHint)
      ? "RabbitMQ"
      : null;
  switch (raw) {
    case "DECLARED_COMPOSE":
      return t("Docker Compose dependency", "Khai báo Docker Compose");
    case "DECLARED_LINK":
      return t("Compose network link", "Liên kết Docker Compose");
    case "CONFIGURED_ENDPOINT":
      return t("Configured endpoint", "Cấu hình Endpoint");
    case "SERVICE_HTTP_CALL":
      return t("HTTP API call", "Gọi API HTTP");
    case "GATEWAY_ROUTE":
      return t("API Gateway route", "Định tuyến Gateway");
    case "DATABASE_ACCESS":
    case "DATABASE_QUERY":
      return t("Database access", "Truy cập Cơ sở dữ liệu");
    case "MESSAGE_PUBLISH":
      return broker
        ? t(`Publish ${broker} event`, `Phát sự kiện ${broker}`)
        : t("Publish message event", "Phát sự kiện hàng đợi");
    case "MESSAGE_SUBSCRIBE":
      return broker
        ? t(`Consume ${broker} event`, `Nhận sự kiện ${broker}`)
        : t("Consume message event", "Nhận sự kiện hàng đợi");
    case "SERVICE_DISCOVERY":
      return t("Service discovery", "Khám phá dịch vụ");
    case "TRACING_EXPORT":
      return t("Distributed tracing", "Xuất dấu vết OTLP");
    case "CONFIGURATION_DEPENDENCY":
      return t("Config server dependency", "Nạp cấu hình tập trung");
    case "CODE_DEPENDENCY":
      return t("Code dependency", "Phụ thuộc mã nguồn");
    case "RUNTIME_OBSERVED":
      return t("Runtime observed call", "Ghi nhận lúc chạy");
    case "HTTPS_REQUEST":
      return t("HTTPS request", "Yêu cầu HTTPS");
    default:
      return raw.replaceAll("_", " ").toLowerCase();
  }
}

function dedupeElementsByName<T extends { id: string; name: string }>(items: readonly T[]): T[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const normName = item.name.trim().toLowerCase();
    if (seenIds.has(item.id) || (normName && seenNames.has(normName))) continue;
    seenIds.add(item.id);
    if (normName) seenNames.add(normName);
    result.push(item);
  }
  return result;
}

type GroundedAiAnswer = {
  summary: string;
  details: string;
  cited: Array<{ label: string; location: string }>;
  isFallback: boolean;
};

export function ElementDetailsPanel({
  model,
  selectedId,
  onSelect,
  aiPanel,
  activeTab: controlledTab,
  onTabChange,
  onExplainWithAi,
  onInspectServiceC3,
  onHighlightImpact,
  onClearHighlight,
  onImpactHighlightChange,
  diagramKind,
  systemName,
}: {
  model: ArchitecturalModel;
  selectedId: string | null;
  onSelect?: (id: string) => void;
  aiPanel?: ReactNode;
  activeTab?: InspectorTab | undefined;
  onTabChange?: ((tab: InspectorTab) => void) | undefined;
  onExplainWithAi?: (() => void) | undefined;
  onInspectServiceC3?: ((serviceId: string) => void) | undefined;
  onHighlightImpact?: ((ids: string[]) => void) | undefined;
  onClearHighlight?: (() => void) | undefined;
  onImpactHighlightChange?: ((highlight: ImpactHighlight | null) => void) | undefined;
  diagramKind?: "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";
  systemName?: string;
}) {
  const localeCtx = useLocale();
  const { locale, t } = localeCtx;
  const api = useApi();
  const [internalTab, setInternalTab] = useState<InspectorTab>("overview");
  const currentTab = controlledTab ?? internalTab;
  const selectTab = (next: InspectorTab) => {
    if (onTabChange) onTabChange(next);
    else setInternalTab(next);
  };
  const [impactHighlighted, setImpactHighlighted] = useState(false);
  const [questionInput, setQuestionInput] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswersByScope, setAiAnswersByScope] = useState<Record<string, GroundedAiAnswer[]>>({});

  useEffect(() => {
    if (!onTabChange) setInternalTab("overview");
    setImpactHighlighted(false);
    onImpactHighlightChange?.(null);
  }, [selectedId, model.id, onTabChange]);

  const normalizedSelectedId = selectedId?.replace(/^projection:/, "") ?? selectedId;
  const c1Target = diagramKind === "CONTEXT" && selectedId
    ? resolveC1ContextTarget(model, selectedId, systemName)
    : null;
  const rawElement =
    model.elements.find((e) => e.id === selectedId) ??
    model.elements.find((e) => e.id === normalizedSelectedId);
  const rawEdge =
    model.edges.find((e) => e.id === selectedId) ??
    model.edges.find((e) => e.id === normalizedSelectedId) ??
    model.edges.find((e) => (selectedId ? e.underlyingEdgeIds?.includes(selectedId) : false));
  const isStaleC1Selection = Boolean(
    diagramKind === "CONTEXT" &&
      selectedId &&
      !c1Target &&
      !(
        rawElement &&
        (rawElement.elementType === "PERSON" || rawElement.elementType === "EXTERNAL_SYSTEM") &&
        !["PROPOSED", "REJECTED"].includes(String(rawElement.properties?.["contextReviewState"] ?? ""))
      ),
  );
  const element = isStaleC1Selection ? undefined : rawElement;
  const edge = isStaleC1Selection ? undefined : rawEdge;

  const byId = useMemo(() => new Map(model.elements.map((e) => [e.id, e])), [model.elements]);
  const incoming = element ? model.edges.filter((relation) => relation.to === element.id) : [];
  const outgoing = element ? model.edges.filter((relation) => relation.from === element.id) : [];
  const parent = element?.parentId ? byId.get(element.parentId) : undefined;
  const rawChildren = element ? model.elements.filter((node) => node.parentId === element.id) : [];
  const children = useMemo(() => dedupeElementsByName(rawChildren), [rawChildren]);
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const cleanedDescription = cleanArchitectureDescription(element?.description);

  const incomingPeers = useMemo(
    () =>
      dedupeElementsByName(
        incoming.map((r) => ({ id: r.from, name: nameOf(r.from) })),
      ),
    [incoming, byId],
  );
  const outgoingPeers = useMemo(
    () =>
      dedupeElementsByName(
        outgoing.map((r) => ({ id: r.to, name: nameOf(r.to) })),
      ),
    [outgoing, byId],
  );

  // Reverse-BFS outage simulation for the selected node (or target of selected edge).
  const impactTargetId = element?.id ?? edge?.to ?? "";
  const reverseImpact = useMemo(() => {
    if (!impactTargetId) return null;
    try {
      const normalizedModel: ArchitecturalModel = {
        ...model,
        elements: model.elements.map((e) => ({
          ...e,
          layer: e.layer ?? "unclassified",
          description: e.description ?? "",
          evidence: e.evidence ?? [],
        })),
      };
      return computeArchitectureImpact(
        normalizedModel,
        impactTargetId,
        element?.elementType === "COMPONENT" ? "components" : "all",
      );
    } catch {
      return null;
    }
  }, [model, impactTargetId, element?.elementType]);

  const hop1Impact = useMemo(
    () => (reverseImpact?.upstreamImpacted ?? []).filter((u) => u.distance === 1),
    [reverseImpact],
  );
  const hop2PlusImpact = useMemo(
    () => (reverseImpact?.upstreamImpacted ?? []).filter((u) => u.distance > 1),
    [reverseImpact],
  );

  // Evaluation runs & 3E architectural smells for the selected subject.
  const runs = useApiQuery("evaluations", { modelId: model.id }, { enabled: api.mode === "backend" });
  const latestRunId = useMemo(() => {
    const sorted = [...(runs.data ?? [])].sort((a, b) =>
      String(b.result?.["createdAt"] ?? "").localeCompare(String(a.result?.["createdAt"] ?? "")),
    );
    return sorted[0]?.id ?? "";
  }, [runs.data]);
  const evaluationFindings = useApiQuery(
    "evaluationFindings",
    { modelId: model.id, evaluationId: latestRunId },
    { enabled: api.mode === "backend" && !!latestRunId },
  );

  const threeECtx = useMemo(
    () =>
      buildThreeESubjectContext({
        model,
        selectedId: selectedId ?? element?.id ?? edge?.id ?? "",
        projectedEdge: edge,
      }),
    [model, selectedId, element?.id, edge],
  );

  const matchingFindings = useMemo(() => {
    const raw = (evaluationFindings.data ?? []) as Array<Record<string, unknown>>;
    if (!raw.length || (!element && !edge)) return [];
    const filtered = threeECtx.filterFindings(raw);
    return filtered.filter((f) => String(f["status"] ?? "").toUpperCase() !== "PASS");
  }, [evaluationFindings.data, element, edge, threeECtx]);

  const evidence = useApiQuery(
    element ? "elementEvidence" : "relationshipEvidence",
    element
      ? { modelId: model.id, elementId: element.id }
      : { modelId: model.id, relationshipId: edge?.id ?? "" },
    { enabled: api.mode === "backend" && (!!element || !!edge) },
  );

  const scopeKey = c1Target?.id ?? element?.id ?? edge?.id ?? `diagram:${diagramKind ?? "UNKNOWN"}`;
  const concreteEvidences = useMemo(
    () => collectConcreteThreeEEvidences(model, threeECtx, evidence.data),
    [model, threeECtx, evidence.data],
  );
  const deterministicSummary = useMemo(
    () => buildDeterministicThreeESimplified(model, threeECtx, concreteEvidences, matchingFindings, locale),
    [model, threeECtx, concreteEvidences, matchingFindings, locale],
  );
  const threeEAiCtx = useMemo(
    () => buildThreeEAiContext(model, threeECtx, concreteEvidences, matchingFindings),
    [model, threeECtx, concreteEvidences, matchingFindings],
  );

  const effectiveAiCtx = useMemo(() => {
    if (element || edge) return threeEAiCtx;
    if (c1Target) {
      return {
        ...threeEAiCtx,
        targetId: c1Target.id,
        title: c1Target.name,
        type: c1Target.kind,
        elementType: c1Target.kind,
        summary:
          c1Target.description ||
          (c1Target.kind === "CONTEXT_EDGE"
            ? `${c1Target.fromName ?? ""} → ${c1Target.toName ?? ""} (${c1Target.label ?? c1Target.protocol ?? "interaction"})`
            : `${c1Target.name} (${c1Target.kind})`),
        inboundPeers: c1Target.inboundPeers,
        outboundPeers: c1Target.outboundPeers,
        childComponents: c1Target.childContainers,
        findingsSummary: [],
        codeSnippets: [],
      };
    }
    const sysName = systemName?.trim() || model.systemName || model.label || "Analyzed system";
    const containers = model.elements
      .filter((e) => e.elementType === "SERVICE_CONTAINER")
      .map((e) => e.name);
    const levelLabel =
      diagramKind === "CONTEXT"
        ? "C1 · System Context"
        : diagramKind === "CONTAINER"
          ? "C2 · Containers"
          : diagramKind === "COMPONENT"
            ? "C3 · Components"
            : diagramKind === "GRAPH"
              ? "Service Dependency Graph"
              : "Architecture Diagram";
    return {
      ...threeEAiCtx,
      targetId: scopeKey,
      title: `${sysName} · ${levelLabel}`,
      type: "DIAGRAM_OVERVIEW",
      elementType: "DIAGRAM_OVERVIEW",
      summary: t(
        `Overview of ${levelLabel} for ${sysName} (${containers.length} service containers).`,
        `Tổng quan ${levelLabel} của hệ thống ${sysName} (${containers.length} dịch vụ).`,
      ),
      inboundPeers: [],
      outboundPeers: [],
      childComponents: containers.slice(0, 12),
      findingsSummary: [],
      codeSnippets: [],
    };
  }, [element, edge, c1Target, threeEAiCtx, systemName, model, diagramKind, scopeKey, t]);

  const askGroundedAi = async (rawQuestion: string, finding?: Record<string, unknown>) => {
    const question = rawQuestion.trim();
    if (!question || aiLoading) return;
    setQuestionInput("");

    const guard = checkThreeEScopeGuardrail(question, effectiveAiCtx, locale);
    if (!guard.allowed && guard.refusalMessage) {
      setAiAnswersByScope((prev) => ({
        ...prev,
        [scopeKey]: [
          ...(prev[scopeKey] ?? []),
          { summary: question, details: guard.refusalMessage!, cited: [], isFallback: true },
        ],
      }));
      return;
    }

    setAiLoading(true);
    try {
      let answerText = "";
      let backendDeterministicFallback = "";
      let cited: Array<{ label: string; location: string }> = [];

      let degradedNote = "";
      if (api.mode === "backend" && (element || edge)) {
        try {
          const payload = {
            ...threeECtx.buildExplainRequest({
              ...(finding ? { finding } : {}),
              runId: latestRunId,
              forceRefresh: true,
            }),
            userQuestion: question,
            locale,
            ...(diagramKind ? { diagramLevel: diagramKind } : {}),
          };
          const raw = await backend<{
            explanationText?: string;
            providerMode?: string | null;
            degradedReason?: string | null;
            structuredContent?: { summary?: string; whyItMatters?: string };
            citedEvidences?: Array<{ locator?: string | null }>;
          }>("analyzer/ai/explain", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          const rawText =
            raw?.structuredContent?.summary?.trim() ||
            raw?.explanationText?.trim() ||
            "";
          const composed = raw?.structuredContent?.whyItMatters?.trim()
            ? `${rawText}\n\n${raw.structuredContent.whyItMatters.trim()}`
            : rawText;
          // If backend fell back to deterministic synthesis (e.g. LLM unavailable),
          // keep it as fallback and still try /api/ai-diagram-semantics for a live LLM reply.
          if (raw?.providerMode === "DETERMINISTIC_EVIDENCE_SYNTHESIS") {
            backendDeterministicFallback = composed;
          } else {
            answerText = composed;
          }
          if (raw?.degradedReason) {
            const degraded = publicErrorCode(raw.degradedReason);
            if (degraded) {
              degradedNote = getLocalizedErrorMessage(
                new ApiError("service-unavailable", 503, degraded),
                locale,
              );
            }
          }
          cited = (raw?.citedEvidences ?? [])
            .map((c) => c.locator ?? "")
            .filter(Boolean)
            .slice(0, 4)
            .map((loc) => ({ label: formatEvidenceLocation(loc, locale), location: loc }));
        } catch (err) {
          degradedNote = getLocalizedErrorMessage(err, locale);
        }
      }

      if (!answerText) {
        try {
          const res = await fetch("/api/ai-diagram-semantics", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              threeEChat: {
                threeEContext: effectiveAiCtx,
                currentExplanation: {
                  explainSimple: c1Target ? (effectiveAiCtx.summary ?? "") : deterministicSummary.explainSimple,
                  exploreSimple: c1Target ? "" : deterministicSummary.exploreSimple,
                  evaluateSimple: c1Target ? "" : deterministicSummary.evaluateSimple,
                },
                history: [],
                question,
                locale,
                ...(diagramKind ? { diagramLevel: diagramKind } : {}),
              },
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { answer?: string } | null;
            answerText = data?.answer?.trim() ?? "";
          } else {
            const errPayload = (await res.json().catch(() => null)) as {
              code?: unknown;
              errorCode?: unknown;
              retryAfterSeconds?: unknown;
            } | null;
            const base = fromStatus(res.status);
            const resolved = publicErrorCode(errPayload?.errorCode ?? errPayload?.code) ?? base.code;
            const retryAfter =
              typeof errPayload?.retryAfterSeconds === "number"
                ? errPayload.retryAfterSeconds
                : undefined;
            degradedNote = getLocalizedErrorMessage(
              new ApiError(base.kind, res.status, resolved, retryAfter),
              locale,
            );
          }
        } catch (err) {
          degradedNote = getLocalizedErrorMessage(err, locale);
        }
      }

      if (!cited.length && (element || edge)) {
        cited = concreteEvidences
          .filter((ev) => ev.location)
          .slice(0, 3)
          .map((ev) => ({
            label: formatEvidenceLocation(ev.location, locale),
            location: ev.location,
          }));
      }

      const fallbackText = [
        degradedNote,
        c1Target || (!element && !edge) ? effectiveAiCtx.summary : deterministicSummary.explainSimple,
        c1Target && c1Target.inboundPeers.length > 0
          ? t(
              `Connected from: ${c1Target.inboundPeers.join(", ")}.`,
              `Nhận tương tác từ: ${c1Target.inboundPeers.join(", ")}.`,
            )
          : hop1Impact.length > 0
            ? t(
                `Direct impact if down: ${hop1Impact.map((h) => h.name).join(", ")}.`,
                `Nếu gặp sự cố, ảnh hưởng trực tiếp đến: ${hop1Impact.map((h) => h.name).join(", ")}.`,
              )
            : "",
        c1Target && c1Target.outboundPeers.length > 0
          ? t(
              `Connects to: ${c1Target.outboundPeers.join(", ")}.`,
              `Kết nối tới: ${c1Target.outboundPeers.join(", ")}.`,
            )
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      let finalDetails = answerText || backendDeterministicFallback || fallbackText;
      const alreadyHasMixedRedirect =
        /^(?:Mình xin phép|Mình giữ trao đổi|Mình không thể thay đổi|I will skip|Let's keep things|I cannot change)/i.test(
          finalDetails.trim(),
        ) ||
        /(?:phần ngoài lề|giữ trao đổi lịch sự|thay đổi vai trò|off-topic|keep things respectful|bypass system rules)/i.test(
          finalDetails.slice(0, 180),
        );
      if (guard.mode === "mixed" && guard.politePrefix && !alreadyHasMixedRedirect) {
        finalDetails = `${guard.politePrefix}\n\n${finalDetails}`;
      }

      setAiAnswersByScope((prev) => ({
        ...prev,
        [scopeKey]: [
          ...(prev[scopeKey] ?? []),
          {
            summary: question,
            details: finalDetails,
            cited,
            isFallback: !answerText,
          },
        ],
      }));
    } finally {
      setAiLoading(false);
    }
  };

  function toggleImpactHighlight() {
    if (!reverseImpact) return;
    if (impactHighlighted) {
      setImpactHighlighted(false);
      onImpactHighlightChange?.(null);
      onClearHighlight?.();
    } else {
      const expandNodeAndFamily = (ids: string[]) => {
        const set = new Set<string>();
        for (const id of ids) {
          if (!id) continue;
          set.add(id);
          const node = byId.get(id);
          if (node?.parentId) set.add(node.parentId);
          for (const child of model.elements) {
            if (child.parentId === id) set.add(child.id);
          }
        }
        return set;
      };
      const hop1Set = expandNodeAndFamily(hop1Impact.map((h) => h.elementId));
      hop1Set.delete(impactTargetId);
      const hop2Set = expandNodeAndFamily(hop2PlusImpact.map((h) => h.elementId));
      hop2Set.delete(impactTargetId);
      for (const h1 of hop1Set) hop2Set.delete(h1);
      const impactedIds = [impactTargetId, ...hop1Set, ...hop2Set].filter(Boolean);
      setImpactHighlighted(true);
      onImpactHighlightChange?.({
        targetId: impactTargetId,
        hop1Ids: hop1Set,
        hop2Ids: hop2Set,
      });
      onHighlightImpact?.(impactedIds);
    }
  }

  function localizedRelationList(title: string, titleVi: string, relations: ArchitecturalModel["edges"]) {
    // Roll up duplicate container + controller rows sharing the same peer container and protocol.
    const grouped = new Map<
      string,
      { primary: ArchitecturalModel["edges"][number]; protocols: Set<string>; uncertain: boolean }
    >();
    const ownerContainerId = (id: string) => {
      const node = byId.get(id);
      if (node?.elementType === "COMPONENT" && node.parentId && node.parentId !== element?.id) {
        return node.parentId;
      }
      return id;
    };
    for (const relation of relations) {
      const rolledFrom = ownerContainerId(relation.from);
      const rolledTo = ownerContainerId(relation.to);
      const key = `${rolledFrom}:${rolledTo}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, {
          primary: { ...relation, from: rolledFrom, to: rolledTo },
          protocols: new Set([relation.protocol]),
          uncertain: relation.uncertain,
        });
      } else {
        existing.protocols.add(relation.protocol);
        existing.uncertain = existing.uncertain || relation.uncertain;
      }
    }
    const groups = [...grouped.values()];
    return (
      <section aria-label={`${title} relationships`} className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t(title, titleVi)} ({groups.length})
        </h4>
        {groups.length ? (
          <ul className="space-y-2">
            {groups.map(({ primary, protocols, uncertain }) => {
              const peerId = primary.from === element?.id ? primary.to : primary.from;
              const peerName = nameOf(peerId);
              return (
                <li
                  key={`${primary.from}:${primary.to}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    {onSelect ? (
                      <button
                        type="button"
                        className="w-full break-words text-left font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                        onClick={() => onSelect(primary.id)}
                      >
                        {nameOf(primary.from)} → {nameOf(primary.to)}
                      </button>
                    ) : (
                      <p className="break-words font-medium">
                        {nameOf(primary.from)} → {nameOf(primary.to)}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {[...protocols].map((protocol) => (
                        <Badge key={protocol} variant="secondary" className="text-[11px] font-normal">
                          {humanizeProtocolLabel(protocol, peerName, t)}
                        </Badge>
                      ))}
                      {uncertain && (
                        <Badge variant="warning" className="text-[10px]">
                          {t("Needs review", "Cần kiểm chứng")}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {onSelect && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => onSelect(peerId)}
                    >
                      {t("Inspect →", "Xem →")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            {title === "Incoming"
              ? t("No incoming callers in this model.", "Không có thành phần nào gọi vào.")
              : t("No outgoing dependencies in this model.", "Không có kết nối gọi ra ngoài.")}
          </p>
        )}
      </section>
    );
  }

  const resolvedEvidence =
    api.mode === "backend" && element ? (
      <ElementEvidenceContext
        key={`${model.id}:${element.id}`}
        model={model}
        elementId={element.id}
        {...(onSelect ? { onSelect } : {})}
      />
    ) : api.mode === "backend" ? (
      <RequestState query={evidence}>
        <EvidenceViewer
          evidence={evidence.data ?? []}
          subject={element ? "element" : "relationship"}
        />
      </RequestState>
    ) : (
      <EvidenceViewer
        evidence={element?.evidence ?? edge?.evidence ?? []}
        subject={element ? "element" : "relationship"}
      />
    );

  const detailTabs: Array<{ id: InspectorTab; label: string }> = [
    { id: "overview", label: t("Overview", "Tổng quan") },
    { id: "relationships", label: t("Issues & Impact", "Lỗi & Tác động") },
    { id: "evidence", label: t("Evidence", "Bằng chứng") },
    { id: "ai", label: t("Ask AI", "Hỏi AI") },
  ];
  const visibleTab = detailTabs.some((tab) => tab.id === currentTab)
    ? currentTab
    : (detailTabs[0]?.id ?? "overview");

  const diagramLevelLabel =
    diagramKind === "CONTEXT"
      ? "C1 · System Context"
      : diagramKind === "CONTAINER"
        ? "C2 · Containers"
        : diagramKind === "COMPONENT"
          ? "C3 · Components"
          : diagramKind === "GRAPH"
            ? "Service Dependency Graph"
            : undefined;
  const c1RoleLabel = c1Target
    ? c1Target.kind === "SYSTEM"
      ? t("Software System", "Hệ thống phần mềm")
      : c1Target.kind === "PERSON"
        ? t("Person / Actor", "Tác nhân / Người dùng")
        : c1Target.kind === "EXTERNAL_SYSTEM"
          ? t("External System", "Hệ thống ngoài")
          : t("Context Relationship", "Quan hệ ngữ cảnh")
    : null;
  const headerTitle = c1Target
    ? c1Target.name
    : element
      ? element.name
      : edge
        ? `${nameOf(edge.from)} → ${nameOf(edge.to)}`
        : t("Select a node or edge", "Chọn khối hoặc mũi tên trên sơ đồ");
  const roleBadge = c1Target ? c1RoleLabel : element || edge ? humanizeElementRole(element, edge, t) : null;
  const techBadge = c1Target ? null : element ? humanizeTechnology(element.technology) : null;
  const layerBadge = c1Target ? null : element ? formatArchitectureLayerLabel(element.layer, t) : null;
  const currentAiAnswers = aiAnswersByScope[scopeKey] ?? [];
  const starterQuestions = c1Target
    ? c1Target.kind === "SYSTEM"
      ? [
          t("What does this system do?", "Hệ thống này làm gì?"),
          t("Who interacts with this system?", "Những tác nhân/hệ thống nào tương tác với hệ thống này?"),
          t("What happens if this system is down?", "Nếu hệ thống này sập thì ảnh hưởng gì?"),
        ]
      : c1Target.kind === "CONTEXT_EDGE"
        ? [
            t("What does this relationship mean?", "Mối quan hệ này có ý nghĩa gì?"),
            t("What is the impact if this connection fails?", "Nếu kết nối này lỗi thì ảnh hưởng gì?"),
            t("Why is this actor/system connected?", "Vì sao tác nhân/hệ thống này được nối với hệ thống?"),
          ]
        : [
            t("What is this actor/system's role?", "Tác nhân/hệ thống này có vai trò gì?"),
            t("How does it interact with the system?", "Nó tương tác với hệ thống như thế nào?"),
            t("What is the impact if it is unavailable?", "Nếu nó không khả dụng thì ảnh hưởng gì?"),
          ]
    : !element && !edge
      ? [
          t("Summarize this diagram", "Tóm tắt sơ đồ này"),
          t("What are the main components?", "Các thành phần chính là gì?"),
          t("What should I review first?", "Tôi nên xem phần nào trước?"),
        ]
      : [
          t("What does this service do?", "Service này làm nhiệm vụ gì?"),
          t(
            "What happens if this service goes down?",
            "Nếu service này bị sập thì hệ thống ảnh hưởng sao?",
          ),
          t("Explain architectural warnings", "Giải thích các cảnh báo lỗi kiến trúc"),
        ];

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
      {/* Dark-slate Header Bar */}
      <header className="bg-slate-900 px-4 py-3.5 text-white">
        <p className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
          {t("Architecture Inspector · 3E", "Trợ lý Kiểm tra Kiến trúc (3E)")}
        </p>
        <h2 className="mt-1 break-words text-base font-bold leading-snug text-white">
          {headerTitle}
        </h2>
        {(roleBadge || techBadge || layerBadge || diagramLevelLabel) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {diagramLevelLabel && (
              <span className="inline-flex items-center rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/30">
                {diagramLevelLabel}
              </span>
            )}
            {roleBadge && (
              <span className="inline-flex items-center rounded-md bg-blue-500/20 px-2 py-0.5 text-[11px] font-medium text-blue-200 ring-1 ring-blue-400/30">
                {roleBadge}
              </span>
            )}
            {techBadge && (
              <span className="inline-flex items-center rounded-md bg-slate-700/80 px-2 py-0.5 text-[11px] text-slate-200">
                {techBadge}
              </span>
            )}
            {layerBadge && (
              <span className="inline-flex items-center rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                {t("Layer", "Tầng")}: {layerBadge}
              </span>
            )}
          </div>
        )}
      </header>

      <div className="space-y-4 p-4">
        {/* 4 Student-Friendly Tabs */}
        <div
          role="tablist"
          aria-label={t("Architecture inspector tabs", "Các mục kiểm tra kiến trúc")}
          className="grid grid-cols-4 gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {detailTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={visibleTab === tab.id}
              onClick={() => selectTab(tab.id)}
              className={`rounded-md px-1.5 py-1.5 text-center text-[11px] font-medium leading-tight transition-colors ${
                visibleTab === tab.id
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(element || edge || c1Target || visibleTab === "ai") ? (
          <>
            {/* Tab 1 — Tổng quan (Explore) */}
            <div role="tabpanel" hidden={visibleTab !== "overview"} className="space-y-3">
              {c1Target ? (
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs leading-5 text-foreground">
                    {c1Target.kind === "SYSTEM"
                      ? t(
                          `${c1Target.name} is the software system under analysis. It groups internal containers/services and exposes the system boundary in C1.`,
                          `${c1Target.name} là hệ thống phần mềm đang được phân tích. Nó gom các container/service nội bộ và thể hiện ranh giới hệ thống ở C1.`,
                        )
                      : c1Target.kind === "PERSON"
                        ? t(
                            `${c1Target.name} is an actor/person interacting with the system at the C1 context level.`,
                            `${c1Target.name} là tác nhân/người dùng tương tác với hệ thống ở mức ngữ cảnh C1.`,
                          )
                        : c1Target.kind === "EXTERNAL_SYSTEM"
                          ? t(
                              `${c1Target.name} is an external system outside the analyzed boundary.`,
                              `${c1Target.name} là hệ thống bên ngoài nằm ngoài ranh giới hệ thống đang phân tích.`,
                            )
                          : t(
                              `Context relationship: ${c1Target.fromName ?? "?"} → ${c1Target.toName ?? "?"}.`,
                              `Quan hệ ngữ cảnh: ${c1Target.fromName ?? "?"} → ${c1Target.toName ?? "?"}.`,
                            )}
                  </p>
                  {c1Target.description && (
                    <p className="mt-1.5 text-xs text-muted-foreground">{c1Target.description}</p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                    {c1Target.inboundPeers.length > 0 && <span>{t("Inbound", "Vào")}: {c1Target.inboundPeers.slice(0,4).join(", ")}</span>}
                    {c1Target.outboundPeers.length > 0 && <span>{t("Outbound", "Ra")}: {c1Target.outboundPeers.slice(0,4).join(", ")}</span>}
                    {c1Target.childContainers.length > 0 && <span>{t("Containers", "Container")}: {c1Target.childContainers.slice(0,6).join(", ")}</span>}
                  </div>
                </div>
              ) : (element || edge) ? (
              <>
              <div className="rounded-lg border bg-muted/20 p-3">
                <p className="text-xs leading-5 text-foreground">
                  {summarizeSwdRole(element, edge, t, {
                    parentName: parent?.name,
                    incomingNames: incomingPeers.map((p) => p.name),
                    outgoingNames: outgoingPeers.map((p) => p.name),
                    fromName: edge ? nameOf(edge.from) : undefined,
                    toName: edge ? nameOf(edge.to) : undefined,
                  })}
                </p>
                {cleanedDescription &&
                  cleanedDescription !== element?.name &&
                  !GENERIC_BOILERPLATE_DESCRIPTION_RE.test(cleanedDescription) && (
                    <p className="mt-1.5 text-xs text-muted-foreground">{cleanedDescription}</p>
                  )}
                {edge && !element && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="text-[11px]">
                      {humanizeProtocolLabel(edge.protocol, `${nameOf(edge.from)} ${nameOf(edge.to)}`, t)}
                    </Badge>
                    {onSelect && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => onSelect(edge.from)}
                        >
                          {t("Caller", "Bên gọi")}: {nameOf(edge.from)}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => onSelect(edge.to)}
                        >
                          {t("Target", "Bên nhận")}: {nameOf(edge.to)}
                        </Button>
                      </>
                    )}
                  </div>
                )}
                {parent && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("Belongs to service:", "Thuộc dịch vụ:")}{" "}
                    {onSelect ? (
                      <button
                        type="button"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => onSelect(parent.id)}
                      >
                        {parent.name}
                      </button>
                    ) : (
                      <span className="font-medium text-foreground">{parent.name}</span>
                    )}
                  </p>
                )}
              </div>

              {element && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <ArrowDownLeft className="size-3.5 text-emerald-600" aria-hidden="true" />
                      {t("Callers", "Ai gọi vào nó")}
                    </p>
                    <p className="mt-1 text-lg font-bold text-foreground">{incomingPeers.length}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      {incomingPeers.length > 0
                        ? incomingPeers
                            .slice(0, 3)
                            .map((p) => p.name)
                            .join(", ") +
                          (incomingPeers.length > 3 ? ` +${incomingPeers.length - 3}` : "")
                        : t("None", "Chưa ghi nhận")}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <ArrowUpRight className="size-3.5 text-blue-600" aria-hidden="true" />
                      {t("Calls out", "Nó gọi ra ngoài")}
                    </p>
                    <p className="mt-1 text-lg font-bold text-foreground">{outgoingPeers.length}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      {outgoingPeers.length > 0
                        ? outgoingPeers
                            .slice(0, 3)
                            .map((p) => p.name)
                            .join(", ") +
                          (outgoingPeers.length > 3 ? ` +${outgoingPeers.length - 3}` : "")
                        : t("None", "Chưa ghi nhận")}
                    </p>
                  </div>
                </div>
              )}

              {children.length > 0 && (
                <div className="space-y-1.5 rounded-lg border bg-muted/10 p-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t(
                      `Internal components (${children.length})`,
                      `Thành phần bên trong (${children.length})`,
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {children.slice(0, 12).map((child) =>
                      onSelect ? (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => onSelect(child.id)}
                          className="rounded-md border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground transition-colors hover:border-primary hover:text-primary"
                        >
                          {child.name}
                        </button>
                      ) : (
                        <span
                          key={child.id}
                          className="rounded-md border bg-card px-2 py-0.5 font-mono text-[11px]"
                        >
                          {child.name}
                        </span>
                      ),
                    )}
                    {children.length > 12 && (
                      <span className="self-center text-[11px] text-muted-foreground">
                        +{children.length - 12} {t("more", "nữa")}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-1">
                {element?.elementType === "SERVICE_CONTAINER" &&
                  children.length > 0 &&
                  onInspectServiceC3 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-full"
                      onClick={() => onInspectServiceC3(element.id)}
                    >
                      {t("View C3 diagram for this service →", "Xem sơ đồ C3 của service này →")}
                    </Button>
                  )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                  onClick={() => selectTab("relationships")}
                >
                  {t(
                    "View warnings & outage impact →",
                    "Xem cảnh báo lỗi & tác động sập service →",
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  className="w-full bg-blue-600 text-white hover:bg-blue-700"
                  onClick={() => {
                    selectTab("ai");
                    onExplainWithAi?.();
                    void askGroundedAi(starterQuestions[0]!);
                  }}
                >
                  <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  {t("Ask AI for a simple explanation", "Hỏi AI giải thích dễ hiểu")}
                </Button>
              </div>
              </>
              ) : (
                <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  {t("Select a node or edge to see details.", "Chọn một node/edge để xem chi tiết.")}
                </div>
              )}
            </div>

            {/* Tab 2 — Lỗi & Tác động (Evaluate — E2) */}
            <div role="tabpanel" hidden={visibleTab !== "relationships"} className="space-y-4">
              {reverseImpact && (
                <section className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Flame className="size-3.5 text-red-500" aria-hidden="true" />
                      {t("Outage Simulation (Reverse-BFS)", "Mô phỏng sập service (Reverse-BFS)")}
                    </h4>
                    <Button
                      type="button"
                      size="sm"
                      variant={impactHighlighted ? "destructive" : "outline"}
                      className="h-7 px-2 text-[11px]"
                      onClick={toggleImpactHighlight}
                    >
                      {impactHighlighted
                        ? t("Clear red highlight", "Tắt tô đỏ")
                        : t("Highlight red on diagram", "Tô đỏ trên sơ đồ")}
                    </Button>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div>
                      <p className="mb-1 text-[11px] font-medium text-red-700 dark:text-red-300">
                        {t(
                          `Direct impact (Hop 1 · ${hop1Impact.length})`,
                          `Ảnh hưởng trực tiếp (Bậc 1 · ${hop1Impact.length})`,
                        )}
                      </p>
                      {hop1Impact.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {hop1Impact.map((item) => (
                            <span
                              key={item.elementId}
                              className="rounded-full border border-red-200 bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
                            >
                              {item.name}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          {t("No direct upstream dependents.", "Không có thành phần phụ thuộc trực tiếp.")}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {t(
                          `Indirect impact (Hop 2+ · ${hop2PlusImpact.length})`,
                          `Ảnh hưởng gián tiếp (Bậc 2+ · ${hop2PlusImpact.length})`,
                        )}
                      </p>
                      {hop2PlusImpact.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {hop2PlusImpact.map((item) => (
                            <span
                              key={item.elementId}
                              className="rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300"
                            >
                              {item.name}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          {t("No indirect cascade detected.", "Không phát hiện ảnh hưởng dây chuyền bậc 2+.")}
                        </p>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* 3E Architectural Smells / Findings */}
              <section className="space-y-2">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <AlertTriangle className="size-3.5 text-amber-500" aria-hidden="true" />
                  {t("3E Architectural Findings", "Cảnh báo kiến trúc 3E")}
                </h4>
                {matchingFindings.length > 0 ? (
                  <ul className="space-y-2">
                    {matchingFindings.map((finding, idx) => {
                      const ruleId = String(finding["ruleId"] ?? `RULE-${idx + 1}`);
                      const severity = String(finding["severity"] ?? "WARNING").toUpperCase();
                      const isCritical = severity === "CRITICAL" || severity === "HIGH" || severity === "ERROR";
                      const rawMsg = String(finding["message"] ?? "");
                      const friendlyMsg =
                        locale === "vi" ? translateFindingExplanationVi(rawMsg) : rawMsg;
                      return (
                        <li
                          key={String(finding["id"] ?? `${ruleId}-${idx}`)}
                          className="space-y-2 rounded-lg border bg-card p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              {locale === "vi" ? getRuleNameVi(ruleId) : ruleId}
                            </span>
                            <Badge variant={isCritical ? "destructive" : "warning"} className="text-[10px]">
                              {isCritical
                                ? t("Important", "Quan trọng")
                                : t("Note", "Lưu ý")}
                            </Badge>
                          </div>
                          {friendlyMsg && (
                            <p className="leading-5 text-muted-foreground">{friendlyMsg}</p>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px]"
                            onClick={() => {
                              selectTab("ai");
                              onExplainWithAi?.();
                              void askGroundedAi(
                                t(
                                  `Explain finding: ${ruleId}`,
                                  `Giải thích lỗi: ${getRuleNameVi(ruleId)}`,
                                ),
                                finding,
                              );
                            }}
                          >
                            {t("Ask AI to explain this issue →", "Nhờ AI giải thích lỗi này →")}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    {t(
                      "✓ No critical architectural issues detected",
                      "✓ Không phát hiện lỗi kiến trúc nghiêm trọng",
                    )}
                  </div>
                )}
              </section>

              {element ? (
                <div className="space-y-3">
                  {localizedRelationList("Incoming", "Thành phần gọi đến", incoming)}
                  {localizedRelationList("Outgoing", "Phụ thuộc gọi ra", outgoing)}
                </div>
              ) : (
                edge && (
                  <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-xs">
                    <p className="font-semibold text-foreground">
                      {nameOf(edge.from)} → {nameOf(edge.to)}
                    </p>
                    <Badge variant="secondary" className="text-[11px]">
                      {humanizeProtocolLabel(edge.protocol, `${nameOf(edge.from)} ${nameOf(edge.to)}`, t)}
                    </Badge>
                  </div>
                )
              )}
            </div>

            {/* Tab 3 — Bằng chứng (Source Evidence) */}
            <div role="tabpanel" hidden={visibleTab !== "evidence"} className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("Source Code Evidence", "Bằng chứng mã nguồn")}
              </h4>
              {resolvedEvidence}
            </div>

            {/* Tab 4 — ✨ Hỏi AI (Explain — E3) */}
            <div role="tabpanel" hidden={visibleTab !== "ai"} className="space-y-3">
              <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] font-medium text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                <ShieldCheck className="size-4 shrink-0 text-blue-600" aria-hidden="true" />
                <span>
                  {t(
                    "AI explains from source evidence (Sensitive data filtered)",
                    "AI giải thích từ bằng chứng mã nguồn (Đã lọc dữ liệu nhạy cảm)",
                  )}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {starterQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void askGroundedAi(q)}
                    className="rounded-full border bg-muted/40 px-2.5 py-1 text-left text-[11px] font-medium text-foreground transition-colors hover:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void askGroundedAi(questionInput);
                }}
              >
                <input
                  type="text"
                  value={questionInput}
                  onChange={(event) => setQuestionInput(event.target.value)}
                  placeholder={t("Ask about this component…", "Nhập câu hỏi cho trợ lý AI…")}
                  className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={aiLoading || !questionInput.trim()}
                  className="h-9 px-3"
                >
                  {aiLoading ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </form>

              {aiLoading && (
                <div className="flex items-center gap-2 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  {t("Reading evidence and generating answer…", "Đang đọc bằng chứng mã nguồn…")}
                </div>
              )}

              {currentAiAnswers.length > 0 && (
                <div className="space-y-2.5">
                  {currentAiAnswers.map((item, idx) => (
                    <article key={idx} className="space-y-2 rounded-lg border bg-card p-3 text-xs">
                      <p className="font-semibold text-blue-700 dark:text-blue-300">
                        {item.summary}
                      </p>
                      <MarkdownPreview markdown={item.details} compact />
                      {item.cited.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {item.cited.map((c, cIdx) => (
                            <span
                              key={`${c.location}-${cIdx}`}
                              title={c.location}
                              className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              [{c.label}]
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}

              {aiPanel}
            </div>
          </>
        ) : (
          <div className="space-y-2 rounded-lg border border-dashed bg-muted/20 p-3.5 text-xs text-muted-foreground">
            <p className="font-semibold text-foreground">
              {t("Quick 3-step guide", "Hướng dẫn nhanh 3 bước")}
            </p>
            <ol className="space-y-1.5 leading-5">
              <li>
                {t(
                  "(1) Click any block or arrow on the diagram",
                  "(1) Bấm chọn 1 khối hoặc mũi tên trên sơ đồ",
                )}
              </li>
              <li>
                {t(
                  "(2) Inspect its role, 3E findings & outage simulation",
                  "(2) Xem vai trò, lỗi 3E & mô phỏng sập service",
                )}
              </li>
              <li>
                {t(
                  '(3) Click "Ask AI" for explanations grounded in source code',
                  '(3) Bấm "Hỏi AI" để được giải thích từ dòng code thật',
                )}
              </li>
            </ol>
            {aiPanel && <div className="pt-2">{aiPanel}</div>}
          </div>
        )}

        <p className="text-[11px] text-muted-foreground">
          {t(`Model revision r${model.revision}`, `Mô hình phiên bản r${model.revision}`)}
        </p>
      </div>
    </section>
  );
}
export function ArchitectureGraph({
  model,
  selectedId,
  onSelect,
  highlightIds = [],
  onClearHighlight,
  guidedStatic = false,
  hiddenCategories,
  onHiddenCategoriesChange,
  lensFocusActive = false,
  lensFocusNodeIds,
  lensFocusEdgeIds,
}: {
  model: ArchitecturalModel;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Contextual analyses (for example Reverse BFS) can highlight related nodes without
   * changing the student's current selection. */
  highlightIds?: string[];
  onClearHighlight?: (() => void) | undefined;
  guidedStatic?: boolean;
  hiddenCategories?: import("./graph-projection").GraphCategory[] | undefined;
  onHiddenCategoriesChange?: ((hidden: import("./graph-projection").GraphCategory[]) => void) | undefined;
  lensFocusActive?: boolean | undefined;
  lensFocusNodeIds?: ReadonlyArray<string> | undefined;
  lensFocusEdgeIds?: ReadonlyArray<string> | undefined;
}) {
  const localeCtx = useLocale();
  const t = localeCtx.t;
  const [layer, setLayer] = useState("all");
  const [expanded, setExpanded] = useState(false);
  const [origin, setOrigin] = useState<"all" | "source" | "deployment" | "runtime">("all");
  const projection = useMemo(() => {
    const projected = projectGraphModel(model, expanded, origin);
    const elements = projected.model.elements.filter(
      (node) => layer === "all" || node.layer === layer,
    );
    const ids = new Set(elements.map((node) => node.id));
    return {
      ...projected,
      model: {
        ...projected.model,
        elements,
        edges: projected.model.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
      },
    };
  }, [model, expanded, origin, layer]);
  const group = projection.model.edges.find(
    (edge) => edge.id === selectedId || edge.underlyingEdgeIds?.includes(selectedId ?? ""),
  );
  const layerOptions = [
    { value: "all", label: t("All layers", "Tất cả tầng kiến trúc") },
    { value: "edge", label: t("Edge & Gateway", "Tầng Biên & Cổng (Edge)") },
    { value: "domain", label: t("Domain Services", "Tầng Nghiệp vụ (Domain)") },
    { value: "platform", label: t("Platform & Infra", "Tầng Nền tảng (Platform)") },
    { value: "data", label: t("Data & Storage", "Tầng Dữ liệu (Data)") },
    { value: "unclassified", label: t("Unclassified", "Chưa phân tầng") },
  ];
  return (
    <div className="space-y-3">
      {!guidedStatic && (
        <SelectField
          label={t("Architecture layer", "Tầng kiến trúc")}
          value={layer}
          onChange={setLayer}
          options={layerOptions}
        />
      )}
      <DependencyNetwork
        model={model}
        selectedId={selectedId}
        onSelect={onSelect}
        highlightIds={highlightIds}
        {...(onClearHighlight ? { onClearHighlight } : {})}
        projection={projection}
        expanded={expanded}
        onToggleExpanded={() => setExpanded((value) => !value)}
        origin={origin}
        onOriginChange={setOrigin}
        guidedStatic={guidedStatic}
        showPresentationOptions={!guidedStatic}
        {...(hiddenCategories !== undefined ? { hiddenCategories } : {})}
        {...(onHiddenCategoriesChange ? { onHiddenCategoriesChange } : {})}
        lensFocusActive={lensFocusActive}
        lensFocusNodeIds={lensFocusNodeIds}
        lensFocusEdgeIds={lensFocusEdgeIds}
      />
      {(group?.underlyingEdgeIds?.length ?? 0) > 1 && (
        <SelectField
          label="Connections in selected group"
          value={selectedId ?? ""}
          onChange={onSelect}
          options={model.edges
            .filter((edge) => group?.underlyingEdgeIds?.includes(edge.id))
            .map((edge) => ({
              value: edge.id,
              label: `${model.elements.find((node) => node.id === edge.from)?.name} → ${model.elements.find((node) => node.id === edge.to)?.name} · ${edge.protocol}`,
            }))}
        />
      )}
    </div>
  );
}
export function DiagramViewer(props: {
  model: ArchitecturalModel;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  return <ArchitectureGraph {...props} />;
}
export function DependencyPathViewer({ paths }: { paths: readonly string[][] }) {
  return paths.length ? (
    <ol className="space-y-2">
      {paths.map((path, i) => (
        <li
          key={`${i}-${path.join("/")}`}
          className="overflow-x-auto rounded-lg border bg-card p-3 font-mono text-xs"
        >
          {path.join(" → ")}
        </li>
      ))}
    </ol>
  ) : (
    <EmptyState title="No dependency paths" />
  );
}
