import type { PluginConnectionStore } from "@coco/plugin-sdk/runtime";
import { eq } from "drizzle-orm";
import type { DomainDb } from "./storage/db.js";
import { pluginConnections } from "./storage/schema/index.js";

export type PluginCipher = (action: "seal" | "open", value: string) => Promise<string>;

export function createPluginConnections({ orm }: DomainDb, cipher: PluginCipher) {
  function remove(owner: string) {
    orm.delete(pluginConnections).where(eq(pluginConnections.owner, owner)).run();
  }
  function forActivation(
    owner: string,
    checksum: string,
    active: () => boolean,
  ): PluginConnectionStore {
    let generation = 0;
    function check(expected = generation) {
      if (!active() || generation !== expected) throw Error("插件连接已变更");
    }
    const read = () => {
      check();
      return orm.select().from(pluginConnections).where(eq(pluginConnections.owner, owner)).get();
    };
    return {
      has: () => Boolean(read()),
      async load() {
        const row = read();
        if (!row) return;
        const expected = generation;
        const value = await cipher("open", row.encryptedSecret);
        check(expected);
        const sealed = JSON.parse(value);
        // Do not pair a secret with a different site, account, or installed package.
        if (
          sealed.owner !== owner ||
          sealed.checksum !== checksum ||
          sealed.settings !== row.settings ||
          typeof sealed.secret !== "string"
        )
          throw Error("请重新验证插件连接");
        return { settings: JSON.parse(row.settings), secret: sealed.secret };
      },
      async save(config, secret, signal) {
        check();
        const expected = ++generation;
        const settings = JSON.stringify(config);
        const value = JSON.stringify({ owner, checksum, settings, secret });
        if (!secret || Buffer.byteLength(value) > 32768) throw Error("连接数据无效");
        signal?.throwIfAborted();
        const encryptedSecret = await cipher("seal", value);
        check(expected);
        signal?.throwIfAborted();
        // No SQLite write or open transaction until encryption has succeeded.
        orm
          .insert(pluginConnections)
          .values({ owner, settings, encryptedSecret })
          .onConflictDoUpdate({
            target: pluginConnections.owner,
            set: { settings, encryptedSecret },
          })
          .run();
      },
      clear() {
        check();
        generation++;
        remove(owner);
      },
    };
  }
  return { forActivation, remove };
}
