"use client";
/* 纯模块级工具函数 —— 没有 JSX，也不用 React hook。 */
/* `rectToAnchor` 已迁到 `~/lib/dom-rect` 的 `rectToAnchorRect`
 * （规范 16 §16.2.4.41：「把活着的 DOMRect 冻成可存对象」只在一处定义）。
 * 本文件不再导出它 —— 迁移时连带检查过：唯一调用方是 `WorkflowStores`。 */

/* ── 拆分后的四份（#6444）：展示层 / 颜色换算 / 布局 / 图结构 ──
 * 这一份只剩**入口**：四个模块原样再导出，`~/components/studio/workflow-utils`
 * 的导入面与调用方零改动。新代码请直接 import 对应的那一份，别往这里加实现。 */
export * from "./workflow-utils-color";
export * from "./workflow-utils-display";
export * from "./workflow-utils-graph";
export * from "./workflow-utils-layout";
