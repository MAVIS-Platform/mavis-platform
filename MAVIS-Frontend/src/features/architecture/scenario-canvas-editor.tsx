"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Save, Trash2 } from "lucide-react";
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
  serializeTeachingScenario,
  TEACHING_SCENARIO_VIEW,
  type TeachingScenario,
  withTeachingScenario,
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
  initialView = "CONTAINER",
  onCancel,
  onSaved,
}: {
  model: ArchitecturalModel;
  initialView?: ScenarioView;
  onCancel?: () => void;
  onSaved?: () => void;
}) {
  const { t } = useLocale();
  const api = useApi();
  const saved = useApiQuery("architectureDocument", {
    modelId: model.id,
    viewId: TEACHING_SCENARIO_VIEW,
  });
  const [scenario, setScenario] = useState<TeachingScenario>(emptyTeachingScenario);
  const [view, setView] = useState<ScenarioView>(initialView);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRelationshipId, setSelectedRelationshipId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (saved.data) {
      setScenario(parseTeachingScenario(saved.data.xml));
      setDirty(false);
    }
  }, [saved.data]);

  useEffect(() => {
    if (!onCancel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  const visibleNodes = useMemo(() => nodesForView(model, view), [model, view]);
  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
  // Keep the analysed draft relationships in the view. Lecturer relationships
  // are an additive teaching layer, never a replacement for the repo draft.
  const canvasModel = useMemo(() => withTeachingScenario(model, scenario), [model, scenario]);
  const graphCanvasModel = useMemo(
    () => ({ ...canvasModel, elements: visibleNodes }),
    [canvasModel, visibleNodes],
  );
  const nodeById = useMemo(
    () => new Map(model.elements.map((node) => [node.id, node])),
    [model.elements],
  );

  const chooseNode = (id: string | null) => {
    if (!id) return;
    if (id.startsWith("teaching:")) {
      setSelectedRelationshipId(id.slice("teaching:".length));
      setSelectedId(id);
      return;
    }
    if (model.edges.some((edge) => edge.id === id)) {
      setSelectedRelationshipId(null);
      setSelectedId(id);
      return;
    }
    if (visibleIds.has(id)) setSelectedId(id);
  };
  const addRelationship = (from: string, to: string) => {
    if (from === to || !visibleIds.has(from) || !visibleIds.has(to)) return;
    const id = crypto.randomUUID();
    setScenario((current) => ({
      ...current,
      relationships: [
        ...current.relationships,
        { id, from, to, label: "Scenario step", order: current.relationships.length + 1 },
      ],
    }));
    setDirty(true);
    setSelectedRelationshipId(id);
    setSelectedId(`teaching:${id}`);
  };
  const removeRelationship = (id: string) => (
    setDirty(true),
    setScenario((current) => ({
      ...current,
      relationships: current.relationships
        .filter((relationship) => relationship.id !== id)
        .map((relationship, index) => ({ ...relationship, order: index + 1 })),
    }))
  );
  const updateRelationshipLabel = (id: string, label: string) => (
    setDirty(true),
    setScenario((current) => ({
      ...current,
      relationships: current.relationships.map((relationship) =>
        relationship.id === id ? { ...relationship, label } : relationship,
      ),
    }))
  );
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
      setDirty(false);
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

  const displayedRelationships = scenario.relationships.filter(
    (relationship) => visibleIds.has(relationship.from) && visibleIds.has(relationship.to),
  );
  const selectedRelationship = selectedRelationshipId
    ? (scenario.relationships.find((relationship) => relationship.id === selectedRelationshipId) ??
      null)
    : null;
  const selectedEdge = selectedId
    ? (model.edges.find((edge) => edge.id === selectedId) ?? null)
    : null;
  return (
    <section
      className="flex min-h-0 flex-col gap-3"
      aria-label={t("Scenario canvas", "Canvas kịch bản")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
            onClick={onCancel}
            aria-label={t("Back to preview", "Quay lại xem trước")}
          >
            <ArrowRight className="size-4 rotate-180" />
          </button>
          <div>
            <p className="text-sm font-semibold">{t("Edit Scenario", "Chỉnh kịch bản")}</p>
            <p className="text-xs text-muted-foreground">
              {dirty
                ? t("Unsaved changes", "Có thay đổi chưa lưu")
                : t("Saved scenario draft", "Bản nháp đã lưu")}
            </p>
          </div>
        </div>
        <label className="min-w-48 flex-1 text-sm font-medium sm:max-w-md">
          <span className="sr-only">{t("Scenario title", "Tên kịch bản")}</span>
          <input
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            value={scenario.title}
            onChange={(event) => {
              setDirty(true);
              setScenario((current) => ({ ...current, title: event.target.value }));
            }}
          />
        </label>
        <select
          aria-label={t("Canvas view", "Góc nhìn canvas")}
          className="h-9 rounded-md border bg-background px-3 text-sm"
          value={view}
          onChange={(event) => setView(event.target.value as ScenarioView)}
        >
          <option value="CONTEXT">System Context (C1)</option>
          <option value="CONTAINER">Container (C2)</option>
          <option value="COMPONENT">Component (C3)</option>
          <option value="GRAPH">Dependency Graph</option>
        </select>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            {t("Cancel", "Hủy")}
          </Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            <Save className="mr-1.5 size-4" />
            {saving ? t("Saving…", "Đang lưu…") : t("Save changes", "Lưu thay đổi")}
          </Button>
        </div>
      </div>
      <p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-5 text-muted-foreground">
        {t(
          "Nodes and repository relationships are locked. Hover a node, drag from its + connection point to another node, then name the teaching relationship. Only this teaching layer is saved.",
          "Node và liên kết từ repository đều bị khóa. Rê chuột vào node, kéo từ điểm nối + sang node khác rồi đặt tên liên kết kịch bản. Chỉ lớp giảng dạy này được lưu.",
        )}
      </p>
      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-h-[520px] overflow-hidden rounded-xl border bg-muted/10">
          {view === "GRAPH" ? (
            <DependencyNetwork
              model={graphCanvasModel}
              selectedId={selectedId}
              onSelect={chooseNode}
              guidedStatic
              fillHeight
              scenarioMode
              onScenarioConnectionCreate={addRelationship}
              showPresentationOptions={false}
            />
          ) : (
            <ArchitectureDiagrams
              model={canvasModel}
              selectedId={selectedId}
              onSelect={chooseNode}
              guidedStatic
              controlledKind={view}
              hideKindSelector
              scenarioEditing
              onScenarioConnectionCreate={addRelationship}
            />
          )}
        </div>
        {selectedRelationship || selectedEdge ? (
          <aside className="space-y-3 rounded-xl border bg-card p-3">
            <div className="rounded-lg border bg-primary/5 p-2.5">
              <p className="text-sm font-semibold">
                {selectedRelationship
                  ? t("Selected teaching link", "Liên kết kịch bản đang chọn")
                  : t("Connection information", "Thông tin kết nối")}
              </p>
              {selectedRelationship ? (
                <>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {nodeById.get(selectedRelationship.from)?.name ?? selectedRelationship.from}
                    <ArrowRight className="mx-1 inline size-3" />
                    {nodeById.get(selectedRelationship.to)?.name ?? selectedRelationship.to}
                  </p>
                  <input
                    className="mt-2 h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                    aria-label={t("Teaching relationship label", "Nhãn liên kết giảng dạy")}
                    value={selectedRelationship.label}
                    onChange={(event) =>
                      updateRelationshipLabel(selectedRelationship.id, event.target.value)
                    }
                    autoFocus
                  />
                  <button
                    type="button"
                    className="mt-2 inline-flex items-center text-xs font-medium text-destructive hover:underline"
                    onClick={() => {
                      removeRelationship(selectedRelationship.id);
                      setSelectedRelationshipId(null);
                    }}
                  >
                    <Trash2 className="mr-1 size-3.5" />
                    {t("Delete this link", "Xóa liên kết này")}
                  </button>
                </>
              ) : (
                <dl className="mt-2 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("Source", "Nguồn")}</dt>
                    <dd className="text-right font-medium">
                      {nodeById.get(selectedEdge!.from)?.name ?? selectedEdge!.from}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("Target", "Đích")}</dt>
                    <dd className="text-right font-medium">
                      {nodeById.get(selectedEdge!.to)?.name ?? selectedEdge!.to}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("Protocol", "Giao thức")}</dt>
                    <dd className="text-right font-medium">{selectedEdge!.protocol}</dd>
                  </div>
                  <p className="pt-1 text-muted-foreground">
                    {t(
                      "Repository connections are read-only. Use a + port on a node to add a separate teaching link.",
                      "Kết nối repository chỉ đọc. Dùng điểm + trên node để thêm liên kết giảng dạy riêng.",
                    )}
                  </p>
                </dl>
              )}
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
            <p className="text-[11px] text-muted-foreground">
              {t(
                "Changes are saved separately from the repository architecture.",
                "Thay đổi được lưu riêng, không sửa kiến trúc repository.",
              )}
            </p>
          </aside>
        ) : null}
      </div>
    </section>
  );
}
