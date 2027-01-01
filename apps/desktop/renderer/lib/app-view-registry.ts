import {
  type AppViewIntent,
  type AppViewRoute,
  builtinViewRoute,
  MAX_APP_VIEWS,
  matchesAppView,
  type PluginViewSpec,
  parseAppLink,
  pluginViewDefinition,
  pluginViewOwner,
  type ViewPresentation,
} from "@coco/app-protocol";
import type { AppViewProps } from "@coco/plugin-sdk/renderer";
import type { ComponentType } from "react";
import { createOwnerMapRegistry } from "./owner-registry";

export type PluginView = {
  kind: "plugin";
  requires?: "draft" | "selection";
  route: AppViewRoute;
  title: string;
  presentation: ViewPresentation;
  component: ComponentType<AppViewProps>;
};

/** Local navigation bindings never cross the renderer boundary. */
export interface BuiltinViewSpec<Host> {
  path: string;
  title: string;
  hint: string;
  open: (host: Host) => void;
}

export function createAppViewRegistry<Host>(builtins: readonly BuiltinViewSpec<Host>[]) {
  type AppView =
    | PluginView
    | {
        kind: "builtin";
        route: AppViewRoute;
        title: string;
        presentation: "dialog";
        open: (host: Host) => void;
      };
  if (builtins.length > MAX_APP_VIEWS) throw new Error("Too many registered app views");
  const views = createOwnerMapRegistry<AppView>();
  for (const { path, title, hint, open } of builtins) {
    const route = builtinViewRoute(path, hint);
    if (views.get(path)) throw new Error(`Duplicate app view: ${path}`);
    views.set(path, Object.freeze({ kind: "builtin", route, title, presentation: "dialog", open }));
  }

  function listAppViewRoutes(): AppViewRoute[] {
    return views
      .values()
      .filter((view) => view.kind !== "plugin" || !view.requires)
      .map((view) => view.route);
  }

  function listAllAppViews(): Array<{
    kind: "builtin" | "plugin";
    ownerId: string;
    title: string;
    presentation: ViewPresentation;
    requires?: PluginView["requires"];
    route: AppViewRoute;
  }> {
    return views.entries().map(({ value, ownerId }) => ({
      kind: value.kind,
      ownerId:
        value.kind === "builtin"
          ? "builtin"
          : (ownerId ?? pluginViewOwner(value.route.path) ?? "plugin"),
      title: value.title,
      presentation: value.presentation,
      requires: value.kind === "plugin" ? value.requires : undefined,
      route: value.route,
    }));
  }

  /** Validate the complete replacement before removing any live views. */
  function preparePluginViews(
    owner: string,
    declarations: readonly {
      spec: PluginViewSpec;
      component: PluginView["component"];
      requires?: PluginView["requires"];
    }[],
  ) {
    const otherViews = views
      .values()
      .filter((view) => view.kind !== "plugin" || pluginViewOwner(view.route.path) !== owner);
    if (otherViews.length + declarations.length > MAX_APP_VIEWS)
      throw new Error("Too many registered app views");
    const pending = new Map<string, PluginView>();
    for (const { spec, component, requires } of declarations) {
      const definition = pluginViewDefinition(owner, spec);
      const { path } = definition.route;
      if (pending.has(path)) throw new Error(`Duplicate app view: ${path}`);
      if (typeof component !== "function") throw new Error(`Invalid view component: ${path}`);
      if (
        requires !== undefined &&
        (!["selection", "draft"].includes(requires) ||
          definition.presentation !== "inline" ||
          Object.keys(definition.route.parameters).length)
      )
        throw Error("Invalid contextual view");
      pending.set(path, { kind: "plugin", ...definition, component, requires });
    }
    return () => {
      for (const [path, view] of pending) views.set(path, view, owner);
    };
  }

  function resolveAppView(
    uri: string,
    context?: PluginView["requires"],
  ): { view: AppView; intent: AppViewIntent } | null {
    const intent = parseAppLink(uri);
    if (!intent) return null;
    const view = views.get(intent.path);
    if (
      !view ||
      (view.kind === "plugin" && view.requires !== context) ||
      !matchesAppView(view.route, intent)
    )
      return null;
    Object.freeze(intent.params);
    return { view, intent: Object.freeze(intent) };
  }

  function isCurrentView(view: PluginView): boolean {
    return views.get(view.route.path) === view;
  }

  return {
    subscribeAppViews: views.subscribe,
    getAppViewsVersion: views.getVersion,
    unregisterAppViewsByOwner: views.unregisterByOwner,
    listAppViewRoutes,
    listAllAppViews,
    preparePluginViews,
    resolveAppView,
    isCurrentView,
  };
}
