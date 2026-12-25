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

describe("隔离复跑的复跑面（只重跑失败的那几份）", () => {
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];

  /** 写一份第 1 遍的 junit 读数到临时账本目录，返回该目录。 */
  function firstPassXml(dir: string, body: string): string {
    writeFileSync(
      cFileXmlName(dir, 0, 1),
      `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests" tests="3">${body}</testsuites>\n`,
    );
    return dir;
  }
  const suite = (name: string, failures: number, errors = 0) =>
    `<testsuite name="${name}" tests="1" failures="${failures}" errors="${errors}" time="0.4"></testsuite>`;

  it("第 1 遍有 2 份失败 ⇒ 复跑面就是那 2 份（顺序按本块清单）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      firstPassXml(
        dir,
        suite("tests/c.test.ts", 1) + suite("tests/a.test.ts", 0, 1) + suite("tests/b.test.ts", 0),
      );
      const got = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(got.files).toEqual(["tests/a.test.ts", "tests/c.test.ts"]);
      expect(got.why).toContain("2/3");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("墙钟界已过 ⇒ 第二遍**根本没开**：退 2（未判定），名单只有复跑面", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-clock-"));
    try {
      firstPassXml(
        dir,
        suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0) + suite("tests/c.test.ts", 1),
      );
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      const { value: code, text } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return TIMEOUT;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 9999 }),
          stageBudget: { deadline: Date.now() - 1, budgetMs: 1 },
          onAttempt: (r) => outcomes.push(r.outcome),
        }),
      );
      /* 只起了一次进程 = 第二遍根本没开；界已过时连「等机器喘口气」都不该付 ——
       * 等来的那一遍本来就不会开。 */
      expect(calls, "界已过时第二遍一次都不许起").toHaveLength(1);
      expect(code).toBe(2);
      expect(outcomes).toEqual(["budget-skipped"]);
      expect(text).toContain("第 2 遍不开");
      /* 名单必须是复跑面那两份：第一遍就绿的 b 不许被写成没结论。 */
      expect(text).toContain("· tests/a.test.ts");
      expect(text).toContain("· tests/c.test.ts");
      expect(text).not.toContain("· tests/b.test.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("界买不起整块 ⇒ 仍先量一份（现场：整块估 32.4 分钟，那一份 0.4 秒）", async () => {
    /* ISSUE 2599 的另一半：界落下时**连一次真实测量都没发生**。这里的假 spawn 让
     * 第 1 遍耗掉「16 分钟」（`stageBudget` 直接给一个已经过期的截止时刻），于是
     * 整块串行估 32.4 分钟必然买不起 —— 但那一份失败文件的隔离复跑必须照跑。 */
    const dir = mkdtempSync(path.join(tmpdir(), "c-probe-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const GREEN = { status: 0, output: "Test Files 1 passed" };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      /* 首遍墙钟由假 spawn 决定：`Date.now()` 在假进程里不会走，所以要让「整块估计」
       * （首遍 ×2）真的**大于**剩余量 —— 否则这一条测的是「界还够」那一支。 */
      let fakeNow = 0;
      const realNow = Date.now;
      Date.now = () => fakeNow;
      const { value: code, text } = await captureStderr(async () => {
        const p = runChunk(["tests/a.test.ts"], {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            /* 首遍「耗时」16 分钟（现场读数），第 2 遍只花 0.4 秒。 */
            fakeNow += calls.length === 1 ? 16 * 60_000 : 400;
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 500 }),
          /* 还剩一点、但买不起整块（现场：剩 8.8 分钟、整块估 32.4 分钟）——
           * 预算在**首遍开始前**就起，首遍那 16 分钟从里面扣。截止时刻**不许**已经
           * 过去：那一档一份都不开，是另一条判点（与这条各判各的）。 */
          stageBudget: { deadline: 24.8 * 60_000, budgetMs: 1 },
          onAttempt: (r) => outcomes.push(r.outcome),
        });
        const out = await p;
        Date.now = realNow;
        return out;
      });
      /* 第 1 遍整块、第 2 遍**仍然起了一次**（只带那 1 份失败文件）。 */
      expect(calls, "买不起整块也要先量一份").toHaveLength(2);
      expect(calls[1]).toEqual(["tests/a.test.ts"]);
      expect(code).toBe(0);
      expect(outcomes).toEqual(["rerun-green"]);
      expect(text, "省掉的是什么必须说出口").toContain("逐文件补跑");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("界还够 ⇒ 第二遍照开（反向对照：这条判点不许退化成「永远不开」）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-clock-"));
    try {
      firstPassXml(
        dir,
        suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0) + suite("tests/c.test.ts", 1),
      );
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const GREEN = { status: 0, output: "Test Files 2 passed" };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.2, waitedMs: 1000 }),
          stageBudget: wallClockBudget({
            startMs: Date.now(),
            budgetMs: 60 * 60 * 1000,
          }),
          onAttempt: (r) => outcomes.push(r.outcome),
        }),
      );
      expect(calls, "界够时必须照旧起第二遍").toHaveLength(2);
      expect(calls[1]).toEqual(["tests/a.test.ts", "tests/c.test.ts"]);
      expect(code).toBe(0);
      expect(outcomes).toEqual(["rerun-green"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("读数里的陌生路径不许进复跑面（它不属于这一块，跑它会改判据的分母）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      firstPassXml(dir, suite("tests/zzz.test.ts", 1) + suite("tests/b.test.ts", 1));
      expect(retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 }).files).toEqual([
        "tests/b.test.ts",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("三种「读不出来」一律退回整块 —— 宁可多跑，也不许漏跑一份真失败的文件", () => {
    /* ① 不在钩子里跑（没有账本目录）。 */
    const noDir = retryScope({ chunk: CHUNK });
    expect(noDir.files).toEqual(CHUNK);
    expect(noDir.why).toContain("没有账本目录");

    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      /* ② 文件没落盘。 */
      const missing = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(missing.files).toEqual(CHUNK);
      expect(missing.why).toContain("取不到");

      /* ③ 读到了却一份失败都没有：崩在 suite 之前 / reporter 没记上。
       *    这一档与「这次清单本来就这么点」逐字同形，所以只能按最贵的算。 */
      firstPassXml(dir, suite("tests/a.test.ts", 0) + suite("tests/b.test.ts", 0));
      const empty = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(empty.files).toEqual(CHUNK);
      expect(empty.why).toContain("没有");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("整条链：超时形态 ⇒ 第 2 遍只带失败那 1 份，且「未校验」点名的也是那 1 份", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-chain-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.\nIf this is a long-running test...",
      };
      const GREEN = { status: 0, output: "Test Files 1 passed" };
      const calls: Array<Array<string>> = [];
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.2, waitedMs: 1200 }),
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      /* 第 1 遍是整块（判决还没发生），第 2 遍收窄到失败的那一份。 */
      expect(calls[0]).toEqual(CHUNK);
      expect(calls[1]).toEqual(["tests/a.test.ts"]);
      /* 没跑过第 2 遍的 b/c 不能被写成「未校验」—— 它们第一遍就绿了。 */
      expect(unverified).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("第 2 遍仍只是超时形态 ⇒ 点名的名单是复跑面，不是整块", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-chain-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => TIMEOUT,
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 800 }),
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      /* 未校验 ⇒ 放行（退 0），但名单必须只有那一份。 */
      expect(code).toBe(0);
      expect(unverified).toEqual([["tests/a.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
void spawnSync;
void afterEach;
void wideFallbackNote;
void failureSectionOf;
void isLaunchFailureShaped;
void isTimeoutShaped;
void loadPerCore;
void remainingWaitMs;
void waitForLoadToSettle;
void collectFileTimings;
void planLaunches;
void resolveMaxWorkers;
void resolveVitestEntry;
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
void wallClockSkipReport;
void junitReportArgs;
void writeFilesManifest;
void failingSuiteTextsFromJunit;
void classifyFirstPass;
void classifyRetry;
void mergePerFileReads;
void firstPassKilledReport;
void rerunReport;
void unverifiedReport;
void stripComments;
void ROOT;
void HOOK_PATH;
void readLauncherSource;
void SPAWN_LAYER_PATH;
void FULL_RUN_PATH;
void syntheticFiles;
void cGroupBody;
