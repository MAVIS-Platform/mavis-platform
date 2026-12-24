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

test("C6.1 & C6.2: Admin index, oversight, reactive forms, no-traceId-on-4xx across 4xx/network/timeout & no migration leaks", () => {
  registerTsLoader();
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { ApiError } = require("../src/lib/errors/api-error.ts");
  const { ERROR_CODE_MESSAGES } = require("../src/lib/errors/error-messages.ts");
  const { LocaleProvider } = require("../src/lib/i18n/locale-context.tsx");
  const { ErrorState } = require("../src/components/shared/request-state.tsx");

  assert.doesNotMatch(ERROR_CODE_MESSAGES.ACCOUNT_EMAIL_EXISTS.vi, /đăng nhập/i);

  const clientErrSamples = [
    new ApiError("invalid", 400, "ANNOUNCEMENT_EXPIRE_IN_PAST", undefined, undefined, undefined, "req-40000001"),
    new ApiError("unauthorized", 401, "LOGIN_CREDENTIALS", undefined, undefined, undefined, "req-40100001"),
    new ApiError("quota", 402, "INSUFFICIENT_AI_CREDITS", undefined, undefined, undefined, "req-40200001"),
    new ApiError("forbidden", 403, "ACCESS_DENIED", undefined, undefined, undefined, "req-40300001"),
    new ApiError("not-found", 404, "ANNOUNCEMENT_NOT_FOUND", undefined, undefined, undefined, "req-40400001"),
    new ApiError("conflict", 409, "ACCOUNT_EMAIL_EXISTS", undefined, undefined, undefined, "req-40900001"),
    new ApiError("payload-too-large", 413, "PAYLOAD_TOO_LARGE", undefined, undefined, { maxMb: 20 }, "req-41300001"),
    new ApiError("unsupported-media", 415, "UNSUPPORTED_MEDIA", undefined, undefined, undefined, "req-41500001"),
    new ApiError("validation", 422, "COURSE_INACTIVE", undefined, undefined, undefined, "req-42200001"),
    new ApiError("rate-limit", 429, "AUTH_RATE_LIMIT", 30, undefined, undefined, "req-42900001"),
    new ApiError("network", undefined, undefined, undefined, undefined, undefined, "req-00000001"),
    new ApiError("timeout", 408, undefined, undefined, undefined, undefined, "req-40800001"),
  ];
  for (const err of clientErrSamples) {
    const html = renderToStaticMarkup(
      React.createElement(LocaleProvider, null, React.createElement(ErrorState, { error: err })),
    );
    assert.doesNotMatch(html, /req-[0-9]+|Mã tham chiếu|Reference:/, `traceId leaked for ${err.kind}/${err.status}`);
  }

  const adminIndex = fs.readFileSync(path.join(root, "app/administration/page.tsx"), "utf8");
  assert.match(adminIndex, /redirect\("\/administration\/health"\)/);

  const annSrc = fs.readFileSync(path.join(root, "src/features/administration/announcements.tsx"), "utf8");
  for (const op of [
    "createAnnouncement",
    "updateAnnouncement",
    "publishAnnouncement",
    "unpublishAnnouncement",
    "deleteAnnouncement",
  ]) {
    assert.match(annSrc, new RegExp(`useApiMutation\\("${op}",\\s*\\{\\s*suppressToast:\\s*true\\s*\\}\\)`));
  }
  assert.match(annSrc, /\bnoValidate\b/);
  assert.match(annSrc, /editingStatus === "PUBLISHED" \|\| editingStatus === "SCHEDULED"/);
  assert.match(annSrc, /Expiration time must be in the future\./);

  const opsSrc = fs.readFileSync(path.join(root, "src/features/administration/operations.tsx"), "utf8");
  assert.match(opsSrc, /"Hạn mức & Nhật ký"/);
  assert.match(opsSrc, /SKIPPED_REMOTE_WORKER/);
  assert.match(opsSrc, /forceStop\.error && !confirmStopTarget/);

  const screensSrc = fs.readFileSync(path.join(root, "src/features/administration/screens.tsx"), "utf8");
  assert.doesNotMatch(screensSrc, /migration V23|\(401\)|\(HTTP 402\)|\(HTTP 429\)/);
  assert.match(screensSrc, /CHANGE_USER_STATUS:/);
  assert.match(screensSrc, /CHANGE_USER_ROLE:/);
  assert.match(screensSrc, /ADMIN_FORCE_STOP_RUNTIME_SESSION:/);
  assert.match(screensSrc, /runtimeHealth\.isError/);
  assert.match(screensSrc, /AUTH_FORBIDDEN/);
  assert.match(screensSrc, /Promote account to System Admin\?/);
  assert.match(screensSrc, /Lock user account\?/);

  const backendRuntimeSrc = fs.readFileSync(path.join(root, "src/features/runtime/backend.tsx"), "utf8");
  assert.match(backendRuntimeSrc, /useApiMutation\("forceStopRuntimeSession",\s*\{\s*suppressToast:\s*true\s*\}\)/);
  assert.match(backendRuntimeSrc, /const stopMutation = administrative \? adminForceStop : stop/);

  const cacheSrc = fs.readFileSync(path.join(root, "src/lib/api/cache-policy.ts"), "utf8");
  assert.match(cacheSrc, /setAccountRole:\s*\[[^\]]*"platformSummary"/);
  assert.match(cacheSrc, /setAccountLock:\s*\[[^\]]*"platformSummary"/);

  const contractsSrc = fs.readFileSync(path.join(root, "src/lib/api/contracts.ts"), "utf8");
  assert.match(contractsSrc, /createAccount:[\s\S]*fullName:\s*z\.string\(\)\.trim\(\)\.min\(1\)\.max\(255\)/);
  assert.match(contractsSrc, /createAccount:[\s\S]*password:\s*z\.string\(\)\.min\(8\)\.max\(100\)\.optional\(\)/);

  const dataCompSrc = fs.readFileSync(path.join(root, "src/components/shared/data.tsx"), "utf8");
  assert.match(dataCompSrc, /Hãy thử bộ lọc khác hoặc tạo bản ghi đầu tiên\./);
  const localeSrc = fs.readFileSync(path.join(root, "src/lib/i18n/locale-context.tsx"), "utf8");
  assert.match(localeSrc, /"Try another filter or create your first record\.":/);

  // Live production QA regression guards
  const nextConfigSrc = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");
  assert.match(nextConfigSrc, /source:\s*"\/administration"[\s\S]*destination:\s*"\/administration\/health"/);

  const notFoundSrc = fs.readFileSync(path.join(root, "app/not-found.tsx"), "utf8");
  assert.match(notFoundSrc, /<LocaleSwitchButton\s*\/>/);
  const errorBoundarySrc = fs.readFileSync(path.join(root, "app/error.tsx"), "utf8");
  assert.match(errorBoundarySrc, /<LocaleSwitchButton\s*\/>/);

  assert.match(opsSrc, /formatRuntimeWarning\(w,\s*locale,\s*t\)/);
  assert.match(localeSrc, /"Remote worker mode is active without a shared container registry/);
  const regEntryMatch = localeSrc.match(/"REMOTE_WORKER mode without MAVIS_RUNNER_SANDBOX_REGISTRY[^"]*":\s*\n?\s*"([^"]+)"/);
  assert.ok(regEntryMatch, "Missing legacy registry warning key");
  assert.doesNotMatch(regEntryMatch[1], /MAVIS_RUNNER_|REMOTE_WORKER/);

  const courseBuilder = fs.readFileSync(path.join(root, "src/features/courses/course-builder.tsx"), "utf8");
  assert.match(
    courseBuilder,
    /<form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit=\{onSubmit\}>/,
  );
  assert.doesNotMatch(courseBuilder, /setAddContentError\(message\);\s*toast\.error\(message\)/);
  assert.doesNotMatch(courseBuilder, /setEditContentError\(message\);\s*toast\.error\(message\)/);

  const theoryLibSrc = fs.readFileSync(path.join(root, "src/features/workspaces/theory-library.tsx"), "utf8");
  assert.doesNotMatch(theoryLibSrc, /\[composer,\s*composer\?\.body/);
  assert.match(theoryLibSrc, /setEditorId\(\(current\)\s*=>\s*current\s*\?\?\s*"new"\)/);

  // Post-8ffd4c4 unified composer, speed dial, and quiz import regression guards
  assert.match(courseBuilder, /const isMulti = question\.type === "MULTI_CHOICE";/);
  assert.match(courseBuilder, /!\(isMulti \? validMulti : validSingle\)/);
  assert.match(courseBuilder, /question\.options\.every\(\(option\) => option\.trim\(\)\.length > 0\)/);
  assert.match(courseBuilder, /anyDrawerStateOpen = Boolean\([\s\S]*contentMenuModuleId/);
  assert.match(courseBuilder, /data-speed-dial-root/);
  assert.match(courseBuilder, /window\.addEventListener\("pointerdown", onPointerDown\)/);
  assert.match(courseBuilder, /window\.addEventListener\("keydown", onKeyDown, true\)/);
  assert.match(courseBuilder, /Đã thêm \$\{viLabel\} vào mốc\./);
  assert.doesNotMatch(courseBuilder, /Đã thêm \$\{label\} vào mốc\./);

  const quizTypesSrc = fs.readFileSync(path.join(root, "src/features/assignments/quiz-types.ts"), "utf8");
  assert.match(quizTypesSrc, /export function parseQuizJson\([\s\S]*locale: "en" \| "vi" = "en"/);
  assert.match(quizTypesSrc, /export function parseQuizCsv\([\s\S]*locale: "en" \| "vi" = "en"/);
  assert.match(quizTypesSrc, /export function parseNotebookLmQuiz\([\s\S]*locale: "en" \| "vi" = "en"/);
  assert.match(quizTypesSrc, /Tệp CSV đang trống\./);
  assert.match(quizTypesSrc, /Nội dung NotebookLM đang trống\./);

  const quizLibSrc = fs.readFileSync(path.join(root, "src/features/courses/quiz-library.tsx"), "utf8");
  assert.doesNotMatch(quizLibSrc, /\},\s*\[composer\]\);/);
  assert.match(quizLibSrc, /composer\.onChange\(\{[\s\S]*questions:\s*parsedEn\.draft\.questions/);
  assert.match(quizLibSrc, /const parsedVi = parseWithLocale\("vi"\);/);

  const diagPreviewSrc = fs.readFileSync(
    path.join(root, "src/features/architecture/interactive-diagram-preview.tsx"),
    "utf8",
  );
  assert.match(
    diagPreviewSrc,
    /useApiMutation\("publishReference",\s*\{\s*suppressToast:\s*true\s*\}\)/,
  );
});

test("Post-0d62eee5 regression guards: ADMIN_INVALID_PASSWORD, runnerMode formatting, and Studio VI/EN tooltip polish", () => {
  const apiErrorSrc = fs.readFileSync(path.join(root, "src/lib/errors/api-error.ts"), "utf8");
  const errorMessagesSrc = fs.readFileSync(path.join(root, "src/lib/errors/error-messages.ts"), "utf8");
  assert.match(apiErrorSrc, /ADMIN_INVALID_PASSWORD:\s*"Password must be between 6 and 100 characters\."/);
  assert.match(errorMessagesSrc, /ADMIN_INVALID_PASSWORD:\s*\{[\s\S]*vi:\s*"Mật khẩu phải từ 6 đến 100 ký tự\."/);
  assert.doesNotMatch(errorMessagesSrc.slice(errorMessagesSrc.indexOf("ADMIN_INVALID_PASSWORD"), errorMessagesSrc.indexOf("ADMIN_USER_NOT_FOUND")), /req-/);

  const opsSrc = fs.readFileSync(path.join(root, "src/features/administration/operations.tsx"), "utf8");
  assert.match(opsSrc, /function formatRunnerModeLabel\(/);
  assert.doesNotMatch(opsSrc, /\{rt\.runnerMode\}/);
  assert.doesNotMatch(opsSrc, /\$\{rt\.runnerMode\}/);

  const legendSrc = fs.readFileSync(path.join(root, "src/features/runtime/studio-provenance-legend.tsx"), "utf8");
  assert.match(legendSrc, /closeLabel\?:\s*string/);
  assert.match(legendSrc, /aria-label=\{closeLabel \?\? "Close"\}/);

  const obsSrc = fs.readFileSync(path.join(root, "src/features/runtime/studio-observability.tsx"), "utf8");
  assert.match(obsSrc, /closeLabel=\{t\("Close",\s*"Đóng"\)\}/);
  assert.match(obsSrc, /\{t\("Tilt up",\s*"Nâng góc"\)\}/);
  assert.match(obsSrc, /\{t\("Tilt down",\s*"Hạ góc"\)\}/);
  assert.match(obsSrc, /\{t\("Rotate left",\s*"Xoay trái"\)\}/);
  assert.match(obsSrc, /\{t\("Rotate right",\s*"Xoay phải"\)\}/);
  assert.match(obsSrc, /\{t\("Isometric",\s*"Góc chuẩn"\)\}/);

  const stageSrc = fs.readFileSync(path.join(root, "src/features/runtime/studio-three-stage.tsx"), "utf8");
  assert.match(stageSrc, /onClose=\{clearEdgeHover\}/);
  assert.match(stageSrc, /closeLabel=\{t\("Close",\s*"Đóng"\)\}/);
  assert.match(stageSrc, /event\.key === "Escape"/);
  assert.match(stageSrc, /onWheel=\{\(\) => clearEdgeHover\(\)\}/);

  const standaloneSrc = fs.readFileSync(path.join(root, "src/features/runtime/standalone-studio-live.tsx"), "utf8");
  assert.match(standaloneSrc, /t\("Full",\s*"Đầy"\)/);
  assert.match(standaloneSrc, /t\("Slots",\s*"Slot"\)/);
  assert.match(standaloneSrc, /t\(" · queue full",\s*" · hàng chờ đầy"\)/);
});
