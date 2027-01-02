import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";

const desktop = resolve("apps/desktop");
const require = createRequire(join(desktop, "package.json"));
const profile = await mkdtemp(join(tmpdir(), "coco-smoke-"));
const dataDir = join(profile, "data");
const packaged = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const executablePath = packaged ? resolve(packaged) : require("electron");
let app;
try {
  const env = {
    ...process.env,
    COCO_TEST_PROFILE: profile,
    DATA_DIR: dataDir,
    DEEPSEEK_API_KEY: "",
    COCO_DEV_PORT: "",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const name of Object.keys(env)) {
    if (name.startsWith("SHOTGRID_") || name.startsWith("COCO_PLUGIN_")) delete env[name];
  }
  if (process.platform === "win32") {
    // Exercise the actual Electron -> npm shim path with a synthetic local CLI.
    // No system ShotGrid configuration or live service is needed.
    for (const name of Object.keys(env)) {
      if (["APPDATA", "PATH", "NODE_PATH", "NODE_OPTIONS"].includes(name.toUpperCase()))
        delete env[name];
    }
    env.APPDATA = profile;
    env.PATH = join(process.env.SystemRoot, "System32");
    const cli = join(profile, "npm", "node_modules", "shotgrid-cli", "dist");
    await mkdir(cli, { recursive: true });
    const { projectCli } = await import(
      "../packages/plugin-shotgrid/tests/fixtures/project-cli.mjs"
    );
    await writeFile(
      join(cli, "main.js"),
      `const args=process.argv.slice(2);
      const ok=(data,meta={})=>console.log(JSON.stringify({ok:true,data,meta}));
      if(args.join(" ")==="--version --json")ok({name:"shotgrid-cli",contractVersion:1,version:"0.3.2"});
      else if(args.join(" ")==="auth status --json"){
        if(process.env.SHOTGRID_BASE_URL){
          if(process.env.SHOTGRID_SCRIPT_KEY!=="test-only-secret"||process.env.SHOTGRID_SCRIPT_NAME!=="reader")process.exit(3);
          ok({site:process.env.SHOTGRID_BASE_URL,method:"script",verified:true});
        } else ok({smoke:true,isolated:!process.env.DEEPSEEK_API_KEY&&!process.env.COCO_ACCESS_TOKEN});
      }
      else if(process.env.SHOTGRID_BASE_URL==="https://fixture.example" && args.join(" ")==="explain Task -p 101 --editable --limit 100 --offset 0 --json"){
        ok({entity:"Task",fields:[{name:"content",label:"名称",type:"text",required:true},{name:"project",label:"项目",type:"entity",required:true}]});
      }
      else if(process.env.SHOTGRID_BASE_URL==="https://fixture.example" && args.join(" ")==="create -f - -n --no-input --json"){
        const draft=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
        if(draft.entity!=="Task" || draft.data.project?.id!==101 || !draft.data.content)process.exit(2);
        ok({dryRun:true,action:"create",target:{type:"Task"}});
      }
      else if(process.env.SHOTGRID_READ_ONLY==="1" && process.env.SHOTGRID_BASE_URL==="https://fixture.example"){
        const simulate = ${projectCli.toString()};
        console.log(JSON.stringify(simulate(args,args[0]==="find"?require("node:fs").readFileSync(0,"utf8"):undefined,process.env)));
      }
      else if(args[0]==="auth")ok({profiles:[]});
      else if(args[0]==="entities")ok([{name:"Task"}]);
      else if(args[0]==="explain")ok({fields:[]});
      else if(args.join(" ")==="find -f - --json"){
        const query=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
        if(query.entity!=="Task"||query.filters[0]?.[2]?.id!==91||query.limit!==25)process.exit(2);
        const count=query.page===1?25:1;
        ok(Array.from({length:count},(_,i)=>({type:"Task",id:25*(query.page-1)+i+1})),{hasMore:count===25?null:false});
      }else process.exit(2);`,
    );
  }
  const { seedAppViewSession, viewCard } = await import(
    "../packages/runtime/tests/fixtures/app-view-session.mjs"
  );
  const preferences = "coco://ui/settings/preferences";
  const history = Array.from({ length: 36 }, (_, i) => `第 ${i + 1} 段上下文。\n\n`).join("");
  await seedAppViewSession(
    dataDir,
    [
      "在设置 → 扩展 → [MCP 服务](coco://ui/settings/extensions/mcp) 中管理服务器。",
      viewCard("coco://ui/settings/extensions/mcp"),
      "[AI Provider](coco://ui/settings/providers)",
      ...(process.platform === "win32"
        ? [
            "[表格](coco://ui/plugins/studio.shotgrid/workbench?project=101&entity=Task)",
            [
              "```openui",
              'root = Card("新建记录", null, [], null, null, [entry])',
              'entry = ShotGridCreate("Task", 101, {content:"示例新任务"})',
              "```",
            ].join("\n"),
            [
              "```shotgrid-form",
              '{"entity":"Task","projectId":101,"defaults":{"content":"历史候选"}}',
              "```",
            ].join("\n"),
          ]
        : []),
      history,
      `[拒绝写操作](${preferences}?save=1)`,
      viewCard("coco://app/index.html"),
      viewCard(preferences).slice(0, -3), // unfinished OpenUI block from an interrupted turn
    ],
    history,
    true,
  );
  const launch = () =>
    electron.launch({
      executablePath,
      args: [...(packaged ? [] : [desktop]), `--user-data-dir=${profile}`],
      env,
      timeout: 20000,
    });
  app = await launch();
  app.process().stderr.on("data", (data) => console.error(String(data).slice(0, 480)));
  const page = await app.firstWindow({ timeout: 15000 });
  // Electron may resolve macOS /var to /private/var. Compare directory identity
  // without weakening the requirement that this is our isolated test profile.
  const userData = await app.evaluate(({ app }) => app.getPath("userData"));
  assert.equal(await realpath(userData), await realpath(profile));
  const runtimePid = await app.evaluate(
    ({ app }) => app.getAppMetrics().find((metric) => metric.name === "Coco Runtime")?.pid,
  );
  assert(runtimePid, "Missing utility process");
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("404 (Not Found)"))
      errors.push(msg.text().slice(0, 400));
  });
  page.setDefaultTimeout(12000);
  const ready = async () => {
    try {
      await page.locator('[aria-label="设置"]').first().waitFor();
    } catch (err) {
      console.error((await page.locator("body").innerText()).slice(0, 300));
      throw err;
    }
    assert.equal(page.url(), "coco://app/index.html");
    assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  };
  await ready();
  const entries = page.getByRole("button", { name: "打开偏好设置", exact: true });
  const settingsDialog = page.getByRole("dialog", { name: "设置", exact: true });
  await entries.nth(2).waitFor();
  assert.equal(await entries.count(), 3);
  assert(await entries.nth(2).isDisabled(), "Unclosed OpenUI card enabled navigation");
  assert.equal(await settingsDialog.count(), 0);
  const unavailable = page.getByRole("button", { name: "此入口不可用" });
  const unavailableCount = process.platform === "win32" ? 4 : 3;
  await unavailable.nth(unavailableCount - 1).waitFor();
  assert.deepEqual(
    await unavailable.evaluateAll((buttons) => buttons.map((el) => el.disabled)),
    Array(unavailableCount).fill(true),
  );
  assert.equal(await page.locator('a[href^="coco:"]').count(), 0);
  const composer = page.locator("textarea").first();
  await composer.fill("未发送的测试草稿");
  // Measure real layout at an intermediate scroll position, not an empty or bottom-pinned chat.
  const layout = () =>
    entries.first().evaluate((el) => {
      const main = el.closest("main");
      return {
        width: main.clientWidth,
        scroll: main.scrollTop,
        top: el.getBoundingClientRect().top,
      };
    });
  await entries.first().evaluate(async (el) => {
    await document.fonts.ready;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const p = el.closest("p");
    if (!p || !el.previousSibling || !el.nextSibling) throw new Error("Missing inline prose");
    for (const sibling of [el.previousSibling, el.nextSibling]) {
      const range = document.createRange();
      range.selectNodeContents(sibling);
      const text = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (text.bottom <= box.top || text.top >= box.bottom) throw new Error("Link broke the line");
    }
    const style = getComputedStyle(el);
    if (
      style.fontSize !== getComputedStyle(p).fontSize ||
      style.borderTopWidth !== "0px" ||
      parseFloat(style.paddingInlineStart) <= 0 ||
      parseFloat(style.borderRadius) <= 0 ||
      el.offsetHeight > parseFloat(getComputedStyle(p).lineHeight) + 1
    )
      throw new Error("App link no longer matches body text");
  });
  assert.equal(await entries.first().textContent(), "偏好设置");
  const colors = await entries.first().evaluate((el) => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    try {
      return ["dark", "light"].map((theme) => {
        root.dataset.theme = theme;
        const style = getComputedStyle(el);
        const rgb = (value) => value.match(/\d+/g).map(Number);
        return { theme, fg: rgb(style.color), bg: rgb(style.backgroundColor) };
      });
    } finally {
      root.dataset.theme = previous;
    }
  });
  const luminance = (rgb) =>
    rgb.reduce((sum, value, i) => {
      const s = value / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  for (const { theme, fg, bg } of colors) {
    assert(bg[2] > bg[0] && fg[2] > fg[0], `Expected a blue app link in ${theme} mode`);
    const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
    const contrast = (high + 0.05) / (low + 0.05);
    assert(contrast >= 4.5, `Insufficient app link contrast: ${contrast}`);
    console.log(`App link ${theme} contrast: ${contrast.toFixed(2)}:1`);
  }
  assert(
    await entries.nth(1).evaluate((el) => !el.closest(".coco-surface-card")),
    "Lone OpenView rendered as a card",
  );
  const before = await layout();
  assert(before.scroll > 0);
  for (const index of [0, 1]) {
    if (index === 0) await entries.nth(index).click();
    else await entries.nth(index).press("Enter");
    await settingsDialog.getByRole("heading", { name: "偏好设置" }).waitFor();
    await settingsDialog.getByLabel("字号", { exact: true }).waitFor();
    assert.equal(await settingsDialog.count(), 1);
    assert.deepEqual(await layout(), before, "Dialog moved the chat");
    await page.keyboard.press("Escape");
    await settingsDialog.waitFor({ state: "hidden" });
    assert.equal(await composer.inputValue(), "未发送的测试草稿");
    assert.deepEqual(await layout(), before, "Closing the dialog moved the chat");
    assert(
      await entries.nth(index).evaluate((el) => el === document.activeElement),
      `Lost focus on entry ${index}`,
    );
  }
  const mcpEntries = page.getByRole("button", { name: "打开MCP 服务", exact: true });
  await mcpEntries.nth(1).waitFor();
  for (const [trigger, tab] of [
    [mcpEntries.first(), "扩展"],
    [mcpEntries.nth(1), "扩展"],
    [page.getByRole("button", { name: "打开AI Provider", exact: true }), "AI Provider"],
  ]) {
    const isMcp = tab === "扩展";
    await trigger.click();
    await settingsDialog
      .getByRole("button", { name: tab, exact: true })
      .and(page.locator('[aria-current="page"]'))
      .waitFor();
    const heading = settingsDialog.getByRole("heading", {
      name: isMcp ? "MCP 服务" : tab,
      exact: true,
    });
    await heading.waitFor();
    if (isMcp) {
      assert(
        await heading.evaluate((el) => el === document.activeElement),
        "MCP heading did not receive focus",
      );
      assert.equal(await settingsDialog.getByLabel("MCP 服务名称").count(), 0);
      assert.notEqual(
        await heading.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgba(0, 0, 0, 0)",
      );
    }
    // A locator click would auto-scroll and mask a missed deep link.
    const control = settingsDialog.getByRole("button", {
      name: isMcp ? "添加服务" : "添加 Provider",
      exact: true,
    });
    await control.waitFor();
    assert(
      await control.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
        );
      }),
      `${tab} target below the fold or covered`,
    );
    if (isMcp) {
      await page.keyboard.press("Tab");
      assert(
        await control.evaluate((el) => el === document.activeElement),
        "Tab should reach 添加服务",
      );
      assert.equal(
        await heading.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgba(0, 0, 0, 0)",
      );
    }
    await page.keyboard.press("Escape");
    await settingsDialog.waitFor({ state: "hidden" });
    assert(await trigger.evaluate((el) => document.activeElement === el));
    assert.equal(await composer.inputValue(), "未发送的测试草稿");
  }
  console.log("Settings destinations passed: preferences, MCP services and AI Provider.");
  await composer.fill("");
  await page.reload();
  await ready();
  await entries.nth(2).waitFor();
  assert.equal(await settingsDialog.count(), 0, "Reload opened a historical link");
  assert(await entries.nth(2).isDisabled());
  console.log(
    "App links passed: Markdown and OpenUI, reload, invalid and incomplete links, keyboard, focus and draft.",
  );
  if (process.argv.includes("--settings")) {
    const { checkTypography } = await import("./smoke-typography.mjs");
    await checkTypography(page);
    await ready();
  }
  // Bundle the real client separately so the installed UI needs no test-only bridge.
  const { build } = require("vite");
  const bundle = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: join(desktop, "renderer/lib/orpc.ts"),
        name: "SmokeClient",
        formats: ["iife"],
      },
    },
  });
  const attachSmokeClient = (target = page) =>
    target.evaluate(`${bundle[0].output[0].code};globalThis.smokeRpc=SmokeClient.orpc;void 0`);
  await attachSmokeClient();
  await page.evaluate(async (installShotGrid) => {
    const rpc = globalThis.smokeRpc;
    // The app's live useCocoStream reconnects on STREAM_INITIAL_RETRY_MS (1s) and
    // can reclaim the single runtime MessagePort mid-sequence while smokeRpc installs
    // bundled plugins. Only retry explicit port-close AbortErrors and re-check state
    // before installing so writes are never replayed blindly.
    const isPortClosedAbort = (error) =>
      error?.name === "AbortError" &&
      /AsyncIdQueue.*closed or aborted/i.test(String(error.message));
    const retryRead = async (fn) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          return await fn();
        } catch (error) {
          if (!isPortClosedAbort(error) || attempt === 3) throw error;
        }
      }
    };
    const ensureInstalled = async (name, dir) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const current = await retryRead(() => rpc.plugin.list());
        if (current.installed.some((p) => p.name === name)) return;
        try {
          await rpc.plugin.install({ dir });
          return;
        } catch (error) {
          if (!isPortClosedAbort(error) || attempt === 3) throw error;
        }
      }
    };
    const plugins = await retryRead(() => rpc.plugin.list());
    const weather = plugins.available.find((p) => p.name === "studio.weather");
    if (!weather) throw new Error("Bundled Weather plugin missing");
    await retryRead(async () => {
      try {
        await rpc.plugin.install({ dir: `${weather.sourceDir}/..` });
        throw new Error("arbitrary plugin directory accepted");
      } catch (error) {
        if (error.code === "BAD_REQUEST") return;
        throw error;
      }
    });
    await ensureInstalled("studio.weather", weather.sourceDir);
    if (installShotGrid) {
      const sg = plugins.available.find((p) => p.name === "studio.shotgrid");
      if (!sg) throw new Error("Bundled ShotGrid plugin missing");
      await ensureInstalled("studio.shotgrid", sg.sourceDir);
    }
    const [plugin] = await retryRead(() => rpc.plugin.webList());
    if (!plugin.entryUrl.startsWith("coco://app/plugins/")) throw new Error(plugin.entryUrl);
    await import(plugin.entryUrl);
    for (const path of ["server.js", "server/forecast.js", "plugin.json"]) {
      const response = await fetch(new URL(path, plugin.entryUrl));
      if (response.status !== 404) throw new Error("private plugin resource available");
    }
  }, process.platform === "win32");
  await page.reload();
  await ready();
  const { checkResponseLayout } = await import("./smoke-response-layout.mjs");
  await checkResponseLayout(page);
  if (process.platform === "win32") {
    await composer.fill("保留连接前的草稿");
    const connect = page.getByRole("button", { name: "前往设置连接" });
    await connect.click();
    assert.equal(await composer.inputValue(), "保留连接前的草稿");
    await settingsDialog.getByRole("button", { name: "收起配置" }).waitFor();
    await settingsDialog.getByText("CLI 0.3.2").waitFor();
    await settingsDialog.getByRole("button", { name: "退出登录", exact: true }).waitFor();
    assert.equal(
      await settingsDialog.getByRole("button", { name: /^(建单|查询|最近 \()/ }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await settingsDialog.waitFor({ state: "hidden" });
    assert(await connect.evaluate((button) => document.activeElement === button));
    assert.equal(await composer.inputValue(), "保留连接前的草稿");
    await composer.fill("");
    const inline = page.getByRole("region", { name: "项目表格" });
    const entry = page.getByRole("button", { name: "打开项目表格" });
    const open = async () => {
      await entry.press("Enter");
      await inline.waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await inline.locator("input[type=password]").count(), 0);
      assert.equal(await inline.getByText(/Script Key|CLI 0|建单|最近记录/).count(), 0);
    };
    await open();
    await inline.getByRole("button", { name: "前往设置" }).click();
    await settingsDialog.getByRole("button", { name: "更新凭据" }).click();
    await settingsDialog.getByLabel("ShotGrid 站点 HTTPS 根地址").fill("https://fixture.example");
    await settingsDialog.getByPlaceholder("Script Name").fill("reader");
    await settingsDialog.getByPlaceholder("Script Key").fill("test-only-secret");
    await settingsDialog.getByPlaceholder("默认项目名称或 ID（可选）").fill("101");
    await settingsDialog.getByRole("button", { name: "连接", exact: true }).click();
    await settingsDialog.getByRole("button", { name: "断开", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await settingsDialog.waitFor({ state: "hidden" });
    await composer.fill("保留表格旁的草稿");
    await open();
    const table = inline.getByRole("table", { name: "项目记录" });
    await table.getByText("示例任务 1", { exact: true }).waitFor();
    assert.equal(await composer.inputValue(), "保留表格旁的草稿");
    assert.equal(await table.locator("tbody tr").count(), 20);
    assert.equal(await table.getByText(/PRIVATE_UNREQUESTED/).count(), 0);
    await table.getByText("示例组、示例成员", { exact: true }).first().waitFor();
    const filter = inline.getByRole("searchbox", { name: "筛选本页" });
    await filter.fill("示例任务 12");
    assert.equal(await table.locator("tbody tr").count(), 1);
    await table.getByRole("button", { name: /查看详情/ }).press("Enter");
    const detail = inline.getByRole("region", { name: "最新详情" });
    await detail.getByText("示例任务 12", { exact: true }).waitFor();
    await detail.getByText("1 人天", { exact: true }).waitFor();
    await inline.getByText("本页 20 条，匹配 1 条").waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [320, 375]) {
      await inline.evaluate((element, px) => {
        element.style.width = `${px}px`;
      }, width);
      await inline.evaluate(async (el) => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        await Promise.all(
          el
            .getAnimations({ subtree: true })
            .filter((a) => a instanceof CSSTransition)
            .map((a) => a.finished.catch(() => {})),
        );
      });
      assert(await inline.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert(
        await detail.evaluate((el) => {
          const scroller = el.closest("table")?.parentElement;
          if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return false;
          scroller.scrollLeft = scroller.scrollWidth;
          const rect = el.getBoundingClientRect(),
            bounds = scroller.getBoundingClientRect();
          scroller.scrollLeft = 0;
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        }),
        "Row details should fit the visible table region",
      );
    }
    await inline.evaluate((el) => {
      el.style.width = "";
    });
    await page.emulateMedia({ reducedMotion: null });
    await inline.getByRole("button", { name: "清除筛选" }).click();
    assert(await filter.evaluate((input) => input === document.activeElement));
    assert.equal(await detail.count(), 0);
    await inline.getByRole("button", { name: "显示列", exact: true }).click();
    await inline.getByRole("checkbox", { name: "状态", exact: true }).uncheck();
    await inline.getByRole("button", { name: "更新表格", exact: true }).click();
    await table.getByRole("columnheader", { name: "状态" }).waitFor({ state: "hidden" });
    await inline.getByRole("button", { name: "检查下一页" }).click();
    await table.getByText("示例任务 21", { exact: true }).waitFor();
    assert(await inline.getByRole("button", { name: "下一页", exact: true }).isDisabled());
    await inline.getByRole("button", { name: "上一页", exact: true }).click();
    await table.getByText("示例任务 1", { exact: true }).waitFor();
    const selectRecord = (name) =>
      table.getByRole("checkbox", { name: `选择记录：${name}`, exact: true });
    await selectRecord("Task #1").check();
    await selectRecord("Task #2").check();
    await inline.getByRole("button", { name: "核对所选记录（2）" }).press("Enter");
    const review = page.getByRole("region", { name: "核对所选记录" });
    await review.getByText(/已核对 2 条记录/).waitFor({ timeout: 12000 });
    assert.equal(await review.getByText("示例任务 3", { exact: true }).count(), 0);
    await review.getByText("示例任务 2", { exact: true }).waitFor();
    await review.getByRole("button", { name: "收起核对所选记录" }).press("Escape");
    assert(await entry.evaluate((el) => el === document.activeElement));
    const createLinks = page.getByRole("button", { name: "打开核对并创建" });
    assert.equal(await createLinks.count(), 2);
    const form = page.getByRole("region", { name: "核对并创建" });
    assert.equal(await form.count(), 0);
    for (const [index, expected] of ["示例新任务", "历史候选"].entries()) {
      await createLinks.nth(index).press("Enter");
      const deadline = Date.now() + 6000;
      while (true) {
        const matched = await form
          .locator("input")
          .evaluateAll(
            (inputs, expected) => inputs.some((input) => input.value === expected),
            expected,
          );
        if (matched) break;
        if (Date.now() > deadline) throw Error("Missing candidate field");
        await page.waitForTimeout(50);
      }
      assert(await form.getByRole("button", { name: "确认创建" }).isDisabled());
      const refresh = form.getByRole("button", { name: "刷新字段" });
      const closeForm = form.getByRole("button", { name: "收起核对并创建" });
      for (const width of ["320px", "375px", ""]) {
        await form.evaluate((el, width) => {
          el.style.width = width;
        }, width);
        const [a, b] = await Promise.all([refresh.boundingBox(), closeForm.boundingBox()]);
        assert(
          a && b && a.height >= 24 && (b.x - a.x - a.width >= 8 || a.y >= b.y + b.height + 8),
          "Create form controls overlap",
        );
      }
      const title = form.getByRole("textbox", { name: /名称.*content/ });
      await form.getByRole("button", { name: "预览变更" }).click();
      await form.getByText(/预览创建 Task/).waitFor({ timeout: 6000 });
      assert(await form.getByRole("button", { name: "确认创建" }).isEnabled());
      assert.deepEqual(await form.locator("dd").allTextContents(), [expected, "Project/101"]);
      await title.fill("");
      await title.fill(expected);
      assert.equal(await form.getByText(/预览创建 Task/).count(), 0);
      assert(await form.getByRole("button", { name: "确认创建" }).isDisabled());
      await form.getByRole("button", { name: "收起核对并创建" }).press("Escape");
      await form.waitFor({ state: "detached" });
    }
    await open();
    await table.getByText("示例任务 1", { exact: true }).waitFor();
    await inline.getByRole("button", { name: "项目 #101" }).click();
    const project = inline.getByLabel("项目名称或 ID");
    const submit = inline.getByRole("button", { name: "查看记录" });
    const closeTable = inline.getByRole("button", { name: "收起项目表格" });
    const checkProjectButtons = async () => {
      for (const width of ["", "320px", "375px"]) {
        await inline.evaluate((el, width) => {
          el.style.width = width;
        }, width);
        await submit.scrollIntoViewIfNeeded();
        const [button, close] = await Promise.all([submit.boundingBox(), closeTable.boundingBox()]);
        assert(button && close);
        const gap = close.x - (button.x + button.width);
        assert(
          gap >= 8,
          `Project form (${width || "regular"}): expected 8px between buttons, got ${gap}px`,
        );
        assert(
          Math.abs(button.y + button.height / 2 - close.y - close.height / 2) <= 1,
          "Project actions are vertically misaligned",
        );
      }
      await inline.evaluate((el) => {
        el.style.width = "";
      });
    };
    await project.fill("");
    assert(await submit.isDisabled());
    await checkProjectButtons();
    await project.fill("404");
    await checkProjectButtons();
    await submit.click({ position: { x: (await submit.boundingBox()).width - 2, y: 16 } });
    await inline.getByText(/未找到唯一/).waitFor();
    await checkProjectButtons();
    assert.equal(await table.count(), 0);
    await inline.getByRole("button", { name: "收起项目表格" }).press("Escape");
    await inline.waitFor({ state: "hidden" });
    assert(await entry.evaluate((button) => document.activeElement === button));
    assert.equal(await composer.inputValue(), "保留表格旁的草稿");
    await composer.fill("");
    await connect.click();
    await settingsDialog.getByText("已保存到本机").waitFor();
    await settingsDialog.getByRole("button", { name: "更新凭据" }).click();
    assert.equal(await settingsDialog.getByPlaceholder("Script Key").inputValue(), "");
    assert.equal(await settingsDialog.getByPlaceholder("Script Name").inputValue(), "reader");
    assert.equal(
      await settingsDialog.getByPlaceholder("默认项目名称或 ID（可选）").inputValue(),
      "101",
    );
    await settingsDialog.getByRole("button", { name: "取消", exact: true }).click();
    await settingsDialog.getByRole("button", { name: "断开", exact: true }).click();
    await settingsDialog.getByRole("button", { name: "断开并删除本机连接" }).click();
    await settingsDialog.getByRole("button", { name: "退出登录", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await settingsDialog.waitFor({ state: "hidden" });
    console.log(
      "ShotGrid inline views passed: settings-only login, scope, rows, columns, details, paging, selection, create entries, draft and disconnect.",
    );
  }
  await attachSmokeClient();
  const resetResult = await page.evaluate(async () => {
    const rpc = globalThis.smokeRpc;
    const snapshot = await rpc.chat.getSnapshot();
    const reset = await rpc.chat.reset();
    const controller = new AbortController();
    const iterator = await rpc.chat.subscribe(
      { afterSeq: snapshot.lastSeq },
      { signal: controller.signal },
    );
    const events = [];
    try {
      for await (const event of iterator) {
        events.push(event.type);
        if (event.type === "session_reset") break;
        if (events.length > 20) throw new Error("Missing reset");
      }
    } finally {
      controller.abort();
    }
    const attachment = await rpc.chat.importAttachment({
      file: new File(["coco"], "smoke.txt", { type: "text/plain" }),
    });
    return { events, sessionId: reset.sessionId, attachment };
  });
  assert(resetResult.events.includes("session_reset"));
  assert.equal(await readFile(resetResult.attachment.path, "utf8"), "coco");
  console.log("MessagePort RPC, streamed reset, cancellation and attachment passed.");
  if (process.platform === "win32") {
    const secret = "sk-desktop-smoke-fake-credential";
    const providers = await page.evaluate(
      (apiKey) => globalThis.smokeRpc.provider.setApiKey({ providerId: "deepseek", apiKey }),
      secret,
    );
    assert.equal(providers[0].configured, true);
    assert(!JSON.stringify(providers).includes(secret));
    const other = await page.evaluate(() =>
      globalThis.smokeRpc.provider.setApiKey({
        providerId: "openai",
        apiKey: "sk-offline-fixture",
      }),
    );
    assert.equal(other.filter((p) => p.configured).length, 2);
    assert.equal(other[0].connectionId, providers[0].connectionId);
    const secondFile = join(dataDir, "secrets", "openai.enc");
    assert(!(await readFile(secondFile)).includes("sk-offline-fixture"));
    await page.evaluate(() => globalThis.smokeRpc.provider.logout({ providerId: "openai" }));
    await assert.rejects(readFile(secondFile), { code: "ENOENT" });
    const status = await page.evaluate(async () => {
      const rpc = globalThis.smokeRpc;
      const plugins = await rpc.plugin.list();
      const sg = plugins.available.find((entry) => entry.name === "studio.shotgrid");
      return rpc.plugin.invokeOperation({
        pluginName: sg.name,
        operationId: "studio.shotgrid.authStatus",
        input: {},
      });
    });
    assert.deepEqual(status.data?.info, { smoke: true, isolated: true });
    console.log("Windows CLI shim passed with Node and pnpm absent from the app PATH.");
    const encrypted = await readFile(join(dataDir, "secrets", "deepseek.enc"));
    assert(!encrypted.includes(secret));
    assert.equal(
      await app.evaluate(
        async ({ safeStorage }, bytes) =>
          JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(bytes))).result).key,
        [...encrypted],
      ),
      secret,
    );
    if (process.argv.includes("--settings")) {
      // Load the isolated fake credential without ever sending it to a provider.
      await page.reload();
      await ready();
      await attachSmokeClient();
      const picker = page.getByRole("button", { name: "选择模型", exact: true });
      await picker.click();
      await page.getByRole("button", { name: /DeepSeek.*Flash/i }).click();
      await page.waitForFunction(() =>
        document.querySelector('button[aria-label="选择模型"]')?.textContent.includes("Flash"),
      );
      const slider = page.getByRole("slider", { name: "推理强度" });
      await slider.waitFor();
      assert.equal(await page.getByPlaceholder("搜索模型").count(), 0);
      assert.equal(await page.getByRole("button", { name: "管理 AI 提供方" }).count(), 0);
      await page.getByRole("button", { name: /DeepSeek.*Pro/i }).click();
      await page.waitForFunction(
        () => document.querySelector('[aria-label="推理强度"]')?.getAttribute("max") === "2",
      );
      const bounds = await slider.boundingBox();
      assert(bounds);
      const y = bounds.y + bounds.height / 2;
      await page.mouse.move(bounds.x + 4, y);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width - 4, y, { steps: 10 });
      await page.mouse.up();
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="推理强度"]')?.getAttribute("aria-valuetext") ===
          "max",
      );
      await slider.press("Home");
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="推理强度"]')?.getAttribute("aria-valuetext") ===
          "off",
      );
      await slider.press("End");
      await page.waitForFunction(() =>
        document.querySelector('button[aria-label="选择模型"]')?.textContent.includes("max"),
      );
      await slider.press("ArrowLeft");
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="推理强度"]')?.getAttribute("aria-valuetext") ===
          "high",
      );
      await page.keyboard.press("Escape");
      await page.locator('button[aria-label="设置"]').first().click();
      await page.getByRole("button", { name: "AI Provider", exact: true }).click();
      await page.getByRole("button", { name: "AI Provider", exact: true }).waitFor();
      await page.getByRole("heading", { name: "AI Provider" }).waitFor();
      const chatDefault = page.getByRole("combobox", { name: "新对话默认模型", exact: true });
      const titleDefault = page.getByRole("combobox", { name: "对话标题", exact: true });
      const confirm = page.getByRole("button", { name: "确认使用" });
      const flash = page.getByRole("option", { name: /Flash/i });
      await chatDefault.click();
      await flash.click();
      await page.getByRole("combobox", { name: "新对话默认模型推理强度" }).click();
      await page.getByRole("option", { name: "high" }).click();
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.match(await chatDefault.textContent(), /每次手动选择/);
      await chatDefault.click();
      await flash.click();
      await confirm.click();
      await confirm.waitFor({ state: "hidden" });
      // Saving preferences must not mutate the open, empty Pro conversation.
      assert.match(await picker.textContent(), /Pro/);
      await titleDefault.click();
      await flash.click();
      await page.getByText(/首条消息的前 500/).waitFor();
      assert.equal(await page.evaluate(() => globalThis.smokeRpc.model.getTitleModel()), null);
      await titleDefault.click();
      await flash.waitFor();
      await page.keyboard.press("Escape");
      await flash.waitFor({ state: "hidden" });
      assert(await confirm.isVisible());
      await page.keyboard.press("Escape");
      await confirm.waitFor({ state: "hidden" });
      assert.match(await titleDefault.textContent(), /本地截取/);
      await titleDefault.click();
      await flash.click();
      await confirm.click();
      await confirm.waitFor({ state: "hidden" });
      assert.match(await titleDefault.textContent(), /Flash/);
      assert.match(await chatDefault.textContent(), /Flash/);
      assert.equal(
        await page.getByRole("button", { name: /使用本地标题|清除默认模型/ }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      const newChat = page.getByRole("button", { name: "新对话", exact: true }).first();
      await newChat.click();
      await page.waitForFunction(
        () =>
          document.querySelector('button[aria-label="选择模型"]')?.textContent.includes("Flash"),
        null,
        { timeout: 3500 },
      );
      assert.match(await picker.textContent(), /Flash · off/);
      assert.doesNotMatch(await picker.textContent(), /按量付费|订阅|上下文/);
      const usageRing = page.getByRole("button", { name: /上下文占用/ });
      await usageRing.hover();
      await page.getByText("缓存读取", { exact: true }).waitFor();
      await page.getByText("缓存写入", { exact: true }).waitFor();
      await page.getByText("缓存命中率", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByText("缓存读取", { exact: true }).waitFor({ state: "hidden" });
      await page.locator('button[aria-label="设置"]').first().click();
      await page.getByRole("button", { name: "AI Provider", exact: true }).click();
      await titleDefault.click();
      await page.getByRole("option", { name: /本地截取/ }).click();
      await confirm.click();
      await confirm.waitFor({ state: "hidden" });
      assert.match(await titleDefault.textContent(), /本地截取/);
      await chatDefault.click();
      await page.getByRole("option", { name: "每次手动选择" }).click();
      await confirm.click();
      await confirm.waitFor({ state: "hidden" });
      assert.match(await chatDefault.textContent(), /每次手动选择/);
      assert.equal(await page.evaluate(() => globalThis.smokeRpc.model.getTitleModel()), null);
      assert.equal(await page.evaluate(() => globalThis.smokeRpc.model.getDefault()), null);
      const add = page.getByRole("button", { name: "添加 Provider" });
      await add.click();
      const openAI = page.getByRole("button", { name: "OpenAI", exact: true });
      await openAI.click();
      // Exercise the real private control plane without opening an external browser.
      await app.evaluate(({ shell }) => {
        globalThis.originalOpenExternal = shell.openExternal;
        shell.openExternal = async (value) => {
          const url = new URL(value);
          globalThis.cocoAuthObserved =
            url.origin === "https://auth.openai.com" &&
            url.searchParams.get("agent_name_hint") === "Coco";
        };
      });
      try {
        await page.getByRole("button", { name: "使用 ChatGPT 登录" }).click();
        for (let i = 0; i < 80 && !(await app.evaluate(() => globalThis.cocoAuthObserved)); i++)
          await page.waitForTimeout(50);
        assert.equal(await app.evaluate(() => globalThis.cocoAuthObserved), true);
        await page.getByRole("button", { name: "取消授权" }).click();
        await page.getByRole("button", { name: "使用 ChatGPT 登录" }).waitFor();
        const profile = await readFile(join(dataDir, "secrets", "chatgpt.enc"));
        assert(!profile.includes("urn:uuid:"));
        assert(
          await app.evaluate(
            async ({ safeStorage }, bytes) => {
              const envelope = JSON.parse(
                (await safeStorage.decryptStringAsync(Buffer.from(bytes))).result,
              );
              const state = JSON.parse(envelope.key);
              return state.hostId.startsWith("urn:uuid:") && !state.active;
            },
            [...profile],
          ),
        );
      } finally {
        await app.evaluate(({ shell }) => {
          shell.openExternal = globalThis.originalOpenExternal;
        });
      }
      await page.getByLabel("API 密钥").fill("sk-do-not-submit");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Anthropic", exact: true }).click();
      assert.equal(await page.getByLabel("API 密钥").inputValue(), "");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Mistral", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await add.waitFor();
      await page.getByRole("button", { name: "管理 DeepSeek" }).click();
      await page.getByRole("menuitem", { name: "断开连接" }).click();
      await page.getByRole("button", { name: "确认断开" }).click();
      await page.getByRole("button", { name: "DeepSeek", exact: true }).click();
      await page.getByLabel("API 密钥").fill("not-saved");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "DeepSeek", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      const connect = page.getByRole("button", { name: "连接 AI 提供方", exact: true });
      await connect.waitFor();
      const toolbarSize = (button) =>
        button.evaluate((element) => {
          const icon = element.querySelector("svg");
          return [element.offsetWidth, element.offsetHeight, icon.clientWidth, icon.clientHeight];
        });
      assert.deepEqual(
        await toolbarSize(connect),
        await toolbarSize(page.getByRole("button", { name: "快捷模板" })),
      );
      await connect.click();
      await page.getByRole("heading", { name: "AI Provider" }).waitFor();
      await page.keyboard.press("Escape");
      console.log("Model selection, reasoning, default and disconnect passed.");
    } else {
      await page.evaluate(() => globalThis.smokeRpc.provider.logout({ providerId: "deepseek" }));
    }
    await assert.rejects(readFile(join(dataDir, "secrets", "deepseek.enc")), { code: "ENOENT" });
  }
  const loaded = page.waitForResponse(
    (response) =>
      response.url().includes("/plugins/studio.weather/") &&
      response.url().endsWith("/web.js") &&
      response.ok(),
  );
  await page.reload();
  await ready();
  await loaded;
  // Replace the live port without reloading the page. The stream must request
  // a fresh port, resnapshot, and reconnect to the same utility process.
  await page.evaluate(() => {
    globalThis.reconnectCount = 0;
    window.addEventListener("message", (event) => {
      if (event.source === window && event.data === "coco:runtime-port")
        globalThis.reconnectCount++;
    });
  });
  for (let round = 1; round <= 3; round++) {
    await page.evaluate(() => window.cocoDesktop.connectRuntime());
    // One forced replacement, then one port acquired by the recovering stream.
    await page.waitForFunction((count) => globalThis.reconnectCount >= count, round * 2);
    await page.getByText("重连中...").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => globalThis.reconnectCount), round * 2);
  }
  if (process.argv.includes("--settings")) {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1440, 900),
    );
    await page.locator('button[aria-label="设置"]').first().click();
    const dialog = page.locator('div[aria-label="设置"] .coco-glass-sheet');
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert(box && box.width >= 960 && box.height >= 700, JSON.stringify(box));
  }
  assert.deepEqual(errors, []);
  assert.equal(
    await app.evaluate(
      ({ app }) => app.getAppMetrics().find((metric) => metric.name === "Coco Runtime")?.pid,
    ),
    runtimePid,
    "reload replaced the runtime",
  );
  if (process.platform === "win32") {
    await attachSmokeClient();
    const connected = await page.evaluate(() =>
      globalThis.smokeRpc.plugin.invokeOperation({
        pluginName: "studio.shotgrid",
        operationId: "studio.shotgrid.authConnect",
        input: {
          method: "script",
          baseUrl: "https://fixture.example",
          scriptName: "reader",
          scriptKey: "test-only-secret",
          defaultProject: "101",
        },
      }),
    );
    assert.equal(connected.data?.info.source, "saved");
  }
  const closed = app.waitForEvent("close", { timeout: 20000 });
  await page.evaluate(() => window.cocoDesktop.closeWindow());
  await closed;
  app = undefined;
  await assert.rejects(readFile(join(dataDir, ".coco.lock")), { code: "ENOENT" });
  assert.throws(() => process.kill(runtimePid, 0), { code: "ESRCH" });
  if (process.platform === "win32") {
    const file = join(dataDir, "coco.sqlite");
    assert(!(await readFile(file)).includes("test-only-secret"));
    const readConnection = () => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return db
          .prepare("SELECT settings, encrypted_secret FROM plugin_connections WHERE owner=?")
          .get("studio.shotgrid");
      } finally {
        db.close();
      }
    };
    const row = readConnection();
    assert.equal(JSON.parse(row.settings).defaultProject, "101");
    assert(
      row.encrypted_secret &&
        !Buffer.from(row.encrypted_secret, "base64").includes("test-only-secret"),
    );
    app = await launch();
    const restarted = await app.firstWindow({ timeout: 15000 });
    await restarted.locator('[aria-label="设置"]').first().waitFor({ timeout: 15000 });
    await attachSmokeClient(restarted);
    const restored = await restarted.evaluate(async () => {
      const call = (name, input = {}) =>
        globalThis.smokeRpc.plugin.invokeOperation({
          pluginName: "studio.shotgrid",
          operationId: `studio.shotgrid.${name}`,
          input,
        });
      const project = await call("bindProject", { useDefault: true });
      const status = await call("authStatus");
      const removed = await call("authDisconnect");
      return { project, status, removed };
    });
    assert(!JSON.stringify(restored).includes("test-only-secret"));
    assert.equal(restored.project.data?.projectId, 101);
    assert.equal(restored.status.data?.info?.source, "saved");
    assert.equal(restored.removed.data?.cleared, true);
    await app.close();
    app = undefined;
    assert.equal(readConnection(), undefined);
    console.log(
      "Encrypted plugin connection passed: process restart, default scope, status and deletion.",
    );
  }
  console.log("Desktop smoke passed: isolated renderer, runtime snapshot and reload.");
} finally {
  if (app) {
    await app.close();
    await assert.rejects(readFile(join(dataDir, ".coco.lock")), { code: "ENOENT" });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
