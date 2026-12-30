// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：并发兜底、显式全量档、组 C 分文件读数。
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { wideFallbackNote } from "../../scripts/affected-tests/affected-tests.mjs";
import {
  collectFileTimings,
  resolveMaxWorkers,
  runChunk,
} from "../../scripts/affected-tests/run-affected-tests.mjs";
import {
  junitReportArgs,
  writeFilesManifest,
} from "../../scripts/affected-tests/affected-launch-junit-io.mjs";
import { rerunReport } from "../../scripts/affected-tests/affected-launch-rerun-report.mjs";
import { stripComments } from "../helpers/strip-comments";
import {
  ROOT,
  HOOK_PATH,
  LAUNCHER_PATH,
  SPAWN_LAYER_PATH,
  FULL_RUN_PATH,
  readLauncherSource,
  captureStderr,
  cGroupBody,
} from "../helpers/affected-launch-fixtures";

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
     * —— 那正是 那次改动 的假绿在账本上的形状。 */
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
    expect(early?.groups?.["body"]).toContain("flush()");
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

  it("兜底漏传就当**没跑起来** —— 不许静默退回某个数字（那次改动 收口的那一族）", () => {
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
       第二件同理：核数只在 `ci-load.mjs` 读，调用点把结果传进来（那次改动）。 */
    const src = readFileSync(LAUNCHER_PATH, "utf8");
    /* 本地默认并发收敛那一档：兜底取的是 `resolveAffectedWorkers()` 的结论
     * （它内部走 `resolveCiWorkers()`，本地默认收敛到 1），不再是裸的 `resolveCiWorkers().workers`。 */
    expect(src).toMatch(
      /resolveLaunchWorkers\(\s*\n?\s*process\.env(?:\.COMFY_PRECOMMIT_MAX_WORKERS|\["COMFY_PRECOMMIT_MAX_WORKERS"\]),\s*\n?\s*process\.env,/,
    );
    expect(src).toContain("resolveLaunchWorkers");
    // 函数体里不许再出现 process.env，也不许自己 import 核数（那会让它不再纯）。
    // 函数体读的是它**现在**住的那一份（合并 master 之后随「起进程」那一层出列）。
    const body = /export function resolveMaxWorkers\((?<body>[\s\S]*?)\n\}/.exec(
      readFileSync(SPAWN_LAYER_PATH, "utf8"),
    );
    expect(body, "解不出 resolveMaxWorkers 的函数体").not.toBeNull();
    expect(body?.groups?.["body"]).not.toContain("process.env");
    expect(body?.groups?.["body"]).not.toContain("availableParallelism");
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
     * （那次改动），所以两条都吃剥过注释的文本；落空要判，不判就等于没判。 */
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
   * 假绿）。见 那次改动。 */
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
    /* `exclude` 是同一个 `runChunk` 的第二个入参（停用台账，那次改动）—— 它也落在
       这一行里，同样不改判决链。 */
    /* 这一档的正文住在 `FULL_RUN_PATH`（那次改动 起）—— 按真实落点读：搬走了与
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
    const { planRun } = await import("../../scripts/affected-tests/full-suite-run.mjs");
    const plan = planRun();
    expect(
      plan.args.slice(0, 2),
      "全量那一档的记账通道必须挂在 `pnpm run test:coverage` 上，而不是随便一个 vitest 跑法",
    ).toEqual(["run", "test:coverage"]);
  });
});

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
     * 而那正是 102400 字节日志预算要压掉的那一屏（那次改动 的连带缺陷）。 */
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
