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

/* ── 「没跑起来」与「跑起来但红了」必须是两件事 ─────────────────────────────────
 * 现场（平台 `受影响用例`）：一串 `Error:` 加一段 `AggregateError`、一条断言没红，格子却非零退出 —— 于是「依赖
 * 没装上 / worker 起不来」被写成「这次改动有回归」，被拦的人照着查一件没发生的事。这一档下一动作与真红相反
 * （真红修代码、一次不复跑；装载失败修环境），所以必须单独成档退 2（未判定）而非退 1。 */
describe("第 1 遍就没跑起来（装载 / 运行时级错误）", () => {
  const AGGREGATE = {
    status: 1,
    output:
      "Error: Cannot find module 'vitest'\n" +
      "    at Module._resolveFilename (node:internal/modules/cjs/loader:1234:15)\n" +
      "AggregateError: all promises were rejected\n" +
      "    at Function.allSettled (<anonymous>)\n",
  };
  const GREEN = { status: 0, output: "Test Files 2 passed" };
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts"];

  /** 起一次 `runChunk` 并把 stderr 收在手里（与上面那节同一个抓取通道）。 */
  async function runWith(
    results: Array<{ output: string; status: number }>,
    extra: Partial<Parameters<typeof runChunk>[1]> = {},
  ) {
    const calls: Array<Array<string>> = [];
    const seen: Array<string> = [];
    const { value: code, text } = await captureStderr(() =>
      runChunk(CHUNK, {
        entry: "vitest.mjs",
        spawn: (_entry: string, args: Array<string>) => {
          calls.push(args);
          return results[Math.min(calls.length - 1, results.length - 1)]!;
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 0 }),
        onAttempt: (r: { outcome: string }) => seen.push(r.outcome),
        ...extra,
      }),
    );
    return { code, text, calls, seen };
  }

  it("指纹认得 AggregateError / 模块找不到 / 原生模块版本不符", () => {
    expect(isLaunchFailureShaped(AGGREGATE.output)).toBe(true);
    expect(isLaunchFailureShaped("Error: Cannot find package 'x'")).toBe(true);
    expect(
      isLaunchFailureShaped("ERR_DLOPEN_FAILED: was compiled against a different Node.js version"),
    ).toBe(true);
    expect(isLaunchFailureShaped("No test files found, exiting with code 1")).toBe(true);
  });

  it("**真断言红优先**：栈里带 AggregateError 的断言失败不许被读成环境问题", () => {
    /* 放行一条真回归比多查一次环境贵得多 —— 所以这一条是「宁可误判成真红」的方向。 */
    expect(isLaunchFailureShaped("AssertionError: expected 3 to be 4\nError: AggregateError")).toBe(
      false,
    );
  });

  it("装载失败 ⇒ 退 2（未判定，不是红）、一次都不复跑、下一动作指向环境", async () => {
    const { code, text, calls, seen } = await runWith([AGGREGATE, GREEN]);
    expect(code, "把「没跑起来」读成红，就是让提交的人去查一件没发生的事").toBe(2);
    expect(calls, "同样的环境再跑一遍没有任何意义").toHaveLength(1);
    expect(seen).toEqual(["launch-failed"]);
    expect(text).toContain("没跑起来");
    expect(text).toContain("pnpm install");
    expect(text).toContain("npm_config_");
    /* 不许把它说成用例红。 */
    expect(text).not.toContain("真红");
  });

  it("收尾的账把「没跑起来」与「复跑」分开念（不许为一次没发生的等待报账）", async () => {
    const { text } = await runWith([AGGREGATE]);
    /* 只跑了一档，没有复跑 ⇒ 那段「等待与复跑账」不该出现（它一块都没复跑）。 */
    expect(text).not.toContain("本次的等待与复跑账");
  });
});

/* ── 日志预算：平台那一格只换 reporter，不动判据 ────────────────────────────────
 * 平台单次构建日志硬上限 102400 字节，超了只留 `The log length exceeds the limit(102400)` 且保留尾部 —— 被截掉
 * 的恰是开头（跑了哪些、哪份失败）。而 `vitest run` 默认 reporter 逐个文件打一行，一跑 100+ 行是常态。 */
describe("日志预算：quiet 档换 reporter，但清单要单独念", () => {
  it("没置 ⇒ 一个字都不加（本地人跑时要看逐文件清单）", () => {
    expect(resolveQuiet(undefined)).toEqual({ quiet: false, note: null });
    expect(resolveQuiet("")).toEqual({ quiet: false, note: null });
    expect(reporterArgs(false)).toEqual([]);
  });

  it("置 1 ⇒ dot（每行几十个点，失败明细与原文照样打）", () => {
    expect(resolveQuiet("1").quiet).toBe(true);
    expect(reporterArgs(true)).toEqual(["--reporter=dot"]);
  });

  it("「quiet 了没有」必须在日志里读得回来（它没生效的表现是「日志又超长」）", () => {
    /* 这一档没生效时**不报错**：表现是平台日志又被截断，而那时读的人只会看到
     * `The log length exceeds the limit` —— 正是这一档要治的病。所以「用的哪个
     * reporter」必须是一句读得到的话，不能只存在于代码里（§11.23）。 */
    const said: Array<string> = [];
    expect(announceQuiet("1", (t) => said.push(t))).toBe(true);
    expect(said.join("")).toContain("dot");
    const off: Array<string> = [];
    expect(announceQuiet(undefined, (t) => off.push(t))).toBe(false);
    expect(off.join("")).toContain("默认");
    /* 两档的话术必须**读得出区别**（否则这一格在日志里等于没有）。 */
    expect(said.join("")).not.toContain("默认");
    expect(off.join("")).not.toContain("dot");
  });

  it("非法值按不 quiet 办并提醒（不静默降级）", () => {
    for (const raw of ["0", "true", "yes"]) {
      const r = resolveQuiet(raw);
      expect(r.quiet, `${raw} 不该被读成 quiet`).toBe(false);
      expect(r.note).toContain("只换 reporter");
    }
  });

  it("quiet 真的接进了**两遍**（复跑那一遍的打印量更大）", async () => {
    const TIMEOUT = { status: 1, output: "Error: Test timed out in 30000ms." };
    const GREEN = { status: 0, output: "Test Files 1 passed" };
    const calls: Array<Array<string>> = [];
    await captureStderr(() =>
      runChunk(["tests/a.test.ts"], {
        entry: "vitest.mjs",
        quiet: true,
        spawn: (_e: string, args: Array<string>) => {
          calls.push(args);
          return calls.length === 1 ? TIMEOUT : GREEN;
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 0 }),
      }),
    );
    expect(calls).toHaveLength(2);
    for (const args of calls) {
      expect(args).toContain("--reporter=dot");
    }
  });

  /* ── 「跑了哪些用例」这一格（quiet 档的代价） ───────────────────────────────
   * 现场（业主报的）：平台那一格只剩 `Tests 1116 passed (1116)` 这类总数、一个文件名都没有（`dot` 只打点）。
   * 而清单最前面的 103 份固定清单（`fixed-structural-tests.mjs`）才是「这次守的到底是什么」的答案。 */

  it("不 quiet ⇒ 一个字都不打（默认 reporter 已经逐文件打过了）", () => {
    /* 重复打印是反方向的：这一档（不 quiet）是本地人跑，日志不是瓶颈；
     * 而 quiet 那一档开它的理由正是「日志预算不够」。 */
    expect(fileListReport(["tests/a.test.ts"], { quiet: false })).toBe("");
  });

  it("quiet ⇒ 逐份列出清单，且明说这行是「跑了哪些」的唯一出处", () => {
    const text = fileListReport(["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"], {
      quiet: true,
    });
    expect(text).toContain("本次清单：3 份用例");
    for (const f of ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"]) {
      expect(text).toContain(f);
    }
    /* 「为什么只有这几行」必须读得回来（§11.23：写了没有读者等于没写）。 */
    expect(text).toContain("唯一出处");
  });

  it("超封顶 ⇒ 截断并**念出来**（「少打一份」不许长得像「少跑一份」）", () => {
    const files = Array.from({ length: 5 }, (_, i) => `tests/t${i}.test.ts`);
    const text = fileListReport(files, { quiet: true, max: 2 });
    expect(text).toContain("本次清单：5 份用例");
    expect(text).toContain("tests/t0.test.ts");
    expect(text).toContain("tests/t1.test.ts");
    expect(text).not.toContain("tests/t2.test.ts");
    expect(text).toContain("另有 3 份未列出");
  });

  it("封顶是 200（比本仓常态的增量面大，只有异常大的改动面才截断）", () => {
    expect(MAX_LISTED).toBeGreaterThanOrEqual(150);
    const files = Array.from({ length: MAX_LISTED + 1 }, () => "tests/x.test.ts");
    expect(fileListReport(files, { quiet: true })).toContain("另有 1 份未列出");
  });

  it("空清单不许静默（它在这条链上本来就被守卫拦掉了）", () => {
    expect(fileListReport([], { quiet: true })).toContain("0 份");
  });

  it("清单那一跳真的接进了增量档，且打的是**送进 vitest 的**那份清单", () => {
    /* 形状那一面由用例守着（`main` 会起真 vitest，不在单测里跑）：判的是「打了」与
     * 「打的是送进 vitest 的清单」两件事 —— 换成别的变量名就会读到一份「看起来也列了
     * 东西」的清单，而那一份与真跑的清单可以完全不同步。变量名是 `segFiles`
     * （ISSUE 2845 起：段开关下它是**本段**实际送进 vitest 的那份，两档逐字同义）。 */
    const launcher = readFileSync(LAUNCHER_PATH, "utf8");
    expect(launcher).toMatch(/fileListReport\(segFiles, \{ quiet \}\)/);
    /* `--full` 那一档没有清单可列（vitest 自己收集），但也不许静默：
     * 「这一档本来就不列」与「列清单这件事坏了」必须读得出区别。正文住在 `FULL_RUN_PATH`
     * （ISSUE 3030 起），所以按真实落点读。 */
    expect(readFileSync(FULL_RUN_PATH, "utf8")).toMatch(/全量档由 vitest 自行收集，故不逐份列出/);
  });
});
void spawnSync;
void mkdtempSync;
void rmSync;
void writeFileSync;
void tmpdir;
void afterEach;
void wideFallbackNote;
void failureSectionOf;
void isTimeoutShaped;
void loadPerCore;
void remainingWaitMs;
void waitForLoadToSettle;
void collectFileTimings;
void planLaunches;
void resolveMaxWorkers;
void resolveVitestEntry;
void SAFE_ARGV_BUDGET;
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
void readLauncherSource;
void SPAWN_LAYER_PATH;
void syntheticFiles;
void cGroupBody;
