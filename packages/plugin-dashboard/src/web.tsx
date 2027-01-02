import type { RendererPluginFacet } from "@coco/plugin-sdk/renderer";
import { PLUGIN_NAME, PLUGIN_VERSION } from "./contract.js";
import { createDashboardBrowser } from "./web/browser.js";
import { createDashboardIcons } from "./web/icons.js";
import { createDashboardInspector } from "./web/inspector.js";
import { createDashboardStore } from "./web/store.js";
import type { Builder, Host } from "./web/types.js";

export const webFacet: RendererPluginFacet<Builder, Host> = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const React = host.React;
    const icons = createDashboardIcons(React);
    const store = createDashboardStore(host);
    const Browser = createDashboardBrowser(React, host, store);
    const Inspector = createDashboardInspector(React, host, store);

    builder.appView?.(
      {
        id: "dashboard",
        title: "看板",
        presentation: "workspace",
        parameters: {},
        description: "打开看板文件夹与 .board 浮窗画布。",
      },
      () => <Browser />,
    );

    builder.sidebarNavItem({
      id: "dashboard",
      label: "看板",
      description: "按文件夹管理 .board 看板与 Bento 卡片。",
      icon: icons.LayoutGrid,
      defaultVisible: true,
      order: 16,
      renderView: () => <Browser />,
      onSelect: (ctx) => {
        ctx.onSelectView?.("dashboard");
        ctx.closeMobileDrawer?.();
      },
      isActive: (ctx) => ctx.activeView === "dashboard",
    });

    builder.inspectorTab?.({
      id: "dashboard_bento",
      label: "看板",
      icon: icons.LayoutGrid,
      order: 10,
      render: (ctx) => <Inspector ctx={ctx} />,
    });
  },
};

export default webFacet;
