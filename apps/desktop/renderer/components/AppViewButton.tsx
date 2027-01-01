import { pluginViewLink, pluginViewOwner } from "@coco/app-protocol";
import { ArrowUpRight } from "lucide-react";
import { createContext, useContext, useId, useSyncExternalStore } from "react";
import { getAppViewsVersion, resolveAppView, subscribeAppViews } from "@/lib/app-views";
import type { CocoUIAction } from "@/renderers/block-types";

/** Live conversations opt in. Previews and read-only surfaces never navigate. */
export const AppViewLinksEnabled = createContext(false);

export const AnswerEntry = createContext<{
  source: () => string;
  pending: boolean;
  onAction: (action: CocoUIAction) => void;
} | null>(null);

// One block can contain several identical drafts in different OpenUI statements.
export const AnswerStatement = createContext<string | undefined>(undefined);

export function PluginAnswerLink({
  owner,
  id,
  draft,
}: {
  owner: string;
  id: string;
  draft?: Record<string, unknown>;
}) {
  const answer = useContext(AnswerEntry);
  const statement = useContext(AnswerStatement);
  const linkId = useId();
  useSyncExternalStore(subscribeAppViews, getAppViewsVersion, getAppViewsVersion);
  const uri = pluginViewLink(owner, id);
  if (!answer || !uri) return null;
  const view = resolveAppView(uri, draft ? "draft" : undefined)?.view;
  if (view?.presentation !== "inline" || pluginViewOwner(view.route.path) !== owner)
    return <span>此入口不可用</span>;
  let seed: Record<string, unknown> | undefined;
  try {
    if (draft) {
      const json = JSON.stringify(draft);
      if (new TextEncoder().encode(json).length > 8192) throw Error();
      seed = JSON.parse(json);
    }
  } catch {
    return <span role="alert">无法读取建议值，请重新生成。</span>;
  }
  return (
    <AppViewButton
      uri={uri}
      draftLink={!!draft}
      linkKind="plugin-answer"
      pending={answer.pending}
      onAction={(action) => {
        if (action.layer === "local" && action.type === "open_view")
          answer.onAction({
            ...action,
            entry: { draft: seed, linkId, source: JSON.stringify([answer.source(), statement]) },
          });
      }}
    />
  );
}

export function AppViewButton({
  uri,
  draftLink,
  linkKind = "app-link",
  pending,
  onAction,
}: {
  uri: string;
  draftLink?: boolean;
  linkKind?: "markdown" | "openui" | "plugin-answer" | "app-link";
  pending: boolean;
  onAction: (action: CocoUIAction) => void;
}) {
  const enabled = useContext(AppViewLinksEnabled);
  useSyncExternalStore(subscribeAppViews, getAppViewsVersion, getAppViewsVersion);
  const target = resolveAppView(uri, draftLink ? "draft" : undefined);
  const opensDialog = target?.view.presentation === "dialog";
  const viewOwner = target ? (pluginViewOwner(target.view.route.path) ?? "builtin") : undefined;
  const disabledReason = !enabled
    ? "links-disabled"
    : pending
      ? "streaming"
      : !target
        ? "unresolved"
        : undefined;
  // This looks like a prose link, but opens host UI, never a browser URL.
  return (
    <button
      type="button"
      disabled={!enabled || pending || !target}
      aria-label={target ? `打开${target.view.title}` : undefined}
      aria-haspopup={opensDialog ? "dialog" : undefined}
      data-ui-kind="app-link"
      data-ui-link-kind={linkKind}
      data-ui-uri={uri}
      data-ui-owner={viewOwner ?? "unknown"}
      data-ui-presentation={target?.view.presentation}
      data-ui-disabled-reason={disabledReason}
      className="coco-app-link"
      onClick={() => onAction({ layer: "local", type: "open_view", uri })}
    >
      {target ? target.view.title : "此入口不可用"}
      {target && (
        <ArrowUpRight
          aria-hidden="true"
          className="ml-[0.1em] inline size-[0.86em] align-[-0.06em]"
        />
      )}
    </button>
  );
}
