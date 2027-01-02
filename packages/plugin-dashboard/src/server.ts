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

function isKind(v: unknown): v is DashboardCardKind {
  return typeof v === "string" && (CARD_KINDS as readonly string[]).includes(v);
}

function isSize(v: unknown): v is DashboardCardSize {
  return typeof v === "string" && (CARD_SIZES as readonly string[]).includes(v);
}

function isLayout(v: unknown): v is DashboardLayoutPreset {
  return typeof v === "string" && (BENTO_LAYOUTS as readonly string[]).includes(v);
}

function isTheme(v: unknown): v is DashboardThemeMode {
  return typeof v === "string" && (BOARD_THEMES as readonly string[]).includes(v);
}

function previewFor(id: string) {
  return {
    targetUris: [`local:default:dashboard/${id}` as const],
    preimageHash: "dashboard-local",
    diffs: [],
    affectedRows: 1,
  };
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createDashboardServerFacet(): RuntimePluginFacet {
  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      const store = createDashboardState(builder.stateDir);

      builder.operation({
        operationId: OP_STATE,
        description: "读取本地看板文件夹、.board 看板及 Bento 卡片状态。",
        system: "dashboard",
        declaredRiskLevel: "read",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        async preview() {
          return previewFor("state");
        },
        async execute() {
          return { outcome: "confirmed", data: store.snapshot() };
        },
      });

      builder.operation({
        operationId: OP_CREATE_FOLDER,
        description: "新建看板文件夹。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.name !== "string" || !raw.name.trim()) {
            return { ok: false, message: "文件夹名称不能为空" };
          }
          return {
            ok: true,
            data: {
              name: raw.name,
              description: typeof raw.description === "string" ? raw.description : undefined,
            },
          };
        }),
        async preview(input) {
          return previewFor(input.name);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.createFolder(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_UPDATE_FOLDER,
        description: "重命名或更新看板文件夹。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.folderId !== "string" || !raw.folderId.trim()) {
            return { ok: false, message: "folderId is required" };
          }
          return {
            ok: true,
            data: {
              folderId: raw.folderId.trim(),
              name: typeof raw.name === "string" ? raw.name : undefined,
              description:
                raw.description === null || typeof raw.description === "string"
                  ? raw.description
                  : undefined,
            },
          };
        }),
        async preview(input) {
          return previewFor(input.folderId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.updateFolder(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_DELETE_FOLDER,
        description: "删除看板文件夹（里面的 .board 文件安全移回根目录）。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.folderId !== "string" || !raw.folderId.trim()) {
            return { ok: false, message: "folderId is required" };
          }
          return { ok: true, data: { folderId: raw.folderId.trim() } };
        }),
        async preview(input) {
          return previewFor(input.folderId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.deleteFolder(input.folderId) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_CREATE_BOARD,
        description: "新建 .board 看板文件。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.title !== "string" || !raw.title.trim()) {
            return { ok: false, message: "看板名称不能为空" };
          }
          return {
            ok: true,
            data: {
              title: raw.title,
              folderId:
                raw.folderId === null || typeof raw.folderId === "string"
                  ? raw.folderId
                  : undefined,
              description: typeof raw.description === "string" ? raw.description : undefined,
              tags: normalizeTags(raw.tags),
              layout: isLayout(raw.layout) ? raw.layout : undefined,
              theme: isTheme(raw.theme) ? raw.theme : undefined,
              pinned: raw.pinned === true,
            },
          };
        }),
        async preview(input) {
          return previewFor(input.title);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.createBoard(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_UPDATE_BOARD,
        description: "更新或移动 .board 看板文件。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.dashboardId !== "string" || !raw.dashboardId.trim()) {
            return { ok: false, message: "dashboardId is required" };
          }
          return {
            ok: true,
            data: {
              dashboardId: raw.dashboardId.trim(),
              title: typeof raw.title === "string" ? raw.title : undefined,
              folderId:
                raw.folderId === null || typeof raw.folderId === "string"
                  ? raw.folderId
                  : undefined,
              description:
                raw.description === null || typeof raw.description === "string"
                  ? raw.description
                  : undefined,
              tags: Array.isArray(raw.tags) ? normalizeTags(raw.tags) : undefined,
              layout: isLayout(raw.layout) ? raw.layout : undefined,
              theme: isTheme(raw.theme) ? raw.theme : undefined,
              pinned: typeof raw.pinned === "boolean" ? raw.pinned : undefined,
            },
          };
        }),
        async preview(input) {
          return previewFor(input.dashboardId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.updateBoard(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_DELETE_BOARD,
        description: "删除 .board 看板文件及其内部卡片。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.dashboardId !== "string" || !raw.dashboardId.trim()) {
            return { ok: false, message: "dashboardId is required" };
          }
          return { ok: true, data: { dashboardId: raw.dashboardId.trim() } };
        }),
        async preview(input) {
          return previewFor(input.dashboardId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.deleteBoard(input.dashboardId) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_CREATE_CARD,
        description: "向看板添加 Bento 卡片。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.dashboardId !== "string" || !raw.dashboardId.trim()) {
            return { ok: false, message: "dashboardId is required" };
          }
          if (typeof raw.title !== "string" || !raw.title.trim()) {
            return { ok: false, message: "卡片标题不能为空" };
          }
          if (!isKind(raw.kind)) {
            return { ok: false, message: "无效的卡片类型" };
          }
          return {
            ok: true,
            data: {
              dashboardId: raw.dashboardId.trim(),
              kind: raw.kind,
              title: raw.title,
              size: isSize(raw.size) ? raw.size : undefined,
              config: sanitizeConfig(raw.config),
              sourceSessionId:
                typeof raw.sourceSessionId === "string" ? raw.sourceSessionId : undefined,
              sourceMessageId:
                typeof raw.sourceMessageId === "string" ? raw.sourceMessageId : undefined,
            },
          };
        }),
        async preview(input) {
          return previewFor(input.dashboardId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.createCard(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_UPDATE_CARD,
        description: "编辑 Bento 卡片内容或尺寸。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.cardId !== "string" || !raw.cardId.trim()) {
            return { ok: false, message: "cardId is required" };
          }
          return {
            ok: true,
            data: {
              cardId: raw.cardId.trim(),
              title: typeof raw.title === "string" ? raw.title : undefined,
              kind: isKind(raw.kind) ? raw.kind : undefined,
              size: isSize(raw.size) ? raw.size : undefined,
              config: raw.config === undefined ? undefined : sanitizeConfig(raw.config),
            },
          };
        }),
        async preview(input) {
          return previewFor(input.cardId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.updateCard(input) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_DELETE_CARD,
        description: "删除 Bento 卡片。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.cardId !== "string" || !raw.cardId.trim()) {
            return { ok: false, message: "cardId is required" };
          }
          return { ok: true, data: { cardId: raw.cardId.trim() } };
        }),
        async preview(input) {
          return previewFor(input.cardId);
        },
        async execute(input) {
          try {
            return { outcome: "confirmed", data: store.deleteCard(input.cardId) };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });

      builder.operation({
        operationId: OP_REORDER_CARDS,
        description: "调整看板内 Bento 卡片顺序。",
        system: "dashboard",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (typeof raw.dashboardId !== "string" || !raw.dashboardId.trim()) {
            return { ok: false, message: "dashboardId is required" };
          }
          if (!Array.isArray(raw.cardIds)) {
            return { ok: false, message: "cardIds must be an array" };
          }
          return {
            ok: true,
            data: {
              dashboardId: raw.dashboardId.trim(),
              cardIds: raw.cardIds.filter((id): id is string => typeof id === "string"),
            },
          };
        }),
        async preview(input) {
          return previewFor(input.dashboardId);
        },
        async execute(input) {
          try {
            return {
              outcome: "confirmed",
              data: store.reorderCards(input.dashboardId, input.cardIds),
            };
          } catch (err) {
            return { outcome: "rejected", errorMessage: toErrorMessage(err) };
          }
        },
      });
    },
  };
}

export const serverFacet = createDashboardServerFacet();
export default serverFacet;
