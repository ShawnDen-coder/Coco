// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { orpc } from "../renderer/lib/orpc";
import { ProvidersSettingsPane } from "../renderer/settings/ProvidersPane";

vi.mock("../renderer/lib/orpc", () => ({
  orpc: {
    provider: {
      catalog: vi.fn(async () => []),
      loginOpenRouter: vi.fn(),
      cancelLogin: vi.fn(),
      list: vi.fn(),
      setApiKey: vi.fn(),
      logout: vi.fn(),
      refresh: vi.fn(),
    },
    model: {
      list: vi.fn(async () => []),
      getDefault: vi.fn(async () => null),
      getTitleModel: vi.fn(async () => null),
    },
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
  fireEvent.keyDown(screen.getByRole("button", { name: "返回 AI Provider" }), { key: "Escape" });
  expect(add()).toBeTruthy();
});

it("distinguishes a plan key from OpenRouter browser authorization and clears secrets on back", async () => {
  vi.mocked(orpc.provider.list).mockResolvedValue([
    { ...empty, name: "Kimi Code", providerId: "kimi-coding", billing: "subscription" },
    { ...empty, name: "OpenRouter", providerId: "openrouter", browserLogin: true },
  ]);
  render(createElement(ProvidersSettingsPane, { onChanged: async () => {} }));
  fireEvent.click(await screen.findByRole("button", { name: "Kimi Code" }));
  expect(screen.getByLabelText("套餐密钥")).toBeTruthy();
  expect(screen.queryByText(/按量付费/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回 AI Provider" }));
  fireEvent.click(screen.getByRole("button", { name: "OpenRouter" }));
  expect(screen.getByRole("button", { name: "使用 OpenRouter 登录" })).toBeTruthy();
  expect(orpc.provider.loginOpenRouter).not.toHaveBeenCalled();
});
it("groups regional plans under one brand and offers ChatGPT only inside OpenAI", async () => {
  vi.mocked(orpc.provider.list).mockResolvedValue([
    { ...empty, providerId: "openai", name: "OpenAI", browserLogin: true, accounts: [] },
    ...["cn", "sgp", "ams"].map((region) => ({
      ...empty,
      providerId: `xiaomi-token-plan-${region}`,
      name: `MiMo ${region}`,
      billing: "subscription" as const,
    })),
  ]);
  render(createElement(ProvidersSettingsPane, { onChanged: async () => {} }));
  await screen.findByRole("button", { name: "OpenAI" });
  fireEvent.click(screen.getByRole("button", { name: "添加 Provider" }));
  expect(screen.queryByText(/订阅套餐|按量付费|API 密钥/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "MiMo" }));
  expect(screen.getAllByRole("option")).toHaveLength(3);
  fireEvent.change(screen.getByLabelText("套餐密钥"), { target: { value: "secret" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "xiaomi-token-plan-ams" } });
  expect((screen.getByLabelText("套餐密钥") as HTMLInputElement).value).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "返回添加 Provider" }));
  fireEvent.click(screen.getByRole("button", { name: "OpenAI" }));
  expect(screen.getByRole("button", { name: "使用 ChatGPT 登录" })).toBeTruthy();
  expect(screen.getByLabelText("API 密钥")).toBeTruthy();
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
