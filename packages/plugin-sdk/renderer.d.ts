import type { AppViewIntent, PluginViewSpec } from "@coco/app-protocol";

import type { StepExecutionResult } from "./runtime.js";

/** Optional local contract for calls from a plugin to its own server.
 * The server still validates every payload; these types grant no permissions. */
export type TypedRendererPluginHost<
  ReactApi,
  Calls extends Record<keyof Calls, { input: unknown; output: unknown }>,
  OpenUI = unknown,
> = Omit<RendererPluginHost<ReactApi, OpenUI>, "invokeOperation"> & {
  invokeOperation<K extends keyof Calls & string>(
    operationId: K,
    input: Calls[K]["input"],
  ): Promise<StepExecutionResult<Calls[K]["output"]>>;
};

/** Optional scope picker for a read-only resource table. Hints never grant access. */
export interface ResourceTableOptions {
  scopeLabel: string;
  scopeName?: string;
  initialScope?: string;
  /** Called only when the link has no scope. Return null to show the picker. */
  bindDefaultScope?(): Promise<{ label: string } | { error: string } | null>;
  initialType?: string;
  bindScope(value: string): Promise<{ label: string } | { error: string }>;
}

export interface AppViewProps {
  /** Host-owned, read-only browser scoped to this view's owner and active session. */
  renderResources?(provider: string, options?: ResourceTableOptions): unknown;
  readonly params: AppViewIntent["params"];
  close(): void;
}

/** The host supplies React and all native capabilities; plugins need no runtime imports. */
export interface RendererPluginHost<ReactApi = unknown, OpenUI = unknown> {
  readonly React: ReactApi;
  invokeOperation(operationId: string, input?: unknown): Promise<unknown>;
  readSnapshotPage?(dataRef: string, opts?: { offset?: number; limit?: number }): Promise<unknown>;
  copyText?(text: string): Promise<void>;
  /** Read only this plugin's completed operation previews in the surrounding answer, latest first. */
  useTurnPreviews?(operationId: string): readonly unknown[];
  readonly openui?: OpenUI;
}
/** Summaries can share a row with prose or other summaries. Omit for full width. */
export type ResponseLayout = "summary" | "full";

/** Navigation subset available to plugins without importing desktop implementation types. */
export interface PluginSidebarContext {
  activeView?: string;
  onSelectView?(view: string): void;
  closeMobileDrawer(): void;
}

export interface PluginSidebarNavItem<Icon, Node> {
  id: string;
  label: string;
  description?: string;
  icon: Icon;
  defaultVisible: boolean;
  order: number;
  renderView?(): Node;
  onSelect(ctx: PluginSidebarContext): void;
  isActive?(ctx: PluginSidebarContext): boolean;
}

export interface RendererPluginBuilder<
  Nav = unknown,
  Section = unknown,
  Block = unknown,
  Tool = unknown,
  Component = unknown,
  Action = unknown,
  Settings = () => unknown,
  View = (props: AppViewProps) => unknown,
> {
  /** Register a navigation target, never an operation. The host binds the plugin name.
   * Set spec.description to share its purpose with the model. The display title stays local.
   */
  appView(spec: PluginViewSpec, component: View): void;
  sidebarNavItem(item: Nav): void;
  sidebarSection(section: Section): void;
  blockRenderer(lang: string, renderer: Block): void;
  toolCardRenderer(
    toolName: string,
    renderer: Tool,
    options?: { responseLayout?: ResponseLayout },
  ): void;
  openuiComponent(
    component: Component,
    options?: {
      slots?: string[];
      selfFramed?: boolean;
      responseLayout?: ResponseLayout;
      group?: string;
      example?: string;
    },
  ): void;
  openuiAction(action: Action): void;
  settingsCard(renderer: Settings): void;
}
export interface RendererPluginFacet<Builder = RendererPluginBuilder, Host = RendererPluginHost> {
  name: string;
  version: string;
  declare(builder: Builder, host: Host): void;
}
