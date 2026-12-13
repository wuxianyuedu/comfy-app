/**
 * 精灵图（2D 特效序列帧）的落库形态 —— 纯函数，无 React / 无 DOM。
 *
 * 为什么要有这一层：序列参数此前只被拼进**提示词后缀**（`generationSuffix`），
 * 任务行里没有任何结构化痕迹，于是历史 / 资产库拿到产物时只知道「一张 PNG」，
 * 既播不了也没法逐帧。这里定下唯一一处读写口径：
 *
 *   `params.sprite = { columns, fps, frames, loop }`
 *
 * 写侧：`src/lib/workflow/workflow-generate-input.ts` 把它作为入参的一格
 * （`sprite`）—— 路由把**整个入参对象**当任务 `params` 落库，所以不必另开一条
 * 写入通路；资产库建资产时又原样继承任务的 `params`，下游三处（历史详情 /
 * 历史卡 / 资产库）都读得到，不各自再存一份。
 *
 * 判据只有这一份 schema：写侧用它拒绝形状不对的载荷，读侧用它回答「这张图是不是
 * 一张精灵图序列」。形状不对时**不猜** —— 宁可按普通图片显示，也不要拿错帧数去切
 * 一张正常图。
 */
import { z } from "zod";

/** 参数里承载序列元数据的键名。写死一处，读侧不许各拼一份。 */
export const SPRITE_PARAM_KEY = "sprite";

/**
 * 序列元数据的判据：四个字段都是 UI 控件直出的整数，`loop` 缺省按「不循环」读
 * （不臆造成 `true`）；`frames` 必须能被 `columns` 整除，否则网格切出来的帧会缺角。
 */
export const spriteSheetParamsSchema = z
  .object({
    /** 一张精灵图每行几帧。 */
    columns: z.number().int().positive(),
    /** 播放帧率。 */
    fps: z.number().int().positive().max(120),
    /** 总帧数（含跨行）。 */
    frames: z.number().int().positive(),
    loop: z.boolean().default(false),
  })
  .refine((sprite) => sprite.frames % sprite.columns === 0, {
    message: "帧数必须能被列数整除",
  });

export type SpriteSheetParams = z.infer<typeof spriteSheetParamsSchema>;

/* 读侧的外壳：任务 `params` 里除了 `sprite` 还有别的键（整份入参都在里面），
 * `z.object` 默认剥掉未声明的键、仍判成功 —— 正是「只挑我认识的」。 */
const taskParamsSchema = z.object({ [SPRITE_PARAM_KEY]: spriteSheetParamsSchema });

/**
 * 从任意 `params` 里读出序列元数据；读不出（没有该键 / 形状不对 / 旧数据）就是 `null`。
 */
export function readSpriteSheetParams(params: unknown): SpriteSheetParams | null {
  const parsed = taskParamsSchema.safeParse(params);
  if (!parsed.success) {
    return null;
  }
  return parsed.data[SPRITE_PARAM_KEY];
}

/**
 * 一张精灵图的网格行数。
 *
 * 直接相除而不向上取整：本模块的 schema 已经要求 `frames % columns === 0`
 * （除不尽的一律读成 `null`，见 `readSpriteSheetParams`），所以帧数必然整除列数 ——
 * 再套一层取整只会把「除不尽」这种情况悄悄吞掉。
 *
 * 入参收 `columns` / `frames` 两枚即可（ISSUE #6623）：列表投影只下发卡片裁切要用的
 * 这两枚，不必为了算行数把 `fps` / `loop` 也搬进列表响应 —— 行数只有这一个算法出处。
 */
export function spriteRows(sprite: Pick<SpriteSheetParams, "columns" | "frames">): number {
  return sprite.frames / sprite.columns;
}

/** 一格里裁到某一帧所需的 CSS（百分比 `translate` 口径，与容器实际像素无关）。 */
export type SpriteFrameClip = {
  height: string;
  transform: string;
  width: string;
};

/**
 * 把一张 `columns × rows` 的精灵图裁到第 `frame` 帧 —— **唯一一处裁切算术**（ISSUE #6623）。
 *
 * 做法是不猜像素：内层放大到 `columns × 100%` 宽、`rows × 100%` 高，再用百分比
 * `translate` 把目标格推到左上角，外层 `overflow-hidden` 只露那一格。详情逐帧、
 * 列表卡片只显示第 0 帧，两侧共用这一个出口 —— 帧号换了口径不会只改一半。
 *
 * @param columns 每行几帧（≥1）
 * @param rows 几行（≥1）
 * @param frame 帧号（0 起；越界由调用方按网格取模，这里不额外兜形状）
 * @returns {SpriteFrameClip} 直接可当作内层 `style` 的三份百分比读数
 */
export function spriteFrameClip(columns: number, rows: number, frame = 0): SpriteFrameClip {
  return {
    height: `${String(rows * 100)}%`,
    transform: `translate(-${String(((frame % columns) * 100) / columns)}%, -${String((Math.floor(frame / columns) * 100) / rows)}%)`,
    width: `${String(columns * 100)}%`,
  };
}
