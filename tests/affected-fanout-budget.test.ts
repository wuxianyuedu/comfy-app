/**
 * 受影响面「扇出预算」的守卫与读数口径（规范 §11.31）。
 *
 * 两半各守一件事：
 *   ① **纯函数**（门槛 / 档位 / 双向对账）—— 喂夹具，钉住三条方向都拦得住；
 *   ② **真仓库守卫** —— 现算当前扇出 Top，热点必须逐条登记理由（新增热点不登记即红）。
 *      这一半进 `FIXED_STRUCTURAL_TESTS`：热点是「不在改动面上」的漂移面，只在碰到它时才跑
 *      等于它永远不被拦（同 `tests/conditional-skip-registry.test.ts` 那一族的理由）。
 *
 * 读数耗时约 1.2s（走既有图缓存）；不扫隐藏目录，故不需要 `@affected-source` 声明。
 */
import { describe, expect, it } from "vitest";

import {
  FANOUT_HOT_RATIO,
  FANOUT_MIN_REASON_CHARS,
  FANOUT_NEAR_ALL_RATIO,
  collectRepoFanout,
  fanoutLabel,
  fanoutLevel,
  fanoutProblems,
  hotspotFloor,
  nearAllFloor,
  pctOf,
  readHotspotLedger,
} from "../scripts/affected-tests/affected-fanout.mjs";

describe("扇出档位与门槛", () => {
  it("门槛随全量份数现算（不是写死的绝对数）", () => {
    expect(hotspotFloor(1984)).toBe(Math.ceil(1984 * FANOUT_HOT_RATIO));
    expect(nearAllFloor(1984)).toBe(Math.ceil(1984 * FANOUT_NEAR_ALL_RATIO));
    // 全量翻倍，门槛跟着翻（`ceil` 的取整差 ≤ 1）：写死绝对数的话这一条当场红。
    expect(Math.abs(hotspotFloor(3968) - hotspotFloor(1984) * 2)).toBeLessThanOrEqual(1);
    // 全量为 0 时门槛回落到 1，不产生「0 份也算热点」的荒谬结论。
    expect(hotspotFloor(0)).toBe(1);
  });

  it("三档：near-all / hot / ok，边界压线算进上一档", () => {
    const total = 300;
    expect(fanoutLevel(nearAllFloor(total), total)).toBe("near-all");
    expect(fanoutLevel(nearAllFloor(total) - 1, total)).toBe("hot");
    expect(fanoutLevel(hotspotFloor(total), total)).toBe("hot");
    expect(fanoutLevel(hotspotFloor(total) - 1, total)).toBe("ok");
    expect(fanoutLabel("near-all")).toBe("近全量");
    expect(fanoutLabel("hot")).toBe("热点");
    expect(fanoutLabel("ok")).toBe("");
  });

  it("占比写成一位小数的百分数", () => {
    expect(pctOf(0.5)).toBe("50.0%");
    expect(pctOf(1059 / 1984)).toBe("53.4%");
  });
});

describe("热点登记表的双向对账", () => {
  const total = 300;
  const floor = hotspotFloor(total);
  const hotRow = (file: string, affected = floor) => ({ file, affected, ratio: affected / total });

  it("现算上了热点线却没登记 ⇒ 点名", () => {
    const problems = fanoutProblems({
      rows: [hotRow("src/lib/hub.ts")],
      ledger: { hotspots: [] },
      totalTests: total,
    });
    expect(problems.join("\n")).toContain("src/lib/hub.ts");
    expect(problems.join("\n")).toContain("没登记");
  });

  it("登记了却已不到热点线 ⇒ 也点名（表记的是现在的热点，不是历史）", () => {
    const problems = fanoutProblems({
      rows: [hotRow("src/lib/hub.ts")],
      ledger: {
        hotspots: [
          { file: "src/lib/hub.ts", reason: "类型守卫唯一出口，收窄不动".padEnd(20, "。") },
          { file: "src/lib/closed.ts", reason: "这一份已经收窄下来了".padEnd(20, "。") },
        ],
      },
      totalTests: total,
    });
    expect(problems.join("\n")).toContain("src/lib/closed.ts");
    expect(problems.join("\n")).toContain("摘掉");
  });

  it("理由短到说不出处置 ⇒ 点名（不是有字段就放行）", () => {
    const problems = fanoutProblems({
      rows: [hotRow("src/lib/hub.ts")],
      ledger: { hotspots: [{ file: "src/lib/hub.ts", reason: "先记着" }] },
      totalTests: total,
    });
    expect(problems.join("\n")).toContain(String(FANOUT_MIN_REASON_CHARS));
  });

  it("登记齐、理由足 ⇒ 无问题（正向读数，也是它能拦住反例的对照）", () => {
    const problems = fanoutProblems({
      rows: [hotRow("src/lib/hub.ts")],
      ledger: {
        hotspots: [
          {
            file: "src/lib/hub.ts",
            reason: "公共守卫唯一出口，收窄不动；改动按近全量对待。".padEnd(24, "。"),
          },
        ],
      },
      totalTests: total,
    });
    expect(problems).toEqual([]);
  });

  it("登记表读不到（null）⇒ 现算热点每一条都点名，不冒充干净", () => {
    const problems = fanoutProblems({
      rows: [hotRow("src/lib/hub.ts")],
      ledger: null,
      totalTests: total,
    });
    expect(problems).toHaveLength(1);
  });
});

describe("真仓库：扇出热点必须逐条登记理由", () => {
  it("现算热点 ⇄ .affected-fanout-hotspots.json 双向对得上", () => {
    const fanout = collectRepoFanout();
    expect(fanout, "跟踪清单取不到 ⇒ 读数没跑成，不许当成没有热点").not.toBeNull();
    const ledger = readHotspotLedger();
    expect(ledger, "登记表读不到 ⇒ 不许当成没有热点").not.toBeNull();
    const problems = fanoutProblems({
      rows: fanout?.hotspots.rows ?? [],
      ledger,
      totalTests: fanout?.totalTests ?? 0,
    });
    expect(problems).toEqual([]);
  });

  it("热点读数本身不是空集（守卫得有对象可守）", () => {
    const fanout = collectRepoFanout();
    // 这一条防的是「门槛被悄悄抬到没人过线」——那时上面那条恒绿，守卫名存实亡。
    expect((fanout?.hotspots.rows ?? []).length).toBeGreaterThan(0);
    expect(fanout?.hotspots.totalTests ?? 0).toBeGreaterThan(0);
  });
});
