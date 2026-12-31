import { PLUGIN_NAME, PLUGIN_VERSION, SHOTGRID_FORM_BLOCK_LANG } from "./contract.js";

import { createAuthCardComponent } from "./web/auth-card.js";
import { createSchemaFormComponent } from "./web/schema-form.js";
import { createWorkbenchView } from "./web/workbench.js";
export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const ShotGridAuthCard = createAuthCardComponent(host.React, host.invokeOperation);
    const ShotGridSchemaForm = createSchemaFormComponent(
      host.React,
      host.invokeOperation,
      ShotGridAuthCard,
    );
    const Workbench = createWorkbenchView(
      host.React,
      host.invokeOperation,
      ShotGridSchemaForm,
      ShotGridAuthCard,
    );

    builder.appView?.(
      {
        id: "workbench",
        title: "ShotGrid 工作台",
        description: "检查 ShotGrid CLI 安装与登录，查询项目记录或预览建单。",
      },
      Workbench,
    );
    // Mounted inside Settings → 扩展 → ShotGrid instead of cluttering the primary sidebar.
    builder.settingsCard?.(() => host.React.createElement(Workbench, { embedded: true }));

    // Generative UI chat block renderer: ```shotgrid-form { "entity": "...", "projectId": 91, "defaults": {...} } ```
    builder.blockRenderer(SHOTGRID_FORM_BLOCK_LANG, (props) => {
      const h = host.React.createElement;
      if (!props.closed) {
        return h(
          "div",
          {
            className:
              "coco-surface-card rounded-2xl px-4 py-3 text-footnote text-muted-foreground",
          },
          "正在生成 ShotGrid 建单表单...",
        );
      }
      let spec;
      try {
        spec = JSON.parse(props.code);
      } catch {
        return h(
          "div",
          { className: "rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-400" },
          "ShotGrid 表单参数不是合法 JSON。",
        );
      }
      return h(ShotGridSchemaForm, {
        entity: spec.entity || "Ticket",
        projectId: spec.projectId,
        defaults: spec.defaults,
        compact: true,
      });
    });
  },
};

export default webFacet;
