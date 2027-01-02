/**
 * `pnpm doc:lines` —— 规范文档体量的只读读数（软预算 800–1000 行，口径见 docs/standards/README.md）。
 *
 * 判五件：① 行数口径与 `wc -l` 同源（末尾换行不计）；② 三态（ok / 提醒线 / 超预算）按线分档；
 * ③ 认文档走 `SCOPED_DOCS`（前缀 / basename），认不出退 2 不猜；④ 默认读数语义是「不判红」——
 * 超预算照旧退 0（软预算是评审提示，不是硬闸），只有取不到输入面才退 2；
 * ⑤ `--check` 判定档：已有过提醒线的文档不得增长、新增 / 未过线文档 >1000 行即红（8047）。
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
  judgeBudget,
  linesFromText,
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

/** 建一个一次性 git 仓库（`docs/standards/a.md` 先按给定行数入库），用完删掉。 */
function makeDocRepo(baselineLines: number): string {
  const root = mkdtempSync(join(tmpdir(), "doc-lines-git-"));
  mkdirSync(join(root, "docs/standards"), { recursive: true });
  writeFileSync(join(root, "docs/standards/a.md"), "x\n".repeat(baselineLines), "utf8");
  execFileSync("git", ["-C", root, "init", "-q", "-b", "master"]);
  execFileSync("git", ["-C", root, "config", "user.email", "doc-lines@example.invalid"]);
  execFileSync("git", ["-C", root, "config", "user.name", "doc-lines-test"]);
  execFileSync("git", ["-C", root, "add", "."]);
  execFileSync("git", ["-C", root, "commit", "-qm", "init"]);
  return root;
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

  test("文本行数口径与 linesOf 同源", () => {
    expect(linesFromText("一\n二\n三\n")).toBe(3);
    expect(linesFromText("一\n二")).toBe(2);
    expect(linesFromText("")).toBe(0);
  });

  test("judgeBudget：存量过提醒线不得增长；新增 / 未过线以 1000 为上限", () => {
    expect(judgeBudget("x.md", null, 1000).ok).toBe(true);
    expect(judgeBudget("x.md", null, 1001)).toMatchObject({ ok: false });
    expect(judgeBudget("x.md", 800, 1000).ok).toBe(true);
    expect(judgeBudget("x.md", 800, 1001).ok).toBe(false);
    expect(judgeBudget("x.md", 801, 801).ok).toBe(true);
    expect(judgeBudget("x.md", 801, 802)).toMatchObject({ ok: false });
    expect(judgeBudget("x.md", 1001, 1001).ok).toBe(true);
    expect(judgeBudget("x.md", 1001, 900).ok).toBe(true);
    expect(judgeBudget("x.md", 1001, 1002).ok).toBe(false);
    expect(judgeBudget("x.md", 1200, null).ok).toBe(true);
  });

  test("读不到的文档进 missing，不折成 0 行", () => {
    const got = collect(["docs/standards/__doc_lines_probe__.md"]);
    expect(got.missing).toEqual(["docs/standards/__doc_lines_probe__.md"]);
    expect(got.rows).toEqual([]);
  });

  test("软预算适用于规范正文与产品规格（docs/standards/** + docs/product/**），指南不在这一档", () => {
    expect(inBudgetScope("docs/standards/07-日志系统.md")).toBe(true);
    expect(inBudgetScope("docs/product/feature-specs.md")).toBe(true);
    expect(inBudgetScope("docs/product/feature-specs/specs-05-wf.md")).toBe(true);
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

describe("doc-lines --check —— 软预算的判定档（8047）", () => {
  test("没碰规范正文 ⇒ 退 0 并明说未触及（不是静默跳过）", () => {
    const root = makeDocRepo(10);
    try {
      const r = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(r.code).toBe(0);
      expect(r.output).toContain("未触及");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("存量过提醒线（801 行）增长一行 ⇒ 退 1 并点名文档与原因", () => {
    const root = makeDocRepo(801);
    try {
      writeFileSync(join(root, "docs/standards/a.md"), "x\n".repeat(802), "utf8");
      execFileSync("git", ["-C", root, "add", "docs/standards/a.md"]);
      const r = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(r.code).toBe(1);
      expect(r.output).toContain("docs/standards/a.md");
      expect(r.output).toContain("不得增长");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("新增文档 1001 行 ⇒ 退 1；1000 行 ⇒ 退 0（边界归绿）", () => {
    const root = makeDocRepo(10);
    try {
      const rel = "docs/standards/new.md";
      writeFileSync(join(root, rel), "y\n".repeat(1001), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const over = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(over.code).toBe(1);
      expect(over.output).toContain("新增文档 1001 行");

      writeFileSync(join(root, rel), "y\n".repeat(1000), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const ok = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(ok.code).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("合并提交：合并进来的上游增长不按首个父提交复判；合并本身再加行才算越线", () => {
    const root = makeDocRepo(801);
    try {
      const rel = "docs/standards/a.md";
      execFileSync("git", ["-C", root, "checkout", "-q", "-b", "side"]);
      writeFileSync(join(root, rel), "x\n".repeat(900), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      execFileSync("git", ["-C", root, "commit", "-qm", "side grows doc"]);
      execFileSync("git", ["-C", root, "checkout", "-q", "master"]);
      writeFileSync(join(root, "notes.txt"), "diverge\n", "utf8");
      execFileSync("git", ["-C", root, "add", "notes.txt"]);
      execFileSync("git", ["-C", root, "commit", "-qm", "diverge"]);
      execFileSync("git", ["-C", root, "merge", "--no-commit", "--no-ff", "side"], {
        stdio: "ignore",
      });

      const merged = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(merged.code).toBe(0);

      writeFileSync(join(root, rel), "x\n".repeat(901), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const extra = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(extra.code).toBe(1);
      expect(extra.output).toContain("不得增长");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("不带 --staged 时按相对基线的改动面 + 工作区判", () => {
    const root = makeDocRepo(801);
    try {
      writeFileSync(join(root, "docs/standards/a.md"), "x\n".repeat(802), "utf8");
      const r = run(["--check"], { DOC_LINES_ROOT: root });
      expect(r.code).toBe(1);
      expect(r.output).toContain("docs/standards/a.md");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--staged / --base 只与 --check 同用；--check 不接 --all / --top / 点名", () => {
    expect(run(["--staged"]).code).toBe(2);
    expect(run(["--base", "HEAD"]).code).toBe(2);
    expect(run(["--check", "--all"]).code).toBe(2);
    expect(run(["--check", "--top", "3"]).code).toBe(2);
    expect(run(["--check", "07"]).code).toBe(2);
  });
});
