import type { TypedRendererPluginHost } from "@coco/plugin-sdk/renderer";
import type { AuthState, EntityRef, WorkbenchCalls } from "../contract.js";
export type ReactApi = typeof import("react");
export type Host = TypedRendererPluginHost<ReactApi, WorkbenchCalls>;
export type Invoke = Host["invokeOperation"];
export interface AuthProps {
  auth?: AuthState | null;
  embedded?: boolean;
  compact?: boolean;
  onStatusChange?: (state: AuthState) => void;
}
export interface FormProps {
  entity?: string;
  projectId?: number;
  defaults?: Record<string, unknown>;
  compact?: boolean;
  hideAuthCard?: boolean;
  onCreated?: (created: EntityRef) => void;
}
