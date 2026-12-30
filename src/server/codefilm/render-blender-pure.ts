/** `render-blender-pure.ts` — Blender 渲染执行器的纯函数与错误类型。 */

import { clampInt } from "~/lib/clamp";

/** 帧序列编码的滤镜链：极轻暗角 + 可选纸面颗粒（dots 网点 / watercolor 水彩边缘）。
 *
 *  无纸面颗粒（旧合同 / 默认档）时返回与旧路径逐字相同的单一暗角，帧编码不变；
 *  颗粒强度按 `paperGrain` 0..1 映射到 ffmpeg `noise` 强度，固定种子保证同合同可复现。
 */
export function videoFiltersForOutline(outline: {
  paperGrain: number;
  paperMode: "dots" | "watercolor";
}): string {
  const base = "vignette=angle=PI/5";
  if (outline.paperGrain <= 0) {
    return base;
  }
  const strength = clampInt(outline.paperGrain * 20, 1, 40);
  if (outline.paperMode === "dots") {
    return `${base},noise=alls=${strength}:allf=p:all_seed=7`;
  }
  return `${base},gblur=sigma=0.5,noise=alls=${strength}:allf=u:all_seed=7`;
}

/** 取消（`signal` 中止或驱动被整树回收）时抛这个：运行器据此写 `CANCELLED` 而不是 `FAILED`。 */
export class RenderCancelledError extends Error {
  constructor() {
    super("渲染已取消");
    this.name = "RenderCancelledError";
  }
}
