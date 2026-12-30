// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { orpc } from "../renderer/lib/orpc";
import { ProvidersSettingsPane } from "../renderer/settings/ProvidersPane";

vi.mock("../renderer/lib/orpc", () => ({
  orpc: {
    provider: { list: vi.fn(), setApiKey: vi.fn(), logout: vi.fn(), refresh: vi.fn() },
    model: { list: vi.fn(async () => []), getDefault: vi.fn(async () => null) },
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const empty = {
  name: "DeepSeek",
  providerId: "deepseek",
  billing: "usage" as const,
  modelCount: 2,
  configured: false,
};
it("starts on the provider wall, never requests a secret on load, and saves only after explicit validation", async () => {
  vi.mocked(orpc.provider.list).mockResolvedValue([empty]);
  vi.mocked(orpc.provider.setApiKey).mockResolvedValue([
    { ...empty, configured: true, connectionId: "new" },
  ]);
  const changed = vi.fn(async () => {});
  render(createElement(ProvidersSettingsPane, { onChanged: changed }));
  fireEvent.click(await screen.findByRole("button", { name: "DeepSeek" }));
  const field = screen.getByLabelText("API 密钥");
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.change(field, { target: { value: "test-only" } });
  fireEvent.click(screen.getByRole("button", { name: "验证并保存" }));
  await screen.findByRole("button", { name: "管理 DeepSeek" });
  expect(orpc.provider.setApiKey).toHaveBeenCalledWith({
    providerId: "deepseek",
    apiKey: "test-only",
    verify: true,
  });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("API 密钥")).toBeNull();
});
it("keeps the add action after connecting, opens a catalog and submits the selected provider only", async () => {
  const connected = { ...empty, configured: true, connectionId: "ds" };
  const openai = { ...empty, name: "OpenAI", providerId: "openai" };
  vi.mocked(orpc.provider.list).mockResolvedValue([connected, openai]);
  vi.mocked(orpc.provider.setApiKey).mockResolvedValue([
    connected,
    { ...openai, configured: true, connectionId: "oa" },
  ]);
  render(createElement(ProvidersSettingsPane, { onChanged: async () => {} }));
  await screen.findByRole("heading", { name: "AI Provider" });
  const add = () => screen.getByRole("button", { name: "添加 Provider" });
  fireEvent.click(add());
  expect(screen.queryByLabelText("API 密钥")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "OpenAI" }));
  expect(screen.getByText(/不使用 ChatGPT 套餐/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("API 密钥"), { target: { value: "sk-test" } });
  fireEvent.click(screen.getByRole("button", { name: "验证并保存" }));
  await screen.findByRole("button", { name: "管理 OpenAI" });
  expect(orpc.provider.setApiKey).toHaveBeenCalledWith({
    providerId: "openai",
    apiKey: "sk-test",
    verify: true,
  });
  fireEvent.click(add());
  expect(screen.getByText(/已连接全部/)).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("group", { name: "AI Provider" }), { key: "Escape" });
  expect(add()).toBeTruthy();
});

it("renders a stale balance as last known, not remaining quota", async () => {
  vi.mocked(orpc.provider.list).mockResolvedValue([
    {
      ...empty,
      configured: true,
      connectionId: "a",
      balance: {
        available: true,
        observedAt: 1,
        amounts: [{ currency: "CNY", total: "12.30", granted: "0.00", toppedUp: "12.30" }],
      },
    },
  ]);
  render(createElement(ProvidersSettingsPane, { onChanged: async () => {} }));
  await screen.findByText(/12.30/);
  expect(screen.getByText(/已过期/)).toBeTruthy();
  expect(screen.queryByText(/%/)).toBeNull();
});
