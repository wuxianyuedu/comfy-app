/** 精灵图序列元数据（ISSUE #6613）—— 判据落在纯函数与 schema 上：读不出就不许猜。 */
import { describe, expect, it } from "vitest";

import { generateInputSchema } from "~/lib/workflow/workflow-generate-input";

import {
  SPRITE_PARAM_KEY,
  readSpriteSheetParams,
  spriteRows,
  spriteSheetParamsSchema,
} from "./sprite-sheet-params";

describe("readSpriteSheetParams", () => {
  it("从整份任务 params 里挑出规范形状（其余键忽略）", () => {
    expect(
      readSpriteSheetParams({
        workflow: "wf-1",
        prompt: "火焰爆发",
        [SPRITE_PARAM_KEY]: { columns: 4, fps: 12, frames: 8, loop: true },
      }),
    ).toEqual({ columns: 4, fps: 12, frames: 8, loop: true });
  });

  it("没有该键 / 不是对象 / 空 params ⇒ null", () => {
    expect(readSpriteSheetParams(null)).toBeNull();
    expect(readSpriteSheetParams(undefined)).toBeNull();
    expect(readSpriteSheetParams({})).toBeNull();
    expect(readSpriteSheetParams("sprite")).toBeNull();
    expect(readSpriteSheetParams({ [SPRITE_PARAM_KEY]: "4x2" })).toBeNull();
  });

  it("帧数与列数除不尽 ⇒ null（不拿错帧数去切一张正常图）", () => {
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: 5, fps: 12, frames: 8 } }),
    ).toBeNull();
  });

  it("非法数值 / 字符串形态 ⇒ null", () => {
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: 0, fps: 12, frames: 8 } }),
    ).toBeNull();
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: 4, fps: 12, frames: -8 } }),
    ).toBeNull();
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: 4, fps: 500, frames: 8 } }),
    ).toBeNull();
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: "4", fps: "12", frames: "8" } }),
    ).toBeNull();
  });

  it("loop 缺省按「不循环」读，不臆造成 true", () => {
    expect(
      readSpriteSheetParams({ [SPRITE_PARAM_KEY]: { columns: 4, fps: 12, frames: 8 } }),
    ).toEqual({ columns: 4, fps: 12, frames: 8, loop: false });
  });
});

describe("落库通路", () => {
  /* 这一条是本单的因果：`params` 不是 `generate.generate` 的入参字段（路由用
   * `params: { ...data }` 现拼），所以序列元数据必须**作为入参的一格**下发，
   * 否则会被 zod 剥掉 ⇒ 任务行里永远没有它，历史那侧无从播放。 */
  it("sprite 作为入参字段通过校验，并落在生成入参上", () => {
    const parsed = generateInputSchema.safeParse({
      workflow: "wf-1",
      paramMap: {},
      prompt: "火焰爆发",
      sprite: { columns: 4, fps: 12, frames: 16, loop: true },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ sprite: { columns: 4, fps: 12, frames: 16, loop: true } });
  });

  it("形状不对的 sprite 在入参层就被拒（不落一张读不回来的行）", () => {
    const parsed = generateInputSchema.safeParse({
      workflow: "wf-1",
      paramMap: {},
      sprite: { columns: 5, fps: 12, frames: 8 },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("spriteSheetParamsSchema", () => {
  it("loop 缺省补成 false", () => {
    expect(spriteSheetParamsSchema.parse({ columns: 6, fps: 16, frames: 24 })).toEqual({
      columns: 6,
      fps: 16,
      frames: 24,
      loop: false,
    });
  });
});

describe("spriteRows", () => {
  it("按 frames / columns 上取整算行数", () => {
    expect(spriteRows({ columns: 4, fps: 12, frames: 8, loop: false })).toBe(2);
    expect(spriteRows({ columns: 4, fps: 12, frames: 24, loop: false })).toBe(6);
  });
});
