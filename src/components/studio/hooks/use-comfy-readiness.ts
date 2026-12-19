"use client";

// ── 主机资源 controller（规范 17 §17.2 第②层）
// 把「轮询到的原始指标」折叠成视图直接可渲染的字段：显隐谓词、百分比与降级提示；
// 判据只在这一处，便于 renderHook 断言。不再产出「ComfyUI 就绪」格：那格已改为显示
// 应用服务状态，ComfyUI 是否运行由占用条可见性 + 降级文案表达。

import { toPct } from "~/lib/progress";
import type { ComfyStatsPayload } from "~/lib/comfy/comfy-stats-client";

import { useComfyStats } from "./use-comfy-stats";

/** 执行总控面板要展示的一项占用条（显存/内存），null 表示该项应隐藏。 */
export type StatBar = {
  /** 用量百分比（四舍五入取整，clamp 到 100） */
  pct: number;
  /** 总量（字节） */
  total: number;
  /** 已用（字节） */
  used: number;
};

export type ComfyStatusViewModel = {
  /** 已连接但首个采样还没回来（轮询空窗），占用条暂不显示但不应报「未连接」 */
  connecting: boolean;
  /** 主机 CPU 占用率；首拍无基线 / 不可采样时为 null（不伪造 0%）。 */
  cpuPct: number | null;
  /** ComfyUI CUDA 逻辑口径；非 NVIDIA 卡上仍是唯一可显示的口径 */
  cudaVram: StatBar | null;
  /** 降级提示（轮询失败/后端不可达时视图必须可见，不能静默消失） */
  degradedNote: string | null;
  online: boolean;
  /** 系统内存占用 */
  ram: StatBar | null;
  /** nvidia-smi 物理专用显存口径；非 NVIDIA 卡 / 查询失败时为 null（隐藏，不留空项） */
  smiVram: StatBar | null;
  /** 数据陈旧：处于迟滞容忍期、当前显示的是上一次好数据（视图据此弱化占用条） */
  stale: boolean;
  stats: ComfyStatsPayload | null;
};

const DEGRADED_NOTE = "ComfyUI 未运行，显存/内存暂不可用";

/** 已用/总量 → 占用条；总量非法或未用为负则返回 null（该项隐藏）。 */
function toBar(used: number | undefined, total: number | undefined): StatBar | null {
  if (
    total === undefined ||
    Number.isNaN(total) ||
    total <= 0 ||
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    used === null ||
    used === undefined ||
    used < 0
  ) {
    return null;
  }
  /* 「已用 / 总量 → 百分比」走 `~/lib/progress` 的 `toPct`（同一条口径的另一
   * 处落点）；`null` 在上面的守卫里已排除，这里落回 0 只为类型收窄。 */
  return {
    used,
    total,
    pct: toPct(used, total) ?? 0,
  };
}

export function useComfyReadiness(): ComfyStatusViewModel {
  const { stats, online, stale } = useComfyStats();
  const hasStats = online && stats !== null;

  return {
    stats,
    online,
    stale,
    connecting: online && !hasStats,
    cpuPct: stats?.cpuUsage ?? null,
    cudaVram: hasStats ? toBar(stats.vramUsed, stats.vramTotal) : null,
    smiVram: hasStats ? toBar(stats.smiVramUsed, stats.smiVramTotal) : null,
    ram: hasStats ? toBar(stats.ramUsed, stats.ramTotal) : null,
    degradedNote: online ? null : DEGRADED_NOTE,
  };
}
