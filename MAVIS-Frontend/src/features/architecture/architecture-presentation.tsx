"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { ArchitecturalModel } from "@/types/domain";
import { DependencyNetwork } from "./dependency-network";
import { ArchitectureDiagrams } from "./architecture-diagrams";
import type { ImpactHighlight } from "./architecture-svg-viewer";
import type { DiagramKind } from "./diagram-catalog";
import { networkConnections } from "./network-connections";
import { ConnectionDetailsPanel } from "./connection-details-panel";
import { InspectorSidebar } from "./inspector-sidebar";
import { SelectionThreeE } from "./selection-three-e";
import {
  projectGraphModel,
  filterGraphCategories,
  graphSelectionVisible,
  type GraphCategory,
} from "./graph-projection";
import { computeSelectionScopeKey, type SequenceSelectionContext } from "./three-e-content";
import {
  applyLecturerArchitectureOverrides,
  emptyLecturerArchitectureOverrides,
  LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
  parseLecturerArchitectureOverrides,
  serializeLecturerArchitectureOverrides,
  type LecturerArchitectureOverrides,
} from "./lecturer-architecture-overrides";
import {
  parseTeachingScenario,
  serializeTeachingScenario,
  TEACHING_SCENARIO_VIEW,
  withTeachingScenario,
} from "./teaching-scenario";
import { useApiQuery } from "@/hooks/use-api";
import { useApi } from "@/hooks/use-api";

export type ArchitecturePresentationProps = {
  projectId?: string;
  model: ArchitecturalModel;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  systemName?: string | undefined;
  mode?: "graph" | "diagram" | undefined;
  guidedStatic?: boolean;
  showPresentationOptions?: boolean | undefined;
  showLegend?: boolean | undefined;
  controlledKind?: DiagramKind | undefined;
  controlledService?: string | undefined;
  onServiceChange?: ((serviceId: string) => void) | undefined;
  onKindChange?: ((kind: DiagramKind, targetServiceId?: string) => void) | undefined;
  hideKindSelector?: boolean | undefined;
  impactHighlight?: ImpactHighlight | null | undefined;
  lecturerOverrides?: LecturerArchitectureOverrides | undefined;
  scenarioEditing?: boolean | undefined;
  onScenarioConnectionCreate?: ((fromId: string, toId: string) => void) | undefined;
  scenarioLayout?: Readonly<Record<string, { x: number; y: number }>> | undefined;
  onScenarioNodeMove?: ((nodeId: string, position: { x: number; y: number }) => void) | undefined;
  onScenarioRelationshipLabelChange?: ((id: string, label: string) => void) | undefined;
  onScenarioRelationshipDelete?: ((id: string) => void) | undefined;
  onScenarioSaveState?: ((state: "idle" | "saving" | "saved" | "error") => void) | undefined;
  editable?: boolean | undefined;
  onRegisterDraftSave?: ((save: () => Promise<void>) => void) | undefined;
  onRelationshipCreate?: ((fromId: string, toId: string) => string | void) | undefined;
  onRelationshipDelete?: ((id: string) => void) | undefined;
  onRelationshipReverse?: ((id: string) => void) | undefined;
  onRelationshipLabelChange?: ((id: string, label: string) => void) | undefined;
  onRelationshipRouteChange?: ((id: string, route: Array<{ x: number; y: number }>) => void) | undefined;
  onRelationshipReconnect?: ((id: string, fromId: string, toId: string) => void) | undefined;
  onRelationshipUndo?: (() => void) | undefined;
  onRelationshipRedo?: (() => void) | undefined;
  canRelationshipUndo?: boolean | undefined;
  canRelationshipRedo?: boolean | undefined;
  relationshipRoutes?: Readonly<Record<string, ReadonlyArray<{ x: number; y: number }>>> | undefined;
};

const DEFAULT_GUIDED_HIDDEN_CATEGORIES: GraphCategory[] = [
  "database",
  "messaging",
  "component",
  "external",
  "unknown",
];

export function ArchitecturePresentation({
  model,
  selectedId,
  onSelect,
  systemName,
  mode = "graph",
  guidedStatic = false,
  showPresentationOptions = true,
  showLegend = true,
  controlledKind,
  controlledService,
  onServiceChange,
  onKindChange,
  hideKindSelector = false,
  impactHighlight,
  lecturerOverrides = emptyLecturerArchitectureOverrides(),
  scenarioEditing = false,
  onScenarioConnectionCreate,
  scenarioLayout,
  onScenarioNodeMove,
  onScenarioRelationshipLabelChange,
  onScenarioRelationshipDelete,
  onScenarioSaveState,
  editable = false,
  onRelationshipCreate,
  onRelationshipDelete,
  onRelationshipReverse,
  onRelationshipLabelChange,
  onRelationshipRouteChange,
  onRelationshipReconnect,
  onRelationshipUndo,
  onRelationshipRedo,
  canRelationshipUndo = false,
  canRelationshipRedo = false,
  relationshipRoutes,
}: ArchitecturePresentationProps) {
  const displayModel = useMemo(
    () => applyLecturerArchitectureOverrides(model, lecturerOverrides),
    [lecturerOverrides, model],
  );
  const defaultHiddenCategories = useMemo<GraphCategory[]>(
    () => (guidedStatic ? DEFAULT_GUIDED_HIDDEN_CATEGORIES : []),
    [guidedStatic],
  );
  const [highlight, setHighlight] = useState<{ modelId: string; ids: string[] } | null>(null);
  const [typeFilter, setTypeFilter] = useState<{ modelId: string; hidden: GraphCategory[] }>({
    modelId: model.id,
    hidden: defaultHiddenCategories,
  });
  const hiddenCategories = useMemo(
    () => (typeFilter.modelId === model.id ? typeFilter.hidden : defaultHiddenCategories),
    [typeFilter, model.id, defaultHiddenCategories],
  );
  const [expanded, setExpanded] = useState(false);
  const [origin, setOrigin] = useState<"all" | "source" | "deployment" | "runtime">("all");
  const [connectionSelection, setConnectionSelection] = useState<{
    modelId: string;
    key: string;
  } | null>(null);
  const [drilledSourceEdgeId, setDrilledSourceEdgeId] = useState<string | null>(null);
  const [sequenceContext, setSequenceContext] = useState<SequenceSelectionContext | null>(null);
  const [editorSelectedId, setEditorSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setEditorSelectedId(null);
  }, [editable, model.id, mode]);

  // Unified projection shared between DependencyNetwork (canvas) and SelectionThreeE (panel)
  const baseProjection = useMemo(
    () => projectGraphModel(displayModel, expanded, origin),
    [displayModel, expanded, origin],
  );

  const projection = useMemo(
    () => ({
      ...baseProjection,
      model: filterGraphCategories(baseProjection.model, hiddenCategories),
    }),
    [baseProjection, hiddenCategories],
  );

  useEffect(() => {
    if (mode === "graph" && selectedId && !graphSelectionVisible(projection.model, selectedId)) {
      setHighlight(null);
      setDrilledSourceEdgeId(null);
      onSelect(null);
    }
  }, [mode, selectedId, projection.model, onSelect]);

  const connections = useMemo(
    () => networkConnections(displayModel, projection.model),
    [displayModel, projection.model],
  );
  const connection =
    mode === "graph" && connectionSelection?.modelId === model.id
      ? connections.find((group) => group.key === connectionSelection.key)
      : undefined;
  useEffect(() => {
    if (
      connectionSelection &&
      (connectionSelection.modelId !== model.id ||
        !connections.some((group) => group.key === connectionSelection.key))
    )
      setConnectionSelection(null);
  }, [connectionSelection, connections, model.id]);
  // Reset drill-down when selection changes from outside, or when mode/model/origin/expanded changes
  useEffect(() => {
    setDrilledSourceEdgeId(null);
    if (mode !== "diagram") {
      setSequenceContext(null);
    }
  }, [model.id, mode, expanded, origin]);

  const activeRelationshipId = drilledSourceEdgeId ?? selectedId;
  const selectedTeachingRelationship =
    scenarioEditing && selectedId?.startsWith("teaching:")
      ? displayModel.edges.find((edge) => edge.id === selectedId)
      : undefined;

  const handleSelect = (id: string | null) => {
    setHighlight(null);
    setSequenceContext(null);
    if (editable) {
      setEditorSelectedId(id);
      return;
    }
    if (!id) {
      setDrilledSourceEdgeId(null);
      onSelect(null);
      return;
    }
    const sourceEdge = displayModel.edges.find((edge) => edge.id === id);
    if (
      mode !== "graph" ||
      connection ||
      (sourceEdge && (sourceEdge.underlyingEdgeIds?.length ?? 0) <= 1)
    ) {
      setDrilledSourceEdgeId(null);
      onSelect(id);
      return;
    }
    const matchingProjectedEdge = projection.model.edges.find(
      (e) => e.id === id || e.underlyingEdgeIds?.includes(id),
    );
    if (
      matchingProjectedEdge &&
      matchingProjectedEdge.id !== id &&
      matchingProjectedEdge.underlyingEdgeIds?.includes(id)
    ) {
      onSelect(matchingProjectedEdge.id);
      setDrilledSourceEdgeId(id);
    } else {
      onSelect(id);
      setDrilledSourceEdgeId(null);
    }
  };

  const projectedEdge = useMemo(() => {
    if (!selectedId || mode !== "graph" || connection) return undefined;
    const original = displayModel.edges.find((edge) => edge.id === selectedId);
    if (original && (original.underlyingEdgeIds?.length ?? 0) <= 1) return undefined;
    return projection.model.edges.find(
      (e) => e.id === selectedId || e.underlyingEdgeIds?.includes(selectedId),
    );
  }, [displayModel, projection, selectedId, mode, connection]);

  const activeSequenceContext = mode === "diagram" ? sequenceContext : null;
  const workspace = useRef<HTMLDivElement>(null);
  const canvasSelectedId = editable ? editorSelectedId : selectedId;
  const dockOpen = !editable && Boolean(selectedId || connection);
  const [workspaceHeight, setWorkspaceHeight] = useState(700);
  useEffect(() => {
    if (!dockOpen) return;
    const update = () =>
      setWorkspaceHeight(
        Math.max(
          540,
          window.innerHeight -
            Math.max(0, workspace.current?.getBoundingClientRect().top ?? 0) -
            16,
        ),
      );
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [dockOpen]);
  const closeInspector = () => {
    setHighlight(null);
    setDrilledSourceEdgeId(null);
    setSequenceContext(null);
    setConnectionSelection(null);
    onSelect(null);
    requestAnimationFrame(() =>
      workspace.current
        ?.querySelector<HTMLElement>(
          '[data-renderer="cytoscape"], iframe[title="draw.io diagram editor"]',
        )
        ?.focus({ preventScroll: true }),
    );
  };

  return (
    <div
      data-architecture-workspace
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          closeInspector();
        }
      }}
      className={`${guidedStatic ? "flex h-full min-h-0 min-w-0 flex-col" : "space-y-2.5"} [&:fullscreen]:m-0 [&:fullscreen]:overflow-y-auto [&:fullscreen]:bg-background [&:fullscreen]:p-4`}
    >
      <div
        ref={workspace}
        style={dockOpen ? { height: workspaceHeight } : undefined}
        className={
          dockOpen
            ? "relative flex min-w-0 flex-row gap-2"
            : guidedStatic
              ? "relative flex min-h-0 min-w-0 flex-1 flex-col"
            : selectedId || connection
              ? "grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,440px)] 2xl:grid-cols-[minmax(0,1fr)_480px]"
              : "min-w-0"
        }
      >
        <div
          className={
            dockOpen
              ? `min-h-0 min-w-0 flex-1 ${mode === "diagram" ? "overflow-y-auto overscroll-contain" : "overflow-hidden"}`
              : guidedStatic
                ? "min-h-0 min-w-0 flex-1 overflow-hidden"
              : "min-w-0"
          }
        >
          {mode === "graph" && !selectedId && !connection && !guidedStatic && (
            <div className="mb-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              <p className="text-xs text-foreground">
                Click any Service node on the graph to open the Component Inspection Drawer (source
                files, dependencies, evaluation warnings), or click any Edge arrow (A ↔ B) to
                inspect exact code and config connection evidence.
              </p>
            </div>
          )}
          {mode === "graph" ? (
            <DependencyNetwork
              key={displayModel.id}
              fillHeight={dockOpen || guidedStatic}
              guidedStatic={guidedStatic}
              showPresentationOptions={showPresentationOptions && !guidedStatic}
              showLegend={showLegend}
              model={displayModel}
              selectedId={activeRelationshipId}
              onSelect={(id) => {
                setConnectionSelection(null);
                handleSelect(id);
              }}
              connections={connections}
              selectedConnectionKey={connection?.key ?? null}
              onConnectionSelect={(key) => {
                setConnectionSelection({ modelId: model.id, key });
                setHighlight(null);
                setDrilledSourceEdgeId(null);
                onSelect(null);
              }}
              onClearConnection={() => {
                setConnectionSelection(null);
                handleSelect(null);
              }}
              highlightIds={highlight?.modelId === model.id ? highlight.ids : []}
              onClearHighlight={() => setHighlight(null)}
              expanded={expanded}
              onToggleExpanded={() => {
                setExpanded((prev) => !prev);
                setDrilledSourceEdgeId(null);
              }}
              origin={origin}
              onOriginChange={(newOrigin) => {
                setOrigin(newOrigin);
                setDrilledSourceEdgeId(null);
              }}
              projection={baseProjection}
              hiddenCategories={hiddenCategories}
              scenarioMode={scenarioEditing}
              scenarioLayout={scenarioLayout}
              onScenarioConnectionCreate={onScenarioConnectionCreate}
              onScenarioNodeMove={onScenarioNodeMove}
              onHiddenCategoriesChange={(hidden) => {
                setTypeFilter({ modelId: model.id, hidden });
                setHighlight(null);
                setDrilledSourceEdgeId(null);
              }}
            />
          ) : (
            <ArchitectureDiagrams
              key={displayModel.id}
              model={displayModel}
              selectedId={canvasSelectedId}
              systemName={systemName}
              guidedStatic={guidedStatic}
              controlledKind={controlledKind}
              controlledService={controlledService}
              onServiceChange={(serviceId) => {
                if (editable) setEditorSelectedId(null);
                onServiceChange?.(serviceId);
              }}
              onKindChange={(kind, targetServiceId) => {
                if (editable) setEditorSelectedId(null);
                onKindChange?.(kind, targetServiceId);
              }}
              hideKindSelector={hideKindSelector}
              impactHighlight={impactHighlight}
              onSelect={handleSelect}
              scenarioEditing={scenarioEditing}
              onScenarioConnectionCreate={onScenarioConnectionCreate}
              scenarioLayout={scenarioLayout}
              onScenarioNodeMove={onScenarioNodeMove}
              editable={editable}
              onRelationshipCreate={onRelationshipCreate}
              onRelationshipDelete={onRelationshipDelete}
              onRelationshipReverse={onRelationshipReverse}
              onRelationshipLabelChange={onRelationshipLabelChange}
              onRelationshipRouteChange={onRelationshipRouteChange}
              onRelationshipReconnect={onRelationshipReconnect}
              onRelationshipUndo={onRelationshipUndo}
              onRelationshipRedo={onRelationshipRedo}
              canRelationshipUndo={canRelationshipUndo}
              canRelationshipRedo={canRelationshipRedo}
              {...(relationshipRoutes ? { relationshipRoutes } : {})}
              onSelectSequence={(id, seqCtx) => {
                setHighlight(null);
                setDrilledSourceEdgeId(null);
                setSequenceContext(seqCtx);
                onSelect(id);
              }}
            />
          )}
        </div>
        {!editable && <InspectorPanelWrapper
          docked={dockOpen}
          onClose={closeInspector}
          label={connection && !selectedId ? "Connection details" : "Architecture Inspector · 3E"}
        >
          {selectedTeachingRelationship && (
            <aside className="space-y-3 rounded-xl border bg-card p-3">
              <div>
                <p className="text-sm font-semibold">Teaching relationship</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {displayModel.elements.find((element) => element.id === selectedTeachingRelationship.from)?.name ?? selectedTeachingRelationship.from}
                  {" → "}
                  {displayModel.elements.find((element) => element.id === selectedTeachingRelationship.to)?.name ?? selectedTeachingRelationship.to}
                </p>
              </div>
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Relationship label</span>
                <input
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                  value={String(selectedTeachingRelationship.properties?.["label"] ?? "")}
                  onChange={(event) =>
                    onScenarioRelationshipLabelChange?.(
                      selectedTeachingRelationship.id.replace(/^teaching:/, ""),
                      event.target.value,
                    )
                  }
                />
              </label>
              <button
                type="button"
                className="inline-flex items-center text-xs font-medium text-destructive hover:underline"
                onClick={() => {
                  onScenarioRelationshipDelete?.(
                    selectedTeachingRelationship.id.replace(/^teaching:/, ""),
                  );
                  onSelect(null);
                }}
              >
                <Trash2 className="mr-1 size-3.5" />
                Delete teaching relationship
              </button>
            </aside>
          )}
          {!selectedTeachingRelationship && connection && !selectedId && (
            <ConnectionDetailsPanel
              key={connection.key}
              docked={dockOpen}
              connection={connection}
              elements={projection.model.elements}
              model={displayModel}
              projectId={displayModel.projectId}
              onInspect={(id) => {
                setDrilledSourceEdgeId(null);
                onSelect(id);
              }}
              onClose={() => {
                setConnectionSelection(null);
                handleSelect(null);
              }}
            />
          )}
          {!selectedTeachingRelationship && selectedId && (
            <SelectionThreeE
              docked={dockOpen}
              projectId={displayModel.projectId}
              key={computeSelectionScopeKey({
                model: displayModel,
                selectedId,
                projectedEdge,
                drilledSourceEdgeId,
                sequenceContext: activeSequenceContext,
              })}
              model={displayModel}
              selectedId={selectedId}
              projectedEdge={projectedEdge}
              drilledSourceEdgeId={drilledSourceEdgeId}
              sequenceContext={activeSequenceContext}
              onDrilldown={setDrilledSourceEdgeId}
              onSelect={handleSelect}
              onInspectServiceC3={
                onKindChange
                  ? (serviceId) => {
                      onServiceChange?.(serviceId);
                      onKindChange("COMPONENT", serviceId);
                    }
                  : undefined
              }
              onClose={() => {
                setHighlight(null);
                setDrilledSourceEdgeId(null);
                setSequenceContext(null);
                onSelect(null);
              }}
              {...(mode === "graph"
                ? { onHighlight: (ids: string[]) => setHighlight({ modelId: model.id, ids }) }
                : {})}
            />
          )}
        </InspectorPanelWrapper>}
      </div>
    </div>
  );
}

/** Uses the regular AppProvider query path. Keep ArchitecturePresentation itself
 * provider-free so it remains reusable in static previews and isolated tests. */
export function ArchitecturePresentationWithLecturerOverrides(
  props: Omit<ArchitecturePresentationProps, "lecturerOverrides">,
) {
  const api = useApi();
  const saved = useApiQuery("architectureDocument", {
    modelId: props.model.id,
    viewId: LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
  });
  const savedScenario = useApiQuery("architectureDocument", {
    modelId: props.model.id,
    viewId: TEACHING_SCENARIO_VIEW,
  });
  const [scenario, setScenario] = useState(() => parseTeachingScenario(undefined));
  const [scenarioDirty, setScenarioDirty] = useState(false);
  const [draftOverrides, setDraftOverrides] = useState<LecturerArchitectureOverrides>(() => emptyLecturerArchitectureOverrides());
  const [overridesDirty, setOverridesDirty] = useState(false);
  const historyRef = useRef<LecturerArchitectureOverrides[]>([]);
  const redoRef = useRef<LecturerArchitectureOverrides[]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const onScenarioSaveState = props.onScenarioSaveState;
  const savedOverrides = useMemo(
    () => parseLecturerArchitectureOverrides(saved.data?.xml),
    [saved.data?.xml],
  );
  const lecturerOverrides = overridesDirty ? draftOverrides : savedOverrides;
  useEffect(() => {
    if (!overridesDirty) setDraftOverrides(savedOverrides);
  }, [overridesDirty, savedOverrides]);
  const updateOverrides = useCallback((mutate: (current: LecturerArchitectureOverrides) => LecturerArchitectureOverrides) => {
    setDraftOverrides((current) => {
      historyRef.current = [...historyRef.current.slice(-39), current];
      redoRef.current = [];
      return mutate(current);
    });
    setOverridesDirty(true);
  }, []);
  const undoOverrides = useCallback(() => {
    const previous = historyRef.current.pop();
    if (!previous) return;
    setDraftOverrides((current) => {
      redoRef.current = [...redoRef.current.slice(-39), current];
      return previous;
    });
    setOverridesDirty(true);
  }, []);
  const redoOverrides = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    setDraftOverrides((current) => {
      historyRef.current = [...historyRef.current.slice(-39), current];
      return next;
    });
    setOverridesDirty(true);
  }, []);
  const persistOverrides = useCallback(async () => {
    if (!saved.data || !overridesDirty) return;
    await api.execute("saveArchitectureDocument", {
      modelId: props.model.id,
      viewId: LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
      expectedRevision: saved.data.revision,
      xml: serializeLecturerArchitectureOverrides(draftOverrides),
    });
    historyRef.current = [];
    redoRef.current = [];
    setOverridesDirty(false);
    await saved.refetch();
  }, [api, draftOverrides, overridesDirty, props.model.id, saved]);
  useEffect(() => {
    props.onRegisterDraftSave?.(persistOverrides);
  }, [props.onRegisterDraftSave, persistOverrides]);
  const scenarioModel = useMemo(
    () => withTeachingScenario(props.model, scenario),
    [props.model, scenario],
  );
  useEffect(() => {
    if (!savedScenario.data || scenarioDirty) return;
    setScenario(parseTeachingScenario(savedScenario.data.xml));
  }, [savedScenario.data, scenarioDirty]);
  const persistScenario = useCallback(async () => {
    if (!savedScenario.data || savingRef.current || !scenarioDirty) return;
    savingRef.current = true;
    onScenarioSaveState?.("saving");
    try {
      await api.execute("saveArchitectureDocument", {
        modelId: props.model.id,
        viewId: TEACHING_SCENARIO_VIEW,
        expectedRevision: savedScenario.data.revision,
        xml: serializeTeachingScenario(scenario),
      });
      setScenarioDirty(false);
      onScenarioSaveState?.("saved");
      void savedScenario.refetch();
    } catch {
      onScenarioSaveState?.("error");
    } finally {
      savingRef.current = false;
    }
  }, [api, onScenarioSaveState, props.model.id, savedScenario, scenario, scenarioDirty]);
  const addScenarioRelationship = useCallback(
    (from: string, to: string) => {
      if (from === to || scenario.relationships.some((item) => item.from === from && item.to === to)) return;
      setScenario((current) => ({
        ...current,
        relationships: [
          ...current.relationships,
          {
            id: crypto.randomUUID(),
            from,
            to,
            label: "Teaching relationship",
            order: current.relationships.length + 1,
          },
        ],
      }));
      setScenarioDirty(true);
    },
    [scenario.relationships],
  );
  useEffect(() => {
    if (!scenarioDirty) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persistScenario(), 850);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [persistScenario, scenarioDirty]);
  return (
    <ArchitecturePresentation
      {...props}
      model={scenarioModel}
      lecturerOverrides={lecturerOverrides}
      editable={props.editable}
      onRegisterDraftSave={props.onRegisterDraftSave}
      onRelationshipCreate={(from, to) => {
        if (from === to || lecturerOverrides.createdRelationships?.some((edge) => edge.from === from && edge.to === to)) return;
        const id = `lecturer:${crypto.randomUUID()}`;
        updateOverrides((current) => ({
          ...current,
          createdRelationships: [
            ...(current.createdRelationships ?? []),
            {
              id,
              from,
              to,
              protocol: "LECTURER_RELATIONSHIP",
              evidence: [],
              uncertain: false,
              properties: { label: "" },
            },
          ],
        }));
        return id;
      }}
      onRelationshipDelete={(id) => updateOverrides((current) => ({
        ...current,
        relationships: { ...current.relationships, [id]: { ...current.relationships[id], hidden: true } },
      }))}
      onRelationshipReverse={(id) => updateOverrides((current) => {
        const existing = props.model.edges.find((edge) => edge.id === id) ?? current.createdRelationships?.find((edge) => edge.id === id);
        const override = current.relationships[id] ?? {};
        const from = override.from ?? existing?.from;
        const to = override.to ?? existing?.to;
        if (!from || !to) return current;
        return { ...current, relationships: { ...current.relationships, [id]: { ...override, from: to, to: from } } };
      })}
      onRelationshipLabelChange={(id, label) => updateOverrides((current) => ({
        ...current,
        relationships: { ...current.relationships, [id]: { ...current.relationships[id], label } },
      }))}
      onRelationshipRouteChange={(id, route) => updateOverrides((current) => ({
        ...current,
        relationships: { ...current.relationships, [id]: { ...current.relationships[id], route } },
      }))}
      onRelationshipReconnect={(id, from, to) => updateOverrides((current) => ({
        ...current,
        relationships: { ...current.relationships, [id]: { ...current.relationships[id], from, to } },
      }))}
      onRelationshipUndo={undoOverrides}
      onRelationshipRedo={redoOverrides}
      canRelationshipUndo={historyRef.current.length > 0}
      canRelationshipRedo={redoRef.current.length > 0}
      relationshipRoutes={Object.fromEntries(
        Object.entries(lecturerOverrides.relationships)
          .filter(([, value]) => Array.isArray(value.route))
          .map(([id, value]) => [id, value.route ?? []]),
      )}
      scenarioEditing={props.scenarioEditing}
      onScenarioConnectionCreate={addScenarioRelationship}
      scenarioLayout={scenario.layout}
      onScenarioNodeMove={(nodeId, position) => {
        setScenario((current) => ({
          ...current,
          layout: { ...current.layout, [nodeId]: position },
        }));
        setScenarioDirty(true);
      }}
      onScenarioRelationshipLabelChange={(id, label) => {
        setScenario((current) => ({
          ...current,
          relationships: current.relationships.map((relationship) =>
            relationship.id === id ? { ...relationship, label } : relationship,
          ),
        }));
        setScenarioDirty(true);
      }}
      onScenarioRelationshipDelete={(id) => {
        setScenario((current) => ({
          ...current,
          relationships: current.relationships
            .filter((relationship) => relationship.id !== id)
            .map((relationship, index) => ({ ...relationship, order: index + 1 })),
        }));
        setScenarioDirty(true);
      }}
      onScenarioSaveState={onScenarioSaveState}
    />
  );
}

function InspectorPanelWrapper({
  docked,
  children,
  onClose,
  label,
}: {
  docked: boolean;
  children: React.ReactNode;
  onClose: () => void;
  label: string;
}) {
  return docked ? (
    <InspectorSidebar onClose={onClose} label={label}>
      {children}
    </InspectorSidebar>
  ) : (
    <>{children}</>
  );
}
