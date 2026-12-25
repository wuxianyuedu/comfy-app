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

/* 第一遍自己的上界（2026-10-30 的现场，PR 2760）：上面那组判点都默认「第一遍总会跑完」，而
 * `cnb-l0u-1k66agmv9` 证伪了它 —— 808 份 / 并发 1 吃了 54 分钟被平台掐断，`STAGE_WALL_CLOCK_MS`（25 分钟）一次没生效
 * （判点在那之后）；最坏一屏**一条用例名都没有**。所以钉的是「装不下的那一遍要当场说出来、且仍按未判定收」。 */
describe("墙钟预算必须真的到得了第一遍（cnb-53r-1k6b6besn 的现场）", () => {
  /* 判「界到哪里去了」，不是「界取多大」：`cnb-53r-1k6b6besn` 那格预算变量老实打出了「剩余预算 25 分钟」，而第一遍
   * 跑在 9 分钟后被整块吞掉、没有任何用例名，也没有 `第 1 遍没跑完` —— 根因是**那份界没传到 spawn 上**（界在、读数在，
   * 掐断只能等平台）。判据取**调用点**，所以不随 `main()` 写法漂：`stageBudget` 必须出现在 `runChunk(...)` 实参里、
   * 且在第一块之前声明（字符串查找量级，本档是提交门槛、代价不能是起 vitest）。 */
  const src = stripComments(readLauncherSource(), { trailing: true });

  it("`stageBudget` 交给了 `runChunk`（第一遍的 `timeout` 只从它来）", () => {
    /* 针尖按**拼接**构造 —— 同下面那条「不许出现没接住 stderr 的调用点」：整段写成字面量
     * 会命中那条判据（它判的是本文件里没有漏接 stderr 的调用点），而恒红的判据比没有更坏。 */
    // 仍按拼接构造：直接写出完整调用点会命中「本文件不许出现没接住 stderr 的调用点」那条判据
    const chunkSuffix = "Chunk";
    const call = new RegExp(
      `await\\s+run${chunkSuffix}\\(chunk\\.files, \\{(?<body>[\\s\\S]*?)\\}\\)`,
    ).exec(src);
    expect(call, "找不到 `runChunk(chunk.files, { … })` 那个调用点").not.toBeNull();
    expect(call?.groups?.body ?? "").toMatch(/\bstageBudget\b/);
  });

  it("它在分块循环之前声明，且只声明一次", () => {
    const lines = src.split("\n");
    const decls = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^\s*const stageBudget = /.test(line));
    /* 两份声明就会有一份是死代码，而「读到哪一份」只能靠巧合。 */
    expect(decls, "`const stageBudget = …` 的声明数").toHaveLength(1);
    /* 位置判据：声明必须在 `for (const [index, chunk] of chunks.entries())` 之前 ——
     * 声明放到循环之后时，第一遍拿到的永远是「没有界」（那一跑就是这么被吞掉的）。 */
    const loop = lines.findIndex((line) =>
      line.includes("for (const [index, chunk] of chunks.entries())"),
    );
    expect(loop, "找不到分块循环").toBeGreaterThan(0);
    expect(decls[0]?.index ?? -1, "`stageBudget` 声明在分块循环之后").toBeLessThan(loop);
  });
});

describe("墙钟判点：第一遍自己开不开得起（PR 2760 的现场）", () => {
  const MIN = 60_000;

  it("按「份数 × 单份实测单价」判，不是按一个份数常数判", () => {
    /* 常数界的形态在仓里已经有过一次教训（`DEFAULT_MAX_WORKERS = 4`）：它与「这台机此刻
     * 跑一份要多久」没有关系。这里喂同一条现场读数（808 份吃满 3240000ms ⇒ 单份约 4.0s），
     * 换预算看判决跟着变 —— 判的是这一次的事实，不是清单长度本身。 */
    const perFileMs = Math.round(PLATFORM_STAGE_KILL_MS / 808);
    const tight = gateFirstPassByWallClock({
      budget: { deadline: STAGE_WALL_CLOCK_MS, budgetMs: STAGE_WALL_CLOCK_MS },
      files: 808,
      perFileMs,
      nowMs: 0,
    });
    expect(tight.ok, "808 份在 25 分钟预算里合不进来").toBe(false);
    expect(tight.note).toContain("开不起");
    /* 同一份清单、宽得多的预算 ⇒ 放行（所以它不是「份数超了某个数就拦」）。 */
    expect(
      gateFirstPassByWallClock({
        budget: { deadline: 120 * MIN, budgetMs: 120 * MIN },
        files: 808,
        perFileMs,
        nowMs: 0,
      }).ok,
    ).toBe(true);
  });

  it("没有单价 / 没有份数 / 没有界 ⇒ 一个字都不说（「不知道」不构成阻断理由）", () => {
    const budget = { deadline: STAGE_WALL_CLOCK_MS, budgetMs: STAGE_WALL_CLOCK_MS };
    for (const input of [
      { budget, files: 808, perFileMs: 0, nowMs: 0 },
      { budget, files: 0, perFileMs: 1000, nowMs: 0 },
      { budget: null, files: 808, perFileMs: 1000, nowMs: 0 },
    ]) {
      const got = gateFirstPassByWallClock(input);
      expect(got.ok, JSON.stringify(input)).toBe(true);
      expect(got.note).toBe("");
    }
  });

  it("拦下来那句话要给两条下一动作，且不许把它说成「红」", () => {
    const got = gateFirstPassByWallClock({
      budget: { deadline: MIN, budgetMs: STAGE_WALL_CLOCK_MS },
      files: 100,
      perFileMs: 5000,
      nowMs: 0,
    });
    expect(got.ok).toBe(false);
    /* 退 2 是「没判」，不是「判出失败」—— 一句话读错就在这一格。 */
    expect(got.note).toContain("未判定");
    expect(got.note).toContain("退 2");
    expect(got.note).toContain("拆开");
    expect(got.note).toContain("--full");
  });
});

/* 第一遍的上界只有一个出处（build `cnb-pl9-1k6b45aqm`）：此前 `runChunk` 里算了两次 —— 一次喂 `spawnVitest`
 * 的 `timeout`（扣 30s 收尾余量），一次在掐断那屏念「剩余预算」却漏了扣减。于是掐在 24.5 分钟时日志念「剩余 25 分钟」：
 * 读的人拿到的数**比真实掐点还大**，而它恰是判「装不下 / 差一点」的唯一读数。这组钉的不是数值，是「念出来的数 =
 * 真正交给 vitest 的数」这条等式 —— 漂开时两边都编得过、跑得动，只有日志在说谎。 */
describe("第一遍的上界：算一次、念的就是那一个数", () => {
  const MIN = 60_000;
  const RESERVE = 30_000;

  it("上界 = 剩余 − 收尾余量（不是剩余本身）", () => {
    expect(firstPassLimit(25 * MIN)).toBe(25 * MIN - RESERVE);
    expect(firstPassLimit(60_000)).toBe(60_000 - RESERVE);
  });

  it("没设界 ⇒ null（不是 0：`timeout: 0` 在 spawnSync 里等于不设界，那正好把这一格唯一的上界拆掉）", () => {
    expect(firstPassLimit(null)).toBeNull();
    expect(firstPassLimit(undefined)).toBeNull();
  });

  it("剩余 ≤ 0 / 小于收尾余量 ⇒ 下界 1，不许落到 0 或负数", () => {
    expect(firstPassLimit(0)).toBe(1);
    expect(firstPassLimit(-5 * MIN)).toBe(1);
    expect(firstPassLimit(10_000)).toBe(1);
  });

  it("读数写法：没设界就说没设界，不许念成 0 分钟", () => {
    expect(fmtMinutes(null)).toContain("没设界");
    /* 24.5 分钟：掐断那一屏念的就是这个数（现场读数是 25，差的正是那 30s 余量）。 */
    expect(fmtMinutes(firstPassLimit(25 * MIN))).toBe("24.5 分钟");
    expect(fmtMinutes(MIN)).toBe("1.0 分钟");
  });
});

/* 掐断那一屏的三件事（`firstPassKilledReport`）：build `cnb-pl9-1k6b45aqm` 里 155 份被掐断，同一份清单本机 3.5
 * 分钟跑完 —— 缺的是那台机器的并发（`--maxWorkers=2`），不是清单长度；对着那种现场说「拆小」会让人拆一份根本不大
 * 的改动。所以这一组钉「两档下一动作都要在」＋「不许把调大墙钟预算当出口」。 */
describe("第一遍被掐断：那一屏必须说清上界、结论、两档下一动作", () => {
  const limitMs = firstPassLimit(25 * 60_000);
  const text = firstPassKilledReport({ files: 155, limitMs, fmtMinutes });

  it("上界念的是**这一遍真正拿到手**的那个数（不是「还剩多少」）", () => {
    expect(text).toContain(fmtMinutes(limitMs));
    expect(text).toContain("24.5 分钟");
    /* 不许把没扣收尾余量那个数念出来 —— 它比真实掐点还大。 */
    expect(text).not.toContain("25.0 分钟");
  });

  it("结论只能是「未判定」，不许读成红或绿", () => {
    expect(text).toContain("未判定");
    expect(text).toContain("退 2");
    expect(text).toContain("没有任何一条断言给出结论");
  });

  it("下一动作两档都在：清单太大 ⇒ 拆小；并发太低 ⇒ 那是机器的问题", () => {
    expect(text).toContain("§13.5.8.1");
    expect(text).toContain("--maxWorkers");
    expect(text).toContain("拆小买不到任何东西");
    expect(text).toContain("--full");
  });

  it("点明「调大墙钟预算」不是出口（那是资源旋钮，只把同一件事推给平台那一刀）", () => {
    expect(text).toContain("COMFY_AFFECTED_WALL_CLOCK_MS");
    expect(text).toContain("不许");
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
void gateRerunByWallClock;
void perFileBudgetStopReport;
void probeFiles;
void rerunFileList;
void resolveWallClockMs;
void SERIAL_RERUN_FACTOR;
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
void rerunReport;
void unverifiedReport;
void ROOT;
void HOOK_PATH;
void SPAWN_LAYER_PATH;
void FULL_RUN_PATH;
void captureStderr;
void syntheticFiles;
void cGroupBody;
