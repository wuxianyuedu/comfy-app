/** 2D 序列帧参数用例（#5849）：合法化、行列推导、提示词约束。 */
import { describe, expect, it } from "vitest";

import { spriteSheetParamsSchema } from "~/lib/media/sprite-sheet-params";

import {
  buildEffectSequenceSuffix,
  EFFECT_SEQUENCE_DEFAULTS,
  effectSequenceLabel,
  effectSequenceRows,
  effectSequenceSprite,
  normalizeEffectSequence,
} from "./effect-sequence";

describe("effect-sequence", () => {
  it("默认 8 帧 / 4 列 / 12 FPS / 循环", () => {
    expect(normalizeEffectSequence({})).toEqual(EFFECT_SEQUENCE_DEFAULTS);
    expect(effectSequenceRows(EFFECT_SEQUENCE_DEFAULTS)).toBe(2);
    expect(effectSequenceLabel(EFFECT_SEQUENCE_DEFAULTS)).toContain("4×2");
  });

  it("非法帧列组合自动回退 4 列", () => {
    const normalized = normalizeEffectSequence({
      columns: "6",
      frames: "8",
      fps: "24",
      loop: "false",
    });
    expect(normalized.columns).toBe("4");
    expect(effectSequenceRows(normalized)).toBe(2);
    expect(normalized.fps).toBe("24");
    expect(normalized.loop).toBe("false");
  });

  it("提示词包含 SubUV 所需的帧数 / 行列 / FPS / 循环约束", () => {
    const suffix = buildEffectSequenceSuffix({
      columns: "4",
      fps: "12",
      frames: "16",
      loop: "true",
    });
    expect(suffix).toContain("sprite sheet");
    expect(suffix).toContain("16 frames");
    expect(suffix).toContain("4 columns");
    expect(suffix).toContain("4 rows");
    expect(suffix).toContain("12 fps");
    expect(suffix).toContain("seamless loop");
    expect(suffix).toContain("no gaps");
  });

  /* 落库形态（ISSUE #6613）：控件是字符串、任务行要数字 —— 转换只此一处，
   * 且转换结果必须**能过写侧 schema**，否则历史那侧读回来是 null（白存一行）。 */
  it("落库形态把控件字符串换成数字，并过得了写侧判据", () => {
    const stored = effectSequenceSprite({
      columns: "6",
      fps: "16",
      frames: "24",
      loop: "false",
    });
    expect(stored).toEqual({ columns: 6, fps: 16, frames: 24, loop: false });
    expect(spriteSheetParamsSchema.safeParse(stored).success).toBe(true);
  });

  it("非法帧列组合按同一份合法性修正后再落库", () => {
    expect(effectSequenceSprite({ columns: "6", fps: "12", frames: "8" })).toEqual({
      columns: 4,
      fps: 12,
      frames: 8,
      loop: true,
    });
  });
});
