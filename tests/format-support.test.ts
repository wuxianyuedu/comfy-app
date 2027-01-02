/**
 * check-format 扫描面共享件（format-support.cjs）的直接正反样本：
 * 全量档白名单（IGNORE_GLOBS 只作用于全量档）与改动面两档（只认 GLOBS、不过白名单），
 * 以及 glob → 正则与路径归一的基本口径。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { isRecord } from "~/lib/is-record";

type FormatSupport = {
  GLOBS: ReadonlyArray<string>;
  IGNORE_GLOBS: ReadonlyArray<string>;
  globToRegExp: (glob: string) => RegExp;
  isChangedFaceFile: (rel: string) => boolean;
  isIgnored: (rel: string) => boolean;
  isScanned: (rel: string) => boolean;
  toPosix: (p: string) => string;
};

function isFormatSupport(value: unknown): value is FormatSupport {
  if (!isRecord(value)) {
    return false;
  }
  return (
    Array.isArray(value["GLOBS"]) &&
    Array.isArray(value["IGNORE_GLOBS"]) &&
    typeof value["globToRegExp"] === "function" &&
    typeof value["isChangedFaceFile"] === "function" &&
    typeof value["isIgnored"] === "function" &&
    typeof value["isScanned"] === "function" &&
    typeof value["toPosix"] === "function"
  );
}

const loaded: unknown = createRequire(__filename)(
  path.join(process.cwd(), "scripts/gates/format-support.cjs"),
);
if (!isFormatSupport(loaded)) {
  throw new Error("format-support.cjs 的出口面不对");
}
const support = loaded;

describe("check-format 扫描面（format-support）", () => {
  test("全量档：GLOBS 命中且未被 IGNORE_GLOBS 豁免才在扫描面内", () => {
    expect(support.isScanned("src/a.ts")).toBe(true);
    expect(support.isScanned("README.md")).toBe(true);
    expect(support.isScanned("tests/a.ts")).toBe(false);
    expect(support.isScanned("public/a.ts")).toBe(false);
    expect(support.isIgnored("tests/a.ts")).toBe(true);
    expect(support.isIgnored("src/a.ts")).toBe(false);
  });

  test("改动面两档：只认 GLOBS，不受全量档白名单影响", () => {
    expect(support.isChangedFaceFile("tests/a.ts")).toBe(true);
    expect(support.isChangedFaceFile("public/a.ts")).toBe(true);
    expect(support.isChangedFaceFile("src/a.ts")).toBe(true);
    expect(support.isChangedFaceFile("foo.txt")).toBe(false);
    expect(support.isChangedFaceFile("src/a.png")).toBe(false);
  });

  test("globToRegExp：支持 ** / * / 花括号枚举，且整串锚定", () => {
    const re = support.globToRegExp("**/*.{ts,tsx}");
    expect(re.test("src/a.ts")).toBe(true);
    expect(re.test("a.tsx")).toBe(true);
    expect(re.test("src/a.js")).toBe(false);
    expect(re.test("src/a.ts.bak")).toBe(false);
  });

  test("toPosix：把平台分隔符统一成正斜杠", () => {
    expect(support.toPosix(path.join("a", "b", "c"))).toBe("a/b/c");
  });
});
