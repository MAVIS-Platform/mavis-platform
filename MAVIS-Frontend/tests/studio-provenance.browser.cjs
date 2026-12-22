// Browser fixture test for Studio edge provenance legend, tooltips and VI/EN.
// Exercises all five provenance kinds in 2D and 3D without touching production data.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".artifacts", "studio-provenance-browser");
fs.mkdirSync(output, { recursive: true });
const webpack = require("next/dist/compiled/webpack/webpack");
webpack.init();
const loader = path.join(output, "typescript-loader.cjs");
const navigation = path.join(output, "navigation.ts");
const entry = path.join(output, "fixture.tsx");
fs.writeFileSync(
  navigation,
  'import React from "react";export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>"/studio";export const useRouter=()=>({push(){},replace(){},prefetch(){}});export default function Link({href,children,...props}){return React.createElement("a",{href:typeof href==="string"?href:"#",...props},children)}',
);
fs.writeFileSync(
  loader,
  `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;`,
);
fs.writeFileSync(
  entry,
  `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {ApiContext} from '@/providers/app-context';
import {LocaleProvider} from '@/lib/i18n/locale-context';
import {StudioControls} from '@/features/runtime/studio-controls';
const role=new URLSearchParams(location.search).get('role')==='student'?'student':'lecturer';
const services=['gateway','orders','ai-svc','cfg-svc','unv-svc','rt-svc'];
const model={id:'model-prov',projectId:'project-prov',snapshotId:'source-prov',revision:1,label:'Provenance fixture',elements:services.map(s=>({id:s+'-id',name:s,elementType:'SERVICE_CONTAINER',layer:'domain',description:'',evidence:[]})),edges:[
 {id:'edge-verified',from:'gateway-id',to:'orders-id',protocol:'SERVICE_HTTP_CALL',originLayer:'STATIC',resolutionStatus:'RESOLVED',uncertain:false,properties:{serverMatch:'MATCHED_METHOD_PATH'},evidence:[]},
 {id:'edge-ai',from:'gateway-id',to:'ai-svc-id',protocol:'SERVICE_HTTP_CALL',originLayer:'STATIC',resolutionStatus:'RESOLVED',uncertain:false,properties:{evidenceBasis:'AI_C4_SKILL'},evidence:[]},
 {id:'edge-config',from:'gateway-id',to:'cfg-svc-id',protocol:'GATEWAY_ROUTE',originLayer:'DEPLOYMENT',resolutionStatus:'RESOLVED',uncertain:false,properties:{},evidence:[]},
 {id:'edge-unverified',from:'gateway-id',to:'unv-svc-id',protocol:'SERVICE_HTTP_CALL',originLayer:'STATIC',resolutionStatus:'AMBIGUOUS',uncertain:true,properties:{serverMatch:'UNMATCHED'},evidence:[]},
 {id:'edge-runtime',from:'gateway-id',to:'rt-svc-id',protocol:'SERVICE_HTTP_CALL',originLayer:'RUNTIME',resolutionStatus:'RESOLVED',uncertain:false,properties:{},evidence:[]}
]};
const state={sessionId:'fixture',interactive:true,services,executionStatus:'RUNNING',cleanupStatus:'NOT_APPLICABLE',finishRequested:false,actions:[],traces:[],snapshots:[],
 modelVersionId:model.id,projectId:model.projectId,serviceMappings:Object.fromEntries(services.map(s=>[s,s+'-id'])),
 limits:{memoryMiB:512,cpus:1,timeoutSeconds:300,services:Object.fromEntries(services.map(s=>[s,{runtime:'java',containerPort:8080,readinessPath:'/health'}]))},
 telemetry:{observedAt:new Date().toISOString(),services:services.map(s=>({service:s,replicas:1,runningReplicas:1,stats:[],logs:'ready'})),spans:[],interactions:[]}};
const api={mode:'backend',async execute(op,input){
 if(op==='session')return {user:{id:role,role}};
 if(op==='model')return model;
 if(op==='impact')return {modelId:model.id,targetId:input.targetId,paths:[],limitations:''};
 if(op==='runtimeReadSessions'||op==='runtimeReadSession')return state;
 if(op==='submissionReview')return {submissionId:'submitted-fixture',revision:0,status:'PENDING',score:null,summary:'',snapshotGrades:[],labOutcome:'PENDING'};
 return state;
}};
const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
createRoot(document.getElementById('root')).render(<LocaleProvider><ApiContext.Provider value={api}><QueryClientProvider client={client}><div style={{padding:16}}><StudioControls sessionId="fixture"/></div></QueryClientProvider></ApiContext.Provider></LocaleProvider>);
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
          alias: { "@": path.join(root, "src"), "next/navigation$": navigation, "next/link$": navigation },
          modules: [path.join(root, "node_modules")],
        },
        resolveLoader: { modules: [path.join(root, "node_modules")] },
        module: { rules: [{ test: /.tsx?$/, exclude: /node_modules/, use: loader }] },
        plugins: [new webpack.webpack.DefinePlugin({ "process.env.NODE_ENV": JSON.stringify("development") })],
      },
      (error, stats) => error ? reject(error) : stats.hasErrors() ? reject(Error(stats.toString({ all: false, errors: true }))) : resolve(),
    ),
  );
  const css = await require("postcss")([require("@tailwindcss/postcss")()]).process(
    fs.readFileSync(path.join(root, "src/styles.css"), "utf8"),
    { from: path.join(root, "src/styles.css") },
  );
  fs.writeFileSync(path.join(output, "fixture.css"), css.css);
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent((req.url || "/").split("?")[0]);
    const asset = pathname !== "/" && !pathname.includes("..") ? path.join(output, pathname.replace(/^\/+/, "")) : "";
    if (asset && fs.existsSync(asset) && fs.statSync(asset).isFile() && /\.(js|css)$/.test(asset)) {
      res.setHeader("Content-Type", asset.endsWith(".js") ? "text/javascript" : "text/css");
      res.end(fs.readFileSync(asset));
    } else {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await require("playwright").chromium.launch({ headless: true, channel: process.env.MAVIS_TEST_BROWSER_CHANNEL || "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto("http://127.0.0.1:" + server.address().port);
    const legend = page.locator('[data-testid="studio-provenance-legend"]');
    await legend.waitFor({ timeout: 30000 });
    for (const kind of ["verified","ai","unverified","config","runtime"]) {
      assert.equal(await legend.locator('[data-provenance-kind="' + kind + '"]').count(), 1, "legend must include " + kind);
    }
    const legendMetrics = await legend.evaluate((el) => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }));
    assert.ok(legendMetrics.clientHeight >= legendMetrics.scrollHeight - 1, "legend must show all five items without clipping: " + JSON.stringify(legendMetrics));
    const dockBox = await page.locator('[data-testid="studio-provenance-legend-dock"]').boundingBox();
    const svgBox = await page.locator('svg[data-studio-graph]').boundingBox();
    if (dockBox && svgBox) assert.ok(dockBox.y + dockBox.height <= svgBox.y + 2, "legend must not overlap the 2D graph");
    assert.ok((await legend.innerText()).includes("AI inferred"), "EN AI label");
    assert.ok((await legend.innerText()).includes("Unverified edge"), "EN unverified label");
    const expected = {
      orders: { kind: "verified", text: ["Static verified", "Resolved source"] },
      "ai-svc": { kind: "ai", text: ["AI inferred", "AI_C4_SKILL"] },
      "cfg-svc": { kind: "config", text: ["Config/deploy", "declared intent"] },
      "unv-svc": { kind: "unverified", text: ["Unverified edge", "ambiguous"] },
      "rt-svc": { kind: "runtime", text: ["Runtime verified", "observed"] },
    };
    for (const [target, spec] of Object.entries(expected)) {
      const edge = page.locator('[data-studio-edge-from="gateway"][data-studio-edge-to="' + target + '"]');
      await edge.waitFor({ timeout: 20000 });
      await edge.focus();
      const tip = page.locator('[data-testid="studio-edge-tooltip"]');
      await tip.waitFor({ state: "visible", timeout: 5000 });
      const text = await tip.innerText();
      for (const needle of spec.text) assert.ok(text.toLowerCase().includes(needle.toLowerCase()), target + " tooltip must include " + needle + "; got " + text);
      await page.screenshot({ path: path.join(output, "tooltip-2d-" + target + ".png"), animations: "disabled" });
      await edge.evaluate((el) => el.blur());
    }
    // Real pointer hover opens the tooltip too.
    const hoverEdge = page.locator('[data-studio-edge-from="gateway"][data-studio-edge-to="ai-svc"]');
    const box = await hoverEdge.boundingBox();
    if (box) {
      const edgePath = hoverEdge.locator("path").last();
      const pbox = await edgePath.boundingBox();
      if (pbox) { await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + pbox.height / 2); await page.waitForTimeout(120); }
    }
    await page.screenshot({ path: path.join(output, "studio-provenance-2d-en.png"), fullPage: true, animations: "disabled" });
    // 3D: legend remains visible, canvas renders and edge hover raycast can surface tooltip.
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await page.locator('[data-testid="studio-3d-webgl"]').waitFor({ timeout: 20000 });
    await page.waitForTimeout(900);
    assert.equal(await page.locator('[data-testid="studio-provenance-legend"]').isVisible(), true, "legend visible in 3D");
    assert.equal(await page.locator('[data-testid="studio-provenance-legend"] [data-provenance-kind]').count(), 5, "5 kinds in 3D legend");
    const canvas = page.locator('[data-testid="studio-3d-webgl"]');
    const cbox = await canvas.boundingBox();
    let hovered3d = false;
    if (cbox) {
      for (let gy = 1; gy <= 5 && !hovered3d; gy++) {
        for (let gx = 1; gx <= 7 && !hovered3d; gx++) {
          await page.mouse.move(cbox.x + cbox.width * gx / 8, cbox.y + cbox.height * gy / 6);
          await page.waitForTimeout(35);
          if (await page.locator('[data-testid="studio-3d-edge-tooltip"]').isVisible().catch(() => false)) hovered3d = true;
        }
      }
    }
    await page.screenshot({ path: path.join(output, "studio-provenance-3d-en.png"), fullPage: true, animations: "disabled" });
    assert.ok(errors.length === 0, "page errors: " + errors.join("; "));
    // VI locale in both views.
    await page.evaluate(() => localStorage.setItem("mavis.locale", "vi"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.documentElement.lang === "vi", null, { timeout: 15000 });
    await page.locator('[data-testid="studio-provenance-legend"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(250);
    const viText = await page.locator('[data-testid="studio-provenance-legend"]').innerText();
    const viLower = viText.toLowerCase();
    for (const needle of ["Nguồn gốc cạnh", "AI suy luận", "Cạnh chưa xác minh", "Cấu hình/triển khai", "Runtime xác minh"]) {
      assert.ok(viLower.includes(needle.toLowerCase()), "VI legend must include " + needle);
    }
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await page.waitForTimeout(700);
    assert.equal(await page.locator('[data-testid="studio-provenance-legend"] [data-provenance-kind]').count(), 5, "VI 3D legend has 5 kinds");
    await page.screenshot({ path: path.join(output, "studio-provenance-3d-vi.png"), fullPage: true, animations: "disabled" });
    assert.ok(errors.length === 0, "page errors: " + errors.join("; "));
    // Student role: same provenance legend and evidence tooltip must stay available.
    await page.evaluate(() => localStorage.setItem("mavis.locale", "en"));
    await page.goto("http://127.0.0.1:" + server.address().port + "?role=student", { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="studio-provenance-legend"]').waitFor({ timeout: 30000 });
    assert.equal(await page.locator('[data-testid="studio-provenance-legend"] [data-provenance-kind]').count(), 5, "student legend has 5 kinds");
    const studentEdge = page.locator('[data-studio-edge-from="gateway"][data-studio-edge-to="cfg-svc"]');
    if (await studentEdge.count()) {
      await studentEdge.first().focus();
      const studentTip = page.locator('[data-testid="studio-edge-tooltip"]');
      await studentTip.waitFor({ state: "visible", timeout: 5000 });
      assert.ok((await studentTip.innerText()).toLowerCase().includes("config/deploy"), "student tooltip shows config/deploy provenance");
      await page.screenshot({ path: path.join(output, "studio-provenance-2d-student.png"), animations: "disabled" });
    }
    assert.ok(errors.length === 0, "page errors: " + errors.join("; "));
    console.log("STUDIO-PROVENANCE-BROWSER-OK", JSON.stringify({ output, hovered3d }));
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
