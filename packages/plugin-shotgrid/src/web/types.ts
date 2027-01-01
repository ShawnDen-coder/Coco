import type { TypedRendererPluginHost, ViewSubmission } from "@coco/plugin-sdk/renderer";
import type { AuthState, EntityRef, RendererCalls } from "../contract.js";
export type ReactApi = typeof import("react");
type OpenUI = {
  defineComponent: typeof import("@openuidev/react-lang").defineComponent;
  z: typeof import("zod/v4").z;
};
export type Host = TypedRendererPluginHost<ReactApi, RendererCalls, OpenUI>;
export type Invoke = Host["invokeOperation"];
export interface AuthProps {
  auth?: AuthState | null;
  embedded?: boolean;
  compact?: boolean;
  onStatusChange?: (state: AuthState) => void;
}
export interface FormProps {
  submit?: ViewSubmission["submit"];
  entity?: string;
  projectId?: number;
  defaults?: Record<string, unknown>;
  compact?: boolean;
  onCreated?: (created: EntityRef) => void;
}
