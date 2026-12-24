import type { ElementDefinition } from "cytoscape";
import type { ArchitecturalModel } from "@/types/domain";
import { networkPositions } from "./network-layout";
import type { NetworkConnection } from "./network-connections";
import { exploreAppearance } from "./explore-layout";

export function networkBadge(type?: string) {
  switch (type) {
    case "SERVICE_CONTAINER":
      return "[SVC]";
    case "DATABASE":
      return "[DB]";
    case "QUEUE_BROKER":
    case "MESSAGE_CHANNEL":
      return "[QUEUE]";
    case "COMPONENT":
      return "[COMP]";
    case "PERSON":
      return "[ACTOR]";
    case "EXTERNAL_SYSTEM":
      return "[EXT]";
    default:
      return "[UNKNOWN]";
  }
}

export function networkColor(type?: string) {
  switch (type) {
    case "SERVICE_CONTAINER":
      return "#397ed7";
    case "DATABASE":
      return "#16815d";
    case "QUEUE_BROKER":
    case "MESSAGE_CHANNEL":
      return "#9455c9";
    case "PERSON":
      return "#4f46e5";
    case "EXTERNAL_SYSTEM":
      return "#b7791f";
    case "COMPONENT":
      return "#d65370";
    default:
      return "#94a3b8";
  }
}

export function shortProtocolLabel(
  protocol: string,
  edge?: ArchitecturalModel["edges"][number],
  nodes?: Map<string, ArchitecturalModel["elements"][number]>,
): string {
  if (protocol === "TEACHING_SCENARIO") {
    const label = edge?.properties?.["label"];
    return typeof label === "string" && label.trim() ? label : "Scenario step";
  }
  switch (protocol) {
    case "GATEWAY_ROUTE":
      return "Route";
    case "SERVICE_HTTP_CALL": {
      const props = edge?.properties as Record<string, unknown> | undefined;
      const meta = [
        props?.["clientFramework"],
        props?.["client"],
        props?.["resilience"],
        props?.["label"],
        edge ? nodes?.get(edge.from)?.technology : undefined,
        edge ? nodes?.get(edge.to)?.technology : undefined,
      ]
        .filter((v): v is string => typeof v === "string" && v.trim() !== "")
        .join(" ");
      if (/feign/i.test(meta)) return "HTTP / Feign";
      if (/polly|httpclient|apiclient|\.net|c#|asp\.net/i.test(meta)) {
        return "HTTP / HttpClient";
      }
      return "HTTP";
    }
    case "DATABASE_ACCESS":
      return "DB / Cache";
    case "MESSAGE_PUBLISH":
      return "Publish";
    case "MESSAGE_SUBSCRIBE":
      return "Subscribe";
    case "SERVICE_DISCOVERY":
      return "Eureka";
    case "TRACING_EXPORT":
      return "OTLP";
    default:
      return protocol;
  }
}

// Renderer IDs are namespaced; source IDs remain unchanged for evidence and 3E.
export function networkElements(
  model: ArchitecturalModel,
  aspectRatio: number | null = 2,
  connections?: NetworkConnection[],
): ElementDefinition[] {
  // Interactive canvases supply viewport-aware positions when they mount.
  // Other callers retain the existing standalone preset layout.
  const positions = aspectRatio === null ? undefined : networkPositions(model, aspectRatio);
  const appearance = exploreAppearance(model);
  const nodes = new Map(model.elements.map((node) => [node.id, node]));
  const degree = new Map<string, number>();
  for (const edge of model.edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const rankedDegrees = [...degree.values()].sort((a, b) => b - a);
  const hubThreshold = Math.max(2, rankedDegrees[Math.min(5, rankedDegrees.length - 1)] ?? 2);
  return [
    ...model.elements.map((node) => ({
      group: "nodes" as const,
      classes: (degree.get(node.id) ?? 0) >= hubThreshold ? "hub" : "",
      ...(positions ? { position: positions.get(node.id)! } : {}),
      data: {
        id: `node:${node.id}`,
        sourceId: node.id,
        label: `${networkBadge(node.elementType)} ${node.name}`,
        name: node.name,
        color: networkColor(node.elementType),
        exploreColor: appearance.get(node.id)!.color,
        glowImage: appearance.get(node.id)!.image,
        size: Math.min(46, 18 + Math.sqrt(degree.get(node.id) ?? 0) * 5.2),
        exploreSize: Math.min(150, 28 + Math.sqrt(degree.get(node.id) ?? 0) * 32),
        haloSize: Math.min(22, 3 + (degree.get(node.id) ?? 0) * 1.4),
        elementType: node.elementType,
      },
    })),
    ...(connections
      ? connections.map((connection) => {
          const priorityRank = (protocol: string) => {
            switch (protocol) {
              case "SERVICE_HTTP_CALL":
                return 0;
              case "GATEWAY_ROUTE":
                return 1;
              case "DATABASE_ACCESS":
              case "DATABASE_QUERY":
                return 2;
              case "MESSAGE_PUBLISH":
              case "MESSAGE_SUBSCRIBE":
                return 3;
              case "SERVICE_DISCOVERY":
              case "TRACING_EXPORT":
              case "CONFIGURATION_DEPENDENCY":
                return 4;
              case "CONFIGURED_ENDPOINT":
                return 5;
              case "DECLARED_COMPOSE":
              case "DECLARED_LINK":
                return 7;
              default:
                return 6;
            }
          };
          const orderedRels = [...connection.relationships].sort(
            (a, b) => priorityRank(a.edge.protocol) - priorityRank(b.edge.protocol),
          );
          const primary = orderedRels[0]!;
          const orderedIds = orderedRels.map((row) => row.id);
          const hasRuntime = connection.relationships.some(
            (r) =>
              r.edge.originLayer === "RUNTIME" ||
              r.edge.originLayer === "STATIC_AND_RUNTIME" ||
              r.edge.protocol.includes("RUNTIME"),
          );
          const baseColor = hasRuntime
            ? "#10b981"
            : networkColor(nodes.get(primary.fromElementId)?.elementType);
          return {
            group: "edges" as const,
            classes: hasRuntime ? "runtime-verified directed-static" : "directed-static",
            data: {
              id: connection.key,
              connectionKey: connection.key,
              sourceId: connection.key,
              source: `node:${primary.fromElementId}`,
              target: `node:${primary.toElementId}`,
              label: hasRuntime
                ? `⚡ ${connection.relationshipIds.length} relationship(s) · VERIFIED_RUNTIME`
                : `${connection.relationshipIds.length} recorded relationship(s)`,
              shortLabel: shortProtocolLabel(primary.edge.protocol, primary.edge, nodes),
              color: baseColor,
              exploreColor: hasRuntime ? "#10b981" : appearance.get(primary.fromElementId)!.color,
              lineStyle: "solid",
              isRuntime: hasRuntime ? "true" : "false",
              underlyingEdgeIds: orderedIds,
              projectedEdgeIds: connection.projectedEdgeIds,
            },
          };
        })
      : model.edges
          .filter((edge) => nodes.has(edge.from) && nodes.has(edge.to))
          .map((edge) => {
            const isTeaching = edge.protocol === "TEACHING_SCENARIO";
            const hasRuntime =
              edge.originLayer === "RUNTIME" ||
              edge.originLayer === "STATIC_AND_RUNTIME" ||
              edge.protocol.includes("RUNTIME");
            return {
              group: "edges" as const,
              classes: isTeaching
                ? "teaching-relationship directed-static"
                : hasRuntime
                  ? "runtime-verified directed-static"
                  : "directed-static",
              data: {
                id: `edge:${edge.id}`,
                sourceId: edge.id,
                source: `node:${edge.from}`,
                target: `node:${edge.to}`,
                label: edge.protocol,
                shortLabel: shortProtocolLabel(edge.protocol, edge, nodes),
                color: isTeaching
                  ? "#16a34a"
                  : hasRuntime
                    ? "#10b981"
                    : networkColor(nodes.get(edge.from)?.elementType),
                exploreColor: hasRuntime ? "#10b981" : appearance.get(edge.from)!.color,
                lineStyle: isTeaching
                  ? "dashed"
                  : edge.uncertain
                  ? "dotted"
                  : edge.protocol === "DECLARED_COMPOSE" || edge.originLayer === "DEPLOYMENT"
                    ? "dashed"
                    : "solid",
                isRuntime: hasRuntime ? "true" : "false",
                underlyingEdgeIds: edge.underlyingEdgeIds ?? [edge.id],
              },
            };
          })),
  ];
}

export function networkFocus(
  source: ArchitecturalModel,
  view: ArchitecturalModel,
  selectedId: string | null,
  highlightIds: readonly string[],
) {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const visible = new Set(view.elements.map((node) => node.id));
  const parents = new Map(source.elements.map((node) => [node.id, node.parentId]));
  function representative(id: string) {
    const seen = new Set<string>();
    while (!visible.has(id) && !seen.has(id)) {
      seen.add(id);
      const parent = parents.get(id);
      if (!parent) return;
      id = parent;
    }
    if (visible.has(id)) nodes.add(id);
  }
  const ids = new Set(highlightIds.length ? highlightIds : selectedId ? [selectedId] : []);
  for (const id of ids) representative(id);
  for (const edge of view.edges) {
    const selectedEdge = ids.has(edge.id) || edge.underlyingEdgeIds?.some((id) => ids.has(id));
    const adjacent = !highlightIds.length && (edge.from === selectedId || edge.to === selectedId);
    if (selectedEdge || adjacent) {
      edges.add(edge.id);
      nodes.add(edge.from);
      nodes.add(edge.to);
    }
  }
  return { nodes, edges, active: ids.size > 0 };
}
