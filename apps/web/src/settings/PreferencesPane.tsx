import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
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

  const toggleHidden = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const selectClass =
    "h-8 min-w-[132px] rounded-lg border border-border bg-muted/40 px-2.5 text-[13px] text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring cursor-pointer";

  return (
    <div className="max-w-[540px] space-y-8">
      <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">偏好设置</h2>

      <SettingSection title="外观">
        <SettingRow
          label="主题"
          control={
            <select
              value={theme}
              onChange={(e) => onChangeTheme(e.target.value as ThemePreference)}
              aria-label="主题"
              className={selectClass}
            >
              <option value="dark">深色</option>
              <option value="light">浅色</option>
              <option value="system">跟随系统</option>
            </select>
          }
        />
        <SettingRow
          label="字号"
          control={
            <select
              value={appPrefs.fontSize}
              onChange={(e) =>
                onChangeAppPrefs({
                  ...appPrefs,
                  fontSize: e.target.value as FontSizePreference,
                })
              }
              aria-label="字号"
              className={selectClass}
            >
              <option value="compact">紧凑</option>
              <option value="default">默认</option>
              <option value="large">宽松</option>
            </select>
          }
        />
        <SettingRow
          label="全宽显示"
          control={
            <ToggleSwitch
              checked={appPrefs.fullWidth}
              onChange={(fullWidth) => onChangeAppPrefs({ ...appPrefs, fullWidth })}
              label="全宽显示"
            />
          }
        />
      </SettingSection>

      <SettingSection title="会话">
        <SettingRow
          label="排队消息行为"
          control={
            <div className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => onChangeAppPrefs({ ...appPrefs, defaultSendMode: "follow_up" })}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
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
                  "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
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
          label="折叠已完成回合过程"
          control={
            <ToggleSwitch
              checked={appPrefs.foldCompletedTurns}
              onChange={(foldCompletedTurns) =>
                onChangeAppPrefs({ ...appPrefs, foldCompletedTurns })
              }
              label="折叠已完成回合过程"
            />
          }
        />
        <SettingRow
          label="键盘快捷键"
          control={
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                  ⌘B
                </kbd>
                侧栏
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                  ⌘K
                </kbd>
                搜索
              </span>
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
              label={item.label}
              control={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="上移"
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        navOrder: moveItemId(sidebarPrefs.navOrder, item.id, "up"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === navItems.length - 1}
                    title="下移"
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        navOrder: moveItemId(sidebarPrefs.navOrder, item.id, "down"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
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
              label={section.label}
              control={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="上移"
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        sectionOrder: moveItemId(sidebarPrefs.sectionOrder, section.id, "up"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sections.length - 1}
                    title="下移"
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...sidebarPrefs,
                        sectionOrder: moveItemId(sidebarPrefs.sectionOrder, section.id, "down"),
                      })
                    }
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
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

      <div className="pt-1">
        <button
          type="button"
          onClick={() =>
            onChangeSidebarPrefs({
              ...createDefaultSidebarPreferences(),
              collapsed: sidebarPrefs.collapsed,
            })
          }
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          恢复侧边栏默认配置
        </button>
      </div>
    </div>
  );
}
