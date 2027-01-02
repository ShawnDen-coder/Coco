import type {
  PluginInspectorTab,
  PluginInspectorTabContext,
  PluginSidebarNavItem,
  RendererPluginBuilder,
  TypedRendererPluginHost,
} from "@coco/plugin-sdk/renderer";
import type { DashboardCalls } from "../contract.js";

export type ReactApi = typeof import("react");
export type IconComponent = (props?: { size?: number; className?: string }) => React.ReactElement;
export type Host = TypedRendererPluginHost<ReactApi, DashboardCalls>;
export type Builder = RendererPluginBuilder<
  PluginSidebarNavItem<IconComponent, React.ReactElement>,
  unknown,
  unknown,
  unknown,
  unknown,
  unknown,
  () => React.ReactElement,
  (props: { params: Record<string, string>; close(): void }) => React.ReactElement,
  PluginInspectorTab<IconComponent, React.ReactElement>
>;
export type InspectorCtx = PluginInspectorTabContext;
