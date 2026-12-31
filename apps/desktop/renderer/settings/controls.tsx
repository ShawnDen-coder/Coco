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
 * Calm macOS/Lody-style grouped settings section: subtle recessed container
 * keeps label and right-aligned control visually tied across wide dialogs.
 */
export function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="px-1 text-caption font-medium text-muted-foreground">{title}</h3>
      <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-muted/20 px-3.5">
        {children}
      </div>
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
    <div className="flex min-h-[42px] items-center justify-between gap-4 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="truncate text-subheadline text-foreground/90">{label}</span>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
