// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelBrowser } from "../renderer/components/chat/ModelBrowser";
import type { ModelInfo } from "../renderer/lib/orpc";

afterEach(cleanup);
const pro: ModelInfo = {
  provider: "deepseek",
  providerName: "DeepSeek",
  connectionId: "ds",
  configured: true,
  modelId: "deepseek-v4-pro",
  label: "Pro",
  supportsThinking: true,
  thinkingLevels: ["off", "high", "max"],
  billing: "usage",
};
it("commits the supported Pi level even without a keyup or pointerup event", () => {
  const onChoose = vi.fn();
  const props = { models: [pro], value: { ...pro, thinkingLevel: "off" }, onChoose };
  const view = render(createElement(ModelBrowser, props));
  const slider = screen.getByRole("slider", { name: "推理强度" });
  expect(slider.getAttribute("aria-valuetext")).toBe("off");
  expect(screen.queryByText(/关闭|1\/3/)).toBeNull();
  fireEvent.change(slider, { target: { value: "1" } });
  expect(onChoose).toHaveBeenCalledWith(pro, "high");
  view.rerender(
    createElement(ModelBrowser, { ...props, value: { ...pro, thinkingLevel: "high" } }),
  );
  expect(slider.getAttribute("aria-valuetext")).toBe("high");
  fireEvent.change(slider, { target: { value: "2" } });
  expect(onChoose).toHaveBeenLastCalledWith(pro, "max");
  expect(screen.queryByPlaceholderText("搜索模型")).toBeNull();
});
