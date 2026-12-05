const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

if (!require.extensions[".ts"]) {
  const compileTypeScript = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    module._compile(
      compiled.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
      filename,
    );
  };
  require.extensions[".ts"] = compileTypeScript;
  require.extensions[".tsx"] = compileTypeScript;
}

const { selectDiagram } = require("../src/features/architecture/diagram-catalog.ts");
const { generateDrawio } = require("../src/lib/drawio/server.ts");

test("C2 puts internal DBs/Redis/RabbitMQ inside System Boundary, merges 1-to-1 logical+physical DBs, and keeps External outbound", async () => {
  const model = {
    id: "m-shoe",
    projectId: "p-shoe",
    snapshotId: "s-shoe",
    revision: 1,
    systemName: "shoe-store-microservices",
    repositoryUrl: "https://github.com/org/shoe-store-microservices",
    label: "v1",
    elements: [
      { id: "admin", name: "Admin", elementType: "PERSON", description: "Manages shoes", properties: { contextReviewState: "CONFIRMED" }, evidence: [] },
      { id: "customer", name: "Customer", elementType: "PERSON", description: "Buys shoes", properties: { contextReviewState: "CONFIRMED" }, evidence: [] },
      { id: "ext-pay", name: "External Payment Gateway", elementType: "EXTERNAL_SYSTEM", description: "Processes card payments", properties: { contextReviewState: "CONFIRMED" }, evidence: [] },
      { id: "gw", name: "api-gateway", elementType: "SERVICE_CONTAINER", technology: "Java / Spring", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "cat", name: "catalog-service", elementType: "SERVICE_CONTAINER", technology: "Java / Spring", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "ord", name: "order-service", elementType: "SERVICE_CONTAINER", technology: "Java / Spring", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "repo-cat", name: "ShoeCatalogRepository", elementType: "COMPONENT", parentId: "cat", technology: "JAVA_SPRING", evidence: [] },
      { id: "ctrl-cat", name: "ShoeController", elementType: "COMPONENT", parentId: "cat", technology: "JAVA_SPRING", properties: { responsibility: "Exposes HTTP endpoints" }, evidence: [] },
      { id: "pg-cat-host", name: "postgres-catalog", elementType: "DATABASE", technology: "PostgreSQL", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      {
        id: "pg-cat-logical",
        name: "shoes_catalog @ postgres-catalog",
        elementType: "DATABASE",
        technology: "postgresql protocol",
        properties: {
          resourceRole: "LOGICAL_DATASTORE",
          physicalHost: "postgres-catalog",
          database: "shoes_catalog",
          ownerService: "catalog-service",
          protocol: "postgresql",
        },
        evidence: [],
      },
      { id: "redis", name: "redis-cache", elementType: "DATABASE", technology: "Redis", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "rmq", name: "rabbitmq-broker", elementType: "QUEUE_BROKER", technology: "RabbitMQ", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
    ],
    edges: [
      { id: "e-cust", from: "customer", to: "gw", protocol: "SERVICE_HTTP_CALL", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-admin", from: "admin", to: "gw", protocol: "SERVICE_HTTP_CALL", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-gw-cat", from: "gw", to: "cat", protocol: "GATEWAY_ROUTE", originLayer: "CONFIG", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-gw-ord", from: "gw", to: "ord", protocol: "GATEWAY_ROUTE", originLayer: "CONFIG", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-cat-repo-db", from: "repo-cat", to: "pg-cat-logical", protocol: "DATABASE_ACCESS", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-cat-compose-db", from: "cat", to: "pg-cat-host", protocol: "DATABASE_ACCESS", originLayer: "CONFIG", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-cat-redis", from: "cat", to: "redis", protocol: "DATABASE_ACCESS", originLayer: "CONFIG", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-ord-rmq", from: "ord", to: "rmq", protocol: "MESSAGE_PUBLISH", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e-ext-ai-rev", from: "ext-pay", to: "ord", protocol: "SERVICE_HTTP_CALL", originLayer: "STATIC", resolutionStatus: "RESOLVED", properties: { evidenceBasis: "AI_C4_SKILL" }, evidence: [] },
    ],
  };

  const c2 = selectDiagram(model, "CONTAINER").document;
  const c2Nodes = c2.layoutJson.nodes;
  assert.ok(!c2Nodes.some((n) => n.id === "pg-cat-host"), "Physical host postgres-catalog must merge into logical datastore");
  const mergedDb = c2Nodes.find((n) => n.id === "pg-cat-logical");
  assert.ok(mergedDb);
  assert.equal(mergedDb.parentId, "system:boundary");
  assert.equal(mergedDb.languageStack, "PostgreSQL");
  assert.deepEqual(mergedDb.underlyingNodeIds.sort(), ["pg-cat-host", "pg-cat-logical"]);

  for (const internalId of ["gw", "cat", "ord", "pg-cat-logical", "redis", "rmq"]) {
    assert.equal(c2Nodes.find((n) => n.id === internalId)?.parentId, "system:boundary", `${internalId} must be inside system:boundary`);
  }
  for (const externalId of ["admin", "customer", "ext-pay"]) {
    assert.equal(c2Nodes.find((n) => n.id === externalId)?.parentId, undefined, `${externalId} must stay outside system:boundary`);
  }
  assert.equal(c2.scopeWarning, undefined);
  assert.deepEqual(c2.systemBoundary.unresolvedIds, []);

  const catDbEdges = c2.layoutJson.edges.filter((e) => e.from === "cat" && e.to === "pg-cat-logical");
  assert.equal(catDbEdges.length, 1, "Duplicate DB access edges must merge into 1");
  assert.deepEqual(catDbEdges[0].underlyingEdgeIds.sort(), ["e-cat-compose-db", "e-cat-repo-db"]);

  const payEdge = c2.layoutJson.edges.find((e) => e.from === "ord" && e.to === "ext-pay");
  assert.ok(payEdge, "AI_C4_SKILL External Payment Gateway edge must orient outbound (ord -> ext-pay)");

  const c1 = selectDiagram(model, "CONTEXT").document;
  const c1PayEdge = c1.layoutJson.edges.find((e) => e.to === "ext-pay");
  assert.ok(c1PayEdge && c1PayEdge.from === "system:p-shoe", "C1 external edge must be outbound from system");

  const c3 = selectDiagram(model, "COMPONENT", "cat").document;
  assert.ok(!c3.layoutJson.nodes.some((n) => n.id === "pg-cat-host"), "C3 must not render duplicate physical DB host");
  assert.ok(c3.layoutJson.nodes.some((n) => n.id === "pg-cat-logical"));

  const xml = await generateDrawio(c2);
  assert.ok(xml.includes("shoes_catalog @ postgres-catalog"));
  assert.ok(!xml.includes("postgresql protocol"));
});

test("C2 folds 1-to-N shared DB server into logical datastores while keeping physical host in Deployment", () => {
  const model = {
    id: "m-shared",
    projectId: "p-shared",
    snapshotId: "s-shared",
    revision: 1,
    systemName: "shoe-shared-db",
    label: "v1",
    elements: [
      { id: "svc-ord", name: "order-service", elementType: "SERVICE_CONTAINER", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "svc-inv", name: "inventory-service", elementType: "SERVICE_CONTAINER", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      { id: "mysql", name: "mysql", elementType: "DATABASE", technology: "MySQL 8", properties: { sourceType: "DOCKER_COMPOSE" }, evidence: [] },
      {
        id: "db-ord",
        name: "orders_db @ mysql",
        elementType: "DATABASE",
        properties: { resourceRole: "LOGICAL_DATASTORE", physicalHost: "mysql", database: "orders_db", ownerService: "order-service", protocol: "mysql" },
        evidence: [],
      },
      {
        id: "db-inv",
        name: "inventory_db @ mysql",
        elementType: "DATABASE",
        properties: { resourceRole: "LOGICAL_DATASTORE", physicalHost: "mysql", database: "inventory_db", ownerService: "inventory-service", protocol: "mysql" },
        evidence: [],
      },
    ],
    edges: [
      { id: "e1", from: "svc-ord", to: "db-ord", protocol: "DATABASE_ACCESS", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e2", from: "svc-ord", to: "mysql", protocol: "DATABASE_ACCESS", originLayer: "CONFIG", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "e3", from: "svc-inv", to: "db-inv", protocol: "DATABASE_ACCESS", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidence: [] },
      { id: "d1", from: "svc-ord", to: "mysql", protocol: "DECLARED_COMPOSE", originLayer: "DEPLOYMENT", resolutionStatus: "RESOLVED", evidence: [] },
    ],
  };

  const c2 = selectDiagram(model, "CONTAINER").document;
  assert.ok(!c2.layoutJson.nodes.some((n) => n.id === "mysql"), "Shared mysql host with all traffic mapped should fold cleanly in C2");
  assert.ok(c2.layoutJson.nodes.some((n) => n.id === "db-ord" && n.parentId === "system:boundary"));
  assert.ok(c2.layoutJson.nodes.some((n) => n.id === "db-inv" && n.parentId === "system:boundary"));
  const ordEdge = c2.layoutJson.edges.find((e) => e.from === "svc-ord" && e.to === "db-ord");
  assert.ok(ordEdge);
  assert.deepEqual(ordEdge.underlyingEdgeIds.sort(), ["e1", "e2"]);

  const deploy = selectDiagram(model, "DEPLOYMENT").document;
  assert.ok(deploy.layoutJson.nodes.some((n) => n.id === "mysql"), "Deployment view must still show physical mysql host");
});
