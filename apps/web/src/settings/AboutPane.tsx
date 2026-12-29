import { Cpu, HardDrive } from "lucide-react";
import { CocoLogo } from "@/components/CocoLogo";
import { SettingRow, SettingSection } from "./controls";

export function AboutPane() {
  return (
    <div className="mx-auto w-full max-w-[min(100%,860px)] space-y-6">
      <h2 className="text-[18px] font-semibold leading-tight tracking-[-0.02em]">关于</h2>
      <div className="flex items-center gap-3.5 py-1">
        <CocoLogo size={48} />
        <div className="space-y-0.5">
          <div className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">Coco</div>
          <div className="text-[12px] text-muted-foreground">bloub · octopus / sticker</div>
        </div>
      </div>
      <SettingSection title="运行时">
        <SettingRow
          icon={Cpu}
          label="引擎"
          control={
            <span className="font-mono text-[12px] text-muted-foreground">pi-coding-agent</span>
          }
        />
        <SettingRow
          icon={HardDrive}
          label="存储"
          control={<span className="font-mono text-[12px] text-muted-foreground">JSONL</span>}
        />
      </SettingSection>
    </div>
  );
}
