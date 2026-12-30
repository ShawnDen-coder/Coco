import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";

// Compatibility probe only. This does not grant access to a plan or enable a provider.
it("uses Pi additional_tools for ChatGPT and handles a usage limit inside HTTP 200", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-subscription-"));
  const blocked = vi.fn(async () => {
    throw new Error("network disabled");
  });
  vi.stubGlobal("fetch", blocked);
  const requests: Array<{ url: string; body: unknown }> = [];
  const transport: typeof fetch = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    const item = {
      type: "function_call",
      id: "fc_1",
      call_id: "call_1",
      name: "read",
      arguments: JSON.stringify({ path: "fixture.txt" }),
      status: "completed",
    };
    const events =
      requests.length === 1
        ? [
            { type: "response.output_item.done", output_index: 0, item },
            {
              type: "response.completed",
              response: { id: "resp_1", status: "completed", output: [item] },
            },
          ]
        : [
            {
              type: "response.failed",
              response: {
                id: "resp_2",
                status: "failed",
                error: { code: "subscription_sharing_usage_limit_exceeded", message: "test limit" },
              },
            },
          ];
    return new Response(
      [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), "data: [DONE]\n\n"].join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  };
  let runtime: ModelRuntime | undefined;
  try {
    writeFileSync(join(dir, "fixture.txt"), "fixture output");
    runtime = await ModelRuntime.create({
      modelsPath: null,
      allowModelNetwork: false,
      refreshOnCreate: false,
      credentials: {
        read: async (id) =>
          id === "openai"
            ? {
                type: "oauth",
                access: "fake-access",
                refresh: "fake-refresh",
                expires: Date.now() + 3600000,
                scopes: ["chatgpt.tokens.use.direct"],
              }
            : undefined,
        list: async () => [{ providerId: "openai", type: "oauth" }],
        modify: async () => {
          throw Error("unexpected credential change");
        },
        delete: async () => {},
      },
    });
    await runtime.refresh({ providers: ["openai"], allowNetwork: false });
    expect(runtime.isUsingSubscription("openai")).toBe(true);
    const base = runtime.getModel("openai", "gpt-5.4");
    if (!base) throw Error("Review the Pi model contract after upgrading");
    const model = {
      ...base,
      compat: {
        ...base.compat,
        supportsAdditionalTools: true,
        supportsMidConvoSystemMessages: true,
        supportsToolSearch: false,
      },
    };
    const stream = runtime.streamSimple.bind(runtime);
    vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, options) =>
      stream(m, c, { ...options, maxRetries: 0, fetch: transport }),
    );
    const { session } = await createAgentSession({
      cwd: dir,
      agentDir: dir,
      model,
      tools: ["read"],
      sessionManager: SessionManager.inMemory(dir),
      modelRuntime: runtime,
    });
    try {
      session.setAutoRetryEnabled(false);
      await session.prompt("read the fixture");
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.url).toBe("https://api.openai.com/v1/responses");
        expect(request.body).toMatchObject({
          store: false,
          stream: true,
          input: expect.arrayContaining([
            expect.objectContaining({
              type: "additional_tools",
              tools: [expect.objectContaining({ name: "read" })],
            }),
          ]),
        });
        expect(request.body).not.toHaveProperty("tools");
        expect(request.body).not.toHaveProperty("max_output_tokens");
      }
      expect(JSON.stringify(requests[1].body)).toContain("fixture output");
      expect(session.messages.at(-1)).toMatchObject({
        role: "assistant",
        stopReason: "error",
        errorMessage: expect.stringContaining("subscription_sharing_usage_limit_exceeded"),
      });
      expect(blocked).not.toHaveBeenCalled();
    } finally {
      session.dispose();
    }
  } finally {
    await runtime?.dispose();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});
