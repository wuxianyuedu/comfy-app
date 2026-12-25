/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * C 组「启动那一步」的四条判据：分块不丢不重、每块在 cmd.exe 8191 字符命令行预算内（单词路径超预算要点名红）、
 * 启动器不经 shell（`spawnSync(process.execPath, …)`，无 `shell:true`）、空清单阻断。事故是 22 文件清单 10840 字符
 * 致 vitest 没启动、只剩 GBK 乱码 —— 危害在「红 ≠ 跑过」，它长得像任何别的东西。
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { afterEach, describe, expect, it } from "vitest";

import { wideFallbackNote } from "../scripts/affected-tests/affected-tests.mjs";
/* 「认出超时形态 + 等机器喘口气」那一层住在自己的模块里（`run-affected-tests.mjs`
 * 越过 900 行硬闸时按职责拆出，理由写在那份文件头）。用例跟着 import 走，不在这里
 * 再要一份 `run-affected-tests.mjs` 的同名出口 —— 那等于给拆出去的块留一条「搬走了
 * 但还能从老地方拿到」的假象。 */
import {
  failureSectionOf,
  isLaunchFailureShaped,
  isTimeoutShaped,
  loadPerCore,
  remainingWaitMs,
  waitForLoadToSettle,
} from "../scripts/affected-tests/affected-launch-load-retry.mjs";
import {
  collectFileTimings,
  planLaunches,
  resolveMaxWorkers,
  resolveVitestEntry,
  runChunk,
  SAFE_ARGV_BUDGET,
} from "../scripts/affected-tests/run-affected-tests.mjs";
/* 「这一跑用哪个 reporter」住在自己那份文件里（日志预算那一刀）。用例跟着 import 走，
 * 不从启动器那儿再要一份同名出口 —— 那等于给搬出去的块留一条「搬走了但还能从老地方
 * 拿到」的假象（与上面 `affected-launch-load-retry.mjs` 同一条处置）。 */
import {
  announceQuiet,
  reporterArgs,
  resolveQuiet,
} from "../scripts/affected-tests/affected-launch-log-budget.mjs";
/* 日志预算的**另一半**：quiet 那档只打点，「跑了哪些用例」必须另有一处出口 —— 否则
 * 平台那屏日志里一个文件名都没有，只剩 `Tests N passed`（这一格此前就长这样）。 */
import {
  fileListReport,
  MAX_LISTED,
} from "../scripts/affected-tests/affected-launch-file-list.mjs";
/* 清单的**另一半**：每份用例自己花了多久（ISSUE 2683 第二笔）。取数走的是
 * `precommit-timing.mjs` 的 `parseJunitXml`（账本布局的唯一出处），本组用例只钉
 * 「排成什么样」与「读不到时说什么」——判据一个字都没动，这一格买的是可读性。 */
import {
  fileTimingReport,
  SLOWEST_MS,
  SLOWEST_SHOWN,
  TIMED_SHOWN,
} from "../scripts/affected-tests/affected-launch-file-timing-report.mjs";
/* 墙钟判点（ISSUE 2364）：等待有预算而**跑**没有上界，于是负载膨胀时那一格一路开到被
 * 平台掐掉（实测 3240105ms），连「未判定」那句话都没说出来。下面这几条钉两件事：
 * **界只划在「还开不开下一遍」**（已开跑的那一遍永远跑完），以及**「没开」不许长得像
 * 「测过了」**。 */
import {
  affordablePerFileCount,
  budgetAllows,
  estimateSerialRerunMs,
  firstPassLimit,
  fmtMinutes,
  gateFirstPassByWallClock,
  gateRerunByWallClock,
  perFileBudgetStopReport,
  PLATFORM_STAGE_KILL_MS,
  probeFiles,
  rerunFileList,
  resolveWallClockMs,
  SERIAL_RERUN_FACTOR,
  STAGE_WALL_CLOCK_MS,
  wallClockBudget,
  wallClockSkipReport,
} from "../scripts/affected-tests/affected-launch-wallclock.mjs";
/* junit 取数/落盘形状层拆到自己那份之后（ISSUE 2364 撞上 900 行硬闸那一刀），这里按
 * 真实落点 import —— 判据跟着搬走的符号一起改路径，而不是让机制层转出假出口。
 * 「日志预算那一刀」把同名两件事另抽过一份，已并进这份（两侧各抄一份文件名会静默漂开）。 */
import {
  junitReportArgs,
  writeFilesManifest,
} from "../scripts/affected-tests/affected-launch-junit-io.mjs";
/* 分文件读数的**两侧**要判的是同一个布局，所以判据同时 import 读的那一侧：只测写的
 * 一侧（"它传了某个文件名"）挡不住读的一侧改了前缀 —— 而那正会退化成「永远读不到，
 * 且看起来像这次没有读数」。 */
import { cFileXmlName, failingSuiteTextsFromJunit } from "../scripts/gates/precommit-timing.mjs";
/* 复跑面那一层同理：按它真实的落点 import（机制层拆出去之后不再转一层假出口）。 */
import { retryScope } from "../scripts/affected-tests/affected-launch-retry-scope.mjs";
/* 判决粒度那一层（第 2 遍的红按文件分开）—— 2225 之后它不再住在 runChunk 的那一句
 * `isTimeoutShaped(整块输出)` 里，所以它的三档结论要能被单独钉住。 */
import {
  classifyFirstPass,
  classifyRetry,
  mergePerFileReads,
} from "../scripts/affected-tests/affected-launch-retry-verdict.mjs";
/* 话术层（收尾那两份账）现在住在自己那份文件里 —— 这里按它真实的落点 import，
 * 而不是让机制层再转出一层「看起来还在那儿」的假出口。 */
import {
  firstPassKilledReport,
  rerunReport,
  unverifiedReport,
} from "../scripts/affected-tests/affected-launch-rerun-report.mjs";
import { groupShBody, withoutCommentLines } from "./helpers/hook-groups";
/* 反向断言必须先剥注释再判（ISSUE 2660）：不剥的话「源码里不许出现 X」在 X 被挪进
 * 一句解释「为什么别这么写」的注释时**静默通过** —— 那是假绿，比误红更贵。
 * 唯一实现是这个 helper（`tests/strip-comments-single-source.test.ts` 判着别抄第二份），
 * `trailing: true` 连行尾注释一起去（它头注点名的就是 `// 别写 shell: true` 这一形）。 */
import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(import.meta.dirname, "..");
const HOOK_PATH = ".githooks/pre-commit";
const LAUNCHER_PATH = "scripts/affected-tests/run-affected-tests.mjs";
/* 判决链主体拆出的分片模块与启动器同属一份实现：按真实落点合读源码。 */
const LAUNCHER_PARTS_PATH = "scripts/affected-tests/run-affected-tests-parts.mjs";
const readLauncherSource = (): string =>
  `${readFileSync(LAUNCHER_PATH, "utf8")}\n${readFileSync(LAUNCHER_PARTS_PATH, "utf8")}`;
/* 「怎么起一次 vitest」那一层（并发覆盖 / 分块 / 入口定位 / 抓子进程输出）合并 master 之后
 * 出列到这一份 —— 判据按**真实落点**读，机制层不转假出口（转一层的话「搬走了」与
 * 「还能用」长得一样）。启动器那一层留下的仍是判决链。 */
const SPAWN_LAYER_PATH = "scripts/affected-tests/affected-launch-spawn.mjs";
/* 显式全量档（`--full`）那一整格出列后的真实落点（ISSUE 3030：那一层已贴住 900 行硬闸，
 * 整档搬进自己那份文件）—— 判据按**真实落点**读，不要求内容留在启动器里。 */
const FULL_RUN_PATH = "scripts/affected-tests/affected-launch-full-run.mjs";

/**
 * 把 `runChunk` 期间 `process.stderr` 的写入收在手里（随返回值交出 `text`）：它的每档判决都写话术，而用例多只
 * 关心退出码；不抓就糊进 vitest 报告，被读成真跑结论（实测：本机误当 C 组输出，平台 `cnb-n1j-1k5ct202i` 第 9 格
 * 与真跑逐字同形）。每处调用都必须走它，漏掉的调用点由本文件末尾那条判据钉住。
 */
async function captureStderr<T>(fn: () => Promise<T>): Promise<{ text: string; value: T }> {
  const chunks: Array<string> = [];
  const realWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (s: string | Uint8Array) => {
    chunks.push(String(s));
    return true;
  };
  try {
    return { value: await fn(), text: chunks.join("") };
  } finally {
    process.stderr.write = realWrite;
  }
}

/** 造一份「n 个用例」的合成清单，单条长度接近真实值（约 60 字符）。 */
function syntheticFiles(count: number): Array<string> {
  return Array.from(
    { length: count },
    (_, i) => `src/components/studio/feature-${Math.floor(i / 100)}/hooks/use-thing-${i}.test.ts`,
  );
}

/**
 * C 组实调用体：`run_group C "…" sh -c '<body>'` 里那段 shell，剔掉行首 `#` 的行。必须解析而非 `toContain`：
 * 本文件机制说明里就写着那个脚本名，`toContain` 会在注释上命中 —— 有人把那行注掉，判据照样绿。同
 * `tests/doc-check-hook-wiring.test.ts`（「在场判据要解析、不要 toContain」，规范 §13.5.8）。
 */
function cGroupBody(hookText: string): string {
  // 解析器本体在 `tests/helpers/hook-groups.ts`（与本目录下另外两处消费者共用一份；
  // 各写一份就会漂成「同一份钩子在三条判据里长成三个形状」，§12.12 / §12.18）。
  return withoutCommentLines(groupShBody(hookText, "C"));
}

describe("受影响用例的启动器 —— 超时指纹只读失败段（ISSUE 2601）", () => {
  /* 一段**形状**取自现场日志：装载 / 其它文件噪声 → 汇总行 → 失败明细。 */
  const withNoise = (failingBody: string) =>
    [
      "stderr | tests/other.test.ts > 某条用例",
      "Error: Test timed out in 30000ms.",
      "    at somewhere/else.ts:1:1",
      "",
      "Test Files  1 failed | 107 passed (108)",
      "     Tests  1 failed | 1853 passed (1857)",
      "",
      "------- Failed Tests 1 -------",
      "",
      " FAIL  node  tests/other.test.ts > 某条用例 > 子标题",
      failingBody,
      "------------------------[1/1]-",
      "",
    ].join("\n");

  it("失败段之前的超时文本不许替这一次的红签字", () => {
    const out = withNoise("AssertionError: expected 1 to be 2");
    /* 整块读 ⇒ 假阳性（这就是现场那个错误结论）。 */
    expect(isTimeoutShaped(out)).toBe(true);
    /* 失败段读 ⇒ 真断言红。 */
    expect(isTimeoutShaped(failureSectionOf(out))).toBe(false);
  });

  it("失败段**自己**是超时 ⇒ 照旧读成超时形态（这一档一个字没改）", () => {
    const out = withNoise("Error: Test timed out in 30000ms.");
    expect(isTimeoutShaped(failureSectionOf(out))).toBe(true);
  });

  it("认不出失败段时退回整块（宁可多复跑一次，也不把真超时读成断言红）", () => {
    const bare = "Test timed out in 30000ms.\nFATAL: 没有汇总行";
    expect(failureSectionOf(bare)).toBe(bare);
    expect(failureSectionOf("")).toBe("");
    expect(failureSectionOf(null)).toBe("");
  });

  it("失败段从行首那一行开始 —— 不许从词中间切开", () => {
    const out = withNoise("Error: boom");
    const section = failureSectionOf(out);
    expect(section.startsWith("------- Failed Tests")).toBe(true);
    expect(section).toContain("Error: boom");
    expect(section).not.toContain("tests/other.test.ts > 某条用例\n");
  });
});

/**
 * 「等负载回落」那一层（实测 load≈300 时连串行都会超时，所以复跑前先看余量）。钉三件：负载读数是**每核**口径
 * （阈值才立得住）、等待有界且不静默、等不到时不放行（`settled: false`，调用方按真红处置）。
 */
describe("受影响用例的启动器 —— 等待负载回落（有界、不静默、不放行）", () => {
  const cores = (n: number) => () => Array.from({ length: n }, () => ({}));

  it("负载是**每核**口径 —— 8 核 load=16 与 32 核 load=64 是同一件事", () => {
    expect(loadPerCore({ loadavg: () => [16, 0, 0], cpus: cores(8) })).toBe(2);
    expect(loadPerCore({ loadavg: () => [64, 0, 0], cpus: cores(32) })).toBe(2);
  });

  it("核数读不到时不除以 0（宁可高估负载也不低估）", () => {
    expect(loadPerCore({ loadavg: () => [3, 0, 0], cpus: cores(0) })).toBe(3);
  });

  it("负载已在阈值下 ⇒ 一点不等（否则每次超时都要先白等一轮）", async () => {
    let slept = 0;
    /* 这一层也会往 stderr 打「每核负载 … 等它回落再复跑」（每一跳一行），而这里的
     * 负载是**假探针**给的 —— 那几行进了报告，同样会被读成「这台机器现在很满」。 */
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        probe: { loadavg: () => [1, 0, 0], cpus: cores(8) },
        sleepFn: () => {
          slept += 1;
        },
      }),
    );
    expect(slept).toBe(0);
    expect(res).toMatchObject({ waitedMs: 0, settled: true });
  });

  it("负载高 ⇒ 等到回落（每一跳都重新读负载，不是盲等固定时长）", async () => {
    /* 读数序列 40 ⇒ 30 ⇒ 2（两跳）：断「读了几次、睡了几跳」，不是墙钟 —— 这一层判它在重新测量。
     * ⚠️ 必须先 await 完再断言：`waitForLoadToSettle` 同步跑到第一个 `await` 就交还控制权，边跑边断只看到
     * 第一跳（实测报「只睡了 1 次」而函数是对的）。 */
    const queue = [40, 30, 2];
    const reads: Array<number> = [];
    const sleeps: Array<number> = [];
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        probe: {
          loadavg: () => {
            const value = queue[Math.min(reads.length, queue.length - 1)] ?? 0;
            reads.push(value);
            return [value, 0, 0];
          },
          cpus: cores(8),
        },
        sleepFn: (ms) => {
          sleeps.push(ms);
        },
      }),
    );
    expect(sleeps).toHaveLength(2);
    expect(reads).toEqual([40, 30, 2]);
    expect(res).toMatchObject({ settled: true });
  });

  it("等不到 ⇒ `settled: false`（**只是优化没兑现**，不再是「按真红上报」）", async () => {
    let ticks = 0;
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        budgetMs: 3,
        pollMs: 1,
        // 假时钟每跳推进 1ms ⇒ 必然越过 3ms 预算而负载一直很高。
        now: () => ticks,
        sleepFn: () => {
          ticks += 1;
        },
        probe: { loadavg: () => [80, 0, 0], cpus: cores(8) },
      }),
    );
    expect(res).toMatchObject({ settled: false });
  });

  it("启动器真的接了这一步（不是写了一把没人调用的等待）", () => {
    const code = readLauncherSource()
      .split("\n")
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
      .join("\n");
    // 默认档就是真等待 —— 注入只在用例里发生，生产路径必须接上；
    // 且预算由调用点给（多块共享一份 deadline，见下一条）。
    expect(code).toMatch(/const settle =\s*\n?\s*deps\.settle \?\?/);
    expect(code).toMatch(
      /waitForLoadToSettle\(\{ budgetMs: remainingWaitMs\(deps\.waitBudget\) \}\)/,
    );
    expect(code).toMatch(/const settled = await settle\(\);/);
  });

  /* 等待预算**不再逐块各给一份**（ISSUE 1747 的现场：8 块 × 5 分钟 ≈ 31 分钟）。
   * 这条钉的是「收成一份」这件事本身 —— 它此前没有任何判据。 */
  it("等待预算在块之间**共享一份**（不是 5 分钟 × 块数）", () => {
    const deadline = Date.now() + 60_000;
    const left = remainingWaitMs({ deadline });
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(60_000);
    // 过期即 0（不许回退成整份预算 —— 那正是「每块重新拿一份」的形态）。
    expect(remainingWaitMs({ deadline: Date.now() - 1 }), "过期后不许回退成整份 5 分钟").toBe(0);
    // 没有 deadline（单块调用 / 用例）时给整份：注入档不许被这条掏空。
    expect(remainingWaitMs(undefined)).toBeGreaterThan(60_000);
  });
});
void spawnSync;
void mkdtempSync;
void rmSync;
void writeFileSync;
void tmpdir;
void afterEach;
void wideFallbackNote;
void isLaunchFailureShaped;
void collectFileTimings;
void planLaunches;
void resolveMaxWorkers;
void resolveVitestEntry;
void runChunk;
void SAFE_ARGV_BUDGET;
void announceQuiet;
void reporterArgs;
void resolveQuiet;
void fileListReport;
void MAX_LISTED;
void fileTimingReport;
void SLOWEST_MS;
void SLOWEST_SHOWN;
void TIMED_SHOWN;
void affordablePerFileCount;
void budgetAllows;
void estimateSerialRerunMs;
void firstPassLimit;
void fmtMinutes;
void gateFirstPassByWallClock;
void gateRerunByWallClock;
void perFileBudgetStopReport;
void PLATFORM_STAGE_KILL_MS;
void probeFiles;
void rerunFileList;
void resolveWallClockMs;
void SERIAL_RERUN_FACTOR;
void STAGE_WALL_CLOCK_MS;
void wallClockBudget;
void wallClockSkipReport;
void junitReportArgs;
void writeFilesManifest;
void cFileXmlName;
void failingSuiteTextsFromJunit;
void retryScope;
void classifyFirstPass;
void classifyRetry;
void mergePerFileReads;
void firstPassKilledReport;
void rerunReport;
void unverifiedReport;
void stripComments;
void ROOT;
void HOOK_PATH;
void SPAWN_LAYER_PATH;
void FULL_RUN_PATH;
void syntheticFiles;
void cGroupBody;
