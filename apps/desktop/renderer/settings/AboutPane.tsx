import { Check, Copy, Cpu, HardDrive, Monitor, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { CocoLogo } from "@/components/CocoLogo";
import { Button } from "@/components/ui/button";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import { SettingRow, SettingSection } from "./controls";

export function AboutPane() {
  const [copied, setCopied] = useState(false);
  const platform =
    typeof window !== "undefined" && window.cocoDesktop?.platform
      ? window.cocoDesktop.platform
      : typeof navigator !== "undefined"
        ? navigator.platform
        : "unknown";
  const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyDiagnostics = async () => {
    const info = [
      "App: Coco (ADE Desktop)",
      "Runtime: pi-coding-agent (embedded utility process)",
      "Storage: SQLite (WAL) + JSONL sessions",
      `Platform: ${platform}`,
      `UserAgent: ${userAgent}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(info);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="w-full space-y-5">
      <h2 className="pr-10 text-[18px] font-semibold leading-6 tracking-[-0.02em]">关于</h2>
      <div className="flex flex-wrap items-center justify-between gap-4 py-1">
        <div className="flex items-center gap-3.5">
          <CocoLogo size={48} />
          <div className="space-y-0.5">
            <div className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              Coco
            </div>
            <div className="text-[12px] text-muted-foreground">
              本地 Agentic Desktop Environment 底座
            </div>
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void copyDiagnostics()}>
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copied ? "已复制诊断信息" : "复制诊断信息"}
        </Button>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <SettingSection title="运行时">
          <SettingRow
            icon={Cpu}
            label="引擎"
            control={
              <span data-text-selectable className="font-mono text-[12px] text-muted-foreground">
                pi-coding-agent
              </span>
            }
          />
          <SettingRow
            icon={HardDrive}
            label="存储"
            control={
              <span data-text-selectable className="font-mono text-[12px] text-muted-foreground">
                SQLite (WAL) + JSONL
              </span>
            }
          />
        </SettingSection>

        <SettingSection title="环境与隔离">
          <SettingRow
            icon={Monitor}
            label="运行平台"
            control={
              <span data-text-selectable className="font-mono text-[12px] text-muted-foreground">
                {platform}
              </span>
            }
          />
          <SettingRow
            icon={Shield}
            label="渲染沙箱"
            control={
              <span data-text-selectable className="font-mono text-[12px] text-muted-foreground">
                Context Isolation + oRPC
              </span>
            }
          />
        </SettingSection>
      </div>
    </div>
  );
}
