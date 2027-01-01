import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright";

const desktop = resolve("apps/desktop");
const require = createRequire(join(desktop, "package.json"));
const profile = await mkdtemp(join(tmpdir(), "coco-dev-test-"));
const data = join(profile, "data");
const appDir = join(profile, "apps", "desktop");
const source = join(profile, "packages", "plugin-demo");
const manifest = {
  name: "test.hotreload",
  version: "1.0.0",
  title: "Demo",
  description: "Development fixture",
  capabilities: { server: "./server.js", web: "./web.js", contract: "./contract.js" },
};
const save = (path, text) => writeFile(join(source, path), text);
let app;
let vite;
try {
  // Resolve the dev catalog relative to a temporary desktop copy, never the user's working tree.
  await mkdir(appDir, { recursive: true });
  await cp(join(desktop, "package.json"), join(appDir, "package.json"));
  await cp(join(desktop, "dist-electron"), join(appDir, "dist-electron"), { recursive: true });
  await symlink(join(desktop, "node_modules"), join(appDir, "node_modules"), "junction");
  await mkdir(join(source, "server"), { recursive: true });
  await mkdir(join(source, "web"));
  await save("plugin.json", JSON.stringify(manifest));
  await save("contract.js", 'export const shared = "c1";');
  await save("web/label.js", 'export const label = "w1";');
  await save("server/value.js", 'export const value = "s1";');
  await save(
    "web.js",
    `
 import {label} from "./web/label.js";
 import {shared} from "./contract.js";
 let previousClose;
 export default {name:"test.hotreload",version:"1.0.0",declare(builder,{React,invokeOperation}) {
   for (const id of ["dialog", "panel", "workspace"]) {
     builder.appView({id, title: id, ...(id === "dialog" ? {description: "按日期查看日程。"} : {presentation: id}), parameters: {day: "date"}}, ({params,close}) =>
       React.createElement("div",null,
         React.createElement("button",{onClick: close},label + ":" + id + ":" + params.day),
         React.createElement("button",{onClick: ()=>{previousClose=close}},"保留关闭回调"),
         React.createElement("button",{onClick: ()=>previousClose()},"调用旧回调"),
         React.createElement("input",{"aria-label":"插件草稿"})
       )
     );
   }
   builder.settingsCard(function Demo(){
     const [reply,setReply]=React.useState("");
     React.useEffect(()=>{invokeOperation("test.hotreload.read",{}).then(res=>setReply(res.data))},[]);
     return React.createElement("div",null,[label,shared,reply].join(":"));
   });
 }};`,
  );
  await save(
    "server.js",
    `
 import {value} from "./server/value.js";
 import {shared} from "./contract.js";
 export default {name:"test.hotreload",version:"1.0.0",declare(builder){
   builder.operation({operationId:"test.hotreload.read",description:"read",system:"test.hotreload",
     declaredRiskLevel:"read",hasWrites:false,inputSchema:{safeParse:data=>({success:true,data})},
     execute: async()=>({outcome:"confirmed",data:value+":"+shared})});
 }};`,
  );
  const { createServer } = require("vite");
  // Model a Vite dependency URL whose imports change after re-optimization.
  let dependencyVersion = 1;
  vite = await createServer({
    root: desktop,
    plugins: [
      {
        name: "coco-test-dependency-cache",
        configureServer(server) {
          server.middlewares.use("/cache-probe.js", (_req, res) => {
            res.setHeader("Cache-Control", "max-age=31536000, immutable");
            res.setHeader("Content-Type", "text/javascript");
            res.end(`export default ${dependencyVersion}`);
          });
        },
      },
    ],
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  });
  await vite.listen();
  const env = {
    ...process.env,
    COCO_TEST_PROFILE: profile,
    DATA_DIR: data,
    DEEPSEEK_API_KEY: "",
    COCO_DEV_PORT: String(vite.httpServer.address().port),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const { seedAppViewSession, viewCard } = await import(
    "../packages/runtime/tests/fixtures/app-view-session.mjs"
  );
  const presentations = ["dialog", "panel", "workspace"];
  const base = "coco://ui/plugins/test.hotreload";
  await seedAppViewSession(data, [
    ...presentations.flatMap((id) => {
      const uri = `${base}/${id}?day=2024-02-29`;
      return [`[Demo](${uri})`, viewCard(uri)];
    }),
    `[错误日期](${base}/panel?day=2025-02-29)`,
    viewCard(`${base}/panel?day=2024-02-29&day=2024-03-01`),
  ]);
  app = await electron.launch({
    executablePath: require("electron"),
    args: [appDir, `--user-data-dir=${profile}`],
    env,
    timeout: 20000,
  });
  let warnings = "";
  app.process().stderr.on("data", (chunk) => {
    warnings = (warnings + String(chunk)).slice(-1000);
  });
  const page = await app.firstWindow({ timeout: 15000 });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const pid = () =>
    app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.name === "Coco Runtime")?.pid);
  const runtimePid = await pid();
  assert(runtimePid);
  page.setDefaultTimeout(12000);
  const panel = page.locator('div[aria-label="设置"]');
  const see = async (label) => {
    await panel.getByText(label, { exact: true }).waitFor();
  };
  try {
    const settings = page.locator('button[aria-label="设置"]').first();
    await settings.waitFor();
    const readDependency = () => page.evaluate(async () => (await fetch("/cache-probe.js")).text());
    assert.equal(await readDependency(), "export default 1");
    dependencyVersion = 2;
    assert.equal(
      await readDependency(),
      "export default 2",
      "Stale Vite dependency in Chromium's HTTP cache",
    );
    await settings.click();
    const click = (name) => panel.getByRole("button", { name, exact: true }).click();
    await click("扩展");
    const toggle = panel.getByRole("switch", { name: "Demo" });
    await toggle.click();
    await panel.locator('[role="switch"][aria-checked="true"]').waitFor();
    await click("移除 Demo");
    const confirmRemove = panel.getByRole("button", { name: "确认移除" });
    await confirmRemove.waitFor();
    await click("取消");
    await confirmRemove.waitFor({ state: "hidden" });
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await toggle.click();
    await panel.locator('[role="switch"][aria-checked="false"]').waitFor();
    const disabled = JSON.parse(await readFile(join(data, "plugins.lock.json"), "utf8"));
    assert.equal(disabled.plugins[0].enabled, false);
    await toggle.click();
    await click("展开配置");
    await see("w1:c1:s1:c1");
    const initial = await readFile(join(data, "plugins.lock.json"), "utf8");
    await page.evaluate(() => {
      window.samePage = true;
    });
    await save("web/label.js", 'export const label = "w2";');
    await see("w2:c1:s1:c1");
    await save("server/value.js", 'export const value = "s2";');
    await see("w2:c1:s2:c1");
    await save("contract.js", 'export const shared = "c2";');
    await see("w2:c2:s2:c2");
    await save("plugin.json", JSON.stringify({ ...manifest, title: "Updated demo" }));
    await see("Updated demo");
    await save("web/label.js", "export const label = ;");
    const warning = panel.getByRole("button", { name: "Updated demo 加载异常" });
    await warning.hover();
    await page.getByRole("tooltip").filter({ hasText: "界面加载失败" }).waitFor();
    await see("w2:c2:s2:c2");
    await save("web/label.js", 'export const label = "restored";');
    await see("restored:c2:s2:c2");
    await warning.waitFor({ state: "detached" });

    // The same toolbar must fit with or without a vertical scrollbar.
    await click("生成式 UI");
    const openFilter = () => panel.getByRole("button", { name: /^筛选/ }).click();
    await openFilter();
    const builtins = panel.getByRole("button", { name: "基础组件", exact: true });
    assert.equal(await builtins.getAttribute("aria-pressed"), "false");
    await builtins.click();
    assert.equal(await builtins.getAttribute("aria-pressed"), "true");
    await panel.getByRole("button", { name: /^内置基础组件/ }).click();
    await openFilter();
    const toolbarBounds = () =>
      panel
        .locator("h2, input[placeholder], fieldset[aria-label='分组方式'] button")
        .evaluateAll((elements) =>
          elements.map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
    const bounds = await toolbarBounds();
    await click("按功能组");
    assert.deepEqual(await toolbarBounds(), bounds);
    await click("按插件");
    assert.deepEqual(await toolbarBounds(), bounds);
    await click("关闭设置");
    await panel.waitFor({ state: "hidden" });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const entry = (id, index = 0) => button(`打开${id}`).nth(index);
    const closeButton = button("关闭插件界面");
    const composer = page.locator("textarea").first();
    const draft = "插件导航期间保留";
    const unavailable = button("此入口不可用");
    const checkUnavailable = async (count) => {
      await unavailable.nth(count - 1).waitFor();
      assert.equal(await unavailable.count(), count);
      assert(await unavailable.evaluateAll((items) => items.every((item) => item.disabled)));
    };
    await entry("workspace", 1).waitFor();
    await checkUnavailable(3); // missing plugin, bad date, duplicate key
    assert.equal(await closeButton.count(), 0);
    await composer.fill(draft);
    for (const id of presentations) {
      assert.equal(await button(`打开${id}`).count(), 2);
      const host = page.getByRole(
        { dialog: "dialog", panel: "complementary", workspace: "region" }[id],
        { name: id, exact: true },
      );
      for (const index of [0, 1]) {
        const trigger = entry(id, index);
        const width = await trigger.evaluate((el) => el.closest("main").clientWidth);
        await trigger.click();
        const content = host.getByRole("button", { name: `restored:${id}:2024-02-29` });
        await content.waitFor();
        assert.equal(await closeButton.count(), 1);
        if (id === "dialog") {
          assert(
            await host.evaluate(
              (el) => el.matches(":modal") && el.contains(document.activeElement),
            ),
          );
          assert.equal(
            await page
              .locator("main")
              .first()
              .evaluate((el) => el.clientWidth),
            width,
            "Modal resized transcript",
          );
        }
        assert.equal(await composer.isVisible(), id !== "workspace");
        if (index === 1) await closeButton.click();
        else if (id === "dialog") await page.keyboard.press("Escape");
        else await content.click();
        await host.waitFor({ state: "detached" });
        assert.equal(await composer.inputValue(), draft);
        assert(
          await trigger.evaluate((el) => document.activeElement === el),
          `Lost focus on ${id} entry ${index}`,
        );
      }
    }
    console.log("Plugin app views passed: Markdown and OpenUI × dialog, panel, workspace.");

    await entry("panel").click();
    const field = page.getByRole("textbox", { name: "插件草稿" });
    await field.fill("local");
    await button("保留关闭回调").click();
    await entry("panel", 1).dblclick();
    assert.equal(await closeButton.count(), 1);
    assert.equal(await field.inputValue(), "local", "Repeated open remounted the component");
    await closeButton.click();
    await entry("panel").click();
    await field.fill("new instance");
    await button("调用旧回调").click();
    assert.equal(await field.inputValue(), "new instance", "A late close dismissed a new view");

    await button("新对话").click();
    await closeButton.waitFor({ state: "detached" });
    await entry("panel").waitFor({ state: "hidden" });
    assert.equal(await composer.inputValue(), "");
    await button("导航测试会话").click();
    await entry("panel").waitFor();
    assert.equal(await closeButton.count(), 0, "Session change restored a stale view");
    assert.equal(await composer.inputValue(), draft);

    await entry("panel").click();
    await button("restored:panel:2024-02-29").waitFor();
    await save("web/label.js", 'export const label = "new";');
    await closeButton.waitFor({ state: "detached" });
    await entry("panel", 1).click();
    await button("new:panel:2024-02-29").click();
    assert.equal(await readFile(join(data, "plugins.lock.json"), "utf8"), initial);
    console.log("Repeated open, late close, session switch and hot replacement passed.");

    const openExtensions = async () => {
      await settings.click();
      await click("扩展");
    };
    const updatedToggle = panel.getByRole("switch", { name: "Updated demo" });
    await entry("panel").click();
    await openExtensions();
    await updatedToggle.click();
    await panel.locator('[role="switch"][aria-checked="false"]').waitFor();
    await click("关闭设置");
    await checkUnavailable(9);
    assert.equal(await closeButton.count(), 0);
    await openExtensions();
    await updatedToggle.click();
    await panel.locator('[role="switch"][aria-checked="true"]').waitFor();
    await click("关闭设置");
    await entry("workspace", 1).waitFor();
    assert.equal(await closeButton.count(), 0);
    await entry("panel").click();
    await button("new:panel:2024-02-29").waitFor();
    await openExtensions();
    await click("移除 Updated demo");
    await confirmRemove.click();
    await panel.getByTitle("安装并启用", { exact: true }).waitFor();
    assert.equal(await updatedToggle.getAttribute("aria-checked"), "false");
    assert.equal(await button("移除 Updated demo").count(), 0);
    await click("关闭设置");
    await checkUnavailable(9);
    assert.equal(await closeButton.count(), 0);
    assert.equal(await composer.inputValue(), draft);
    console.log("Open view invalidation passed: disable, re-enable and removal.");
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.samePage), true);
    assert.equal(await pid(), runtimePid);
    console.log("Desktop development reload passed.");
  } catch (e) {
    console.error(warnings, errors, (await page.locator("body").innerText()).slice(-620));
    throw e;
  }
} finally {
  if (app) await app.close();
  if (vite) await vite.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
