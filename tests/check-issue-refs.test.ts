/**
 * `scripts/gates/check-issue-refs.mjs` 的自检（政策：仓库内容不留 tracker 引用）。
 *
 * 这一版**完全不碰网络**：判据只看文本里有没有「`#` 紧跟数字」，所以假执行者只需要回答 `git`。
 * 有一条用例专门数执行者被调了几次、都拿的是什么命令 —— 「删掉了取数」这件事必须有载体，
 * 否则下一次有人把取数加回来，这里一声不响。
 *
 * 夹具里的样本号一律**运行时拼出来**（下面的 `ref`）：本文件判的就是「仓库内容里不许出现号」，
 * 用例自己不能破例，也不靠 `issue-refs:allow` 豁免糊过去 —— 豁免是留给**必须引用反例原文**的
 * 规范正文的，不是给测试开免检的。
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";

import {
  addedLinesFromDiff,
  diffRunOpts,
  isHistorySurface,
  main,
  refsInLine,
  removedLinesFromDiff,
  stagedDiffArgs,
} from "../scripts/gates/check-issue-refs.mjs";

const workdir = mkdtempSync(path.join(tmpdir(), "issue-refs-"));
const ROOT = path.resolve(import.meta.dirname, "..");

/** 样本引用：拼出来，源码里不留字面的「`#` + 数字」。 */
const ref = (n: number) => `#${n}`;

afterAll(() => {
  rmSync(workdir, { force: true, recursive: true });
});

/** 往临时工作区写一份落点（含父目录），回它的相对路径。 */
function write(rel: string, text: string): string {
  const abs = path.join(workdir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text, "utf8");
  return rel;
}

/** 只答 git 的执行者；顺带记下每一次调用，供「不许问平台」那条断言用。 */
function gitOnlyRun(stdout = "") {
  const calls: Array<string> = [];
  return {
    calls,
    run: (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      return { error: "", status: 0, stdout, stderr: "" };
    },
  };
}

describe("引用形态：都不留，前缀写得多正式也不豁免", () => {
  it("裸号、ISSUE 前缀、PR 前缀一律命中", () => {
    expect(refsInLine(`结论挂在 ${ref(3446)} 上`)).toEqual([ref(3446)]);
    expect(refsInLine(`见 ISSUE ${ref(2444)} 的正文`)).toEqual([ref(2444)]);
    expect(refsInLine(`同族先例 PR ${ref(6651)}`)).toEqual([ref(6651)]);
  });

  it("一行多处全收，顺序按出现", () => {
    expect(refsInLine(`先 ${ref(1101)} 再 ${ref(1102)}，最后 ${ref(1103)}`)).toEqual([
      ref(1101),
      ref(1102),
      ref(1103),
    ]);
  });

  it("不是 tracker 引用的形状不误伤", () => {
    // 误报一次，下一次就没人信这条判据 —— 与「把存量一律判红」是同一种错（§13.13 记着那次实测）。
    expect(refsInLine("#!/usr/bin/env node")).toEqual([]);
    expect(refsInLine("日志落在 cnb-stub-1#001 那一行")).toEqual([]); // 前导 0，不足三位有效号
    expect(refsInLine("#12 与 #99 是列表编号")).toEqual([]);
    expect(refsInLine("颜色写 #fff 与 #0a0b0c")).toEqual([]);
    expect(refsInLine("这一节见 §13.13")).toEqual([]);
    // 文档锚点 slug 也是「# + 数字」开头，但不是 tracker 引用 —— 不排掉它，每次动文档都一片假红。
    expect(
      refsInLine("见 [13.10.5](#13105-碎片化落地改-changelogd不改-changelogmd) 那一节"),
    ).toEqual([]);
    expect(refsInLine("锚点 #13109-改缺陷前先立案 不算号")).toEqual([]);
  });

  it("豁免标记逐行生效（规范正文要能引用反例原文）", () => {
    expect(refsInLine(`反例原文 ${ref(2444)} <!-- issue-refs:allow 本行是反例 -->`)).toEqual([]);
  });
});

describe("历史面豁免：记录不抹，抹等于伪造历史", () => {
  it("changelog.d 与归档文件在豁免内", () => {
    expect(isHistorySurface("changelog.d/2026-12-14-sample.md")).toBe(true);
    expect(isHistorySurface("CHANGELOG-archive.md")).toBe(true);
    expect(isHistorySurface("docs/standards/13-提交与-code-review.md")).toBe(false);
    expect(isHistorySurface("scripts/gates/check-issue-refs.mjs")).toBe(false);
  });

  it("历史面上的新增行只数不判", () => {
    const rel = write("changelog.d/2026-12-14-a.md", `判定全文见 ${ref(3447)} 评论。\n`);
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: gitOnlyRun().run,
    });
    expect(result.code).toBe(0);
    expect(result.problems).toHaveLength(0);
    expect(result.legacy).toBe(1);
  });
});

describe("addedLinesFromDiff：只判本次新增的行", () => {
  const DIFF = [
    "diff --git a/docs/a.md b/docs/a.md",
    "--- a/docs/a.md",
    "+++ b/docs/a.md",
    "@@ -10,0 +11 @",
    `+旧的一行没被碰过 ${ref(1101)}`,
    "@@ -20,0 +22,2 @",
    `+第二块第一行 ${ref(1102)}`,
    "+第二块第二行（无引用）",
  ].join("\n");

  it("行号取新文件侧的坐标，多块与多落点对齐", () => {
    const rows = addedLinesFromDiff(
      () => ({ status: 0, stdout: DIFF, stderr: "", error: "" }),
      ["--cached"],
    );
    expect(rows?.get("docs/a.md")).toEqual([
      { line: 11, text: `旧的一行没被碰过 ${ref(1101)}` },
      { line: 22, text: `第二块第一行 ${ref(1102)}` },
      { line: 23, text: "第二块第二行（无引用）" },
    ]);
  });

  it("git 取不到 ⇒ null（调用方按 fail-closed 退 2）", () => {
    expect(
      addedLinesFromDiff(() => ({ status: 128, stdout: "", stderr: "not a repo" }), ["--cached"]),
    ).toBeNull();
  });

  it("改动面档只判新增行，没碰过的存量不算在本次提交上", () => {
    write("docs/b.md", `存量一行 ${ref(1201)}\n新增一行 ${ref(1202)}\n`);
    const rows = new Map([["docs/b.md", [{ line: 2, text: `新增一行 ${ref(1202)}` }]]]);
    const result = main({
      argv: ["--staged"],
      cwd: workdir,
      rows,
      log: () => undefined,
      run: gitOnlyRun().run,
      env: {},
    });
    expect(result.code).toBe(1);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("docs/b.md:2");
    expect(result.problems.join("\n")).not.toContain(ref(1201));
  });
});

describe("合并态：改动面对到 MERGE_HEAD，不把被并入一侧算成本次新增行", () => {
  it("MERGE_HEAD 在场 ⇒ diff 以它为基准（合并提交只判解冲突带进来的行）", () => {
    const probe = gitOnlyRun("cafebabe000000000000000000000000000000ab\n");
    expect(stagedDiffArgs(probe.run)).toEqual([
      "--cached",
      "cafebabe000000000000000000000000000000ab",
    ]);
    expect(probe.calls[0]).toContain("MERGE_HEAD");
  });

  it("没有 MERGE_HEAD（普通提交）⇒ 维持原 `--cached` 对 HEAD 的面", () => {
    const run = () => ({
      error: "no such ref",
      status: 1,
      stdout: "",
      stderr: "",
    });
    expect(stagedDiffArgs(run)).toEqual(["--cached"]);
  });
});

describe("main：判红只给新增行，全仓档只出读数", () => {
  it("整文件档走 --all ⇒ 列存量不判红", () => {
    const rel = write("docs/c.md", `结论记录见 ${ref(5024)}。\n`);
    const lines: Array<string> = [];
    const log = (line: string) => lines.push(line);
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log,
      run: gitOnlyRun().run,
    });
    expect(result.code).toBe(0);
    expect(result.legacy).toBe(1);
    expect(lines.join("\n")).toContain("不判红的面上");
  });

  it("干净落点 ⇒ 退 0 且恒打结论行", () => {
    const rel = write("docs/d.md", "结论写在本文，不指向任何单。\n");
    const lines: Array<string> = [];
    const log = (line: string) => lines.push(line);
    const result = main({
      argv: ["--all"],
      cwd: workdir,
      files: [rel],
      log,
      run: gitOnlyRun().run,
    });
    expect(result.code).toBe(0);
    expect(result.problems).toHaveLength(0);
    expect(lines.some((l) => l.includes("扫了 1 份落点"))).toBe(true);
  });

  it("一次都不问平台 —— 取数路径必须已经删干净", () => {
    // 走全仓档：这一档会真的调执行者（`git ls-files`），所以「有没有再问 cnb」在这里可数。
    const probe = gitOnlyRun("AGENTS.md\n");
    const result = main({
      argv: ["--all"],
      cwd: ROOT,
      log: () => undefined,
      run: probe.run,
      env: {},
    });
    expect(probe.calls.length).toBeGreaterThan(0);
    // 任何一次调用不是 git（出现 cnb 就是取数被加了回来）都让这条断言红。
    expect(probe.calls.every((c) => c.startsWith("git "))).toBe(true);
    expect(result.code).toBe(0);
  });

  it("改动面取不到 ⇒ 退 2，不冒充「都干净」", () => {
    const lines: Array<string> = [];
    const log = (line: string) => lines.push(line);
    const result = main({
      argv: ["--staged"],
      cwd: workdir,
      log,
      // 临时目录不是 git 检出 ⇒ 读不到暂存清单。
      run: () => ({ error: "ENOENT", status: -1, stdout: "", stderr: "" }),
      env: {},
    });
    expect(result.code).toBe(2);
    expect(lines.join("\n")).toContain("判据没跑成");
  });
});

describe("扫描面：Rust 壳的 .rs 与别处同口径", () => {
  it("改动面档：.rs 新增行里的引用会判红", () => {
    const rel = "src-tauri/src/lib.rs";
    const rows = new Map([[rel, [{ line: 101, text: `// 退出前确认 ${ref(7172)}` }]]]);
    const result = main({
      argv: ["--staged"],
      cwd: workdir,
      rows,
      log: () => undefined,
      run: gitOnlyRun().run,
      env: {},
    });
    expect(result.code).toBe(1);
    expect(result.files).toBe(1);
    expect(result.problems).toEqual([`${rel}:101 — 出现了 tracker 引用 ${ref(7172)}`]);
  });

  it("整文件档：.rs 计入扫描面，不静默放行", () => {
    const rel = write("src-tauri/src/lib.rs", `// 退出前确认 ${ref(7172)}\n`);
    const result = main({
      argv: [],
      cwd: workdir,
      files: [rel],
      log: () => undefined,
      run: gitOnlyRun().run,
      env: {},
    });
    expect(result.files).toBe(1);
    expect(result.code).toBe(1);
    expect(result.problems).toEqual([`${rel}:1 — 出现了 tracker 引用 ${ref(7172)}`]);
  });
});

describe("判据不是空转：它接在真实文件系统上", () => {
  it("MCP 目录改动触发整文件扫：未碰过的旧引用也判红", () => {
    const rel = write("src/server/mcp/sample-tool.ts", `const flag = 1; // 旧 ${ref(7001)}\n`);
    const rows = new Map([[rel, [{ line: 1, text: "const flag = 1;" }]]]);
    const result = main({
      argv: ["--staged"],
      cwd: workdir,
      rows,
      log: () => undefined,
      run: gitOnlyRun().run,
      env: {},
    });
    expect(result.code).toBe(1);
    expect(result.problems).toEqual([`${rel}:1 — 出现了 tracker 引用 ${ref(7001)}`]);
  });

  it("真实 src/server/mcp/** 全量档 0 命中（工具描述原样外发给 AI）", () => {
    const dir = path.join(ROOT, "src/server/mcp");
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => `src/server/mcp/${name}`);
    expect(files.length).toBeGreaterThan(0);
    const result = main({
      argv: [],
      cwd: ROOT,
      files,
      log: () => undefined,
      run: gitOnlyRun().run,
      env: {},
    });
    expect(result.problems).toEqual([]);
    expect(result.files).toBe(files.length);
  });

  it("读不到的落点计入扫描面，不静默当「这一份没引用」", () => {
    const result = main({
      argv: ["--all"],
      cwd: ROOT,
      files: ["docs/这一份不存在-样本.md"],
      log: () => undefined,
      run: gitOnlyRun().run,
    });
    expect(result.files).toBe(1);
    expect(result.problems).toHaveLength(0);
  });
});

describe("拆篇 / 搬移：与新删行逐字相同的是历史内容，不是新写的引用", () => {
  const MOVE_DIFF = [
    "diff --git a/docs/old.md b/docs/old.md",
    "--- a/docs/old.md",
    "+++ /dev/null",
    "@@ -1,1 +0,0 @",
    `-旧文档里的一条 ${ref(3101)} 说明`,
    "diff --git a/docs/new.md b/docs/new.md",
    "--- /dev/null",
    "+++ b/docs/new.md",
    "@@ -0,0 +1,2 @",
    `+旧文档里的一条 ${ref(3101)} 说明`,
    `+这一行是新写的 ${ref(3102)}`,
  ].join("\n");

  it("removedLinesFromDiff 收下被删行、跳过文件头", () => {
    const removed = removedLinesFromDiff(
      () => ({ status: 0, stdout: MOVE_DIFF, stderr: "", error: "" }),
      ["--cached"],
    );
    expect(removed.has(`旧文档里的一条 ${ref(3101)} 说明`)).toBe(true);
    expect(removed.has("a/docs/old.md")).toBe(false);
  });

  it("搬运来的原样行只数不判；同一次改动里新写的引用仍判红", () => {
    const run = () => ({ status: 0, stdout: MOVE_DIFF, stderr: "", error: "" });
    const moved = removedLinesFromDiff(run, ["--cached"]);
    const rows = new Map([
      [
        "docs/new.md",
        [
          { line: 1, text: `旧文档里的一条 ${ref(3101)} 说明` },
          { line: 2, text: `这一行是新写的 ${ref(3102)}` },
        ],
      ],
    ]);
    const result = main({
      argv: ["--staged"],
      cwd: workdir,
      rows,
      moved,
      log: () => undefined,
      run,
      env: {},
    });
    expect(result.code).toBe(1);
    /* 只点名新写的那一行，搬来的那条旧引用计入存量不判红。 */
    expect(result.problems).toEqual([`docs/new.md:2 — 出现了 tracker 引用 ${ref(3102)}`]);
    expect(result.legacy).toBe(1);
  });
});

describe("diffRunOpts：大 diff 的输出上限", () => {
  it("git diff 抬高 maxBuffer，其它命令原样", () => {
    expect(diffRunOpts("git", ["diff", "--cached"], { timeoutMs: 1000 })).toEqual({
      timeoutMs: 1000,
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(diffRunOpts("git", ["status"], {})).toEqual({});
  });
});
