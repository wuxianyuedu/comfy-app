/** 渲染成本估算（工作台展示用）：按 1080p 实测的单帧秒数给出粗略耗时。
 *
 *  数值来自本机 Blender 5.3 的样本（含启动与编码摊薄），只用于「排片前看见代价」，
 *  不是承诺值；改渲染链路或换机器都要重测。档位判定与驱动侧的开关口径一致：
 *  漫画（width>=3）/速写（opacity<1）档走 Sobel + 线压感/干笔；lineQuality=enhanced
 *  走 Freestyle 墨线（方向性/曲率线宽），成本显著更高，只作增强/特写档。
 */
import { resolveLineStyle, type LineStyleSpec } from "./builtin-line-styles";

/** 1080p 单帧秒数（实测，本机 Blender 5.3 Eevee）：
 *  来自 120 帧 1080p 基准（干净 45.6s ≈ 0.38s/帧）与 4 分钟片 48 镜实测
 *  （角色 v2 + 新模板：墙钟 45:08 ⇒ ≈56 s/镜 = 120 帧 × 0.44 + 6s）。
 *  Freestyle enhanced：120 帧 80.2s vs Sobel 45.6s（+76%，≈+0.29s/帧），仅 enhanced 档启用。
 *  ⚠️ 12 帧小样本被启动/编码成本摊高（0.68 s/帧）；长片重测用 ≥100 帧样片。 */
const SECONDS_PER_FRAME_1080 = {
  clean: 0.44,
  grain: 0.48,
  pressure: 0.52,
  /** Freestyle 墨线（lineQuality=enhanced），在干净 Sobel 基线上 +0.29s/帧。 */
  freestyle: 0.73,
} as const;

/** VRM 角色（导入 + MToon + facet AOV）实测单帧秒数（1080p，本机 Blender 5.3，120 帧样本 1.32–1.83）。 */
const SECONDS_PER_FRAME_1080_VRM = 1.5;

/** 每镜固定开销（秒）：进程启动 + 场景初始化 + 编码收尾。
 *  12 帧（8.2s）与 120 帧（45.6s）线性拟合得 ≈4s；4 分钟片实测约 4–6s，取 6。 */
const PER_SHOT_OVERHEAD_1080 = 6;

export type RenderCostInput = {
  durationSec: number;
  fps: number;
  /** 镜头级线稿档位（合同 shots[].lineQuality）。 */
  lineQuality: "default" | "enhanced";
  /** 样式档的判定因子：线宽（manga 预设 3）与透明度（sketch 0.8）。 */
  outlineOpacity: number;
  outlineWidth: number;
  /** 含 VRM 角色时用 VRM 实测单价（比参数化角色慢）。 */
  vrm?: boolean;
};

export type RenderCostEstimate = {
  /** 1080p 下估算的渲染秒数（含该镜所有帧）。 */
  seconds: number;
  /** 命中的最高成本档（展示用）。 */
  tier: "clean" | "enhanced";
};

/** 把合同线稿样式解析成预算判定因子（与 blender-job.ts 同源预设展开）。 */
export function budgetFactorsForLineStyle(
  lineStyle: LineStyleSpec | undefined,
  fallbackOutlineWidth: number,
): { outlineOpacity: number; outlineWidth: number } {
  const resolved = resolveLineStyle(lineStyle, fallbackOutlineWidth);
  return { outlineOpacity: resolved.opacity, outlineWidth: resolved.width };
}

/** 估算一镜在 1080p 下的渲染耗时（四舍五入到秒）。 */
export function estimateShotRenderCost(input: RenderCostInput): RenderCostEstimate {
  const frames = Math.max(1, Math.round(input.durationSec * input.fps));
  const sketch = input.outlineOpacity < 1;
  const manga = input.outlineWidth >= 3;
  const freestyle = input.lineQuality === "enhanced";
  // Freestyle（lineQuality=enhanced）独立于 Sobel 压感档：成本更高，且驱动侧走单独分支。
  if (freestyle) {
    const perFrame = input.vrm
      ? Math.max(SECONDS_PER_FRAME_1080.freestyle, SECONDS_PER_FRAME_1080_VRM)
      : SECONDS_PER_FRAME_1080.freestyle;
    return {
      seconds: Math.round(frames * perFrame + PER_SHOT_OVERHEAD_1080),
      tier: "enhanced",
    };
  }
  const pressure = manga || sketch;
  const grain = sketch;
  const base = pressure
    ? grain
      ? SECONDS_PER_FRAME_1080.pressure +
        (SECONDS_PER_FRAME_1080.grain - SECONDS_PER_FRAME_1080.clean)
      : SECONDS_PER_FRAME_1080.pressure
    : grain
      ? SECONDS_PER_FRAME_1080.grain
      : SECONDS_PER_FRAME_1080.clean;
  const perFrame = input.vrm ? Math.max(base, SECONDS_PER_FRAME_1080_VRM) : base;
  return {
    seconds: Math.round(frames * perFrame + PER_SHOT_OVERHEAD_1080),
    tier: pressure ? "enhanced" : "clean",
  };
}
