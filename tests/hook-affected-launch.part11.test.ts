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
 * 墙钟判点自己那一份（纯函数层，ISSUE 2364）：这些不进上面的判决链用例，因为那几条测「接没接上」（起不起
 * 第二遍、退码哪一档、名单点谁），而这里测「界划在哪一侧」—— 全是算术，注入 `startMs`/`nowMs` 就能确定。
 */
describe("墙钟判点：界划在哪一侧（ISSUE 2364）", () => {
  const MIN = 60_000;

  it("预算必须既盖得住「首遍 + 一遍复跑」，又明显低于平台那一刀", () => {
    /* 两个数都是当场读数，不是风格：首遍 9.2 分钟 + 串行复跑 13.6 分钟 = 22.8 分钟
       （build cnb-q1c-1k5ora37n），平台那一刀落在 3240105ms。界漂到掐点之上时这条
       判点就永远没有机会说话 —— 而那正是本单立的事。 */
    expect(STAGE_WALL_CLOCK_MS).toBeGreaterThanOrEqual(22.8 * MIN);
    expect(STAGE_WALL_CLOCK_MS).toBeLessThan(PLATFORM_STAGE_KILL_MS);
  });

  it("串行复跑按首遍墙钟估，**不**按「失败了几份」的比例估", () => {
    /* 实测反例：第 2 遍只跑 2/98 份，却比首遍更慢（串行去掉了并发优势，1.48 倍）。
     * 按比例算会把界划在错的一侧 —— 它会在最需要复跑的那一次说「跑得完」。 */
    expect(estimateSerialRerunMs(9.2 * MIN)).toBe(9.2 * MIN * SERIAL_RERUN_FACTOR);
    expect(SERIAL_RERUN_FACTOR).toBeGreaterThanOrEqual(1.48);
    expect(estimateSerialRerunMs(-5)).toBe(0);
  });

  it("没设界 ⇒ 照旧全跑，且读数与「还剩很多」可分辨", () => {
    const open = budgetAllows({ estimateMs: 10 * MIN });
    expect(open.ok).toBe(true);
    /* 不许把「没设界」冒充成一个巨大的剩余量：那是两种不同的事实。 */
    expect(open.remainingMs).toBeNull();
    const tight = budgetAllows({
      budget: { deadline: 100 },
      estimateMs: 200,
      nowMs: 0,
    });
    expect(tight.ok).toBe(false);
    expect(tight.remainingMs).toBe(100);
  });

  it("买不起**整块**时先去量一份（实测：整块 ×2 = 32.4 分钟，那一份 0.4 秒）", () => {
    /* 现场（build `cnb-u2e-1k619gnro`）：剩余 8.8 分钟 < 整块估计 32.4 分钟 ⇒ 旧判点
     * 直接说「第 2 遍不开」，于是**一次真实测量都没发生**。而那一份失败文件隔离跑
     * 只需要 0.4 秒 —— 逐文件补跑与整块串行差一个量级，界必须落在后者上。 */
    const budget = { deadline: 8.8 * MIN, budgetMs: STAGE_WALL_CLOCK_MS };
    const blockOnly = budgetAllows({
      budget,
      estimateMs: 32.4 * MIN,
      nowMs: 0,
    });
    expect(blockOnly.ok, "整块买不起").toBe(false);
    const withProbe = budgetAllows({
      budget,
      estimateMs: 32.4 * MIN,
      probeFiles: 1,
      nowMs: 0,
    });
    /* 单价还不知道时只放**一份**过去 —— 它的产出就是后面那些的单价。 */
    expect(withProbe.ok).toBe(true);
    expect(withProbe.via).toBe("probe");
    expect(withProbe.probeCount).toBe(1);
    /* 有单价之后按剩余量算份数，不是凭常数。 */
    expect(
      budgetAllows({
        budget,
        estimateMs: 32.4 * MIN,
        probeFiles: 5,
        probePerFileMs: MIN,
        nowMs: 0,
      }).probeCount,
    ).toBe(5);
    /* 连一份都买不起 ⇒ 仍是不开（那句话里要点名逐文件补跑这条下一动作）。 */
    const nothing = budgetAllows({
      budget: { deadline: 0 },
      estimateMs: 32.4 * MIN,
      probeFiles: 5,
      probePerFileMs: MIN,
      nowMs: 0,
    });
    expect(nothing.ok).toBe(false);
    expect(nothing.via).toBe("block");
  });

  it("那一段整份只剩一句：`gateRerunByWallClock` 同时给档位与话术", () => {
    /* 判点与话术拆开过一次，读的人得自己把读数拼回去（「开的是什么」与「开不开」
     * 本来是同一个结论）。这里钉的是**合成**：档位、份数、那句话出自同一次计算。 */
    const MIN_MS = 60_000;
    const probe = gateRerunByWallClock({
      budget: { deadline: 24.8 * MIN_MS, budgetMs: 1 },
      firstPassMs: 16.1 * MIN_MS,
      retryFiles: 1,
      nowMs: 16.1 * MIN_MS,
    });
    expect(probe.ok).toBe(true);
    expect(probe.via).toBe("probe");
    expect(probe.probeCount).toBe(1);
    expect(probe.note).toContain("逐文件补跑");

    /* 剩余已用完 ⇒ 不开，话里点的成因是「墙钟已经用完」（不是「还剩一点但不够」）——
     * 两者是两件事，混写会让读的人去查一个不存在的余量。 */
    const broke = gateRerunByWallClock({
      budget: { deadline: 10 * MIN, budgetMs: 1 },
      firstPassMs: 16.1 * MIN,
      retryFiles: 1,
      nowMs: 16.1 * MIN,
    });
    expect(broke.ok).toBe(false);
    expect(broke.note).toContain("墙钟已经用完");
    expect(broke.note).toContain("未判定");

    /* 界够 ⇒ 一句话都不说（绿的那一大半不该为这段付输出）。 */
    const roomy = gateRerunByWallClock({
      budget: { deadline: 120 * MIN, budgetMs: 1 },
      firstPassMs: MIN,
      retryFiles: 1,
      nowMs: 0,
    });
    expect(roomy.ok).toBe(true);
    expect(roomy.via).toBe("block");
    expect(roomy.note).toBe("");
  });

  it("整块买得起时**不**走 probe 那一支（读数不许在有余量时说自己在省）", () => {
    const got = budgetAllows({
      budget: { deadline: 40 * MIN },
      estimateMs: 32.4 * MIN,
      probeFiles: 3,
      nowMs: 0,
    });
    expect(got.ok).toBe(true);
    expect(got.via).toBe("block");
  });

  it("逐文件补跑的份数：没界=全部，界已过=0，没单价=先拿一份的单价", () => {
    expect(affordablePerFileCount({ perFileMs: 3000, pending: 5 })).toBe(5);
    expect(
      affordablePerFileCount({
        budget: { deadline: 10_000 },
        perFileMs: 3000,
        pending: 5,
        nowMs: 10_000,
      }),
    ).toBe(0);
    expect(
      affordablePerFileCount({
        budget: { deadline: 100_000 },
        perFileMs: 0,
        pending: 5,
        nowMs: 0,
      }),
    ).toBe(1);
    expect(
      affordablePerFileCount({
        budget: { deadline: 100_000 },
        perFileMs: 30_000,
        pending: 5,
        nowMs: 0,
      }),
    ).toBe(3);
  });

  it("第 2 遍的名单：整块那一支照旧全跑，probe 那一支才挑（且惰性读 junit）", () => {
    const files = ["tests/a.test.ts", "tests/b.test.ts"];
    /* 整块买得起 ⇒ 名单是全部，而且**一次 junit 都不读**：这一档不需要挑谁。 */
    const noRead = () => {
      throw new Error("整块那一支不该读 junit 读数");
    };
    expect(
      rerunFileList({
        gate: { via: "block" },
        files,
        readSuites: noRead,
        isTimeout: isTimeoutShaped,
      }),
    ).toEqual(files);
    /* probe 那一支才读，且按读数挑。 */
    expect(
      rerunFileList({
        gate: { via: "probe", probeCount: 1 },
        files,
        readSuites: () => [
          { name: "tests/a.test.ts", body: "Test timed out in 30000ms." },
          { name: "tests/b.test.ts", body: "AssertionError: boom" },
        ],
        isTimeout: isTimeoutShaped,
      }),
    ).toEqual(["tests/b.test.ts"]);
  });

  it("买得起的那几份**挑谁**：不带指纹的排前面，同档保持清单顺序", () => {
    /* 现场（ISSUE 2601）：`budgetAllows` 只答「买得起几份」，而调用点拿它去切
     * `scope.files.slice(0, n)` —— 那是**清单顺序**，与「哪一份最可能量出结论」无关。
     * 把唯一一次测量落在那几份**必然超时**的文件上，读出来的「仍只是超时形态」是
     * 一个信息量为零的读数。 */
    const files = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
    const readSuites = [
      { name: "tests/a.test.ts", body: "Test timed out in 30000ms." },
      { name: "tests/c.test.ts", body: "AssertionError: expected 1 to be 2" },
    ];
    /* 只买得起一份 ⇒ 给那份**不带指纹**的（它的红坐实就是 `hard-fail`，多知道一件）。 */
    expect(probeFiles({ files, count: 1, readSuites, isTimeout: isTimeoutShaped })).toEqual([
      "tests/c.test.ts",
    ]);
    /* 买得起两份 ⇒ 第二份回到清单顺序（`a` 在 `b` 前），而不是按读数排。 */
    expect(probeFiles({ files, count: 2, readSuites, isTimeout: isTimeoutShaped })).toEqual([
      "tests/c.test.ts",
      "tests/a.test.ts",
    ]);
    /* 买得起全部 ⇒ 原样（这一格不改名单，只改被放过去测量的那几份是谁）。 */
    expect(probeFiles({ files, count: 3, readSuites, isTimeout: isTimeoutShaped })).toEqual(files);
    /* 一份都买不起 ⇒ 空，不拿「反正要挑一份」顶上。 */
    expect(probeFiles({ files, count: 0, readSuites })).toEqual([]);
    expect(probeFiles({ files: [], count: 2 })).toEqual([]);
    /* junit 里**查不到自己**的那份仍在候选里（它要落到下面那条逐文件补跑），
       `isTimeout` 默认值不许把它悄悄筛掉。 */
    expect(probeFiles({ files, count: 2 })).toEqual(["tests/a.test.ts", "tests/b.test.ts"]);
  });

  it("两句判点话术各自必须说完「界是多少 / 为什么停 / 下一动作」", () => {
    const second = wallClockSkipReport({
      remainingMs: 3 * MIN,
      estimateMs: 18.4 * MIN,
      files: ["tests/a.test.ts"],
    });
    /* 「未判定」与「未校验」不许同形 —— 混了就等于给静默通过开门。 */
    expect(second).toContain("未判定");
    expect(second).toContain("--no-file-parallelism");
    expect(second).not.toContain("已确认");
    const perFile = perFileBudgetStopReport({
      remainingMs: 1200,
      perFileMs: 4000,
      left: 2,
    });
    expect(perFile).toContain("一次都没被测量过");
    expect(perFile).toContain("剩下 2 份");
  });

  it("界可以按现场调（只调资源），非法值落默认并说出口，不退成 0", () => {
    /* 没有这个口子，「界落下并说出未判定」就只能靠注入假时钟的用例证明，
     * 生产入口自己永远拿不到那次读数。 */
    expect(resolveWallClockMs("60000")).toEqual({
      budgetMs: 60_000,
      note: null,
    });
    expect(resolveWallClockMs(undefined).budgetMs).toBe(STAGE_WALL_CLOCK_MS);
    expect(resolveWallClockMs("").budgetMs).toBe(STAGE_WALL_CLOCK_MS);
    for (const bad of ["0", "-1", "abc", "12.5"]) {
      const got = resolveWallClockMs(bad);
      expect(got.budgetMs, `非法值 ${bad} 不许退成 0`).toBe(STAGE_WALL_CLOCK_MS);
      expect(got.note, `非法值 ${bad} 必须说出口`).toContain("正整数毫秒");
    }
  });

  it("起界那份给的是「整次一份」的截止时刻，不是每块一份", () => {
    const b = wallClockBudget({
      startMs: 1000,
      budgetMs: STAGE_WALL_CLOCK_MS,
    });
    expect(b.deadline).toBe(1000 + STAGE_WALL_CLOCK_MS);
    expect(b.budgetMs).toBe(STAGE_WALL_CLOCK_MS);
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
void firstPassLimit;
void fmtMinutes;
void gateFirstPassByWallClock;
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
void FULL_RUN_PATH;
void captureStderr;
void syntheticFiles;
void cGroupBody;
