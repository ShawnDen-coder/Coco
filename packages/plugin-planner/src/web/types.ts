import type {
  PluginSidebarNavItem,
  RendererPluginBuilder,
  TypedRendererPluginHost,
} from "@coco/plugin-sdk/renderer";
import type { DefinedComponent, defineComponent } from "@openuidev/react-lang";
import type { z } from "zod/v4";
import type { PlannerCalls } from "../contract.js";

export type ReactApi = typeof import("react");
type OpenUI = { z: typeof z; defineComponent: typeof defineComponent };
type Block = (props: { closed: boolean; code: string }) => React.ReactNode;
type Nav = PluginSidebarNavItem<React.ComponentType<{ className?: string }>, React.ReactNode> & {
  ownerId?: string;
};
export type Builder = Omit<RendererPluginBuilder<Nav, unknown, Block>, "openuiComponent"> & {
  openuiComponent<T extends z.ZodObject>(
    component: DefinedComponent<T>,
    options?: Parameters<RendererPluginBuilder["openuiComponent"]>[1],
  ): void;
};

export type Host = TypedRendererPluginHost<ReactApi, PlannerCalls, OpenUI> & {
  onAskCoco?: (text: string) => void;
};
export interface PlannerCardProps {
  kind?: string;
  title?: string;
  date?: string;
  showFreeSlots?: boolean;
  filterStatus?: string;
  startDate?: string;
  days?: number;
  targetUri?: string;
}
