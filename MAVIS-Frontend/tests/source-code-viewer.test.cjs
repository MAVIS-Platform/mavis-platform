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

const { allowedBackendPath } = require("../src/lib/api/backend-path.ts");
const {
  buildSourceTree,
  pickDefaultSourceFile,
} = require("../src/features/architecture/source-code-viewer-dialog.tsx");

test("allowedBackendPath allows model source tree and file endpoints", () => {
  const modelId = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(allowedBackendPath(`analyzer/models/${modelId}/source/tree`), true);
  assert.equal(allowedBackendPath(`analyzer/models/${modelId}/source/file`), true);
  assert.equal(allowedBackendPath(`analyzer/models/${modelId}/source/raw`), false);
  assert.equal(allowedBackendPath(`analyzer/models/${modelId}/source`), false);
});

test("buildSourceTree groups folders first and sorts case-insensitively", () => {
  const nodes = buildSourceTree([
    { path: "README.md", size: 100, binary: false },
    { path: "api-gateway/src/App.java", size: 200, binary: false },
    { path: "api-gateway/Dockerfile", size: 80, binary: false },
    { path: "assets/logo.png", size: 500, binary: true },
  ]);

  assert.equal(nodes[0].kind, "folder");
  assert.equal(nodes[0].name, "api-gateway");
  assert.equal(nodes[1].kind, "folder");
  assert.equal(nodes[1].name, "assets");
  assert.equal(nodes[2].kind, "file");
  assert.equal(nodes[2].name, "README.md");

  const gatewayChildren = nodes[0].children;
  assert.equal(gatewayChildren[0].kind, "folder");
  assert.equal(gatewayChildren[0].name, "src");
  assert.equal(gatewayChildren[1].kind, "file");
  assert.equal(gatewayChildren[1].name, "Dockerfile");
});

test("buildSourceTree compacts single-child folders and preserves multi-child folders", () => {
  const nodes = buildSourceTree([
    { path: "api-gateway/src/main/java/com/example/App.java", size: 200, binary: false },
    { path: "api-gateway/src/main/java/com/example/Controller.java", size: 150, binary: false },
    { path: "README.md", size: 100, binary: false },
  ]);

  assert.equal(nodes[0].kind, "folder");
  assert.equal(nodes[0].name, "api-gateway/src/main/java/com/example");
  assert.equal(nodes[0].path, "api-gateway/src/main/java/com/example");
  assert.equal(nodes[0].children.length, 2);
  assert.equal(nodes[0].children[0].name, "App.java");
  assert.equal(nodes[0].children[1].name, "Controller.java");
  assert.equal(nodes[1].kind, "file");
  assert.equal(nodes[1].name, "README.md");
});

test("pickDefaultSourceFile prefers README, then docker-compose, then first text file", () => {
  assert.equal(
    pickDefaultSourceFile([
      { path: "assets/logo.png", size: 10, binary: true },
      { path: "docker-compose.yml", size: 20, binary: false },
      { path: "README.md", size: 30, binary: false },
    ]),
    "README.md",
  );
  assert.equal(
    pickDefaultSourceFile([
      { path: "src/Main.java", size: 10, binary: false },
      { path: "docker-compose.yaml", size: 20, binary: false },
    ]),
    "docker-compose.yaml",
  );
  assert.equal(
    pickDefaultSourceFile([
      { path: "assets/logo.png", size: 10, binary: true },
      { path: "src/Main.java", size: 10, binary: false },
    ]),
    "src/Main.java",
  );
  assert.equal(pickDefaultSourceFile([{ path: "assets/logo.png", size: 10, binary: true }]), null);
});
