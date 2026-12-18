"use client";

import { useMemo, useState } from "react";
import type { Response } from "@/lib/api/contracts";
import { useLocale } from "@/lib/i18n/locale-context";
import { resolveLocalizedMessage, type LocalizedMessage } from "@/lib/errors/error-messages";
import { StudioObservability, type StudioQuickAction } from "./studio-observability";

type Studio = Response<"studioState">;

export function PreparedLiveTopology({ data, selected, onSelect, busy, onCommand }: {
  data: Studio;
  selected: string;
  onSelect: (service: string) => void;
  busy: boolean;
  onCommand: (action: StudioQuickAction["action"], service: string, replicas?: number) => Promise<void>;
}) {
  const { locale, t } = useLocale();
  const [message, setMessage] = useState<LocalizedMessage | null>(null);
  const [showControllers, setShowControllers] = useState(false);
  const topology = data.topology!;
  function replicas(service: string) {
    const confirmed = [...data.actions].reverse().find((action) =>
      action.service === service && action.status === "CONFIRMED",
    )?.result?.replicasAfter;
    return confirmed ?? data.telemetry?.services.find((item) => item.service === service)?.runningReplicas;
  }
  const names = Object.fromEntries(topology.blocks.map((block) => [block.service, block.label]));
  const visible = useMemo(() => {
    const blocks = new Set(topology.blocks.map((block) => block.service));
    return { ...data, services: data.services.filter((service) => blocks.has(service)) };
  }, [data, topology]);
  const configuredEdges = topology.connections.filter((link) => (replicas(link.controllerService) ?? 0) > 0)
    .map((link) => ({ ...link, id: link.controllerService, active: true }));
  async function command(action: StudioQuickAction["action"], service: string, count?: number) {
    if (busy) return;
    setMessage(null);
    try { await onCommand(action, service, count); }
    catch {
      setMessage({
        en: "Container action did not complete.",
        vi: "Thao tác trên container không thành công.",
      });
    }
  }
  function connect(from: string, to: string) {
    const link = topology.connections.find((item) => item.from === from && item.to === to);
    if (!link) {
      setMessage({
        en: "This connection is not configured for the exercise.",
        vi: "Kết nối này chưa được cấu hình trong bài tập.",
      });
      return;
    }
    const running = replicas(link.controllerService);
    if (running === undefined) {
      setMessage({
        en: "Wait for live telemetry before changing this connection.",
        vi: "Đợi chỉ số trực tiếp ổn định trước khi đổi kết nối.",
      });
      return;
    }
    if (running === 0) void command("START", link.controllerService);
  }
  function disconnect(from: string, to: string) {
    const link = topology.connections.find((item) => item.from === from && item.to === to);
    if (link && (replicas(link.controllerService) ?? 0) > 0) void command("STOP", link.controllerService);
  }
  return (
    <section aria-label={t("Prepared Live builder", "Sơ đồ trực tiếp đã chuẩn bị")} className="space-y-3 rounded-xl border border-slate-700 p-3">
      <div>
        <h3 className="font-semibold">{t("Prepared project · Live", "Dự án thực hành · Trực tiếp")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Blocks activate pinned services and connections control prepared routes.",
            "Các khối kích hoạt service đã ghim và kết nối điều khiển tuyến đường thực thi.",
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {topology.blocks.map((block) => {
          const running = replicas(block.service);
          return <button type="button" key={block.service} disabled={busy || running === undefined || running > 0}
            onClick={() => void command("START", block.service)}
            className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-50">
            {running === undefined ? t("Waiting", "Đang chờ") : running > 0 ? t("Running", "Đang chạy") : t("+ Add", "+ Bật")} · {block.label}
          </button>;
        })}
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={showControllers} onChange={(event) => setShowControllers(event.target.checked)} />
        {t("Show routing services and observed trace hops", "Hiện service điều tuyến và trace quan sát")}
      </label>
      {message && <p role="status" className="text-sm text-amber-300">{resolveLocalizedMessage(message, locale)}</p>}
      <div className="relative h-[min(65vh,640px)] min-h-72 overflow-hidden rounded-lg border border-slate-800">
        <StudioObservability data={showControllers ? data : visible} selected={selected} onSelect={onSelect}
          canvasOnly defaultView="3D" nodeNames={names} configuredEdges={configuredEdges}
          busy={busy}
          onQuickAction={(action) => {
            const block = topology.blocks.find((item) => item.service === action.service);
            if (action.action === "SCALE" && (!block?.canScale || !action.replicas || action.replicas > 3)) {
              setMessage({
                en: "Replicas must be between 1 and 3.",
                vi: "Số bản chạy (replica) phải từ 1 đến 3.",
              });
              return;
            }
            void command(action.action, action.service, action.replicas);
          }}
          onConnect={connect} onDisconnect={disconnect}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {topology.blocks.map((block) => {
          const running = replicas(block.service);
          return <div key={block.service} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs">
            <button type="button" onClick={() => onSelect(block.service)} className="mr-auto font-semibold">{block.label}</button>
            <span>{running === undefined ? t("Waiting for telemetry", "Đang chờ chỉ số") : `${running} pods`}</span>
            <button type="button" disabled={busy || !running}
              onClick={() => void command("STOP", block.service)} className="text-red-300 disabled:opacity-40">{t("Remove block", "Dừng khối")}</button>
            {block.canScale && <button type="button" disabled={busy || !running || running >= 3}
              onClick={() => void command("SCALE", block.service, (running ?? 0) + 1)}
              className="text-sky-300 disabled:opacity-40">{t("Clone replica", "Nhân bản")}</button>}
            {block.canScale && <input type="number" min={1} max={3} step={1}
              aria-label={`Live replicas for ${block.label}`} defaultValue={Math.max(1, running ?? 1)}
              key={`${block.service}:${running}`} disabled={busy || !running} className="w-14 rounded border bg-background px-1"
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              onBlur={(event) => {
                const value = Number(event.currentTarget.value);
                if (Number.isInteger(value) && value >= 1 && value <= 3 && value !== running)
                  void command("SCALE", block.service, value);
              }} />}
          </div>;
        })}
      </div>
      <details>
        <summary className="cursor-pointer text-xs font-semibold">{t("Prepared connections", "Kết nối đã chuẩn bị")}</summary>
        <ul className="mt-2 space-y-2">
          {topology.connections.map((link) => {
            const running = replicas(link.controllerService);
            return <li key={link.controllerService} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="mr-auto">{names[link.from]} → {names[link.to]} · {link.protocol}</span>
              <span>{running === undefined ? t("Waiting", "Đang chờ") : running > 0 ? t("Enabled", "Đang bật") : t("Disconnected", "Đã ngắt")}</span>
              <button type="button" disabled={busy || running === undefined} className="text-sky-300 disabled:opacity-40"
                onClick={() => running ? disconnect(link.from, link.to) : connect(link.from, link.to)}>
                {running ? t("Disconnect", "Ngắt kết nối") : t("Connect", "Kết nối")}
              </button>
            </li>;
          })}
        </ul>
      </details>
    </section>
  );
}
