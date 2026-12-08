"use client";

/* ── TitleBarShellSwitch · 标题行左侧的主应用 / ComfyUI 网页切换（ISSUE #6294）──
 * 第③层视图（规范 17 §17.2）：只渲染 `useTitleBarShellSwitch` 给的结论，判据与
 * 动作都在那边。按钮说的是「按下去会去哪」，所以文案随当前档位反向。
 *
 * 为什么放在标题行里：诉求原话就是「最顶部的标题栏」——那是桌面壳唯一一条恒在、
 * 又不随视图切换的 chrome；放侧栏「临时页签」组里仍要用户先找到那一组，而这一枚
 * 的作用是「在日志与网页之间一键来回」。
 *
 * 形态对齐窗口按钮那一排：`data-no-drag` 是必须的 —— 标题行整条是拖拽区，
 * 少它点击会被拖拽吞掉（判据见 `title-bar-derive` 的 `isDragRegionTarget`）。
 */

import { Globe, Monitor } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

import { useTitleBarShellSwitch } from "./hooks/use-title-bar-shell-switch";

export function TitleBarShellSwitch() {
  const c = useTitleBarShellSwitch();
  if (!c.visible) {
    return null;
  }
  /* 停在 ComfyUI 网页上 ⇒ 按钮画「显示器」（回主应用）；停在主应用上 ⇒ 画「地球」
   * （去 ComfyUI 网页）。图标与文案同指一个去处，不各说各的。 */
  const goingBackToMain = c.activeSlot === "comfyui";
  /* 点不动时把「为什么」挂在提示上（`Hint` 的 `wrap`：禁用元素上不弹 tooltip，
   * 挂到外层锚点才能说清）。 */
  const hint = c.disabled && !c.busy ? `${c.label}（ComfyUI 未在运行 —— 先启动它）` : c.label;
  return (
    <Hint label={hint} wrap={c.disabled}>
      <Button
        aria-label={c.label}
        className="text-ink-soft hover:bg-subtle hover:text-ink-bright h-full gap-1.5 rounded-none px-3"
        data-no-drag
        disabled={c.disabled}
        onClick={c.switchTo}
        size="sm"
        variant="ghost"
      >
        {goingBackToMain ? (
          <Monitor aria-hidden data-icon="inline-start" size={14} />
        ) : (
          <Globe aria-hidden data-icon="inline-start" size={14} />
        )}
        <span className="text-xs">{c.busy ? "打开中…" : c.label}</span>
      </Button>
    </Hint>
  );
}
