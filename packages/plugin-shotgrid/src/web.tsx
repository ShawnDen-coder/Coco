import type { RendererPluginBuilder, RendererPluginFacet } from "@coco/plugin-sdk/renderer";
import {
  CREATE_ENTRY,
  OP_BIND_PROJECT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  RESOURCE_PROVIDER,
  SHOTGRID_FORM_BLOCK_LANG,
} from "./contract.js";
import { createAuthCardComponent } from "./web/auth-card.js";
import { createRecordViews, readCandidate } from "./web/entries.js";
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
    const ShotGridAuthCard = createAuthCardComponent(
      React,
      invoke,
      host.installCliDependency,
      host.copyText,
    );
    const ShotGridSchemaForm = createSchemaFormComponent(React, invoke);
    const { Create, Review } = createRecordViews(React, ShotGridSchemaForm);
    if (host.renderViewLink) {
      builder.appView({ id: "create", title: "核对并创建", presentation: "inline" }, Create, {
        requires: "draft",
      });
      builder.appView({ id: "review", title: "核对所选记录", presentation: "inline" }, Review, {
        requires: "selection",
      });
      if (host.openui) {
        const { z, defineComponent } = host.openui;
        builder.openuiComponent(
          defineComponent({
            name: CREATE_ENTRY.name,
            description: CREATE_ENTRY.description,
            props: z.object({
              entity: z.string(),
              projectId: z.number(),
              defaults: z.record(z.string(), z.unknown()).optional(),
            }),
            component: ({ props }) => {
              const candidate = readCandidate(props);
              if (!candidate?.entity || !candidate.projectId)
                return <span role="alert">请核对实体类型和项目 ID 后重新生成。</span>;
              return (
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {candidate.entity} · 项目 #{candidate.projectId}
                  </span>
                  {host.renderViewLink?.("create", { ...candidate }) as React.ReactNode}
                </div>
              );
            },
          }),
          { group: CREATE_ENTRY.group, example: CREATE_ENTRY.example },
        );
      }
    }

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
          selectionView: "review",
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
        const candidate = readCandidate(JSON.parse(props.code));
        if (!candidate) throw Error("Invalid form");
        spec = candidate;
      } catch {
        return (
          <div className="rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-400">
            ShotGrid 表单参数不是合法 JSON。
          </div>
        );
      }
      if (host.renderViewLink) return host.renderViewLink("create", { ...spec }) as React.ReactNode;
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
