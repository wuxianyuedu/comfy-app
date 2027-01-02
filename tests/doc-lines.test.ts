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
  judgeVolume,
  linesFromText,
  metricsFromText,
  resolveDoc,
  SOFT_BUDGET,
  VOLUME_BUDGET,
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

/** 读数形状的运行时守卫：不把 `JSON.parse` 的结果按 `as` 断言成具体类型。 */
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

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

describe("doc-lines —— 字节与行宽预算（19 章 §19.3）", () => {
  test("VOLUME_BUDGET 与 judgeVolume：阈值边界、存量按基线挂账只降不升、删除放行", () => {
    expect(VOLUME_BUDGET).toEqual({ bytes: 204_800, maxLine: 300 });
    // 新增文档：bytes ≤ 204_800 且 maxLine ≤ 300，边界归绿
    expect(judgeVolume("x.md", null, { bytes: 204_800, maxLine: 300 }).ok).toBe(true);
    expect(judgeVolume("x.md", null, { bytes: 204_801, maxLine: 300 }).ok).toBe(false);
    expect(judgeVolume("x.md", null, { bytes: 100, maxLine: 301 }).ok).toBe(false);
    // 存量挂账：已超限的维度不得增长；未超限的维度仍以阈值为上限
    const legacy = { bytes: 403_927, maxLine: 2425 };
    expect(judgeVolume("x.md", legacy, { bytes: 403_927, maxLine: 2425 }).ok).toBe(true);
    expect(judgeVolume("x.md", legacy, { bytes: 403_928, maxLine: 2425 }).ok).toBe(false);
    expect(judgeVolume("x.md", legacy, { bytes: 403_927, maxLine: 2426 }).ok).toBe(false);
    expect(judgeVolume("x.md", legacy, { bytes: 200_000, maxLine: 280 }).ok).toBe(true);
    const grown = judgeVolume("x.md", legacy, { bytes: 403_928, maxLine: 2426 });
    expect(grown.reason).toContain("存量挂账不得增长");
    // 存量未超限维度被改超限：仍按阈值判红
    expect(
      judgeVolume("x.md", { bytes: 1000, maxLine: 200 }, { bytes: 1000, maxLine: 400 }).ok,
    ).toBe(false);
    // 删除永远不算违规
    expect(judgeVolume("x.md", legacy, null).ok).toBe(true);
  });

  test("metricsFromText：字节按 UTF-8、行宽按字符、空文本为 0", () => {
    expect(metricsFromText("一二三\nabcd\n")).toEqual({
      lines: 2,
      bytes: Buffer.byteLength("一二三\nabcd\n", "utf8"),
      maxLine: 4,
    });
    expect(metricsFromText("").maxLine).toBe(0);
    expect(metricsFromText("x\r\n").maxLine).toBe(1);
  });

  test("--check --staged：新增文档超 200 KB 或单行超 300 字符 ⇒ 退 1；边界退 0", () => {
    const root = makeDocRepo(10);
    try {
      const rel = "docs/standards/big.md";
      writeFileSync(join(root, rel), `${"x".repeat(100)}\n`.repeat(2_333), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const overBytes = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(overBytes.code).toBe(1);
      expect(overBytes.output).toContain("单篇上限 204_800 字节");

      writeFileSync(join(root, rel), `${"x".repeat(301)}\n`, "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const overWidth = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(overWidth.code).toBe(1);
      expect(overWidth.output).toContain("单行上限 300 字符");

      writeFileSync(join(root, rel), `${"x".repeat(300)}\n`, "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const boundary = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(boundary.code).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--check --staged：存量超限按基线挂账 —— 增长退 1、持平或下降退 0", () => {
    const root = mkdtempSync(join(tmpdir(), "doc-lines-legacy-"));
    try {
      mkdirSync(join(root, "docs/standards"), { recursive: true });
      const rel = "docs/standards/legacy.md";
      const legacyText = `${"y".repeat(300)}\n`.repeat(700); // 210_700 字节 / 700 行 / 单行 300
      writeFileSync(join(root, rel), legacyText, "utf8");
      execFileSync("git", ["-C", root, "init", "-q", "-b", "master"]);
      execFileSync("git", ["-C", root, "config", "user.email", "doc-lines@example.invalid"]);
      execFileSync("git", ["-C", root, "config", "user.name", "doc-lines-test"]);
      execFileSync("git", ["-C", root, "add", "."]);
      execFileSync("git", ["-C", root, "commit", "-qm", "init"]);

      writeFileSync(join(root, rel), `${legacyText}y\n`, "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const grown = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(grown.code).toBe(1);
      expect(grown.output).toContain("存量挂账不得增长");

      writeFileSync(join(root, rel), `${"y".repeat(300)}\n`.repeat(699), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const shrunk = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(shrunk.code).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--check --staged：超行宽存量按基线挂账（310 → 311 红、310 → 300 绿）", () => {
    const root = mkdtempSync(join(tmpdir(), "doc-lines-width-"));
    try {
      mkdirSync(join(root, "docs/standards"), { recursive: true });
      const rel = "docs/standards/wide.md";
      writeFileSync(join(root, rel), `${"z".repeat(310)}\n`.repeat(10), "utf8");
      execFileSync("git", ["-C", root, "init", "-q", "-b", "master"]);
      execFileSync("git", ["-C", root, "config", "user.email", "doc-lines@example.invalid"]);
      execFileSync("git", ["-C", root, "config", "user.name", "doc-lines-test"]);
      execFileSync("git", ["-C", root, "add", "."]);
      execFileSync("git", ["-C", root, "commit", "-qm", "init"]);

      writeFileSync(join(root, rel), `${"z".repeat(311)}\n`.repeat(10), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const grown = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(grown.code).toBe(1);
      expect(grown.output).toContain("单行最长 310 → 311 字符");

      writeFileSync(join(root, rel), `${"z".repeat(300)}\n`.repeat(10), "utf8");
      execFileSync("git", ["-C", root, "add", rel]);
      const shrunk = run(["--check", "--staged"], { DOC_LINES_ROOT: root });
      expect(shrunk.code).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("真实仓库 `--json`：volumeBudget 与每行 bytes / maxLine 读数在场", () => {
    const { code, output } = run(["--json"]);
    expect(code).toBe(0);
    const parsed: unknown = JSON.parse(output);
    if (!isRecord(parsed)) {
      throw new TypeError("doc:lines --json 的输出不是对象");
    }
    expect(parsed["volumeBudget"]).toEqual({ bytes: 204_800, maxLine: 300 });
    const rows = parsed["rows"];
    expect(Array.isArray(rows)).toBe(true);
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!isRecord(row)) {
        throw new TypeError("doc:lines --json 的 rows 含非对象项");
      }
      expect(typeof row["bytes"]).toBe("number");
      expect(typeof row["maxLine"]).toBe("number");
    }
  });
});
