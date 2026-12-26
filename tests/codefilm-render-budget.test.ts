/** 渲染成本估算：档位判定与单帧单价（不承诺精确，只锁定档位与量级）。 */
import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import {
  budgetFactorsForLineStyle,
  estimateFilmRenderCost,
  estimateRenderQueue,
  estimateShotRenderCost,
} from "~/lib/codefilm/render-budget";
import { twoShotBlenderContractRaw } from "./helpers/codefilm-contract-fixture";

const base = { durationSec: 4, fps: 24, outlineOpacity: 1, outlineWidth: 2 } as const;

/** 三镜合同（两镜起始合同 + 一镜 enhanced / 2s）：整片求和与队列读数用。 */
function threeShotContract() {
  const raw = twoShotBlenderContractRaw();
  const first = raw.shots[0];
  if (first === undefined) {
    throw new Error("起始合同应有镜头");
  }
  raw.shots.push({ ...first, duration: 2, id: "s3", index: 2, lineQuality: "enhanced" });
  raw.timeline.shots.push({ endFrame: 96, shotId: "s3", startFrame: 48 });
  raw.timeline.totalFrames = 96;
  return codeFilmContractSchema.parse(raw);
}

describe("codefilm / 渲染成本估算", () => {
  it("干净档 0.87s/帧 + 6s 固定；Freestyle enhanced / 漫画 / 速写档更贵", () => {
    const clean = estimateShotRenderCost({ ...base, lineQuality: "default" });
    expect(clean.tier).toBe("clean");
    expect(clean.seconds).toBe(Math.round(96 * 0.87 + 6));

    // lineQuality=enhanced 走 Freestyle（1.06s/帧），显著高于 Sobel 干净档。
    const enhanced = estimateShotRenderCost({ ...base, lineQuality: "enhanced" });
    expect(enhanced.tier).toBe("enhanced");
    expect(enhanced.seconds).toBe(Math.round(96 * 1.06 + 6));

    const sketch = estimateShotRenderCost({ ...base, lineQuality: "default", outlineOpacity: 0.8 });
    expect(sketch.tier).toBe("enhanced");
    expect(sketch.seconds).toBeGreaterThan(clean.seconds);
  });

  it("lineStyle 预设解析进预算因子：manga/sketch 进增强档，缺省与显式覆盖正确", () => {
    const manga = budgetFactorsForLineStyle({ presetRef: "manga_ink" }, 2);
    expect(manga).toEqual({ outlineOpacity: 1, outlineWidth: 3 });
    expect(estimateShotRenderCost({ ...base, ...manga, lineQuality: "default" }).tier).toBe(
      "enhanced",
    );

    const sketch = budgetFactorsForLineStyle({ presetRef: "sketch" }, 2);
    expect(sketch).toEqual({ outlineOpacity: 0.8, outlineWidth: 2 });
    expect(estimateShotRenderCost({ ...base, ...sketch, lineQuality: "default" }).tier).toBe(
      "enhanced",
    );

    expect(budgetFactorsForLineStyle(undefined, 2)).toEqual({
      outlineOpacity: 1,
      outlineWidth: 2,
    });
    expect(
      estimateShotRenderCost({
        ...base,
        ...budgetFactorsForLineStyle(undefined, 2),
        lineQuality: "default",
      }).tier,
    ).toBe("clean");

    expect(
      budgetFactorsForLineStyle({ opacity: 0.9, presetRef: "manga_ink", width: 5 }, 2),
    ).toEqual({ outlineOpacity: 0.9, outlineWidth: 5 });
  });

  it("整片估算 = 三镜逐镜之和（同源算法、同帧数口径）", () => {
    const contract = threeShotContract();
    const film = estimateFilmRenderCost(contract);
    const factors = budgetFactorsForLineStyle(
      contract.render?.lineStyle,
      contract.render?.outlineWidth ?? 2,
    );
    const each = contract.shots.map((shot) =>
      estimateShotRenderCost({
        durationSec: shot.duration,
        fps: contract.meta.fps,
        lineQuality: shot.lineQuality,
        ...factors,
      }),
    );
    expect(film.shotCount).toBe(3);
    expect(film.shots.map((shot) => shot.id)).toEqual(["s1", "s2", "s3"]);
    expect(film.shots.map((shot) => shot.frames)).toEqual([24, 24, 48]);
    expect(film.frames).toBe(96);
    expect(film.seconds).toBe(each.reduce((sum, item) => sum + item.seconds, 0));
    expect(film.shots[2]?.tier).toBe("enhanced");
  });

  it("队列读数：已完成 / 进行中 / 排队中的帧数，且预计剩余随渲染进度变化", () => {
    const contract = threeShotContract();
    const renders = [
      {
        createdAt: new Date("2026-12-26T00:00:02Z"),
        id: "r1",
        progress: 100,
        shotId: "s1",
        status: "DONE",
      },
      {
        createdAt: new Date("2026-12-26T00:00:01Z"),
        id: "r2-old",
        progress: 0,
        shotId: "s2",
        status: "FAILED",
      },
      {
        createdAt: new Date("2026-12-26T00:00:03Z"),
        id: "r2",
        progress: 20,
        shotId: "s2",
        status: "RUNNING",
      },
    ];
    const initial = estimateRenderQueue(contract, renders);
    expect(initial.totalFrames).toBe(96);
    expect(initial.doneFrames).toBe(24);
    expect(initial.runningFrames).toBe(24);
    expect(initial.queuedFrames).toBe(48);
    expect(initial.shots.find((shot) => shot.id === "s2")?.status).toBe("running");

    const advanced = estimateRenderQueue(contract, renders, {
      r2: { progress: 80, status: "RUNNING" },
    });
    expect(advanced.runningFrames).toBe(24);
    expect(advanced.remainingSeconds).toBeLessThan(initial.remainingSeconds);

    const finished = estimateRenderQueue(contract, renders, {
      r2: { progress: 100, status: "DONE" },
    });
    expect(finished.doneFrames).toBe(48);
    expect(finished.runningFrames).toBe(0);
    expect(finished.queuedFrames).toBe(48);
    expect(finished.remainingSeconds).toBeLessThan(advanced.remainingSeconds);
  });
});
