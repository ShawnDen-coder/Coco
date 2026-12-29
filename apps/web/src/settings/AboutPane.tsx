import { SettingRow, SettingSection } from "./controls";

export function AboutPane() {
  return (
    <div className="max-w-[540px] space-y-7">
      <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">关于 Coco</h2>
      <SettingSection title="信息">
        <SettingRow
          label="引擎"
          control={
            <span className="font-mono text-[12px] text-muted-foreground">pi-coding-agent</span>
          }
        />
        <SettingRow
          label="会话"
          control={<span className="text-[12px] text-muted-foreground">并发运行 · 本地 JSONL</span>}
        />
      </SettingSection>
    </div>
  );
}
