/**
 * #6422：`@xyflow/react` Controls 是纯图标按钮，不传 label props 就把库内置英文
 * 落进无障碍树。这里钉两件事：共享中文 label 本身，以及两处画布都真的把它展开给
 * `<Controls>`（不靠第二份字面量，避免 §12.12 的跨文件复制）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CANVAS_CONTROLS_LABELS } from "./canvas-controls-labels";

const ROOT = process.cwd();
const CANVASES = [
  "src/components/studio/ProjectCanvas.tsx",
  "src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx",
];

describe("画布 Controls 的中文无障碍名（#6422）", () => {
  it("四个 label 都是中文，不回落到库内置英文", () => {
    expect(CANVAS_CONTROLS_LABELS).toEqual({
      labelZoomIn: "放大",
      labelZoomOut: "缩小",
      labelFitView: "适应视图",
      labelInteractive: "切换交互",
    });
    for (const label of Object.values(CANVAS_CONTROLS_LABELS)) {
      expect(label).toMatch(/[\u4e00-\u9fa5]/);
      expect(label).not.toMatch(/[A-Za-z]/);
    }
  });

  it.for(CANVASES)("%s 把共享 label 展开给 Controls", (rel) => {
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    expect(src).toContain("CANVAS_CONTROLS_LABELS");
    expect(src).toMatch(/<Controls\b[^>]*\{\.\.\.CANVAS_CONTROLS_LABELS\}/);
    expect(src).not.toMatch(/label(?:ZoomIn|ZoomOut|FitView|Interactive)\s*=\s*["'][A-Za-z]/);
  });

  it("工作流画布不显示交互开关，label 展开不多出可见项", () => {
    const src = readFileSync(
      path.join(ROOT, "src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx"),
      "utf8",
    );
    expect(src).toMatch(/<Controls\b[^>]*showInteractive=\{false\}/);
  });
});
