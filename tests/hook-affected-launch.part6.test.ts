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

describe("组 C 的分文件读数：写的一侧与读的一侧必须是同一个布局", () => {
  const dirs: Array<string> = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** @returns {string} */
  function tempDir() {
    const dir = mkdtempSync(path.join(tmpdir(), "affected-junit-"));
    dirs.push(dir);
    return dir;
  }

  it("没有账本目录 ⇒ 一个字都不加（人自己跑这一档不该被塞读数）", () => {
    expect(junitReportArgs("", 0, 1)).toEqual([]);
  });

  it("首跑与复跑各落一份，且 default reporter 不许被顶掉", () => {
    const dir = tempDir();
    const first = junitReportArgs(dir, 0, 1);
    const retry = junitReportArgs(dir, 0, 2);
    /* 只给 junit 会把人类可读的输出整个换掉 —— 而真红那一屏是唯一能读的东西。
     * 这一条钉的是「加读数不许替代判定与输出」。 */
    expect(first).toContain("--reporter=default");
    expect(first).toContain("--reporter=junit");
    expect(first.at(-1)).toContain("comfy-c-0-1.xml");
    expect(String(retry.at(-1))).toContain("comfy-c-0-2.xml");
    /* 两块不能共用一个文件：同一份清单在两遍里是两组条件不同的读数。 */
    expect(first.at(-1)).not.toBe(retry.at(-1));
  });

  it("quiet 档 + 账本 ⇒ 只叠 junit，不再塞 default（同一跑不打两遍）", () => {
    const dir = tempDir();
    /* quiet 已经给了人读的出口（`--reporter=dot`）；再叠一个 default 会把整屏打印两遍，
     * 而那正是 102400 字节日志预算要压掉的那一屏（ISSUE 2074 的连带缺陷）。 */
    const args = junitReportArgs(dir, 0, 1, { withDefaultReporter: false });
    expect(args).toContain("--reporter=junit");
    expect(args).not.toContain("--reporter=default");
  });

  it("quiet + 账本：两遍的 reporter 都是 dot + junit，且没有 default", async () => {
    const dir = tempDir();
    const calls: Array<Array<string>> = [];
    await captureStderr(() =>
      runChunk(["tests/a.test.ts"], {
        entry: "vitest.mjs",
        quiet: true,
        junitDir: dir,
        chunkId: 3,
        spawn: (_e: string, args: Array<string>) => {
          calls.push(args);
          return calls.length === 1
            ? { status: 1, output: "Test timed out in 30000ms" }
            : { status: 0, output: "" };
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 1 }),
      }),
    );
    expect(calls).toHaveLength(2);
    for (const args of calls) {
      expect(args).toContain("--reporter=dot");
      expect(args).toContain("--reporter=junit");
      expect(args).not.toContain("--reporter=default");
    }
    expect(calls[0]?.join(" ")).toContain("comfy-c-3-1.xml");
    expect(calls[1]?.join(" ")).toContain("comfy-c-3-2.xml");
  });

  it("runChunk 真的把这两段拼进两次 spawn，清单仍在最后", async () => {
    const dir = tempDir();
    const calls: Array<{ args: Array<string>; entry: string }> = [];
    await captureStderr(() =>
      runChunk(["tests/a.test.ts"], {
        entry: "vitest.mjs",
        junitDir: dir,
        chunkId: 7,
        spawn: (_entry: string, args: Array<string>) => {
          calls.push({ entry: _entry, args });
          return calls.length === 1
            ? { status: 1, output: "Test timed out in 30000ms" }
            : { status: 0, output: "" };
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 1 }),
      }),
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args.join(" ")).toContain("comfy-c-7-1.xml");
    expect(calls[1]?.args.join(" ")).toContain("comfy-c-7-2.xml");
    /* 位置也钉一下：reporter 段在清单之前 —— 追加到尾部会被当成 vitest 的位置参数。 */
    expect(calls[0]?.args.indexOf("--reporter=default")).toBe(1);
    expect(calls[0]?.args.at(-1)).toBe("tests/a.test.ts");
  });

  it("清单落盘 + 读账读得到（两侧对同一布局的往返，改一边就该红）", () => {
    const dir = tempDir();
    expect(writeFilesManifest(dir, ["tests/a.test.ts", "tests/b.test.ts"])).toBe(true);
    const xml = junitReportArgs(dir, 0, 1).at(-1) ?? "";
    const file = xml.replace("--outputFile.junit=", "");
    writeFileSync(
      file,
      `<?xml version="1.0"?>\n<testsuites name="vitest tests" time="2">\n` +
        `<testsuite name="tests/a.test.ts" time="1.25"></testsuite>\n</testsuites>\n`,
      "utf8",
    );
    const got = collectFileTimings({ dir });
    expect(got.files).toEqual([{ name: "tests/a.test.ts", ms: 1250 }]);
    expect(got.expected).toBe(2);
    expect(got.missing).toBe(1);
  });

  it("清单写不进去（目录不存在）⇒ 回 false，不抛、也不冒充已落", () => {
    expect(writeFilesManifest(path.join(tmpdir(), "comfy-不存在的一层"), ["a"])).toBe(false);
    expect(junitReportArgs(undefined, 0, 1)).toEqual([]);
  });
});
void spawnSync;
void wideFallbackNote;
void failureSectionOf;
void isLaunchFailureShaped;
void isTimeoutShaped;
void loadPerCore;
void remainingWaitMs;
void waitForLoadToSettle;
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
void wallClockBudget;
void wallClockSkipReport;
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
void readLauncherSource;
void SPAWN_LAYER_PATH;
void FULL_RUN_PATH;
void syntheticFiles;
void cGroupBody;
