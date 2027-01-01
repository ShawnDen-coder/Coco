import type { UiActionStateDto } from "@/lib/orpc";
export interface InvalidatedEntityInfo {
  at: string;
  newPreimageHash?: string;
  reason: string;
}

export interface BlockRendererProps {
  lang: string;
  code: string;
  closed: boolean;
  messageId: string;
  blockIndex: number;
  sessionId?: string;
  isTurnStreaming?: boolean;
  actionStates?: Record<string, UiActionStateDto>;
  invalidatedEntities?: Record<string, InvalidatedEntityInfo>;
  onAction: (action: CocoUIAction) => void;
}

export interface ViewEntry {
  displayRows?: { id: string; items: { label: string; value: string }[] }[];
  linkId?: string;
  draft?: Record<string, unknown>;
  selection?: import("@coco/plugin-sdk/renderer").AppViewSelection;
  source?: string;
}

export type CocoUIAction =
  | { layer: "local"; type: "open_view"; uri: string; messageId?: string; entry?: ViewEntry }
  | { layer: "local"; type: "open_plugin_settings"; pluginName?: string }
  | { layer: "local"; type: "copy"; text: string }
  | { layer: "local"; type: "open_url"; url: string }
  | { layer: "local"; type: "prefill_input"; text: string }
  | {
      layer: "rpc";
      type: string;
      actionId?: string;
      cardId?: string;
      operationId?: string;
      targetScope?: string;
      entityUris?: string[];
      expectedPreimageHash?: string;
      approvalId?: string;
      label?: string;
      isWrite?: boolean;
      cardClosed?: boolean;
      cardStale?: boolean;
      cardExpired?: boolean;
      params?: Record<string, unknown>;
    }
  | {
      layer: "agent";
      id: string;
      actionType: string;
      label?: string;
      params?: Record<string, unknown>;
      formState?: Record<string, unknown>;
    };
