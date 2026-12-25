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

/* ── 判决粒度：第 2 遍那份红要**按文件**分开（ISSUE 2225）──────────────────────
 * 复跑面早按文件了，判决却停在块级：`isTimeoutShaped(retry.output)` 读整块输出，「A 超时 + B 真断言红」被读成
 * 「只是超时形态」⇒ 退 0 ⇒ `ci-affected-tests.mjs` 原样透传成平台 success —— B 那次真红没人看见。下面判的就是这一型：
 * **同块里有一份真红时退码不许是 0**；第一条是负控制（旧实现下会绿）。 */
describe("第 2 遍的判决按文件分开（超时不替同块里的真红挡箭）", () => {
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
  const TIMEOUT_BODY = "Error: Test timed out in 30000ms.";
  const ASSERT_BODY = "AssertionError: expected 3 to be 4";
  const TIMEOUT = { status: 1, output: TIMEOUT_BODY };
  const REAL_RED = { status: 1, output: ASSERT_BODY };
  const GREEN = { status: 0, output: "Test Files 1 passed" };
  const settledLow = () => Promise.resolve({ settled: true, load: 0.3, waitedMs: 900 });

  /** 带失败文本的 suite —— 分档靠的就是这段文本，空 body 等于「认不出自己」。 */
  const suiteWith = (name: string, failures: number, text: string) =>
    `<testsuite name="${name}" tests="1" failures="${failures}" errors="0" time="0.4">` +
    `<testcase name="t1"><failure message="boom">${text}</failure></testcase>` +
    `</testsuite>`;

  /** 某一遍的 junit 落到账本里该落的那个文件（布局由 `cFileXmlName` 那一侧拥有）。 */
  function writeXml(dir: string, attempt: number, body: string) {
    writeFileSync(
      cFileXmlName(dir, 0, attempt),
      `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests">${body}</testsuites>\n`,
    );
  }

  /** 第 1 遍的读数：`fails` 里点名的那些文件算失败（复跑面由它决定）。 */
  const firstFails = (...fails: Array<string>) =>
    CHUNK.map((f) => suiteWith(f, fails.includes(f) ? 1 : 0, fails.includes(f) ? "x" : "")).join(
      "",
    );

  /** 按次序回放结果的假 spawn，同时把每次的清单记下来（补跑发生过没有要看它）。 */
  function scripted(results: Array<{ output: string; status: number }>) {
    const lists: Array<Array<string>> = [];
    return {
      lists,
      spawn: (_entry: string, args: Array<string>) => {
        const at = Math.min(lists.length, results.length - 1);
        lists.push(args.filter((a) => String(a).endsWith(".test.ts")));
        return results[at]!;
      },
    };
  }

  it("负控制：一份超时 + 一份真断言红 ⇒ 退 1 并点名那一份（旧实现这里退 0）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      writeXml(
        dir,
        2,
        suiteWith("tests/a.test.ts", 1, TIMEOUT_BODY) +
          suiteWith("tests/b.test.ts", 1, ASSERT_BODY),
      );
      const { value: code, text } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => ({
            status: 1,
            output: `${TIMEOUT_BODY}\n${ASSERT_BODY}`,
          }),
          settle: settledLow,
        }),
      );
      expect(code, "真红被同块里的超时一起降级成「未校验」").toBe(1);
      expect(text).toContain("tests/b.test.ts");
      /* 那句「不是负载假红」必须落在点名之后，读的人才知道该查哪一份。 */
      expect(text).toContain("这不是负载假红");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("每份都只是超时 ⇒ 未校验放行，名单只有那两份（c 第一遍就绿，不在里面）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      writeXml(
        dir,
        2,
        suiteWith("tests/a.test.ts", 1, TIMEOUT_BODY) +
          suiteWith("tests/b.test.ts", 1, "Timeout waiting for worker to respond"),
      );
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => TIMEOUT,
          settle: settledLow,
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      expect(unverified).toEqual([["tests/a.test.ts", "tests/b.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("第 2 遍的读数认不出自己 ⇒ 逐文件补跑；补跑是断言红就退 1", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts"));
      /* 没有第 2 遍的 junit（拿不到 / 形状不认识）⇒ 只能一份一次跑。 */
      const s = scripted([TIMEOUT, TIMEOUT, REAL_RED]);
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
        }),
      );
      expect(s.lists).toHaveLength(3);
      expect(s.lists[2]).toEqual(["tests/a.test.ts"]);
      expect(code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("补跑里自己通过的那一份，不许留在「未校验」名单里", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      const s = scripted([TIMEOUT, TIMEOUT, GREEN, TIMEOUT]);
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      /* a 补跑就绿了：它既不是超时也不是真红，点名它就是谎报覆盖面。 */
      expect(unverified).toEqual([["tests/b.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("认不出的份数超过补跑上限 ⇒ 退 2：不是绿也不是红，且不冒充「整块只是超时」", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    const nine = Array.from({ length: 9 }, (_unused, i) => `tests/n${i}.test.ts`);
    try {
      writeXml(dir, 1, nine.map((f) => suiteWith(f, 1, "x")).join(""));
      const s = scripted([TIMEOUT, TIMEOUT]);
      const { value: code, text } = await captureStderr(() =>
        runChunk(nine, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
        }),
      );
      expect(code).toBe(2);
      expect(text).toContain("分不出");
      /* 超过上限就停：不再花 9 次进程启动去换那份读数。 */
      expect(s.lists).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("分档的纯函数侧：三种结论互不合并，读不出来的那份归 unknown", () => {
    const read = [
      { name: "tests/a.test.ts", body: TIMEOUT_BODY },
      { name: "tests/b.test.ts", body: ASSERT_BODY },
    ];
    const both = classifyRetry({
      files: ["tests/a.test.ts", "tests/b.test.ts"],
      readSuites: read,
    });
    expect(both.kind).toBe("hard-fail");
    expect(both.hardFail).toEqual(["tests/b.test.ts"]);
    expect(
      classifyRetry({
        files: ["tests/a.test.ts", "tests/z.test.ts"],
        readSuites: read,
      }).kind,
    ).toBe("unattributed");
    /* 补跑之后：unknown 被并掉，而补跑绿的那份进 green、不进任何红 / 超时档。 */
    const merged = mergePerFileReads(
      classifyRetry({
        files: ["tests/a.test.ts", "tests/z.test.ts"],
        readSuites: read,
      }),
      [{ file: "tests/z.test.ts", status: 0, output: "" }],
    );
    expect(merged.kind).toBe("unverified");
    expect(merged.green).toEqual(["tests/z.test.ts"]);
    expect(merged.unknown).toEqual([]);
  });

  it("junit 里失败文本读得出来源（形状假设钉住：每个文件一个 testsuite）", () => {
    const suites = failingSuiteTextsFromJunit(
      `<testsuites name="vitest tests">${suiteWith(
        "tests/a.test.ts",
        1,
        ASSERT_BODY,
      )}${suiteWith("tests/c.test.ts", 0, "")}</testsuites>`,
    );
    expect(suites.map((s: { name: string }) => s.name)).toEqual(["tests/a.test.ts"]);
    expect(suites[0]!.body).toContain("AssertionError");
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
void wallClockBudget;
void wallClockSkipReport;
void junitReportArgs;
void writeFilesManifest;
void retryScope;
void classifyFirstPass;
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
