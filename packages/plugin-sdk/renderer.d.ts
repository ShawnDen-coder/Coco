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
  /** Optional same-owner, inline destination for records explicitly selected on this page. */
  selectionView?: string;
  initialScope?: string;
  /** Called only when the link has no scope. Return null to show the picker. */
  bindDefaultScope?(): Promise<{ label: string } | { error: string } | null>;
  initialType?: string;
  bindScope(value: string): Promise<{ label: string } | { error: string }>;
}

export interface AppViewSelection {
  readonly key: string;
  readonly records: readonly Readonly<Record<string, unknown>>[];
}

/** A view entry may have multiple explicit attempts but only one confirmed write.
 * Cancellation before reservation leaves the previous status (null for a new entry).
 * A fresh preview and approval are required after rejection or failed preflight. */
export interface ViewSubmission {
  status(
    operationId: string,
  ): Promise<"pending" | "confirmed" | "unknown" | "rejected" | "not_attempted" | null>;
  submit(operationId: string, input: unknown): Promise<StepExecutionResult>;
}

export interface AppViewProps {
  /** Untrusted candidate fields, never an existing record identity or a permission. */
  readonly draft?: Readonly<Record<string, unknown>>;
  /** Separate from draft: host-redeemed, read-only values; never a write capability. */
  readonly selection?: AppViewSelection;
  /** Labels and values formatted by the same host that rendered the source table. */
  renderSelection?(): unknown;
  readonly submission?: ViewSubmission;
  /** Host-owned, read-only browser scoped to this view's owner and active session. */
  renderResources?(provider: string, options?: ResourceTableOptions): unknown;
  readonly params: AppViewIntent["params"];
  close(): void;
}

/** The host supplies React and all native capabilities; plugins need no runtime imports. */
export interface RendererPluginHost<ReactApi = unknown, OpenUI = unknown> {
  readonly React: ReactApi;
  /** Render a click-only link to this plugin's parameterless inline view inside an answer. */
  renderViewLink?(viewId: string, draft?: Record<string, unknown>): unknown;
  useTurnDataRef?(operationId: string): string | undefined;
  invokeOperation(operationId: string, input?: unknown): Promise<unknown>;
  readSnapshotPage?(dataRef: string, opts?: { offset?: number; limit?: number }): Promise<unknown>;
  copyText?(text: string): Promise<void>;
  /** Install a CLI dependency declared in this plugin's manifest into Coco's isolated tool dir. */
  installCliDependency?(
    dependencyId: string,
  ): Promise<{ ok: true; installDir: string } | { ok: false; code: string; message: string }>;
  /** Read only this plugin's completed operation previews in the surrounding answer, latest first. */
  useTurnPreviews?(operationId: string): readonly unknown[];
  /** Render an OpenUI Lang block using the host's governed OpenUI renderer. */
  renderOpenUI?(code: string, options?: { sessionId?: string; messageId?: string }): unknown;
  readonly openui?: OpenUI;
}
/** Summaries can share a row with prose or other summaries. Omit for full width. */
export type ResponseLayout = "summary" | "full";

/** Context supplied to plugin-registered right inspector panel tabs. */
export interface PluginInspectorTabContext {
  sessionId: string;
  onSendPrompt(text: string): void;
  onSelectView?(view: string): void;
}

export interface PluginInspectorTab<Icon, Node> {
  id: string;
  label: string;
  icon?: Icon;
  order?: number;
  render(ctx: PluginInspectorTabContext): Node;
}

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
  InspectorTab = unknown,
> {
  /** Register a navigation target, never an operation. The host binds the plugin name.
   * Set spec.description to share its purpose with the model. The display title stays local.
   * Context-only targets require a parameterless inline view and are excluded from plain links.
   */
  appView(
    spec: PluginViewSpec,
    component: View,
    options?: { requires: "draft" | "selection" },
  ): void;
  sidebarNavItem(item: Nav): void;
  sidebarSection(section: Section): void;
  /** Optional tab mounted inside the desktop right inspector panel alongside session overview. */
  inspectorTab?(tab: InspectorTab): void;
  /** Dedicated content syntax and historical formats only. Prefer openuiComponent for answers. */
  blockRenderer(lang: string, renderer: Block): void;
  toolCardRenderer(
    toolName: string,
    renderer: Tool,
    options?: { responseLayout?: ResponseLayout },
  ): void;
  /** Compose answer content from existing data; never start a workflow on mount. */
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
