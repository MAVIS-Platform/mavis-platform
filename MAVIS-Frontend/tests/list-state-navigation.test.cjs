const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Commit #05: list-state navigation helpers parse pages, preserve params, omit defaults, and validate returnTo", () => {
  const {
    parsePositiveIntParam,
    buildUrlWithParams,
    safeInternalReturnTo,
    resolveBackHref,
  } = require("../src/lib/navigation/list-state.ts");

  assert.equal(parsePositiveIntParam(null, 1), 1);
  assert.equal(parsePositiveIntParam("0", 1), 1);
  assert.equal(parsePositiveIntParam("-3", 1), 1);
  assert.equal(parsePositiveIntParam("abc", 1), 1);
  assert.equal(parsePositiveIntParam("3", 1), 3);

  assert.equal(
    buildUrlWithParams(
      "/workspaces",
      "page=2&status=active&q=java",
      { page: 1, status: "active", q: "java" },
      { page: 1, status: "all", q: "" },
    ),
    "/workspaces?status=active&q=java",
  );
  assert.equal(
    buildUrlWithParams(
      "/workspaces",
      "",
      { page: 1, status: "all", q: "" },
      { page: 1, status: "all", q: "" },
    ),
    "/workspaces",
  );

  assert.equal(safeInternalReturnTo("/workspaces?page=3", ["/workspaces"]), "/workspaces?page=3");
  assert.equal(safeInternalReturnTo("//evil.com/workspaces", ["/workspaces"]), null);
  assert.equal(safeInternalReturnTo("https://evil.com/workspaces", ["/workspaces"]), null);
  assert.equal(safeInternalReturnTo("/administration/users", ["/workspaces"]), null);

  assert.equal(
    resolveBackHref({
      returnTo: "/workspaces?page=3&status=active",
      storedUrl: "/workspaces?page=2",
      fallback: "/workspaces",
      allowedPrefixes: ["/workspaces"],
    }),
    "/workspaces?page=3&status=active",
  );
  assert.equal(
    resolveBackHref({
      returnTo: "//evil.com",
      storedUrl: "/workspaces?page=2",
      fallback: "/workspaces",
      allowedPrefixes: ["/workspaces"],
    }),
    "/workspaces?page=2",
  );
  assert.equal(
    resolveBackHref({
      returnTo: null,
      storedUrl: null,
      fallback: "/workspaces",
      allowedPrefixes: ["/workspaces"],
    }),
    "/workspaces",
  );
});

test("Commit #05: Workspaces, Submissions, Courses, Roadmap, Notifications, and Admin wire URL query sync & Back retention", () => {
  const workspaces = read("src/features/workspaces/screens.tsx");
  const shell = read("src/features/courses/course-workspace-shell.tsx");
  const submissions = read("src/features/submissions/screens.tsx");
  const mavisPages = read("src/features/courses/mavis-pages.tsx");
  const syllabus = read("src/features/courses/student-course-syllabus.tsx");
  const inbox = read("src/features/notifications/inbox.tsx");
  const adminScreens = read("src/features/administration/screens.tsx");
  const adminOps = read("src/features/administration/operations.tsx");

  assert.match(workspaces, /syncWorkspacesUrl/);
  assert.match(workspaces, /rememberListReturnUrl\("workspaces"/);
  assert.match(workspaces, /returnTo=/);

  assert.match(shell, /resolveBackHref\(/);
  assert.match(shell, /t\("Back to classes", "Quay lại danh sách lớp"\)/);
  assert.doesNotMatch(shell, /ClassHeaderPasskey/);

  assert.match(submissions, /syncFilterUrl/);
  assert.match(submissions, /syncListUrl/);
  assert.match(submissions, /rememberListReturnUrl\("submissions"/);
  assert.match(submissions, /Back to submissions/);

  assert.match(mavisPages, /syncCoursesUrl/);
  assert.match(mavisPages, /syncAllCoursesUrl/);
  assert.match(mavisPages, /resolveBackHref\(/);

  assert.match(syllabus, /buildUrlWithParams\("\/roadmap"/);
  assert.match(inbox, /syncNotificationsUrl/);
  const adminJobReview = read("src/lib/navigation/admin-job-review.ts");
  assert.match(adminScreens, /syncAccountsUrl/);
  assert.match(adminScreens, /syncJobsUrl/);
  assert.match(adminScreens, /syncAuditUrl/);
  assert.match(adminJobReview, /adminJobsReturnHref/);
  assert.match(adminOps, /syncRuntimeUrl/);
});
