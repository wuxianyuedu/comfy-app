/**
 * `@xyflow/react` `<Controls>` 的中文无障碍名（ISSUE #6422）。
 *
 * 两处画布（项目画布 / 工作流画布）共用这一份：Controls 是纯图标按钮，
 * 不传 label props 时库内置英文（Zoom In / Zoom Out / Fit View /
 * Toggle Interactivity）会进无障碍树，整站中文界面里读屏会念英文（§6.1）。
 * `showInteractive={false}` 的画布照样展开这四个 prop —— 多出来的
 * `labelInteractive` 只作用于被隐藏的那枚按钮，不会多出可见项。
 */
export const CANVAS_CONTROLS_LABELS = {
  labelZoomIn: "放大",
  labelZoomOut: "缩小",
  labelFitView: "适应视图",
  labelInteractive: "切换交互",
} as const;
