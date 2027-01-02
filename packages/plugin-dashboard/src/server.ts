import type { RuntimePluginFacet } from "@coco/plugin-sdk/runtime";
import {
  BENTO_LAYOUTS,
  BOARD_THEMES,
  CARD_KINDS,
  CARD_SIZES,
  type DashboardCardKind,
  type DashboardCardSize,
  type DashboardLayoutPreset,
  type DashboardThemeMode,
  OP_CREATE_BOARD,
  OP_CREATE_CARD,
  OP_CREATE_FOLDER,
  OP_DELETE_BOARD,
  OP_DELETE_CARD,
  OP_DELETE_FOLDER,
  OP_REORDER_CARDS,
  OP_STATE,
  OP_UPDATE_BOARD,
  OP_UPDATE_CARD,
  OP_UPDATE_FOLDER,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";
import { createDashboardState, normalizeTags, sanitizeConfig } from "./server/store.js";

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const optStr = (v: unknown): string | null | undefined =>
  v === null || typeof v === "string" ? v : undefined;
const reqStr = (raw: Record<string, unknown>, key: string): string | null => {
  const v = raw[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

function objectSchema<T>(
  validate: (
    raw: Record<string, unknown>,
  ) => { ok: true; data: T } | { ok: false; message: string },
) {
  return {
    safeParse(value: unknown) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { success: false as const, error: { message: "Expected an object" } };
      }
      const res = validate(value as Record<string, unknown>);
      return res.ok
        ? { success: true as const, data: res.data }
        : { success: false as const, error: { message: res.message } };
    },
  };
}

export function createDashboardServerFacet(): RuntimePluginFacet {
  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      const store = createDashboardState(builder.stateDir);

      function op<TInput, TOutput>(spec: {
        id: string;
        description: string;
        readOnly?: boolean;
        parse: (
          raw: Record<string, unknown>,
        ) => { ok: true; data: TInput } | { ok: false; message: string };
        previewKey: (input: TInput) => string;
        run: (input: TInput) => TOutput;
      }) {
        builder.operation({
          operationId: spec.id,
          description: spec.description,
          system: "dashboard",
          declaredRiskLevel: spec.readOnly ? "read" : "draft_write",
          hasWrites: !spec.readOnly,
          inputSchema: objectSchema(spec.parse),
          async preview(input) {
            return {
              targetUris: [`local:default:dashboard/${spec.previewKey(input)}` as const],
              preimageHash: "dashboard-local",
              diffs: [],
              affectedRows: 1,
            };
          },
          async execute(input) {
            try {
              return { outcome: "confirmed", data: spec.run(input) };
            } catch (err) {
              return {
                outcome: "rejected",
                errorMessage: err instanceof Error ? err.message : String(err),
              };
            }
          },
        });
      }

      const idOnly = (key: string) => (raw: Record<string, unknown>) => {
        const id = reqStr(raw, key);
        return id
          ? { ok: true as const, data: id }
          : { ok: false as const, message: `${key} is required` };
      };

      op({
        id: OP_STATE,
        description: "读取本地看板文件夹、.board 看板及 Bento 卡片状态。",
        readOnly: true,
        parse: () => ({ ok: true, data: {} }),
        previewKey: () => "state",
        run: () => store.snapshot(),
      });

      op({
        id: OP_CREATE_FOLDER,
        description: "新建看板文件夹。",
        parse: (raw) => {
          const name = str(raw.name);
          if (!name?.trim()) return { ok: false, message: "文件夹名称不能为空" };
          return { ok: true, data: { name, description: str(raw.description) } };
        },
        previewKey: (i) => i.name,
        run: (i) => store.createFolder(i),
      });

      op({
        id: OP_UPDATE_FOLDER,
        description: "重命名或更新看板文件夹。",
        parse: (raw) => {
          const folderId = reqStr(raw, "folderId");
          if (!folderId) return { ok: false, message: "folderId is required" };
          return {
            ok: true,
            data: { folderId, name: str(raw.name), description: optStr(raw.description) },
          };
        },
        previewKey: (i) => i.folderId,
        run: (i) => store.updateFolder(i),
      });

      op({
        id: OP_DELETE_FOLDER,
        description: "删除看板文件夹（里面的 .board 文件安全移回根目录）。",
        parse: idOnly("folderId"),
        previewKey: (id) => id,
        run: (id) => store.deleteFolder(id),
      });

      op({
        id: OP_CREATE_BOARD,
        description: "新建 .board 看板文件。",
        parse: (raw) => {
          const title = str(raw.title);
          if (!title?.trim()) return { ok: false, message: "看板名称不能为空" };
          return {
            ok: true,
            data: {
              title,
              folderId: optStr(raw.folderId),
              description: str(raw.description),
              tags: normalizeTags(raw.tags),
              layout: oneOf<DashboardLayoutPreset>(BENTO_LAYOUTS, raw.layout),
              theme: oneOf<DashboardThemeMode>(BOARD_THEMES, raw.theme),
              pinned: raw.pinned === true,
            },
          };
        },
        previewKey: (i) => i.title,
        run: (i) => store.createBoard(i),
      });

      op({
        id: OP_UPDATE_BOARD,
        description: "更新或移动 .board 看板文件。",
        parse: (raw) => {
          const dashboardId = reqStr(raw, "dashboardId");
          if (!dashboardId) return { ok: false, message: "dashboardId is required" };
          return {
            ok: true,
            data: {
              dashboardId,
              title: str(raw.title),
              folderId: optStr(raw.folderId),
              description: optStr(raw.description),
              tags: Array.isArray(raw.tags) ? normalizeTags(raw.tags) : undefined,
              layout: oneOf<DashboardLayoutPreset>(BENTO_LAYOUTS, raw.layout),
              theme: oneOf<DashboardThemeMode>(BOARD_THEMES, raw.theme),
              pinned: typeof raw.pinned === "boolean" ? raw.pinned : undefined,
            },
          };
        },
        previewKey: (i) => i.dashboardId,
        run: (i) => store.updateBoard(i),
      });

      op({
        id: OP_DELETE_BOARD,
        description: "删除 .board 看板文件及其内部卡片。",
        parse: idOnly("dashboardId"),
        previewKey: (id) => id,
        run: (id) => store.deleteBoard(id),
      });

      op({
        id: OP_CREATE_CARD,
        description: "向看板添加 Bento 卡片。",
        parse: (raw) => {
          const dashboardId = reqStr(raw, "dashboardId");
          const title = str(raw.title);
          const kind = oneOf<DashboardCardKind>(CARD_KINDS, raw.kind);
          if (!dashboardId) return { ok: false, message: "dashboardId is required" };
          if (!title?.trim()) return { ok: false, message: "卡片标题不能为空" };
          if (!kind) return { ok: false, message: "无效的卡片类型" };
          return {
            ok: true,
            data: {
              dashboardId,
              kind,
              title,
              size: oneOf<DashboardCardSize>(CARD_SIZES, raw.size),
              config: sanitizeConfig(raw.config),
              sourceSessionId: str(raw.sourceSessionId),
              sourceMessageId: str(raw.sourceMessageId),
            },
          };
        },
        previewKey: (i) => i.dashboardId,
        run: (i) => store.createCard(i),
      });

      op({
        id: OP_UPDATE_CARD,
        description: "编辑 Bento 卡片内容或尺寸。",
        parse: (raw) => {
          const cardId = reqStr(raw, "cardId");
          if (!cardId) return { ok: false, message: "cardId is required" };
          return {
            ok: true,
            data: {
              cardId,
              title: str(raw.title),
              kind: oneOf<DashboardCardKind>(CARD_KINDS, raw.kind),
              size: oneOf<DashboardCardSize>(CARD_SIZES, raw.size),
              config: raw.config === undefined ? undefined : sanitizeConfig(raw.config),
            },
          };
        },
        previewKey: (i) => i.cardId,
        run: (i) => store.updateCard(i),
      });

      op({
        id: OP_DELETE_CARD,
        description: "删除 Bento 卡片。",
        parse: idOnly("cardId"),
        previewKey: (id) => id,
        run: (id) => store.deleteCard(id),
      });

      op({
        id: OP_REORDER_CARDS,
        description: "调整看板内 Bento 卡片顺序。",
        parse: (raw) => {
          const dashboardId = reqStr(raw, "dashboardId");
          if (!dashboardId) return { ok: false, message: "dashboardId is required" };
          if (!Array.isArray(raw.cardIds))
            return { ok: false, message: "cardIds must be an array" };
          return {
            ok: true,
            data: {
              dashboardId,
              cardIds: raw.cardIds.filter((id): id is string => typeof id === "string"),
            },
          };
        },
        previewKey: (i) => i.dashboardId,
        run: (i) => store.reorderCards(i.dashboardId, i.cardIds),
      });
    },
  };
}

export const serverFacet = createDashboardServerFacet();
export default serverFacet;
