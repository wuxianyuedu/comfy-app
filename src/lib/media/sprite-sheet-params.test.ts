/** 精灵图序列元数据（ISSUE #6613）—— 判据落在纯函数与 schema 上：读不出就不许猜。 */
import { describe, expect, it } from "vitest";

import { generateInputSchema } from "~/lib/workflow/workflow-generate-input";

import {
  SPRITE_PARAM_KEY,
  readSpriteSheetParams,
  spriteFrameClip,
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
    expect(spriteRows({ columns: 4, frames: 8 })).toBe(2);
    expect(spriteRows({ columns: 4, frames: 24 })).toBe(6);
  });

  /* ISSUE #6623：列表投影只下发卡片裁切要用的两枚（不为算行数把 fps / loop 也搬进列表）。 */
  it("只收 columns / frames 两枚也算得出行数", () => {
    const sprite = { columns: 8, fps: 12, frames: 16, loop: true };
    expect(spriteRows(sprite)).toBe(2);
    expect(spriteRows({ columns: sprite.columns, frames: sprite.frames })).toBe(2);
  });
});

/* ISSUE #6623：详情逐帧与列表卡片取第 0 帧共用同一个裁切出口 —— 分两处写迟早只改一半。 */
describe("spriteFrameClip（百分比 translate 裁切，唯一一处算术）", () => {
  it("第 0 帧 ⇒ 内层放大到 columns×rows，位移为零（露出左上那一格）", () => {
    expect(spriteFrameClip(4, 2, 0)).toEqual({
      height: "200%",
      transform: "translate(-0%, -0%)",
      width: "400%",
    });
  });

  it("跨行取帧 ⇒ 横向按列取模、纵向按整除算行（与详情同一份算法）", () => {
    /* frame=5，4 列 2 行 ⇒ 第 1 行第 2 格：x = (5%4)×100/4 = 25%，y = floor(5/4)×100/2 = 50%。 */
    expect(spriteFrameClip(4, 2, 5).transform).toBe("translate(-25%, -50%)");
  });

  it("单帧一格（1×1）⇒ 不放大不位移，等价于原图", () => {
    expect(spriteFrameClip(1, 1, 0)).toEqual({
      height: "100%",
      transform: "translate(-0%, -0%)",
      width: "100%",
    });
  });
});
