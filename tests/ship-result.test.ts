/**
 * `pnpm ship` 的落盘回读点（ISSUE #3206）：**后台完成不保证唤醒**。
 *
 * 这一档锁住三件事：① sink 一创建就写 `running`（write-ahead，把 `flush()` 从
 * 创建处挪走必红）；② 读数只从 `log()` 原文提取，身份 / 阶段 / PR / 结论不另立
 * 判定；③ 写盘失败 best-effort，绝不把 ship 的三态退码带偏。
 *
 * 落盘路径靠 `resolve` 注入到临时目录，一次也不碰真实 `.git/`。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createShipResultSink,
  formatShipResult,
  readShipResult,
  runResultQuery,
} from "../scripts/ship/ship-result.mjs";

const ROOT = process.cwd();

let fakeGitDir: string;
/** 假 git 目录：让 `gitScratchPath()` 落进临时目录，不碰本机真实检出。 */
const resolve = () => fakeGitDir;

beforeEach(() => {
  fakeGitDir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-result-"));
});

afterEach(() => {
  fs.rmSync(fakeGitDir, { recursive: true, force: true });
});

const resultFile = () => path.join(fakeGitDir, "ship-result.json");

describe("write-ahead 落盘", () => {
  it("sink 一创建就落 status=running（不等第一行 log）", () => {
    createShipResultSink({ root: ROOT, resolve, now: () => "T0" });
    const reading = readShipResult(ROOT, resolve);
    expect(reading.found).toBe(true);
    expect(reading.result?.status).toBe("running");
    expect(reading.result?.exitCode).toBeNull();
    expect(reading.result?.finishedAt).toBeNull();
    expect(reading.result?.startedAt).toBe("T0");
  });

  it("running 的回读明说「没给结论」，不许念成通过", () => {
    createShipResultSink({ root: ROOT, resolve });
    const text = formatShipResult(readShipResult(ROOT, resolve)).join("\n");
    expect(text).toContain("没给结论");
    expect(text).not.toContain("全绿");
  });

  it("每笔 log 同步追加，身份 / 阶段 / PR / 结论都取自原文", () => {
    const seen: Array<string> = [];
    const sink = createShipResultSink({
      root: ROOT,
      resolve,
      args: ["--no-wait"],
      now: () => "T1",
    });
    const log = sink.wrapLog((s) => seen.push(s));
    log("[ship] 分支 feat/x · sha abc1234 · 仓库 moon-read/comfy-app-t3 · 远端 origin");
    log("[ship] ▶ 预检通过 | branch=feat/x | sha=abc1234");
    log("[ship] ▶ 新建 PR | pr=3206 | state=open");
    log("[ship] 结论：exit 1 —— 有事实是红的");

    const mid = readShipResult(ROOT, resolve).result;
    expect(mid?.status).toBe("running");
    expect(mid?.argv).toEqual(["--no-wait"]);
    expect(mid?.branch).toBe("feat/x");
    expect(mid?.headSha).toBe("abc1234");
    expect(mid?.repo).toBe("moon-read/comfy-app-t3");
    expect(mid?.pr).toBe(3206);
    expect(mid?.stages).toEqual([
      "预检通过 | branch=feat/x | sha=abc1234",
      "新建 PR | pr=3206 | state=open",
    ]);
    expect(mid?.conclusion).toContain("exit 1");
    expect(seen).toHaveLength(4);
  });

  it("读数行超上限 ⇒ 保留开头身份与末尾停点，并标 truncated", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] 分支 feat/x · sha abc · 仓库 moon-read/x");
    for (let i = 0; i < 600; i += 1) {
      sink.append(`读数 ${i}`);
    }
    const result = readShipResult(ROOT, resolve).result;
    expect(result?.truncated).toBe(true);
    expect(result?.lines).toHaveLength(500);
    expect(result?.lines[0]).toContain("分支 feat/x");
    expect(result?.lines.at(-1)).toBe("读数 599");
    expect(result?.lineCount).toBe(601);
  });

  it("身份行里的 `(取不到)` 是占位，不冒充仓库名", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] 分支 feat/x · sha abc1234 · 仓库 (取不到) · 远端 (无)");
    const r = readShipResult(ROOT, resolve).result;
    expect(r?.branch).toBe("feat/x");
    expect(r?.headSha).toBe("abc1234");
    expect(r?.repo).toBeNull();
  });

  it("收尾回收的最终结论覆盖先前那句，回读里不留被推翻的声明", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] 结论：exit 0 —— 全绿到终态");
    sink.append("[ship] 含收尾回收的最终结论：exit 1（上面那行 exit 0 是回收之前的结论）");
    expect(readShipResult(ROOT, resolve).result?.conclusion).toContain("exit 1");
  });
});

describe("唯一出口收口", () => {
  it("finish(0) ⇒ green", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.finish(0);
    expect(readShipResult(ROOT, resolve).result).toMatchObject({ status: "green", exitCode: 0 });
  });

  it("finish(1) ⇒ red", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.finish(1);
    expect(readShipResult(ROOT, resolve).result).toMatchObject({ status: "red", exitCode: 1 });
  });

  it("finish(2) ⇒ not-run（没跑起来不等于通过）", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.finish(2);
    expect(readShipResult(ROOT, resolve).result).toMatchObject({ status: "not-run", exitCode: 2 });
  });

  it("编排抛异常 ⇒ interrupted，且把原因留下来", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.fail(new Error("SIGTERM"));
    const result = readShipResult(ROOT, resolve).result;
    expect(result?.status).toBe("interrupted");
    expect(result?.interruptedBy).toBe("SIGTERM");
    expect(result?.exitCode).toBeNull();
  });
});

describe("best-effort 与回读分档", () => {
  it("写盘写不出去 ⇒ 不抛，内存里的结论照旧", () => {
    const sink = createShipResultSink({
      root: ROOT,
      resolve: () => path.join(fakeGitDir, "no", "such", "dir"),
    });
    expect(() => {
      sink.append("[ship] 读数");
    }).not.toThrow();
    expect(() => {
      sink.finish(0);
    }).not.toThrow();
    expect(sink.result.status).toBe("green");
    expect(fs.existsSync(resultFile())).toBe(false);
  });

  it("没有上一次 ⇒ missing（合法读数，不是「没跑过」也不是「通过」）", () => {
    const reading = readShipResult(ROOT, resolve);
    expect(reading).toMatchObject({ found: false, reason: "missing" });
    expect(formatShipResult(reading).join("\n")).toContain("不构成结论");
  });

  it("JSON 坏了 ⇒ unreadable（不是「没有上一次」）", () => {
    fs.writeFileSync(resultFile(), "{ 半截", "utf8");
    const reading = readShipResult(ROOT, resolve);
    expect(reading).toMatchObject({ found: false, reason: "unreadable" });
    expect(formatShipResult(reading).join("\n")).toContain("读不出来");
  });

  it("形状对不上 ⇒ 同样是 unreadable", () => {
    fs.writeFileSync(resultFile(), JSON.stringify({ status: 42 }), "utf8");
    expect(readShipResult(ROOT, resolve).reason).toBe("unreadable");
  });

  it("取不到 git 目录 ⇒ no-git-dir，不往工作区猜路径", () => {
    expect(readShipResult(ROOT, () => null).reason).toBe("no-git-dir");
  });

  it("CLI 回读口跑得起来，且只吐读数", () => {
    const r = spawnSync(process.execPath, ["scripts/ship/ship-result.mjs", "--json"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    /* #4764：退出码反映被跟踪那一跑的死活 —— 没有/绿/红/跑中等都合法；
     * 这一格只验「CLI 跑得起来、只吐读数」，不锁具体哪一码。 */
    expect([0, 1, 2, 4]).toContain(r.status);
    expect(r.stdout).toContain('"found"');
    expect(r.stdout).toContain('"path"');
  });
});

describe("状态与事件（ISSUE #3923）", () => {
  it("阶段行拆成结构化事件：stage 名 + key=value facts，时刻取自注入的 now", () => {
    let t = 0;
    const sink = createShipResultSink({ root: ROOT, resolve, now: () => `T${(t += 1)}` });
    sink.append("[ship] ▶ 新建 PR | pr=3923 | title=feat(ship): 状态与事件 | state=open");
    const r = readShipResult(ROOT, resolve).result;
    const stageEvents = r?.events.filter((e) => e.kind === "stage") ?? [];
    expect(stageEvents).toHaveLength(1);
    /* T1 是 startedAt、T2 是 start 事件，阶段事件是 T3。 */
    expect(stageEvents[0]).toMatchObject({
      at: "T3",
      stage: "新建 PR",
      facts: { pr: "3923", title: "feat(ship): 状态与事件", state: "open" },
    });
    expect(r?.stages).toEqual(["新建 PR | pr=3923 | title=feat(ship): 状态与事件 | state=open"]);
  });

  it("start / conclusion / finished 各有一条事件；finished 带退码与三态", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] 结论：exit 0 —— 全绿到终态");
    sink.finish(0);
    const r = readShipResult(ROOT, resolve).result;
    expect(r?.events.map((e) => e.kind)).toEqual(["start", "conclusion", "finished"]);
    expect(r?.events.at(-1)?.facts).toEqual({ exit: "0", status: "green" });
  });

  it("编排被打断 ⇒ interrupted 事件带上原因", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.fail(new Error("SIGTERM"));
    const last = readShipResult(ROOT, resolve).result?.events.at(-1);
    expect(last?.kind).toBe("interrupted");
    expect(last?.text).toBe("SIGTERM");
  });

  it("事件超上限 ⇒ 保留最新 200 条并如实标记截断", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    for (let i = 0; i < 250; i += 1) {
      sink.append(`[ship] ▶ 阶段 ${i} | n=${i}`);
    }
    const r = readShipResult(ROOT, resolve).result;
    expect(r?.events).toHaveLength(200);
    expect(r?.eventsTruncated).toBe(true);
    /* start + 250 条阶段 = 251 条，丢掉最旧 51 条 ⇒ 首条是「阶段 50」。 */
    expect(r?.events[0]).toMatchObject({ kind: "stage", stage: "阶段 50" });
    expect(r?.events.at(-1)).toMatchObject({ kind: "stage", stage: "阶段 249" });
  });

  it("原子落盘：写完不留临时文件，轮询方读到的总是完整 JSON", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] ▶ 预检通过 | branch=feat/x | sha=abc1234");
    sink.finish(0);
    expect(fs.readdirSync(fakeGitDir)).toEqual(["ship-result.json"]);
    expect(() => {
      JSON.parse(fs.readFileSync(resultFile(), "utf8"));
    }).not.toThrow();
  });

  it("旧版 v1 文件没有 events 字段 ⇒ 按空清单读，格式化不炸", () => {
    fs.writeFileSync(
      resultFile(),
      JSON.stringify({ version: 1, status: "running", startedAt: "T0", stages: [], lines: [] }),
      "utf8",
    );
    const reading = readShipResult(ROOT, resolve);
    expect(reading.found).toBe(true);
    expect(formatShipResult(reading).join("\n")).toContain("事件（0）");
  });

  it("runResultQuery：human / json / 退码（没有上一次 = 合法读数 0）", () => {
    const out: Array<string> = [];
    expect(runResultQuery({ log: (s) => out.push(s), root: ROOT, resolve })).toBe(0);
    expect(out.join("\n")).toContain("没有上一次 ship 的落盘读数");

    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] ▶ 预检通过 | branch=feat/x | sha=abc1234");
    sink.finish(0);
    const json: Array<string> = [];
    expect(runResultQuery({ log: (s) => json.push(s), root: ROOT, json: true, resolve })).toBe(0);
    /* 字符串断言代替 JSON.parse：`parsed.found` 那一族 any 扩散是 lint 的硬红。 */
    const jsonText = json.join("");
    expect(jsonText).toContain('"found": true');
    expect(jsonText).toContain('"kind": "finished"');

    fs.writeFileSync(resultFile(), "{ 半截", "utf8");
    expect(runResultQuery({ log: () => undefined, root: ROOT, resolve })).toBe(2);
  });

  it("#4764：退出码反映被跟踪那一跑的死活，不是「这次读成功」", () => {
    /* running ⇒ 4（无终态），不落 0 —— 0 在只读口上会被读成「写链绿到终态」。 */
    const running = createShipResultSink({ root: ROOT, resolve });
    running.append("[ship] ▶ 等 CI | build=cnb-x | pr=4764");
    expect(runResultQuery({ log: () => undefined, root: ROOT, resolve })).toBe(4);

    /* 被打断 ⇒ 2（没给结论，与 ship:wait 同档）。 */
    running.fail("boom");
    expect(runResultQuery({ log: () => undefined, root: ROOT, resolve })).toBe(2);

    /* 收口了 ⇒ 照抄那一跑的 exitCode（红 1）。 */
    running.finish(1);
    expect(runResultQuery({ log: () => undefined, root: ROOT, resolve })).toBe(1);
  });
});

describe("判红精简读数（一次 --result 读到失败格 / 失败行，免二次 diagnose）", () => {
  it("从判红自动回读原文认出 job / step / 注解 / 归因 / 日志路径，独立封顶", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append(
      "[ship] ✗ CI 红（build cnb-s6b-1kb0qjlfo）。日志：https://cnb.cool/x/-/build/logs/cnb-s6b-1kb0qjlfo",
    );
    sink.append("[ship] ✗ job「test-gates」失败注解（共 2 条）：");
    sink.append("[ship]   失败 step #1「固定结构用例」（failure）");
    sink.append(
      "[ship]     2026-12-29T12:01:39.3464229Z ##[error]固定结构用例 红（退出码 1）： FAIL node tests/lib-node-only-declarations.test.ts",
    );
    sink.append(
      "[ship]     2026-12-29T12:01:39.3517346Z ##[error]Process completed with exit code 1.",
    );
    sink.append(
      String.raw`[ship] 全量日志已落盘：G:\Temp\comfy-ship-gh-logs\run-52515965824.log（CNB 侧 relay 正文）`,
    );
    sink.append(
      "[ship] 结论：内容判据（失败在判据步骤「固定结构用例」—— 本轮改动要过的那一格没过去）",
    );
    sink.append("[ship] 结论：exit 1 —— 有事实是红的");
    sink.finish(1);

    const r = readShipResult(ROOT, resolve).result;
    expect(r?.failure).toMatchObject({
      jobs: ["test-gates"],
      steps: ["固定结构用例"],
      errors: [
        "固定结构用例 红（退出码 1）： FAIL node tests/lib-node-only-declarations.test.ts",
        "Process completed with exit code 1.",
      ],
      origin: "内容判据（失败在判据步骤「固定结构用例」—— 本轮改动要过的那一格没过去）",
      logFile: String.raw`G:\Temp\comfy-ship-gh-logs\run-52515965824.log`,
    });
    /* 主结论仍是最终那句 exit 1，归因另存不覆盖。 */
    expect(r?.conclusion).toContain("exit 1");
    const text = formatShipResult(readShipResult(ROOT, resolve)).join("\n");
    expect(text).toContain("失败精简读数");
    expect(text).toContain("失败 job：test-gates");
    expect(text).toContain("失败行：固定结构用例 红");
    expect(text).toContain("归因：内容判据");
  });

  it("失败注解超上限 ⇒ 封顶 8 条，且不受 lines 500 行裁剪影响", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    /* 先把 lines 顶过上限，验证 failure 是独立字段、不被裁掉。 */
    for (let i = 0; i < 540; i += 1) {
      sink.append(`噪音行 ${i}`);
    }
    sink.append("[ship] ✗ job「static-gates」");
    for (let i = 0; i < 20; i += 1) {
      sink.append(`[ship]     ##[error]失败注解 ${i}`);
    }
    const r = readShipResult(ROOT, resolve).result;
    expect(r?.truncated).toBe(true);
    expect(r?.failure?.jobs).toEqual(["static-gates"]);
    expect(r?.failure?.errors).toHaveLength(8);
    expect(r?.failure?.errors[0]).toBe("失败注解 0");
  });

  it("绿跑不留空壳 failure 字段；畸形 failure 字段按「没有」读，不炸回读", () => {
    const sink = createShipResultSink({ root: ROOT, resolve });
    sink.append("[ship] 结论：exit 0 —— 全绿到终态");
    sink.finish(0);
    expect(readShipResult(ROOT, resolve).result?.failure).toBeUndefined();

    fs.writeFileSync(
      resultFile(),
      JSON.stringify({
        version: 2,
        status: "red",
        startedAt: "T0",
        stages: [],
        lines: [],
        failure: "畸形字符串",
      }),
      "utf8",
    );
    expect(() => formatShipResult(readShipResult(ROOT, resolve))).not.toThrow();
    expect(formatShipResult(readShipResult(ROOT, resolve)).join("\n")).not.toContain(
      "失败精简读数",
    );
  });
});
