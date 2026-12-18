const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

function registerTsLoader() {
  require.extensions[".ts"] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    module._compile(
      output.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
      filename,
    );
  };
  require.extensions[".tsx"] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    module._compile(
      output.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
      filename,
    );
  };
}

test("C03: 100% of publicErrors and ErrorKinds have distinct VI/EN human-friendly copy without internal markers", () => {
  registerTsLoader();
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { publicErrors, ApiError, fromStatus } = require("../src/lib/errors/api-error.ts");
  const {
    ERROR_CODE_MESSAGES,
    ERROR_KIND_MESSAGES,
    getLocalizedErrorMessage,
    localizeFieldErrors,
    PUBLIC_ERROR_VI_DICTIONARY,
  } = require("../src/lib/errors/error-messages.ts");
  const { LocaleProvider } = require("../src/lib/i18n/locale-context.tsx");
  const { ErrorState } = require("../src/components/shared/request-state.tsx");

  const forbiddenInternal = /\b(BR-\d+|STEP_\d+|DOCKER_UP_FAILED|Exception|StackTrace|HTTP \d{3}|req-[a-f0-9]+|migration V\d+|RUNNING)\b/;

  for (const code of Object.keys(publicErrors)) {
    const entry = ERROR_CODE_MESSAGES[code];
    assert.ok(entry, `Missing ERROR_CODE_MESSAGES entry for ${code}`);
    assert.ok(entry.vi && entry.vi.trim().length > 15, `Missing VI translation for ${code}`);
    assert.ok(entry.vi.trim().length <= 145, `Verbose VI translation (${entry.vi.length} chars) for ${code}`);
    assert.ok(entry.en && entry.en.trim().length > 10, `Missing EN translation for ${code}`);
    assert.ok(entry.en.trim().length <= 140, `Verbose EN translation (${entry.en.length} chars) for ${code}`);
    assert.notEqual(entry.vi, entry.en, `VI translation must differ from EN for ${code}`);
    assert.doesNotMatch(entry.vi, forbiddenInternal, `Internal code leaked in VI for ${code}`);
    assert.doesNotMatch(entry.en, forbiddenInternal, `Internal code leaked in EN for ${code}`);
    assert.ok(PUBLIC_ERROR_VI_DICTIONARY[publicErrors[code]], `Missing dictionary entry for ${code}`);
  }

  const allKinds = [
    "invalid",
    "unauthorized",
    "quota",
    "forbidden",
    "not-found",
    "conflict",
    "payload-too-large",
    "unsupported-media",
    "validation",
    "rate-limit",
    "server",
    "bad-gateway",
    "service-unavailable",
    "network",
    "cancelled",
    "timeout",
    "contract",
    "unconfigured",
  ];

  for (const kind of allKinds) {
    const entry = ERROR_KIND_MESSAGES[kind];
    assert.ok(entry, `Missing ERROR_KIND_MESSAGES entry for ${kind}`);
    assert.ok(entry.vi.trim().length > 15 && entry.vi.trim().length <= 145, `Invalid VI length for kind=${kind}`);
    assert.ok(entry.en.trim().length > 10 && entry.en.trim().length <= 140, `Invalid EN length for kind=${kind}`);
    assert.notEqual(entry.vi, entry.en, `VI translation must differ from EN for kind=${kind}`);
  }

  const rateErr = new ApiError("rate-limit", 429, "AUTH_RESEND_LIMIT", 42);
  const viRate = getLocalizedErrorMessage(rateErr, "vi");
  assert.match(viRate, /42/);
  assert.match(viRate, /OTP|gửi lại/i);

  const sizeErr = new ApiError("payload-too-large", 413, "PAYLOAD_TOO_LARGE", undefined, undefined, { maxMb: 20 });
  assert.match(getLocalizedErrorMessage(sizeErr, "vi"), /20 MB/);
  assert.match(getLocalizedErrorMessage(fromStatus(402), "vi"), /AI|hạn mức/i);

  const loginErr = new ApiError("unauthorized", 401, "LOGIN_CREDENTIALS", undefined, undefined, undefined, "req-deadbeef");
  const html = renderToStaticMarkup(
    React.createElement(LocaleProvider, null, React.createElement(ErrorState, { error: loginErr })),
  );
  assert.doesNotMatch(html, /req-deadbeef/);
  assert.doesNotMatch(html, /Mã tham chiếu|Reference:/);

  const localizedFields = localizeFieldErrors({ email: "Invalid email format" }, "vi");
  assert.equal(localizedFields?.email, "Email không đúng định dạng.");

  const { FormField } = require("../src/components/shared/forms.tsx");
  const fieldHtml = renderToStaticMarkup(
    React.createElement(
      LocaleProvider,
      null,
      React.createElement(
        FormField,
        {
          label: "Email",
          error: { vi: "Vui lòng nhập email.", en: "Enter your email." },
        },
        (props) => React.createElement("input", props),
      ),
    ),
  );
  assert.match(fieldHtml, /aria-invalid="true"/);
  assert.match(fieldHtml, /Enter your email\./);
});

test("C2.1: login and auth-flow use reactive descriptors, noValidate, reset on invalid input, and 60s resend cooldown", () => {
  const loginSrc = fs.readFileSync(path.join(root, "app/login/page.tsx"), "utf8");
  assert.match(loginSrc, /useApiMutation\("mockLogin",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(loginSrc, /real\.reset\?\.\(\)/);
  assert.match(loginSrc, /contracts\.signIn\.input\.shape\.email\.safeParse/);
  assert.match(loginSrc, /maxLength=\{255\}/);
  assert.match(loginSrc, /maxLength=\{100\}/);
  assert.match(loginSrc, /resolveLocalizedMessage/);

  const authFlowSrc = fs.readFileSync(path.join(root, "src/features/auth/auth-flow.tsx"), "utf8");
  assert.match(authFlowSrc, /\bnoValidate\b/);
  assert.doesNotMatch(authFlowSrc, /hasInitialEmail/);
  assert.match(authFlowSrc, /setCooldown\(60\)/);
  assert.match(authFlowSrc, /resolveLocalizedMessage/);
});

test("C2.2: social-sign-in, profile, avatar dialog, access 403 and idle session recovery remain reactive", () => {
  const socialSrc = fs.readFileSync(path.join(root, "src/features/auth/social-sign-in.tsx"), "utf8");
  assert.match(socialSrc, /useApiMutation\("googleSignIn",\s*\{\s*suppressToast:\s*true\s*\}\)/);

  const profileSrc = fs.readFileSync(path.join(root, "src/features/profile/profile.tsx"), "utf8");
  assert.match(profileSrc, /resolveLocalizedMessage/);
  assert.match(profileSrc, /AVATAR_EMPTY_OR_CORRUPT|useState<LocalizedMessage \| null>/);

  const avatarSrc = fs.readFileSync(path.join(root, "src/features/profile/avatar-studio-dialog.tsx"), "utf8");
  assert.match(avatarSrc, /file\.size === 0/);
  assert.match(avatarSrc, /mavis\.sessionExpired/);
  assert.match(avatarSrc, /window\.location\.search\}\$\{window\.location\.hash\}/);

  const accessSrc = fs.readFileSync(path.join(root, "src/features/auth/access.tsx"), "utf8");
  assert.match(accessSrc, /<LocaleSwitchButton\s*\/>/);

  const useApiSrc = fs.readFileSync(path.join(root, "src/hooks/use-api.ts"), "utf8");
  assert.match(useApiSrc, /mavis\.manualSignOut/);
  assert.match(useApiSrc, /mavis\.sessionExpired/);
});

test("C3.1: Passkey modal resets on close, splits client validation, quiz storageKey uses invariant ID, and timeout locks edits", () => {
  const accessSrc = fs.readFileSync(path.join(root, "src/features/workspaces/course-access.tsx"), "utf8");
  assert.match(accessSrc, /focusFirstInvalidField\(\["course-passkey-input"\]\)/);
  assert.match(accessSrc, /error=\{clientErrorText \|\| undefined\}/);
  assert.match(accessSrc, /rateLimitRemaining > 0/);
  assert.match(accessSrc, /<ErrorState error=\{roadmap\.error\}/);

  const dashSrc = fs.readFileSync(path.join(root, "src/features/courses/student-courses-dashboard.tsx"), "utf8");
  assert.match(dashSrc, /\{open && <CourseEnrollment destination="roadmap" \/>\}/);

  const runnerSrc = fs.readFileSync(path.join(root, "src/features/courses/chapter-quiz-runner.tsx"), "utf8");
  assert.match(runnerSrc, /const invariantQuizKey = courseItemId \|\| assignmentId \|\| title/);
  assert.match(runnerSrc, /if \(paused \|\| timedOut\) return/);
  assert.match(runnerSrc, /failed=\{Boolean\(submitError\)\}/);
  assert.match(runnerSrc, /Resubmit quiz/);

  const quizSrc = fs.readFileSync(path.join(root, "src/features/courses/course-quiz.tsx"), "utf8");
  assert.match(quizSrc, /noValidate/);

  const frozenSrc = fs.readFileSync(path.join(root, "src/features/submissions/frozen-artifacts.tsx"), "utf8");
  assert.match(frozenSrc, />= \$\{quizEv\.passPercent\}%/);
});

test("C3.2: AI explain preserves degradedReason & suppressToast, RETURNED essay shows feedback, and alerts are deduplicated", () => {
  const domainSrc = fs.readFileSync(path.join(root, "src/types/domain.ts"), "utf8");
  assert.match(domainSrc, /degradedReason:\s*z\.string\(\)\.nullish\(\)\.optional\(\)/);

  const opsSrc = fs.readFileSync(path.join(root, "src/lib/api/java-operations.ts"), "utf8");
  assert.match(opsSrc, /\.\.\.\(a\.degradedReason \? \{ degradedReason: a\.degradedReason \} : \{\}\)/);

  const aiCompSrc = fs.readFileSync(path.join(root, "src/features/ai-explanations/components.tsx"), "utf8");
  assert.match(aiCompSrc, /useApiMutation\("explain",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(aiCompSrc, /maxLength=\{2000\}/);

  const essaySrc = fs.readFileSync(path.join(root, "src/features/courses/course-essay-panel.tsx"), "utf8");
  assert.match(essaySrc, /mySubmission\?\.status === "RETURNED"/);
  assert.match(essaySrc, /Revision Feedback from Lecturer/);

  const labSubSrc = fs.readFileSync(path.join(root, "src/features/courses/lab-submission-v2.tsx"), "utf8");
  assert.match(labSubSrc, /useApiMutation\("submit",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(labSubSrc, /disabled=\{submit\.isPending \|\| missingStudioSnapshot \|\| isPastDeadline \|\| isOverLimit\}/);

  const inboxSrc = fs.readFileSync(path.join(root, "src/features/notifications/inbox.tsx"), "utf8");
  assert.match(inboxSrc, /useApiMutation\("readNotification",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(inboxSrc, /useApiMutation\("readAllNotifications",\s*\{\s*suppressToast:\s*true\s*\}\)/);

  const step2Src = fs.readFileSync(path.join(root, "src/features/courses/step2-static-impact.tsx"), "utf8");
  assert.doesNotMatch(step2Src, /QA \/ Demo|demoLeafActive/);
});

test("C4.1 & C4.2: Studio Live strips BR-07 & raw diagnostics, handles sealing failure, SSE watchdog & paused resume", () => {
  const paritySrc = fs.readFileSync(path.join(root, "src/features/runtime/live-sandbox-parity.tsx"), "utf8");
  assert.doesNotMatch(paritySrc, /BR-07/);
  assert.match(paritySrc, /"RESUME"/);

  const wbSrc = fs.readFileSync(path.join(root, "src/features/runtime/live-studio-workbench.tsx"), "utf8");
  assert.match(wbSrc, /isSealingFailed/);
  assert.match(wbSrc, /Start new session/);
  assert.match(wbSrc, /studio\.browserOffline/);
  assert.match(wbSrc, /lastObserveAnchorMs \+ 4000/);

  const standaloneSrc = fs.readFileSync(path.join(root, "src/features/runtime/standalone-studio-live.tsx"), "utf8");
  assert.match(standaloneSrc, /setConflictActiveSessionId/);
  assert.match(standaloneSrc, /setCooldownRemainingSec/);
  assert.match(standaloneSrc, /STUDIO_TOPOLOGY_MISSING/);

  const hookSrc = fs.readFileSync(path.join(root, "src/features/runtime/use-studio-session.ts"), "utf8");
  assert.match(hookSrc, /useApiMutation\("studioAction",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(hookSrc, /normalizeError\(error\)/);
  assert.match(hookSrc, /\/api\/backend\/auth\/me/);

  const termSrc = fs.readFileSync(path.join(root, "src/features/runtime/live-terminal-console.tsx"), "utf8");
  assert.doesNotMatch(termSrc, /\(\{entry\.message\}\)/);

  const { publicErrors } = require("../src/lib/errors/api-error.ts");
  const { ERROR_CODE_MESSAGES } = require("../src/lib/errors/error-messages.ts");
  for (const code of ["RUNTIME_RUNNER_UNAVAILABLE", "RUNTIME_EXECUTION_FAILED"]) {
    assert.ok(publicErrors[code], `Missing publicErrors.${code}`);
    assert.ok(ERROR_CODE_MESSAGES[code]?.vi, `Missing VI translation for ${code}`);
  }
});

test("C5.1 & C5.2: Lecturer authoring & grading strip dangerous defaults, raw Error() throws and window.confirm", () => {
  const essayPanel = fs.readFileSync(path.join(root, "src/features/courses/course-essay-panel.tsx"), "utf8");
  assert.doesNotMatch(essayPanel, /:\s*"85"\)/);
  assert.match(essayPanel, /status:\s*"RETURNED"/);
  assert.match(essayPanel, /t\(`Criterion \$\{idx \+ 1\}`/);

  const courseBuilder = fs.readFileSync(path.join(root, "src/features/courses/course-builder.tsx"), "utf8");
  assert.match(courseBuilder, /Array\.isArray\(rawRubric\) && rawRubric\.length > 0/);
  assert.doesNotMatch(courseBuilder, /window\.confirm/);
  assert.doesNotMatch(courseBuilder, /Published · Read-only/);

  const gradingSrc = fs.readFileSync(path.join(root, "src/features/submissions/grading.tsx"), "utf8");
  assert.match(gradingSrc, /useApiMutation\("gradeSubmission",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(gradingSrc, /translateFieldMessage/);
  assert.doesNotMatch(gradingSrc, /window\.confirm/);
  assert.doesNotMatch(gradingSrc, /guidedLab &&\s*query\.data\.status === "GRADED"/);

  for (const file of [
    "src/features/workspaces/theory-library.tsx",
    "src/features/assignments/lab-transfer.tsx",
    "src/features/assignments/source-picker.tsx",
    "src/components/mainflow/import-flow.tsx",
    "src/features/projects/import-workflow.ts",
  ]) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(src, /throw new Error\(/, `${file} must throw ApiError, not bare Error`);
  }
});
