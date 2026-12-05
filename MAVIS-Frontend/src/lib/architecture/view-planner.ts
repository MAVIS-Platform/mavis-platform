import {
  diagramDocument,
  ends,
  kindOf,
  mergeOriginLayer,
  mergeParallelEdges,
  orientMessagingEdge,
  projectDiagram,
  relationPriorityRank,
  type DiagramDocument,
} from "../drawio/rules";
import { resolveSystemName } from "./system-name";
export const VIEW_POLICY_VERSION = "architecture-views-2";
export type ArchitectureView = {
  id: string;
  title: string;
  purpose: string;
  kind: "overview" | "container" | "component" | "deployment" | "messaging";
  document: DiagramDocument;
};
// S2d system-scope classification for the C4 Container view. Membership reuses existing node
// metadata only (elementType + properties.resourceRole) — never layout position, name patterns
// or connections. Unresolved ownership stays outside the boundary with an explicit warning.
// This classification is MAVISS projection policy based on the verified model contract — it is
// NOT a universal C4 rule that every SERVICE_CONTAINER/MESSAGE_CHANNEL belongs to one system.
const SYSTEM_BOUNDARY_ID = "system:boundary";

export function propsOf(node: unknown): Record<string, unknown> | undefined {
  if (!node || typeof node !== "object") return undefined;
  const props = (node as Record<string, unknown>)["properties"];
  return props && typeof props === "object" ? (props as Record<string, unknown>) : undefined;
}

export function isLogicalDatastore(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  const kind = String(record["kind"] ?? record["type"] ?? record["elementType"] ?? "");
  return kind === "DATABASE" && propsOf(node)?.["resourceRole"] === "LOGICAL_DATASTORE";
}

export function physicalHostOf(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  const rawHost = propsOf(node)?.["physicalHost"];
  if (typeof rawHost === "string" && rawHost.trim()) return rawHost.trim().toLowerCase();
  const name = (node as Record<string, unknown>)["name"];
  if (isLogicalDatastore(node) && typeof name === "string" && name.includes(" @ ")) {
    const idx = name.lastIndexOf(" @ ");
    const suffix = name.slice(idx + 3).trim().toLowerCase();
    if (suffix) return suffix;
  }
  return null;
}

/** Orients AI-enriched EXTERNAL_SYSTEM links as outbound unless explicitly confirmed inbound. */
export function orientAiExternalEdge<
  T extends {
    from?: string | undefined;
    to?: string | undefined;
    source?: string | undefined;
    target?: string | undefined;
    properties?: unknown;
  },
>(edge: T, byId: ReadonlyMap<string, object>): T {
  const edgeProps = propsOf(edge);
  if (edgeProps?.["evidenceBasis"] !== "AI_C4_SKILL") return edge;
  const fromId = edge.from ?? edge.source ?? "";
  const toId = edge.to ?? edge.target ?? "";
  const fromNode = byId.get(fromId) as Record<string, unknown> | undefined;
  const toNode = byId.get(toId) as Record<string, unknown> | undefined;
  const fromKind = fromNode ? String(fromNode["kind"] ?? fromNode["type"] ?? fromNode["elementType"] ?? "") : "";
  const toKind = toNode ? String(toNode["kind"] ?? toNode["type"] ?? toNode["elementType"] ?? "") : "";
  if (
    fromKind === "EXTERNAL_SYSTEM" &&
    toKind === "SERVICE_CONTAINER" &&
    propsOf(fromNode)?.["contextFactOrigin"] !== "USER_CONFIRMED"
  ) {
    return { ...edge, from: toId, to: fromId, source: toId, target: fromId };
  }
  return edge;
}

const hasRepoOwnership = (node: DiagramDocument["layoutJson"]["nodes"][number]): boolean => {
  const props = propsOf(node);
  if (!props) return false;
  if (
    props["resourceRole"] === "LOGICAL_DATASTORE" ||
    props["sourceType"] === "DOCKER_COMPOSE" ||
    props["enrichmentSource"] === "AI_C4_SKILL"
  ) {
    return true;
  }
  for (const key of ["ownerService", "classificationSource", "sourcePath"] as const) {
    const val = props[key];
    if (typeof val === "string" && val.trim().length > 0) return true;
  }
  const deployMeta = props["deploymentMetadata"];
  if (deployMeta && typeof deployMeta === "object") {
    const composePath = (deployMeta as Record<string, unknown>)["composeFilePath"];
    if (typeof composePath === "string" && composePath.trim().length > 0) return true;
  }
  return false;
};

const insideSystemScope = (node: DiagramDocument["layoutJson"]["nodes"][number]) => {
  const kind = kindOf(node);
  if (kind === "SERVICE_CONTAINER" || kind === "MESSAGE_CHANNEL") return true;
  if (kind === "DATABASE" || kind === "QUEUE_BROKER") return hasRepoOwnership(node);
  return false;
};
const outsideAsExternal = (node: DiagramDocument["layoutJson"]["nodes"][number]) =>
  ["EXTERNAL_SYSTEM", "PERSON"].includes(kindOf(node));
const deployment = (edge: DiagramDocument["layoutJson"]["edges"][number]) =>
  edge.relationType === "DECLARED_COMPOSE" || edge.relationType === "DECLARED_LINK" ||
  edge.type === "DECLARED_COMPOSE" || edge.type === "DECLARED_LINK" ||
  edge.originLayer === "DEPLOYMENT";
export function planArchitectureViews(
  raw: unknown,
  options?: { systemName?: string | undefined },
) {
  const model = diagramDocument.parse(raw);
  const nodes = model.layoutJson.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const roots = nodes.filter((node) => !node.parentId);
  const owner = (id: string): string => {
    const seen = new Set<string>();
    while (byId.get(id)?.parentId && !seen.has(id)) {
      seen.add(id);
      id = byId.get(id)!.parentId!;
    }
    return id;
  };
  function document(
    id: string,
    notation: string,
    level: string,
    selectedNodes: typeof nodes,
    edges: typeof model.layoutJson.edges,
  ): DiagramDocument {
    // S2d review: includedNodeIds must contain source element IDs only. Synthetic view-local
    // nodes (the system boundary) stay in the layout but are listed in syntheticNodeIds instead.
    const visible = new Set(
      selectedNodes
        .filter((node) => node["viewLocal"] !== true)
        .flatMap((node) =>
          Array.isArray(node["underlyingNodeIds"])
            ? (node["underlyingNodeIds"] as string[])
            : [node.id],
        ),
    );
    const includedEdges = new Set(
      edges.flatMap((edge) =>
        Array.isArray(edge["underlyingEdgeIds"])
          ? (edge["underlyingEdgeIds"] as string[])
          : [edge.id],
      ),
    );
    return {
      ...model,
      notation,
      level,
      viewId: id,
      policyVersion: VIEW_POLICY_VERSION,
      omittedNodes: nodes.filter((node) => !visible.has(node.id)).length,
      omittedEdges: model.layoutJson.edges.filter((edge) => !includedEdges.has(edge.id)).length,
      projection: {
        includedNodeIds: [...visible],
        includedEdgeIds: [...includedEdges],
        excludedNodes: nodes
          .filter((node) => !visible.has(node.id))
          .map((node) => ({
            id: node.id,
            reason:
              kindOf(node) === "COMPONENT"
                ? "internal-to-container-or-outside-scope"
                : "outside-view-scope",
          })),
        excludedEdges: model.layoutJson.edges
          .filter((edge) => !includedEdges.has(edge.id))
          .map((edge) => ({
            id: edge.id,
            reason: deployment(edge) ? "deployment-view" : "internal-or-outside-view-scope",
          })),
      },
      layoutJson: { nodes: selectedNodes, edges },
    };
  }
  // Deduplicate logical datastores (`schema @ host`) with their physical compose DB container (`host`).
  const logicalByHost = new Map<string, (typeof roots)[number][]>();
  for (const node of roots) {
    if (!isLogicalDatastore(node)) continue;
    const host = physicalHostOf(node);
    if (!host) continue;
    const list = logicalByHost.get(host) ?? [];
    list.push(node);
    logicalByHost.set(host, list);
  }
  const physicalHostsById = new Map<
    string,
    { hostName: string; hostNode: (typeof roots)[number]; logicals: (typeof roots)[number][] }
  >();
  const dedicatedHostAlias = new Map<string, string>();
  const mergedHostByLogicalId = new Map<string, (typeof roots)[number]>();
  for (const node of roots) {
    if (kindOf(node) !== "DATABASE" || isLogicalDatastore(node)) continue;
    const hostKey = node.name.trim().toLowerCase();
    const logicals = logicalByHost.get(hostKey);
    if (!logicals || logicals.length === 0) continue;
    physicalHostsById.set(node.id, { hostName: hostKey, hostNode: node, logicals });
    if (logicals.length === 1) {
      dedicatedHostAlias.set(node.id, logicals[0]!.id);
      mergedHostByLogicalId.set(logicals[0]!.id, node);
    }
  }
  const serviceIdByLowerName = new Map<string, string>();
  for (const node of roots) {
    if (kindOf(node) === "SERVICE_CONTAINER") {
      serviceIdByLowerName.set(node.name.trim().toLowerCase(), node.id);
    }
  }
  const serviceLogicalOnHost = new Map<string, string[]>();
  const addServiceLogical = (svcId: string, hostName: string, logicalId: string) => {
    const key = `${svcId}:::${hostName}`;
    const list = serviceLogicalOnHost.get(key) ?? [];
    if (!list.includes(logicalId)) {
      list.push(logicalId);
      serviceLogicalOnHost.set(key, list);
    }
  };
  for (const [hostName, logicals] of logicalByHost.entries()) {
    for (const logical of logicals) {
      const ownerService = propsOf(logical)?.["ownerService"];
      if (typeof ownerService === "string" && ownerService.trim()) {
        const svcId = serviceIdByLowerName.get(ownerService.trim().toLowerCase());
        if (svcId) addServiceLogical(svcId, hostName, logical.id);
      }
    }
  }
  for (const rawEdge of model.layoutJson.edges) {
    if (deployment(rawEdge)) continue;
    const { from: edgeFrom, to: edgeTo } = ends(rawEdge);
    const ownerFrom = owner(edgeFrom);
    const ownerTo = owner(edgeTo);
    const fromNode = byId.get(ownerFrom);
    const toNode = byId.get(ownerTo);
    if (fromNode && isLogicalDatastore(fromNode)) {
      const host = physicalHostOf(fromNode);
      if (host) addServiceLogical(ownerTo, host, fromNode.id);
    }
    if (toNode && isLogicalDatastore(toNode)) {
      const host = physicalHostOf(toNode);
      if (host) addServiceLogical(ownerFrom, host, toNode.id);
    }
  }
  const resolveDatastoreNodeId = (nodeId: string, peerOwnerId?: string): string => {
    const dedicated = dedicatedHostAlias.get(nodeId);
    if (dedicated) return dedicated;
    const hostInfo = physicalHostsById.get(nodeId);
    if (hostInfo && peerOwnerId) {
      const matches = serviceLogicalOnHost.get(`${peerOwnerId}:::${hostInfo.hostName}`);
      if (matches && matches.length === 1) return matches[0]!;
    }
    return nodeId;
  };
  const mergeLogicalAndHostNode = (node: (typeof roots)[number]) => {
    const host = mergedHostByLogicalId.get(node.id);
    if (!host) return node;
    const existingTech = node.languageStack?.trim() ?? "";
    const hostTech = host.languageStack?.trim() ?? "";
    const upgradedTech =
      (!existingTech || existingTech === "SQL" || existingTech.endsWith(" protocol")) && hostTech
        ? hostTech
        : node.languageStack;
    const existingUnderlying = Array.isArray(node["underlyingNodeIds"])
      ? (node["underlyingNodeIds"] as string[])
      : [node.id];
    const underlyingNodeIds = Array.from(new Set([...existingUnderlying, host.id]));
    return {
      ...node,
      ...(upgradedTech ? { languageStack: upgradedTech } : {}),
      underlyingNodeIds,
    };
  };

  // Container edges are architectural interactions; draw one merged link per connected pair.
  const rankType = relationPriorityRank;
  const aggregated = new Map<string, (typeof model.layoutJson.edges)[number]>();
  for (const rawEdge of model.layoutJson.edges.filter((edge) => !deployment(edge))) {
    const edge = orientAiExternalEdge(orientMessagingEdge(rawEdge, byId), byId);
    const points = ends(edge),
      rawFrom = owner(points.from),
      rawTo = owner(points.to),
      from = resolveDatastoreNodeId(rawFrom, rawTo),
      to = resolveDatastoreNodeId(rawTo, rawFrom);
    if (from === to || !byId.has(from) || !byId.has(to)) continue;
    const type = edge.relationType ?? edge.type ?? "UNKNOWN";
    const pair: [string, string] = from < to ? [from, to] : [to, from];
    const key = JSON.stringify(pair);
    const prior = aggregated.get(key);
    if (prior) {
      const priorIds = (prior["underlyingEdgeIds"] as string[]) ?? [];
      priorIds.push(edge.id);
      const mergedOrigin = mergeOriginLayer(prior.originLayer, edge.originLayer);
      const priorType = String(prior.relationType ?? prior.type ?? "UNKNOWN");
      if (rankType(type) < rankType(priorType)) {
        aggregated.set(key, {
          ...edge,
          id: prior.id,
          from,
          to,
          source: from,
          target: to,
          ...(mergedOrigin ? { originLayer: mergedOrigin } : {}),
          underlyingEdgeIds: priorIds,
        });
      } else if (mergedOrigin) {
        prior.originLayer = mergedOrigin;
      }
    } else
      aggregated.set(key, {
        ...edge,
        id: `view:${edge.id}`,
        from,
        to,
        source: from,
        target: to,
        underlyingEdgeIds: [edge.id],
      });
  }
  const applicationIds = new Set(
    [...aggregated.values()].flatMap((edge) => [ends(edge).from, ends(edge).to]),
  );
  for (const node of nodes) if (node.parentId) applicationIds.add(owner(node.id));
  const applicationRoots = roots.filter((node) => applicationIds.has(node.id));
  // S2d: C4 Container system boundary. Internal containers sit inside a named system boundary;
  // external systems/persons stay outside; ownership that the model does not establish is left
  // outside with an explicit warning instead of a boundary that would assert fake membership.
  // Recognition is independent of connectivity: isolated infrastructure is still
  // a container. Unparented module COMPONENTs (e.g., standalone C# projects) with
  // architectural container edges are also kept as unresolved container roots.
  const architecturalRootIds = new Set(
    [...aggregated.values()]
      .filter((edge) => {
        const edgeType = String(edge.relationType ?? edge.type ?? "").toUpperCase();
        return edgeType !== "CODE_DEPENDENCY" && edgeType !== "DEPENDS_ON";
      })
      .flatMap((edge) => [ends(edge).from, ends(edge).to]),
  );
  const aggregatedEndpoints = new Set(
    [...aggregated.values()].flatMap((edge) => [ends(edge).from, ends(edge).to]),
  );
  const knownContainers = roots.filter(
    (node) =>
      !dedicatedHostAlias.has(node.id) &&
      !(physicalHostsById.has(node.id) && !aggregatedEndpoints.has(node.id)) &&
      (["SERVICE_CONTAINER", "DATABASE", "QUEUE_BROKER", "MESSAGE_CHANNEL", "EXTERNAL_SYSTEM", "PERSON"].includes(
        kindOf(node),
      ) ||
        (kindOf(node) === "COMPONENT" && architecturalRootIds.has(node.id))),
  );
  const rawSelection = knownContainers.length ? knownContainers : applicationRoots.length ? applicationRoots : roots;
  const containerSelection = rawSelection.map(mergeLogicalAndHostNode);
  const insideNodes = containerSelection.filter(insideSystemScope);
  const externalNodes = containerSelection.filter(outsideAsExternal);
  const unresolvedNodes = containerSelection.filter(
    (node) => !insideSystemScope(node) && !outsideAsExternal(node),
  );
  const modelMeta = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const boundaryName = resolveSystemName({
    elements: nodes,
    modelSystemName: typeof modelMeta["systemName"] === "string" ? (modelMeta["systemName"] as string) : undefined,
    repositoryUrl: typeof modelMeta["repositoryUrl"] === "string" ? (modelMeta["repositoryUrl"] as string) : undefined,
    explicitSystemName: options?.systemName,
    fallback: "Analyzed system",
  });
  const containerNodes = insideNodes.length
    ? [
        ...insideNodes.map((node) => ({ ...node, parentId: SYSTEM_BOUNDARY_ID })),
        {
          id: SYSTEM_BOUNDARY_ID,
          name: boundaryName,
          kind: "SYSTEM_BOUNDARY",
          description: "Software system · analyzed source scope",
          viewLocal: true,
        },
        ...externalNodes,
        ...unresolvedNodes,
      ]
    : containerSelection;
  // Legend carries a summarized list; the full name list stays traceable in
  // systemBoundary.unresolvedIds and in the pack limitations.
  const summarizedNames = unresolvedNodes
    .slice(0, 3)
    .map((node) => node.name)
    .join(", ");
  const remaining = unresolvedNodes.length - Math.min(3, unresolvedNodes.length);
  const scopeWarning = !insideNodes.length
    ? "System scope could not be determined for this model; no system boundary is drawn."
    : unresolvedNodes.length
      ? `Ownership unresolved for ${unresolvedNodes.length} element(s) left outside the system boundary: ${summarizedNames}${remaining > 0 ? ` (+${remaining} more; full list in view metadata)` : ""}.`
      : undefined;
  const scopeWarningDetail = unresolvedNodes.length
    ? `Ownership unresolved for ${unresolvedNodes.length} element(s) left outside the system boundary: ${unresolvedNodes
        .map((node) => node.name)
        .join(", ")}.`
    : undefined;
  const views: ArchitectureView[] = [
    {
      id: "containers",
      title: "Application architecture",
      purpose:
        "Applications, data stores and their source/configuration interactions. Startup ordering is shown separately.",
      kind: "container",
      document: (() => {
        const containerNodeIds = new Set(containerNodes.map((n) => n.id));
        const validEdges = [...aggregated.values()].filter((edge) => {
          const { from, to } = ends(edge);
          return containerNodeIds.has(from) && containerNodeIds.has(to);
        });
        const doc = document(
          "containers",
          "C4",
          "CONTAINER",
          containerNodes,
          validEdges,
        );
        if (scopeWarning) doc["scopeWarning"] = scopeWarning;
        if (insideNodes.length) {
          doc["syntheticNodeIds"] = [SYSTEM_BOUNDARY_ID];
          doc["systemBoundary"] = {
            id: SYSTEM_BOUNDARY_ID,
            name: boundaryName,
            scope: "Software system · analyzed source scope",
            memberIds: insideNodes.map((node) => node.id),
            unresolvedIds: unresolvedNodes.map((node) => node.id),
          };
        }
        return doc;
      })(),
    },
  ];
  const applications = applicationRoots.filter((node) => kindOf(node) === "SERVICE_CONTAINER");
  const channelsInApplication = applicationRoots.filter(
    (node) => kindOf(node) === "MESSAGE_CHANNEL",
  );
  const datastoresInApplication = applicationRoots.filter((node) => kindOf(node) === "DATABASE");
  const groups = [
    {
      id: "group:datastores",
      name: `Application data stores (${datastoresInApplication.length})`,
      kind: "DATASTORE_GROUP",
      members: datastoresInApplication,
    },
    {
      id: "group:applications",
      name: `Application services (${applications.length})`,
      kind: "SERVICE_GROUP",
      members: applications,
    },
    {
      id: "group:channels",
      name: `Message channels (${channelsInApplication.length})`,
      kind: "CHANNEL_GROUP",
      members: channelsInApplication,
    },
  ].filter((group) => group.members.length > 0);
  if (applications.length > 3) {
    const grouped = new Map(
      groups.flatMap((group) => group.members.map((member) => [member.id, group.id] as const)),
    );
    const overviewNodes = [
      ...groups.map((group) => ({
        id: group.id,
        name: group.name,
        kind: group.kind,
        description: group.members
          .map((node) => node.name.replace(/ \[.*\]$/, " "))
          .sort()
          .join("; "),
        underlyingNodeIds: group.members.map((node) => node.id),
      })),
      ...applicationRoots.filter((node) => !grouped.has(node.id)),
    ];
    const overviewEdges = new Map<string, (typeof model.layoutJson.edges)[number]>();
    for (const edge of aggregated.values()) {
      const endpoint = ends(edge),
        from = grouped.get(endpoint.from) ?? endpoint.from,
        to = grouped.get(endpoint.to) ?? endpoint.to;
      if (from === to) continue;
      const key = JSON.stringify([from, to, edge.relationType ?? edge.type]);
      const previous = overviewEdges.get(key);
      if (previous) {
        (previous["underlyingEdgeIds"] as string[]).push(
          ...(edge["underlyingEdgeIds"] as string[]),
        );
        const mergedOrigin = mergeOriginLayer(previous.originLayer, edge.originLayer);
        if (mergedOrigin) previous.originLayer = mergedOrigin;
      } else
        overviewEdges.set(key, {
          ...edge,
          id: `overview:${edge.id}`,
          from,
          to,
          source: from,
          target: to,
          underlyingEdgeIds: [...(edge["underlyingEdgeIds"] as string[])],
        });
    }
    views.unshift({
      id: "overview",
      title: "Architecture overview",
      purpose:
        "Application services and channels are explicitly grouped for readability. Every group lists its members; use Application architecture and service views for individual relationships.",
      kind: "overview",
      document: document("overview", "ARCHITECTURE_OVERVIEW", "SYSTEM", overviewNodes, [
        ...overviewEdges.values(),
      ]),
    });
  }
  for (const container of roots
    .filter((node) => kindOf(node) === "SERVICE_CONTAINER")
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const children = nodes.filter(
      (node) => node.parentId === container.id && kindOf(node) === "COMPONENT",
    );
    if (!children.length) continue;
    const scoped = projectDiagram({ ...model, notation: "C4", level: "COMPONENT" }, container.id);
    const remappedScopedEdges = scoped.layoutJson.edges
      .filter((edge) => !deployment(edge))
      .map((edge) => {
        const oriented = orientAiExternalEdge(edge, byId);
        const { from: rawFrom, to: rawTo } = ends(oriented);
        const effFrom = resolveDatastoreNodeId(rawFrom, container.id);
        const effTo = resolveDatastoreNodeId(rawTo, container.id);
        if (effFrom === rawFrom && effTo === rawTo) return oriented;
        return {
          ...oriented,
          from: effFrom,
          to: effTo,
          source: effFrom,
          target: effTo,
          underlyingEdgeIds: Array.isArray(oriented["underlyingEdgeIds"])
            ? oriented["underlyingEdgeIds"]
            : [oriented.id],
        };
      });
    const edges = mergeParallelEdges(remappedScopedEdges, byId);
    const ids = new Set([container.id, ...children.map((node) => node.id)]);
    for (const edge of edges) {
      const { from, to } = ends(edge);
      ids.add(from);
      ids.add(to);
    }
    const scopedNodes = scoped.layoutJson.nodes
      .filter((node) => ids.has(node.id))
      .map(mergeLogicalAndHostNode);
    views.push({
      id: `components:${container.id}`,
      title: `${container.name} · Components`,
      purpose:
        "Source-extracted components inside this service, with directly connected dependencies. Component abstraction remains subject to semantic review.",
      kind: "component",
      document: {
        ...document(
          `components:${container.id}`,
          "C4",
          "COMPONENT",
          scopedNodes,
          edges,
        ),
        scopeContainerId: container.id,
      },
    });
  }
  const messages = model.layoutJson.edges.filter((edge) =>
    ["MESSAGE_PUBLISH", "MESSAGE_SUBSCRIBE"].includes(edge.relationType ?? edge.type ?? ""),
  );
  if (messages.length) {
    const ids = new Set(messages.flatMap((edge) => [ends(edge).from, ends(edge).to]));
    views.push({
      id: "messaging",
      title: "Messaging channels",
      purpose:
        "Declared publishing and handling endpoints. These arrows do not assert delivery or runtime execution order.",
      kind: "messaging",
      document: document(
        "messaging",
        "DEPENDENCY_GRAPH",
        "SERVICE",
        nodes.filter((node) => ids.has(node.id)),
        messages,
      ),
    });
    for (const channel of nodes.filter((node) => kindOf(node) === "MESSAGE_CHANNEL")) {
      const edges = messages.filter(
        (edge) => ends(edge).from === channel.id || ends(edge).to === channel.id,
      );
      if (!edges.length) continue;
      const ids = new Set(edges.flatMap((edge) => [ends(edge).from, ends(edge).to]));
      views.push({
        id: `messaging:${channel.id}`,
        title: `${channel.name} · Endpoints`,
        purpose: "One channel with its declared publishers and handlers.",
        kind: "messaging",
        document: document(
          `messaging:${channel.id}`,
          "DEPENDENCY_GRAPH",
          "SERVICE",
          nodes.filter((node) => ids.has(node.id)),
          edges,
        ),
      });
    }
  }
  const deploymentRoots = roots.filter(
    (node) =>
      kindOf(node) !== "MESSAGE_CHANNEL" &&
      !(
        node["properties"] &&
        typeof node["properties"] === "object" &&
        "resourceRole" in node["properties"] &&
        node["properties"].resourceRole === "LOGICAL_DATASTORE"
      ),
  );
  const declared = model.layoutJson.edges.filter(deployment);
  if (declared.length) {
    views.push({
      id: "deployment",
      title: "Deployment dependencies",
      purpose:
        "Declared startup/configuration dependencies. Arrows do not imply HTTP calls or observed traffic.",
      kind: "deployment",
      document: document("deployment", "DEPENDENCY_GRAPH", "SERVICE", deploymentRoots, declared),
    });
    for (const service of roots.filter((node) => kindOf(node) === "SERVICE_CONTAINER")) {
      const edges = declared.filter((edge) => ends(edge).from === service.id);
      if (!edges.length) continue;
      const ids = new Set([service.id, ...edges.map((edge) => ends(edge).to)]);
      views.push({
        id: `deployment:${service.id}`,
        title: `${service.name} · Deployment`,
        purpose:
          "Startup dependencies of one service; the complete deployment view remains available.",
        kind: "deployment",
        document: document(
          `deployment:${service.id}`,
          "DEPENDENCY_GRAPH",
          "SERVICE",
          roots.filter((node) => ids.has(node.id)),
          edges,
        ),
      });
    }
  }
  for (const view of views) view.document["viewTitle"] = view.title;
  const findings = nodes
    .filter(
      (node) =>
        node["status"] === "UNCERTAIN_MAPPING" ||
        (node["properties"] &&
          typeof node["properties"] === "object" &&
          "resolutionIssue" in node["properties"]),
    )
    .map((node) => ({
      code:
        node["properties"] &&
        typeof node["properties"] === "object" &&
        "resolutionIssue" in node["properties"]
          ? String(node["properties"].resolutionIssue)
          : "UNCERTAIN_ELEMENT",
      elementId: node.id,
      name: node.name,
    }));
  const legacyEdges = model.layoutJson.edges.filter(
    (edge) => edge["resolutionStatus"] !== "RESOLVED",
  ).length;
  return {
    modelId: model.modelVersionId,
    policyVersion: VIEW_POLICY_VERSION,
    status: "requires-review" as const,
    coverage: {
      elements: nodes.length,
      missingTechnology: nodes.filter((node) => !node.languageStack).length,
      missingResponsibility: nodes.filter((node) => !node.description).length,
      relationships: model.layoutJson.edges.length,
      unresolvedElements: findings.length,
      relationshipsWithoutResolutionMetadata: legacyEdges,
    },
    findings,
    limitations: [
      "Static extraction is not proof of runtime traffic.",
      "Component grouping and messaging coverage require validation against a source-backed reference manifest.",
      ...(scopeWarningDetail ? [scopeWarningDetail] : []),
    ],
    views,
  };
}

const CANONICAL_SERVICE_ORDER = [
  "api-gateway",
  "identity-service",
  "catalog-service",
  "order-service",
  "notification-service",
  "service-discovery",
];

/**
 * Builds a single grouped C3 Component overview containing all populated
 * microservices as boundary containers and their internal + cross-service component
 * interactions (synchronous Feign/HTTP & asynchronous Kafka messaging).
 */
export function buildAllServicesComponentDocument(raw: unknown): DiagramDocument | null {
  const model = diagramDocument.parse(raw);
  const nodes = model.layoutJson.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const populatedContainers = nodes
    .filter((node) => kindOf(node) === "SERVICE_CONTAINER")
    .filter((container) =>
      nodes.some((child) => child.parentId === container.id && kindOf(child) === "COMPONENT"),
    )
    .sort((a, b) => {
      const ia = CANONICAL_SERVICE_ORDER.indexOf(a.name);
      const ib = CANONICAL_SERVICE_ORDER.indexOf(b.name);
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      }
      return a.name.localeCompare(b.name);
    });

  if (populatedContainers.length === 0) return null;

  const selectedIds = new Set<string>();
  const componentIds = new Set<string>();
  const MAX_NODES = 90;

  for (const container of populatedContainers) {
    if (selectedIds.size >= MAX_NODES) break;
    const children = nodes
      .filter((child) => child.parentId === container.id && kindOf(child) === "COMPONENT")
      .sort((a, b) => a.name.localeCompare(b.name));
    if (selectedIds.size + 1 + children.length > MAX_NODES && selectedIds.size > 0) {
      continue;
    }
    selectedIds.add(container.id);
    for (const child of children) {
      if (selectedIds.size >= MAX_NODES) break;
      selectedIds.add(child.id);
      componentIds.add(child.id);
    }
  }

  const candidateEdges = [...model.layoutJson.edges
    .filter((edge) => !deployment(edge))
    .filter((edge) => {
      const { from, to } = ends(edge);
      const fromEl = byId.get(from);
      const toEl = byId.get(to);
      if (!fromEl || !toEl) return false;
      const fromIsComp = componentIds.has(from);
      const toIsComp = componentIds.has(to);
      if (fromIsComp && toIsComp) return true;
      const fromIsChannel = ["MESSAGE_CHANNEL", "QUEUE_BROKER"].includes(kindOf(fromEl));
      const toIsChannel = ["MESSAGE_CHANNEL", "QUEUE_BROKER"].includes(kindOf(toEl));
      return (fromIsComp && toIsChannel) || (fromIsChannel && toIsComp);
    })
    .slice(0, 180)];

  const entryByContainer = new Map<string, string>();
  const ownerByComponent = new Map<string, string>();
  for (const container of populatedContainers) {
    const children = nodes.filter((n) => n.parentId === container.id && componentIds.has(n.id));
    for (const child of children) {
      ownerByComponent.set(child.id, container.id);
    }
    const entry =
      children.find(
        (n) =>
          (n["properties"] as Record<string, unknown> | undefined)?.["responsibility"] ===
            "Exposes HTTP endpoints" || /(Controller|Resource|Endpoint|Handler)$/i.test(n.name),
      ) ?? children[0];
    if (entry) entryByContainer.set(container.id, entry.id);
  }

  const seenContainerPairs = new Set<string>();
  for (const edge of candidateEdges) {
    const { from, to } = ends(edge);
    const srcOwner = ownerByComponent.get(from);
    const dstOwner = ownerByComponent.get(to);
    if (srcOwner && dstOwner && srcOwner !== dstOwner) {
      const pair = srcOwner < dstOwner ? `${srcOwner}::${dstOwner}` : `${dstOwner}::${srcOwner}`;
      seenContainerPairs.add(pair);
    }
  }

  for (const edge of model.layoutJson.edges) {
    const edgeType = edge.relationType ?? edge.type ?? "";
    if (!["SERVICE_HTTP_CALL", "GATEWAY_ROUTE", "CONFIGURED_ENDPOINT"].includes(edgeType)) continue;
    const { from, to } = ends(edge);
    const srcComp = entryByContainer.get(from);
    const dstComp = entryByContainer.get(to);
    if (!srcComp || !dstComp || from === to) continue;
    const pair = from < to ? `${from}::${to}` : `${to}::${from}`;
    if (seenContainerPairs.has(pair)) continue;
    seenContainerPairs.add(pair);
    candidateEdges.push({
      ...edge,
      id: `c3all:${edge.id}`,
      from: srcComp,
      to: dstComp,
      source: srcComp,
      target: dstComp,
      underlyingEdgeIds: Array.isArray(edge["underlyingEdgeIds"]) ? edge["underlyingEdgeIds"] : [edge.id],
    });
  }

  const boundedEdges: typeof candidateEdges = [];
  const HARD_NODE_CAP = 95;
  for (const edge of candidateEdges) {
    const { from, to } = ends(edge);
    const needed = (selectedIds.has(from) ? 0 : byId.has(from) ? 1 : 0) + (selectedIds.has(to) && to !== from ? 0 : !selectedIds.has(to) && byId.has(to) ? 1 : 0);
    if (selectedIds.size + needed > HARD_NODE_CAP) continue;
    if (byId.has(from)) selectedIds.add(from);
    if (byId.has(to)) selectedIds.add(to);
    boundedEdges.push(edge);
  }
  const mergedCandidateEdges = mergeParallelEdges(boundedEdges, byId).slice(0, 190);

  const containerGridIndex = new Map<string, number>();
  populatedContainers.forEach((c, idx) => containerGridIndex.set(c.id, idx));
  const selectedNodes = nodes
    .filter((node) => selectedIds.has(node.id))
    .map((node) => {
      const idx = containerGridIndex.get(node.id);
      if (idx === undefined) return node;
      const x = (idx % 3) * 360;
      const y = Math.floor(idx / 3) * 240;
      return {
        ...node,
        x,
        y,
        position: { x, y },
      };
    });
  const includedEdges = new Set(
    mergedCandidateEdges.flatMap((edge) =>
      Array.isArray(edge["underlyingEdgeIds"])
        ? (edge["underlyingEdgeIds"] as string[])
        : [edge.id],
    ),
  );

  return {
    ...model,
    notation: "C4",
    level: "COMPONENT",
    viewId: "components:all",
    viewTitle: "C4 · Component · All Services",
    policyVersion: VIEW_POLICY_VERSION,
    omittedNodes: nodes.filter((node) => !selectedIds.has(node.id)).length,
    omittedEdges: model.layoutJson.edges.filter((edge) => !includedEdges.has(edge.id)).length,
    projection: {
      includedNodeIds: [...selectedIds],
      includedEdgeIds: [...includedEdges],
      excludedNodes: nodes
        .filter((node) => !selectedIds.has(node.id))
        .map((node) => ({ id: node.id, reason: "outside-view-scope" })),
      excludedEdges: model.layoutJson.edges
        .filter((edge) => !includedEdges.has(edge.id))
        .map((edge) => ({ id: edge.id, reason: "outside-view-scope" })),
    },
    layoutJson: {
      nodes: selectedNodes,
      edges: mergedCandidateEdges,
    },
  };
}
