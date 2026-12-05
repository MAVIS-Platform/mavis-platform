import { z } from "zod";
export const RULE_VERSION = "mavis-se-3";
export type DrawioTheme = "clean" | "vibrant" | "dark" | "blueprint" | "monochrome";
export const DRAWIO_THEME_OPTIONS: { value: DrawioTheme; label: string }[] = [
  { value: "clean", label: "Light Pastel" },
  { value: "vibrant", label: "Vibrant C4" },
  { value: "dark", label: "Dark Mode" },
  { value: "blueprint", label: "Blueprint" },
  { value: "monochrome", label: "Monochrome" },
];
const nodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.string().optional(),
    type: z.string().optional(),
    parentId: z.string().nullish(),
    languageStack: z.string().nullish(),
    description: z.string().nullish(),
  })
  .passthrough();
const edgeSchema = z
  .object({
    id: z.string().min(1),
    from: z.string().optional(),
    to: z.string().optional(),
    source: z.string().optional(),
    target: z.string().optional(),
    type: z.string().optional(),
    relationType: z.string().optional(),
    originLayer: z.string().optional(),
  })
  .passthrough();
export const diagramDocument = z
  .object({
    modelVersionId: z.string(),
    notation: z.string(),
    level: z.string(),
    layoutJson: z.object({ nodes: z.array(nodeSchema), edges: z.array(edgeSchema) }).passthrough(),
  })
  .passthrough();
export type DiagramDocument = z.infer<typeof diagramDocument>;
export type DiagramNode = z.infer<typeof nodeSchema>;
export const kindOf = (node: DiagramNode) => node.kind ?? node.type ?? "UNKNOWN";
export const ends = (edge: DiagramDocument["layoutJson"]["edges"][number]) => ({
  from: edge.from ?? edge.source ?? "",
  to: edge.to ?? edge.target ?? "",
});
export const isMessagingBrokerKind = (kind: string) =>
  kind === "QUEUE_BROKER" || kind === "MESSAGE_CHANNEL";

/** Normalizes runtime/bracket annotations (e.g. "SERVICE_HTTP_CALL · VERIFIED_RUNTIME") to base protocol. */
export function baseProtocol(raw?: string | null): string {
  return String(raw ?? "")
    .replace(/\s*·\s*(?:RUNTIME_OBSERVED|VERIFIED_RUNTIME)\b.*$/i, "")
    .replace(/\s*\[[^\]]*\]\s*$/, "")
    .trim();
}

export function orientMessagingEdge<
  E extends DiagramDocument["layoutJson"]["edges"][number],
>(edge: E, byId: Map<string, DiagramNode>): E {
  const type = baseProtocol(edge.relationType ?? edge.type);
  const { from, to } = ends(edge);
  const fromNode = byId.get(from);
  const toNode = byId.get(to);
  if (!fromNode || !toNode) return edge;
  const fromBroker = isMessagingBrokerKind(kindOf(fromNode));
  const toBroker = isMessagingBrokerKind(kindOf(toNode));
  if (type === "MESSAGE_SUBSCRIBE" && !fromBroker && toBroker) {
    return { ...edge, from: to, to: from, source: to, target: from };
  }
  if (type === "MESSAGE_PUBLISH" && fromBroker && !toBroker) {
    return { ...edge, from: to, to: from, source: to, target: from };
  }
  return edge;
}

export type TransportCategory = "ASYNC" | "DATABASE" | "SYNC";

export function transportCategory(type: string): TransportCategory {
  const base = baseProtocol(type);
  if (base === "MESSAGE_PUBLISH" || base === "MESSAGE_SUBSCRIBE") return "ASYNC";
  if (base === "DATABASE_ACCESS" || base === "DATABASE_QUERY") return "DATABASE";
  return "SYNC";
}

export function relationPriorityRank(type: string): number {
  switch (baseProtocol(type)) {
    case "SERVICE_HTTP_CALL":
      return 0;
    case "RUNTIME_OBSERVED":
      return 1;
    case "GATEWAY_ROUTE":
      return 2;
    case "DATABASE_ACCESS":
    case "DATABASE_QUERY":
      return 3;
    case "MESSAGE_PUBLISH":
    case "MESSAGE_SUBSCRIBE":
      return 4;
    case "CONFIGURED_ENDPOINT":
      return 5;
    case "SERVICE_DISCOVERY":
    case "TRACING_EXPORT":
    case "CONFIGURATION_DEPENDENCY":
      return 6;
    case "DECLARED_LINK":
    case "USES_API":
    case "CODE_DEPENDENCY":
    case "DECLARED_COMPOSE":
      return 7;
    default:
      return 8;
  }
}

export function mergeOriginLayer(a?: string, b?: string): string | undefined {
  if (a === "STATIC_AND_RUNTIME" || b === "STATIC_AND_RUNTIME") return "STATIC_AND_RUNTIME";
  const isRuntime = (v?: string) => v === "RUNTIME";
  const isStatic = (v?: string) => v === "STATIC" || v === "CONFIG";
  if ((isRuntime(a) && isStatic(b)) || (isStatic(a) && isRuntime(b))) {
    return "STATIC_AND_RUNTIME";
  }
  return isRuntime(a) || isRuntime(b) ? "RUNTIME" : (a ?? b);
}

export function mergeParallelEdges<
  E extends DiagramDocument["layoutJson"]["edges"][number],
>(edges: E[], byId?: Map<string, DiagramNode>): E[] {
  const merged = new Map<string, E>();
  for (const rawEdge of edges) {
    const edge = byId ? orientMessagingEdge(rawEdge, byId) : rawEdge;
    const { from, to } = ends(edge);
    if (!from || !to) continue;
    const type = baseProtocol(edge.relationType ?? edge.type) || "UNKNOWN";
    const key = `${from}::${to}::${transportCategory(type)}`;
    const ids = Array.isArray(edge["underlyingEdgeIds"])
      ? (edge["underlyingEdgeIds"] as string[])
      : [edge.id];
    const prior = merged.get(key);
    if (!prior) {
      merged.set(key, {
        ...edge,
        underlyingEdgeIds: Array.from(new Set(ids)),
      });
      continue;
    }
    const priorIds = Array.isArray(prior["underlyingEdgeIds"])
      ? (prior["underlyingEdgeIds"] as string[])
      : [prior.id];
    const combinedIds = Array.from(new Set([...priorIds, ...ids]));
    const mergedOrigin = mergeOriginLayer(prior.originLayer, edge.originLayer);
    const priorType = String(prior.relationType ?? prior.type ?? "UNKNOWN");
    if (relationPriorityRank(type) < relationPriorityRank(priorType)) {
      merged.set(key, {
        ...edge,
        id: prior.id,
        ...(mergedOrigin ? { originLayer: mergedOrigin } : {}),
        underlyingEdgeIds: combinedIds,
      });
    } else {
      (prior as Record<string, unknown>)["underlyingEdgeIds"] = combinedIds;
      if (mergedOrigin) prior.originLayer = mergedOrigin;
    }
  }
  return [...merged.values()];
}

export function projectDiagram(raw: unknown, containerId?: string): DiagramDocument {
  const doc = diagramDocument.parse(raw);
  const nodes = doc.layoutJson.nodes;
  const ids = new Set(nodes.map((node) => node.id));
  const edges = doc.layoutJson.edges;
  if (
    ids.size !== nodes.length ||
    new Set(edges.map((edge) => edge.id)).size !== edges.length ||
    edges.some((edge) => {
      const { from, to } = ends(edge);
      return !ids.has(from) || !ids.has(to);
    })
  )
    throw new Error("Invalid diagram topology");
  if (!containerId) return doc;
  if (
    doc.notation !== "C4" ||
    doc.level !== "COMPONENT" ||
    !nodes.some((node) => node.id === containerId && kindOf(node) === "SERVICE_CONTAINER")
  )
    throw new Error("Invalid component container scope");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ownerContainer = (id: string): string => {
    const seen = new Set<string>();
    let cur = id;
    while (byId.get(cur)?.parentId && !seen.has(cur)) {
      seen.add(cur);
      cur = byId.get(cur)!.parentId!;
    }
    return cur;
  };
  const focus = new Set(
    nodes
      .filter((node) => node.parentId === containerId && kindOf(node) !== "CLASS_INTERFACE")
      .map((node) => node.id),
  );
  // Strict C4 Level 3 isolation: external COMPONENT / CLASS_INTERFACE endpoints roll up
  // to their owning parent CONTAINER instead of rendering external component boxes.
  const rollUpEndpoint = (id: string): string | null => {
    const node = byId.get(id);
    if (!node) return null;
    const kind = kindOf(node);
    if (kind === "CLASS_INTERFACE") {
      const owning = ownerContainer(id);
      return owning && owning !== id && owning !== containerId ? owning : null;
    }
    if (kind === "COMPONENT" && node.parentId !== containerId) {
      const owning = ownerContainer(id);
      return owning && owning !== id ? owning : id;
    }
    return id;
  };
  const visible = new Set([...focus, containerId]);
  const shownEdges: typeof edges = [];
  for (const rawEdge of edges) {
    const oriented = orientMessagingEdge(rawEdge, byId);
    const { from: rawFrom, to: rawTo } = ends(oriented);
    const effFrom = rollUpEndpoint(rawFrom);
    const effTo = rollUpEndpoint(rawTo);
    if (!effFrom || !effTo || effFrom === effTo) continue;
    if (!focus.has(effFrom) && !focus.has(effTo)) continue;
    visible.add(effFrom);
    visible.add(effTo);
    shownEdges.push(
      effFrom !== rawFrom || effTo !== rawTo
        ? {
            ...oriented,
            from: effFrom,
            to: effTo,
            source: effFrom,
            target: effTo,
            underlyingEdgeIds: Array.isArray(oriented["underlyingEdgeIds"])
              ? oriented["underlyingEdgeIds"]
              : [oriented.id],
          }
        : oriented,
    );
  }
  const projectedNodes = nodes
    .filter((node) => visible.has(node.id))
    .map((node) => {
      if (node.id !== containerId && node.parentId !== containerId && node.parentId) {
        const { parentId: _dropParent, ...externalRoot } = node;
        return externalRoot;
      }
      return node;
    });
  return {
    ...doc,
    scopeContainerId: containerId,
    omittedNodes: nodes.length - visible.size,
    omittedEdges: edges.length - shownEdges.length,
    layoutJson: {
      ...doc.layoutJson,
      nodes: projectedNodes,
      edges: shownEdges,
    },
  };
}
export function componentContainers(raw: unknown) {
  const doc = diagramDocument.parse(raw);
  return doc.layoutJson.nodes
    .filter((node) => kindOf(node) === "SERVICE_CONTAINER")
    .map((node) => ({
      id: node.id,
      name: node.name,
      componentCount: doc.layoutJson.nodes.filter(
        (child) => child.parentId === node.id && kindOf(child) === "COMPONENT",
      ).length,
    }))
    .sort((a, b) => b.componentCount - a.componentCount || a.name.localeCompare(b.name));
}
const relations: Record<string, string> = {
  USES_API: "Uses exposed API",
  DECLARED_COMPOSE: "Compose startup dependency",
  DECLARED_LINK: "Compose link (declared)",
  CODE_DEPENDENCY: "Code dependency",
  SERVICE_HTTP_CALL: "HTTP call (declared)",
  CONFIGURATION_DEPENDENCY: "Loads configuration",
  SERVICE_DISCOVERY: "Service discovery (configured)",
  TRACING_EXPORT: "Exports traces (configured)",
  GATEWAY_ROUTE: "Routes HTTP (configured)",
  CONFIGURED_ENDPOINT: "Endpoint reference (configured)",
  DATABASE_ACCESS: "Database access",
  DATABASE_QUERY: "Database query",
  MESSAGE_PUBLISH: "Declares publishing to",
  MESSAGE_SUBSCRIBE: "Delivers messages to",
};
export function relationLabel(edge: DiagramDocument["layoutJson"]["edges"][number]) {
  const raw = baseProtocol(edge.relationType ?? edge.type);
  const label = relations[raw] ?? (raw.replaceAll("_", " ") || "Unclassified relationship");
  const properties = edge["properties"];
  const profile = properties && typeof properties === "object" ? (properties as Record<string, unknown>)["profile"] : null;
  return typeof profile === "string" && profile ? label + " [profile: " + profile + "]" : label;
}
// S2e: C4 Container messaging labels may append the channel protocol in brackets. The protocol
// comes ONLY from the MESSAGE_CHANNEL endpoint's properties.protocol (non-blank string) — never
// from the channel name, languageStack, transportAuthority, relation kind, or a default. The
// edge direction stays the current contract (publish: producer→channel; subscribe: channel→consumer).
export function containerDatabaseLabel(
  edge: DiagramDocument["layoutJson"]["edges"][number],
  nodesById: Map<string, DiagramNode>,
): string | null {
  const type = baseProtocol(edge.relationType ?? edge.type);
  if (type !== "DATABASE_ACCESS" && type !== "DATABASE_QUERY") return null;
  const dbId = ends(edge).to;
  const db = nodesById.get(dbId);
  if (!db || kindOf(db) !== "DATABASE") return null;
  const props = (db as Record<string, unknown>)["properties"];
  const protocol =
    props && typeof props === "object" ? (props as Record<string, unknown>)["protocol"] : undefined;
  if (typeof protocol !== "string" || protocol.trim() === "") return null;
  return `${relationLabel(edge)} [${protocol.trim()}]`;
}

export function containerMessagingLabel(
  edge: DiagramDocument["layoutJson"]["edges"][number],
  nodesById: Map<string, DiagramNode>,
): string | null {
  const type = baseProtocol(edge.relationType ?? edge.type);
  if (type !== "MESSAGE_PUBLISH" && type !== "MESSAGE_SUBSCRIBE") return null;
  const channelId = type === "MESSAGE_PUBLISH" ? ends(edge).to : ends(edge).from;
  const channel = nodesById.get(channelId);
  if (!channel || kindOf(channel) !== "MESSAGE_CHANNEL") return null;
  const props = (channel as Record<string, unknown>)["properties"];
  const protocol =
    props && typeof props === "object" ? (props as Record<string, unknown>)["protocol"] : undefined;
  if (typeof protocol !== "string" || protocol.trim() === "") return null;
  return `${relationLabel(edge)} [${protocol}]`;
}
export function wrapText(text: string, max = 30) {
  const result: string[] = [];
  let line = "";
  const words = text
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .flatMap((word) => {
      if (Array.from(word).length <= max) return [word];
      const camelParts = word.split(/(?<=[a-z0-9])(?=[A-Z])/);
      if (camelParts.length <= 1) return [word];
      const grouped: string[] = [];
      let acc = "";
      for (const part of camelParts) {
        if (acc && Array.from(acc + part).length > max) {
          grouped.push(acc);
          acc = part;
        } else {
          acc += part;
        }
      }
      if (acc) grouped.push(acc);
      return grouped;
    });
  for (const word of words) {
    for (let offset = 0; offset < Array.from(word).length; offset += max) {
      const part = Array.from(word)
        .slice(offset, offset + max)
        .join("");
      if (Array.from(line + (line ? " " : "") + part).length > max) {
        if (line) result.push(line);
        line = part;
      } else line += (line ? " " : "") + part;
    }
  }
  if (line) result.push(line);
  return result.length ? result : [""];
}
export function nodeText(node: DiagramNode) {
  const type = kindOf(node);
  const labels: Record<string, string> = {
    PROCESS_UNIT: "Process unit · declared",
    LOGICAL_COMPONENT: "Logical component",
    CLASS_INTERFACE: "Class / Interface",
  };
  const label =
    labels[type] ??
    (type === "SYSTEM"
      ? "Software system"
      : type === "PACKAGE"
        ? "Source package"
        : type === "DATASTORE_GROUP"
          ? "Data store group"
          : type === "SERVICE_GROUP"
            ? "Service group"
            : type === "CHANNEL_GROUP"
              ? "Channel group"
              : type === "SERVICE_CONTAINER"
                ? "Container"
                : type === "COMPONENT"
                  ? "Component"
                  : type === "MESSAGE_CHANNEL"
                    ? "Message channel"
                    : type === "DATABASE"
                      ? "Database"
                      : type === "QUEUE_BROKER"
                        ? "Queue / Broker"
                        : type === "PERSON" || type === "ACTOR"
                          ? "Person"
                          : type === "EXTERNAL_SYSTEM"
                            ? "External system"
                            : "Unknown element");
  const technology =
    node.languageStack === "JAVA_SPRING"
      ? "Java / Spring"
      : node.languageStack === "CSHARP_DOTNET"
        ? "C# / .NET"
        : node.languageStack;
  return [
    ...wrapText(node.name),
    ...wrapText(`[${label}${technology ? " · " + technology : ""}]`),
    ...(node.description ? wrapText(node.description) : []),
  ];
}
export function palette(theme: DrawioTheme) {
  if (theme === "vibrant")
    return {
      background: "#FFFFFF",
      text: "#0F172A",
      nodeText: "#FFFFFF",
      line: "#1E293B",
      internal: "#1168BD",
      data: "#0F766E",
      external: "#475569",
      person: "#08427B",
      system: "#0B4884",
      border: "#0B4884",
    };
  if (theme === "monochrome")
    return {
      background: "#FFFFFF",
      text: "#000000",
      nodeText: "#000000",
      line: "#000000",
      internal: "#FFFFFF",
      data: "#FFFFFF",
      external: "#FFFFFF",
      person: "#FFFFFF",
      system: "#FFFFFF",
      border: "#000000",
    };
  if (theme === "dark")
    return {
      background: "#161B22",
      text: "#E6EDF3",
      nodeText: "#E6EDF3",
      line: "#94A3B8",
      internal: "#233C59",
      data: "#203E35",
      external: "#30363D",
      person: "#1E3A5F",
      system: "#1F4E79",
      border: "#91B8E2",
    };
  if (theme === "blueprint")
    return {
      background: "#082032",
      text: "#E0F2FE",
      nodeText: "#E0F2FE",
      line: "#7DD3FC",
      internal: "#0B3658",
      data: "#13443E",
      external: "#243747",
      person: "#0D47A1",
      system: "#1565C0",
      border: "#7DD3FC",
    };
  return {
    background: "#FFFFFF",
    text: "#172B4D",
    nodeText: "#172B4D",
    line: "#475569",
    internal: "#EAF2FF",
    data: "#E7F2EC",
    external: "#F1F3F5",
    person: "#DCEBFF",
    system: "#D8E8FF",
    border: "#64748B",
  };
}
export function nodeStyle(kind: string, theme: DrawioTheme) {
  const p = palette(theme);
  const shape =
    kind === "DATABASE"
      ? "shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=12;spacingTop=18;"
      : ["QUEUE_BROKER", "MESSAGE_CHANNEL"].includes(kind)
        ? "shape=process;"
        : kind === "PERSON"
          ? "rounded=1;arcSize=10;"
          : "rounded=1;arcSize=8;";
  const fill = [
    "DATABASE",
    "QUEUE_BROKER",
    "MESSAGE_CHANNEL",
    "DATASTORE_GROUP",
    "CHANNEL_GROUP",
  ].includes(kind)
    ? p.data
    : kind === "PERSON"
      ? p.person
      : kind === "SYSTEM"
        ? p.system
        : kind === "EXTERNAL_SYSTEM" || kind === "UNKNOWN"
          ? p.external
          : p.internal;
  return `${shape}whiteSpace=wrap;html=0;fontFamily=Arial;fontSize=14;fontColor=${p.nodeText};fillColor=${fill};strokeColor=${p.border};strokeWidth=1.5;spacing=14;align=center;verticalAlign=middle;`;
}

export function nodeHtml(node: DiagramNode) {
  const escaped = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const lines = nodeText(node),
    count = wrapText(node.name).length;
  return `<div style="font-family:Arial;line-height:1.3"><div style="font-size:16px;font-weight:bold">${lines.slice(0, count).map(escaped).join("<br>")}</div><div style="font-size:12px;margin-top:6px">${lines.slice(count).map(escaped).join("<br>")}</div></div>`;
}

export function selectRelationships(
  doc: DiagramDocument,
  view: "all" | "source" | "declared" | "runtime" = "all",
): DiagramDocument {
  if (view === "all") return doc;
  const edges = doc.layoutJson.edges.filter((edge) => {
    const declared =
      (edge.relationType ?? edge.type) === "DECLARED_COMPOSE" || edge.originLayer === "DEPLOYMENT";
    const runtime = ["RUNTIME", "STATIC_AND_RUNTIME"].includes(edge.originLayer ?? "");
    return view === "declared"
      ? declared
      : view === "runtime"
        ? runtime
        : !declared && (!runtime || edge.originLayer === "STATIC_AND_RUNTIME");
  });
  return {
    ...doc,
    relationshipView: view,
    omittedEdges: Number(doc["omittedEdges"] ?? 0) + doc.layoutJson.edges.length - edges.length,
    layoutJson: { ...doc.layoutJson, edges },
  };
}
