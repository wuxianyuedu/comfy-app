// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：逐份用时读数、墙钟判点。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTimeoutShaped } from "../../scripts/affected-tests/affected-launch-load-retry.mjs";
import { collectFileTimings } from "../../scripts/affected-tests/run-affected-tests.mjs";
import {
  fileTimingReport,
  SLOWEST_MS,
  SLOWEST_SHOWN,
  TIMED_SHOWN,
} from "../../scripts/affected-tests/affected-launch-file-timing-report.mjs";
import {
  affordablePerFileCount,
  budgetAllows,
  estimateSerialRerunMs,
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
} from "../../scripts/affected-tests/affected-launch-wallclock.mjs";
import { LAUNCHER_PATH } from "../helpers/affected-launch-fixtures";

describe("逐份用时：读数怎么排成给人那一段（那次改动）", () => {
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
      const text = fileTimingReport(FILES, {
        quiet: true,
        ...(read === undefined ? {} : { read }),
      });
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
     * 取数对象是 `segFiles`（那次改动 起：段开关下它是本段实际送进 vitest 的那份）。
     * 窗口 800：flush 开头还插着耗时台账那格（那次改动 的 ③），但 fileTimingReport 仍在本函数体内。 */
    expect(launcher).toMatch(/const flush = \(\) => \{[\s\S]{0,800}fileTimingReport\(segFiles/);
    expect(launcher).toMatch(/collectFileTimings\(\{ dir: junitDir \}\)/);
    /* 没有落点 ⇒ 空读数（「读不到」），不是「每份 0ms」。 */
    expect(launcher).toMatch(/junitDir \? collectFileTimings/);
  });
});

/**
 * 墙钟判点自己那一份（纯函数层，那次改动）：这些不进上面的判决链用例，因为那几条测「接没接上」（起不起
 * 第二遍、退码哪一档、名单点谁），而这里测「界划在哪一侧」—— 全是算术，注入 `startMs`/`nowMs` 就能确定。
 */
describe("墙钟判点：界划在哪一侧（那次改动）", () => {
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
    /* 现场（那次改动）：`budgetAllows` 只答「买得起几份」，而调用点拿它去切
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

/* 第一遍自己的上界（2026-10-30 的现场，那次改动）：上面那组判点都默认「第一遍总会跑完」，而
 * `cnb-l0u-1k66agmv9` 证伪了它 —— 808 份 / 并发 1 吃了 54 分钟被平台掐断，`STAGE_WALL_CLOCK_MS`（25 分钟）一次没生效
 * （判点在那之后）；最坏一屏**一条用例名都没有**。所以钉的是「装不下的那一遍要当场说出来、且仍按未判定收」。 */
