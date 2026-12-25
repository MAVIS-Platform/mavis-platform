const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

if (!require.extensions[".ts"]) {
  const compile = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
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
  require.extensions[".ts"] = compile;
  require.extensions[".tsx"] = compile;
}

const { NextRequest } = require("next/server");
const routePolicy = require("../src/lib/auth/route-policy.ts");
const { middleware } = require("../middleware.ts");
const { loginDestination } = require("../src/lib/auth/login-destination.ts");
const { QueryClient } = require("@tanstack/react-query");
const { createSessionRecovery } = require("../src/lib/auth/session-recovery.ts");
const { ApiError } = require("../src/lib/errors/api-error.ts");
const mavisRoute = require("../app/api/mavis/[operation]/route.ts");
const aiRoute = require("../app/api/ai-diagram-semantics/route.ts");
const githubCallbackRoute = require("../app/api/auth/github/callback/route.ts");

function makeJwt(payload) {
  const encode = (obj) =>
    Buffer.from(JSON.stringify(obj), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

function setEnv(t, entries) {
  for (const [key, value] of Object.entries(entries)) {
    const prev = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    });
  }
}

function loadBackendProxyWithCookies(t, cookieMap) {
  const originalLoad = Module._load;
  const filename = require.resolve("../app/api/backend/[...path]/route.ts");
  let loaded;
  try {
    Module._load = function (id, ...args) {
      if (id === "next/headers") {
        return {
          cookies: async () => ({
            get: (name) => (cookieMap[name] ? { value: cookieMap[name] } : undefined),
          }),
        };
      }
      return originalLoad.call(this, id, ...args);
    };
    delete require.cache[filename];
    loaded = require(filename);
  } finally {
    Module._load = originalLoad;
  }
  t.after(() => delete require.cache[filename]);
  return loaded;
}

test("route-policy enforces role allow/deny matrix across student, lecturer and admin routes", () => {
  for (const p of ["/home", "/courses", "/all-courses"]) {
    assert.equal(routePolicy.isRouteAllowedForRole(p, "student", { mode: "backend" }), true, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "lecturer", { mode: "backend" }), false, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "admin", { mode: "backend" }), false, p);
  }
  for (const p of [
    "/workspaces",
    "/workspace-overview",
    "/members",
    "/lab-authoring",
    "/theory-library",
    "/references",
    "/interactive-diagrams",
    "/studio",
  ]) {
    assert.equal(routePolicy.isRouteAllowedForRole(p, "student", { mode: "backend" }), false, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "lecturer", { mode: "backend" }), true, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "admin", { mode: "backend" }), true, p);
  }
  for (const p of ["/administration", "/administration/health", "/administration/users"]) {
    assert.equal(routePolicy.isRouteAllowedForRole(p, "student", { mode: "backend" }), false, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "lecturer", { mode: "backend" }), false, p);
    assert.equal(routePolicy.isRouteAllowedForRole(p, "admin", { mode: "backend" }), true, p);
  }
  assert.equal(routePolicy.isRouteAllowedForRole("/design-system", "student", { mode: "backend" }), false);
  assert.equal(routePolicy.isRouteAllowedForRole("/design-system", "student", { mode: "mock" }), true);
  assert.equal(routePolicy.isRouteAllowedForRole("/design-system", "admin", { mode: "backend" }), true);
  for (const p of ["/roadmap", "/lab", "/assignments", "/submissions", "/submissions/sub-1", "/studio-live", "/profile", "/notifications"]) {
    for (const role of ["student", "lecturer", "admin"]) {
      assert.equal(routePolicy.isRouteAllowedForRole(p, role, { mode: "backend" }), true, `${role}:${p}`);
    }
  }
});

test("middleware redirects mismatched roles, respects refresh window, and bypasses mock mode", (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend" });
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const pastExp = Math.floor(Date.now() / 1000) - 60;
  const lecturerJwt = makeJwt({ role: "LECTURER", exp: futureExp });
  const adminJwt = makeJwt({ role: "SYSTEM_ADMIN", exp: futureExp });
  const studentJwt = makeJwt({ role: "STUDENT", exp: futureExp });
  const expiredLecturerJwt = makeJwt({ role: "LECTURER", exp: pastExp });

  const reqWithCookies = (urlPath, cookie) =>
    new NextRequest(`https://maviss.site${urlPath}`, cookie ? { headers: { cookie } } : {});

  // Lecturer hitting /home -> /workspaces
  const r1 = middleware(reqWithCookies("/home", `mavis_session=${lecturerJwt}`));
  assert.equal(r1.status, 307);
  assert.equal(new URL(r1.headers.get("location")).pathname, "/workspaces");

  // Admin hitting /home or /courses -> /administration/health
  for (const p of ["/home", "/courses", "/all-courses"]) {
    const res = middleware(reqWithCookies(p, `mavis_session=${adminJwt}`));
    assert.equal(res.status, 307);
    assert.equal(new URL(res.headers.get("location")).pathname, "/administration/health");
  }

  // Expired mavis_session + live mavis_refresh + mavis_role_hint=lecturer on /home -> /workspaces
  const r2 = middleware(
    reqWithCookies("/home", `mavis_session=${expiredLecturerJwt}; mavis_refresh=r1; mavis_role_hint=lecturer`),
  );
  assert.equal(r2.status, 307);
  assert.equal(new URL(r2.headers.get("location")).pathname, "/workspaces");

  // Expired mavis_session + live mavis_refresh + mavis_role_hint=lecturer on /workspaces -> pass through
  const r3 = middleware(
    reqWithCookies("/workspaces", `mavis_session=${expiredLecturerJwt}; mavis_refresh=r1; mavis_role_hint=lecturer`),
  );
  assert.equal(r3.status, 200);
  assert.equal(r3.headers.get("location"), null);

  // Student hitting /workspaces, /studio, /administration/health -> /home
  for (const p of ["/workspaces", "/studio", "/administration/health"]) {
    const res = middleware(reqWithCookies(p, `mavis_session=${studentJwt}`));
    assert.equal(res.status, 307);
    assert.equal(new URL(res.headers.get("location")).pathname, "/home");
  }

  // Unauthenticated hitting /home -> /login?next=%2Fhome
  const r4 = middleware(reqWithCookies("/home", ""));
  assert.equal(r4.status, 307);
  const loc4 = new URL(r4.headers.get("location"));
  assert.equal(loc4.pathname, "/login");
  assert.equal(loc4.searchParams.get("next"), "/home");

  // Mock mode bypasses middleware completely
  setEnv(t, { MAVIS_API_MODE: "mock" });
  const rMock = middleware(reqWithCookies("/home", ""));
  assert.equal(rMock.status, 200);
  assert.equal(rMock.headers.get("location"), null);
});

test("loginDestination and GitHub callback reject student-only routes for lecturer and admin", async (t) => {
  const api = { mode: "backend", execute: async () => [] };
  assert.equal(await loginDestination("/home", "lecturer", api), "/workspaces");
  assert.equal(await loginDestination("/courses", "lecturer", api), "/workspaces");
  assert.equal(await loginDestination("/all-courses", "lecturer", api), "/workspaces");
  assert.equal(await loginDestination("/home", "admin", api), "/administration/health");
  assert.equal(await loginDestination("/courses", "admin", api), "/administration/health");
  assert.equal(await loginDestination("/workspaces", "student", api), "/home");
  assert.equal(await loginDestination("/studio", "student", api), "/home");

  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      code: 200,
      data: {
        token: "jwt-lec",
        refreshToken: "refresh-lecturer-1234567890",
        userId: "22222222-2222-4222-8222-222222222222",
        fullName: "Lecturer User",
        role: "LECTURER",
        email: "lecturer@example.invalid",
      },
    }),
  );
  const statePayload = JSON.stringify({ state: "csrf-home", next: "/home" });
  const req = new NextRequest(
    "http://localhost:3000/api/auth/github/callback?code=gh-code&state=csrf-home",
    { headers: { cookie: `mavis_oauth_state=${encodeURIComponent(statePayload)}` } },
  );
  const res = await githubCallbackRoute.GET(req);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "http://localhost:3000/workspaces");
  assert.equal(res.cookies.get("mavis_role_hint")?.value, "lecturer");
});

test("zero-race staggered refresh shares cached tokens across /api/mavis and /api/backend bundles", async (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  const sharedRefresh = `staggered-refresh-${Date.now()}`;
  let refreshCalls = 0;
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).endsWith("/auth/refresh")) {
      refreshCalls++;
      return Response.json({
        code: 200,
        data: { token: "rotated-jwt-shared", refreshToken: "rotated-refresh-shared" },
      });
    }
    if (String(url).endsWith("/auth/me") && options.headers?.get?.("Authorization") === "Bearer rotated-jwt-shared") {
      return Response.json({
        code: 200,
        data: {
          id: "11111111-1111-4111-8111-111111111111",
          email: "member@example.invalid",
          fullName: "Member",
          role: "LECTURER",
        },
      });
    }
    return Response.json({ message: "unauthorized" }, { status: 401 });
  });

  const backend = loadBackendProxyWithCookies(t, { mavis_refresh: sharedRefresh });
  const res1 = await mavisRoute.GET(
    new NextRequest("http://127.0.0.1:3000/api/mavis/session?input=%7B%7D", {
      headers: { host: "127.0.0.1:3000", cookie: `mavis_refresh=${sharedRefresh}` },
    }),
    { params: Promise.resolve({ operation: "session" }) },
  );
  assert.equal(res1.status, 200);
  assert.equal(res1.cookies.get("mavis_role_hint")?.value, "lecturer");

  // Simulate Tab 2 arriving 30ms AFTER Tab 1 already completed refresh.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const res2 = await backend.GET(
    new NextRequest("http://127.0.0.1:3000/api/backend/auth/me", {
      headers: { host: "127.0.0.1:3000" },
    }),
    { params: Promise.resolve({ path: ["auth", "me"] }) },
  );
  assert.equal(res2.status, 200);
  assert.equal(refreshCalls, 1, "Staggered request within 15s grace window must reuse rotated tokens");
  assert.equal(res2.cookies.get("mavis_session")?.value, "rotated-jwt-shared");
  assert.equal(res2.cookies.get("mavis_refresh")?.value, "rotated-refresh-shared");
});

test("logout revokes refresh token in backend even when mavis_session already expired", async (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  const logoutCalls = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    logoutCalls.push({
      url: String(url),
      auth: options.headers?.get?.("Authorization"),
      refreshHeader: options.headers?.get?.("X-Refresh-Token"),
    });
    return Response.json({ code: 200, data: null });
  });
  const res = await mavisRoute.POST(
    new NextRequest("http://127.0.0.1:3000/api/mavis/signOut", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: "mavis_refresh=live-refresh-only",
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
    { params: Promise.resolve({ operation: "signOut" }) },
  );
  assert.equal(res.status, 200);
  assert.equal(logoutCalls.length, 1);
  assert.equal(logoutCalls[0].auth, null);
  assert.equal(logoutCalls[0].refreshHeader, "live-refresh-only");
  assert.equal(res.cookies.get("mavis_session")?.value, "");
  assert.equal(res.cookies.get("mavis_refresh")?.value, "");
  assert.equal(res.cookies.get("mavis_role_hint")?.value, "");
});

test("failed backend proxy auth/login 401 never wipes existing session cookies", async (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ errorCode: "LOGIN_CREDENTIALS", message: "Invalid" }, { status: 401 }),
  );
  const backend = loadBackendProxyWithCookies(t, {
    mavis_session: "existing-jwt",
    mavis_refresh: "existing-refresh",
  });
  const res = await backend.POST(
    new NextRequest("http://127.0.0.1:3000/api/backend/auth/login", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "a@b.c", password: "wrong" }),
    }),
    { params: Promise.resolve({ path: ["auth", "login"] }) },
  );
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("ai-diagram-semantics preserves rotated cookies with Secure flag under x-forwarded-proto=https", async (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("/auth/refresh")) {
      return Response.json({
        code: 200,
        data: { token: "ai-rotated-jwt", refreshToken: "ai-rotated-refresh" },
      });
    }
    return Response.json({
      code: 200,
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        email: "student@example.invalid",
        fullName: "Student",
        role: "STUDENT",
      },
    });
  });
  const req = new NextRequest("http://127.0.0.1:3000/api/ai-diagram-semantics", {
    method: "POST",
    headers: {
      host: "maviss.site",
      origin: "https://maviss.site",
      "x-forwarded-proto": "https",
      cookie: `mavis_refresh=ai-old-refresh-${Date.now()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });
  const res = await aiRoute.POST(req);
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /mavis_session=ai-rotated-jwt/);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /mavis_role_hint=student/);
});

test("createSessionRecovery clears non-session caches when user id or role changes", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(["api", "session", {}], { user: { id: "u1", role: "student" } });
  client.setQueryData(["api", "workspaces", {}], [{ id: "ws-student" }]);
  const recover = createSessionRecovery(client, {
    execute: async () => ({ user: { id: "u2", role: "lecturer" } }),
  });
  await recover(new ApiError("unauthorized", 401), "workspaces");
  assert.equal(client.getQueryData(["api", "session", {}]).user.id, "u2");
  assert.equal(client.getQueryData(["api", "workspaces", {}]), undefined);
  client.clear();
});

test("MavisShell and /studio enforce explicit role guards", () => {
  const mavisShell = read("src/components/mavis-shell.tsx");
  assert.match(mavisShell, /<RequireSession allowedRoles=\{\["student"\]\} redirectOnForbidden>/);
  const screenPage = read("app/[screen]/page.tsx");
  assert.match(screenPage, /<RequireSession allowedRoles=\{\["lecturer", "admin"\]\} redirectOnForbidden>[\s\S]*<DynamicStudioWorkbench \/>/);
});

test("signIn and refreshSessionToken forward client IP headers and signIn evicts stale refresh cache", async (t) => {
  setEnv(t, { MAVIS_API_MODE: "backend", MAVIS_JAVA_URL: "https://java.invalid" });
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    seen.push({
      url: String(url),
      xff: options.headers?.get?.("X-Forwarded-For") ?? null,
      xri: options.headers?.get?.("X-Real-IP") ?? null,
    });
    if (String(url).endsWith("/auth/refresh")) {
      return Response.json({
        code: 200,
        data: { token: "jwt-refreshed-ip", refreshToken: "refresh-refreshed-ip-123456" },
      });
    }
    if (String(url).endsWith("/auth/login")) {
      return Response.json({
        code: 200,
        data: {
          token: "jwt-login-ip",
          refreshToken: "refresh-login-ip-1234567890",
          userId: "44444444-4444-4444-8444-444444444444",
          fullName: "IP Test User",
          role: "STUDENT",
          email: "ip-test@example.invalid",
        },
      });
    }
    return Response.json({
      code: 200,
      data: {
        id: "44444444-4444-4444-8444-444444444444",
        email: "ip-test@example.invalid",
        fullName: "IP Test User",
        role: "STUDENT",
      },
    });
  });

  const refreshKey = `ip-refresh-${Date.now()}`;
  const resRefresh = await mavisRoute.GET(
    new NextRequest("http://127.0.0.1:3000/api/mavis/session?input=%7B%7D", {
      headers: {
        host: "127.0.0.1:3000",
        cookie: `mavis_refresh=${refreshKey}`,
        "x-forwarded-for": "203.0.113.10",
        "x-real-ip": "203.0.113.10",
      },
    }),
    { params: Promise.resolve({ operation: "session" }) },
  );
  assert.equal(resRefresh.status, 200);

  const resLogin = await mavisRoute.POST(
    new NextRequest("http://127.0.0.1:3000/api/mavis/signIn", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `mavis_refresh=${refreshKey}`,
        "x-forwarded-for": "198.51.100.7",
        "x-real-ip": "198.51.100.7",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "ip-test@example.invalid", password: "password123" }),
    }),
    { params: Promise.resolve({ operation: "signIn" }) },
  );
  assert.equal(resLogin.status, 200);

  const refreshCalls = seen.filter((c) => c.url.endsWith("/auth/refresh"));
  const loginCalls = seen.filter((c) => c.url.endsWith("/auth/login"));
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].xff, "203.0.113.10");
  assert.equal(refreshCalls[0].xri, "203.0.113.10");
  assert.equal(loginCalls.length, 1);
  assert.equal(loginCalls[0].xff, "198.51.100.7");
  assert.equal(loginCalls[0].xri, "198.51.100.7");

  // Re-using the old cookie key after signIn must NOT return the evicted cached entry.
  const resAfterEvict = await mavisRoute.GET(
    new NextRequest("http://127.0.0.1:3000/api/mavis/session?input=%7B%7D", {
      headers: {
        host: "127.0.0.1:3000",
        cookie: `mavis_refresh=${refreshKey}`,
      },
    }),
    { params: Promise.resolve({ operation: "session" }) },
  );
  assert.equal(resAfterEvict.status, 200);
  assert.equal(seen.filter((c) => c.url.endsWith("/auth/refresh")).length, 2);
});
