/** 「页面级运行时性能读数」的取数口径 ⇄ 判据（ISSUE #1781 的右半边 / 规范 §11.8）。口径里有两个
 * **静默失效**的位置，失效时断言照样绿：①忘了弃前 N 轮 —— 实测前两次导航偏高（首轮曾读到 140ms，
 * 比稳态 320ms 还小 ⇒ 判据永远绿）；②稳态段有 `null` 时跳过缺失项取 `min` —— 立案时的反直觉读数
 * （「反复导航 FCP 结构性缺失，min 看着特别稳」），等于把「读不到」读成「很快」。
 * 钉在这里而非 spec 里：口径是纯函数（毫秒级），进固定清单，而回潮形态正是有人动这个口径（不会带进 spec）。 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { BrowserContext } from "@playwright/test";
import { describe, expect, it } from "vitest";

import {
  collectSamples,
  DISCARD_ROUNDS,
  ROUNDS,
  steadyMin,
  summarize,
  TIMEOUT_RETRIES,
  type NavigationSample,
} from "../e2e/support/runtime-budget";

/** 造一批读数：前 `DISCARD_ROUNDS` 轮是斜坡（高），其后是稳态。 */
function samplesWith(
  warmup: number,
  steady: number,
  steadyCount = ROUNDS - DISCARD_ROUNDS,
): Array<number | null> {
  /* 斜坡若干轮 + 稳态若干轮；`null` 是「读不到」这一档的合法取值。 */
  return [
    ...Array.from({ length: DISCARD_ROUNDS }, () => warmup),
    ...Array.from({ length: steadyCount }, () => steady),
  ];
}

describe("运行时读数口径（steadyMin / 弃前 N 轮）", () => {
  it("弃掉前 N 轮的斜坡后取 min —— 不弃会把斜坡里的最小值当成稳态", () => {
    /* 实测形态：斜坡**不总是单调下降**（第 1 轮偶尔特别小）。
     * 这正是「不弃」最危险的一种 —— 它给出一个比稳态还小的读数。 */
    const ramp = [140, 480, 460, 450, 320, 325, 330];
    expect(steadyMin(ramp, 4), "弃前 4 轮 ⇒ 稳态 min").toBe(320);
    expect(
      steadyMin(ramp, 0),
      "不弃 ⇒ 140（比稳态还小 ⇒ 判据永远绿）—— 这条断言就是那个失效形态的锚点",
    ).toBe(140);
  });

  it("稳态段就是 min 的含义：取的是最快的一次，不是平均", () => {
    const s = samplesWith(900, 320).map((v, i) =>
      // 稳态段末尾插一个大值，证明它不影响 min
      i === ROUNDS - 1 ? 9999 : v,
    );
    expect(steadyMin(s)).toBe(320);
  });

  it("样本数不足（稳态段为空）⇒ 判不了，返回 null", () => {
    expect(steadyMin([900, 900], DISCARD_ROUNDS)).toBeNull();
    expect(steadyMin([900, 900], 4), "恰好等于弃的轮数也是空").toBeNull();
    expect(steadyMin([900, 900, 900, 900, 320], 4), "多一轮就判得了").toBe(320);
  });

  it("稳态段含 null（读不到）⇒ null，**不许**跳过缺失项取 min", () => {
    /* 这就是「同一 page 反复导航」那条路上发生的事（FCP 结构性缺失）。 */
    const withHole = [900, 900, 900, 900, 320, null, 330];
    expect(
      steadyMin(withHole, 4),
      "跳过 null 取 min 会把「读不到」读成「很快」（实测形态）",
    ).toBeNull();
    /* ⚠️ 斜坡段里的 null **不**影响结论：那几轮本来就要弃掉。 */
    expect(steadyMin([null, null, null, null, 320, 330], 4)).toBe(320);
  });

  it("NaN（页面没给出读数）同样按「判不了」处理，不是按 0", () => {
    expect(steadyMin([900, 900, 900, 900, Number.NaN, 330], 4)).toBeNull();
  });

  it("summarize 两档各自弃前 N 轮，且形状与 spec 读的两栏一致", () => {
    const samples: Array<NavigationSample> = Array.from({ length: ROUNDS }, (_, i) => ({
      // 斜坡段故意让 load 也不单调
      loadEventEnd: i < DISCARD_ROUNDS ? 900 : 320,
      firstContentfulPaint: i < DISCARD_ROUNDS ? 700 : 250,
    }));
    expect(summarize(samples)).toEqual({
      loadEventEnd: 320,
      firstContentfulPaint: 250,
    });
  });

  it("口径的形状常量：ROUNDS > DISCARD_ROUNDS，且稳态段不止一两轮", () => {
    /* 不写死 12/4（那两个数会随实测变）—— 判的是**关系**：
     * 弃的轮数必须严格小于总轮数（否则稳态段恒空、判据恒 null ⇒ 恒「读不到」），
     * 且至少留 4 轮稳态（1~2 轮的 min 没有抗噪能力）。 */
    expect(DISCARD_ROUNDS).toBeLessThan(ROUNDS);
    expect(ROUNDS - DISCARD_ROUNDS).toBeGreaterThanOrEqual(4);
  });
});

/**
 * 单轮**超时**的处置（ISSUE #6409）：现场是「同跑 5 份判红、隔离复跑必绿」，红的位置在
 * `collectSamples` 的采样阶段而不是断言阈值 —— 同伴抢核 / 抢编译队列让某一轮 `goto` 撞上
 * `navigationTimeout`，于是一整条采集抛了。`Test timed out` 形态归负载（§11.13 同一条取向），
 * 处置是**重测那一轮**而不是抬预算；别的异常照旧抛（吞掉等于把「判据自己坏了」写成「读数正常」）。
 *
 * 用一个假的 `BrowserContext` 喂它：真起浏览器就变成 e2e 了，而这里判的是「异常怎么处置」。
 */
describe("单轮超时的处置：重测那一轮，别的异常照旧抛（ISSUE #6409）", () => {
  /** Playwright 的 goto 超时就长这样（`name` 是 `TimeoutError`）。 */
  function timeoutError(): Error {
    const err = new Error("page.goto: Timeout 30000ms exceeded.");
    err.name = "TimeoutError";
    return err;
  }

  /**
   * 一次导航的应答：抛一个异常，或给出读数（`null` = 读不到）。
   * 序列**按实际发生的导航**推进（含重测那一次）—— 再按「第几轮」索引就会把重测那次算成下一轮，
   * 判出来的东西就不是这条用例要判的了。
   */
  type Nav = { fail: Error } | { load: number | null };

  /** 造一串导航：`rounds` 里每一项是该轮**第一次**导航的应答，重测一律给 `steady` 读数。 */
  function plan(rounds: Array<Nav | null>, steady: number): Array<Nav> {
    const navs: Array<Nav> = [];
    for (let i = 0; i < ROUNDS; i++) {
      const first: Nav = rounds[i] ?? { load: 900 - i };
      navs.push(first);
      /* 后面若还有重测（`fail` 那一条之外），给稳态读数 —— 判「重测成功」的那一条。 */
      if ("fail" in first) {
        navs.push({ load: steady });
      }
    }
    return navs;
  }

  /** 一个只会 `newPage()` / `goto()` / `close()` 的假上下文：每次 `goto` 消费 `navs` 的下一项。 */
  function fakeContext(navs: Array<Nav>) {
    /** 打开过的 page 数（= 导航次数）。 */
    let opened = 0;
    let cursor = 0;
    const context = {
      newPage: () => {
        opened += 1;
        const index = cursor;
        cursor += 1;
        /* 序列用尽后一直停在最后一格（那批用例只需「总有一个应答」）。 */
        const step: Nav = navs[Math.min(index, navs.length - 1)] ?? { load: null };
        return Promise.resolve({
          /* 假 page 没有资源要收 —— 真 page 的 `close()` 在 `collectSamples` 的 `finally` 里，
           * 这条用例判的是「异常怎么处置」，不是关闭语义。三个方法都只给「可 await 的壳」：
           * 写成 `async` 而体内无 await 会撞 `require-await`，空函数体再撞 `no-empty-function`。 */
          close: () => Promise.resolve(),
          goto: () => ("fail" in step ? Promise.reject(step.fail) : Promise.resolve()),
          /* 假 `evaluate` 同样只要一个可 await 的读数壳。 */
          evaluate: () =>
            Promise.resolve(
              "load" in step && step.load !== null
                ? { loadEventEnd: step.load, firstContentfulPaint: 250 }
                : { loadEventEnd: null, firstContentfulPaint: null },
            ),
        });
      },
    };
    /**
     * 假壳只实现 `collectSamples` 用到的那三个方法（`newPage` / `page.goto` / `page.evaluate`
     * 与 `page.close`），签名与 `BrowserContext` 上同名方法一致。真 `BrowserContext` 另有 40 多个
     * 成员，这里刻意不给，所以断言写成 `unknown` 中转 —— 那是**结构化收窄**，不是「类型对不上」。
     */
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 假壳按结构收窄到 BrowserContext 的三个方法，签名逐个对得上
    return { context: context as unknown as BrowserContext, openedCount: () => opened };
  }

  it("一轮超时 ⇒ 只重测那一轮，读数落在原有轮次上（不占轮次、不丢样本）", async () => {
    const rounds: Array<Nav | null> = Array.from({ length: ROUNDS }, () => null);
    rounds[2] = { fail: timeoutError() };
    const { context, openedCount } = fakeContext(plan(rounds, 900 - 2));
    const samples = await collectSamples(context, "/workspace");
    /* 样本数一条不少 —— 这一格只接「这一轮没测成」，不接「这一轮作废」（作废会让 `弃前 4 轮` 少一轮稳态）。 */
    expect(samples).toHaveLength(ROUNDS);
    /* 多开了一个 page（那一次重测），其余每轮各一个。 */
    expect(openedCount()).toBe(ROUNDS + 1);
    /* 重测落在**原来那一轮**的位置上，不是追加到末尾（追加会让 `弃前 4 轮` 把斜坡重排）。 */
    expect(samples[2]?.loadEventEnd).toBe(900 - 2);
    /* 其余轮次按原样留在原位置 —— 位置错位会让这份读数的斜坡长度静默改变。 */
    expect(samples[0]?.loadEventEnd).toBe(900);
    expect(samples[ROUNDS - 1]?.loadEventEnd).toBe(900 - (ROUNDS - 1));
  });

  it("别的异常（不是超时）照旧抛 —— 取数口径坏了不许被吞成「读数正常」", async () => {
    const boom = new Error("page.evaluate: Execution context was destroyed");
    const { context } = fakeContext([{ fail: boom }]);
    await expect(collectSamples(context, "/workspace")).rejects.toThrow(/Execution context/);
  });

  it("连续超时用完重测上限 ⇒ 抛，并且话术说的是「这一轮测不成」而不是「首屏超预算」", async () => {
    /* 上限用完还在超时：这台机在这段时间里连一次导航都完成不了，那是负载／环境的事实。
     * 话术必须与「超出预算」分开 —— 混起来就是把真因藏进性能红里（本 ISSUE 的现场形态）。 */
    const navs: Array<Nav> = Array.from({ length: TIMEOUT_RETRIES + 1 }, () => ({
      fail: timeoutError(),
    }));
    const { context, openedCount } = fakeContext(navs);
    await expect(collectSamples(context, "/workspace")).rejects.toThrow(/连一次导航都完成不了/);
    /* 那几轮只试了「首次 + 重测上限」次就放弃 —— 不会把余下的轮次都耗在这上面。 */
    expect(openedCount()).toBe(TIMEOUT_RETRIES + 1);
  });
});

/**
 * `loadEventEnd` 只在生产构建档判（ISSUE #6409 的第二条根因）。
 *
 * 基线是在 `start`（首屏零编译）档量的，而 `dev` 档的 `loadEventEnd` 会吃进 Turbopack 按需编译 ——
 * 同跑实测 696.6 / 822.9 / 1010.2ms 三跑全在 2× 之外，隔离跑同一份却绿。这条判据钉两件：
 * ① 分档存在且**分对了**（`start` 判、`dev` 不判）；② `dev` 那一侧**念出来**而不是静默跳过
 *    （降档永远要被读出来，§13.5.25）。
 *
 * 它跑在源码文本上（spec 由 Playwright 加载、不在 vitest 的模块图上），所以判的是那句判据的
 * **形状**：两个分支都得在，且 `dev` 那支必须留一条可读的注解。
 */
describe("`loadEventEnd` 只在生产构建档判，且降档要念出来（ISSUE #6409）", () => {
  const specSrc = readFileSync(join(process.cwd(), "e2e/runtime-budget.spec.ts"), "utf8");

  it('`loadEventEnd` 的断言被 `SERVER_MODE === "start"` 收着（不是无档位地判）', () => {
    const assertAt = specSrc.search(/toBeLessThanOrEqual\(\s*loadBudget\s*\)/);
    expect(assertAt, "`loadEventEnd` 那条断言不见了").toBeGreaterThan(-1);
    const guardAt = specSrc.lastIndexOf('SERVER_MODE === "start"', assertAt);
    expect(
      guardAt,
      "`loadEventEnd` 的断言没有被档位收着 —— dev 档同跑会拿错基线判性能",
    ).toBeGreaterThan(-1);
    /* 收它的那个 `if` 必须在断言之前、且中间没有别的大括号把分支合上 —— 用距离做粗判：
     * 断言就写在这个 `if` 的块里（同一段源码里两处相邻）。 */
    expect(assertAt - guardAt).toBeLessThan(200);
  });

  it("`dev` 档降档要**念出来**：留一条带读数的注解，不许静默跳过", () => {
    const elseAt = specSrc.indexOf("} else {", specSrc.indexOf('SERVER_MODE === "start"'));
    expect(elseAt, "缺 else 分支 ⇒ 分档写成了单向的 `if`").toBeGreaterThan(-1);
    const branch = specSrc.slice(elseAt, elseAt + 900);
    expect(branch, "dev 档那一支没有留注解 ⇒ 降档会被读成「已通过」").toContain("annotations.push");
    expect(branch, "注解要带读数（detail），否则念了也不知道这一跑量到多少").toContain("detail");
  });

  it("FCP 那一档**照旧两档都判**（分档只针对 loadEventEnd，不是整条放行）", () => {
    /* prettier 会把长断言折成 `expect(...).toBeLessThanOrEqual(\n  fcpBudget,\n)`，
     * 所以定位的是**断言调用的开头**（`.toBeLessThanOrEqual(` 紧跟 fcpBudget 那一支），
     * 不按整行文本也不靠括号相邻。 */
    const fcpAt = specSrc.search(/toBeLessThanOrEqual\(\s*\n?\s*fcpBudget,/);
    const startGuardAt = specSrc.indexOf('SERVER_MODE === "start"');
    expect(fcpAt).toBeGreaterThan(-1);
    /* FCP 的断言必须在档位 `if` **之前**（无条件判）。 */
    expect(fcpAt, "FCP 也被收进档位分支了 —— 那等于 dev 档整条不判").toBeLessThan(startGuardAt);
  });
});

/**
 * 基线文件 ⇄ spec 里的阈值：**两处各写一份就会漂，而漂了不会红**（`check-bundle-budget` 落地时踩过）。
 * spec 跑在 Playwright 里、不在 vitest 的模块图上，读不到这个文件（e2e 侧没有 `node:fs` 的正当用法），
 * 所以「基线 ⇄ spec 常量」的缝必须有判据（否则 `--update` 只改基线、两边都不报错）；只核数字同源。
 */
describe("运行时预算基线文件 ⇄ spec 常量同源", () => {
  const REPO_ROOT = process.cwd();
  /** 基线文件的形状守卫：JSON.parse 的 any 不走 `as` 断言（B5 清账）。 */
  function isBaselineFile(value: unknown): value is {
    metric: {
      byPlatform?: Record<string, { firstContentfulPaint: number; loadEventEnd: number }>;
      discard: number;
      factor: number;
      firstContentfulPaint?: number;
      loadEventEnd?: number;
      rounds: number;
    };
  } {
    if (typeof value !== "object" || value === null || !("metric" in value)) {
      return false;
    }
    return typeof value.metric === "object" && value.metric !== null;
  }
  const baselineFile: unknown = JSON.parse(
    readFileSync(join(REPO_ROOT, "e2e/.runtime-budget-baseline.json"), "utf8"),
  );
  if (!isBaselineFile(baselineFile)) {
    throw new Error("运行时预算基线文件形状不对");
  }
  const baseline = baselineFile;
  const spec = readFileSync(join(REPO_ROOT, "e2e/runtime-budget.spec.ts"), "utf8");

  it("两个平台的基线与 spec 里写的逐字一致", () => {
    /* 按平台各自一份（2026-10-13，ISSUE #1834 收尾的 win32 读数）：两平台的
     * 稳态读数差 2.2×，共用一个数会让另一种宿主恒红或不设防。逐字同源这条
     * 判据因此要覆盖**两个平台**——只核一个等于放任另一个漂。 */
    const byPlatform = baseline.metric.byPlatform;
    expect(byPlatform, "基线里要有 byPlatform（按平台各自校准）").toBeDefined();
    /* SAFETY: 类型断言已复核 */
    for (const platform of ["posix", "win32"] as const) {
      const inBaseline = byPlatform?.[platform];
      expect(inBaseline, `基线里缺 ${platform} 档`).toBeDefined();
      /* SAFETY: 类型断言已复核 */
      for (const [label, re] of [
        ["loadEventEnd", new RegExp(`${platform}: \\{ loadEventEnd: (\\d+)`)],
        [
          "firstContentfulPaint",
          new RegExp(`loadEventEnd: ${inBaseline?.loadEventEnd}, firstContentfulPaint: (\\d+)`),
        ],
      ] as const) {
        const inSpec = Number(re.exec(spec)?.[1]);
        expect(
          inSpec,
          `spec 里 ${platform} 的 ${label}=${inSpec} 与基线文件的 ${inBaseline?.[label]} 不一致 —— ` +
            `改了一处没改另一处（两边都不会报错，读到的预算就与实测基线脱钩了）`,
        ).toBe(inBaseline?.[label]);
      }
    }
  });

  it("倍数两平台同一个数（spec 里只写一份）", () => {
    /* 倍数不按平台分档：相对灵敏度不该因宿主打折（各自的基线已经吃掉了机器差）。 */
    const inSpec = Number(/factor: (?<factor>\d+)/.exec(spec)?.groups?.["factor"]);
    expect(inSpec).toBe(baseline.metric.factor);
  });

  it("基线里的轮数与取数口径的常量一致（口径改了要同批改基线）", () => {
    expect(baseline.metric.rounds).toBe(ROUNDS);
    expect(baseline.metric.discard).toBe(DISCARD_ROUNDS);
  });

  it("两个平台的读数与倍数都是正数（JSON 里被写成 0 会让判据恒绿）", () => {
    /* SAFETY: 类型断言已复核 */
    for (const platform of ["posix", "win32"] as const) {
      const m = baseline.metric.byPlatform?.[platform];
      expect(m, `基线里缺 ${platform} 档`).toBeDefined();
      expect(m?.loadEventEnd).toBeGreaterThan(0);
      expect(m?.firstContentfulPaint).toBeGreaterThan(0);
    }
    expect(baseline.metric.factor).toBeGreaterThanOrEqual(1);
  });
});

/**
 * 现场编译档的并发（ISSUE #1834）—— **它改的是负载，不是任何判据的预算**。立案现场：
 * `node scripts/e2e/e2e-run.mjs` 在 win32 检出报 43 failed / 35 passed，33 条卡在 `Test timeout of
 * 60000ms`（dev 按需编译 + 8 worker，首帧导航吃满自测向预算）。取向是**降并发**而不是抬 `timeout`
 * （抬预算 = 拿预算换绿，§11.13），所以钉住的是：判据一个字没动，动的只有负载。 */
describe("e2e 的并发档：两档都收敛，且按现场核数（ISSUE #1834 / #1998）", () => {
  const configSrc = readFileSync(join(process.cwd(), "playwright.config.ts"), "utf8");

  /** e2e-run.mjs 无类型：出口按键做运行时守卫（B5 清账，不走 `as` 断言）。 */
  function hasServerModeReader(value: unknown): value is {
    resolveServerMode: (env: NodeJS.ProcessEnv) => {
      start: boolean;
      workers: number | null;
    };
  } {
    if (typeof value !== "object" || value === null || !("resolveServerMode" in value)) {
      return false;
    }
    return typeof value.resolveServerMode === "function";
  }

  /* 这两条断言语义是「核够 ⇒ 收敛到 COLD_COMPILE_WORKERS」，故核数必须显式注入（`CNB_CPUS`，与
   * 「核数是事实」那条同一个旋钮）：被判函数的契约是 `min(2, cpus-1)`，2 核宿主机按设计算出 1
   * （GitHub 镜像仓的 ubuntu-24.04 runner 正是 2 核，不是仓库能修的环境）。注入不改判据强度：
   * `toBe(2)` 一个字没动，小机器那档仍由下面那条钉 `toBe(1)`。 */
  it("现场编译（未给 PNPM_START / 非 CI）⇒ 收敛到 COLD_COMPILE_WORKERS", async () => {
    const { resolveE2eWorkers } = await import("../playwright.config");
    // 不是本仓默认的 8（`vitest.config.ts` 那一档），也不是「不设」—— 是那个显式的档。
    // 2 是 #1834 的 win32 实测档：4 仍有 3 条 goto 卡 60s，单 worker 独跑同屏 14.8s。
    expect(
      resolveE2eWorkers({ NODE_ENV: "test", CNB_CPUS: "16" } satisfies NodeJS.ProcessEnv),
    ).toBe(2);
  });

  it("已构建（CI 或 PNPM_START）⇒ 同样收敛（#1998：15 worker 跑成 36 分钟）", async () => {
    const { resolveE2eWorkers } = await import("../playwright.config");
    /* 这一格在 #1834 时是 `undefined`（「生产构建下并发不是自由度」），而实测把那条
     * 理由推翻了一半：并发不是**编译**的问题，是「这台机同时开几个浏览器 + 几个
     * worker」的问题。`cnb-m0t-1k54oljem`（PR #1998）：生产构建那一档没写这个键 ⇒
     * Playwright 按 `cpus - 1` 铺开 15 个 ⇒ `E2E 关键流程` 跑到 36 分钟被墙钟 kill。 */
    expect(
      resolveE2eWorkers({ NODE_ENV: "test", CI: "1", CNB_CPUS: "16" } satisfies NodeJS.ProcessEnv),
    ).toBe(2);
    expect(
      resolveE2eWorkers({
        NODE_ENV: "test",
        PNPM_START: "1",
        CNB_CPUS: "16",
      } satisfies NodeJS.ProcessEnv),
    ).toBe(2);
  });

  it("核数是事实：小机器上不开 2（`CNB_CPUS` 优先，读不到落本机）", async () => {
    const { resolveE2eWorkers, resolveLocalCpus } = await import("../playwright.config");
    const env = (cnbCpus: string): NodeJS.ProcessEnv => ({
      NODE_ENV: "test",
      CNB_CPUS: cnbCpus,
    });
    expect(resolveE2eWorkers(env("2"))).toBe(1); // cpus - 1 = 1
    expect(resolveE2eWorkers(env("1"))).toBe(1); // 单核不收敛成 0
    expect(resolveE2eWorkers(env("16"))).toBe(2); // 16 核算出 15，取上界 2
    /* 不合法值**不静默变成 0**（那会让 `min(2, cpus-1)` 退化成 1，看着像「小机器」）：
     * 往后落到本机读数，两条都拿不到才回 0（= 只用上界）。 */
    expect(resolveLocalCpus(env("abc"))).toBeGreaterThanOrEqual(1);
    expect(resolveE2eWorkers(env("abc"))).toBeGreaterThanOrEqual(1);
    expect(resolveE2eWorkers({ NODE_ENV: "test" } satisfies NodeJS.ProcessEnv, 0)).toBe(2);
  });

  it("跑法脚本的读数与配置不再分叉：两档都说清并发", async () => {
    /* 跑法脚本要在输出里说清「这一趟是哪一档、开几个并发」（否则 36 分钟这个读数
     * 读不出是哪种负载）—— 两边**刻意不互相 import**（`playwright.config.ts` 是
     * Playwright 的入口文件，拿它当纯函数库引进来会让跑法脚本依赖整个配置图的求值），
     * 所以这一条钉的是「同一个 webServer 档 + 两侧都报得出 worker 数」。 */
    const e2eRun: unknown = await import("../scripts/e2e/e2e-run.mjs");
    if (!hasServerModeReader(e2eRun)) {
      throw new Error("e2e-run.mjs 缺 resolveServerMode");
    }
    const local = e2eRun.resolveServerMode({ NODE_ENV: "test" } satisfies NodeJS.ProcessEnv);
    expect(local.start).toBe(false);
    expect(local.workers).toBe(2);
    for (const env of [
      { NODE_ENV: "test", CI: "1" },
      { NODE_ENV: "test", PNPM_START: "1" },
    ] satisfies Array<NodeJS.ProcessEnv>) {
      const viaRunner = e2eRun.resolveServerMode(env satisfies NodeJS.ProcessEnv);
      expect(viaRunner.start, "生产构建那一档").toBe(true);
      // `null` = 「Playwright 默认」—— 而 `CI` 档的默认正是本条要治的那一格。
      expect(
        viaRunner.workers,
        "生产构建那一档也必须说得出并发（它此前是 `Playwright 默认` = 15）",
      ).not.toBeNull();
    }
  });

  it("`COMFY_E2E_SERVER` 显式优先，且两份实现给同一个答案（认不出的值必须抛）", async () => {
    /* 立案（`cnb-ob4-1k5828a36`）：PR 撤掉 `生产构建` 后，`E2E 关键流程` 仍以 `CI ⇒ pnpm start` 起一台
     * **没有产物**的生产服务器 ⇒ `Could not find a production build` + `Timed out waiting 180000ms`。
     * 那句话把「是不是 CI」与「有没有产物」绑成一件，所以现由 stage 显式声明（`每日全量E2E` 写 `start`）。
     * 三份判据各有失效形态：①两份实现同答案（否则日志说 dev、跑的其实是 start，比没有更坏，§11.23）；
     * ②显式压过 `CI`；③认不出的值抛而不是回落（回落 = 拼错字母悄悄换档，两档负载形态完全不同）。 */
    const { resolveWebServerCommand, E2E_SERVER_COMMANDS } = await import("../playwright.config");
    const e2eRun: unknown = await import("../scripts/e2e/e2e-run.mjs");
    if (!hasServerModeReader(e2eRun)) {
      throw new Error("e2e-run.mjs 缺 resolveServerMode");
    }
    /* ② + ①：四组环境，两份实现逐组对账。 */
    for (const env of [
      { NODE_ENV: "test", COMFY_E2E_SERVER: "dev" },
      { NODE_ENV: "test", COMFY_E2E_SERVER: "start" },
      { NODE_ENV: "test", COMFY_E2E_SERVER: "dev", CI: "1", PNPM_START: "1" },
      { NODE_ENV: "test", CI: "1" },
      { NODE_ENV: "test", PNPM_START: "1" },
      { NODE_ENV: "test" },
    ] as Array<NodeJS.ProcessEnv>) {
      const command = resolveWebServerCommand(env);
      const mode = e2eRun.resolveServerMode(env);
      expect(command, JSON.stringify(env)).toBe(
        mode.start ? E2E_SERVER_COMMANDS.start : E2E_SERVER_COMMANDS.dev,
      );
    }
    /* 显式 `dev` 压过 `CI`：这正是「PR 那条没有产物」那一档的形状。 */
    expect(
      resolveWebServerCommand({
        NODE_ENV: "test",
        COMFY_E2E_SERVER: "dev",
        CI: "1",
      } satisfies NodeJS.ProcessEnv),
      "显式的 dev 没压过 CI —— 那这个旋钮等于没有，`CI ⇒ start` 那句旧推论还在管事",
    ).toBe("pnpm dev");
    /* ③：认不出的值两份都抛。 */
    /* 只认 `dev` / `start`（大小写不敏感：值是从 YAML 的 env 里来的，`Start` 认是**刻意的**，
     * 拼错单词才抛）。 */
    for (const bad of ["deev", "production", "star"]) {
      expect(
        () =>
          resolveWebServerCommand({
            NODE_ENV: "test",
            COMFY_E2E_SERVER: bad,
          } satisfies NodeJS.ProcessEnv),
        `配置那一份对 "${bad}" 回落了`,
      ).toThrow(/COMFY_E2E_SERVER/);
      expect(
        () =>
          e2eRun.resolveServerMode({
            NODE_ENV: "test",
            COMFY_E2E_SERVER: bad,
          } satisfies NodeJS.ProcessEnv),
        `跑法那一份对 "${bad}" 回落了`,
      ).toThrow(/COMFY_E2E_SERVER/);
    }
    /* 空串**不算**一个显式值：它落回旧规则。这一格管的是「两份实现对同一个输入的
     * 答案是不是同一句」—— 任一处把空串当成显式值去抛，配置那一份与跑法那一份就会
     * 一个抛、一个放行，而红出现在谁身上都不像配置问题。 */
    expect(
      resolveWebServerCommand({
        NODE_ENV: "test",
        COMFY_E2E_SERVER: "",
      } satisfies NodeJS.ProcessEnv),
    ).toBe("pnpm dev");
  });

  it("`timeout` 一个字节都没动 —— 降的是负载，不是预算", () => {
    /* 这条是整档的**红线**：如果有人把 `timeout: 60_000` 改成 120_000 来「修」这条红，
     * 那正是 §11.13 要拦的形态，而它在别处不会红。 */
    /* 认的是**顶层那个自测向预算**（`use` 之前那一条），不是写死的 `180_000` /
     * 那两条 webServer 等待窗口 —— 它们各有各的量级，不是这条红线管的东西。 */
    const topLevelTimeouts = [...configSrc.matchAll(/^ {2}timeout: (?<timeout>[\d_]+),$/gm)].map(
      (m) => m.groups?.["timeout"],
    );
    expect(topLevelTimeouts).toEqual(["60_000"]);
  });
});
