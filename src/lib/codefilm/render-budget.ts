/** 渲染成本估算（工作台展示用）：按 1080p 实测的单帧秒数给出粗略耗时。
 *
 *  数值来自本机 Blender 5.3 的 12 帧样本（含启动与编码摊薄），只用于「排片前看见代价」，
 *  不是承诺值；改渲染链路或换机器都要重测。档位判定与驱动侧的开关口径一致：
 *  enhanced 或漫画（width>=3）/速写（opacity<1）档才吃线压感，速写档另吃干笔噪声。
 */

/** 1080p 单帧秒数（实测）：干净基准 / 干笔噪声 / 线压感。
 *
 *  来自 30 秒片（6 镜 × 120 帧，1920×1080）：每镜 55–65s ⇒ ≈0.5 s/帧。
 *  ⚠️ 不要拿 12 帧小样本的读数当单价 —— 固定启动/初始化成本会把短样本摊成 1.7–2.9 s/帧，
 *  对长镜会高估 3–5 倍。换机器或改渲染链路都要用 ≥100 帧的样片重测。 */
const SECONDS_PER_FRAME_1080 = {
  clean: 0.5,
  grain: 0.55,
  pressure: 0.6,
} as const;

/** VRM 角色（导入 + MToon + facet AOV）实测单帧秒数（1080p，本机 Blender 5.3，120 帧样本）。 */
const SECONDS_PER_FRAME_1080_VRM = 1.5;

/** 每镜固定开销（秒）：场景/订阅初始化、合成器建树与编码收尾。
 *  24 镜长片实测每镜 100s（120 帧 × 0.5 = 60s 线性 + ≈40s 固定）；
 *  短样本（单镜冒烟）只有 5–10s 固定，所以这是**长片排期**口径，不是单镜测速口径。 */
const PER_SHOT_OVERHEAD_1080 = 30;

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

/** 估算一镜在 1080p 下的渲染耗时（四舍五入到秒）。 */
export function estimateShotRenderCost(input: RenderCostInput): RenderCostEstimate {
  const frames = Math.max(1, Math.round(input.durationSec * input.fps));
  const sketch = input.outlineOpacity < 1;
  const manga = input.outlineWidth >= 3;
  const enhanced = input.lineQuality === "enhanced";
  const pressure = enhanced || manga || sketch;
  const grain = enhanced || sketch;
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
