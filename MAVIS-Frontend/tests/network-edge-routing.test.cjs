const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
function load(relative) {
  const filename = path.join(root, relative);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", source)(module.exports, module, require);
  return module.exports;
}

const { reconcileNetworkPositions, routeNetworkEdges, routeMetrics } = load(
  "src/features/architecture/network-edge-routing.ts",
);

test("preserves saved visible positions and places newly revealed nodes safely", () => {
  const saved = new Map([
    ["node:existing", { x: 0, y: 0 }],
    ["node:other", { x: 300, y: 0 }],
  ]);
  const positions = reconcileNetworkPositions(
    { elements: [{ id: "existing" }, { id: "other" }, { id: "revealed" }] },
    saved,
    new Map([
      ["existing", { x: 0, y: 0 }],
      ["other", { x: 300, y: 0 }],
      ["revealed", { x: 0, y: 0 }],
    ]),
  );
  assert.deepEqual(positions.get("existing"), { x: 0, y: 0 });
  assert.deepEqual(positions.get("other"), { x: 300, y: 0 });
  assert.notDeepEqual(positions.get("revealed"), { x: 0, y: 0 });
  assert.ok(
    Math.abs(positions.get("revealed").x) >= 168 || Math.abs(positions.get("revealed").y) >= 68,
  );
});

test("routes around an unrelated node and reports obstacle avoidance", () => {
  const routes = routeNetworkEdges(
    [
      { id: "a", x: 0, y: 0, width: 46, height: 32 },
      { id: "b", x: 320, y: 0, width: 46, height: 32 },
      { id: "obstacle", x: 160, y: 0, width: 168, height: 32 },
    ],
    [{ id: "a-b", source: "a", target: "b" }],
  );
  const route = routes.get("a-b");
  assert.ok(route);
  assert.equal(route.obstacleCount, 1);
  assert.ok(route.bends >= 2);
  assert.ok(route.routeLength > 320);
  const metrics = routeMetrics(routes);
  assert.equal(metrics.edgeCount, 1);
  assert.equal(metrics.routedEdgeCount, 1);
  assert.equal(metrics.obstacleAvoidanceCount, 1);
  assert.equal(metrics.bendCount, route.bends);
  assert.equal(metrics.totalRouteLength, metrics.averageRouteLength);
});

test("separates parallel and bidirectional relationships without changing edge count", () => {
  const routes = routeNetworkEdges(
    [
      { id: "a", x: 0, y: 0, width: 46, height: 32 },
      { id: "b", x: 300, y: 0, width: 46, height: 32 },
    ],
    [
      { id: "a-b-1", source: "a", target: "b" },
      { id: "a-b-2", source: "a", target: "b" },
      { id: "b-a", source: "b", target: "a" },
    ],
  );
  assert.equal(routes.size, 3);
  const distances = [...routes.values()].map((route) => route.segmentDistances[0]);
  assert.equal(new Set(distances).size, 3);
});

test("keeps the large-graph fallback bounded", () => {
  const nodes = Array.from({ length: 301 }, (_, index) => ({
    id: `node-${index}`,
    x: (index % 20) * 240,
    y: Math.floor(index / 20) * 160,
    width: 46,
    height: 32,
  }));
  const started = performance.now();
  const routes = routeNetworkEdges(nodes, [{ id: "edge-1", source: "node-0", target: "node-300" }]);
  assert.equal(routes.size, 1);
  assert.ok(performance.now() - started < 1000);
});
