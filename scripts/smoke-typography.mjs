import assert from "node:assert/strict";

// Run before attaching the smoke RPC client: reloading must restore the saved size.
export async function checkTypography(page) {
  const settings = page.locator('button[aria-label="设置"]').first();
  const trigger = page.getByRole("combobox", { name: "字号" });
  const options = page.getByRole("option");
  await settings.click();
  await trigger.waitFor();
  for (const [key, base, next] of [
    ["default", 14, "较小"],
    ["compact", 13, "更小"],
    ["smaller", 12, "较大"],
    ["large", 15, "更大"],
    ["larger", 16, "默认"],
  ]) {
    if (key === "larger") {
      await page.reload();
      await settings.click();
    }
    await page.waitForFunction((size) => document.documentElement.dataset.fontSize === size, key);
    await trigger.click();
    await options.first().waitFor();
    assert.equal(await options.count(), 5);
    const metrics = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="设置"]');
      const measure = (element) => {
        const style = getComputedStyle(element);
        return [parseFloat(style.fontSize), Number(style.fontWeight), parseFloat(style.lineHeight)];
      };
      const prose = document.createElement("div");
      prose.className = "coco-prose";
      const code = document.createElement("code");
      code.textContent = "测试 gyp";
      const heading = document.createElement("h2");
      const legacy = document.createElement("span");
      legacy.className = "text-[11.5px]";
      prose.append(heading, code, legacy);
      dialog.append(prose);
      const result = {
        title: measure(dialog.querySelector("h2")),
        group: measure(dialog.querySelector("h3")),
        label: measure(
          [...dialog.querySelectorAll("span")].find((el) => el.textContent === "字号"),
        ),
        trigger: measure(dialog.querySelector('[aria-label="字号"]')),
        sidebar: measure(document.querySelector(".coco-glass-sidebar nav button")),
        composer: measure(document.querySelector("textarea")),
        heading: measure(heading),
        legacy: measure(legacy),
        mono: getComputedStyle(code).fontFamily,
        root: getComputedStyle(document.documentElement).fontSize,
        prose: measure(prose),
        code: measure(code),
        options: [...document.querySelectorAll('[role="option"]')].map(measure),
      };
      prose.remove();
      return result;
    });
    function check(name, [size, weight, line], expectedSize, expectedWeight, expectedLine) {
      const ratio = base / 14;
      assert.equal(weight, expectedWeight, `${key}: ${name} weight`);
      assert(Math.abs(size - expectedSize * ratio) < 0.02, `${key}: ${name} size ${size}`);
      assert(Math.abs(line - expectedLine * ratio) < 0.02, `${key}: ${name} line ${line}`);
    }
    assert.equal(metrics.root, "16px", "Changing text must not resize the rem layout");
    assert.match(metrics.mono, /JetBrains Mono/);
    check("title", metrics.title, 18, 600, 24);
    check("markdown heading", metrics.heading, 16, 600, 24);
    check("legacy plugin", metrics.legacy, 12, 400, 18);
    check("sidebar", metrics.sidebar, 13, 400, 18);
    check("group", metrics.group, 11, 500, 16.5);
    check("label", metrics.label, 13, 400, 19.5);
    check("trigger", metrics.trigger, 13, 400, 19.5);
    check("composer", metrics.composer, 13, 400, 20.15);
    check("prose", metrics.prose, 14, 400, 22.68);
    check("code", metrics.code, 13, 400, 19.5);
    for (const option of metrics.options) check("portal option", option, 13, 400, 19.5);
    await page.getByRole("option", { name: next, exact: true }).click();
    await options.first().waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "字号");
  }
  await page.keyboard.press("Escape");
  await trigger.waitFor({ state: "hidden" });
}
