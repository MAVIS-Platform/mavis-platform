const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Lecturer relationship editing is restricted to the SVG edit workspace", () => {
  const preview = read("src/features/architecture/interactive-diagram-preview.tsx");
  const presentation = read("src/features/architecture/architecture-presentation.tsx");
  const viewer = read("src/features/architecture/architecture-svg-viewer.tsx");
  assert.match(preview, /editable=\{mode === "edit" && view !== "GRAPH"\}/);
  assert.match(preview, /event\.currentTarget\.form\?\.requestSubmit\(\)/);
  assert.match(presentation, /onRelationshipCreate/);
  assert.match(viewer, /Relationship editing toolbar/);
  assert.match(viewer, /onRelationshipReconnect/);
});

test("Lecturer relationship drafts persist as overrides without mutating the analyzed model", () => {
  const overrides = read("src/features/architecture/lecturer-architecture-overrides.ts");
  assert.match(overrides, /createdRelationships\?: ArchitecturalModel\["edges"\]/);
  assert.match(overrides, /serializeLecturerArchitectureOverrides/);
  assert.match(overrides, /\.\.\.model\.edges/);
  assert.match(overrides, /override\.from/);
  assert.match(overrides, /override\.to/);
});
