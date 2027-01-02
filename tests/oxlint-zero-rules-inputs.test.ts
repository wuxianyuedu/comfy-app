/**
 * 已清零 oxlint 规则集判据的输入面纯函数自测：
 * 暂存路径过滤（扩展名白名单 + 存在性剔除删除项）与分批边界（命令行长度预算）。
 */
import { describe, expect, test } from "vitest";

import { chunkPaths, filterStagedSourcePaths } from "../scripts/gates/oxlint-zero-rules-inputs.mjs";

describe("oxlint 零规则判据的输入面", () => {
  test("暂存路径只保留可解析的源码扩展名，锁文件 / 文档 / 空项被剔除", () => {
    const raw = [
      "src/a.tsx",
      "docs/readme.md",
      "scripts/c.mjs",
      "pnpm-lock.yaml",
      "",
      "src/D.TS",
      "tools/e.cjs",
    ].join("\0");
    expect(filterStagedSourcePaths(raw)).toEqual([
      "src/a.tsx",
      "scripts/c.mjs",
      "src/D.TS",
      "tools/e.cjs",
    ]);
  });

  test("暂存清单里的删除项（工作区已不存在）被剔除", () => {
    const raw = ["src/a.ts", "src/deleted.ts", "docs/b.md"].join("\0");
    expect(filterStagedSourcePaths(raw, (file) => file !== "src/deleted.ts")).toEqual(["src/a.ts"]);
  });

  test("空清单得到空数组，不伪造目标", () => {
    expect(filterStagedSourcePaths("")).toEqual([]);
    expect(filterStagedSourcePaths("\0\0")).toEqual([]);
  });

  test("分批：空路径给一批空数组（全仓档不加目标）", () => {
    expect(chunkPaths([], 10)).toEqual([[]]);
  });

  test("分批：按字符预算切分，边界与单条超长路径都保留", () => {
    expect(chunkPaths(["aaaa", "bbbb", "cccc"], 11)).toEqual([["aaaa", "bbbb"], ["cccc"]]);
    expect(chunkPaths(["aaaa", "bbbb"], 9)).toEqual([["aaaa"], ["bbbb"]]);
    expect(chunkPaths(["123456789012345"], 5)).toEqual([["123456789012345"]]);
  });

  test("分批：所有路径恰好落在预算内时不被拆开", () => {
    expect(chunkPaths(["aaaa", "bbbb"], 10)).toEqual([["aaaa", "bbbb"]]);
  });
});
