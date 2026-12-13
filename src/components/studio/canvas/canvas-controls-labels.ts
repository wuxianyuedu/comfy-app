/**
 * `@xyflow/react` `<Controls>` 的中文无障碍名（ISSUE #6422）。
 *
 * 两处画布（项目画布 / 工作流画布）共用这一份。Controls 是纯图标按钮，`<ReactFlow>`
 * 不传 `ariaLabelConfig` 时回到库内置英文（Zoom In / Zoom Out / Fit View /
 * Toggle Interactivity，见 `@xyflow/system` 的 `defaultAriaLabelConfig`），
 * 整站中文界面里读屏会念英文（§6.1）。
 *
 * 键名与形状取自 `ReactFlowProps['ariaLabelConfig']`（`Partial<AriaLabelConfig>`）
 * —— 它是 `<ReactFlow>` 的 prop，`<Controls>` 自己从 store 读，不接这个 prop。
 * 只覆写这四条，其余键（`controls.ariaLabel` / `minimap.ariaLabel` 等）保持库默认，
 * 不在这里重抄一遍（§12.12）。`showInteractive={false}` 的画布同样传它：多出来的
 * `controls.interactive.ariaLabel` 只作用于被隐藏的那枚按钮，不会多出可见项。
 *
 * 末尾的 `satisfies ReactFlowProps["ariaLabelConfig"]` 是这里的**唯一判据**：
 * 键名写错（曾写成 `labelZoomIn`）在 tsc 就是类型错，不必等 CI。
 */
import type { ReactFlowProps } from "@xyflow/react";

export const CANVAS_CONTROLS_ARIA_LABELS = {
  "controls.zoomIn.ariaLabel": "放大",
  "controls.zoomOut.ariaLabel": "缩小",
  "controls.fitView.ariaLabel": "适应视图",
  "controls.interactive.ariaLabel": "切换交互",
} as const satisfies ReactFlowProps["ariaLabelConfig"];
