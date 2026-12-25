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

/* ── 「每份跑了多久」这一格（ISSUE 2683 第二笔）──────────────────────────
 * 现场（业主第二问）：清单能读到 108 行文件名了，却一个时长都没有 —— 用时其实一直在 junit 里（`junitReportArgs`
 * 让 vitest 写的就是它），只是躺在账本目录、跑完就删，而读它的钩子收尾账在平台那格没有出口。 */
describe("逐份用时：读数怎么排成给人那一段（ISSUE 2683）", () => {
  const FILES = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];

  it("不 quiet ⇒ 一个字都不打（默认 reporter 已经逐文件打过）", () => {
    expect(
      fileTimingReport(FILES, {
        quiet: false,
        read: [{ name: "tests/a.test.ts", ms: 1200 }],
      }),
    ).toBe("");
  });

  it("quiet ⇒ 逐份带上自己的用时，且明说合计不是墙钟", () => {
    const text = fileTimingReport(FILES, {
      quiet: true,
      read: [
        { name: "tests/a.test.ts", ms: 5400 },
        { name: "tests/b.test.ts", ms: 120 },
        { name: "tests/c.test.ts", ms: 3000 },
      ],
    });
    expect(text).toContain("读回 3 份");
    /* 每份都要出现，且**与自己那个数挨着** —— 只断「出现过这个串」的话，
     * 把 a 的用时配到 b 的行上照样过。 */
    expect(text).toMatch(/5\.4s {2}tests\/a\.test\.ts/);
    expect(text).toMatch(/0\.1s {2}tests\/b\.test\.ts/);
    expect(text).toMatch(/3\.0s {2}tests\/c\.test\.ts/);
    /* 并发下这几份是同时跑的 ⇒ 合计不等于墙钟。不说这一句，读的人会拿它当「这一格跑了多久」。 */
    expect(text).toContain("不是墙钟");
  });

  it("按用时降序：最贵的那几份排在最前（「先跑最贵的」靠这一句）", () => {
    const text = fileTimingReport(FILES, {
      quiet: true,
      read: [
        { name: "tests/a.test.ts", ms: 100 },
        { name: "tests/b.test.ts", ms: 9000 },
        { name: "tests/c.test.ts", ms: 3000 },
      ],
    });
    const order = ["tests/b.test.ts", "tests/c.test.ts", "tests/a.test.ts"].map((f) =>
      text.indexOf(f),
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it("超过封顶 ⇒ 截断并**念出省了多少行**（「少打一份」不许长得像「少跑一份」)", () => {
    const many = Array.from({ length: 20 }, (_, i) => `tests/t${i}.test.ts`);
    const text = fileTimingReport(many, {
      quiet: true,
      maxTimed: 3,
      read: many.map((name, i) => ({ name, ms: (i + 1) * 100 })),
    });
    expect(text).toContain("其余 17 份合计");
    expect(text).toMatch(/省了 17 行/);
  });

  it("封顶值：清单 200 行的预算已经花掉一半，这里只念 15 行 + 最慢 5 份", () => {
    expect(TIMED_SHOWN).toBeLessThanOrEqual(20);
    expect(SLOWEST_SHOWN).toBeLessThanOrEqual(8);
    /* 门槛也钉住：几百毫秒的「最慢」不配占一行 —— 那一行是给人砍线用的。 */
    expect(SLOWEST_MS).toBeGreaterThanOrEqual(500);
  });

  it("没有最慢的那几份时不打一个空标题（机器空转时每份都很快）", () => {
    const text = fileTimingReport(["tests/a.test.ts"], {
      quiet: true,
      read: [{ name: "tests/a.test.ts", ms: 40 }],
    });
    expect(text).not.toContain("最慢：");
    /* 40ms 也要读得出是个读数：`0.0s` 与「没有读数」在这一屏上长得一样。 */
    expect(text).toContain("0.04s");
  });

  it("读不到 ⇒ 说「读不到」，不许打一张全 0 的表", () => {
    /* 三种形状（全量档没有清单 / 账本目录没造出来 / junit 一份都没写出）在这里同形：
     * 「这一跑没有读数」。静默或打 0 会让它长得像「每份都秒过」（§13.6.4.1 同一条口径）。 */
    for (const read of [[], undefined]) {
      const text = fileTimingReport(FILES, { quiet: true, read });
      expect(text).toContain("读不到");
      expect(text).toContain("不是「每份都很快」");
      expect(text).not.toContain("0.0s");
    }
  });

  it("清单里有、junit 里没有的那几份要点名（「少一行」不许长得像「很快」）", () => {
    const text = fileTimingReport(FILES, {
      quiet: true,
      read: [{ name: "tests/a.test.ts", ms: 1200 }],
    });
    expect(text).toContain("读回 1 份");
    expect(text).toContain("2 份**没有用时读数**");
    expect(text).toContain("tests/b.test.ts");
    expect(text).toContain("tests/c.test.ts");
    expect(text).toContain("别读成「它们很快」");
  });

  it("读数来自 junit，且与清单对得上（真放进一条 `<testsuite time>` 走一遍取数）", () => {
    /* 取数那一格不在这里重写：`collectFileTimings` 是账本布局的读者，
     * `parseJunitXml` 是解析的唯一出处。这里只判「喂进去的东西排得出来」。 */
    const dir = mkdtempSync(path.join(tmpdir(), "comfy-timing-"));
    try {
      writeFileSync(
        path.join(dir, "comfy-c-0-1.xml"),
        '<testsuites name="vitest tests"><testsuite name="tests/a.test.ts" ' +
          'tests="1" failures="0" errors="0" time="2.5"><testcase name="x" /></testsuite>' +
          "</testsuites>",
        "utf8",
      );
      writeFileSync(path.join(dir, "comfy-c-files.txt"), "tests/a.test.ts\n", "utf8");
      const { files, expected, missing } = collectFileTimings({ dir });
      expect(files).toEqual([{ name: "tests/a.test.ts", ms: 2500 }]);
      expect(expected).toBe(1);
      expect(missing).toBe(0);
      expect(fileTimingReport(["tests/a.test.ts"], { quiet: true, read: files })).toContain(
        "2.5s  tests/a.test.ts",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("接在**收尾**那一段，且取数走账本读者（不是自己扫目录）", () => {
    const launcher = readFileSync(LAUNCHER_PATH, "utf8");
    /* 收尾才读：第一遍跑完才有 junit，而清单那一屏要早于起 vitest —— 两句各在各的位置。
     * 取数对象是 `segFiles`（ISSUE 2845 起：段开关下它是本段实际送进 vitest 的那份）。
     * 窗口 800：flush 开头还插着耗时台账那格（2863 的 ③），但 fileTimingReport 仍在本函数体内。 */
    expect(launcher).toMatch(/const flush = \(\) => \{[\s\S]{0,800}fileTimingReport\(segFiles/);
    expect(launcher).toMatch(/collectFileTimings\(\{ dir: junitDir \}\)/);
    /* 没有落点 ⇒ 空读数（「读不到」），不是「每份 0ms」。 */
    expect(launcher).toMatch(/junitDir \? collectFileTimings/);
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
void FULL_RUN_PATH;
void captureStderr;
void syntheticFiles;
void cGroupBody;
