/**
 * `scripts/docs/doc-reading-table.mjs` —— AGENTS.md 那张「强制先读规范文档的改动范围」表是
 * `scripts/docs/doc-reading-map.mjs` 的**渲染产物**（单一出处 = 数据文件，人读面由它渲染）。
 *
 * 判四件（每一件都有各自的失效形态）：
 *   ① 逐格一致：AGENTS.md 那段与渲染结果**内容**相同（列宽是对齐器排的，不进比对）；
 *   ② 内容有差 ⇒ 判不一致并点名行（手改表、加登记忘了刷新，都会红）；
 *   ③ 围栏缺失 ⇒ 判不一致（不给「一致」的假结论）；
 *   ④ `replaceDocReadingTable` 幂等（手改过的那段被刷回数据的样子）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import {
  judgeDocReadingTable,
  renderDocReadingTable,
  replaceDocReadingTable,
  TABLE_BEGIN,
  TABLE_END,
} from "../scripts/docs/doc-reading-table.mjs";
import { DOC_READING_MAP } from "../scripts/docs/doc-reading-map.mjs";

const AGENTS = join(process.cwd(), "AGENTS.md");
const SCRIPT = join(process.cwd(), "scripts", "docs", "doc-reading-table.mjs");

describe("doc-reading-table —— 渲染与判定", () => {
  test("渲染结果带首尾围栏，且每个登记都有一行（不漏行）", () => {
    const text = renderDocReadingTable();
    expect(text.startsWith(TABLE_BEGIN)).toBe(true);
    expect(text.endsWith(TABLE_END)).toBe(true);
    const rows = text
      .split("\n")
      .filter((l) => l.startsWith("| ") && !l.startsWith("| 范围") && !l.startsWith("| ----"));
    expect(rows).toHaveLength(DOC_READING_MAP.length);
    for (const entry of DOC_READING_MAP) {
      expect(
        rows.some((r) => r.includes(entry.scope)),
        entry.scope,
      ).toBe(true);
    }
  });

  test("动作行（paths 为空）用「按动作」+ when，不落空单元格", () => {
    const row = renderDocReadingTable()
      .split("\n")
      .find((l) => l.startsWith("| UI/逻辑分离"));
    expect(row).toContain("按动作");
    expect(row).toContain("视图层新增");
  });

  test("AGENTS.md 那段与渲染结果逐格一致（手改表即红）", () => {
    const verdict = judgeDocReadingTable(readFileSync(AGENTS, "utf8"));
    expect(verdict.ok, verdict.reason).toBe(true);
  });

  test("改了一格内容 ⇒ 判不一致并点名行（列宽不参与比对）", () => {
    const tampered = readFileSync(AGENTS, "utf8").replace("| UI/逻辑分离", "| UI/逻辑分离 手改");
    const verdict = judgeDocReadingTable(tampered);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("doc:reading-table");
  });

  test("围栏缺失 ⇒ 判不一致（不给「一致」的假结论）", () => {
    const verdict = judgeDocReadingTable("# 没有表格的文件");
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("围栏");
  });

  test("replace 把手改过的表刷回数据的样子（内容幂等）", () => {
    const original = readFileSync(AGENTS, "utf8");
    const tampered = original.replace("| UI/逻辑分离", "| UI/逻辑分离 手改");
    expect(tampered).not.toBe(original);
    const fixed = replaceDocReadingTable(tampered);
    expect(judgeDocReadingTable(fixed).ok).toBe(true);
    /* 再刷一次内容不动（幂等：比对的是内容，列宽由 oxfmt 排）。 */
    expect(judgeDocReadingTable(replaceDocReadingTable(fixed)).ok).toBe(true);
  });
});

describe("doc-reading-table —— 入口", () => {
  test("`--check` 在当前仓库上退 0 且报一致", () => {
    const out = execFileSync(process.execPath, [SCRIPT, "--check"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    expect(out).toContain("[doc-reading-table] ✓");
  });
});
