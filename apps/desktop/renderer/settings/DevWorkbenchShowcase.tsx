import { Renderer } from "@openuidev/react-lang";
import { AlertCircle, CheckCircle2, Info, Sparkles, Terminal } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { getActiveOpenUILibrary } from "@/genui/library";
import type { ApprovalRecord, ToolCallView } from "@/lib/orpc";
import { ApprovalCard, PinnedToolOutputCard, ToolCard } from "@/renderers/ToolCardRegistry";

export const UI_KIT_ITEMS = [
  { id: "button", label: "Button", desc: "primary / secondary / outline / ghost / destructive" },
  { id: "badge", label: "Badge", desc: "状态与元信息标签" },
  { id: "inputs", label: "Input · Label · Select · Switch", desc: "表单与偏好设置基础控件" },
  { id: "card", label: "Card · Separator · Skeleton", desc: "承载容器、分割与骨架屏" },
  { id: "alert", label: "Alert", desc: "内联提示与错误恢复说明" },
  { id: "dialogs", label: "Dialog · AlertDialog", desc: "模态框与二次确认弹窗" },
] as const;

export type UiKitItemId = (typeof UI_KIT_ITEMS)[number]["id"];

export function UiKitShowcase({ itemId }: { itemId: UiKitItemId }) {
  const [checked, setChecked] = useState(true);
  const [smallChecked, setSmallChecked] = useState(false);
  const [selectValue, setSelectValue] = useState("openai");

  if (itemId === "button") {
    return (
      <div className="space-y-5">
        <div className="space-y-2.5">
          <h4 className="text-caption font-medium text-muted-foreground">Variants</h4>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button variant="primary">主要按钮</Button>
            <Button variant="secondary">次要按钮</Button>
            <Button variant="outline">描边按钮</Button>
            <Button variant="ghost">幽灵按钮</Button>
            <Button variant="destructive">删除记录</Button>
            <Button disabled>已禁用</Button>
          </div>
        </div>
        <Separator />
        <div className="space-y-2.5">
          <h4 className="text-caption font-medium text-muted-foreground">Sizes</h4>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button size="sm">小号 sm</Button>
            <Button size="md">默认 md</Button>
            <Button size="lg">大号 lg</Button>
            <Button size="icon" variant="outline" aria-label="终端">
              <Terminal className="h-4 w-4" />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="提示">
              <Sparkles className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (itemId === "badge") {
    return (
      <div className="flex flex-wrap items-center gap-2.5">
        <Badge>Default</Badge>
        <Badge variant="secondary">Secondary</Badge>
        <Badge variant="outline">Outline</Badge>
        <Badge variant="success">已确认</Badge>
        <Badge variant="warning">待核实</Badge>
        <Badge variant="destructive">失败</Badge>
      </div>
    );
  }

  if (itemId === "inputs") {
    return (
      <div className="max-w-md space-y-5">
        <div className="space-y-2">
          <Label htmlFor="dev-input-name">项目名称</Label>
          <Input id="dev-input-name" placeholder="例如：S01_EP03_Demo" />
        </div>

        <div className="space-y-2">
          <Label>默认 Provider</Label>
          <Select value={selectValue} onValueChange={(v) => v && setSelectValue(v)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="openai">OpenAI</SelectItem>
              <SelectItem value="anthropic">Anthropic</SelectItem>
              <SelectItem value="gemini">Google Gemini</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="dev-switch-default">自动展开工具输出</Label>
            <p className="text-caption text-muted-foreground">默认尺寸 Switch</p>
          </div>
          <Switch id="dev-switch-default" checked={checked} onCheckedChange={setChecked} />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="dev-switch-sm">紧凑模式</Label>
            <p className="text-caption text-muted-foreground">小号 sm Switch</p>
          </div>
          <Switch
            id="dev-switch-sm"
            size="sm"
            checked={smallChecked}
            onCheckedChange={setSmallChecked}
          />
        </div>
      </div>
    );
  }

  if (itemId === "card") {
    return (
      <div className="space-y-5">
        <Card className="space-y-3 p-5">
          <div className="space-y-1">
            <h4 className="text-subheadline font-semibold text-foreground">卡片标题</h4>
            <p className="text-footnote text-muted-foreground">
              使用 Coco 的 .coco-surface-card 柔和接触阴影层阶。
            </p>
          </div>
          <div className="text-footnote text-muted-foreground">正文内容与操作区域示例。</div>
          <Separator />
          <div className="flex items-center gap-2">
            <Button size="sm">确认</Button>
            <Button size="sm" variant="ghost">
              取消
            </Button>
          </div>
        </Card>

        <div className="space-y-2.5 rounded-2xl bg-muted/25 p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      </div>
    );
  }

  if (itemId === "alert") {
    return (
      <div className="space-y-3">
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>提示信息</AlertTitle>
          <AlertDescription>这是一条默认态的内联说明，不会打断当前操作流。</AlertDescription>
        </Alert>
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>连接失败</AlertTitle>
          <AlertDescription>无法读取项目列表，请检查凭据后重试。</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Dialog>
        <DialogTrigger render={<Button variant="outline">打开 Dialog</Button>} />
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑配置</DialogTitle>
            <DialogDescription>Dialog 复用 .coco-glass-sheet 毛玻璃材质。</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="dialog-sample-input">显示名称</Label>
            <Input id="dialog-sample-input" defaultValue="Coco Workspace" />
          </div>
          <DialogFooter>
            <Button variant="primary">保存更改</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="destructive">打开 AlertDialog</Button>} />
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除该记录？</AlertDialogTitle>
            <AlertDialogDescription>此操作不可撤销，关联预览将一并移除。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>保留记录</AlertDialogCancel>
            <AlertDialogAction>删除记录</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export const TOOL_CARD_PRESETS: Array<{
  id: string;
  label: string;
  desc: string;
  kind: "tool" | "pinned" | "approval";
  tool?: ToolCallView;
  approval?: ApprovalRecord;
}> = [
  {
    id: "running",
    label: "ToolCard · 运行中",
    desc: "执行中的工具调用",
    kind: "tool",
    tool: {
      toolCallId: "mock-running",
      toolName: "studio.shotgrid.find",
      argsSummary: '{"entity":"Shot","projectId":101,"limit":10}',
      output: "",
      status: "running",
    },
  },
  {
    id: "completed",
    label: "ToolCard · 已完成",
    desc: "成功返回 JSON 结果",
    kind: "tool",
    tool: {
      toolCallId: "mock-done",
      toolName: "studio.shotgrid.get",
      argsSummary: '{"entity":"Shot","id":402}',
      output: JSON.stringify(
        { id: 402, code: "010_020", status: "ip", description: "开场推镜镜头" },
        null,
        2,
      ),
      status: "completed",
      durationMs: 184,
      outcome: "confirmed",
    },
  },
  {
    id: "error",
    label: "ToolCard · 失败与恢复",
    desc: "报错并携带 recoveryHint",
    kind: "tool",
    tool: {
      toolCallId: "mock-err",
      toolName: "studio.shotgrid.update",
      argsSummary: '{"entity":"Shot","id":402,"data":{"sg_status_list":"fin"}}',
      output: "PermissionError: current session token lacks write access for Shot/402.",
      status: "error",
      durationMs: 92,
      outcome: "rejected",
      recoveryHint: "请在设置 → 扩展 → studio.shotgrid 重新连接有写权限的账号。",
    },
  },
  {
    id: "pinned",
    label: "PinnedToolOutputCard",
    desc: "结构化结果卡片",
    kind: "pinned",
    tool: {
      toolCallId: "mock-pinned",
      toolName: "bash",
      argsSummary: "git status -sb",
      output:
        "## feat/genui-dev-workbench\n M apps/desktop/renderer/settings/DevWorkbenchOverlay.tsx",
      status: "completed",
      durationMs: 41,
    },
  },
  {
    id: "approval",
    label: "ApprovalCard · 待审批",
    desc: "高风险写操作审批卡片",
    kind: "approval",
    approval: {
      approvalId: "mock-approval-1",
      turnId: "mock-turn-1",
      toolCallId: "mock-approval-call",
      toolName: "studio.shotgrid.update",
      riskLevel: "high",
      preview: '{"entity":"Shot","id":402,"data":{"sg_status_list":"rev"}}',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  },
];

export function ToolCardShowcase({
  presetId,
  onAction,
}: {
  presetId: string;
  onAction: (label: string) => void;
}) {
  const preset = TOOL_CARD_PRESETS.find((p) => p.id === presetId) ?? TOOL_CARD_PRESETS[0];
  if (!preset) return null;
  if (preset.kind === "pinned" && preset.tool) {
    return (
      <PinnedToolOutputCard
        tool={preset.tool}
        onAction={(action) => onAction(`toolAction: ${JSON.stringify(action)}`)}
      />
    );
  }
  if (preset.kind === "approval" && preset.approval) {
    return (
      <ApprovalCard
        approval={preset.approval}
        onDecision={(approvalId, decision) =>
          onAction(`approvalDecision: ${approvalId} -> ${decision}`)
        }
      />
    );
  }
  if (preset.tool) {
    return (
      <ToolCard
        tool={preset.tool}
        onAction={(action) => onAction(`toolAction: ${JSON.stringify(action)}`)}
      />
    );
  }
  return null;
}

export interface PluginMockPreset {
  id: string;
  plugin: string;
  title: string;
  desc: string;
  kind: "openui" | "jsx";
  code?: string;
}

export const PLUGIN_MOCK_PRESETS: PluginMockPreset[] = [
  {
    id: "shotgrid-schema-form",
    plugin: "studio.shotgrid",
    title: "ShotGrid · 完整建单表单",
    desc: "含 mock explain 字段、编辑与预览确认流程",
    kind: "jsx",
  },
  {
    id: "shotgrid-create-flow",
    plugin: "studio.shotgrid",
    title: "ShotGrid · 新建镜头核对流",
    desc: "组合 Card、Callout、KvList 与 ShotGridCreate 入口",
    kind: "openui",
    code: [
      'root = Card("新建镜头候选", "项目 #101 · 待用户确认", [], null, null, [notice, summary, entry])',
      'notice = Callout("info", "已根据对话填入建议值，点击下方入口打开完整字段表单。")',
      'summary = KvList([["实体", "Shot"], ["编号", "010_020"], ["描述", "开场推镜镜头"], ["状态", "wtg"]])',
      'entry = ShotGridCreate("Shot", 101, {code:"010_020", description:"开场推镜镜头"})',
    ].join("\n"),
  },
  {
    id: "shotgrid-records-table",
    plugin: "studio.shotgrid",
    title: "ShotGrid · 镜头查询快照",
    desc: "使用 Coco 内置 DataTable 展示镜头列表",
    kind: "openui",
    code: [
      'root = Card("镜头列表", "项目 #101 · 共 4 条", [], null, null, [tbl])',
      'tbl = DataTable(["编号", "名称", "状态", "负责人"], [["010_010", "全景建立", "fin", "林晨"], ["010_020", "开场推镜", "ip", "周明"], ["010_030", "角色特写", "rev", "陈安"], ["010_040", "过场转场", "wtg", "—"]])',
    ].join("\n"),
  },
  {
    id: "weather-compare",
    plugin: "weather",
    title: "Weather · 多城市天气摘要",
    desc: "用 Card + SummaryChart + DataTable 模拟天气对比",
    kind: "openui",
    code: [
      'root = Card("未来 24 小时气温对比", "mock 数据", [], null, null, [chart, note])',
      'chart = SummaryChart("最高气温 (°C)", [["上海", 18], ["北京", 9], ["深圳", 24], ["成都", 14]], "°C")',
      'note = Callout("info", "这是只读 mock 预览，可在右侧或下方直接切换真实插件组件。")',
    ].join("\n"),
  },
  {
    id: "planner-summary",
    plugin: "planner",
    title: "Planner · 今日日程概览",
    desc: "组合 Card + KvList + DiffCard 模拟排期变更",
    kind: "openui",
    code: [
      'root = Card("今日安排变更预览", "2027-01-02", [], null, null, [info, diff])',
      'info = KvList([["会议", "版本评审会"], ["时长", "45 分钟"], ["参与者", "设计 / 前端 / 客户端"]])',
      'diff = DiffCard("时间调整", [["开始时间", "14:00", "15:30"], ["会议室", "A-302", "B-201"]])',
    ].join("\n"),
  },
];

function ShotGridFormMock({ onAction }: { onAction: (label: string) => void }) {
  const [code, setCode] = useState("010_020");
  const [description, setDescription] = useState("开场推镜镜头");
  const [status, setStatus] = useState("wtg");
  const [sequence, setSequence] = useState("Sequence/12");
  const [stage, setStage] = useState<"edit" | "preview" | "done">("edit");

  if (stage === "done") {
    return (
      <div className="space-y-3">
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-success" />
          <AlertTitle>已模拟创建 Shot / 409</AlertTitle>
          <AlertDescription>
            项目 #101 · 编号 <span className="font-mono">{code}</span>（仅前端 Mock，未写入远端）
          </AlertDescription>
        </Alert>
        <Button type="button" size="sm" variant="outline" onClick={() => setStage("edit")}>
          继续编辑
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-subheadline font-semibold text-foreground">核对并创建 · Shot</h3>
          <p className="text-caption text-muted-foreground">
            项目 #101 · Mock 字段来自 studio.shotgrid.explain
          </p>
        </div>
        <Badge variant="outline">Mock 数据</Badge>
      </div>

      <Separator />

      {stage === "edit" ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="sg-mock-code">镜头编号 (code) *</Label>
            <Input id="sg-mock-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sg-mock-seq">所属场次 (sg_sequence)</Label>
            <Input
              id="sg-mock-seq"
              value={sequence}
              onChange={(e) => setSequence(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="sg-mock-desc">描述 (description)</Label>
            <Input
              id="sg-mock-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>状态 (sg_status_list)</Label>
            <Select value={status} onValueChange={(v) => v && setStatus(v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wtg">wtg · 等待开始</SelectItem>
                <SelectItem value="ip">ip · 制作中</SelectItem>
                <SelectItem value="rev">rev · 待审阅</SelectItem>
                <SelectItem value="fin">fin · 已完成</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-muted/25">
          <table className="w-full text-left text-footnote">
            <thead className="text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">字段</th>
                <th className="px-3 py-2 font-medium">拟写入值</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              <tr>
                <td className="px-3 py-2 font-mono">code</td>
                <td className="px-3 py-2 font-mono">{code}</td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-mono">sg_sequence</td>
                <td className="px-3 py-2 font-mono">{sequence}</td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-mono">description</td>
                <td className="px-3 py-2">{description}</td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-mono">sg_status_list</td>
                <td className="px-3 py-2 font-mono">{status}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        {stage === "edit" ? (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onAction(
                `studio.shotgrid.previewCreate: ${JSON.stringify({ entity: "Shot", data: { code, description, sg_status_list: status, sg_sequence: sequence } })}`,
              );
              setStage("preview");
            }}
          >
            预览变更
          </Button>
        ) : (
          <>
            <Button type="button" size="sm" variant="ghost" onClick={() => setStage("edit")}>
              返回修改
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onAction(
                  `studio.shotgrid.create (confirmed mock): ${JSON.stringify({ entity: "Shot", code })}`,
                );
                setStage("done");
              }}
            >
              确认创建
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function PluginMockShowcase({
  preset,
  library,
  onAction,
}: {
  preset: PluginMockPreset;
  library: ReturnType<typeof getActiveOpenUILibrary>;
  onAction?: (label: string) => void;
}) {
  if (preset.id === "shotgrid-schema-form") {
    return <ShotGridFormMock onAction={onAction ?? (() => {})} />;
  }
  if (preset.kind === "openui" && preset.code) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-caption text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
          <span>业务场景 Mock · {preset.plugin}</span>
        </div>
        <Renderer response={preset.code} library={library} isStreaming={false} />
      </div>
    );
  }
  return null;
}
