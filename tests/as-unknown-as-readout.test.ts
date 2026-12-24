/**
 * `src` 非测试代码的 `as unknown as` 读数：按**处**计，处数与文件数都读，只减不增。
 * 文本 grep 会把注释里描述历史用法/测试写法的字样一起数进来，不是代码处数；这里用 AST 只认
 * 「外层 `as T` 的表达式是 `as unknown`」的双跳断言，并按文件去重报文件数。
 */
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source src/
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC_ROOT = path.resolve(import.meta.dirname, "..", "src");
/** 当前非测试代码里实测 0 处 / 0 文件；只减不增（出现即红，提示补豁免或改写）。 */
const MAX_OCCURRENCES = 0;
const MAX_FILES = 0;

type Readout = { files: Array<string>; occurrences: number };

function countDoubleAssertionsInText(text: string): number {
  const source = ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.Latest, true);
  let occurrences = 0;
  function visit(node: ts.Node): void {
    if (
      ts.isAsExpression(node) &&
      ts.isAsExpression(node.expression) &&
      node.expression.type.kind === ts.SyntaxKind.UnknownKeyword
    ) {
      occurrences += 1;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return occurrences;
}

function walkSourceFiles(dir: string, files: Array<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(abs, files);
      continue;
    }
    if (
      !/\.(?:ts|tsx)$/.test(entry.name) ||
      entry.name.includes(".test.") ||
      entry.name.endsWith(".d.ts")
    ) {
      continue;
    }
    files.push(abs);
  }
}

function readAsUnknownAs(): Readout {
  const files: Array<string> = [];
  walkSourceFiles(SRC_ROOT, files);
  const hitFiles = new Set<string>();
  let occurrences = 0;
  for (const abs of files) {
    const count = countDoubleAssertionsInText(readFileSync(abs, "utf8"));
    if (count > 0) {
      occurrences += count;
      hitFiles.add(path.relative(path.dirname(SRC_ROOT), abs).split(path.sep).join("/"));
    }
  }
  return { files: [...hitFiles].sort(), occurrences };
}

describe("as unknown as 读数（按处计，处数与文件数都读）", () => {
  it("判据不是空转：双跳断言能被 AST 扫出来", () => {
    expect(
      countDoubleAssertionsInText(
        "const a = x as unknown as string;\nconst b = y as unknown as number;\n",
      ),
    ).toBe(2);
    expect(countDoubleAssertionsInText("const a = x as unknown;\n")).toBe(0);
  });

  it("src 非测试代码里每处 as unknown as 都有账，只减不增", () => {
    const readout = readAsUnknownAs();
    expect(
      readout.occurrences,
      `as unknown as 出现 ${readout.occurrences} 处 / ${readout.files.length} 文件：${readout.files.join(", ")}`,
    ).toBeLessThanOrEqual(MAX_OCCURRENCES);
    expect(readout.files.length).toBeLessThanOrEqual(MAX_FILES);
  });
});
