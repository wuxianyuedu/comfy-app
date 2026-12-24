/**
 * #6422：`@xyflow/react` Controls 是纯图标按钮，`<ReactFlow>` 不传 `ariaLabelConfig`
 * 就回落库内置英文，读屏在中文界面里念 Zoom In / Zoom Out。
 *
 * 这里钉的是**接线**：两处画布都真的把同一份配置挂给 `<ReactFlow>`（不靠第二份
 * 字面量，避免 §12.12 的跨文件复制），以及值本身是中文。键名与形状由常量末尾的
 * `satisfies ReactFlowProps["ariaLabelConfig"]` 交给 tsc 判 —— 上一版把 prop 名写成
 * `labelZoomIn`，用例比字面量全绿、CI 的 tsc 才红，就是因为这里越权判了键名。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CANVAS_CONTROLS_ARIA_LABELS } from "./canvas-controls-labels";

const ROOT = process.cwd();
const CANVASES = [
  "src/components/studio/canvas/ProjectCanvas.tsx",
  "src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx",
];

describe("画布 Controls 的中文无障碍名（#6422）", () => {
  it("只覆写四个按钮的 ariaLabel 键，值都是中文且不带英文", () => {
    expect(Object.keys(CANVAS_CONTROLS_ARIA_LABELS).sort()).toEqual([
      "controls.fitView.ariaLabel",
      "controls.interactive.ariaLabel",
      "controls.zoomIn.ariaLabel",
      "controls.zoomOut.ariaLabel",
    ]);
    for (const label of Object.values(CANVAS_CONTROLS_ARIA_LABELS)) {
      expect(label).toMatch(/[\u4e00-\u9fa5]/);
      expect(label).not.toMatch(/[A-Za-z]/);
    }
  });

  /* 键名对不对不在这里判：常量末尾的 `satisfies ReactFlowProps["ariaLabelConfig"]`
   * 让 tsc 成为唯一判据（曾写成 `labelZoomIn`，用例比字面量全绿而 CI 红）。 */

  it.for(CANVASES)("%s 把共享配置挂到 <ReactFlow> 的 ariaLabelConfig 上", (rel) => {
    /* `ariaLabelConfig` 是 `<ReactFlow>` 的 prop（`ReactFlowProps`），不是
     * `<Controls>` 的：Controls 从 store 读它。挂错位置是类型错。 */
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    expect(src).toContain("CANVAS_CONTROLS_ARIA_LABELS");
    expect(src).toMatch(/<ReactFlow\b[\s\S]*?ariaLabelConfig=\{CANVAS_CONTROLS_ARIA_LABELS\}/);
  });

  it("工作流画布不显示交互开关，配置多出的那条不增加可见项", () => {
    const src = readFileSync(
      path.join(ROOT, "src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx"),
      "utf8",
    );
    expect(src).toMatch(/<Controls\b[^>]*showInteractive=\{false\}/);
  });
});
