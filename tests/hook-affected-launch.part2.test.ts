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
 * C 组负载自适应：超时形态失败自动隔离复跑（load≈77 时 `ratchet-update-guards.test.ts` 120s 超时，复跑 32/32 全绿）。
 * 规范 §13.6.4 / base-check 第五态 `load-flake` 早定口径，缺的是执行者。四条：指纹与 `TIMEOUT_SIGNATURES` 逐条同源
 * （漂移＝同一红两个判别式）、真断言红不复跑、复跑只更隔离（`--no-file-parallelism`，禁抬预算）且只一次。
 */
describe("受影响用例的启动器 —— 负载自适应（超时形态自动隔离复跑）", () => {
  /* 整档反向断言剥注释判（2660 同上一条的理由）：这一族里「不许出现抬预算的形态」
   * 是最容易被一句解释性注释假绿掉的。正向那几条（串行旗标在场等）也一并吃剥完的文本 ——
   * 它们判的是**代码**里真接着这一步，注释里提一句不算接。 */
  const src = stripComments(readLauncherSource(), { trailing: true });
  expect(
    src.length,
    "剥完注释的启动器源码不能是空文 —— 这一整个 describe 的反向断言都会恒过",
  ).toBeGreaterThan(0);

  it("超时形态的判别式认得本仓库见到过的每一种原文", () => {
    for (const text of [
      "Test timed out in 120000ms.",
      "Hook timed out in 45000ms.",
      "[vitest-pool]: Failed to start forks worker",
      "Timeout waiting for worker to respond",
      "Exceeded timeout of 2000ms",
      "Timeout - Async callback was not invoked",
      "超时（30s）",
    ]) {
      expect(isTimeoutShaped(text), text).toBe(true);
    }
  });

  it("真断言红 / 起不来都不带指纹 —— 这一档决定「复不复跑」，认错就是放行一切", () => {
    for (const text of [
      "AssertionError: expected 3 to be 4",
      "Test Files 1 failed | 66 passed",
      "Error: Cannot find module 'x'",
      "ERR_MODULE_NOT_FOUND",
      "",
    ]) {
      expect(isTimeoutShaped(text), JSON.stringify(text)).toBe(false);
    }
  });

  it("指纹清单与 base-check 那一份逐条同源（漂移 = 同一件事两个判别式）", () => {
    /* 两份清单是同一件事（「这个红首先是负载读数」）在两个执行者上的落地：`base-check` 归第五态、启动器决定复不复跑。
     * 只抄正则不从 `base-check` import（它是 ESM 且带 CLI 入口，钩子不该背整条依赖链）；同源的代价就是这条断言。
     * 读落点是 `base-check/verdict.mjs`：判决层随 R5 拆分搬过去（主文件 1382→648 行），只读主文件会提取落空 ⇒
     * `theirs` 是空数组 ⇒ 断言静默空转。 */
    /* 读的落点跟着**职责**走：指纹清单随 R5 拆分搬进了
     * `scripts/affected-tests/affected-launch-load-retry.mjs`（`run-affected-tests.mjs` 越过 900 行硬闸，
     * 按「负载归因 vs 起进程」切开）。留在老地方读 ⇒ `pick` 落空 ⇒ 下面那条
     * `mine.length > 0` 当场红 —— 这条断言的意义正在这里，别为了它把清单抄回来。 */
    const launcherLayer = readFileSync(
      "scripts/affected-tests/affected-launch-load-retry.mjs",
      "utf8",
    );
    const baseCheck = readFileSync("scripts/base-check/verdict.mjs", "utf8");
    const pick = (text: string): Array<string> => {
      const block = /const TIMEOUT_SIGNATURES = \[(?<body>[\s\S]*?)\n\];/.exec(text);
      return (block?.groups?.body ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("/"))
        .map((line) => line.replace(/,$/, ""));
    };
    const mine = pick(launcherLayer);
    const theirs = pick(baseCheck);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine).toEqual(theirs);
  });

  it("复跑只能更隔离：串行旗标在场，且没有任何抬预算的形态", () => {
    expect(src).toContain('"--no-file-parallelism"');
    // 抬预算那一侧的反向判据（这一档的主要敌人，见 §11.13 / §13.6.4）。
    expect(src).not.toMatch(/testTimeout\s*[:=]\s*\d/);
    expect(src).not.toMatch(/hookTimeout\s*[:=]\s*\d/);
    /* 判「传给 vitest 的实参里并发只许一处」：取数单位是**调用点**（`spawn(entry, [ … ])` 的实参），不是「某行同时含
     * `spawn(` 与 `--maxWorkers=`」—— 折行后那形读出 0 处，而语义没变。注释/文件头与 `resolveMaxWorkers` 的 `note`
     * 日志话术不算并发旋钮，把它算进来会让「谁在提示语里提并发谁就红」。全文件仍只有一处实参带并发旋钮。 */
    /* 提取形态跟**调用形状**走：oxfmt 在实参变长时折行；2026-10-30 起第一遍多一个第三参数 `timeout`（PR 2760
     * 现场：无上界那一遍被平台掐断、零读数）。所以认「`spawn(` 之后到第一个 `]`」，两端放宽任意空白 —— 写死
     * `entry, [` 紧邻或 `] )` 在改动里会静默匹配不到，由下面 `toBeGreaterThanOrEqual(2)` 当场红兜住。 */
    const spawnSites = [...src.matchAll(/spawn\([\s\S]*?entry,\s*\[(?<args>[\s\S]*?)\]/g)].map(
      (m) => m.groups?.args ?? "",
    );
    expect(
      spawnSites.length,
      "起 vitest 的调用点取不到两处 —— 提取落空会让下面每一条都对着空数组比",
    ).toBeGreaterThanOrEqual(2);
    const workerSites = spawnSites.filter((args) => args.includes("--maxWorkers="));
    expect(
      workerSites,
      `传进 vitest 的并发只该有一处（复跑必须更隔离，不许在这个方向上调）：${workerSites.join(" | ")}`,
    ).toHaveLength(1);
    // 接线到 `resolveMaxWorkers` 的解析结果（首跑的并发由它决定）。
    expect(workerSites[0]).toContain("${workers}");
    // 复跑那一次必须**不含**任何并发旗标（只加隔离，不给旋钮）。
    const retrySite = spawnSites.find((args) => args.includes("--no-file-parallelism"));
    expect(retrySite, "复跑那处实参还在吗？").toBeTruthy();
    expect(retrySite).not.toContain("--maxWorkers");
    /* 分文件读数**不许顶掉人类可读的输出**这件事不在这里判 —— 调用点这一段源码里
     * 只有 `...junitReportArgs(…)`，`--reporter=default` 那两个字面量在函数体里。
     * 判它的地方是下面「写的一侧与读的一侧必须是同一个布局」那一组（直接对函数返回值
     * 判），在这里判会变成「对着源码找一份不在这儿的东西」—— 恒假的那种判据。 */
    /* 读数文件名只许由 `junitReportArgs` 生成：两侧各写一份就会各漂一份，而漂开的形态
     * 是「永远读不到」，在这一格它等价于「这次没有读数」。 */
    for (const args of spawnSites) {
      expect(args).not.toMatch(/comfy-c-/);
    }
  });

  it("触发面：不带指纹时**先于复跑**返回（真断言红一次都不复跑）", () => {
    /* 判决（「这个红是什么形态」）跟着 `classifyFirstPass` 搬到了
     * `affected-launch-retry-verdict.mjs`（`runChunk` 撞 900 行硬闸那一刀），所以形状
     * 要**分两处**判：那一处判「指纹怎么读、三档怎么分」，这一处判「挡在复跑之前」。
     * 整条链的**行为**由下一节用注入的假 spawn 整个跑一遍（两向都断退出码）。 */
    const verdictSrc = readFileSync(
      path.join(ROOT, "scripts/affected-tests/affected-launch-retry-verdict.mjs"),
      "utf8",
    );
    const judge = /export function classifyFirstPass\([\s\S]*?\n\}/.exec(verdictSrc)?.[0];
    expect(judge, "classifyFirstPass 还在吗？").toBeTruthy();
    /* 指纹的取值面**只许**是失败段，不许回到整块输出（ISSUE 2601）：整块里住着
     * 全部用例的全部输出，那里按设计写着的 `Test timed out` 会替这一次的红签字。 */
    expect(judge, "指纹又在整块输出上判了？").not.toMatch(/isTimeoutShaped\(output\)/);
    expect(judge).toContain("failureSectionOf(output)");
    /* 装载失败那一档**必须**继续读整块：`AggregateError` 恰在失败明细之前那一段里。 */
    expect(judge).toContain("isLaunchFailureShaped(output)");

    const chunkFn = /export async function runChunk\([\s\S]*?\n\}/.exec(src)?.[0];
    expect(chunkFn, "runChunk 还在吗？").toBeTruthy();
    const guard = chunkFn?.indexOf("classifyFirstPass(res)") ?? -1;
    const retry = chunkFn?.indexOf(`"--no-file-parallelism"`) ?? -1;
    expect(guard).toBeGreaterThan(-1);
    expect(retry).toBeGreaterThan(-1);
    expect(guard, "指纹判断必须在复跑之前").toBeLessThan(retry);
    // 不带指纹那一支必须**返回非零**（不许静默继续）。
    const earlyReturn = /if \(firstPass\.kind === "red"\) \{[\s\S]*?return firstPass\.code;/.exec(
      chunkFn ?? "",
    );
    expect(earlyReturn, "不带指纹时应当直接阻断").toBeTruthy();
  });

  it("输出被抓在手里再原样回吐 —— 不抓就分不出「真断言红」与「机器太满」", () => {
    // 判决依赖输出内容，所以失败那一档不能再是 stdio:"inherit"。
    const spawnSrc = readFileSync(SPAWN_LAYER_PATH, "utf8");
    /* 签名带上第三个参数（`options`，2026-10-30 起第一遍那个 `timeout` 从这儿进）——
     * 匹配形态跟着签名走，别让它变成一条「改签名就静默失效」的判据。 */
    const spawn = /function spawnVitest\(entry, args, options[\s\S]*?\n\}/.exec(spawnSrc)?.[0];
    expect(spawn, "spawnVitest 还在吗？").toBeTruthy();
    expect(spawn).toContain('encoding: "utf8"');
    expect(spawn).toMatch(/process\.stdout\.write/);
    expect(spawn).toMatch(/process\.stderr\.write/);
    expect(spawn).not.toMatch(/stdio:\s*"inherit"/);
  });
});

/**
 * 指纹的取值面：只读失败段，不读整块输出（ISSUE 2599）。现场 build `cnb-u2e-1k619gnro`（PR 2598）：一块里 3 条
 * `Test timed out` 让整块进隔离复跑，复跑买不起 ⇒ 整块按未判定退 2，可那三份文件的结论第一遍就写在那儿了。
 * 本节钉取数面（判据没变：带指纹 ⇒ 隔离复跑；不带 ⇒ 真红阻断）。
 */
/**
 * 第 1 遍那个红的三档判决（`classifyFirstPass`）：装载失败 / 值得复跑 / 真断言红。
 * 这一层与第 2 遍的 `classifyRetry` 是同一件事的两个时机，「装载失败读整块、超时读失败段」那对不同源必须各判
 * 一次都站得住 —— 那是一处改坏、另一处仍绿最容易发生的地方。
 */
describe("受影响用例的启动器 —— 第 1 遍的三档判决", () => {
  const FAILED = "\nTest Files  1 failed | 1 passed (2)\n";
  const sectioned = (body: string) =>
    `噪声\nError: Test timed out in 30000ms.\n${FAILED}\n------- Failed Tests 1 -------\n\n FAIL  node  tests/a.test.ts > x\n${body}\n`;

  it("装载阶段就炸 ⇒ 退 2，且指向「修环境」而不是「查代码」", () => {
    const got = classifyFirstPass({
      status: 1,
      output:
        "AggregateError: Cannot find module 'better-sqlite3'\n" + "    at Module._resolveFilename",
    });
    expect(got.kind).toBe("launch-failed");
    expect(got.code).toBe(2);
    expect(got.note).toContain("pnpm install --frozen-lockfile");
    expect(got.note).toContain("一条断言都没红");
  });

  it("失败段带指纹 ⇒ 值得复跑（这一档不自己退码，交给判决链继续走）", () => {
    const got = classifyFirstPass({
      status: 1,
      output: sectioned("Error: Test timed out in 30000ms."),
    });
    expect(got.kind).toBe("timeout");
    expect(got.note).toContain("隔离复跑");
  });

  it("失败段不带指纹、整块里却有别人的超时文本 ⇒ **真红**（更严的一侧）", () => {
    const got = classifyFirstPass({
      status: 1,
      output: sectioned("AssertionError: expected 1 to be 2"),
    });
    expect(got.kind).toBe("red");
    expect(got.code).toBe(1);
  });

  it("被信号终止时退码不冒充成 0（那是「通过」）", () => {
    const got = classifyFirstPass({
      status: null,
      output: sectioned("AssertionError: boom"),
    });
    expect(got.kind).toBe("red");
    expect(got.code).toBe(1);
    expect(got.note).toContain("被信号终止");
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
void classifyRetry;
void mergePerFileReads;
void firstPassKilledReport;
void rerunReport;
void unverifiedReport;
void HOOK_PATH;
void FULL_RUN_PATH;
void captureStderr;
void syntheticFiles;
void cGroupBody;
