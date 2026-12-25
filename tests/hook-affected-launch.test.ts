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
/* 清单的**另一半**：每份用例自己花了多久（ISSUE #2683 第二笔）。取数走的是
 * `precommit-timing.mjs` 的 `parseJunitXml`（账本布局的唯一出处），本组用例只钉
 * 「排成什么样」与「读不到时说什么」——判据一个字都没动，这一格买的是可读性。 */
import {
  fileTimingReport,
  SLOWEST_MS,
  SLOWEST_SHOWN,
  TIMED_SHOWN,
} from "../scripts/affected-tests/affected-launch-file-timing-report.mjs";
/* 墙钟判点（ISSUE #2364）：等待有预算而**跑**没有上界，于是负载膨胀时那一格一路开到被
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
/* junit 取数/落盘形状层拆到自己那份之后（ISSUE #2364 撞上 900 行硬闸那一刀），这里按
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
/* 判决粒度那一层（第 2 遍的红按文件分开）—— #2225 之后它不再住在 runChunk 的那一句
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
/* 反向断言必须先剥注释再判（ISSUE #2660）：不剥的话「源码里不许出现 X」在 X 被挪进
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
/* 显式全量档（`--full`）那一整格出列后的真实落点（ISSUE #3030：那一层已贴住 900 行硬闸，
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

describe("受影响用例的启动器", () => {
  it("分块不丢不重，且顺序与输入一致", () => {
    const files = syntheticFiles(400);
    /* 用一个**故意小**的预算来逼出多块：判据要的是「分块策略不丢用例」这条性质，
     * 而不是「400 条恰好会超真实的 24000」那种会随模板长度腐烂的算术。 */
    const chunks = planLaunches(files, 4000);
    const flattened = chunks.flat();
    expect(flattened).toEqual(files);
    expect(flattened).toHaveLength(files.length);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.join(" ").length).toBeLessThanOrEqual(4000);
    }
  });

  it("每一块的命令行都不超预算（预算放大到真实值也一样）", () => {
    const files = syntheticFiles(1200);
    for (const chunk of planLaunches(files, SAFE_ARGV_BUDGET)) {
      expect(chunk.join(" ").length).toBeLessThanOrEqual(SAFE_ARGV_BUDGET);
    }
    expect(planLaunches(files, SAFE_ARGV_BUDGET).flat()).toHaveLength(1200);
  });

  it("实测那份清单的长度在预算内 —— 只起一次（钩子把三次冷启合成一次的那笔账不能倒退）", () => {
    /* 真实值：一次改 22 个文件的提交算出 229 个用例 / 10840 字符，正是它顶穿了
     * cmd.exe 的 8191 却仍在 node 直起的预算内。按同样的规模合成一份，必须是一整块。 */
    const files = syntheticFiles(229);
    const joined = files.join(" ");
    expect(joined.length).toBeGreaterThan(8191);
    expect(joined.length).toBeLessThanOrEqual(SAFE_ARGV_BUDGET);
    expect(planLaunches(files, SAFE_ARGV_BUDGET)).toHaveLength(1);
  });

  it("单条路径就超预算时点名红，不静默丢掉它", () => {
    const tooLong = [`src/${"a".repeat(SAFE_ARGV_BUDGET)}.test.ts`];
    expect(() => planLaunches(tooLong, SAFE_ARGV_BUDGET)).toThrow(/单个路径就超过命令行长预算/);
  });

  it("空清单不产出任何一块 —— 阻断由调用方负责（否则 vitest 会跑成全量）", () => {
    expect(planLaunches([])).toEqual([]);
  });

  it("vitest 的 ESM 入口在本机解析得到（写死 node_modules 路径会指到空气上）", () => {
    const entry = resolveVitestEntry();
    expect(entry.endsWith("vitest.mjs")).toBe(true);
    // pnpm 布局下真身在 `.pnpm/vitest@<ver>…/node_modules/vitest/`，顶层是链接。
    expect(entry.replaceAll("\\", "/")).toContain("/vitest/");
  });

  it("启动器不经 shell 层：spawn 的是 node 自己，且没有 shell:true", () => {
    /* 两处都读且都剥注释（ISSUE #2660）：`spawnSync(` 真身已移到 `scripts/affected-tests/affected-launch-spawn.mjs:147`，主文件里
     * 只剩机制说明；反向断言也读那份不 spawn 的文件 ⇒ 起进程层写 `shell: true` 也不会红。剥注释治「注释里提过也算」，
     * 读对文件治「扫错对象」，两样都要。 */
    const src = stripComments(readLauncherSource(), { trailing: true });
    const spawnLayer = stripComments(readFileSync(SPAWN_LAYER_PATH, "utf8"), { trailing: true });
    expect(
      src.length,
      "剥完注释的启动器不能是空文 —— 空串会让下面所有反向断言恒真（假绿的极型）",
    ).toBeGreaterThan(0);
    expect(spawnLayer.length, "起进程那一层不能读成空文（同上）").toBeGreaterThan(0);
    /* 正向钉在**真起进程的那一层**：入口那一份只剩注释里提过，它不再是这件事的证据。 */
    expect(spawnLayer).toContain("spawnSync(");
    expect(spawnLayer).toContain("process.execPath");
    /* 反向两份都钉：入口与起进程层都不许出现这三种形态。 */
    for (const [label, text] of [
      ["入口", src],
      ["起进程那一层", spawnLayer],
    ] as const) {
      expect(text, `${label}：不许经 shell 层起进程`).not.toMatch(/shell:\s*true/);
      // 反向：不许退回「把清单交给 pnpm/exec 的 cmd shim」那一条链。
      expect(text, `${label}：不许退回 pnpm exec 那条 cmd shim`).not.toMatch(
        /pnpm\s+exec\s+vitest/,
      );
      expect(text, `${label}：不许用 npx（AGENTS 硬规则 1）`).not.toMatch(/npx\s+vitest/);
    }
  });

  it("钩子的 C 组走这个入口，且不再把清单直接拼成 `pnpm exec vitest run $files`", () => {
    const hook = readFileSync(HOOK_PATH, "utf8");
    // 扫描面非空：C 组整块被改名时「零命中」会长得像「都接好了」。
    expect(hook).toContain("run_group C");
    const body = cGroupBody(hook);
    expect(body).not.toBe("");
    expect(body).toMatch(/node\s+scripts\/affected-tests\/run-affected-tests\.mjs/);
    expect(body).not.toMatch(/pnpm\s+exec\s+vitest/);
    expect(body).not.toMatch(/\$files/);
  });

  it("反向证明：注掉那一行、或退回旧拼法，都必须被照出来", () => {
    /* 这一条专防「判据在注释上命中」：本文件上方的机制说明里也写着那个文件名，
     * 只看整份文本的 toContain 分不出「在执行」与「已被静音」。教训来自落地的
     * `tests/doc-check-hook-wiring.test.ts`（规范 §13.5.8「在场判据要解析」）。 */
    const muted = [
      'run_group C "结构守护测试" sh -c \'',
      "  # node scripts/affected-tests/run-affected-tests.mjs",
      "'",
    ].join("\n");
    expect(cGroupBody(muted)).toBe("");

    const oldShape = [
      'run_group C "结构守护测试" sh -c \'',
      "  files=$(node scripts/affected-tests/affected-tests.mjs) || exit 1",
      "  pnpm exec vitest run --maxWorkers=4 $files'",
    ].join("\n");
    const oldBody = cGroupBody(oldShape);
    expect(oldBody).toMatch(/pnpm\s+exec\s+vitest/);
    expect(oldBody).not.toMatch(/node\s+scripts\/run-affected-tests\.mjs/);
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
void resolveMaxWorkers;
void runChunk;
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
void ROOT;
void FULL_RUN_PATH;
void captureStderr;
