// 侧栏「ComfyUI」页内部「日志界面 ↔ 网页界面」切换的纯逻辑判据（ISSUE #6294）。
//
// 为什么独立成模块：哪一档、按钮文案、主行动动词、要不要显示，都是「删掉 JSX
// 还能跑」的判断，按规范 17 §17.2 归第①层（配置 / 纯派生），可脱离 React 单测；
// 视图层（`ComfyuiViewSwitch`）只消费这些函数的结果。
//
// 落点修正（本轮）：这颗切换此前住在窗口标题行（`TitleBar`）且对所有视图恒显。
// 诉求要的是「在侧栏选中 ComfyUI 后，界面标题右侧来回切日志/网页」，所以：
//   - 显示判据从「桌面壳恒显」收窄到「桌面壳 **且** 当前视图是 comfyui」；
//   - 它不再属于标题栏 chrome，故从 `title-bar-derive` 抽到本模块。

/** 切换器当前停在 ComfyUI 的哪个界面上（`main` = 日志界面，`comfyui` = 内嵌网页界面）。 */
export type ComfyuiViewSwitchSlot = "main" | "comfyui";

/** ComfyUI 内嵌网页的稳定页签 id：与 `openComfyAtUrl` 用的是同一个（同 id 只刷新、不叠重复页签）。 */
export const COMFYUI_SHELL_TAB_ID = "comfyui";

/**
 * 切换器的两个去处 —— 「切到 ComfyUI 网页」与「切回日志界面」。
 *
 * 按钮**永远指向另一个去处**（停在日志界面时给「去网页」，停在网页时给「回日志界面」），
 * 所以它不可能是一颗按下去原地不动的按钮。
 */
export type ComfyuiViewSwitchTarget = "comfyui" | "main";

/**
 * 切换器要不要显示：只在**桌面壳**。
 *
 * 浏览器 / dev 里 ComfyUI 网页走系统浏览器新标签打开（`shouldUseBrowserTab`），
 * 没有「内嵌 iframe 页签」可切，这一颗也就无事可做。
 *
 * 「只在侧栏选中 ComfyUI 时才出现」这一维度由装配层（`TopBar` 的
 * `active === "comfyui"` 条件渲染）承担 —— 与其它视图的屏内动作同一处决定挂不挂；
 * 这样非 comfyui 视图根本不挂载本组件，也就不触发它的状态查询。
 *
 * 与「网页页开没开」无关：诉求要的是「不必为看网页多占一个临时页签」，所以这一颗从
 * 第一步就得在（点了才把网页开出来）。代价是它对后端有依赖 —— 没开页又没在跑时
 * 按钮禁用并说清原因，而不是按下去才报错（见 `comfyShellSwitchAction`）。
 */
export function shouldShowComfyuiViewSwitch(input: { desktop: boolean }): boolean {
  return input.desktop;
}

/** 当前停在哪一档：`comfyui` 只看是不是 ComfyUI 那一个内嵌页签，别的内嵌页签都算日志界面。 */
export function comfyuiViewSwitchSlot(activeTabId: string): ComfyuiViewSwitchSlot {
  return activeTabId === COMFYUI_SHELL_TAB_ID ? "comfyui" : "main";
}

/** 这一档按下去要去哪 —— 正是另一个去处。 */
export function comfyuiViewSwitchTarget(slot: ComfyuiViewSwitchSlot): ComfyuiViewSwitchTarget {
  return slot === "main" ? "comfyui" : "main";
}

/**
 * 按钮文案：说的是**按下去会去哪**，不是「现在在哪」。
 *
 * 回日志界面那一档写「返回 ComfyUI 界面」—— 与「打开 ComfyUI 网页」成对，两个动词
 * 都指向「离开这一屏、去另一屏」，让用户在按下之前就知道会切走。
 */
export function comfyuiViewSwitchLabel(target: ComfyuiViewSwitchTarget): string {
  return target === "main" ? "返回 ComfyUI 界面" : "打开 ComfyUI 网页";
}

/**
 * 日志界面那一档按下去要做什么 —— 三档动作，由调用方执行。
 *
 *   - `activate`：ComfyUI 网页页已打开 ⇒ 直接切过去（不重载 iframe）；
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
