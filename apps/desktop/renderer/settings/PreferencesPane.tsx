import {
  GripVertical,
  Keyboard,
  ListCollapse,
  Maximize2,
  Palette,
  RotateCcw,
  Send,
  Type,
} from "lucide-react";
import { type ComponentType, type DragEvent, type KeyboardEvent, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type AppPreferences, FONT_SIZE_LABELS, isFontSizePreference } from "@/lib/preferences";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  createDefaultSidebarPreferences,
  getAllSidebarNavItems,
  getAllSidebarSections,
  moveItemId,
  orderByIds,
  reorderItemIds,
} from "@/sidebar/registry";
import type { SidebarPreferences } from "@/sidebar/types";
import { SettingRow, SettingSection, ToggleSwitch } from "./controls";
import { VaultSection } from "./VaultSection";

const THEME_LABELS: Record<ThemePreference, string> = {
  dark: "深色",
  light: "浅色",
  system: "系统",
};

type DragGroup = "nav" | "section";
type DropPosition = "before" | "after";

function SortableSidebarRow({
  icon: Icon,
  label,
  checked,
  onToggle,
  isDragging,
  dropPosition,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onKeyMove,
}: {
  icon?: ComponentType<{ className?: string }>;
  label: string;
  checked: boolean;
  onToggle: () => void;
  isDragging: boolean;
  dropPosition?: DropPosition;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
  onKeyMove: (direction: "up" | "down") => void;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      onKeyMove("up");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      onKeyMove("down");
    }
  };
  return (
    <li
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        "relative flex min-h-[42px] items-center justify-between gap-4 py-1.5 transition-opacity",
        isDragging && "opacity-45",
      )}
    >
      {dropPosition === "before" && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 rounded-full bg-foreground/75"
        />
      )}
      {dropPosition === "after" && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-foreground/75"
        />
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          aria-label={`拖动排序 ${label}`}
          title="拖动排序（或使用上下方向键）"
          onKeyDown={handleKeyDown}
          className="grid size-6 shrink-0 cursor-grab place-items-center rounded text-muted-foreground/65 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:cursor-grabbing"
        >
          <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="truncate text-subheadline text-foreground/90">{label}</span>
      </div>
      <div className="shrink-0">
        <ToggleSwitch checked={checked} onChange={onToggle} label={`显示 ${label}`} />
      </div>
    </li>
  );
}

export function PreferencesPane({
  theme,
  onChangeTheme,
  appPrefs,
  onChangeAppPrefs,
  sidebarPrefs,
  onChangeSidebarPrefs,
  onOpenExtensions,
}: {
  theme: ThemePreference;
  onChangeTheme: (next: ThemePreference) => void;
  appPrefs: AppPreferences;
  onChangeAppPrefs: (next: AppPreferences) => void;
  sidebarPrefs: SidebarPreferences;
  onChangeSidebarPrefs: (next: SidebarPreferences) => void;
  onOpenExtensions?: () => void;
}) {
  const navItems = orderByIds(getAllSidebarNavItems(), sidebarPrefs.navOrder);
  const sections = orderByIds(getAllSidebarSections(), sidebarPrefs.sectionOrder);
  const fullNavOrder = navItems.map((n) => n.id);
  const fullSectionOrder = sections.map((s) => s.id);
  const [dragging, setDragging] = useState<{ group: DragGroup; id: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    group: DragGroup;
    id: string;
    position: DropPosition;
  } | null>(null);

  const clearDrag = () => {
    setDragging(null);
    setDropTarget(null);
  };

  const applyOrder = (group: DragGroup, nextOrder: string[]) => {
    onChangeSidebarPrefs(
      group === "nav"
        ? { ...sidebarPrefs, navOrder: nextOrder }
        : { ...sidebarPrefs, sectionOrder: nextOrder },
    );
  };

  const handleDragStart = (group: DragGroup, id: string) => (event: DragEvent<HTMLLIElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[role="switch"]')) {
      event.preventDefault();
      return;
    }
    setDragging({ group, id });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", `${group}:${id}`);
  };

  const handleDragOver = (group: DragGroup, id: string) => (event: DragEvent<HTMLLIElement>) => {
    if (!dragging || dragging.group !== group || dragging.id === id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setDropTarget((prev) =>
      prev?.group === group && prev.id === id && prev.position === position
        ? prev
        : { group, id, position },
    );
  };

  const handleDrop = (group: DragGroup, id: string) => (event: DragEvent<HTMLLIElement>) => {
    event.preventDefault();
    if (!dragging || dragging.group !== group || dragging.id === id) {
      clearDrag();
      return;
    }
    const order = group === "nav" ? fullNavOrder : fullSectionOrder;
    const position =
      dropTarget?.group === group && dropTarget.id === id ? dropTarget.position : "before";
    applyOrder(group, reorderItemIds(order, dragging.id, id, position));
    clearDrag();
  };
  const isMac =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
  const modPrefix = isMac ? "⌘" : "Ctrl+";

  const toggleHidden = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  return (
    <div className="w-full space-y-5">
      <h2 className="pr-10 text-title font-semibold">偏好设置</h2>

      <SettingSection title="外观">
        <SettingRow
          icon={Palette}
          label="主题"
          control={
            <Select
              value={theme}
              onValueChange={(value) => {
                if (value) onChangeTheme(value as ThemePreference);
              }}
            >
              <SelectTrigger size="sm" aria-label="主题" className="min-w-[108px]">
                <SelectValue>{THEME_LABELS[theme]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dark">深色</SelectItem>
                <SelectItem value="light">浅色</SelectItem>
                <SelectItem value="system">系统</SelectItem>
              </SelectContent>
            </Select>
          }
        />
        <SettingRow
          icon={Type}
          label="字号"
          control={
            <Select
              value={appPrefs.fontSize}
              onValueChange={(value) => {
                if (isFontSizePreference(value)) {
                  onChangeAppPrefs({ ...appPrefs, fontSize: value });
                }
              }}
            >
              <SelectTrigger size="sm" aria-label="字号" className="min-w-[108px]">
                <SelectValue>{FONT_SIZE_LABELS[appPrefs.fontSize]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(FONT_SIZE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingRow
          icon={Maximize2}
          label="全宽"
          control={
            <ToggleSwitch
              checked={appPrefs.fullWidth}
              onChange={(fullWidth) => onChangeAppPrefs({ ...appPrefs, fullWidth })}
              label="全宽"
            />
          }
        />
      </SettingSection>

      <SettingSection title="会话">
        <SettingRow
          icon={Send}
          label="发送模式"
          control={
            <div className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5 text-footnote">
              <button
                type="button"
                onClick={() => onChangeAppPrefs({ ...appPrefs, defaultSendMode: "follow_up" })}
                className={cn(
                  "rounded-md px-2.5 py-0.5 transition-colors cursor-pointer",
                  appPrefs.defaultSendMode === "follow_up"
                    ? "coco-glass-active-pill text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                排队
              </button>
              <button
                type="button"
                onClick={() => onChangeAppPrefs({ ...appPrefs, defaultSendMode: "steer" })}
                className={cn(
                  "rounded-md px-2.5 py-0.5 transition-colors cursor-pointer",
                  appPrefs.defaultSendMode === "steer"
                    ? "coco-glass-active-pill text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                引导
              </button>
            </div>
          }
        />
        <SettingRow
          icon={ListCollapse}
          label="折叠回合"
          control={
            <ToggleSwitch
              checked={appPrefs.foldCompletedTurns}
              onChange={(foldCompletedTurns) =>
                onChangeAppPrefs({ ...appPrefs, foldCompletedTurns })
              }
              label="折叠回合"
            />
          }
        />
        <SettingRow
          icon={Keyboard}
          label="快捷键"
          control={
            <div className="flex items-center gap-2 text-caption text-muted-foreground">
              <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                {modPrefix}B
              </kbd>
              <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                {modPrefix}K
              </kbd>
            </div>
          }
        />
      </SettingSection>

      <SettingSection title="侧边栏">
        <ul className="divide-y divide-border/50">
          {navItems.map((item) => {
            const hidden = sidebarPrefs.hiddenNavIds.includes(item.id);
            return (
              <SortableSidebarRow
                key={item.id}
                icon={item.icon}
                label={item.label}
                checked={!hidden}
                onToggle={() =>
                  onChangeSidebarPrefs({
                    ...sidebarPrefs,
                    hiddenNavIds: toggleHidden(sidebarPrefs.hiddenNavIds, item.id),
                  })
                }
                isDragging={dragging?.group === "nav" && dragging.id === item.id}
                dropPosition={
                  dropTarget?.group === "nav" && dropTarget.id === item.id
                    ? dropTarget.position
                    : undefined
                }
                onDragStart={handleDragStart("nav", item.id)}
                onDragOver={handleDragOver("nav", item.id)}
                onDragLeave={() =>
                  setDropTarget((prev) =>
                    prev?.group === "nav" && prev.id === item.id ? null : prev,
                  )
                }
                onDrop={handleDrop("nav", item.id)}
                onDragEnd={clearDrag}
                onKeyMove={(direction) =>
                  applyOrder("nav", moveItemId(fullNavOrder, item.id, direction))
                }
              />
            );
          })}

          {sections.map((section) => {
            const hidden = sidebarPrefs.hiddenSectionIds.includes(section.id);
            return (
              <SortableSidebarRow
                key={section.id}
                icon={section.icon}
                label={section.label}
                checked={!hidden}
                onToggle={() =>
                  onChangeSidebarPrefs({
                    ...sidebarPrefs,
                    hiddenSectionIds: toggleHidden(sidebarPrefs.hiddenSectionIds, section.id),
                  })
                }
                isDragging={dragging?.group === "section" && dragging.id === section.id}
                dropPosition={
                  dropTarget?.group === "section" && dropTarget.id === section.id
                    ? dropTarget.position
                    : undefined
                }
                onDragStart={handleDragStart("section", section.id)}
                onDragOver={handleDragOver("section", section.id)}
                onDragLeave={() =>
                  setDropTarget((prev) =>
                    prev?.group === "section" && prev.id === section.id ? null : prev,
                  )
                }
                onDrop={handleDrop("section", section.id)}
                onDragEnd={clearDrag}
                onKeyMove={(direction) =>
                  applyOrder("section", moveItemId(fullSectionOrder, section.id, direction))
                }
              />
            );
          })}
        </ul>
      </SettingSection>

      <VaultSection onOpenExtensions={onOpenExtensions} />

      <div>
        <button
          type="button"
          onClick={() =>
            onChangeSidebarPrefs({
              ...createDefaultSidebarPreferences(),
              collapsed: sidebarPrefs.collapsed,
            })
          }
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          恢复默认
        </button>
      </div>
    </div>
  );
}
