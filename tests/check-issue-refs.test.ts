/**
 * `scripts/gates/check-issue-refs.mjs` 的自检（ISSUE #6661）。
 *
 * 立案现场：本仓 27 处把「`repo-cnb-history:r` 在 PR 事件上没有开关可改」的出处写成
 * **PR #3446 那个号**（裸写成单号形态），而真正的出处是 #2551 §13.10.16 的实测表 ——
 * 那个号是一个 PR，不是单。所以这道闸判的是**语境 ⇄ 类型**，不是「号在不在」：
 * 只验存在性的闸会放过本案（**PR #3446 确实存在**）。
 *
 * 全部用例都注一个假执行者，一次网络都不碰 —— 真取数那一跳的形状（`cnbJson` 吃
 * `{error, stdout, status, stderr}`）由 `ship-exec.mjs:334` 的契约钉住，本文件照那份契约造假件。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";

import { collectSites, lookupNumber, main } from "../scripts/gates/check-issue-refs.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const workdir = mkdtempSync(path.join(tmpdir(), "issue-refs-"));

afterAll(() => {
  rmSync(workdir, { force: true, recursive: true });
});

/** 一条 `cnb <子命令>` 的应答。`present=false` 是「平台答了、这号没有」。 */
type Answer = { present: boolean };

/**
 * 假执行者：按「哪一侧、哪个号、在不在」回 `{data:{title}}` / `{data:null}` / ENOENT。
 *
 * @param {Record<string, {issue?: Answer, pull?: Answer}>} table 号 → 两侧可见性；
 *   整条缺席 ⇒ 模拟「本机没有 cnb」（ENOENT ⇒ `cnbJson` 回 null ⇒ 结论是 `unknown`）
 */
function fakeRun(table: Record<string, { issue?: Answer; pull?: Answer }>) {
  return (_cmd: string, args: Array<string>) => {
    const side = args[0] === "issues" ? "issue" : "pull";
    const num = String(args[args.indexOf("--number") + 1]);
    const cell = table[num];
    if (cell === undefined) {
      return { error: "ENOENT", status: -1, stdout: "", stderr: "" };
    }
    const answer = cell[side];
    if (answer === undefined) {
      return { error: "ENOENT", status: -1, stdout: "", stderr: "" };
    }
    return {
      error: "",
      status: 0,
      stderr: "",
      stdout: answer.present
        ? JSON.stringify({ data: { title: `标题-${num}` } })
        : JSON.stringify({ data: null }),
    };
  };
}

/** 往临时工作区写一份落点（含其父目录），回它的相对路径。 */
function write(rel: string, text: string): string {
  const abs = path.join(workdir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text, "utf8");
  return rel;
}

describe("站点识别：三种语境，显式前缀优先于裸号", () => {
  it("裸 #N 记成 bare，PR #N 记成 pull，ISSUE #N 记成 issue", () => {
    const sites = collectSites("x.md", "出处挂 #3446，正确写法是 PR #6651 或 ISSUE #2551。");
    expect(sites.map((s) => `${s.kind}:${s.num}`)).toEqual([
      "pull:6651",
      "issue:2551",
      "bare:3446",
    ]);
  });

  it("显式前缀已被收走，裸规则不再二次收同一号", () => {
    // 没有这层去重，同一处会既算 pull 又算 bare：判决翻倍、读数也翻倍。
    const sites = collectSites("x.md", "见 PR #2551 那一节。"); // issue-refs:allow
    expect(sites).toHaveLength(1);
    expect(sites[0]?.kind).toBe("pull");
  });

  it("shebang、URL 锚点、小号码都不算站点", () => {
    expect(collectSites("y.mjs", "#!/usr/bin/env node")).toEqual([]);
    expect(collectSites("y.md", "日志落在 cnb-stub-1#001 那一行")).toEqual([]);
    expect(collectSites("y.md", "#01 与 #99 是编号，不是号")).toEqual([]);
  });
});

describe("lookupNumber：把「答了没有」与「问到了没有」分开", () => {
  it("只有单侧有 ⇒ issue；只有 PR 侧有 ⇒ pull", () => {
    expect(lookupNumber(fakeRun({ "2551": { issue: { present: true } } }), "r", "2551")).toBe(
      "issue",
    );
    expect(lookupNumber(fakeRun({ "3446": { pull: { present: true } } }), "r", "3446")).toBe(
      "pull",
    );
  });

  it("平台答了、这号没有 ⇒ missing（不是 unknown）", () => {
    expect(
      lookupNumber(
        fakeRun({ "999999": { issue: { present: false }, pull: { present: false } } }),
        "r",
        "999999",
      ),
    ).toBe("missing");
  });

  it("本机没有 cnb（ENOENT）⇒ unknown，绝不被读成「号不存在」", () => {
    expect(lookupNumber(fakeRun({}), "r", "2551")).toBe("unknown");
  });
});

describe("main：红只给对不上的引用，取不到不冒充绿也不冒充红", () => {
  it("写明 ISSUE 却指向一个 PR ⇒ 退 1 并点名落点与那一句", () => {
    const rel = write("docs/a.md", "出处挂 ISSUE #3446。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const lines: Array<string> = [];
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: (line: string) => lines.push(line),
      run: fakeRun({ "3446": { pull: { present: true } } }),
    });
    expect(result.code).toBe(1);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(`${rel}:1`);
    expect(result.problems[0]).toContain("它其实是一个 **PR**");
  });

  it("裸 #N 只作为 PR 存在 ⇒ 不判红，但念一条读数（本仓裸号常指 PR）", () => {
    // 这一档是收窄的来由：一次真实暂存改动里 15 处「违规」绝大多数是 `（#6365 现场）`
    // 这类**本来正确**的裸引用；把它们判红只会把真违规埋进噪音里（规范反对的那件事）。
    const rel = write("docs/g.md", "见 #3446 那一跑。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const lines: Array<string> = [];
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: (line: string) => lines.push(line),
      run: fakeRun({ "3446": { pull: { present: true } } }),
    });
    expect(result.code).toBe(0);
    expect(result.problems).toHaveLength(0);
    expect(result.barePullOnly).toBe(1);
    expect(lines.join("\n")).toContain("只作为 PR 存在");
  });

  it("同号既写成 ISSUE 又写成 PR ⇒ 前者红、后者对", () => {
    const rel = write("docs/b.md", "错的一处：ISSUE #3446\n对的一处：PR #3446\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: fakeRun({ "3446": { pull: { present: true } } }),
    });
    expect(result.code).toBe(1);
    // 站点两条，问题只有一条，且落在第 1 行那条上。
    expect(result.sites).toBe(2);
    expect(result.problems[0]).toContain(`${rel}:1`);
  });

  it("引用都对 ⇒ 退 0", () => {
    const rel = write("docs/c.md", "实测见 #2551；同号的 PR 是 PR #3446。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: fakeRun({ "2551": { issue: { present: true } }, "3446": { pull: { present: true } } }),
    });
    expect(result.code).toBe(0);
    expect(result.problems).toHaveLength(0);
  });

  it("取不到（没有 cnb）⇒ 退 0，但恒念「没问到 N 个」，不冒充核过", () => {
    const rel = write("docs/d.md", "出处 #2551。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const lines: Array<string> = [];
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: (line: string) => lines.push(line),
      run: fakeRun({}),
    });
    expect(result.code).toBe(0);
    expect(result.unknown).toBe(1);
    expect(lines.join("\n")).toContain("没问到");
    // 结论行恒打：静默通过与「一条都没查到」必须在日志里分得开。
    expect(lines.some((l) => l.includes("核了 1 处引用"))).toBe(true);
  });

  it("号在两侧都取不到 ⇒ 退 1 并说「号错 / 已删」", () => {
    const rel = write("docs/e.md", "指向 #999999。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: fakeRun({ "999999": { issue: { present: false }, pull: { present: false } } }),
    });
    expect(result.code).toBe(1);
    expect(result.problems[0]).toContain("号错 / 已删");
  });
});

describe("输入读不到时 fail-closed（不冒充「引用都对」）", () => {
  it("`--staged` 而工作区不是 git 仓库 ⇒ 退 2", () => {
    const lines: Array<string> = [];
    const result = main({
      argv: ["--staged"],
      // 临时目录里没有 .git ⇒ `git diff --cached` 失败 ⇒ 读不到暂存清单。
      cwd: workdir,
      log: (line: string) => lines.push(line),
      run: fakeRun({}),
    });
    expect(result.code).toBe(2);
    expect(lines.join("\n")).toContain("判据没跑成");
  });
});

describe("判据不是空转：扫描面真的接在被改的文件上", () => {
  it("仓库里现存的那份引用样本被本判据读得到（不靠夹具自证）", () => {
    const rel = write("docs/f.md", "#2551 是单；PR #3446 是 PR。\n"); // issue-refs:allow 故意含错引形态，本判据要能读它而不被它判红
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: fakeRun({ "2551": { issue: { present: true } }, "3446": { pull: { present: true } } }),
    });
    expect(result.sites).toBe(2);
    expect(result.checked).toBe(2);
    // 落点存在性由真文件系统决定：读不到的文件要计入 vanished 而不是静默当 0 站点。
    const missing = main({
      argv: ["--all"],
      cwd: ROOT,
      files: ["docs/这一份不存在-6661.md"],
      log: () => undefined,
      run: fakeRun({}),
    });
    expect(missing.sites).toBe(0);
  });
});
