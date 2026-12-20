"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Link2, Save, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApi, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import type { ArchitecturalModel } from "@/types/domain";
import { ArchitectureDiagrams } from "./architecture-diagrams";
import { DependencyNetwork } from "./dependency-network";
import {
  emptyTeachingScenario,
  parseTeachingScenario,
  scenarioModel,
  serializeTeachingScenario,
  TEACHING_SCENARIO_VIEW,
  type TeachingScenario,
} from "./teaching-scenario";

type ScenarioView = "CONTEXT" | "CONTAINER" | "COMPONENT" | "GRAPH";

function nodesForView(model: ArchitecturalModel, view: ScenarioView) {
  if (view === "GRAPH" || view === "COMPONENT") return model.elements;
  if (view === "CONTEXT")
    return model.elements.filter(
      (element) =>
        !element.parentId ||
        ["PERSON", "ACTOR", "EXTERNAL_SYSTEM", "SERVICE_CONTAINER"].includes(
          element.elementType ?? "",
        ),
    );
  return model.elements.filter(
    (element) =>
      !["COMPONENT", "LOGICAL_COMPONENT", "CLASS_INTERFACE"].includes(element.elementType ?? ""),
  );
}

export function ScenarioCanvasEditor({
  model,
  onSaved,
}: {
  model: ArchitecturalModel;
  onSaved?: () => void;
}) {
  const { t } = useLocale();
  const api = useApi();
  const saved = useApiQuery("architectureDocument", {
    modelId: model.id,
    viewId: TEACHING_SCENARIO_VIEW,
  });
  const [scenario, setScenario] = useState<TeachingScenario>(emptyTeachingScenario);
  const [view, setView] = useState<ScenarioView>("CONTAINER");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (saved.data) setScenario(parseTeachingScenario(saved.data.xml));
  }, [saved.data]);

  const visibleNodes = useMemo(() => nodesForView(model, view), [model, view]);
  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
  const canvasModel = useMemo(() => scenarioModel(model, scenario), [model, scenario]);
  const graphCanvasModel = useMemo(
    () => ({ ...canvasModel, elements: visibleNodes }),
    [canvasModel, visibleNodes],
  );
  const nodeById = useMemo(
    () => new Map(model.elements.map((node) => [node.id, node])),
    [model.elements],
  );

  const chooseNode = (id: string | null) => {
    if (!id) {
      setSourceId(null);
      setTargetId(null);
      return;
    }
    if (!visibleIds.has(id)) return;
    if (!sourceId || (sourceId && targetId)) {
      setSourceId(id);
      setTargetId(null);
      return;
    }
    if (id === sourceId) return;
    setTargetId(id);
  };
  const addRelationship = () => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setScenario((current) => ({
      ...current,
      relationships: [
        ...current.relationships,
        {
          id: crypto.randomUUID(),
          from: sourceId,
          to: targetId,
          label: label.trim() || "Scenario step",
          order: current.relationships.length + 1,
        },
      ],
    }));
    setSourceId(null);
    setTargetId(null);
    setLabel("");
  };
  const removeRelationship = (id: string) =>
    setScenario((current) => ({
      ...current,
      relationships: current.relationships
        .filter((relationship) => relationship.id !== id)
        .map((relationship, index) => ({ ...relationship, order: index + 1 })),
    }));
  const save = async () => {
    if (!saved.data) return;
    setSaving(true);
    setError("");
    try {
      await api.execute("saveArchitectureDocument", {
        modelId: model.id,
        viewId: TEACHING_SCENARIO_VIEW,
        expectedRevision: saved.data.revision,
        xml: serializeTeachingScenario(scenario),
      });
      await saved.refetch();
      onSaved?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not save the scenario.", "Không thể lưu kịch bản."),
      );
    } finally {
      setSaving(false);
    }
  };

  if (saved.isPending)
    return <LoadingState label={t("Loading teaching scenario…", "Đang tải kịch bản giảng dạy…")} />;
  if (saved.isError) return <ErrorState error={saved.error} onRetry={() => void saved.refetch()} />;

  const sourceName = sourceId ? nodeById.get(sourceId)?.name : undefined;
  const targetName = targetId ? nodeById.get(targetId)?.name : undefined;
  const displayedRelationships = scenario.relationships.filter(
    (relationship) => visibleIds.has(relationship.from) && visibleIds.has(relationship.to),
  );
  return (
    <section
      className="flex min-h-0 flex-col gap-3"
      aria-label={t("Scenario canvas", "Canvas kịch bản")}
    >
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-muted/20 p-3">
        <label className="min-w-64 flex-1 text-sm font-medium">
          <span>{t("Scenario title", "Tên kịch bản")}</span>
          <input
            className="mt-1.5 h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={scenario.title}
            onChange={(event) =>
              setScenario((current) => ({ ...current, title: event.target.value }))
            }
          />
        </label>
        <label className="text-sm font-medium">
          <span>{t("Canvas view", "Góc nhìn canvas")}</span>
          <select
            className="mt-1.5 block h-10 rounded-md border bg-background px-3 text-sm"
            value={view}
            onChange={(event) => setView(event.target.value as ScenarioView)}
          >
            <option value="CONTEXT">System Context (C1)</option>
            <option value="CONTAINER">Container (C2)</option>
            <option value="COMPONENT">Component (C3)</option>
            <option value="GRAPH">Dependency Graph</option>
          </select>
        </label>
      </div>
      <p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-5 text-muted-foreground">
        {t(
          "Nodes are locked to this repository revision. Click a source node, then a target node on the canvas to draw a teaching relationship. Only these scenario relationships are saved.",
          "Node được khóa theo revision repository. Bấm node nguồn rồi node đích trên canvas để tạo liên kết kịch bản. Chỉ các liên kết kịch bản này được lưu.",
        )}
      </p>
      <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-h-[520px] overflow-hidden rounded-xl border">
          {view === "GRAPH" ? (
            <DependencyNetwork
              model={graphCanvasModel}
              selectedId={targetId ?? sourceId}
              onSelect={chooseNode}
              guidedStatic
              fillHeight
              scenarioMode
              showPresentationOptions={false}
            />
          ) : (
            <ArchitectureDiagrams
              model={canvasModel}
              selectedId={targetId ?? sourceId}
              onSelect={chooseNode}
              guidedStatic
              controlledKind={view}
              hideKindSelector
            />
          )}
        </div>
        <aside className="space-y-3 rounded-xl border bg-card p-3">
          <div>
            <p className="text-sm font-semibold">{t("Draw relationship", "Tạo liên kết")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {sourceName ? sourceName : t("Choose a source node", "Chọn node nguồn")}
              {targetName ? (
                <>
                  <ArrowRight className="mx-1 inline size-3" />
                  {targetName}
                </>
              ) : null}
            </p>
          </div>
          <input
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            placeholder={t("Relationship label", "Nhãn liên kết")}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            disabled={!sourceId || !targetId}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              className="flex-1"
              onClick={addRelationship}
              disabled={!sourceId || !targetId}
            >
              <Link2 className="mr-1.5 size-3.5" />
              {t("Add link", "Thêm liên kết")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSourceId(null);
                setTargetId(null);
                setLabel("");
              }}
              disabled={!sourceId && !targetId}
              aria-label={t("Clear selection", "Bỏ chọn")}
            >
              <X className="size-3.5" />
            </Button>
          </div>
          <div className="border-t pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Scenario links", "Liên kết kịch bản")} ({displayedRelationships.length})
            </p>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {displayedRelationships.map((relationship) => (
                <div key={relationship.id} className="rounded-lg border bg-muted/15 p-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-medium">
                      {nodeById.get(relationship.from)?.name ?? relationship.from}{" "}
                      <ArrowRight className="inline size-3" />{" "}
                      {nodeById.get(relationship.to)?.name ?? relationship.to}
                    </span>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => removeRelationship(relationship.id)}
                      aria-label={t("Delete relationship", "Xóa liên kết")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  <p className="mt-1 text-muted-foreground">{relationship.label}</p>
                </div>
              ))}
              {displayedRelationships.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "No teaching relationships in this view.",
                    "Chưa có liên kết giảng dạy ở góc nhìn này.",
                  )}
                </p>
              )}
            </div>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <Button type="button" className="w-full" onClick={() => void save()} disabled={saving}>
            <Save className="mr-1.5 size-4" />
            {saving ? t("Saving…", "Đang lưu…") : t("Save scenario", "Lưu kịch bản")}
          </Button>
        </aside>
      </div>
    </section>
  );
}
