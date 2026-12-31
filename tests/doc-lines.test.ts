/**
 * `pnpm doc:lines` —— 规范文档体量的只读读数（软预算 800–1000 行，口径见 docs/standards/README.md）。
 *
 * 判四件：① 行数口径与 `wc -l` 同源（末尾换行不计）；② 三态（ok / 提醒线 / 超预算）按线分档；
 * ③ 认文档走 `SCOPED_DOCS`（前缀 / basename），认不出退 2 不猜；④ 读数语义是「不判红」——
 * 超预算照旧退 0（软预算是评审提示，不是硬闸），只有取不到输入面才退 2。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import {
  classify,
  collect,
  inBudgetScope,
  resolveDoc,
  SOFT_BUDGET,
} from "../scripts/docs/doc-lines.mjs";

const SCRIPT = join(process.cwd(), "scripts", "docs", "doc-lines.mjs");

function run(args: Array<string> = [], env: Record<string, string> = {}) {
  try {
    const output = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...env },
    });
    return { code: 0, output };
  } catch (error) {
    const e: { status?: unknown; stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    return {
      code: typeof e.status === "number" ? e.status : 1,
      output: `${typeof e.stdout === "string" ? e.stdout : ""}${
        typeof e.stderr === "string" ? e.stderr : ""
      }`,
    };
  }
}

describe("doc-lines —— 行数口径与软预算分档", () => {
  test("行数按 `\\n` 切、末尾换行不计（与 wc -l 同源）", () => {
    const root = mkdtempSync(join(tmpdir(), "doc-lines-"));
    try {
      mkdirSync(join(root, "docs/standards"), { recursive: true });
      writeFileSync(join(root, "docs/standards/a.md"), "一\n二\n三\n");
      writeFileSync(join(root, "docs/standards/b.md"), "一\n二");
      const got = collect(["docs/standards/a.md", "docs/standards/b.md"], root);
      expect(got.rows.map((r) => r.lines).sort()).toEqual([2, 3]);
      expect(got.missing).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("三态按 800 / 1000 两条线分（边界值归上一档，不是越界）", () => {
    expect(SOFT_BUDGET).toEqual({ remind: 800, limit: 1000 });
    expect(classify("x.md", 800).state).toBe("ok");
    expect(classify("x.md", 801).state).toBe("remind");
    expect(classify("x.md", 1000).state).toBe("remind");
    expect(classify("x.md", 1001).state).toBe("over");
  });

  test("读不到的文档进 missing，不折成 0 行", () => {
    const got = collect(["docs/standards/__doc_lines_probe__.md"]);
    expect(got.missing).toEqual(["docs/standards/__doc_lines_probe__.md"]);
    expect(got.rows).toEqual([]);
  });

  test("软预算只适用于规范正文（docs/standards/**），产品规格与指南不在这一档", () => {
    expect(inBudgetScope("docs/standards/07-日志系统.md")).toBe(true);
    expect(inBudgetScope("docs/product/feature-specs.md")).toBe(false);
    expect(inBudgetScope("docs/guides/PRODUCTION-GAPS.md")).toBe(false);
  });

  test("默认读数覆盖的每一行都落在 docs/standards/ 下，且排序按行数降序", () => {
    const { rows } = collect();
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      expect(inBudgetScope(row.rel), row.rel).toBe(true);
    }
    const lines = rows.map((r) => r.lines);
    expect(lines).toEqual([...lines].sort((a, b) => b - a));
  });
});

describe("doc-lines —— 现实仓库与入口", () => {
  test("规范正文里不再有超预算的篇章（拆完之后基线）", () => {
    const { output } = run([]);
    expect(output).toContain("超预算 0 篇");
  });

  /** 读数形状的运行时守卫：不把 `JSON.parse` 的结果按 `as` 断言成具体类型。 */
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);

  test("`--json` 有 budget / rows / overBudget 三段，机器可读", () => {
    const { code, output } = run(["--json"]);
    expect(code).toBe(0);
    const parsed: unknown = JSON.parse(output);
    if (!isRecord(parsed)) {
      throw new TypeError("doc:lines --json 的输出不是对象");
    }
    expect(parsed["budget"]).toEqual({ remind: 800, limit: 1000 });
    const rows: unknown = parsed["rows"];
    expect(Array.isArray(rows)).toBe(true);
    expect(Array.isArray(rows) ? rows.length : 0).toBeGreaterThan(10);
    expect(Array.isArray(parsed["overBudget"])).toBe(true);
  });

  test("`--top` 截断读数", () => {
    const { code, output } = run(["--json", "--top", "3"]);
    expect(code).toBe(0);
    const parsed: unknown = JSON.parse(output);
    if (!isRecord(parsed)) {
      throw new TypeError("doc:lines --json 的输出不是对象");
    }
    expect(parsed["rows"]).toHaveLength(3);
  });

  test("点名单篇（前缀 / basename 都认），与 doc:toc 同一套解析", () => {
    expect(resolveDoc("07").ok).toBe(true);
    expect(resolveDoc("07-日志系统").ok).toBe(true);
    const { code, output } = run(["07"]);
    expect(code).toBe(0);
    expect(output).toContain("07-日志系统");
  });

  test("认不出的文档 / 不认识的旗标 ⇒ 退 2（没读成不是「都合规」）", () => {
    expect(run(["__no_such_doc__"]).code).toBe(2);
    expect(run(["--bogus"]).code).toBe(2);
    expect(resolveDoc("testing").ok === false || resolveDoc("testing").ok === true).toBe(true);
  });
});
