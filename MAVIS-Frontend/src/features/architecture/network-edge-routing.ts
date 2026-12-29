export type RoutingPoint = { x: number; y: number };

export type RoutingNode = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type RoutingEdge = {
  id: string;
  source: string;
  target: string;
};

export type EdgeRoute = {
  curveStyle: "bezier" | "round-segments";
  segmentWeights: number[];
  segmentDistances: number[];
  obstacleCount: number;
  bends: number;
  routeLength: number;
};

export type EdgeRoutingMetrics = {
  edgeCount: number;
  routedEdgeCount: number;
  obstacleAvoidanceCount: number;
  bendCount: number;
  totalRouteLength: number;
  averageRouteLength: number;
};

type Position = { x: number; y: number };

const ROUTING_LABEL_WIDTH = 168;
const ROUTING_LABEL_HEIGHT = 68;

type Rect = RoutingNode;

const DEFAULT_CLEARANCE = 24;
const DEFAULT_LANE_SPACING = 26;
const MAX_BLOCKING_OBSTACLES = 8;
const EPSILON = 0.001;

function overlaps(a: Position, b: Position) {
  return Math.abs(a.x - b.x) < ROUTING_LABEL_WIDTH && Math.abs(a.y - b.y) < ROUTING_LABEL_HEIGHT;
}

function candidateOffsets() {
  const offsets: Position[] = [{ x: 0, y: 0 }];
  for (let radius = 1; radius <= 18; radius++) {
    const distance = radius * 96;
    offsets.push(
      { x: distance, y: 0 },
      { x: -distance, y: 0 },
      { x: 0, y: distance },
      { x: 0, y: -distance },
      { x: distance, y: distance },
      { x: -distance, y: distance },
      { x: distance, y: -distance },
      { x: -distance, y: -distance },
    );
  }
  return offsets;
}

/**
 * Preserve the current camera snapshot and place only newly revealed nodes.
 * The reserved footprint includes the Cytoscape node label, not only the node
 * body, so a filter/expand action cannot put a new label on top of an existing
 * visible node.
 */
export function reconcileNetworkPositions(
  model: { elements: ReadonlyArray<{ id: string }> },
  saved: ReadonlyMap<string, Position> | undefined,
  fallback: ReadonlyMap<string, Position>,
) {
  const positions = new Map<string, Position>();
  const occupied: Position[] = [];

  for (const node of model.elements) {
    const savedPosition = saved?.get(`node:${node.id}`) ?? saved?.get(node.id);
    if (!savedPosition || !Number.isFinite(savedPosition.x) || !Number.isFinite(savedPosition.y)) {
      continue;
    }
    positions.set(node.id, { x: savedPosition.x, y: savedPosition.y });
    occupied.push({ x: savedPosition.x, y: savedPosition.y });
  }

  const offsets = candidateOffsets();
  for (const node of model.elements) {
    if (positions.has(node.id)) continue;
    const base = fallback.get(node.id) ?? { x: positions.size * 220, y: 0 };
    const candidate = offsets.find((offset) => {
      const point = { x: base.x + offset.x, y: base.y + offset.y };
      return occupied.every((other) => !overlaps(point, other));
    });
    const point = candidate
      ? { x: base.x + candidate.x, y: base.y + candidate.y }
      : {
          x: base.x + (positions.size % 8) * 220,
          y: base.y + Math.floor(positions.size / 8) * 120,
        };
    positions.set(node.id, point);
    occupied.push(point);
  }

  return positions;
}

function center(node: RoutingNode): RoutingPoint {
  return { x: node.x, y: node.y };
}

function distance(a: RoutingPoint, b: RoutingPoint) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function rectFor(node: RoutingNode, clearance: number): Rect {
  return {
    ...node,
    x: node.x - node.width / 2 - clearance,
    y: node.y - node.height / 2 - clearance,
    width: node.width + clearance * 2,
    height: node.height + clearance * 2,
  };
}

function contains(rect: Rect, point: RoutingPoint) {
  return (
    point.x > rect.x + EPSILON &&
    point.x < rect.x + rect.width - EPSILON &&
    point.y > rect.y + EPSILON &&
    point.y < rect.y + rect.height - EPSILON
  );
}

/** Returns true only when a segment enters the interior of a rectangle. */
function intersectsInterior(a: RoutingPoint, b: RoutingPoint, rect: Rect) {
  if (contains(rect, a) || contains(rect, b)) return true;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let tMin = 0;
  let tMax = 1;
  const axes: Array<[number, number, number, number]> = [
    [a.x, dx, rect.x, rect.x + rect.width],
    [a.y, dy, rect.y, rect.y + rect.height],
  ];
  for (const [origin, delta, min, max] of axes) {
    if (Math.abs(delta) < EPSILON) {
      if (origin <= min || origin >= max) return false;
      continue;
    }
    const t1 = (min - origin) / delta;
    const t2 = (max - origin) / delta;
    const enter = Math.min(t1, t2);
    const exit = Math.max(t1, t2);
    tMin = Math.max(tMin, enter);
    tMax = Math.min(tMax, exit);
    if (tMin >= tMax - EPSILON) return false;
  }
  return tMax > EPSILON && tMin < 1 - EPSILON && tMax - tMin > EPSILON;
}

function segmentClear(a: RoutingPoint, b: RoutingPoint, obstacles: readonly Rect[]) {
  return obstacles.every((obstacle) => !intersectsInterior(a, b, obstacle));
}

function corners(rect: Rect): RoutingPoint[] {
  const nudge = 4;
  return [
    { x: rect.x - nudge, y: rect.y - nudge },
    { x: rect.x + rect.width + nudge, y: rect.y - nudge },
    { x: rect.x + rect.width + nudge, y: rect.y + rect.height + nudge },
    { x: rect.x - nudge, y: rect.y + rect.height + nudge },
  ];
}

function pathLength(points: readonly RoutingPoint[]) {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1]!, points[i]!);
  return length;
}

function shortestVisiblePath(
  source: RoutingPoint,
  target: RoutingPoint,
  visibilityObstacles: readonly Rect[],
  waypointObstacles: readonly Rect[],
): RoutingPoint[] | null {
  if (segmentClear(source, target, visibilityObstacles)) return [source, target];

  const points = [source, target, ...waypointObstacles.flatMap(corners)];
  const distances = points.map(() => Number.POSITIVE_INFINITY);
  const previous = points.map(() => -1);
  const visited = points.map(() => false);
  distances[0] = 0;

  for (let step = 0; step < points.length; step++) {
    let current = -1;
    for (let i = 0; i < points.length; i++) {
      if (!visited[i] && (current < 0 || distances[i]! < distances[current]!)) current = i;
    }
    if (current < 0 || !Number.isFinite(distances[current])) break;
    if (current === 1) break;
    visited[current] = true;
    for (let next = 0; next < points.length; next++) {
      if (visited[next] || next === current) continue;
      if (!segmentClear(points[current]!, points[next]!, visibilityObstacles)) continue;
      const candidate = distances[current]! + distance(points[current]!, points[next]!) + 34;
      if (candidate < distances[next]!) {
        distances[next] = candidate;
        previous[next] = current;
      }
    }
  }

  if ((previous[1] ?? -1) < 0) return null;
  const result: RoutingPoint[] = [];
  for (let cursor = 1; cursor >= 0; cursor = previous[cursor]!) {
    result.unshift(points[cursor]!);
    if (cursor === 0) break;
  }
  return result.length >= 2 ? result : null;
}

function toSegmentCoordinates(source: RoutingPoint, target: RoutingPoint, points: RoutingPoint[]) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const lengthSquared = Math.max(1, dx * dx + dy * dy);
  return points.map((point) => ({
    weight: Math.max(
      0.03,
      Math.min(0.97, ((point.x - source.x) * dx + (point.y - source.y) * dy) / lengthSquared),
    ),
    distance: ((point.x - source.x) * dy - (point.y - source.y) * dx) / Math.sqrt(lengthSquared),
  }));
}

function routeOne(
  edge: RoutingEdge,
  nodeById: ReadonlyMap<string, RoutingNode>,
  obstacles: readonly Rect[],
  laneOffset: number,
): EdgeRoute {
  const sourceNode = nodeById.get(edge.source);
  const targetNode = nodeById.get(edge.target);
  if (!sourceNode || !targetNode || edge.source === edge.target) {
    return {
      curveStyle: "bezier",
      segmentWeights: [0.5],
      segmentDistances: [laneOffset || 34],
      obstacleCount: 0,
      bends: 1,
      routeLength: 0,
    };
  }

  const source = center(sourceNode);
  const target = center(targetNode);
  const allObstacles = obstacles.filter(
    (obstacle) => obstacle.id !== edge.source && obstacle.id !== edge.target,
  );
  const blocking = allObstacles
    .filter((obstacle) => intersectsInterior(source, target, obstacle))
    .slice(0, MAX_BLOCKING_OBSTACLES);
  const detour = shortestVisiblePath(source, target, allObstacles, blocking);
  const basePoints = detour && detour.length > 2 ? detour.slice(1, -1) : [];
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const normal = { x: -dy / length, y: dx / length };
  const shiftedPoints = basePoints.length
    ? basePoints.map((point) => ({
        x: point.x + normal.x * laneOffset,
        y: point.y + normal.y * laneOffset,
      }))
    : [
        {
          x: (source.x + target.x) / 2 + normal.x * laneOffset,
          y: (source.y + target.y) / 2 + normal.y * laneOffset,
        },
      ];
  const shiftedPath = [source, ...shiftedPoints, target];
  const routePoints = shiftedPath.every(
    (point, index) => index === 0 || segmentClear(shiftedPath[index - 1]!, point, allObstacles),
  )
    ? shiftedPoints
    : basePoints.length
      ? basePoints
      : [{ x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 }];
  const coordinates = toSegmentCoordinates(source, target, routePoints);
  return {
    curveStyle: "round-segments",
    segmentWeights: coordinates.map((point) => Number(point.weight.toFixed(4))),
    segmentDistances: coordinates.map((point) => Number(point.distance.toFixed(2))),
    obstacleCount: blocking.length,
    bends: routePoints.length,
    routeLength: pathLength([source, ...routePoints, target]),
  };
}

export function routeNetworkEdges(
  nodes: readonly RoutingNode[],
  edges: readonly RoutingEdge[],
  options: { clearance?: number; laneSpacing?: number } = {},
) {
  const clearance = options.clearance ?? DEFAULT_CLEARANCE;
  const laneSpacing = options.laneSpacing ?? DEFAULT_LANE_SPACING;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const obstacles = nodes.map((node) => rectFor(node, clearance));
  const groups = new Map<string, RoutingEdge[]>();
  for (const edge of edges) {
    const key = [edge.source, edge.target].sort().join("::");
    const group = groups.get(key) ?? [];
    group.push(edge);
    groups.set(key, group);
  }
  const routes = new Map<string, EdgeRoute>();
  for (const group of groups.values()) {
    const middle = (group.length - 1) / 2;
    group.forEach((edge, index) => {
      routes.set(edge.id, routeOne(edge, nodeById, obstacles, (index - middle) * laneSpacing));
    });
  }
  return routes;
}

export function routeMetrics(routes: ReadonlyMap<string, EdgeRoute>): EdgeRoutingMetrics {
  let obstacleAvoidanceCount = 0;
  let bendCount = 0;
  let totalRouteLength = 0;
  for (const route of routes.values()) {
    if (route.obstacleCount > 0) obstacleAvoidanceCount++;
    bendCount += route.bends;
    totalRouteLength += route.routeLength;
  }
  return {
    edgeCount: routes.size,
    routedEdgeCount: [...routes.values()].filter((route) => route.bends > 0).length,
    obstacleAvoidanceCount,
    bendCount,
    totalRouteLength: Number(totalRouteLength.toFixed(2)),
    averageRouteLength: routes.size ? Number((totalRouteLength / routes.size).toFixed(2)) : 0,
  };
}
