const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("Public Homepage aligns 4-stage pipeline with BM04 and removes Studio Sandbox FAQ", () => {
  const homepage = read("src/features/homepage/public-homepage.tsx");
  const requestDemo = read("src/features/homepage/request-demo.tsx");
  const homepageCss = read("src/features/homepage/homepage.css");

  assert.match(homepage, /Static C1–C3 & AI/);
  assert.match(homepage, /Theory, Reverse BFS & Module Quiz/);
  assert.match(homepage, /Live Docker & OTel Runtime/);
  assert.match(homepage, /MAVIS Studio & 4-Stage Submission/);
  assert.doesNotMatch(
    homepage,
    /Studio Sandbox simulates changes/,
    "FAQ should not promote Free Studio Sandbox as a student workflow",
  );
  assert.match(requestDemo, /mavis-packet-edge/);
  assert.match(homepageCss, /position:\s*sticky/);
  assert.match(homepageCss, /backdrop-filter:\s*blur\(12px\)/);
  assert.match(homepageCss, /--v2-bg:\s*#e8eef5/);
  assert.doesNotMatch(homepage, /mở Lab kế/);
});

test("Login page enforces full VI/EN localization, back-to-home navigation, and 3E pillars", () => {
  const login = read("app/login/page.tsx");

  assert.match(login, /LocaleSwitchButton/);
  assert.match(login, /useLocale/);
  assert.match(login, /href="\/"/);
  assert.match(login, /Back to home/);
  assert.match(login, /Quay lại trang chủ/);
  assert.match(login, /#E8EEF5/);
  const headerSlice = login.slice(login.indexOf("<header"), login.indexOf("</header>"));
  assert.ok(
    headerSlice.indexOf("Back to home") < headerSlice.indexOf("<MavisLogo"),
    "Back to home button must sit outermost left before the MAVIS logo",
  );
  assert.ok(
    headerSlice.indexOf("Back to home") < headerSlice.indexOf("<LocaleSwitchButton />"),
    "Back to home link must sit on the top-left before the right locale/theme controls",
  );
  assert.match(login, /t\("You’re signed out\.", "Bạn đã đăng xuất\."\)/);
  assert.match(login, /t\("Explore", "Khám phá"\)/);
  assert.match(login, /t\("Explain", "Giải thích"\)/);
  assert.match(login, /t\("Experience", "Trải nghiệm"\)/);
  assert.match(login, /StudioStagePreview/);
  assert.match(login, /\/homepage\/login-studio-light\.webp/);
  assert.match(login, /\/homepage\/login-studio-dark\.webp/);
  assert.doesNotMatch(login, /Illustrative dependency graph/);
  assert.doesNotMatch(login, /t\("Verify email", "Xác minh email"\)/);
  assert.match(login, /LOGIN_VERIFICATION/);

  const authFlow = read("src/features/auth/auth-flow.tsx");
  assert.match(authFlow, /LocaleSwitchButton/);
  assert.match(authFlow, /Quay lại đăng nhập/);
  assert.match(authFlow, /Tạo tài khoản/);
});
