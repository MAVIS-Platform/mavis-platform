const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("Studio Lab Option B keeps the source/review/add stages distinct", () => {
  const courseBuilder = read("src/features/courses/course-builder.tsx");
  const studioLive = read("src/features/runtime/standalone-studio-live.tsx");

  assert.match(courseBuilder, /How would you like to start\?/);
  assert.match(courseBuilder, /Create a new lab/);
  assert.match(courseBuilder, /Use an existing lab/);
  assert.match(courseBuilder, /Studio Lab Library/);
  assert.match(courseBuilder, /intent=studio-lab-review/);
  assert.match(courseBuilder, /Add lab to milestone/);
  assert.match(courseBuilder, /setStudioLabReview\(true\)/);
  assert.doesNotMatch(courseBuilder, /Choose a Runtime\/Studio Lab…/);

  assert.match(studioLive, /studioFlow.*curriculum/);
  assert.match(studioLive, /Save Studio Lab/);
  assert.match(studioLive, /Save & Continue/);
  assert.match(studioLive, /publishHref = isCurriculumStudioFlow\s*\n\s*\? returnHref/);
});

test("Studio Lab Option B sends the real Lab ID back to Review", () => {
  const courseBuilder = read("src/features/courses/course-builder.tsx");
  const studioLive = read("src/features/runtime/standalone-studio-live.tsx");

  assert.match(courseBuilder, /assignment=\$\{encodeURIComponent\(assignmentId\)\}/);
  assert.match(courseBuilder, /openStudioLive\(lab\.id, true\)/);
  assert.match(courseBuilder, /assignmentRows\.find\(\(assignment\) => assignment\.id === intentAssignmentId\)/);
  assert.match(studioLive, /assignmentId: assignment\.id/);
  assert.match(studioLive, /router\.push\(publishHref\)/);
});
