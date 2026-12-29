import { randomUUID } from "node:crypto";
import {
  OP_ADD_NOTE,
  OP_LIST_NOTES,
  OP_REMOVE_NOTE,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";

function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) {
        return { success: false, error: { message: result.message } };
      }
      return { success: true, data: result.data };
    },
  };
}

// Keep sample notes in memory so the installed plugin directory stays read-only
// and its SHA-256 lockfile checksum remains untouched.
const notes = [
  {
    id: "welcome",
    text: "欢迎使用 Coco 插件样板！你可以在此添加或删除便签。",
    createdAt: new Date().toISOString(),
  },
];

export const serverFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder) {
    builder.operation({
      operationId: OP_LIST_NOTES,
      description: "列出当前便签列表",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:acme.hello-notes"],
        preimageHash: "mem",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async () => ({ outcome: "confirmed", data: { notes: [...notes] } }),
    });

    builder.operation({
      operationId: OP_ADD_NOTE,
      description: "新增一条便签",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: true,
      inputSchema: objectSchema((raw) => {
        const text = typeof raw.text === "string" ? raw.text.trim() : "";
        if (!text) return { ok: false, message: "便签内容不能为空" };
        if (text.length > 500) return { ok: false, message: "便签内容不能超过 500 字" };
        return { ok: true, data: { text } };
      }),
      preview: async (input) => ({
        targetUris: ["coco:plugin:acme.hello-notes/notes"],
        preimageHash: "mem",
        diffs: [
          {
            targetUri: "coco:plugin:acme.hello-notes/notes",
            field: "notes",
            before: null,
            after: input.text,
          },
        ],
        affectedRows: 1,
      }),
      execute: async (input) => {
        const note = { id: randomUUID(), text: input.text, createdAt: new Date().toISOString() };
        notes.unshift(note);
        return { outcome: "confirmed", data: { note, notes: [...notes] } };
      },
    });

    builder.operation({
      operationId: OP_REMOVE_NOTE,
      description: "删除一条便签",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: true,
      inputSchema: objectSchema((raw) => {
        const id = typeof raw.id === "string" ? raw.id.trim() : "";
        if (!id) return { ok: false, message: "缺少便签 ID" };
        return { ok: true, data: { id } };
      }),
      preview: async (input) => ({
        targetUris: [`coco:plugin:acme.hello-notes/note/${input.id}`],
        preimageHash: "mem",
        diffs: [],
        affectedRows: 1,
      }),
      execute: async (input) => {
        const idx = notes.findIndex((item) => item.id === input.id);
        if (idx !== -1) notes.splice(idx, 1);
        return { outcome: "confirmed", data: { notes: [...notes] } };
      },
    });
  },
};

export default serverFacet;
