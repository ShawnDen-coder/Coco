import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

async function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not determine free port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolvePort(port));
    });
    srv.on("error", reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return res.json();
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}

async function rpc(baseUrl, path, body = {}, headers = {}) {
  return fetch(`${baseUrl}/api/rpc/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ json: body }),
  });
}

async function main() {
  const rootDir = resolve(process.cwd());
  const serverEntry = join(rootDir, "apps/server/dist/index.js");
  const webDistDir = join(rootDir, "apps/web/dist");
  assert(existsSync(serverEntry), `Missing build output: ${serverEntry}. Run "pnpm build" first.`);
  assert(existsSync(webDistDir), `Missing build output: ${webDistDir}. Run "pnpm build" first.`);

  const dataDir = await mkdtemp(join(tmpdir(), "coco-smoke-"));
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = "coco-smoke-token-123";
  const fakeKey = "sk-deepseek-smoke-only-do-not-leak";

  const child = spawn(process.execPath, [serverEntry], {
    cwd: join(rootDir, "apps/server"),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      DATA_DIR: dataDir,
      WEB_DIST_DIR: webDistDir,
      COCO_ACCESS_TOKEN: token,
      DEEPSEEK_API_KEY: fakeKey,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });

  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.ok, true);
    assert.equal(health.status, "idle");

    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.headers.get("content-type") ?? "", /text\/html/);

    const unauthRes = await rpc(baseUrl, "chat/getSnapshot");
    assert.equal(unauthRes.status, 401);

    const loginRes = await rpc(baseUrl, "auth/login", { token });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.getSetCookie?.() ?? [];
    const authCookie = setCookie.find((c) => c.startsWith("coco_token="));
    assert(authCookie?.includes("HttpOnly"), "Expected HttpOnly coco_token cookie");
    const cookiePair = authCookie.split(";")[0];

    const snapRes = await rpc(baseUrl, "chat/getSnapshot", {}, { cookie: cookiePair });
    assert.equal(snapRes.status, 200);
    const snap = (await snapRes.json()).json;
    assert(snap.sessionId, "Expected sessionId in snapshot");
    assert(snap.serverEpoch >= 1, `Expected serverEpoch >= 1, got ${snap.serverEpoch}`);
    assert.equal(snap.activeModel?.provider, "deepseek");

    // Verify exclusive instance lock blocks a second server sharing DATA_DIR.
    const dupPort = await findFreePort();
    const dupExitCode = await new Promise((resolveExit) => {
      const dup = spawn(process.execPath, [serverEntry], {
        cwd: join(rootDir, "apps/server"),
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: String(dupPort),
          DATA_DIR: dataDir,
          WEB_DIST_DIR: webDistDir,
          COCO_ACCESS_TOKEN: token,
          DEEPSEEK_API_KEY: fakeKey,
        },
        stdio: "ignore",
      });
      const timer = setTimeout(() => {
        dup.kill("SIGKILL");
        resolveExit(null);
      }, 5_000);
      dup.on("exit", (code) => {
        clearTimeout(timer);
        resolveExit(code);
      });
    });
    assert(
      dupExitCode !== 0 && dupExitCode !== null,
      "Expected duplicate instance to exit non-zero",
    );

    const modelsRes = await rpc(baseUrl, "model/list", {}, { cookie: cookiePair });
    assert.equal(modelsRes.status, 200);
    const models = (await modelsRes.json()).json;
    const configured = models.filter((m) => m.configured);
    assert(configured.length > 0, "Expected configured DeepSeek models");
    assert(
      models.every((m) => m.provider === "deepseek"),
      "Expected only DeepSeek models",
    );
    assert(!JSON.stringify(models).includes(fakeKey), "API key must never appear in model/list");

    const target = configured[0];
    const selectRes = await rpc(
      baseUrl,
      "model/select",
      { provider: target.provider, modelId: target.modelId },
      { cookie: cookiePair },
    );
    assert.equal(selectRes.status, 200);

    const badSelectRes = await rpc(
      baseUrl,
      "model/select",
      { provider: "openai", modelId: "gpt-4o" },
      { cookie: cookiePair },
    );
    assert.equal(badSelectRes.status, 400);

    const providersRes = await rpc(baseUrl, "provider/list", {}, { cookie: cookiePair });
    assert.equal(providersRes.status, 200);
    const providers = (await providersRes.json()).json;
    assert.equal(providers.length, 1, "Expected only deepseek provider");
    assert.equal(providers[0].providerId, "deepseek");
    assert.equal(providers[0].configured, true);
    assert(
      !JSON.stringify(providers).includes(fakeKey),
      "API key must never appear in provider/list",
    );

    const connHealthRes = await rpc(baseUrl, "connector/listHealth", {}, { cookie: cookiePair });
    assert.equal(connHealthRes.status, 200);
    assert.deepEqual((await connHealthRes.json()).json, []);

    const datasetsRes = await rpc(baseUrl, "dataset/list", {}, { cookie: cookiePair });
    assert.equal(datasetsRes.status, 200);
    assert.deepEqual((await datasetsRes.json()).json, []);

    const jobsRes = await rpc(baseUrl, "scheduler/listJobs", {}, { cookie: cookiePair });
    assert.equal(jobsRes.status, 200);
    assert.deepEqual((await jobsRes.json()).json, []);

    for (const path of [
      "approval/list",
      "grant/list",
      "changeset/list",
      "finding/list",
      "extension/listRevisions",
    ]) {
      const res = await rpc(baseUrl, path, {}, { cookie: cookiePair });
      assert.equal(res.status, 200, `Expected 200 for ${path}`);
      assert.deepEqual((await res.json()).json, []);
    }

    const pluginListRes = await rpc(baseUrl, "plugin/list", {}, { cookie: cookiePair });
    assert.equal(pluginListRes.status, 200, "Expected 200 for plugin/list");
    const pluginList = (await pluginListRes.json()).json;
    assert.deepEqual(pluginList.active, []);
    assert.deepEqual(pluginList.issues, []);
    assert.deepEqual(pluginList.installed, []);
    assert.deepEqual(pluginList.webPlugins, []);
    assert.equal(pluginList.restartRequired, false);
    assert(Array.isArray(pluginList.available), "Expected available array in plugin/list");

    const resetRes = await rpc(baseUrl, "chat/reset", {}, { cookie: cookiePair });
    assert.equal(resetRes.status, 200);
    const resetData = (await resetRes.json()).json;
    assert.notEqual(resetData.sessionId, snap.sessionId);

    const logoutRes = await rpc(baseUrl, "auth/logout", {}, { cookie: cookiePair });
    assert.equal(logoutRes.status, 200);
    const logoutCookie = (logoutRes.headers.getSetCookie?.() ?? []).join(";");
    assert.match(logoutCookie, /Max-Age=0/i);

    assert(existsSync(join(dataDir, "brain", "AGENTS.md")));
    assert(existsSync(join(dataDir, "brain", "MEMORY.md")));
    assert(existsSync(join(dataDir, "brain", ".pi", "sessions")));
    assert(existsSync(join(dataDir, "coco.sqlite")));

    console.log(
      `Smoke test passed (models=${models.length}, configured=${configured.length}, session=${snap.sessionId} -> ${resetData.sessionId}).`,
    );
  } catch (err) {
    console.error(`Smoke test failed. Server logs:\n${logs}`);
    throw err;
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
