/** API 文档契约（ISSUE #5380）：被导出符号引用的类型自身必须导出。
 *
 * 否则 typedoc 报「referenced by … but not included in the documentation」warning，
 * `check-docs-api.cjs` 按 #2444 的口径把任何 warning 判红。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(path.join(process.cwd(), "src", "server", "codefilm", name), "utf8");

describe("API 文档契约", () => {
  it("three-page-script 的 Plan 及其递归引用类型都已导出（被全局 __CODEFILM_PLAN__ 引用）", () => {
    const source = read("three-page-script.ts");
    for (const name of ["Plan", "Primitive", "FrameCmd"]) {
      expect(source, `${name} 必须导出`).toMatch(new RegExp(`export type ${name}\\s*=`));
    }
  });

  it("season-orchestrator 的 Context 已导出（被 RenderSeasonInput.ctx 引用）", () => {
    expect(read("season-orchestrator.ts")).toMatch(/export type Context\s*=/);
  });
});
