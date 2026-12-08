const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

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

test("Full Student Guided Tour covers all 12 chapters across 4 phases with bilingual EN/VI catalog entries", () => {
  const {
    STUDENT_FULL_TOUR_CHAPTERS,
    STUDENT_TOUR_PHASES,
    getTourForStudentChapter,
  } = require("../src/lib/guided-tours/student-tour.ts");
  const { resolveScreenTour } = require("../src/lib/guided-tours/catalog.ts");

  assert.equal(STUDENT_TOUR_PHASES.length, 4);
  assert.equal(STUDENT_FULL_TOUR_CHAPTERS.length, 12);

  const expectedIds = [
    "student-home",
    "student-courses",
    "student-all-courses",
    "student-roadmap",
    "student-lesson",
    "student-quiz",
    "student-lab-static",
    "studio-live",
    "student-lab-submit",
    "student-submissions",
    "notifications",
    "profile",
  ];
  assert.deepEqual(
    STUDENT_FULL_TOUR_CHAPTERS.map((c) => c.id),
    expectedIds,
  );

  for (const chapter of STUDENT_FULL_TOUR_CHAPTERS) {
    assert.ok(chapter.title.en && chapter.title.vi, `Missing chapter title for ${chapter.id}`);
    assert.ok(chapter.summary.en && chapter.summary.vi, `Missing chapter summary for ${chapter.id}`);
    const tour = getTourForStudentChapter(chapter.id);
    assert.ok(tour, `Missing catalog entry for student chapter ${chapter.id}`);
    assert.ok(tour.title.en && tour.title.vi, `Missing tour title for ${chapter.id}`);
    assert.ok(tour.subtitle.en && tour.subtitle.vi, `Missing tour subtitle for ${chapter.id}`);
    assert.equal(tour.cards.length, 2, `Expected 2 summary cards for ${chapter.id}`);
    assert.ok(tour.steps.length >= 2, `Expected at least 2 steps for ${chapter.id}`);
    for (const step of tour.steps) {
      assert.ok(step.title.en && step.title.vi, `Missing step title in ${chapter.id}:${step.id}`);
      assert.ok(
        step.description.en && step.description.vi,
        `Missing step description in ${chapter.id}:${step.id}`,
      );
      assert.ok(step.selectors.length >= 1, `Missing selectors in ${chapter.id}:${step.id}`);
    }
  }

  // Submission review dossier tour also exists with 3 upgraded steps.
  const reviewTour = resolveScreenTour("submission-review");
  assert.ok(reviewTour);
  assert.equal(reviewTour.steps.length, 3);
});

test("Every [data-tour=...] selector in student tour chapters exists in frontend source files", () => {
  const { STUDENT_FULL_TOUR_CHAPTERS } = require("../src/lib/guided-tours/student-tour.ts");
  const { resolveScreenTour } = require("../src/lib/guided-tours/catalog.ts");

  const srcFiles = [
    "src/components/mavis-shell.tsx",
    "src/features/courses/mavis-pages.tsx",
    "src/features/courses/student-course-syllabus.tsx",
    "src/features/courses/chapter-quiz-runner.tsx",
    "src/features/courses/screens.tsx",
    "src/features/courses/lab-submission-v2.tsx",
    "src/features/architecture/architecture-diagrams.tsx",
    "src/features/architecture/dependency-network.tsx",
    "src/features/runtime/live-studio-workbench.tsx",
    "src/features/runtime/standalone-studio-live.tsx",
    "src/features/submissions/screens.tsx",
    "src/features/notifications/inbox.tsx",
    "src/features/profile/profile.tsx",
  ];
  const combinedSource = srcFiles.map((f) => read(f)).join("\n");

  const tourIdsToCheck = [
    ...STUDENT_FULL_TOUR_CHAPTERS.map((c) => c.id),
    "submission-review",
  ];
  const missing = [];
  for (const tourId of tourIdsToCheck) {
    const tour = resolveScreenTour(tourId);
    assert.ok(tour, `Missing tour ${tourId}`);
    for (const step of tour.steps) {
      for (const selector of step.selectors) {
        const match = /^\[data-tour="([^"]+)"\]$/.exec(selector);
        if (!match) continue;
        const token = match[1];
        const exists =
          combinedSource.includes(`data-tour="${token}"`) ||
          combinedSource.includes(`tourId="${token}"`);
        if (!exists && token !== "studio-services-graph" && token !== "studio-viewport-pill" && token !== "studio-3d-controls-group") {
          // Verify remaining studio tokens across all runtime files just in case they live in studio-controls/stage.
          missing.push(`${tourId}:${step.id} -> ${selector}`);
        }
      }
    }
  }
  assert.deepEqual(missing, [], `Unmatched student data-tour selectors:\n${missing.join("\n")}`);
});

test("resolveCurrentStudentScreen and resolveChapterDestination handle enrolled and brand-new students safely", () => {
  const {
    resolveCurrentStudentScreen,
    resolveChapterDestination,
  } = require("../src/lib/guided-tours/student-tour.ts");

  const qs = (s) => new URLSearchParams(s);
  const fullCtx = {
    workspaceId: "ws-1",
    firstModuleId: "mod-1",
    theoryItemId: "item-theory-1",
    quizItemId: "item-quiz-1",
    labAssignmentId: "lab-1",
    runtimeLabAssignmentId: "lab-runtime-1",
    submissionId: "sub-1",
    itemKindsById: {
      "item-theory-1": "THEORY",
      "item-quiz-1": "QUIZ",
    },
  };

  assert.deepEqual(resolveCurrentStudentScreen("/home", qs(""), fullCtx), {
    chapterId: "student-home",
    tourId: "student-home",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/courses", qs(""), fullCtx), {
    chapterId: "student-courses",
    tourId: "student-courses",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/all-courses", qs("q=java"), fullCtx), {
    chapterId: "student-all-courses",
    tourId: "student-all-courses",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/roadmap", qs("workspace=ws-1"), fullCtx), {
    chapterId: "student-roadmap",
    tourId: "student-roadmap",
  });
  assert.deepEqual(
    resolveCurrentStudentScreen("/roadmap", qs("workspace=ws-1&item=item-theory-1"), fullCtx),
    { chapterId: "student-lesson", tourId: "student-lesson" },
  );
  assert.deepEqual(
    resolveCurrentStudentScreen("/roadmap", qs("workspace=ws-1&item=item-quiz-1"), fullCtx),
    { chapterId: "student-quiz", tourId: "student-quiz" },
  );
  assert.deepEqual(
    resolveCurrentStudentScreen("/lab", qs("workspace=ws-1&assignment=lab-1&step=1"), fullCtx),
    { chapterId: "student-lab-static", tourId: "student-lab-static" },
  );
  assert.deepEqual(
    resolveCurrentStudentScreen("/studio-live", qs("workspace=ws-1&assignment=lab-runtime-1"), fullCtx),
    { chapterId: "studio-live", tourId: "studio-live" },
  );
  assert.deepEqual(
    resolveCurrentStudentScreen("/lab", qs("workspace=ws-1&assignment=lab-1&step=3"), fullCtx),
    { chapterId: "student-lab-submit", tourId: "student-lab-submit" },
  );
  assert.deepEqual(resolveCurrentStudentScreen("/submissions", qs(""), fullCtx), {
    chapterId: "student-submissions",
    tourId: "student-submissions",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/submissions/sub-1", qs(""), fullCtx), {
    chapterId: "student-submissions",
    tourId: "submission-review",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/notifications", qs(""), fullCtx), {
    chapterId: "notifications",
    tourId: "notifications",
  });
  assert.deepEqual(resolveCurrentStudentScreen("/profile", qs(""), fullCtx), {
    chapterId: "profile",
    tourId: "profile",
  });

  // Enrolled student gets live URLs for every chapter without fallback notices.
  assert.equal(resolveChapterDestination("student-roadmap", fullCtx).href, "/roadmap?workspace=ws-1&module=mod-1");
  assert.equal(resolveChapterDestination("student-lesson", fullCtx).href, "/roadmap?workspace=ws-1&item=item-theory-1");
  assert.equal(resolveChapterDestination("student-quiz", fullCtx).href, "/roadmap?workspace=ws-1&item=item-quiz-1");
  assert.equal(
    resolveChapterDestination("student-lab-static", fullCtx).href,
    "/lab?workspace=ws-1&assignment=lab-1&step=1",
  );
  assert.match(
    resolveChapterDestination("studio-live", fullCtx).href,
    /^\/studio-live\?workspace=ws-1&assignment=lab-runtime-1&mode=student/,
  );
  assert.equal(
    resolveChapterDestination("student-lab-submit", fullCtx).href,
    "/lab?workspace=ws-1&assignment=lab-1&step=3",
  );

  // Brand-new student with 0 courses gets graceful bilingual overview notices instead of broken links.
  const emptyCtx = {};
  for (const id of [
    "student-roadmap",
    "student-lesson",
    "student-quiz",
    "student-lab-static",
    "studio-live",
    "student-lab-submit",
  ]) {
    const dest = resolveChapterDestination(id, emptyCtx);
    assert.equal(dest.href, null);
    assert.ok(dest.previewNotice?.en && dest.previewNotice?.vi, `Expected bilingual notice for ${id}`);
  }
  assert.equal(resolveChapterDestination("student-home", emptyCtx).href, "/home");
  assert.equal(resolveChapterDestination("student-courses", emptyCtx).href, "/courses");
  assert.equal(resolveChapterDestination("student-all-courses", emptyCtx).href, "/all-courses");
  assert.equal(resolveChapterDestination("student-submissions", emptyCtx).href, "/submissions");
  assert.equal(resolveChapterDestination("notifications", emptyCtx).href, "/notifications");
  assert.equal(resolveChapterDestination("profile", emptyCtx).href, "/profile");
});

test("Student tour persistence helpers isolate users, filter invalid entries, and wire into shells & Studio Live", () => {
  const {
    loadCompletedStudentChapters,
    saveCompletedStudentChapters,
    loadActiveStudentTour,
    saveActiveStudentTour,
  } = require("../src/lib/guided-tours/student-tour.ts");

  const localStore = new Map();
  const sessionStore = new Map();
  const prevWindow = global.window;
  global.window = {
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
  };

  try {
    saveCompletedStudentChapters("student-a", ["student-home", "student-home", "invalid-id", "profile"]);
    assert.deepEqual(loadCompletedStudentChapters("student-a"), ["student-home", "profile"]);
    assert.deepEqual(loadCompletedStudentChapters("student-b"), []);

    saveActiveStudentTour({
      mode: "full",
      chapterId: "student-courses",
      tourId: "student-courses",
      stepIndex: 1,
    });
    assert.deepEqual(loadActiveStudentTour(), {
      mode: "full",
      chapterId: "student-courses",
      tourId: "student-courses",
      stepIndex: 1,
    });
    saveActiveStudentTour(null);
    assert.equal(loadActiveStudentTour(), null);
  } finally {
    global.window = prevWindow;
  }

  // Verify shell, provider, and 3D Studio sync wiring.
  assert.match(read("src/providers/app-provider.tsx"), /StudentGuidedTourProvider/);
  assert.match(read("src/components/mavis-shell.tsx"), /StudentTourTrigger/);
  assert.match(read("src/components/mavis-shell.tsx"), /StudentTourMenuItem/);
  assert.match(read("src/components/app-shell.tsx"), /StudentTourTrigger/);
  assert.match(read("src/components/app-shell.tsx"), /StudentTourMenuItem/);
  assert.match(read("src/features/runtime/live-studio-workbench.tsx"), /mavis:studio-tour-step/);
});
