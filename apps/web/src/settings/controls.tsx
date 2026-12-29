import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Switch } from "@/components/ui/switch";

/** Clean switch control backed by ReUI/Base UI Switch primitive. */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <Switch
      checked={checked}
      onCheckedChange={(next) => onChange(Boolean(next))}
      aria-label={label}
      disabled={disabled}
    />
  );
}

/**
 * Open, flat Lody-style settings section: no heavy outer card boxes inside the
 * settings sheet — spacing and calm horizontal rhythm carry the hierarchy.
 */
export function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="text-[11px] font-medium text-muted-foreground">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

export function SettingRow({
  icon: Icon,
  label,
  control,
}: {
  icon?: LucideIcon;
  label: string;
  control: ReactNode;
}) {
  return (
    <div className="flex min-h-[38px] items-center justify-between gap-4 py-1">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="truncate text-[13px] text-foreground/90">{label}</span>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
