// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：墙钟上界与「第一遍开不开得起」。
import { describe, expect, it } from "vitest";
import {
  firstPassLimit,
  fmtMinutes,
  gateFirstPassByWallClock,
  PLATFORM_STAGE_KILL_MS,
  STAGE_WALL_CLOCK_MS,
} from "../../scripts/affected-tests/affected-launch-wallclock.mjs";
import { firstPassKilledReport } from "../../scripts/affected-tests/affected-launch-rerun-report.mjs";
import { stripComments } from "../helpers/strip-comments";
import { readLauncherSource } from "../helpers/affected-launch-fixtures";

describe("墙钟预算必须真的到得了第一遍（cnb-53r-1k6b6besn 的现场）", () => {
  /* 判「界到哪里去了」，不是「界取多大」：`cnb-53r-1k6b6besn` 那格预算变量老实打出了「剩余预算 25 分钟」，而第一遍
   * 跑在 9 分钟后被整块吞掉、没有任何用例名，也没有 `第 1 遍没跑完` —— 根因是**那份界没传到 spawn 上**（界在、读数在，
   * 掐断只能等平台）。判据取**调用点**，所以不随 `main()` 写法漂：`stageBudget` 必须出现在 `runChunk(...)` 实参里、
   * 且在第一块之前声明（字符串查找量级，本档是提交门槛、代价不能是起 vitest）。 */
  const src = stripComments(readLauncherSource(), { trailing: true });

  it("`stageBudget` 交给了 `runChunk`（第一遍的 `timeout` 只从它来）", () => {
    /* 针尖按**拼接**构造 —— 同下面那条「不许出现没接住 stderr 的调用点」：整段写成字面量
     * 会命中那条判据（它判的是本文件里没有漏接 stderr 的调用点），而恒红的判据比没有更坏。 */
    // 仍按拼接构造：直接写出完整调用点会命中「本文件不许出现没接住 stderr 的调用点」那条判据
    const chunkSuffix = "Chunk";
    const call = new RegExp(
      `await\\s+run${chunkSuffix}\\(chunk\\.files, \\{(?<body>[\\s\\S]*?)\\}\\)`,
    ).exec(src);
    expect(call, "找不到 `runChunk(chunk.files, { … })` 那个调用点").not.toBeNull();
    expect(call?.groups?.["body"] ?? "").toMatch(/\bstageBudget\b/);
  });

  it("它在分块循环之前声明，且只声明一次", () => {
    const lines = src.split("\n");
    const decls = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^\s*const stageBudget = /.test(line));
    /* 两份声明就会有一份是死代码，而「读到哪一份」只能靠巧合。 */
    expect(decls, "`const stageBudget = …` 的声明数").toHaveLength(1);
    /* 位置判据：声明必须在 `for (const [index, chunk] of chunks.entries())` 之前 ——
     * 声明放到循环之后时，第一遍拿到的永远是「没有界」（那一跑就是这么被吞掉的）。 */
    const loop = lines.findIndex((line) =>
      line.includes("for (const [index, chunk] of chunks.entries())"),
    );
    expect(loop, "找不到分块循环").toBeGreaterThan(0);
    expect(decls[0]?.index ?? -1, "`stageBudget` 声明在分块循环之后").toBeLessThan(loop);
  });
});

describe("墙钟判点：第一遍自己开不开得起（那次改动 的现场）", () => {
  const MIN = 60_000;

  it("按「份数 × 单份实测单价」判，不是按一个份数常数判", () => {
    /* 常数界的形态在仓里已经有过一次教训（`DEFAULT_MAX_WORKERS = 4`）：它与「这台机此刻
     * 跑一份要多久」没有关系。这里喂同一条现场读数（808 份吃满 3240000ms ⇒ 单份约 4.0s），
     * 换预算看判决跟着变 —— 判的是这一次的事实，不是清单长度本身。 */
    const perFileMs = Math.round(PLATFORM_STAGE_KILL_MS / 808);
    const tight = gateFirstPassByWallClock({
      budget: { deadline: STAGE_WALL_CLOCK_MS, budgetMs: STAGE_WALL_CLOCK_MS },
      files: 808,
      perFileMs,
      nowMs: 0,
    });
    expect(tight.ok, "808 份在 25 分钟预算里合不进来").toBe(false);
    expect(tight.note).toContain("开不起");
    /* 同一份清单、宽得多的预算 ⇒ 放行（所以它不是「份数超了某个数就拦」）。 */
    expect(
      gateFirstPassByWallClock({
        budget: { deadline: 120 * MIN, budgetMs: 120 * MIN },
        files: 808,
        perFileMs,
        nowMs: 0,
      }).ok,
    ).toBe(true);
  });

  it("没有单价 / 没有份数 / 没有界 ⇒ 一个字都不说（「不知道」不构成阻断理由）", () => {
    const budget = { deadline: STAGE_WALL_CLOCK_MS, budgetMs: STAGE_WALL_CLOCK_MS };
    for (const input of [
      { budget, files: 808, perFileMs: 0, nowMs: 0 },
      { budget, files: 0, perFileMs: 1000, nowMs: 0 },
      { budget: null, files: 808, perFileMs: 1000, nowMs: 0 },
    ]) {
      const got = gateFirstPassByWallClock(input);
      expect(got.ok, JSON.stringify(input)).toBe(true);
      expect(got.note).toBe("");
    }
  });

  it("拦下来那句话要给两条下一动作，且不许把它说成「红」", () => {
    const got = gateFirstPassByWallClock({
      budget: { deadline: MIN, budgetMs: STAGE_WALL_CLOCK_MS },
      files: 100,
      perFileMs: 5000,
      nowMs: 0,
    });
    expect(got.ok).toBe(false);
    /* 退 2 是「没判」，不是「判出失败」—— 一句话读错就在这一格。 */
    expect(got.note).toContain("未判定");
    expect(got.note).toContain("退 2");
    expect(got.note).toContain("拆开");
    expect(got.note).toContain("--full");
  });
});

/* 第一遍的上界只有一个出处（build `cnb-pl9-1k6b45aqm`）：此前 `runChunk` 里算了两次 —— 一次喂 `spawnVitest`
 * 的 `timeout`（扣 30s 收尾余量），一次在掐断那屏念「剩余预算」却漏了扣减。于是掐在 24.5 分钟时日志念「剩余 25 分钟」：
 * 读的人拿到的数**比真实掐点还大**，而它恰是判「装不下 / 差一点」的唯一读数。这组钉的不是数值，是「念出来的数 =
 * 真正交给 vitest 的数」这条等式 —— 漂开时两边都编得过、跑得动，只有日志在说谎。 */
describe("第一遍的上界：算一次、念的就是那一个数", () => {
  const MIN = 60_000;
  const RESERVE = 30_000;

  it("上界 = 剩余 − 收尾余量（不是剩余本身）", () => {
    expect(firstPassLimit(25 * MIN)).toBe(25 * MIN - RESERVE);
    expect(firstPassLimit(60_000)).toBe(60_000 - RESERVE);
  });

  it("没设界 ⇒ null（不是 0：`timeout: 0` 在 spawnSync 里等于不设界，那正好把这一格唯一的上界拆掉）", () => {
    expect(firstPassLimit(null)).toBeNull();
    expect(firstPassLimit(undefined)).toBeNull();
  });

  it("剩余 ≤ 0 / 小于收尾余量 ⇒ 下界 1，不许落到 0 或负数", () => {
    expect(firstPassLimit(0)).toBe(1);
    expect(firstPassLimit(-5 * MIN)).toBe(1);
    expect(firstPassLimit(10_000)).toBe(1);
  });

  it("读数写法：没设界就说没设界，不许念成 0 分钟", () => {
    expect(fmtMinutes(null)).toContain("没设界");
    /* 24.5 分钟：掐断那一屏念的就是这个数（现场读数是 25，差的正是那 30s 余量）。 */
    expect(fmtMinutes(firstPassLimit(25 * MIN))).toBe("24.5 分钟");
    expect(fmtMinutes(MIN)).toBe("1.0 分钟");
  });
});

/* 掐断那一屏的三件事（`firstPassKilledReport`）：build `cnb-pl9-1k6b45aqm` 里 155 份被掐断，同一份清单本机 3.5
 * 分钟跑完 —— 缺的是那台机器的并发（`--maxWorkers=2`），不是清单长度；对着那种现场说「拆小」会让人拆一份根本不大
 * 的改动。所以这一组钉「两档下一动作都要在」＋「不许把调大墙钟预算当出口」。 */
describe("第一遍被掐断：那一屏必须说清上界、结论、两档下一动作", () => {
  const limitMs = firstPassLimit(25 * 60_000);
  const text = firstPassKilledReport({ files: 155, limitMs, fmtMinutes });

  it("上界念的是**这一遍真正拿到手**的那个数（不是「还剩多少」）", () => {
    expect(text).toContain(fmtMinutes(limitMs));
    expect(text).toContain("24.5 分钟");
    /* 不许把没扣收尾余量那个数念出来 —— 它比真实掐点还大。 */
    expect(text).not.toContain("25.0 分钟");
  });

  it("结论只能是「未判定」，不许读成红或绿", () => {
    expect(text).toContain("未判定");
    expect(text).toContain("退 2");
    expect(text).toContain("没有任何一条断言给出结论");
  });

  it("下一动作两档都在：清单太大 ⇒ 拆小；并发太低 ⇒ 那是机器的问题", () => {
    expect(text).toContain("§13.5.8.1");
    expect(text).toContain("--maxWorkers");
    expect(text).toContain("拆小买不到任何东西");
    expect(text).toContain("--full");
  });

  it("点明「调大墙钟预算」不是出口（那是资源旋钮，只把同一件事推给平台那一刀）", () => {
    expect(text).toContain("COMFY_AFFECTED_WALL_CLOCK_MS");
    expect(text).toContain("不许");
  });
});
