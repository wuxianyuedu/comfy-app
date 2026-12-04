"use client";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";

import { globalNavItems, projectTabs, type WorkspaceView } from "./NavItems";

export type CommandPaletteProps = {
  /** 当前视图：在面板里置顶并标记，与侧栏同一份数据源。 */
  active: WorkspaceView;
  onOpenChange: (open: boolean) => void;
  /** 选中某条命令时回调（这里用来切换视图）。 */
  onSelect: (view: WorkspaceView) => void;
  open: boolean;
};

/**
 * 全局命令面板（⌘/Ctrl+K）。走 `command` 基元而不自绘 `Dialog` + 列表，否则撞 P11（自绘浮层
 * 选项列表）。收纳「切换视图」，数据源 `NAV_ITEMS` 与侧栏同一份（避免两套事实来源）——
 * UI 控件总览这类开发者工具也走视图页签（ISSUE #3726：整窗跳转会盖住页签条与关闭按钮）；
 * 后续加命令往 `CommandGroup` 里加一组即可。
 */
export function CommandPalette({ active, open, onOpenChange, onSelect }: CommandPaletteProps) {
  const views = [...globalNavItems(), ...projectTabs()].filter((item) => item.enabled !== false);
  const orderedViews = [
    ...views.filter((item) => item.id === active),
    ...views.filter((item) => item.id !== active),
  ];

  return (
    <CommandDialog
      description="搜索并切换到某个视图"
      onOpenChange={onOpenChange}
      open={open}
      title="切换视图"
    >
      <CommandInput placeholder="搜索视图…" />
      <CommandList>
        <CommandEmpty>没有匹配的视图。试试侧栏里的名字，或按 Esc 关闭。</CommandEmpty>
        <CommandGroup heading="视图">
          {orderedViews.map((item) => {
            const current = item.id === active;
            return (
              <CommandItem
                aria-current={current ? "page" : undefined}
                className="[&_svg]:size-4! [&_svg]:stroke-2!"
                data-checked={current}
                key={item.id}
                onSelect={() => {
                  onSelect(item.id);
                  onOpenChange(false);
                }}
                value={`${item.label} ${item.id}`}
              >
                {item.icon}
                <span>{item.label}</span>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
