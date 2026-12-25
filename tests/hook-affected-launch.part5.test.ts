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
 * 收尾那份「等待与复跑账」（钩子重构 3）：判「这次总共等了多久、放行的是第几遍、放行时是绿还是『未校验』」——
 * 人答不出这三问，就无法区分「负载假红」与「真回归」。账本实测 C 组中位 207s 对地板 141s，多出来的是等待 + 复跑，
 * 而钩子从没单独报过 ⇒ 看账的人只能把「慢」归给判据。
 */
describe("受影响用例的启动器 —— 收尾的等待与复跑账", () => {
  const BUDGET = { budgetMs: 5 * 60_000 };

  it("一块都没复跑 ⇒ **空串**（绿的那一大半不该为这段账付输出）", () => {
    expect(
      rerunReport([{ outcome: "first-green" }, { outcome: "red-no-fingerprint" }], BUDGET),
    ).toBe("");
  });

  it("复跑过 ⇒ 报「累计/预算、第几遍、绿还是未校验」，且不许把放行写成通过", () => {
    const text = rerunReport(
      [
        { outcome: "first-green" },
        { outcome: "red-no-fingerprint" },
        { outcome: "rerun-green", waitedMs: 42_000, settled: true },
        { outcome: "rerun-unverified", waitedMs: 180_000, settled: false },
        { outcome: "rerun-unattributed", waitedMs: 60_000, settled: true },
      ],
      BUDGET,
    );
    expect(text).toContain("第 1 遍直接绿 1 块");
    expect(text).toContain("红而不带超时指纹（真红，一次都不复跑）1 块");
    expect(text).toContain("带指纹复跑 3 块");
    /* 预算报的是**整次提交一份**那个数（逐块计就是 5 分钟 × N，实测 8 块压到 31 分钟）。 */
    expect(text).toContain("等待累计 282.0s / 预算 300.0s（**整次提交一份**，不是每块一份）");
    expect(text).toContain("没等到回落 1 块");
    expect(text).toContain("**第 2 遍**的结果：负载假红放行 1 块");
    expect(text).toContain("**未校验**（每份都只是超时形态）1 块");
    /* 「未判定」必须有自己的一格：账上只列 0/1 两档时，退 2 那些块会读成「没发生过」
     * —— 那正是 ISSUE 2225 的假绿在账本上的形状。 */
    expect(text).toContain("**未判定**（有份拿不到自己的读数）1 块");
    expect(text).toContain("「放行」不等于「通过」");
    expect(text).toContain("连「每份都只是超时」都没确认到");
    expect(text).not.toMatch(/已通过|全部通过|测试通过/);
  });

  it("真红那一格在账里也是**阻断**，不许被前面两格的「放行」语气盖掉", () => {
    const text = rerunReport([{ outcome: "real-red", waitedMs: 5000, settled: true }], BUDGET);
    expect(text).toContain("真红 1 块");
    expect(text).toContain("等待累计 5.0s");
  });

  it("main 在**真红那条提前返回之前**也打这份账（否则被拦下的那次恰好没有账）", () => {
    /* 与上面 `scopeAdvice`「在起 vitest 之前打」是同一条教训：把账挂在正常收尾那一行，
     * 真红时 `return code` 会把它整段跳过 —— 而那一次正是最需要知道
     * 「等了多久、哪几块没被校验」的时候。实测形态：账上只有绿的记录，红的没有。 */
    const src = readFileSync(LAUNCHER_PATH, "utf8");
    expect(src).toContain("const flush = () =>");
    const early = /if \(code !== 0\) \{(?<body>[\s\S]*?)return code;/.exec(src);
    expect(early, "main 里那条提前返回的形状变了？").toBeTruthy();
    expect(early?.groups?.body).toContain("flush()");
    // 正常收尾那一侧也要打（两块都缺一段就退化成「只在红的时候有账」）。
    const tail = src.slice(src.lastIndexOf("flush();"));
    expect(tail).toContain("return 0;");
  });
});

describe("钩子档并发：兜底由调用点注入（唯一出处 ci-load），且有只调并发的显式覆盖口", () => {
  it("缺省 / 空串都落到**注入的那个兜底**，且不带任何提醒", () => {
    for (const raw of [undefined, "", "   "]) {
      expect(resolveMaxWorkers(raw, 3)).toEqual({ workers: 3, note: null });
    }
  });

  it("兜底漏传就当**没跑起来** —— 不许静默退回某个数字（ISSUE 2324 收口的那一族）", () => {
    /* 这里以前是一条 `DEFAULT_MAX_WORKERS = 4`：与 `vitest.config.ts` 的 8、`ci-load.mjs`
       的按核折算凑成同一句判断的三份副本，于是「单条链别占满整台机」那一档压住了平台
       两格、本地那一跳照旧铺开。默认值撤掉之后，漏传必须**响**。 */
    for (const bad of [undefined, null, 0, -1, 2.5, Number.NaN, "2"]) {
      expect(
        /* 故意喂非数（bad 的每个值都不是 number）——判的就是「兜底必须停手」。
           类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
        () => resolveMaxWorkers("2", bad as unknown as number),
        `兜底 ${String(bad)} 必须停手`,
      ).toThrow(/兜底/);
    }
  });

  it("env 与兜底都由调用点读入（纯函数既不碰 process.env，也不自己算核数）", () => {
    /* 这一格防的是「用例进程自己继承到的环境变量把默认档那一格污染掉」——
       解析器一旦自己兜底 `process.env`，本文件在 `COMFY_PRECOMMIT_MAX_WORKERS=2`
       下跑时「不给值＝走兜底」会假红，而那种失效长的样子是「判据真的坏了」。
       第二件同理：核数只在 `ci-load.mjs` 读，调用点把结果传进来（2324）。 */
    const src = readFileSync(LAUNCHER_PATH, "utf8");
    expect(src).toMatch(
      /resolveMaxWorkers\(\s*\n?\s*process\.env\.COMFY_PRECOMMIT_MAX_WORKERS,\s*\n?\s*resolveCiWorkers\(\)\.workers,/,
    );
    // 函数体里不许再出现 process.env，也不许自己 import 核数（那会让它不再纯）。
    // 函数体读的是它**现在**住的那一份（合并 master 之后随「起进程」那一层出列）。
    const body = /export function resolveMaxWorkers\((?<body>[\s\S]*?)\n\}/.exec(
      readFileSync(SPAWN_LAYER_PATH, "utf8"),
    );
    expect(body, "解不出 resolveMaxWorkers 的函数体").not.toBeNull();
    expect(body?.groups?.body).not.toContain("process.env");
    expect(body?.groups?.body).not.toContain("availableParallelism");
  });

  it("显式覆盖生效，且提醒里说清「只调并发」", () => {
    const r = resolveMaxWorkers("1", 2);
    expect(r.workers).toBe(1);
    expect(r.note).toContain("只调并发");
    // 覆盖成兜底值本身不提醒：说了等于没说。
    expect(resolveMaxWorkers("2", 2).note).toBeNull();
  });

  it("非法值按兜底办并提醒 —— 不许静默降级成 0（那会让 vitest 报错指不到真因）", () => {
    for (const raw of ["0", "-2", "abc", "2.5", "NaN"]) {
      const r = resolveMaxWorkers(raw, 2);
      expect(r.workers, `${raw} 应落回兜底`).toBe(2);
      expect(r.note, `${raw} 应有一条提醒`).toContain("不是 ≥1 的整数");
    }
  });

  it("覆盖值真的进了 vitest 的命令行（不是只解析不接线）", () => {
    /* 这一对是「正向钉接线 + 反向钉旧写法」。反向那条在原文上判会被一句注释假绿
     * （2660），所以两条都吃剥过注释的文本；落空要判，不判就等于没判。 */
    const src = stripComments(readLauncherSource(), { trailing: true });
    expect(src.length, "剥完注释不能是空文（否则反向断言恒过）").toBeGreaterThan(0);
    expect(src).toMatch(/--maxWorkers=\$\{workers\}/);
    expect(src).not.toMatch(/--maxWorkers=\$\{MAX_WORKERS\}/);
  });
});

/**
 * 第二条档位 `--full`（显式全量）：规范 §13.5.8 的重开条件 —— 命中公共地基时放弃收窄只跑固定清单，而这条兜底
 * 此前没有具名出口（wide 遇 `vitest.config.ts`/lockfile 改动只能跑 68 个、没人知道全量怎么跑）。与空清单守卫
 * 相反：`--full` 按名字要全量（不经暂存区解析、不拼位置参数），而意外空集仍阻断，两者绝不许在退出码上同形。
 */
describe("受影响用例的启动器 —— 显式全量档（--full）", () => {
  /* 整档反向断言（`--full` 不许去写全量新鲜度账那一条）剥注释判：那一族的字面量
   * 太容易出现在解释性注释里，原文上判会**两头都错**（注释里有 → 假红；被挪进注释 →
   * 假绿）。见 ISSUE 2660。 */
  const src = stripComments(readLauncherSource(), { trailing: true });
  expect(
    src.length,
    "剥完注释的启动器不能是空文 —— 这个 describe 里那条反向断言会恒过",
  ).toBeGreaterThan(0);

  it("`--full --dry-run` 走**另一条**分支：真跑一次，输出里没有增量清单的读数", () => {
    /* 按**行为**判，不按源码文本判：文本判据在 `const full = false && argv.includes("--full")`
       这种变异下照样绿（字符串还在），而那种变异恰恰就是「这一档被静音」。
       所以这里真起一次进程，两档各跑一遍，看输出形态。
       注意用 `--dry-run`：它既走完整条分支选择，又不真起 vitest。 */
    const full = spawnSync(process.execPath, [LAUNCHER_PATH, "--full", "--dry-run"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    expect(full.status, `${full.stdout ?? ""}${full.stderr ?? ""}`).toBe(0);
    expect(full.stderr).toContain("--full：按名字要全量");
    // 增量档那句「N 个用例 / M 次启动」在全量档里**不该出现** —— 出现了说明它先解析了清单。
    expect(full.stdout + full.stderr).not.toMatch(/个用例 \/ \d+ 次启动/);

    const inc = spawnSync(process.execPath, [LAUNCHER_PATH, "--dry-run"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    expect(inc.status, `${inc.stdout ?? ""}${inc.stderr ?? ""}`).toBe(0);
    expect(inc.stdout, "增量档应当给出清单与启动次数").toMatch(/个用例 \/ \d+ 次启动/);
    expect(inc.stderr, "两档的话术必须可分辨").not.toContain("--full：按名字要全量");
  });

  it("`--full` 复用同一条判决链（`runChunk([], …)`）—— 不另写一套跑法", () => {
    /* 空位置参数在这里是**明确意图**（vitest 自行收集全部），与「谁都没筛过」在代码上
       就是同一行 `runChunk([])`；这条断言把它钉成「有意的复用」而不是巧合。
       复用带来的是超时形态的负载自适应仍然在场 —— 全量档不该成为「机器太满」的结论出口。 */
    /* reporter 那一档（`quiet`）是**读数**上的选择，不是另写一套跑法：它跟着同一个
       `runChunk` 走 —— 所以这条形状判据把 `quiet` 也算进同一行里。 */
    /* `exclude` 是同一个 `runChunk` 的第二个入参（停用台账，ISSUE 2948）—— 它也落在
       这一行里，同样不改判决链。 */
    /* 这一档的正文住在 `FULL_RUN_PATH`（ISSUE 3030 起）—— 按真实落点读：搬走了与
     * 「还能用」在旧写法下长得一样，而那正是这条判据要拦的方向。 */
    expect(readFileSync(FULL_RUN_PATH, "utf8")).toMatch(
      /return await runChunk\(\[\], \{ entry, workers, quiet: \w+, exclude: \w+ \}\)/,
    );
  });

  it("意外空集仍阻断，且话术里指出 `--full` 是另一档（两者不许同形）", () => {
    const guard = /affected 解析没给出清单(?:[\s\S]*?)return 1;/.exec(src)?.[0];
    expect(guard, "解不出空清单守卫").toBeTruthy();
    expect(guard).toContain("--full");
    expect(guard, "空集必须仍然 return 1（不能因为 --full 存在就放行）").toContain("return 1;");
  });

  it("`--full` **不接进钩子**（钩子只有增量档）", () => {
    const hook = readFileSync(HOOK_PATH, "utf8");
    const body = cGroupBody(hook);
    expect(body).toContain("run-affected-tests.mjs");
    expect(body, "钩子里不许出现 --full：那会把每次提交变成整份套件的仪式").not.toContain("--full");
  });

  it("wide 话术指名的就是这条命令，且它真的存在于入口（不是写了一段跑不响的话）", () => {
    /* 两半一起钉才成立：前半是「话术里有这条出口」，后半是「那个出口在入口里认这个旗标」。
       只钉前半 = 守一句散文；只钉后半 = 守一个没人知道的开关。 */
    const note = wideFallbackNote("门槛自身", 20, 0);
    expect(note).toContain("scripts/affected-tests/run-affected-tests.mjs --full");
    expect(src, "入口不认 --full，话术就指到空气上").toContain('argv.includes("--full")');
  });

  it("`--full` **不是**全量那一档（它不带覆盖率门槛，也不记那份账）", async () => {
    /* 判「两条全量通道不许读成一件事」：让 `--full` 去写 `scripts/freshness/.full-suite-freshness.json`（或替掉
     * `full-suite-run.mjs`），那条账就变成「没跑过覆盖率门槛」的一次。差异是实的：`pnpm run test:coverage`
     * （= `full-suite-run.mjs`）= 全量 + `--coverage` thresholds（§11.7 门槛只在这档判）；`--full` = `runChunk([], …)`
     * → `vitest run`，**没有** `--coverage`。所以两侧都判：入口不记账 + 记账通道只挂 `test:coverage`。 */
    expect(src, "`--full` 去写全量新鲜度账 = 用一条不过覆盖率门槛的跑法冒充那一档").not.toMatch(
      /freshness|full-suite-run/,
    );

    /* 判**语义**不判行形状：拿 `planRun()` 真跑一次读它给出的参数，而不是在源码文本里
     * 找一句 `"run", "test:coverage"` —— 那个字面量会被 prettier 折行顶掉（本仓踩过第二次），
     * 而折行不改任何行为，红出来的是一条假红。 */
    const { planRun } = await import("../scripts/affected-tests/full-suite-run.mjs");
    const plan = planRun();
    expect(
      plan.args.slice(0, 2),
      "全量那一档的记账通道必须挂在 `pnpm run test:coverage` 上，而不是随便一个 vitest 跑法",
    ).toEqual(["run", "test:coverage"]);
  });
});
void mkdtempSync;
void rmSync;
void writeFileSync;
void tmpdir;
void afterEach;
void failureSectionOf;
void isLaunchFailureShaped;
void isTimeoutShaped;
void loadPerCore;
void remainingWaitMs;
void waitForLoadToSettle;
void collectFileTimings;
void planLaunches;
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
void classifyFirstPass;
void classifyRetry;
void mergePerFileReads;
void firstPassKilledReport;
void unverifiedReport;
void captureStderr;
void syntheticFiles;
