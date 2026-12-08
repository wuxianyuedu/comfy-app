// 自定义标题栏（页签 + 窗口按钮）的纯逻辑判据。
//
// 为什么独立成模块：标题栏要不要启用、拖拽区如何避让可交互元素，都属于
// 「删掉 JSX 还能跑的判据」，按规范 17 §17.2 归第①层（配置 / 纯派生），
// 可脱离 React 单测；视图层只消费这些函数的结果。

/** 是否需要渲染「自定义标题栏」（即页签是否搬到窗口标题行）。
 *
 * 只有桌面壳里才有原生标题栏可让位。判据为假（浏览器 / dev）时**不是**「退回
 * 应用内页签栏」—— `ShellTabs.tsx` 在这种情况下什么都不画（浏览器自带页签栏，
 * 再画一条既占纵向空间又与原生重复），只承载 children；ComfyUI 改由新浏览器页签
 * 打开（见 `shouldUseBrowserTab`）。e2e 实测该形态下页面里 `role="tablist"` 计数
 * 为 0 —— 写这条相关的断言前先确认自己在哪种形态里。
 */
export function shouldUseTitleBarTabs(isDesktop: boolean): boolean {
  return isDesktop;
}

/**
 * 判断一个 DOM 目标是否属于标题栏的「拖拽区」。
 *
 * 拖拽区铺满标题栏，但页签、关闭按钮、窗口按钮等可交互元素必须排除，
 * 否则点击会被拖拽行为吞掉。用 `closest` 沿祖先链查找标记属性实现，
 * 避免为每个元素单独绑事件。
 */
export function isDragRegionTarget(
  target: { closest?: (selector: string) => unknown } | null,
  markerAttr = "data-no-drag",
): boolean {
  if (!target || typeof target.closest !== "function") {
    return false;
  }
  return target.closest(`[${markerAttr}]`) === null;
}

/** 窗口按钮的语义类型（决定图标与动作）。 */
export type WindowButtonKind = "minimize" | "maximize" | "restore" | "close";

/** 按当前最大化状态给出「最大化 / 还原」按钮语义。 */
export function resolveMaximizeButtonKind(maximized: boolean): "maximize" | "restore" {
  return maximized ? "restore" : "maximize";
}

/** 窗口按钮的无障碍标签（中英对照的说明，供 aria-label / title）。 */
export const WINDOW_BUTTON_LABELS: Record<WindowButtonKind, string> = {
  minimize: "最小化",
  maximize: "最大化",
  restore: "向下还原",
  close: "关闭",
};

/* ── 标题行左侧的「主应用 ↔ 内嵌页」切换器（ISSUE #6294）──────────────
 * 诉求原话：「最顶部的标题栏，能不能加一个切换按钮，可以切换 ComfyUI 日志界面
 * 和 ComfyUI 的网页界面，现在打开 ComfyUI 还要占用一个临时页签」。
 *
 * 判据收在这里（第①层纯派生）：哪一档、按钮文案、主行动动词，都是「删掉 JSX
 * 还能跑」的判断。视图（`TitleBarShellSwitch`）只渲染结论。
 */

/** 标题行切换器停在哪个应用的页面上（`main` = 主应用里的 ComfyUI 日志界面）。 */
export type TitleBarShellSwitchSlot = "main" | "comfyui";

/** ComfyUI 内嵌页的稳定页签 id：与 `openComfyAtUrl` 用的是同一个（同 id 只刷新、不叠重复页签）。 */
export const COMFYUI_SHELL_TAB_ID = "comfyui";

/**
 * 切换器的两个去处 —— 「切到 ComfyUI 网页」与「切回主应用」。
 *
 * 按钮**永远指向另一个去处**（停在主应用时给「去网页」，停在网页时给「回主应用」），
 * 所以它不可能是一颗按下去原地不动的按钮。
 */
export type TitleBarShellSwitchTarget = "comfyui" | "main";

/**
 * 切换器要不要显示：只在**桌面壳**里。
 *
 * 浏览器 / dev 没有系统标题栏可让位，也就没有「最顶部的标题栏」这条 chrome
 * （`ShellTabs` 连 `TitleBar` 都不挂）。
 *
 * 与「页开没开」无关：诉求要的是「不必为看网页多占一个临时页签」，所以这一颗从
 * 第一步就得在（点了才把页开出来）。代价是它对后端有依赖 —— 没开页又没在跑时
 * 按钮禁用并说清原因，而不是按下去才报错（见 `comfyShellSwitchAction`）。
 */
export function shouldShowTitleBarShellSwitch(input: { desktop: boolean }): boolean {
  return input.desktop;
}

/** 当前停在哪一档：`comfyui` 只看是不是 ComfyUI 那一个页签，别的内嵌页签都算主应用。 */
export function titleBarShellSlot(activeTabId: string): TitleBarShellSwitchSlot {
  return activeTabId === COMFYUI_SHELL_TAB_ID ? "comfyui" : "main";
}

/** 这一档按下去要去哪 —— 正是另一个去处。 */
export function titleBarShellSwitchTarget(
  slot: TitleBarShellSwitchSlot,
): TitleBarShellSwitchTarget {
  return slot === "main" ? "comfyui" : "main";
}

/**
 * 按钮文案：说的是**按下去会去哪**，不是「现在在哪」。
 *
 * 回主应用那一档写「返回主应用」而不是「主应用」—— `AppShell` 里那片「主应用内容」
 * 是整棵工作区（首页 / 工坊 / 设置…全在里面），「返回」比一个名词更像一次动作，
 * 也让「我按了会离开这一页」在按下之前就说清楚。
 */
export function titleBarShellSwitchLabel(target: TitleBarShellSwitchTarget): string {
  return target === "main" ? "返回主应用" : "打开 ComfyUI 网页";
}

/**
 * 主应用那一档按下去要做什么 —— 三档动作，由调用方执行。
 *
 *   - `activate`：ComfyUI 页已打开 ⇒ 直接切过去（不重载 iframe）；
 *   - `open`：还没打开且后端在跑 ⇒ 交给 `openComfyAtUrl` 开页签（探内嵌 → 开页签）；
 *   - `unavailable`：还没打开且后端不在跑 ⇒ 什么都不做，只说清「先去启动」。
 *
 * 「后端在不在跑」是调用方给的**已经拿到的**结论（`refetch` 的那一次）；本函数
 * 不自己判断、也不猜。
 */
export type ComfySwitchAction = "activate" | "open" | "unavailable";

export function comfyShellSwitchAction(input: {
  comfyTabOpen: boolean;
  reachable: boolean;
}): ComfySwitchAction {
  if (input.comfyTabOpen) {
    return "activate";
  }
  return input.reachable ? "open" : "unavailable";
}
