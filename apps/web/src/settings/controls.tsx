import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Clean Apple HIG / Lody toggle switch */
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
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-150 cursor-pointer disabled:opacity-45",
        checked ? "bg-primary" : "bg-muted-foreground/28",
      )}
    >
      <span
        className={cn(
          "h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-150 dark:bg-[#141416]",
          checked ? "translate-x-[16px]" : "translate-x-0",
          !checked && "dark:bg-white/85",
        )}
      />
    </button>
  );
}

/**
 * Open, flat Lody-style settings section: no heavy outer card boxes inside the
 * settings sheet — spacing and calm horizontal rhythm carry the hierarchy.
 */
export function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

export function SettingRow({
  label,
  description,
  control,
}: {
  label: string;
  description?: string;
  control: ReactNode;
}) {
  return (
    <div className="flex min-h-[42px] items-center justify-between gap-4 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground/90">{label}</div>
        {description && (
          <div className="mt-0.5 text-[12px] text-muted-foreground">{description}</div>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
