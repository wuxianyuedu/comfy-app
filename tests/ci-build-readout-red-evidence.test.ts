/**
 * stageLogExcerpt 对判据证据行的识别（与 ship-ga-logs-digest 同源）。
 * 单独成文件：ci-build-readout.test.ts 已过行数基线，不再增长。
 */
import { describe, expect, it } from "vitest";

import { stageLogExcerpt } from "../scripts/ci/ci-build-readout.mjs";

describe("stageLogExcerpt：判据证据行也算失败锚点", () => {
  it("识别 [红] / R5 / ✗ 文件:行，不再落成「没认出失败行」", () => {
    const ex = stageLogExcerpt(
      [
        "一些上下文",
        "[红] 文件结构硬规则(R1-R12，R5 硬闸)（退出码 1 · 8 行输出 · 681ms）",
        "    R5 超限文件(src/lib/core/repo.ts → 912 行,阈值 900)。拆分",
        "  ✗ src/lib/foo.ts:12（规则 no-x）bad thing",
        "尾部",
      ].join("\n"),
    );
    const listed = ex.failure.map((l) => l.text).join("\n");
    expect(listed).toContain("文件结构硬规则");
    expect(listed).toContain("R5 超限文件");
    expect(listed).toContain("src/lib/foo.ts:12");
    expect(ex.anchored).toBe(true);
  });
});
