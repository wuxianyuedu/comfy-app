/** 剧本阶段聚焦（ISSUE #5395）：全局块按阶段隐藏，「显示完整视图」可逆。 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("WorkshopPipeline.tsx", import.meta.url)),
  "utf8",
);

describe("WorkshopPipeline 的剧本聚焦", () => {
  it("聚焦只由剧本阶段 + 视觉开关派生，不改阶段状态", () => {
    expect(source).toContain('controller.tab === "script" && !showFullInScript');
    expect(source).toContain("useState(false)");
  });

  it("剧本聚焦时隐藏 AI 启动横条与右侧检查栏，切到其它阶段自动恢复", () => {
    expect(source).toContain("{!focused && <RunControlBar />}");
    expect(source).toContain("{!focused && (");
    expect(source).toContain("<WorkshopAside");
  });

  it("隐藏右栏时网格退掉空列；阶段轨道始终保留", () => {
    expect(source).toContain('focused\n                  ? "lg:grid-cols-[1fr]"');
    expect(source).toContain(
      'focused\n                  ? "lg:grid-cols-[var(--spacing-stage-rail)_1fr]"',
    );
    expect(source).toContain("{!hideStageRail && (");
  });

  it("提供可逆开关，两个方向都有文案", () => {
    expect(source).toContain("显示完整视图");
    expect(source).toContain("聚焦剧本");
  });
});
