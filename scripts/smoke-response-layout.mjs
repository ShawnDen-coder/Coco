import assert from "node:assert/strict";

/** Real OpenUI and pinned renderers, with a fixed Pi tool receipt (no weather service). */
export async function checkResponseLayout(page) {
  for (const variant of ["hero", "pinned", "metrics", "table", "code"]) {
    const answer = page
      .locator(".coco-response-parts")
      .filter({ hasText: `天气说明 ${variant}：` });
    const card = answer.locator("[data-response-layout]");
    await answer
      .locator(".coco-prose")
      .getByText(/气温 19\.1℃/)
      .first()
      .waitFor();
    await card.getByText("19.1°", { exact: true }).first().waitFor();
    const geometry = async (width) =>
      answer.evaluate((el, width) => {
        // Resize the answer only, keeping the viewport unchanged like an inspector would.
        el.parentElement.style.width = `${width}px`;
        const card = el.querySelector("[data-response-layout]");
        const text = el.querySelector(".coco-prose");
        const bounds = (node) => node.getBoundingClientRect().toJSON();
        return {
          card: bounds(card),
          text: bounds(text),
          overflow: el.scrollWidth > el.clientWidth,
          children: Array.from(card.children, bounds),
        };
      }, width);
    try {
      const wide = await geometry(760);
      const narrow = await geometry(360);
      assert(!wide.overflow && !narrow.overflow, `${variant} overflow`);
      if (variant === "metrics") {
        assert.equal(wide.children.length, 2);
        assert(wide.children[0].right <= wide.children[1].left);
        assert(narrow.children[0].bottom <= narrow.children[1].top);
      } else if (variant === "table" || variant === "code") {
        assert(wide.card.width >= 750 && wide.text.width >= 750);
      } else {
        assert(
          wide.card.right < wide.text.left && wide.text.top < wide.card.bottom,
          `${variant}: ${JSON.stringify(wide)}`,
        );
        assert(
          narrow.card.bottom < narrow.text.top || narrow.text.bottom < narrow.card.top,
          `${variant}: ${JSON.stringify(narrow)}`,
        );
      }
    } finally {
      await answer.evaluate((el) => el.parentElement.style.removeProperty("width"));
    }
  }
  console.log(
    "Adaptive answers passed: OpenUI, pinned preview, metrics grid, table, code and narrow widths.",
  );
}
