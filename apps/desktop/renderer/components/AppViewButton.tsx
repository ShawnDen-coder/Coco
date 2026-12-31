import { ArrowUpRight } from "lucide-react";
import { createContext, useContext, useSyncExternalStore } from "react";
import { getAppViewsVersion, resolveAppView, subscribeAppViews } from "@/lib/app-views";
import type { CocoUIAction } from "@/renderers/BlockRegistry";

/** Live conversations opt in. Previews and read-only surfaces never navigate. */
export const AppViewLinksEnabled = createContext(false);

export function AppViewButton({
  uri,
  pending,
  onAction,
}: {
  uri: string;
  pending: boolean;
  onAction: (action: CocoUIAction) => void;
}) {
  const enabled = useContext(AppViewLinksEnabled);
  useSyncExternalStore(subscribeAppViews, getAppViewsVersion, getAppViewsVersion);
  const target = resolveAppView(uri);
  const opensDialog =
    target && (target.view.kind === "preferences" || target.view.presentation === "dialog");
  // This looks like a prose link, but opens host UI, never a browser URL.
  return (
    <button
      type="button"
      disabled={!enabled || pending || !target}
      aria-label={target ? `打开${target.view.title}` : undefined}
      aria-haspopup={opensDialog ? "dialog" : undefined}
      className="coco-app-link"
      onClick={() => onAction({ layer: "local", type: "open_view", uri })}
    >
      {target ? target.view.title : "此入口不可用"}
      {target && (
        <ArrowUpRight aria-hidden="true" className="inline size-[0.85em] align-baseline" />
      )}
    </button>
  );
}
