// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelBrowser } from "../renderer/components/chat/ModelBrowser";
import { orpc } from "../renderer/lib/orpc";
import { ProvidersSettingsPane } from "../renderer/settings/ProvidersPane";

vi.mock("../renderer/lib/orpc", () => ({
  orpc: {
    provider: {
      catalog: vi.fn(async () => []),
      presets: vi.fn(async () => []),
      probeGateway: vi.fn(),
      saveGateway: vi.fn(),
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

it("adds a gateway preset with prefilled defaults, probes connectivity, and saves cleanly", async () => {
  const magpiePreset = {
    presetId: "magpie" as const,
    name: "Magpie",
    description: "连接本机 Magpie 网关",
    defaultBaseUrl: "http://127.0.0.1:3425/v1",
    protocols: ["openai-completions", "openai-responses", "anthropic-messages"] as const,
    defaultProtocol: "openai-completions" as const,
    authMode: "optional" as const,
    apiKeyPlaceholder: "可选",
    modelIdHint: "provider/model",
  };
  const savedGateway = {
    name: "Magpie 本机",
    providerId: "gw-11111111-1111-4111-8111-111111111111",
    kind: "gateway" as const,
    presetId: "magpie" as const,
    baseUrl: "http://127.0.0.1:3425/v1",
    protocol: "openai-completions" as const,
    billing: "gateway" as const,
    configured: true,
    connectionId: "conn-gw",
    modelCount: 2,
  };
  vi.mocked(orpc.provider.list).mockResolvedValue([empty]);
  vi.mocked(orpc.provider.presets).mockResolvedValue([
    { ...magpiePreset, protocols: [...magpiePreset.protocols] },
  ]);
  vi.mocked(orpc.provider.probeGateway).mockResolvedValue({
    ok: true,
    modelCount: 2,
    sampleModels: ["openai/gpt-5", "anthropic/claude-3-7-sonnet"],
    probeModelsUrl: "http://127.0.0.1:3425/v1/models",
  });
  vi.mocked(orpc.provider.saveGateway).mockResolvedValue([empty, savedGateway]);
  render(createElement(ProvidersSettingsPane, { onChanged: async () => {} }));
  fireEvent.click(await screen.findByRole("button", { name: "Magpie" }));
  expect((screen.getByLabelText("网关地址") as HTMLInputElement).value).toBe(
    "http://127.0.0.1:3425/v1",
  );
  fireEvent.change(screen.getByLabelText("连接名称"), { target: { value: "Magpie 本机" } });
  fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
  await screen.findByText(/已连接，发现 2 个模型/);
  fireEvent.click(screen.getByRole("button", { name: "验证并保存" }));
  await screen.findByRole("button", { name: "管理 Magpie 本机" });
  expect(screen.getByText(/外部网关 · 2 个模型/)).toBeTruthy();
  expect(orpc.provider.saveGateway).toHaveBeenCalledWith(
    expect.objectContaining({
      presetId: "magpie",
      name: "Magpie 本机",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
      verify: true,
    }),
  );
});

it("shows search in ModelBrowser for large gateway catalogs and recovers from empty filters", () => {
  const models = Array.from({ length: 6 }, (_, i) => ({
    provider: "gw-11111111-1111-4111-8111-111111111111",
    providerName: "Magpie",
    modelId: i === 0 ? "anthropic/claude-sonnet" : `openai/model-${i}`,
    label: i === 0 ? "anthropic/claude-sonnet" : `openai/model-${i}`,
    configured: true,
    supportsThinking: false,
    thinkingLevels: ["off" as const],
    connectionId: "conn-1",
    billing: "gateway" as const,
  }));
  render(createElement(ModelBrowser, { models, value: null, onChoose: () => {} }));
  const search = screen.getByLabelText("搜索模型");
  fireEvent.change(search, { target: { value: "claude" } });
  expect(screen.getByRole("button", { name: "anthropic/claude-sonnet" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "openai/model-1" })).toBeNull();
  fireEvent.change(search, { target: { value: "nonexistent" } });
  expect(screen.getByText(/没有匹配/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByRole("button", { name: "openai/model-1" })).toBeTruthy();
});
