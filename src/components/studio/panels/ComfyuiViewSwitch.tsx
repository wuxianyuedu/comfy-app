"use client";

/* ── ComfyuiViewSwitch · 顶栏标题右侧的「ComfyUI 日志界面 ↔ 网页界面」切换（ISSUE #6294）──
 * 第③层视图（规范 17 §17.2）：只渲染 `useComfyuiViewSwitch` 给的结论，判据与
 * 动作都在那边。按钮说的是「按下去会去哪」，所以文案随当前档位反向。
 *
 * 落点（本轮修正）：住在 `TopBar` 标题右侧，且只在侧栏选中「ComfyUI」这一视图时
 * 出现 —— 视图维度由 `TopBar` 的 `active === "comfyui"` 条件渲染决定（非 comfyui
 * 视图不挂载本组件），`visible` 这里只判壳形态。此前它住在窗口标题行、对所有视图
 * 恒显 —— 那是「放错了位置」，诉求要的是「界面标题右侧、只在 ComfyUI 内来回切」。
 *
 * 不再是拖拽区里的元素（TopBar 不拖窗），故不需要 `data-no-drag`。
 */

import { Globe, Monitor } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

import { useComfyuiViewSwitch } from "../hooks/use-comfyui-view-switch.ts";

export const ComfyuiViewSwitch = () => {
  const c = useComfyuiViewSwitch();
  if (!c.visible) {
    return null;
  }
  /* 停在 ComfyUI 网页上 ⇒ 按钮画「显示器」（回日志界面）；停在日志界面 ⇒ 画「地球」
   * （去 ComfyUI 网页）。图标与文案同指一个去处，不各说各的。 */
  const goingBackToLog = c.activeSlot === "comfyui";
  /* 点不动时把「为什么」挂在提示上（`Hint` 的 `wrap`：禁用元素上不弹 tooltip，
   * 挂到外层锚点才能说清）。 */
  const hint = c.disabled && !c.busy ? `${c.label}（ComfyUI 未在运行 —— 先启动它）` : c.label;
  return (
    <Hint label={hint} wrap={c.disabled}>
      <Button
        aria-label={c.label}
        className="text-ink-soft hover:text-ink-bright gap-1.5"
        disabled={c.disabled}
        onClick={c.switchTo}
        size="sm"
        variant="ghost"
      >
        {goingBackToLog ? (
          <Monitor aria-hidden data-icon="inline-start" size={14} />
        ) : (
          <Globe aria-hidden data-icon="inline-start" size={14} />
        )}
        <span className="text-xs">{c.busy ? "打开中…" : c.label}</span>
      </Button>
    </Hint>
  );
};
