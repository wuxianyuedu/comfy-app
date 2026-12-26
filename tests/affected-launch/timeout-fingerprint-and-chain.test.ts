/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：超时指纹、等待负载回落、整条判决链。
import { describe, expect, it } from "vitest";
import {
  failureSectionOf,
  isTimeoutShaped,
  loadPerCore,
  remainingWaitMs,
  waitForLoadToSettle,
} from "../../scripts/affected-tests/affected-launch-load-retry.mjs";
import { runChunk } from "../../scripts/affected-tests/run-affected-tests.mjs";
import { unverifiedReport } from "../../scripts/affected-tests/affected-launch-rerun-report.mjs";
import { readLauncherSource, captureStderr } from "../helpers/affected-launch-fixtures";

describe("受影响用例的启动器 —— 超时指纹只读失败段（那次改动）", () => {
  /* 一段**形状**取自现场日志：装载 / 其它文件噪声 → 汇总行 → 失败明细。 */
  const withNoise = (failingBody: string) =>
    [
      "stderr | tests/other.test.ts > 某条用例",
      "Error: Test timed out in 30000ms.",
      "    at somewhere/else.ts:1:1",
      "",
      "Test Files  1 failed | 107 passed (108)",
      "     Tests  1 failed | 1853 passed (1857)",
      "",
      "------- Failed Tests 1 -------",
      "",
      " FAIL  node  tests/other.test.ts > 某条用例 > 子标题",
      failingBody,
      "------------------------[1/1]-",
      "",
    ].join("\n");

  it("失败段之前的超时文本不许替这一次的红签字", () => {
    const out = withNoise("AssertionError: expected 1 to be 2");
    /* 整块读 ⇒ 假阳性（这就是现场那个错误结论）。 */
    expect(isTimeoutShaped(out)).toBe(true);
    /* 失败段读 ⇒ 真断言红。 */
    expect(isTimeoutShaped(failureSectionOf(out))).toBe(false);
  });

  it("失败段**自己**是超时 ⇒ 照旧读成超时形态（这一档一个字没改）", () => {
    const out = withNoise("Error: Test timed out in 30000ms.");
    expect(isTimeoutShaped(failureSectionOf(out))).toBe(true);
  });

  it("认不出失败段时退回整块（宁可多复跑一次，也不把真超时读成断言红）", () => {
    const bare = "Test timed out in 30000ms.\nFATAL: 没有汇总行";
    expect(failureSectionOf(bare)).toBe(bare);
    expect(failureSectionOf("")).toBe("");
    expect(failureSectionOf(null)).toBe("");
  });

  it("失败段从行首那一行开始 —— 不许从词中间切开", () => {
    const out = withNoise("Error: boom");
    const section = failureSectionOf(out);
    expect(section.startsWith("------- Failed Tests")).toBe(true);
    expect(section).toContain("Error: boom");
    expect(section).not.toContain("tests/other.test.ts > 某条用例\n");
  });
});

/**
 * 「等负载回落」那一层（实测 load≈300 时连串行都会超时，所以复跑前先看余量）。钉三件：负载读数是**每核**口径
 * （阈值才立得住）、等待有界且不静默、等不到时不放行（`settled: false`，调用方按真红处置）。
 */
describe("受影响用例的启动器 —— 等待负载回落（有界、不静默、不放行）", () => {
  const cores = (n: number) => () => Array.from({ length: n }, () => ({}));

  it("负载是**每核**口径 —— 8 核 load=16 与 32 核 load=64 是同一件事", () => {
    expect(loadPerCore({ loadavg: () => [16, 0, 0], cpus: cores(8) })).toBe(2);
    expect(loadPerCore({ loadavg: () => [64, 0, 0], cpus: cores(32) })).toBe(2);
  });

  it("核数读不到时不除以 0（宁可高估负载也不低估）", () => {
    expect(loadPerCore({ loadavg: () => [3, 0, 0], cpus: cores(0) })).toBe(3);
  });

  it("负载已在阈值下 ⇒ 一点不等（否则每次超时都要先白等一轮）", async () => {
    let slept = 0;
    /* 这一层也会往 stderr 打「每核负载 … 等它回落再复跑」（每一跳一行），而这里的
     * 负载是**假探针**给的 —— 那几行进了报告，同样会被读成「这台机器现在很满」。 */
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        probe: { loadavg: () => [1, 0, 0], cpus: cores(8) },
        sleepFn: () => {
          slept += 1;
        },
      }),
    );
    expect(slept).toBe(0);
    expect(res).toMatchObject({ waitedMs: 0, settled: true });
  });

  it("负载高 ⇒ 等到回落（每一跳都重新读负载，不是盲等固定时长）", async () => {
    /* 读数序列 40 ⇒ 30 ⇒ 2（两跳）：断「读了几次、睡了几跳」，不是墙钟 —— 这一层判它在重新测量。
     * ⚠️ 必须先 await 完再断言：`waitForLoadToSettle` 同步跑到第一个 `await` 就交还控制权，边跑边断只看到
     * 第一跳（实测报「只睡了 1 次」而函数是对的）。 */
    const queue = [40, 30, 2];
    const reads: Array<number> = [];
    const sleeps: Array<number> = [];
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        probe: {
          loadavg: () => {
            const value = queue[Math.min(reads.length, queue.length - 1)] ?? 0;
            reads.push(value);
            return [value, 0, 0];
          },
          cpus: cores(8),
        },
        sleepFn: (ms) => {
          sleeps.push(ms);
        },
      }),
    );
    expect(sleeps).toHaveLength(2);
    expect(reads).toEqual([40, 30, 2]);
    expect(res).toMatchObject({ settled: true });
  });

  it("等不到 ⇒ `settled: false`（**只是优化没兑现**，不再是「按真红上报」）", async () => {
    let ticks = 0;
    const { value: res } = await captureStderr(() =>
      waitForLoadToSettle({
        budgetMs: 3,
        pollMs: 1,
        // 假时钟每跳推进 1ms ⇒ 必然越过 3ms 预算而负载一直很高。
        now: () => ticks,
        sleepFn: () => {
          ticks += 1;
        },
        probe: { loadavg: () => [80, 0, 0], cpus: cores(8) },
      }),
    );
    expect(res).toMatchObject({ settled: false });
  });

  it("启动器真的接了这一步（不是写了一把没人调用的等待）", () => {
    const code = readLauncherSource()
      .split("\n")
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
      .join("\n");
    // 默认档就是真等待 —— 注入只在用例里发生，生产路径必须接上；
    // 且预算由调用点给（多块共享一份 deadline，见下一条）。
    expect(code).toMatch(/const settle =\s*\n?\s*deps\.settle \?\?/);
    expect(code).toMatch(
      /waitForLoadToSettle\(\{ budgetMs: remainingWaitMs\(deps\.waitBudget\) \}\)/,
    );
    expect(code).toMatch(/const settled = await settle\(\);/);
  });

  /* 等待预算**不再逐块各给一份**（那次改动 的现场：8 块 × 5 分钟 ≈ 31 分钟）。
   * 这条钉的是「收成一份」这件事本身 —— 它此前没有任何判据。 */
  it("等待预算在块之间**共享一份**（不是 5 分钟 × 块数）", () => {
    const deadline = Date.now() + 60_000;
    const left = remainingWaitMs({ deadline });
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(60_000);
    // 过期即 0（不许回退成整份预算 —— 那正是「每块重新拿一份」的形态）。
    expect(remainingWaitMs({ deadline: Date.now() - 1 }), "过期后不许回退成整份 5 分钟").toBe(0);
    // 没有 deadline（单块调用 / 用例）时给整份：注入档不许被这条掏空。
    expect(remainingWaitMs(undefined)).toBeGreaterThan(60_000);
  });
});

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
   * 判决粒度换到文件之后（那次改动），「复跑最多一次」收窄成「整块只许跑两遍」（并行一遍 + 串行复跑一遍）：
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
    // 两次的清单必须是同一份（「重测」不是「换一批」）。只比**文件清单**：
    // `runChunk` 会按环境注入自己的开关（PR 档带 `--coverage` 等），那些不是清单的一部分。
    const rest = (second?.args ?? [])
      .slice((second?.args ?? []).indexOf("--no-file-parallelism") + 1)
      .filter((arg) => !arg.startsWith("--"));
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

  /* 这一格是本文件里最要紧的语义变更（那次改动）：**「拿不到测量」不等于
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
});

/**
 * 收尾那份「等待与复跑账」（钩子重构 3）：判「这次总共等了多久、放行的是第几遍、放行时是绿还是『未校验』」——
 * 人答不出这三问，就无法区分「负载假红」与「真回归」。账本实测 C 组中位 207s 对地板 141s，多出来的是等待 + 复跑，
 * 而钩子从没单独报过 ⇒ 看账的人只能把「慢」归给判据。
 */
