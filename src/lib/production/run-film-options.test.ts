// run 成片选项单测：旧 run 行缺字段可读、成片参数归一与 runStartDecision 继承语义。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_RUN_FILM_OPTIONS,
  applyRunFilmOptions,
  normalizeRunFilmOptions,
  normalizeRunSize,
} from "./run-film-options";
import { runStartDecision } from "./run-control";
import { DEFAULT_PRODUCTION_RUN, normalizeProductionRun } from "./run-types";

describe("normalizeProductionRun · 成片选项", () => {
  it("旧 run 行（无新字段）读出来是默认值，行为不变", () => {
    const run = normalizeProductionRun({ status: "running", goal: "旧" });
    expect(run.status).toBe("running");
    expect(run.visualBible).toBe("");
    expect(run.negativeExtra).toBe("");
    expect(run.styleSlug).toBe("");
    expect(run.size).toBeNull();
    expect(run.fps).toBe(0);
    expect(run.relay).toBe("auto");
    expect(run.ttsWorkflowId).toBe("");
  });

  it("新字段合法值原样（画幅归一成尺寸表达）", () => {
    const run = normalizeProductionRun({
      visualBible: "冷蓝夜景",
      negativeExtra: "no neon",
      styleSlug: "anime",
      ttsWorkflowId: "wf-tts",
      size: { ratio: "9:16", clarity: "2k" },
      fps: 24,
    });
    expect(run.visualBible).toBe("冷蓝夜景");
    expect(run.negativeExtra).toBe("no neon");
    expect(run.styleSlug).toBe("anime");
    expect(run.size).toEqual({ ratio: "9:16 竖屏", clarity: "2k", multiple: 64 });
    expect(run.fps).toBe(24);
    expect(run.ttsWorkflowId).toBe("wf-tts");
  });

  it("非法画幅 / 帧率回落默认，不抛", () => {
    const run = normalizeProductionRun({
      visualBible: 1,
      size: { ratio: 1 },
      fps: -4,
    });
    expect(run.visualBible).toBe("");
    expect(run.size).toBeNull();
    expect(run.fps).toBe(0);
    expect(normalizeProductionRun({ fps: "24" }).fps).toBe(0);
  });
});

describe("normalizeRunSize / applyRunFilmOptions", () => {
  it("画幅缺省项按成片默认画幅补齐（只给清晰度时比例仍是 16:9）", () => {
    expect(normalizeRunSize({ clarity: "2k" })).toEqual({
      ratio: "16:9 横屏",
      clarity: "2k",
      multiple: 64,
    });
    expect(normalizeRunSize({ ratio: "9:16", clarity: "1080p" })).toEqual({
      ratio: "9:16 竖屏",
      clarity: "2.0736M",
      multiple: 8,
    });
    expect(normalizeRunSize(null)).toBeNull();
    expect(normalizeRunSize({})).toBeNull();
  });

  it("runStartDecision 写入新字段；后续启动未给的字段沿用当前值", () => {
    const started = runStartDecision(DEFAULT_PRODUCTION_RUN, {
      relay: "off",
      visualBible: "圣经",
      negativeExtra: "no neon",
      styleSlug: "anime",
      size: { ratio: "16:9", clarity: "2k" },
      fps: 24,
    });
    expect(started.next.visualBible).toBe("圣经");
    expect(started.next.negativeExtra).toBe("no neon");
    expect(started.next.styleSlug).toBe("anime");
    expect(started.next.size).toEqual({ ratio: "16:9 横屏", clarity: "2k", multiple: 64 });
    expect(started.next.fps).toBe(24);
    expect(started.next.relay).toBe("off");

    const again = runStartDecision(started.next, { goal: "继续" });
    expect(again.next.goal).toBe("继续");
    expect(again.next.visualBible).toBe("圣经");
    expect(again.next.relay).toBe("off");
    expect(again.next.styleSlug).toBe("anime");
    expect(again.next.size).toEqual(started.next.size);
    expect(again.next.fps).toBe(24);
  });

  it("applyRunFilmOptions 未给字段保持原值；给的字段覆盖并归一", () => {
    const current = { ...DEFAULT_RUN_FILM_OPTIONS, visualBible: "旧", fps: 16 };
    const next = applyRunFilmOptions(current, { negativeExtra: "新负面" });
    expect(next.visualBible).toBe("旧");
    expect(next.fps).toBe(16);
    expect(next.negativeExtra).toBe("新负面");
    expect(normalizeRunFilmOptions(null)).toEqual(DEFAULT_RUN_FILM_OPTIONS);
  });
});
