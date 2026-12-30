/**
 * `scripts/gates/check-function-complexity.cjs` 的判据：圈复杂度口径边界 + 「只判改动到的函数」。
 * 参数个数 / 嵌套深度已交给 oxlint（max-params / max-depth），本判据只留圈复杂度增量档。
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  MAX_COMPLEXITY,
  functionsIn,
  violationsFor,
} from "../scripts/gates/check-function-complexity.cjs";

function parse(code: string) {
  return ts.createSourceFile("probe.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
const measure = (code: string) => functionsIn(parse(code))[0];
const allLines = (n: number) => new Set(Array.from({ length: n }, (_, i) => i + 1));

describe("口径边界（圈复杂度）", () => {
  it("基础：1 个 if ⇒ 复杂度 2", () => {
    const f = measure("function f(a: number, b: number) { if (a) { return b; } return a; }");
    expect(f).toMatchObject({ name: "f", complexity: 2 });
  });

  it("逻辑运算符、三元、switch 的 case、catch、循环各 +1；default 不计", () => {
    expect(
      measure("function f(a: boolean, b: boolean) { return a && b || (a ? b : a); }"),
    ).toMatchObject({ complexity: 4 });
    expect(
      measure(
        "function f(x: number) { switch (x) { case 1: return 1; case 2: return 2; default: return 0; } }",
      ),
    ).toMatchObject({ complexity: 3 });
    expect(
      measure(
        "function f(x: number) { try { return g(x); } catch { return 0; } }".replace(
          "g(x)",
          "x + 1",
        ),
      ),
    ).toMatchObject({ complexity: 2 });
    expect(
      measure(
        "function f(xs: number[]) { for (const x of xs) { x; } while (false) {} do {} while (false); }",
      ),
    ).toMatchObject({ complexity: 4 });
  });

  it("else-if 是同层的 if：复杂度照加", () => {
    const f = measure(
      "function f(a: number) { if (a === 1) return 1; else if (a === 2) return 2; else if (a === 3) return 3; return 0; }",
    );
    expect(f).toMatchObject({ complexity: 4 });
  });

  it("嵌套函数各自算（不进外层）", () => {
    const [outer, inner] = functionsIn(
      parse(
        "function outer(a: boolean) { function inner() { if (a) return 1; return 2; } return inner(); }",
      ),
    );
    expect(outer).toMatchObject({ name: "outer", complexity: 1 });
    expect(inner).toMatchObject({ name: "inner", complexity: 2 });
  });

  it("赋给变量的箭头函数取变量名", () => {
    expect(measure("const foo = (x: boolean) => { if (x) return 1; return 0; };")).toMatchObject({
      name: "foo",
      complexity: 2,
    });
  });

  it("阈值常量钉 15（与 .gate-thresholds.json 同批）", () => {
    expect(MAX_COMPLEXITY).toBe(15);
  });
});

describe("只判改动到的函数（暂存新增行 ∩ 函数行区间）；等于阈值不红，大于才红", () => {
  const withIfs = (n: number) =>
    `export function f(a: boolean) {\n${Array.from(
      { length: n },
      () => "  if (a) { a = !a; }",
    ).join("\n")}\n  return a;\n}`;

  it("圈复杂度 16（15 个 if + 1）判红并点名；15 不红", () => {
    const bad = violationsFor("src/x.ts", parse(withIfs(15)), allLines(30));
    expect(bad).toHaveLength(1);
    expect(bad[0]?.bad.join(" ")).toContain("圈复杂度 16 > 15");
    expect(violationsFor("src/x.ts", parse(withIfs(14)), allLines(30))).toEqual([]);
  });

  it("没动到的存量函数不判（新增行不在它的行区间里）", () => {
    expect(violationsFor("src/x.ts", parse(withIfs(15)), new Set([999]))).toEqual([]);
  });

  it("新增行只是注释 → 不算改动到函数（注释不会改变复杂度）", () => {
    const lines = withIfs(15).split("\n");
    const withComment = [lines[0], "  // 只改了一行注释", ...lines.slice(1)].join("\n");
    expect(violationsFor("src/x.ts", parse(withComment), new Set([2]))).toEqual([]);
    const withJsxComment = [lines[0], "  {/* 只改了一行 JSX 注释 */}", ...lines.slice(1)].join(
      "\n",
    );
    expect(violationsFor("src/x.ts", parse(withJsxComment), new Set([2]))).toEqual([]);
  });
});
