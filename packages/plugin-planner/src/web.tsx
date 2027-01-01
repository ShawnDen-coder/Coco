import type { RendererPluginFacet } from "@coco/plugin-sdk/renderer";
import {
  PLANNER_BLOCK_LANG,
  PLANNER_OPENUI_COMPONENTS,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";
import { createPlannerIcons } from "./web/icons.js";
import { createPlannerOpenUICards } from "./web/openui-cards.js";
import type { Builder, Host, PlannerCardProps } from "./web/types.js";
import { createPlannerWorkbench } from "./web/workbench.js";

function getSpec(name: string) {
  return PLANNER_OPENUI_COMPONENTS.find((c) => c.name === name);
}

function getSpecRegistrationOpts(name: string) {
  const spec = getSpec(name);
  return {
    selfFramed: true,
    ...(spec?.group ? { group: spec.group } : {}),
    ...(spec?.example ? { example: spec.example } : {}),
  };
}

export const webFacet: RendererPluginFacet<Builder, Host> = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const React = host.React;
    const icons = createPlannerIcons(React);
    const Workbench = createPlannerWorkbench(host.React, host);
    const cards = createPlannerOpenUICards(host.React, host);
    builder.appView?.(
      {
        id: "planner",
        title: "日程与看板",
        presentation: "workspace",
        parameters: { date: "date?" },
        description: "打开完整日历与看板，管理本地计划。仅查询日程时使用本次查询结果。",
      },
      ({ params }) => <Workbench initialDate={params.date} />,
    );

    builder.sidebarNavItem({
      id: "planner",
      label: "日程与看板",
      description: "查看日历和看板，调整本地计划。",
      icon: icons.CalendarRange,
      defaultVisible: true,
      order: 45,
      ownerId: PLUGIN_NAME,
      renderView: () => <Workbench />,
      onSelect: (ctx) => {
        ctx.onSelectView?.("planner");
        ctx.closeMobileDrawer?.();
      },
      isActive: (ctx) => ctx.activeView === "planner",
    });

    // Older messages share the same answer components and snapshot policy.
    builder.blockRenderer(PLANNER_BLOCK_LANG, (props) => {
      if (!props.closed) return <span role="status">正在生成日程…</span>;
      let spec: PlannerCardProps;
      try {
        spec = JSON.parse(props.code);
        if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw Error();
      } catch {
        return <span role="alert">无法读取日程参数，请重新查询。</span>;
      }
      if (spec.kind === "board") {
        return (
          <cards.BoardCard title={spec.title} date={spec.date} filterStatus={spec.filterStatus} />
        );
      }
      if (spec.kind === "gantt") {
        return <cards.GanttCard title={spec.title} startDate={spec.startDate} days={spec.days} />;
      }
      return (
        <cards.AgendaCard
          title={spec.title}
          date={spec.date}
          showFreeSlots={spec.showFreeSlots !== false}
        />
      );
    });

    // Composable OpenUI Lang components (shared with server prompt via `PLANNER_OPENUI_COMPONENTS`).
    if (host.openui?.defineComponent && host.openui?.z && builder.openuiComponent) {
      const { defineComponent, z } = host.openui;

      builder.openuiComponent(
        defineComponent({
          name: "PlannerAgenda",
          description: getSpec("PlannerAgenda")?.description ?? "PlannerAgenda",
          props: z.object({
            title: z.string(),
            date: z.string().nullable().optional(),
            showFreeSlots: z.boolean().nullable().optional(),
          }),
          component: ({ props }) => (
            <cards.AgendaCard
              title={props.title}
              date={props.date ?? undefined}
              showFreeSlots={props.showFreeSlots !== false}
            />
          ),
        }),
        getSpecRegistrationOpts("PlannerAgenda"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "PlannerBoard",
          description: getSpec("PlannerBoard")?.description ?? "PlannerBoard",
          props: z.object({
            title: z.string(),
            date: z.string().nullable().optional(),
            filterStatus: z.string().nullable().optional(),
          }),
          component: ({ props }) => (
            <cards.BoardCard
              title={props.title}
              date={props.date ?? undefined}
              filterStatus={props.filterStatus ?? undefined}
            />
          ),
        }),
        getSpecRegistrationOpts("PlannerBoard"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "PlannerGantt",
          description: getSpec("PlannerGantt")?.description ?? "PlannerGantt",
          props: z.object({
            title: z.string(),
            startDate: z.string().nullable().optional(),
            days: z.number().nullable().optional(),
          }),
          component: ({ props }) => (
            <cards.GanttCard
              title={props.title}
              startDate={props.startDate ?? undefined}
              days={props.days ?? 7}
            />
          ),
        }),
        getSpecRegistrationOpts("PlannerGantt"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "PlannerSlotPicker",
          description: getSpec("PlannerSlotPicker")?.description ?? "PlannerSlotPicker",
          props: z.object({
            title: z.string(),
            targetUri: z.string(),
            date: z.string().nullable().optional(),
          }),
          component: ({ props }) => (
            <cards.SlotPickerCard
              title={props.title}
              targetUri={props.targetUri}
              date={props.date ?? undefined}
            />
          ),
        }),
        getSpecRegistrationOpts("PlannerSlotPicker"),
      );
    }
  },
};

export default webFacet;
