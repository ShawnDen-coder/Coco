import type { RendererPluginBuilder, TypedRendererPluginHost } from "@coco/plugin-sdk/renderer";
import type { DefinedComponent, defineComponent } from "@openuidev/react-lang";
import type { z } from "zod/v4";
import type { WeatherCalls, WeatherWidget } from "../contract.js";

export type ReactApi = typeof import("react");
export type CreateElement = ReactApi["createElement"];
export type WidgetOptions = { compact?: boolean; hours?: number; days?: number };
export type WidgetResult = WeatherWidget | { ok: false; error: string } | null;
export type LoadWidget = (city: string) => Promise<WidgetResult>;
export type Tool = {
  argsSummary?: string;
  output?: string;
  dataRef?: string;
  uiHint?: { retryReadParams?: { city?: unknown } };
};
type ToolCard = (props: { tool: Tool; refreshButton?: React.ReactNode }) => React.ReactNode;
type Block = (props: { closed: boolean; code: string }) => React.ReactNode;
type OpenUI = {
  z: typeof z;
  defineComponent: typeof defineComponent;
  useIsStreaming?: () => boolean;
  useDataSnapshot?: (
    dataRef: string | undefined,
    options: { limit: number },
  ) => {
    page?: { dataRef: string; data: unknown } | null;
    loading: boolean;
    expired: boolean;
    error?: string | null;
  };
};
export type Host = TypedRendererPluginHost<ReactApi, WeatherCalls, OpenUI>;
export type Builder = Omit<
  RendererPluginBuilder<unknown, unknown, Block, ToolCard>,
  "openuiComponent"
> & {
  openuiComponent<T extends z.ZodObject>(
    component: DefinedComponent<T>,
    options?: Parameters<RendererPluginBuilder["openuiComponent"]>[1],
  ): void;
};
