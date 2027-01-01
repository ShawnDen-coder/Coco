import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { localPrincipal } from "../src/domain/auth.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createPluginConnections } from "../src/domain/plugin-connections.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { signal } from "./resource-fixture.js";

const dir = join(import.meta.dirname, "../../plugin-shotgrid/dist");
const { createShotGridServerFacet } = await import(pathToFileURL(join(dir, "server.js")).href);
const owner = "studio.shotgrid";
const baseUrl = "https://fixture.example";
const login = {
  method: "script",
  baseUrl,
  scriptName: "reader",
  scriptKey: "first-private-marker",
  defaultProject: "101",
};
const replacement = { ...login, scriptKey: "second-private-marker", defaultProject: "102" };

async function setup() {
  const db = await openDomainDb({ dbPath: ":memory:" });
  onTestFinished(() => db.close());
  const controls: {
    locked?: boolean;
    verified?: boolean;
    wait?: (stage: string) => Promise<void>;
  } = {};
  // Opaque test handles, not an encryption substitute. The desktop smoke exercises safeStorage.
  const values = new Map<string, string>();
  const connections = createPluginConnections(db, async (action, value) => {
    await controls.wait?.(action);
    if (controls.locked) throw Error("locked");
    if (action === "seal") {
      const id = String(values.size + 1);
      values.set(id, value);
      return id;
    }
    const found = values.get(value);
    if (!found) throw Error("unknown");
    return found;
  });
  const operations = createOperationRegistry();
  const host = createPluginHost({ operations, connections });
  const manifest = host.loadManifestFromDir(dir, { allowReserved: true });
  const seen: NodeJS.ProcessEnv[] = [];
  const facet = createShotGridServerFacet({
    env: { SHOTGRID_READ_ONLY: "1" },
    runCli: async (args: string[], { env }: { env: NodeJS.ProcessEnv }) => {
      expect(args).toEqual(["auth", "status", "--json"]);
      seen.push(env);
      await controls.wait?.("verify");
      return {
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({
          ok: true,
          data: {
            verified: controls.verified ?? true,
            method: env.SHOTGRID_USERNAME
              ? "password"
              : env.SHOTGRID_SESSION_TOKEN
                ? "session"
                : "script",
            site: baseUrl,
          },
        }),
      };
    },
  });
  const register = (checksum = "installed") =>
    host.registerLoaded(manifest, facet, { allowReserved: true, checksum });
  register();
  const call = (op: string, input: unknown = {}, agent = false) =>
    operations.execute(`${owner}.${op}`, input, {
      principal: agent ? { ...localPrincipal(), actorId: "coco-agent" } : localPrincipal(),
      scope: `plugin:${owner}`,
    });
  const row = () => db.db.prepare("SELECT * FROM plugin_connections").get();
  return { db, controls, connections, host, seen, values, register, call, row };
}

it("restores a verified connection lazily and keeps saved settings out of agent results", async () => {
  const h = await setup();
  expect((await h.call("authConnect", login)).outcome).toBe("confirmed");
  expect(h.row()?.settings).toContain("101");
  expect(JSON.stringify(h.row())).not.toContain(login.scriptKey);
  h.host.setEnabled(owner, false);
  h.host.setEnabled(owner, true);
  expect(h.seen).toHaveLength(1);
  const status = await h.call("authStatus");
  expect(status.data).toMatchObject({
    info: { source: "saved" },
    settings: { defaultProject: "101", account: "reader" },
  });
  expect(JSON.stringify(status)).not.toContain(login.scriptKey);
  expect(h.seen.at(-1)).toMatchObject({
    SHOTGRID_SCRIPT_KEY: login.scriptKey,
    SHOTGRID_READ_ONLY: "1",
  });
  expect((await h.call("authStatus", {}, true)).data).not.toHaveProperty("settings");
  expect((await h.call("authDisconnect", {}, true)).outcome).toBe("rejected");
  expect((await h.call("authConnect", replacement, true)).outcome).toBe("rejected");
  expect((await h.call("authDisconnect")).outcome).toBe("confirmed");
  expect(h.row()).toBeUndefined();
  h.register();
  await h.call("authStatus");
  expect(h.seen.at(-1)?.SHOTGRID_SCRIPT_KEY).toBeUndefined();
});

it("keeps the previous account on verification or encryption failure and never falls back on decryption failure", async () => {
  const h = await setup();
  await h.call("authConnect", login);
  const original = h.row();
  h.controls.verified = false;
  expect((await h.call("authConnect", replacement)).outcome).toBe("rejected");
  h.controls.verified = true;
  h.controls.locked = true;
  expect((await h.call("authConnect", replacement)).outcome).toBe("rejected");
  expect(h.row()).toEqual(original);
  h.register();
  const calls = h.seen.length;
  expect((await h.call("authStatus")).data).toMatchObject({ code: "RESTORE_FAILED" });
  expect(h.seen.length).toBe(calls);
  h.controls.locked = false;
  await h.call("authStatus");
  expect(h.seen.at(-1)?.SHOTGRID_SCRIPT_KEY).toBe(login.scriptKey);
  await h.call("authConnect", replacement);
  h.register();
  await h.call("authStatus");
  expect(h.seen.at(-1)?.SHOTGRID_SCRIPT_KEY).toBe(replacement.scriptKey);
});

it("rejects a substituted package or site and allows forgetting a broken connection", async () => {
  const h = await setup();
  await h.call("authConnect", login);
  h.register("replacement");
  expect((await h.call("authStatus")).data).toMatchObject({ code: "RESTORE_FAILED" });
  h.register();
  h.db.db.exec(
    "UPDATE plugin_connections SET settings=replace(settings,'fixture.example','other.example')",
  );
  expect((await h.call("authStatus")).data).toMatchObject({ code: "RESTORE_FAILED" });
  expect(h.seen.length).toBe(1);
  await h.call("authDisconnect");
  expect(h.row()).toBeUndefined();
});

it("keeps the second factor out of storage and never restores credentials across owners", async () => {
  const h = await setup();
  await h.call("authConnect", {
    baseUrl,
    method: "password",
    username: "tester",
    password: "sample-password",
    authToken: "otp-marker",
  });
  expect([...h.values.values()].join("")).not.toContain("otp-marker");
  expect(JSON.stringify(h.row())).not.toContain("sample-password");
  h.register();
  await h.call("authStatus");
  expect(h.seen.at(-1)?.SHOTGRID_PASSWORD).toBe("sample-password");
  expect(h.seen.at(-1)?.SHOTGRID_AUTH_TOKEN).toBeUndefined();
  h.db.db.exec("UPDATE plugin_connections SET owner='other'");
  await expect(
    h.connections.forActivation("other", "installed", () => true).load(),
  ).rejects.toThrow();
});

it.each(["verify", "seal", "open"])("disconnect wins over a late %s", async (stage) => {
  const h = await setup();
  await h.call("authConnect", login);
  h.register();
  const started = signal();
  const finish = signal();
  h.controls.wait = async (step) => {
    if (step === stage) {
      started.resolve();
      await finish.promise;
    }
  };
  const request = stage === "open" ? h.call("authStatus") : h.call("authConnect", replacement);
  await started.promise;
  await h.call("authDisconnect");
  finish.resolve();
  await request;
  expect(h.row()).toBeUndefined();
  await h.call("authStatus");
  expect(h.seen.at(-1)?.SHOTGRID_SCRIPT_KEY).toBeUndefined();
});

it("does not publish a pending save from a disabled activation", async () => {
  const h = await setup();
  const started = signal();
  const finish = signal();
  h.controls.wait = async (step) => {
    if (step === "seal") {
      started.resolve();
      await finish.promise;
    }
  };
  const pending = h.call("authConnect", login);
  await started.promise;
  h.host.setEnabled(owner, false);
  h.host.setEnabled(owner, true);
  finish.resolve();
  expect((await pending).outcome).toBe("rejected");
  expect(h.row()).toBeUndefined();
});
