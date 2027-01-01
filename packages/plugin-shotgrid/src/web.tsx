import type { RendererPluginBuilder, RendererPluginFacet } from "@coco/plugin-sdk/renderer";
import {
  OP_BIND_PROJECT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  RESOURCE_PROVIDER,
  SHOTGRID_FORM_BLOCK_LANG,
} from "./contract.js";
import { createAuthCardComponent } from "./web/auth-card.js";
import { createSchemaFormComponent } from "./web/schema-form.js";
import type { FormProps, Host } from "./web/types.js";

type Block = (props: { closed: boolean; code: string }) => React.ReactNode;
type Builder = RendererPluginBuilder<unknown, unknown, Block>;
export const webFacet: RendererPluginFacet<Builder, Host> = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const React = host.React;
    const invoke = host.invokeOperation;
    const ShotGridAuthCard = createAuthCardComponent(React, invoke);
    const ShotGridSchemaForm = createSchemaFormComponent(React, invoke);

    builder.appView?.(
      {
        // Keep the original route for links in saved conversations.
        id: "workbench",
        title: "项目表格",
        presentation: "inline",
        parameters: { project: "id?", entity: "id?" },
        description:
          "仅在用户需要实时浏览项目记录时展开表格，project 传已核对的项目 ID，entity 传实体名。已有查询结果直接用 DataTable 展示，不要用链接代替结果。",
      },
      ({ renderResources, params }) =>
        renderResources?.(RESOURCE_PROVIDER, {
          scopeLabel: "项目名称或 ID",
          scopeName: "项目",
          initialScope: params.project,
          initialType: params.entity,
          async bindDefaultScope() {
            const result = await invoke(OP_BIND_PROJECT, { useDefault: true });
            if (result.outcome !== "confirmed")
              return { error: result.errorMessage || "无法读取默认项目，请检查连接和访问权限。" };
            return result.data?.projectId ? { label: `项目 #${result.data.projectId}` } : null;
          },
          async bindScope(project) {
            const result = await invoke(OP_BIND_PROJECT, { project });
            return result.outcome === "confirmed" && result.data
              ? { label: `项目 #${result.data.projectId}` }
              : { error: result.errorMessage || "无法读取项目，请检查连接和访问权限。" };
          },
        }),
    );
    builder.settingsCard?.(() => <ShotGridAuthCard embedded />);

    // Generative UI chat block renderer: ```shotgrid-form { "entity": "...", "projectId": 101, "defaults": {...} } ```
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
