import {
  type AppViewIntent,
  type AppViewRoute,
  MAX_APP_VIEWS,
  matchesAppView,
  type PluginViewSpec,
  PREFERENCES_PATH,
  parseAppLink,
  pluginViewDefinition,
  type ViewPresentation,
} from "@coco/app-protocol";
import type { AppViewProps } from "@coco/plugin-sdk/renderer";
import type { ComponentType } from "react";
import { createOwnerMapRegistry } from "./owner-registry";

export type PluginView = {
  kind: "plugin";
  route: AppViewRoute;
  title: string;
  presentation: ViewPresentation;
  component: ComponentType<AppViewProps>;
};

type AppView = PluginView | { kind: "preferences"; route: AppViewRoute; title: string };
export type ResolvedAppView = { view: AppView; intent: AppViewIntent };

const views = createOwnerMapRegistry<AppView>({
  initialEntries: [
    [
      PREFERENCES_PATH,
      {
        kind: "preferences",
        title: "偏好设置",
        route: Object.freeze({ path: PREFERENCES_PATH, parameters: Object.freeze({}) }),
      },
    ],
  ],
});

export const subscribeAppViews = views.subscribe;
export const getAppViewsVersion = views.getVersion;
export const unregisterAppViewsByOwner = views.unregisterByOwner;

export function listAppViewRoutes(): AppViewRoute[] {
  return views.values().map((view) => view.route);
}

/** Validate the complete replacement before removing any live views. */
export function preparePluginViews(
  owner: string,
  declarations: readonly { spec: PluginViewSpec; component: PluginView["component"] }[],
) {
  const otherViews = views
    .values()
    .filter((view) => !view.route.path.startsWith(`plugins/${owner}/`));
  if (otherViews.length + declarations.length > MAX_APP_VIEWS)
    throw new Error("Too many registered app views");
  const pending = new Map<string, PluginView>();
  for (const { spec, component } of declarations) {
    const definition = pluginViewDefinition(owner, spec);
    const { path } = definition.route;
    if (pending.has(path)) throw new Error(`Duplicate app view: ${path}`);
    if (typeof component !== "function") throw new Error(`Invalid view component: ${path}`);
    pending.set(path, { kind: "plugin", ...definition, component });
  }
  return () => {
    for (const [path, view] of pending) views.set(path, view, owner);
  };
}

export function resolveAppView(uri: string): ResolvedAppView | null {
  const intent = parseAppLink(uri);
  if (!intent) return null;
  const view = views.get(intent.path);
  if (!view || !matchesAppView(view.route, intent)) return null;
  Object.freeze(intent.params);
  return { view, intent: Object.freeze(intent) };
}

export function isCurrentView(view: PluginView): boolean {
  return views.get(view.route.path) === view;
}
