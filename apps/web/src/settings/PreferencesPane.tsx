import {
  ArrowDown,
  ArrowUp,
  Keyboard,
  ListCollapse,
  Maximize2,
  Palette,
  RotateCcw,
  Send,
  Type,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AppPreferences, FontSizePreference } from "@/lib/preferences";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  createDefaultSidebarPreferences,
  getAllSidebarNavItems,
  getAllSidebarSections,
  moveItemId,
  orderByIds,
} from "@/sidebar/registry";
import type { SidebarPreferences } from "@/sidebar/types";
import { SettingRow, SettingSection, ToggleSwitch } from "./controls";

const THEME_LABELS: Record<ThemePreference, string> = {
  dark: "深色",
  light: "浅色",
  system: "系统",
};

const FONT_SIZE_LABELS: Record<FontSizePreference, string> = {
  compact: "紧凑",
  default: "默认",
  large: "宽松",
};

export function PreferencesPane({
  theme,
  onChangeTheme,
  appPrefs,
  onChangeAppPrefs,
  sidebarPrefs,
  onChangeSidebarPrefs,
}: {
  theme: ThemePreference;
  onChangeTheme: (next: ThemePreference) => void;
  appPrefs: AppPreferences;
  onChangeAppPrefs: (next: AppPreferences) => void;
  sidebarPrefs: SidebarPreferences;
  onChangeSidebarPrefs: (next: SidebarPreferences) => void;
}) {
  const navItems = orderByIds(getAllSidebarNavItems(), sidebarPrefs.navOrder);
  const sections = orderByIds(getAllSidebarSections(), sidebarPrefs.sectionOrder);
  const fullNavOrder = navItems.map((n) => n.id);
  const fullSectionOrder = sections.map((s) => s.id);
  const isMac =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
  const modPrefix = isMac ? "⌘" : "Ctrl+";

  const toggleHidden = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  return (
    <div className="mx-auto w-full max-w-[min(100%,860px)] space-y-6">
      <h2 className="text-[18px] font-semibold leading-tight tracking-[-0.02em]">偏好设置</h2>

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
                if (value) {
                  onChangeAppPrefs({
                    ...appPrefs,
                    fontSize: value as FontSizePreference,
                  });
                }
              }}
            >
              <SelectTrigger size="sm" aria-label="字号" className="min-w-[108px]">
                <SelectValue>{FONT_SIZE_LABELS[appPrefs.fontSize]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="compact">紧凑</SelectItem>
                <SelectItem value="default">默认</SelectItem>
                <SelectItem value="large">宽松</SelectItem>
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
            <div className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => onChangeAppPrefs({ ...appPrefs, defaultSendMode: "follow_up" })}
                className={cn(
                  "rounded-md px-2.5 py-0.5 transition-colors cursor-pointer",
                  appPrefs.defaultSendMode === "follow_up"
                    ? "coco-glass-active-pill font-medium text-foreground"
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
                    ? "coco-glass-active-pill font-medium text-foreground"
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
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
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
        {navItems.map((item, idx) => {
          const hidden = sidebarPrefs.hiddenNavIds.includes(item.id);
          return (
            <SettingRow
              key={item.id}
              icon={item.icon}
              label={item.label}
              control={
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="上移"
                    aria-label={`上移 ${item.label}`}
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        navOrder: moveItemId(fullNavOrder, item.id, "up"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === navItems.length - 1}
                    title="下移"
                    aria-label={`下移 ${item.label}`}
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        navOrder: moveItemId(fullNavOrder, item.id, "down"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <ToggleSwitch
                    checked={!hidden}
                    onChange={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        hiddenNavIds: toggleHidden(sidebarPrefs.hiddenNavIds, item.id),
                      })
                    }
                    label={`显示 ${item.label}`}
                  />
                </div>
              }
            />
          );
        })}

        {sections.map((section, idx) => {
          const hidden = sidebarPrefs.hiddenSectionIds.includes(section.id);
          return (
            <SettingRow
              key={section.id}
              icon={section.icon}
              label={section.label}
              control={
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="上移"
                    aria-label={`上移 ${section.label}`}
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        sectionOrder: moveItemId(fullSectionOrder, section.id, "up"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sections.length - 1}
                    title="下移"
                    aria-label={`下移 ${section.label}`}
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        sectionOrder: moveItemId(fullSectionOrder, section.id, "down"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <ToggleSwitch
                    checked={!hidden}
                    onChange={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        hiddenSectionIds: toggleHidden(sidebarPrefs.hiddenSectionIds, section.id),
                      })
                    }
                    label={`显示 ${section.label}`}
                  />
                </div>
              }
            />
          );
        })}
      </SettingSection>

      <div>
        <button
          type="button"
          onClick={() =>
            onChangeSidebarPrefs({
              ...createDefaultSidebarPreferences(),
              collapsed: sidebarPrefs.collapsed,
            })
          }
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          恢复默认
        </button>
      </div>
    </div>
  );
}
