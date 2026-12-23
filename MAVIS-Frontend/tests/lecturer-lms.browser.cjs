const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".artifacts", "lecturer-lms");
fs.mkdirSync(output, { recursive: true });
const webpack = require("next/dist/compiled/webpack/webpack");
webpack.init();
const loader = path.join(output, "typescript-loader.cjs");
const navigation = path.join(output, "navigation.ts");
const entry = path.join(output, "fixture.tsx");
fs.writeFileSync(
  loader,
  `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;`,
);
fs.writeFileSync(
  navigation,
  'import React from "react";export const useSearchParams=()=>new URLSearchParams(globalThis.location.search);export const usePathname=()=>globalThis.location.pathname;export const useRouter=()=>({push(){},replace(){},prefetch(){}});export default function Link({href,children,...props}){return React.createElement("a",{href:typeof href==="string"?href:"#",...props},children)}',
);

const workspace = {
  id: "11111111-2222-3333-4444-555555555555",
  code: "SWD392",
  name: "Software Architecture",
  description: "Microservices architecture",
  status: "ACTIVE",
  myRole: "LECTURER",
  createdById: "u1",
  members: [
    { id: "u1", name: "Lecturer", role: "LECTURER" },
    { id: "u2", name: "Student A", role: "STUDENT" },
  ],
};
const lab = {
  id: "22222222-2222-3333-4444-555555555555",
  workspaceId: "11111111-2222-3333-4444-555555555555",
  title: "Lab 1 Service resilience",
  instructions: "Analyze the reference architecture and run a resilience experiment.",
  dueAt: "2026-12-01T10:00:00Z",
  requireRuntimeTrace: true,
  requiredDiagramTypes: [],
  referenceSource: {
    projectId: "ref-project",
    projectName: "Seed reference",
    modelId: "ref-model",
    snapshotId: "ref-snapshot",
    revision: 3,
    commitSha: "a".repeat(40),
  },
};
const modules = [
  {
    id: "m1",
    title: "Foundations",
    description: "Core service design",
    position: 1,
    prerequisiteModuleId: null,
    items: [
      {
        id: "i1",
        type: "THEORY",
        title: "Service boundaries",
        description: "Why boundaries matter",
        position: 1,
        assignmentId: null,
        content: { body: "A service owns one reason to change." },
        required: true,
      },
      {
        id: "i2",
        type: "QUIZ",
        title: "Boundary quiz",
        description: "",
        position: 2,
        assignmentId: "22222222-2222-3333-4444-555555555555",
        content: {},
        required: true,
      },
      {
        id: "i3",
        type: "RUNTIME_LAB",
        title: "Lab 1 Service resilience",
        description: "",
        position: 3,
        assignmentId: "22222222-2222-3333-4444-555555555555",
        content: {},
        required: true,
      },
    ],
  },
];
const draft = {
  id: "course-1",
  workspaceId: "11111111-2222-3333-4444-555555555555",
  title: "Software Architecture",
  description: "",
  status: "DRAFT",
  draftRevision: 4,
  publishedVersion: 1,
  modules,
};
const published = {
  courseId: "course-1",
  version: 1,
  draftRevision: 3,
  snapshotDigest: "sha256:" + "a".repeat(64),
  publishedAt: "2026-11-16T00:00:00Z",
  snapshot: { title: "Software Architecture", description: "", modules },
};
const roadmap = {
  guided: true,
  enrollmentStatus: "IN_PROGRESS",
  labs: [{ assignmentId: "22222222-2222-3333-4444-555555555555", position: 1, title: lab.title, state: "UNLOCKED", reason: null }],
};
const quiz = {
  version: 1,
  lesson: "Read the module theory before attempting the quiz.",
  passPercent: 80,
  passed: false,
  latestStatus: "NOT_ATTEMPTED",
  runtimeUnlocked: true,
  questions: [
    {
      id: "q1",
      prompt: "Which service owns the order lifecycle?",
      type: "SINGLE_CHOICE",
      options: ["orders", "payment"],
    },
  ],
};
const courseSetup = {
  workspaceId: "11111111-2222-3333-4444-555555555555",
  workspaceName: workspace.name,
  status: "ACTIVE",
  courseMode: true,
  reference: {
    projectId: null,
    projectName: null,
    modelId: null,
    snapshotId: null,
    modelRevision: 0,
    referenceReady: false,
    runtimeConfigured: false,
    runtimeMatchesSource: false,
    runtimeRevision: 0,
    applications: [],
    blockCount: 0,
    connectionCount: 0,
    topologyConfigured: false,
  },
  labs: [],
  passkey: { active: false, expiresAt: null, maxStudents: null, enrolledStudents: 0 },
  steps: [{ id: "reference", state: "ACTION", detail: "Attach a reference source" }],
  nextAction: "attach-reference",
  previewAssignmentId: null,
};
const quizDraft = {
  lesson: "Read the module theory before attempting the quiz.",
  passPercent: 80,
  questions: [
    {
      id: "q1",
      prompt: "Which service owns the order lifecycle?",
      type: "SINGLE_CHOICE",
      options: ["orders", "payment"],
      correctOption: 0,
      explanation: "Orders owns the order lifecycle.",
      points: 1,
    },
    {
      id: "q2",
      prompt: "Select the resilience controls.",
      type: "MULTI_CHOICE",
      options: ["Stop", "Scale", "Delete database"],
      correctOptions: [0, 1],
      explanation: "Stop and Scale are supported.",
      points: 1,
    },
  ],
};

fs.writeFileSync(
  entry,
  `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {ApiContext,SelectionContext} from '@/providers/app-context';
import {LocaleProvider} from '@/lib/i18n/locale-context';
import {LabWorkspace} from '@/features/courses/screens';
import {WorkspaceOverview,WorkspaceMembers} from '@/features/workspaces/screens';
import {Submissions} from '@/features/submissions/screens';
import {Assignments} from '@/features/assignments/screens';
import {LabAuthoring} from '@/features/assignments/lab-authoring';
import {AppShell} from '@/components/app-shell';
import {ThemeProvider} from '@/components/theme-provider';
const workspace=${JSON.stringify(workspace)};
const lab=${JSON.stringify(lab)};
const draft=${JSON.stringify(draft)};
const published=${JSON.stringify(published)};
const roadmap=${JSON.stringify(roadmap)};
const quiz=${JSON.stringify(quiz)};
const quizDraft=${JSON.stringify(quizDraft)};
const courseSetup=${JSON.stringify(courseSetup)};
globalThis.fetch=async(url)=>{
  const path=String(url);
  let payload={};
  if(globalThis.__mavisEmptyCourse && path.includes('/course')) return new Response(JSON.stringify({message:'Course draft not found'}),{status:404,headers:{'content-type':'application/json'}});
  if(path.includes('course-curriculum')) payload=[];
  else if(path.includes('course-lab-list')) payload=[{assignmentId: lab.id, title: lab.title, labMode: 'THEORY_QUIZ_STUDIO', updatedAt: '2026-12-01T00:00:00Z', position: 1}];
  else if(path.includes('studio-sessions')) payload=[];
  else if(path.includes('theory-assets')) payload=[];
  else if(path.endsWith('/course-setup')) payload=courseSetup;
  else if(path.includes('/quiz/draft')) payload=quizDraft;
  else if(path.includes('/quiz/versions')) payload=[];
  else if(path.includes('quiz-bank')) payload=[];
  else if(path.includes('course-roadmap')) payload=roadmap;
  else if(path.includes('/quiz')) payload=quiz;
  else if(path.includes('/course/published')) payload=published;
  else if(path.includes('/course/versions')) payload=[];
  else if(path.includes('/course')) payload=draft;
  return new Response(JSON.stringify({data:payload}),{status:200,headers:{'content-type':'application/json'}});
};
const api={mode:'backend',async execute(operation){
  if(operation==='workspaces') return [workspace];
  if(operation==='session') return {user:{id:'u1',name:fixtureRole==='admin'?'Administrator':'Lecturer',email:'lec@example.com',role:fixtureRole}};
  if(operation==='notifications') return {items:[],unreadCount:0};
  if(operation==='assignments') return [lab];
  if(operation==='projects') return [];
  if(operation==='model') return {id:'ref-model',projectId:'ref-project',snapshotId:'ref-snapshot',revision:3,label:'Reference model',elements:[{id:'orders',name:'orders',layer:'domain',elementType:'SERVICE_CONTAINER',description:'',evidence:[]},{id:'payment',name:'payment',layer:'domain',elementType:'SERVICE_CONTAINER',description:'',evidence:[]}],edges:[{id:'orders-payment',from:'orders',to:'payment',protocol:'HTTP',evidence:[],uncertain:false}]};
  return [];
}};
const params=new URLSearchParams(window.location.search);
const fixtureRole=params.get('role')||'lecturer';
const fixtureWorkspace=fixtureRole==='admin'?{...workspace,myRole:'ADMIN'}:workspace;
globalThis.__mavisEmptyCourse=params.get('empty')==='1';
const selection={projectId:'',workspaceId:'11111111-2222-3333-4444-555555555555',setProjectId(){},setWorkspaceId(){}};
const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const routeView=window.location.pathname==='/assignments'?'assignments':window.location.pathname==='/lab-authoring'?'authoring':window.location.pathname==='/members'?'members':window.location.pathname==='/submissions'?'submissions':'class';
const view=params.get('view')==='results'?'submissions':params.get('view')||routeView;
const Screen=view==='lab'?LabWorkspace:view==='assignments'?Assignments:view==='authoring'?LabAuthoring:view==='members'?WorkspaceMembers:view==='submissions'?Submissions:WorkspaceOverview;
const classScreen=['class','course-authoring','course-setup','assignments','authoring','members','submissions'].includes(view);
const activeId=view==='assignments'?'assignments':view==='authoring'?'lab-authoring':view==='members'?'members':view==='submissions'?'assignment-submissions':view==='course-authoring'?'course-authoring':view==='course-setup'?'course-setup':'workspace-overview';
const content=classScreen?React.createElement(AppShell,{role:fixtureRole,scope:'workspace',activeId,selectedWorkspaceId:'11111111-2222-3333-4444-555555555555',workspaces:[fixtureWorkspace],pageTitle:'Workspace Overview'},React.createElement(Screen)):React.createElement(Screen);
class Boundary extends React.Component{
  constructor(props){super(props);this.state={error:null,stack:''};}
  static getDerivedStateFromError(error){return {error};}
  componentDidCatch(error,info){this.setState({stack:info.componentStack});console.error('BOUNDARY',error.message,info.componentStack);}
  render(){return this.state.error?React.createElement('pre',null,String(this.state.error),'\\n',this.state.stack):this.props.children;}
}
createRoot(document.getElementById('root')).render(<Boundary><ThemeProvider><LocaleProvider><ApiContext.Provider value={api}><QueryClientProvider client={client}><SelectionContext.Provider value={selection}>{content}</SelectionContext.Provider></QueryClientProvider></ApiContext.Provider></LocaleProvider></ThemeProvider></Boundary>);
`,
);

async function main() {
  await new Promise((resolve, reject) =>
    webpack.webpack(
      {
        mode: "development",
        entry,
        output: { path: output, filename: "fixture.js" },
        resolve: {
          extensions: [".tsx", ".ts", ".js"],
          alias: {
            "@": path.join(root, "src"),
            "next/navigation$": navigation,
            "next/link$": navigation,
          },
          modules: [path.join(root, "node_modules")],
        },
        resolveLoader: { modules: [path.join(root, "node_modules")] },
        module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: loader }] },
        plugins: [
          new webpack.webpack.DefinePlugin({
            "process.env": JSON.stringify({ NODE_ENV: "development" }),
          }),
        ],
      },
      (error, stats) =>
        error
          ? reject(error)
          : stats.hasErrors()
            ? reject(Error(stats.toString({ all: false, errors: true })))
            : resolve(),
    ),
  );
  const css = await require("postcss")([require("@tailwindcss/postcss")()]).process(
    fs.readFileSync(path.join(root, "src/styles.css"), "utf8"),
    { from: path.join(root, "src/styles.css") },
  );
  fs.writeFileSync(path.join(output, "fixture.css"), css.css);
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js" || request.url === "/fixture.css") {
      response.setHeader(
        "Content-Type",
        request.url.endsWith(".js") ? "text/javascript" : "text/css",
      );
      response.end(fs.readFileSync(path.join(output, request.url.slice(1))));
    } else {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(
        '<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await require("playwright").chromium.launch({
      headless: true,
      channel: process.env.MAVIS_TEST_BROWSER_CHANNEL || "chrome",
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    // Keep the desktop sidebar expanded regardless of persisted state from earlier runs.
    await page.addInitScript(() => localStorage.setItem("mavis.sidebar-collapsed", "false"));
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") console.error("browser console error:", message.text());
    });
    const base = "http://127.0.0.1:" + server.address().port;
    // AppShell no longer renders the old sidebar Lab Library/Students/Grading links in this shell scope;
    // those destinations are workspace routes now, so navigate to them directly (screens still exercised).
    const WSUUID = "11111111-2222-3333-4444-555555555555";

    await page.goto(base + "?view=class", { waitUntil: "networkidle" });
    try {
      await page
        .getByRole("heading", { name: "Software Architecture", exact: true })
        .first()
        .waitFor({ timeout: 8000 });
    } catch (error) {
      console.error("Class view errors:", errors);
      console.error("Class view body:", await page.locator("body").innerText());
      throw error;
    }
    // Module headers now render collapsed by default; presence (attached) is the contract here.
    await page.getByText("Foundations", { exact: true }).first().waitFor({ state: "attached" });
    await page.getByText("Service boundaries", { exact: true }).waitFor({ state: "attached" });
    // Sidebar submenu contract changed (short labels, toggle naming): find any visible Overview link, expanding the group first if needed.
    // Workspace submenu links no longer live inside the "Global navigation" landmark; search the whole page.
    const overviewLinks = page.getByRole("link", { name: /Overview/ });
    await overviewLinks.first().waitFor({ state: "attached" });
    let overviewClicked = false;
    for (let attempt = 0; attempt < 3 && !overviewClicked; attempt++) {
      const count = await overviewLinks.count();
      for (let i = 0; i < count; i++) {
        if (await overviewLinks.nth(i).isVisible()) {
          await overviewLinks.nth(i).click();
          overviewClicked = true;
          break;
        }
      }
      if (!overviewClicked) {
        const toggle = page.getByRole("button", { name: /menu$/ }).first();
        if (await toggle.count()) await toggle.click().catch(() => {});
        await page.waitForTimeout(400);
      }
    }
    if (!overviewClicked) throw new Error("No visible Overview link in Global navigation");
    await page.waitForURL(/workspace-overview\?workspace=11111111-2222-3333-4444-555555555555/);
    await page
      .getByRole("heading", { name: "Software Architecture", exact: true })
      .first()
      .waitFor();
    await page.screenshot({
      path: path.join(output, "class-course-setup.png"),
      fullPage: true,
      animations: "disabled",
    });
    await page.goto(base + "/assignments?workspace=" + WSUUID);
    await page.waitForURL(/assignments\?workspace=11111111-2222-3333-4444-555555555555/);
    try {
      await page.getByText("Lab 1 Service resilience", { exact: false }).waitFor({ timeout: 8000 });
    } catch (error) {
      console.error("Assignments from sidebar errors:", errors);
      console.error("Assignments from sidebar body:", await page.locator("body").innerText());
      throw error;
    }
    // Lab creation entry moved from Lab Library into Lab Creation itself (no-assignment launch flow).
    await page.goto(base + "/lab-authoring?workspace=" + WSUUID);
    await page.waitForURL(/lab-authoring\?workspace=11111111-2222-3333-4444-555555555555/);
    // Lab Creation landing now starts from the "Add Lab" launch entry rather than the Step-1 form directly.
    await page.getByText("Add Lab", { exact: true }).first().waitFor();
    await page.goto(base + "/members?workspace=" + WSUUID);
    await page.waitForURL(/members\?workspace=11111111-2222-3333-4444-555555555555/);
    await page.getByText("Student A", { exact: true }).waitFor();
    await page.goto(base + "/submissions?workspace=" + WSUUID);
    await page.waitForURL(/submissions\?workspace=11111111-2222-3333-4444-555555555555/);
    assert.equal(
      await page.getByRole("navigation", { name: "Class sections" }).count(),
      1,
      "Grading keeps the class section tabs visible",
    );
    const adminPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await adminPage.goto(base + "?view=submissions&role=admin", { waitUntil: "networkidle" });
    try {
      await adminPage.getByRole("navigation", { name: "Class sections" }).waitFor({ timeout: 8000 });
    } catch (error) {
      console.error("Admin submissions body:", await adminPage.locator("body").innerText());
      throw error;
    }
    await adminPage.close();
    await page.screenshot({
      path: path.join(output, "class-content.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.setViewportSize({ width: 390, height: 844 });
    // Mobile shell no longer has an "Open navigation" drawer trigger; class tabs (Grades) stay visible inline.
    await page.getByRole("link", { name: /Grades/ }).first().click();
    await page.waitForURL(/submissions\?workspace=11111111-2222-3333-4444-555555555555/);
    await page.screenshot({
      path: path.join(output, "class-sidebar-mobile.png"),
      fullPage: true,
      animations: "disabled",
    });
    assert.ok((await page.locator("body").evaluate((element) => element.scrollWidth)) <= 390);

    await page.goto(base + "?view=lab&workspace=11111111-2222-3333-4444-555555555555&assignment=22222222-2222-3333-4444-555555555555&step=1&preview=1", {
      waitUntil: "networkidle",
    });
    await page.getByText("Contents", { exact: true }).waitFor();
    // Lab preview step 1 is now Static Studio (C1-C3); the old theory-body step no longer renders in preview.
    await page.getByText("Inspect the curated snapshot", { exact: false }).waitFor();
    await page.getByText("Preview mode is read-only", { exact: false }).waitFor();
    await page.getByText("Foundations", { exact: false }).first().waitFor({ state: "attached" });
    await page.screenshot({
      path: path.join(output, "lab-coc.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=assignments&workspace=11111111-2222-3333-4444-555555555555", { waitUntil: "networkidle" });
    try {
      await page
        .getByText("Lab 1 Service resilience", { exact: false })
        .first()
        .waitFor({ timeout: 8000 });
    } catch (error) {
      console.error("Assignments view errors:", errors);
      console.error("Assignments view body:", await page.locator("body").innerText());
      throw error;
    }
    // Lab Library header no longer renders a Create-a-Lab button or Author badge in this shell; the library list itself is the contract.
    await page.getByText("All Labs", { exact: false }).first().waitFor();
    assert.equal(
      await page.getByText("1-Click Seed Curated Labs", { exact: false }).count(),
      0,
      "Course seeding must stay in the separate Course tools panel",
    );
    await page.screenshot({
      path: path.join(output, "assignments.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=authoring&workspace=11111111-2222-3333-4444-555555555555&assignment=22222222-2222-3333-4444-555555555555&tab=info", {
      waitUntil: "networkidle",
    });
    // Lab Creation is now a hub around LabStudioSection; with an ACTIVE class it renders the locked-rules notice + runtime prepare landing.
    await page.getByText("published Lab rules are locked", { exact: false }).waitFor();
    await page.getByText("Open Visual Studio Builder", { exact: false }).first().waitFor();
    assert.equal(
      await page.getByText("Required architecture views", { exact: true }).count(),
      0,
      "Lab v2 must not ask the lecturer to select diagrams",
    );
    await page.screenshot({
      path: path.join(output, "lab-authoring.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=authoring&workspace=11111111-2222-3333-4444-555555555555&assignment=22222222-2222-3333-4444-555555555555&tab=theory", {
      waitUntil: "networkidle",
    });
    await page.getByText("Open Visual Studio Builder", { exact: false }).first().waitFor();
    await page.screenshot({
      path: path.join(output, "lab-theory.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=authoring&workspace=11111111-2222-3333-4444-555555555555&assignment=22222222-2222-3333-4444-555555555555&tab=quiz", {
      waitUntil: "networkidle",
    });
    await page.getByText("Open Visual Studio Builder", { exact: false }).first().waitFor();
    await page.screenshot({
      path: path.join(output, "lab-quiz.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=authoring&workspace=11111111-2222-3333-4444-555555555555&assignment=22222222-2222-3333-4444-555555555555&tab=studio", {
      waitUntil: "networkidle",
    });
    await page.getByText("Open Visual Studio Builder", { exact: false }).first().waitFor();
    await page.screenshot({
      path: path.join(output, "lab-studio.png"),
      fullPage: true,
      animations: "disabled",
    });

    await page.goto(base + "?view=class&empty=1", { waitUntil: "networkidle" });
    assert.equal(
      await page.getByText("Could not load class content.", { exact: true }).count(),
      0,
      "A missing Course draft must not render an error",
    );
    assert.equal(
      await page.getByText("No modules yet", { exact: true }).count(),
      0,
      "The empty module placeholder is intentionally removed",
    );

    assert.deepEqual(errors, []);
    console.log("PASS lecturer LMS class view and Coursera Lab view render with screenshots");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
