import type { RendererPluginBuilder, RendererPluginFacet } from "@coco/plugin-sdk/renderer";
import { PLUGIN_NAME, PLUGIN_VERSION, SHOTGRID_FORM_BLOCK_LANG } from "./contract.js";
import { createAuthCardComponent } from "./web/auth-card.js";
import { createSchemaFormComponent } from "./web/schema-form.js";
import type { FormProps, Host } from "./web/types.js";
import { createWorkbenchView } from "./web/workbench.js";

type Block = (props: { closed: boolean; code: string }) => React.ReactNode;
type Builder = RendererPluginBuilder<unknown, unknown, Block>;
export const webFacet: RendererPluginFacet<Builder, Host> = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const React = host.React;
    const invoke = host.invokeOperation;
    const ShotGridAuthCard = createAuthCardComponent(React, invoke);
    const ShotGridSchemaForm = createSchemaFormComponent(React, invoke, ShotGridAuthCard);
    const Workbench = createWorkbenchView(React, invoke, ShotGridSchemaForm, ShotGridAuthCard);

    builder.appView?.(
      {
        id: "workbench",
        title: "ShotGrid 工作台",
        description: "检查 ShotGrid CLI 安装与登录，查询项目记录或预览建单。",
      },
      Workbench,
    );
    // Mounted inside Settings → 扩展 → ShotGrid instead of cluttering the primary sidebar.
    builder.settingsCard?.(() => <Workbench embedded={true} />);

    // Generative UI chat block renderer: ```shotgrid-form { "entity": "...", "projectId": 91, "defaults": {...} } ```
    builder.blockRenderer(SHOTGRID_FORM_BLOCK_LANG, (props) => {
      if (!props.closed) {
        return (
          <div className="coco-surface-card rounded-2xl px-4 py-3 text-footnote text-muted-foreground">
            正在生成 ShotGrid 建单表单...
          </div>
        );
      }
      let spec: FormProps;
      try {
        spec = JSON.parse(props.code);
        if (
          !spec ||
          typeof spec !== "object" ||
          (spec.entity !== undefined && typeof spec.entity !== "string")
        )
          throw Error("Invalid form");
      } catch {
        return (
          <div className="rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-400">
            ShotGrid 表单参数不是合法 JSON。
          </div>
        );
      }
      return (
        <ShotGridSchemaForm
          entity={spec.entity || "Ticket"}
          projectId={spec.projectId}
          defaults={spec.defaults}
          compact={true}
        />
      );
    });
  },
};

export default webFacet;
