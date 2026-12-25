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

/**
 * 整条判决链跑一遍（注入假 spawn / 假负载）：只断源码形状分不出「复跑绿的算过」与「复跑红的也算过」—— 后者
 * 正是最该拦的方向（把真回归洗成负载假红 = 门禁静默失效）。所以把 `runChunk` 真实现整个跑起来，两向都断退出码。
 */
describe("受影响用例的启动器 —— 整条判决链（超时 ⇒ 等待 ⇒ 隔离复跑）", () => {
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts"];

  /** 一次假 spawn 的结果（与 launcher 里 `spawnVitest` 的返回形状同构）。 */
  type SpawnResult = { output: string; status: number | null };
  /** 一次假 spawn 的调用记录。 */
  type SpawnCall = { args: Array<string>; entry: string };

  /** 造一个假 spawn：按调用次序回放预设的结果。 */
  function fakeSpawn(results: Array<SpawnResult>): {
    calls: Array<SpawnCall>;
    spawn: (entry: string, args: Array<string>) => SpawnResult;
  } {
    const calls: Array<SpawnCall> = [];
    const spawn = (entry: string, args: Array<string>): SpawnResult => {
      calls.push({ entry, args: [...args] });
      return results[Math.min(calls.length - 1, results.length - 1)]!;
    };
    return { spawn, calls };
  }

  const TIMEOUT: SpawnResult = {
    status: 1,
    output: "Error: Test timed out in 30000ms.\nIf this is a long-running test...",
  };
  const REAL_RED: SpawnResult = {
    status: 1,
    output: "AssertionError: expected 3 to be 4",
  };
  /**
   * 判决粒度换到文件之后（ISSUE 2225），「复跑最多一次」收窄成「整块只许跑两遍」（并行一遍 + 串行复跑一遍）：
   * 第三遍起是「一份一次」的补跑，把第 2 遍那份块级红**拆回文件级** —— 不拆的话，同块里一份超时会把别人的真
   * 断言红一起降级成「未校验」并退 0。
   */
  const noThirdWholeBlock = (calls: Array<SpawnCall>) => {
    const blocks = calls.filter(
      (c) => c.args.filter((a) => String(a).endsWith(".test.ts")).length > 1,
    );
    expect(blocks, "整块只许跑两遍：并行一遍 + 串行复跑一遍").toHaveLength(2);
  };
  const GREEN: SpawnResult = { status: 0, output: "Test Files 2 passed" };

  const settledLow = () => Promise.resolve({ settled: true, load: 0.2, waitedMs: 0 });
  const unsettledHigh = () => Promise.resolve({ settled: false, load: 9.5, waitedMs: 300_000 });

  /**
   * 跑一次本块的 `runChunk` 并把 stderr 收在手里。只判退出码的用例也必须走它 —— 理由见模块级 `captureStderr`
   * 头注（那里有两次实测被误读的读数），与「夹具话术不许糊进报告」同源。
   */
  async function runCapturing(deps: {
    entry: string;
    onAttempt?: (record: { outcome: string; settled?: boolean; waitedMs?: number }) => void;
    onUnverified?: (files: Array<string>) => void;
    settle?: () => Promise<{
      load: number;
      settled: boolean;
      waitedMs: number;
    }>;
    spawn?: (entry: string, args: Array<string>) => SpawnResult;
    waitBudget?: { deadline: number };
    workers?: number;
  }): Promise<{ code: number; text: string }> {
    /* 委托给模块级那一份：抓取的**机制**只许有一处，各写一份就会漂成
     * 「有的调用点抓得到、有的抓不到」（§12.12 / §12.18）。 */
    const { value: code, text } = await captureStderr(() => runChunk(CHUNK, deps));
    return { code, text };
  }

  it("超时 + 隔离复跑绿 ⇒ **通过**（这就是「无论负载如何都能提交」那一半）", async () => {
    const { spawn, calls } = fakeSpawn([TIMEOUT, GREEN]);
    const { code } = await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: settledLow,
    });
    expect(code).toBe(0);
    // 第一次并行、第二次必须串行（更隔离，不是更松）。
    expect(calls).toHaveLength(2);
    const first = calls[0];
    const second = calls[1];
    expect(first?.args.join(" ")).toContain("--maxWorkers=");
    expect(first?.args.join(" ")).not.toContain("--no-file-parallelism");
    expect(second?.args).toContain("--no-file-parallelism");
    // 两次的清单必须是同一份（「重测」不是「换一批」）。
    const rest = (second?.args ?? []).slice(
      (second?.args ?? []).indexOf("--no-file-parallelism") + 1,
    );
    expect(rest).toEqual(CHUNK);
  });

  it("真断言红 ⇒ **一次都不复跑**、直接阻断（不把真回归洗成负载假红）", async () => {
    const { spawn, calls } = fakeSpawn([REAL_RED, GREEN]);
    const { code } = await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: settledLow,
    });
    expect(code).toBe(1);
    expect(calls, "不带超时指纹时不该有第二次调用").toHaveLength(1);
  });

  it("第二遍指纹消失（真断言 / 真挂死）⇒ 阻断 —— 「未校验」这一档不许把它洗掉", async () => {
    const { spawn, calls } = fakeSpawn([TIMEOUT, REAL_RED]);
    const { code } = await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: settledLow,
    });
    expect(code).toBe(1);
    noThirdWholeBlock(calls);
  });

  /* 这一格是本文件里最要紧的语义变更（ISSUE 1747）：**「拿不到测量」不等于
   * 「测量结果是红的」**。第二遍**也**只是超时形态 ⇒ 失败的是调度、没有任何一条
   * 断言报错 ⇒ 记为「未校验」：放行 + 点名，而不是把提交拦下。
   * 旧口径（负载没回落就阻断）把「机器忙」变成了提交者无法修的失败。 */
  it("两遍都只是超时形态 ⇒ **未校验、放行**（并逐条点名哪几份没被校验）", async () => {
    const { spawn, calls } = fakeSpawn([TIMEOUT, TIMEOUT]);
    const unverified: Array<Array<string>> = [];
    const { code, text } = await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: unsettledHigh,
      onUnverified: (files: Array<string>) => unverified.push([...files]),
    });
    expect(code, "未校验不是红：提交继续").toBe(0);
    noThirdWholeBlock(calls);
    expect(unverified, "放行必须带出「哪几份没被校验」").toEqual([CHUNK]);
    expect(text, "话术要明说它不是绿").toMatch(/未校验/);
    expect(text, "没有证据说它通过，就不许把它说成负载假红").not.toMatch(/隔离复跑全绿/);
  });

  /* 这一档**放行**，所以它的唯一产物就是收尾那段报告 —— 报告没印出来（或印得含糊），
   * 放行就退化成「静默通过」（同 §11.23：写了没有读者等于没写）。 */
  it("未校验的收尾报告**逐条点名**那些文件，且不许把它说成通过", () => {
    const text = unverifiedReport(["tests/a.test.ts", "tests/b.test.ts"]);
    expect(text).toContain("2 份用例");
    expect(text).toContain("tests/a.test.ts");
    expect(text).toContain("tests/b.test.ts");
    // 复验出口必须在（否则「未校验」有结论没动作）。
    expect(text).toMatch(/--full/);
    expect(text, "不许读成「已通过」").not.toMatch(/已通过|全部通过/);
  });

  it("未校验那一格与「负载有没有回落」解耦 —— 等待没兑现不改变结论", async () => {
    const settled: { load: number; settled: boolean; waitedMs: number } = {
      settled: true,
      load: 0.2,
      waitedMs: 0,
    };
    const codes: Array<number> = [];
    for (const s of [settledLow, () => Promise.resolve(settled)]) {
      const { spawn } = fakeSpawn([TIMEOUT, TIMEOUT]);
      const { code } = await runCapturing({
        entry: "vitest.mjs",
        spawn,
        settle: s,
      });
      codes.push(code);
    }
    expect(codes, "负载回落与否都不判红").toEqual([0, 0]);
  });

  it("第一遍就绿 ⇒ 只调一次，且不等、不复跑", async () => {
    const { spawn, calls } = fakeSpawn([GREEN]);
    let settledCalls = 0;
    const { code } = await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: () => {
        settledCalls += 1;
        return settledLow();
      },
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(settledCalls, "绿的那一档不该付等待的钱").toBe(0);
  });

  it("整块第三次不许有：串行红之后只按「一份一次」把判决粒度拿回来", async () => {
    const { spawn, calls } = fakeSpawn([TIMEOUT, TIMEOUT, GREEN]);
    await runCapturing({
      entry: "vitest.mjs",
      spawn,
      settle: settledLow,
    });
    noThirdWholeBlock(calls);
    /* 补跑的每一份都只带一份文件，且总次数不超过「整块两遍 + 每份一次」。 */
    const extras = calls.slice(2);
    for (const one of extras) {
      expect(one.args.filter((a) => String(a).endsWith(".test.ts"))).toHaveLength(1);
    }
    expect(calls.length).toBeLessThanOrEqual(2 + CHUNK.length);
  });

  /**
   * 「等了多久」必须说出口：这是**唯一**能区分「机器空了 ⇒ 第二遍与第一遍不同条件」与「一点没等 ⇒ 同条件」的
   * 读数，后者意味着复跑只证伪了「真断言红」、**没有**排除负载。`waitForLoadToSettle` 一直在算 `waitedMs` 却从没
   * 打印 —— 算了不说与没算在读数上等价（§11.23「写了没有读者等于没写」）。
   */
  it("等了 ⇒ 报「等了 42.0s」；一点没等 ⇒ 说「没等」并明说它不能证明负载已散", async () => {
    const waited = await runCapturing({
      entry: "vitest.mjs",
      spawn: fakeSpawn([TIMEOUT, GREEN]).spawn,
      settle: () => Promise.resolve({ settled: true, load: 0.4, waitedMs: 42_000 }),
    });
    expect(waited.text).toContain("等了 42.0s");
    expect(waited.text).toContain("每核负载回落到 0.40");
    expect(waited.text).toContain("起第 2 遍");

    const noWait = await runCapturing({
      entry: "vitest.mjs",
      spawn: fakeSpawn([TIMEOUT, GREEN]).spawn,
      settle: settledLow,
    });
    expect(noWait.text).toContain("没等");
    expect(noWait.text).toContain("不能证明负载已散");
    // 两格必须是**读得出区别**的两种形状：等了的那格不许说「没等」，反之亦然
    // —— 否则「等了多久」这一格在日志里就等于没有。
    expect(waited.text).not.toContain("没等");
    expect(noWait.text).not.toContain("等了 ");
  });

  it("每一块的判决都进收尾那份账：五种结局各记一条，且不影响退出码", async () => {
    const seen: Array<string> = [];
    const onAttempt = (r: { outcome: string }) => seen.push(r.outcome);
    const once = async (results: Array<SpawnResult>, settle = settledLow) =>
      runCapturing({
        entry: "vitest.mjs",
        spawn: fakeSpawn(results).spawn,
        settle,
        onAttempt,
      });
    await once([GREEN]);
    await once([TIMEOUT, GREEN]);
    await once([TIMEOUT, TIMEOUT]);
    await once([REAL_RED]);
    await once([TIMEOUT, REAL_RED]);
    expect(seen).toEqual([
      "first-green",
      "rerun-green",
      "rerun-unverified",
      "red-no-fingerprint",
      "real-red",
    ]);
    // 记账只喂读数：未校验那两块照样放行（0），真红那两块照样阻断（非 0）。
    const codes: Array<number> = [];
    const cases: Array<Array<SpawnResult>> = [
      [GREEN],
      [TIMEOUT, GREEN],
      [TIMEOUT, TIMEOUT],
      [REAL_RED],
      [TIMEOUT, REAL_RED],
    ];
    for (const results of cases) {
      codes.push((await once(results)).code);
    }
    expect(codes).toEqual([0, 0, 0, 1, 1]);
  });

  /* 「话术不许糊进报告」这件事本身要有读者：新用例忘了走 `runCapturing` 时没有断言会红，只有读报告的人把
   * 「未校验 / 真红」当成真跑结论（平台 `cnb-n1j-1k5ct202i` 第 9 格就这样被读错）。所以判调用点的形状：
   * 本文件不许出现「直接 await 这两个函数」那种写法。 */
  it("本文件不许出现没接住 stderr 的调用点（夹具话术不许进报告）", () => {
    const self = readFileSync(import.meta.filename, "utf8");
    /* 针尖按**拼接**构造：把它整段写成字面量的话，这条断言会命中它自己（恒红 ——
     * 而恒红的判据比没有更坏，下一个人学到的动作是「先把它删掉」）。 */
    const leaky = new RegExp(`await\\s+(${["runChunk", "waitForLoadToSettle"].join("|")})\\(`);
    expect(self, "本文件读不到 —— 路径/文件名变了？").toContain("runChunk(");
    expect(
      leaky.test(self),
      "有调用点没接住 stderr：它的判决话术会以「真跑的结论」的形态出现在报告里",
    ).toBe(false);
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
void stripComments;
void ROOT;
void HOOK_PATH;
void readLauncherSource;
void SPAWN_LAYER_PATH;
void FULL_RUN_PATH;
void syntheticFiles;
void cGroupBody;
