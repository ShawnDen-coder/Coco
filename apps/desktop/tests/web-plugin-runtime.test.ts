import { afterEach, describe, expect, it } from "vitest";
import { deactivateWebPlugin, listActivatedWebPlugins } from "../renderer/plugins/loader";
import { getWebPluginIssues, loadInstalledWebPlugins } from "../renderer/plugins/runtime";
import { getPluginSettingsCard } from "../renderer/plugins/settings-registry";

describe("web plugin runtime loader", () => {
  afterEach(() => {
    for (const p of listActivatedWebPlugins()) {
      deactivateWebPlugin(p.name);
    }
  });

  it("retains the live card on invalid saves and ignores superseded imports", async () => {
    const name = "acme.preview";
    const version = "1.0.0";
    const load = (revision: string, beforeImport?: () => Promise<void>) =>
      loadInstalledWebPlugins({
        force: true,
        listPlugins: async () => [
          {
            name,
            version,
            title: "Preview",
            entryUrl: `coco://app/plugins/${name}/${revision}/web.js`,
          },
        ],
        importModule: async () => {
          await beforeImport?.();
          return {
            default: {
              name,
              version,
              declare(builder: { settingsCard: (render: () => string) => void }) {
                if (revision === "bad") throw new Error("invalid revision");
                builder.settingsCard(() => revision);
              },
            },
          };
        },
      });
    await load("initial");
    expect((await load("bad")).issues).toHaveLength(1);
    expect(getPluginSettingsCard(name)?.()).toBe("initial");
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const slow = load("slow", () => {
      started.resolve();
      return pending.promise;
    });
    await started.promise;
    await load("latest");
    pending.resolve();
    await slow;
    expect(getPluginSettingsCard(name)?.()).toBe("latest");
    expect(getWebPluginIssues()).toEqual([]);
  });

  it("loads valid web plugins and isolates failures from broken plugins", async () => {
    const result = await loadInstalledWebPlugins({
      force: true,
      listPlugins: async () => [
        {
          name: "acme.runtime-ok",
          version: "0.1.0",
          title: "OK",
          entryUrl: "coco://app/plugins/acme.runtime-ok/web.js",
        },
        {
          name: "acme.runtime-bad",
          version: "0.1.0",
          title: "Bad",
          entryUrl: "coco://app/plugins/acme.runtime-bad/web.js",
        },
      ],
      importModule: async (url) => {
        expect(url).toMatch(/^coco:\/\/app\/plugins\//);
        if (url.includes("acme.runtime-bad")) {
          return {
            default: {
              name: "acme.wrong-name",
              version: "0.1.0",
              declare() {},
            },
          };
        }
        return {
          default: {
            name: "acme.runtime-ok",
            version: "0.1.0",
            declare() {},
          },
        };
      },
    });

    expect(result.loaded).toEqual(["acme.runtime-ok"]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.name).toBe("acme.runtime-bad");
    expect(getWebPluginIssues()[0]?.name).toBe("acme.runtime-bad");
  });
});
