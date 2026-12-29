/**
 * `scripts/gates/check-affected-readdir.cjs` 的判据自测（ISSUE 7181）。
 *
 * 「readdir 遍历真实仓库子树 ⇒ 必须写 @affected-source」——判据解析的是 readdir 的**目标**
 * （锚变量追踪 / 派生变量 / walk 辅助一层 / 目录名字面量数组），不是「文件里出现过目录字面量」。
 * 走纯函数喂夹具钉两侧形状（漏报与误报各钉一组），再核接线（钩子行、声明索引行）与真仓当前态。
 *
 * affected-readdir:ignore —— 本文件把 `readdirSync(join(ROOT,"src"))` 之类当**夹具字符串**喂判据
 * （是被测样本，不是真在遍历仓库），判据扫本文件会自指误报，故显式豁免（口径见判据文件头）。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judgeFileText, scanReaddirTargets } from "../scripts/gates/check-affected-readdir.cjs";

const TOPS = new Set([
  ".githooks",
  ".storybook",
  "docs",
  "e2e",
  "public",
  "scripts",
  "src",
  "tests",
  "tools",
]);

describe("scanReaddirTargets —— readdir 目标的归属解析", () => {
  it("沙盒遍历（mkdtemp 派生）不算扫仓库", () => {
    const text = [
      'import { mkdtempSync, readdirSync } from "node:fs";',
      'const dir = mkdtempSync("tmp-");',
      "readdirSync(dir);",
    ].join("\n");
    expect(scanReaddirTargets(text, TOPS).scanned.size).toBe(0);
  });

  it('join(仓库锚, "src") 的直接遍历算', () => {
    const text = [
      "const ROOT = process.cwd();",
      'for (const e of readdirSync(join(ROOT, "src"))) void e;',
    ].join("\n");
    expect([...scanReaddirTargets(text, TOPS).scanned]).toEqual(["src"]);
  });

  it("数仓库根清单那一形刻意不判（wholeRoot 只作读数）", () => {
    const text = "const entries = readdirSync(process.cwd());";
    const got = scanReaddirTargets(text, TOPS);
    expect(got.scanned.size).toBe(0);
    expect(got.wholeRoot).toBe(true);
  });

  it('walk 辅助函数跟一层调用点（f13 形：collectSource(path.join(process.cwd(), "src"))）', () => {
    const text = [
      "function collectSource(dir: string, out: Array<string> = []): Array<string> {",
      "  for (const entry of readdirSync(dir)) {",
      "    collectSource(entry, out);",
      "  }",
      "  return out;",
      "}",
      'const files = collectSource(path.join(process.cwd(), "src"));',
    ].join("\n");
    expect([...scanReaddirTargets(text, TOPS).scanned]).toEqual(["src"]);
  });

  it("目录名字面量数组 + for..of 的循环根整组算（test-mock-targets 形）", () => {
    const text = [
      'const SCAN_ROOTS = ["src", "tests"];',
      "function walk(dir: string): void {",
      "  for (const x of readdirSync(dir)) void x;",
      "}",
      "for (const root of SCAN_ROOTS) {",
      "  walk(join(process.cwd(), root));",
      "}",
    ].join("\n");
    expect([...scanReaddirTargets(text, TOPS).scanned].sort()).toEqual(["src", "tests"]);
  });

  it("数组形混合空白/逗号仍命中（无歧义量词改写后的功能面）", () => {
    const text = [
      'const SCAN_ROOTS = ["src" ,\t"tests"];',
      "function walk(dir: string): void {",
      "  for (const x of readdirSync(dir)) void x;",
      "}",
      "for (const root of SCAN_ROOTS) {",
      "  walk(join(process.cwd(), root));",
      "}",
    ].join("\n");
    expect([...scanReaddirTargets(text, TOPS).scanned].sort()).toEqual(["src", "tests"]);
  });

  it("数组正则对病理长输入线性完成（CodeQL js/redos 告警 26 的形态回归）", () => {
    /* 旧形 `(?:"[\w.-]+"\s*,?\s*)+` 的 `,` 可吞可放的空白切分在同一输入上有指数多种走法：
     * 一串 `\t"-"` 且无闭合 `]` 时回溯爆开（长输入实测会挂住判据）。改写后每个重复单元
     * 必须以逗号收尾、相邻量词字符集互斥 —— 这里钉时长，防形态回潮。 */
    const evil = `const A = ["-"${'\t"-"'.repeat(600)}\t"-"`;
    const startedAt = Date.now();
    expect(scanReaddirTargets(evil, TOPS).scanned.size).toBe(0);
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it("非仓库顶层的目录名不算（`data` 之类沙盒结构）", () => {
    const text = [
      "const ROOT = process.cwd();",
      'readdirSync(join(ROOT, "data", "backups"));',
    ].join("\n");
    expect(scanReaddirTargets(text, TOPS).scanned.size).toBe(0);
  });
});

describe("judgeFileText —— 命中目录必须被声明覆盖", () => {
  const scan = ["const ROOT = process.cwd();", 'readdirSync(join(ROOT, "src"));'].join("\n");

  it("没声明 ⇒ 红，点名缺的目录与补法", () => {
    const problems = judgeFileText("tests/x.test.ts", scan, TOPS);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("@affected-source src/");
  });

  it("整目录声明覆盖；只声明子路径（src/lib）不覆盖整 src", () => {
    expect(judgeFileText("tests/x.test.ts", `// @affected-source src/\n${scan}`, TOPS)).toEqual([]);
    const partial = judgeFileText("tests/x.test.ts", `// @affected-source src/lib\n${scan}`, TOPS);
    expect(partial).toHaveLength(1);
  });

  it("整仓声明 `.` 覆盖一切", () => {
    expect(judgeFileText("tests/x.test.ts", `// @affected-source .\n${scan}`, TOPS)).toEqual([]);
  });
});

describe("接线与当前态", () => {
  it("钩子有这一步（判定型判据不许没执行者）", () => {
    const hook = readFileSync(".githooks/pre-commit", "utf8");
    expect(hook).toContain(
      'run "readdir 自扫声明对账" node scripts/gates/check-affected-readdir.cjs',
    );
  });

  it("@affected-source 机制登记进「声明 ⇄ 读者」索引（读者在盘 + 执行者 = 本钩子步）", () => {
    const parsed: unknown = JSON.parse(
      readFileSync("scripts/gates/.declaration-readers.json", "utf8"),
    );
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("声明索引不是对象");
    }
    const list: unknown = (parsed as { carriers?: unknown }).carriers;
    if (!Array.isArray(list)) {
      throw new Error("声明索引缺 carriers 数组");
    }
    const rows = list.filter(
      (c): c is Record<string, unknown> => typeof c === "object" && c !== null,
    );
    const row = rows.find((c) => c["id"] === "affected-source-decl");
    expect(row?.["reader"]).toBe("scripts/affected-tests/affected-graph.mjs");
    const executor = row?.["executor"];
    const label: unknown =
      typeof executor === "object" && executor !== null && "label" in executor
        ? executor.label
        : undefined;
    expect(label).toBe("readdir 自扫声明对账");
    expect(readFileSync("scripts/affected-tests/affected-graph.mjs", "utf8")).toContain(
      "declaredSourcesOf",
    );
  });

  it("真仓当前态：readdir 自扫的用例都已按形状声明（本单补齐的账不许再漂）", async () => {
    const mod = await import("../scripts/gates/check-affected-readdir.cjs");
    expect(mod.judgeAll().problems).toEqual([]);
  });
});
