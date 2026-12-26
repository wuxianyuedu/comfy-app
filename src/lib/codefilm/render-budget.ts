/** 渲染成本估算（工作台展示用）：按 1080p 实测的单帧秒数给出粗略耗时。
 *
 *  数值来自本机 Blender 5.3 的样本（含启动与编码摊薄），只用于「排片前看见代价」，
 *  不是承诺值；改渲染链路或换机器都要重测。档位判定与驱动侧的开关口径一致：
 *  漫画（width>=3）/速写（opacity<1）档走 Sobel + 线压感/干笔；lineQuality=enhanced
 *  走 Freestyle 墨线（方向性/曲率线宽），成本显著更高，只作增强/特写档。
 */
import { clamp } from "~/lib/clamp";
import { upperTokenOr } from "~/lib/upper-token";
import { resolveLineStyle, type LineStyleSpec } from "./builtin-line-styles";
import type { CodeFilmContract } from "./contract-schema";

/** 1080p 单帧秒数（实测，本机 Blender 5.3 Eevee + RTX 3080 Laptop）：
 *  用 120 帧 1920×1080 样片复测（`scripts/renderer/blender/smoke-freestyle.ts`，
 *  samples=8）：干净档墙钟 110.5s、Freestyle enhanced 133.8s；各扣 6s 固定开销折得
 *  clean≈0.87s/帧、freestyle≈1.06s/帧（+0.19s/帧）。线压感与干笔噪声沿用 Sobel 档
 *  相对增量（+0.08 / +0.04s/帧）；机械负载与渲染链路变化后需用 ≥100 帧样片重测。
 *  ⚠️ 12 帧小样本被启动/编码成本摊高，不能当长片单价。 */
const SECONDS_PER_FRAME_1080 = {
  clean: 0.87,
  grain: 0.91,
  pressure: 0.95,
  /** Freestyle 墨线（lineQuality=enhanced），基于 120 帧实测 133.8s 折算。 */
  freestyle: 1.06,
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

/** 整片 / 队列读数只依赖合同的这几块（与 `CodeFilmContract` 同源，不另起口径）。 */
export type RenderBudgetContract = Pick<
  CodeFilmContract,
  "characters" | "meta" | "render" | "shots"
>;

export type FilmShotCostEstimate = {
  /** 该镜帧数（`duration × fps` 取整，至少 1）。 */
  frames: number;
  id: string;
  seconds: number;
  tier: RenderCostEstimate["tier"];
};

export type FilmRenderCostEstimate = {
  /** 整片帧数合计。 */
  frames: number;
  /** 各镜估算秒数之和（逐镜先四舍五入，与工作台逐镜读数同源）。 */
  seconds: number;
  shotCount: number;
  shots: Array<FilmShotCostEstimate>;
};

/** 一镜的渲染历史行（与 `codeFilmRender` 同形的最小投影，供纯函数消费）。 */
export type RenderQueueRender = {
  createdAt?: Date | string;
  id?: string;
  progress?: number;
  shotId: string;
  status: string;
};

export type RenderQueueShotState = {
  frames: number;
  id: string;
  progress: number;
  remainingSeconds: number;
  status: "cancelled" | "done" | "failed" | "queued" | "running";
};

export type RenderQueueEstimate = {
  /** 已完成镜头（或其已推进帧）之外的帧数分布。 */
  doneFrames: number;
  queuedFrames: number;
  /** 预计剩余秒数：排队中整镜 + 渲染中按进度折减。 */
  remainingSeconds: number;
  runningFrames: number;
  shots: Array<RenderQueueShotState>;
  totalFrames: number;
};

/** 把合同线稿样式解析成预算判定因子（与 blender-job.ts 同源预设展开）。 */
export function budgetFactorsForLineStyle(
  lineStyle: LineStyleSpec | undefined,
  fallbackOutlineWidth: number,
): { outlineOpacity: number; outlineWidth: number } {
  const resolved = resolveLineStyle(lineStyle, fallbackOutlineWidth);
  return { outlineOpacity: resolved.opacity, outlineWidth: resolved.width };
}

/** 一镜帧数口径：`duration × fps` 取整，至少 1 帧。 */
function framesForShot(durationSec: number, fps: number): number {
  return Math.max(1, Math.round(durationSec * fps));
}

/** 估算一镜在 1080p 下的渲染耗时（四舍五入到秒）。 */
export function estimateShotRenderCost(input: RenderCostInput): RenderCostEstimate {
  const frames = framesForShot(input.durationSec, input.fps);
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

/** 由合同解析出整片共用的预算因子（fps / 线稿样式展开 / VRM 角色）。 */
function contractBudgetContext(contract: RenderBudgetContract): {
  fps: number;
  outlineOpacity: number;
  outlineWidth: number;
  vrm: boolean;
} {
  const lineStyle = budgetFactorsForLineStyle(
    contract.render?.lineStyle,
    contract.render?.outlineWidth ?? 2,
  );
  return {
    fps: contract.meta.fps,
    outlineOpacity: lineStyle.outlineOpacity,
    outlineWidth: lineStyle.outlineWidth,
    vrm: contract.characters.some((character) => Boolean(character.modelRef)),
  };
}

function estimateContractShot(
  contract: RenderBudgetContract,
  shot: RenderBudgetContract["shots"][number],
): FilmShotCostEstimate {
  const context = contractBudgetContext(contract);
  const estimate = estimateShotRenderCost({
    durationSec: shot.duration,
    fps: context.fps,
    lineQuality: shot.lineQuality,
    outlineOpacity: context.outlineOpacity,
    outlineWidth: context.outlineWidth,
    vrm: context.vrm,
  });
  return {
    frames: framesForShot(shot.duration, context.fps),
    id: shot.id,
    seconds: estimate.seconds,
    tier: estimate.tier,
  };
}

/** 整片估算 = 各镜 `estimateShotRenderCost` 之和（与逐镜读数同源，不另起算法）。 */
export function estimateFilmRenderCost(contract: RenderBudgetContract): FilmRenderCostEstimate {
  const shots = contract.shots.map((shot) => estimateContractShot(contract, shot));
  return {
    frames: shots.reduce((sum, shot) => sum + shot.frames, 0),
    seconds: shots.reduce((sum, shot) => sum + shot.seconds, 0),
    shotCount: shots.length,
    shots,
  };
}

function createdAtMs(value: Date | string | undefined): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function latestRenderByShot(
  renders: ReadonlyArray<RenderQueueRender>,
): Map<string, RenderQueueRender> {
  const picked = new Map<string, { index: number; render: RenderQueueRender; time: number }>();
  renders.forEach((render, index) => {
    const time = createdAtMs(render.createdAt);
    const current = picked.get(render.shotId);
    if (
      current === undefined ||
      time > current.time ||
      (time === current.time && index < current.index)
    ) {
      picked.set(render.shotId, { index, render, time });
    }
  });
  return new Map([...picked.entries()].map(([shotId, entry]) => [shotId, entry.render]));
}

function clampProgress(progress: number | undefined): number {
  if (progress === undefined) {
    return 0;
  }
  return clamp(progress, 0, 100);
}

type QueueShotStatus = RenderQueueShotState["status"];

function queueStatusOf(
  render: RenderQueueRender | undefined,
  statusOverride?: string,
): QueueShotStatus {
  const status = upperTokenOr(statusOverride ?? render?.status, "PENDING");
  if (status === "DONE") {
    return "done";
  }
  if (status === "RUNNING") {
    return "running";
  }
  if (status === "FAILED") {
    return "failed";
  }
  if (status === "CANCELLED") {
    return "cancelled";
  }
  return "queued";
}

/**
 * 队列读数（排期为读数不是闸门）：按每镜最近一次渲染状态（可被 SSE 实时帧覆盖）归到
 * 已完成 / 进行中 / 排队中，并给出预计剩余秒数（进行中按进度折减、排队中整镜计入）。
 * 未触发过渲染的镜头按排队中计；FAILED / CANCELLED 不进入队列也不计剩余时间。
 */
export function estimateRenderQueue(
  contract: RenderBudgetContract,
  renders: ReadonlyArray<RenderQueueRender>,
  streamFrames: Readonly<Record<string, { progress: number; status: string }>> = {},
): RenderQueueEstimate {
  const context = contractBudgetContext(contract);
  const latest = latestRenderByShot(renders);
  const states: Array<RenderQueueShotState> = [];
  let totalFrames = 0;
  let doneFrames = 0;
  let runningFrames = 0;
  let queuedFrames = 0;
  let remainingSeconds = 0;
  for (const shot of contract.shots) {
    const frames = framesForShot(shot.duration, context.fps);
    const estimate = estimateShotRenderCost({
      durationSec: shot.duration,
      fps: context.fps,
      lineQuality: shot.lineQuality,
      outlineOpacity: context.outlineOpacity,
      outlineWidth: context.outlineWidth,
      vrm: context.vrm,
    });
    const render = latest.get(shot.id);
    const live = render?.id === undefined ? undefined : streamFrames[render.id];
    const status = queueStatusOf(render, live?.status);
    const progress = status === "done" ? 100 : clampProgress(live?.progress ?? render?.progress);
    totalFrames += frames;
    let shotRemaining = 0;
    if (status === "done") {
      doneFrames += frames;
    } else if (status === "running") {
      runningFrames += frames;
      shotRemaining = Math.round(estimate.seconds * (1 - progress / 100));
      remainingSeconds += shotRemaining;
    } else if (status === "queued") {
      queuedFrames += frames;
      shotRemaining = estimate.seconds;
      remainingSeconds += shotRemaining;
    }
    states.push({
      frames,
      id: shot.id,
      progress,
      remainingSeconds: shotRemaining,
      status,
    });
  }
  return {
    doneFrames,
    queuedFrames,
    remainingSeconds,
    runningFrames,
    shots: states,
    totalFrames,
  };
}
