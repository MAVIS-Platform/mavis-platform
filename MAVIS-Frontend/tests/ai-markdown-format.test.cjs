const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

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

const {
  MarkdownPreview,
  normalizeAiMarkdown,
} = require("../src/components/shared/markdown-preview.tsx");

test("MarkdownPreview compact mode formats messy Vietnamese AI responses cleanly", () => {
  const aiAnswer = [
    "Dựa trên các bằng chứng thu thập được, service `inventory-service` (Java Spring) có các điểm giao tiếp:",
    "",
    "**1. Giao tiếp đến cơ sở dữ liệu và cache (outgoing dependency):**",
    "- Cấu hình `SPRING_DATASOURCE_URL` trỏ đến `postgres-catalog` (evidence `700c39db`).",
    "- Cấu hình `SPRING_DATA_REDIS_HOST` trỏ đến `redis-cache` (evidence `bb0aeb68`).",
    "",
    "**2. Giao tiếp từ service khác đến `inventory-service` (incoming dependency):**",
    "- `order-service` có cấu hình `INVENTORY_SERVICE_URL` trỏ đến `inventory-service` (evidence `9ba8a173`).",
  ].join("\n");

  const html = renderToStaticMarkup(
    React.createElement(MarkdownPreview, { markdown: aiAnswer, compact: true }),
  );

  assert.match(html, /<strong>1\. Giao tiếp đến cơ sở dữ liệu/);
  assert.match(
    html,
    /<strong>2\. Giao tiếp từ service khác đến <code[^>]*>inventory-service<\/code> \(incoming dependency\):<\/strong>/,
  );
  assert.match(html, /<ul[^>]*list-disc/);
  assert.match(html, /<li>Cấu hình <code[^>]*>SPRING_DATASOURCE_URL<\/code>/);
  assert.doesNotMatch(html, /\*\*/);
  assert.doesNotMatch(html, /`/);
});

test("normalizeAiMarkdown fixes LLM Markdown quirks without mutating fenced code blocks", () => {
  const escaped = "###Tong quan\\n1) Buoc mot\\n•Muc hai";
  assert.equal(normalizeAiMarkdown(escaped), "### Tong quan\n1. Buoc mot\n• Muc hai");

  const withFence = [
    "###Tom tat",
    "1) Kiem tra `__init__`",
    "```bash",
    "###comment-kept",
    "1) raw-inside-fence",
    "```",
  ].join("\n");

  const normalized = normalizeAiMarkdown(withFence);
  assert.equal(
    normalized,
    "### Tom tat\n1. Kiem tra `__init__`\n```bash\n###comment-kept\n1) raw-inside-fence\n```",
  );

  const html = renderToStaticMarkup(
    React.createElement(MarkdownPreview, { markdown: normalized, compact: true }),
  );
  assert.match(html, /<h3[^>]*>Tom tat<\/h3>/);
  assert.match(html, /<ol[^>]*list-decimal/);
  assert.match(html, /<code[^>]*>__init__<\/code>/);
  assert.match(html, /<pre[^>]*><code>###comment-kept/);
});

test("MarkdownPreview compact mode breaks long plain-text LLM walls into readable bullets with code chips", () => {
  const longWall =
    "Khi inventory-service sập, order-service sẽ bị ảnh hưởng trực tiếp nhiều nhất. Trong docker-compose.yml, order-service khai báo INVENTORY_SERVICE_URL trỏ đến inventory-service. Ở mức mã nguồn, OrderService.java gọi POST http://inventory-service:8085/api/v1/inventory/reserve và bên nhận là InventoryController.java.";

  const html = renderToStaticMarkup(
    React.createElement(MarkdownPreview, { markdown: longWall, compact: true }),
  );

  assert.match(html, /<ul[^>]*list-disc/);
  assert.match(html, /<code[^>]*>order-service<\/code>/);
  assert.match(html, /<code[^>]*>docker-compose\.yml<\/code>/);
  assert.match(html, /<code[^>]*>INVENTORY_SERVICE_URL<\/code>/);
  assert.match(html, /<code[^>]*>OrderService\.java<\/code>/);
  assert.match(html, /http:\/\/inventory-service:8085\/api\/v1\/inventory\/reserve/);
});
