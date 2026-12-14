/** 成片合成计划（纯函数，无 IO）：按合同 timeline 的顺序，把「每镜当前采用的片段」
 *  排成 ffmpeg concat 的输入序列，并算出自检用的期望时长。
 *
 * 输入里的 `renders` 由调用方先筛好（`DONE` 且 `outputUrl` 非空）；本函数只回答
 * 「顺序对不对、齐不齐、时长能不能对上」——挑哪一版（adopted / 最近成功）是仓储
 * 的事，不在这里做第二套判定。
 */

import type { CodeFilmContract } from "./contract-schema";

/** 一个可用片段（渲染行里 `DONE` 的那一行）。 */
export type ReadyShotRender = {
  /** 片段地址（`/api/generated/films/…`）。 */
  outputUrl: string;
  renderId: string;
  shotId: string;
};

/** 合成计划里的一镜。 */
export type ComposeSlice = {
  /** 本镜时长（= 时间轴切片帧数 / fps）。 */
  durationSec: number;
  outputUrl: string;
  renderId: string;
  shotId: string;
};

export type ComposePlan = {
  /** 期望成片时长（各切片时长之和 = totalFrames / fps）。 */
  expectedDurationSec: number;
  /** ffmpeg concat 的输入顺序。 */
  slices: Array<ComposeSlice>;
};

export type ComposePlanIssue = {
  message: string;
  path: string;
};

export type ComposePlanResult = {
  issues: Array<ComposePlanIssue>;
  plan: ComposePlan | null;
};

/** 按 timeline 顺序排片段；缺镜 / 多镜 / 重复 / fps 非法都带字段路径报出来。 */
export function planCodeFilmCompose(
  contract: CodeFilmContract,
  renders: Array<ReadyShotRender>,
): ComposePlanResult {
  const issues: Array<ComposePlanIssue> = [];
  const fps = contract.meta.fps;
  if (!Number.isFinite(fps) || fps <= 0) {
    return {
      issues: [{ message: `fps ${String(fps)} 不合法，无法合成`, path: "meta.fps" }],
      plan: null,
    };
  }

  const byShot = new Map<string, ReadyShotRender>();
  for (const [i, render] of renders.entries()) {
    if (byShot.has(render.shotId)) {
      issues.push({
        message: `镜头 ${render.shotId} 有多个可用片段，只能采用一版`,
        path: `renders[${i}].shotId`,
      });
      continue;
    }
    if (render.outputUrl.trim() === "") {
      issues.push({ message: `片段地址为空：${render.renderId}`, path: `renders[${i}].outputUrl` });
      continue;
    }
    byShot.set(render.shotId, render);
  }

  const slices: Array<ComposeSlice> = [];
  const used = new Set<string>();
  for (const [i, slice] of contract.timeline.shots.entries()) {
    const shot = contract.shots.find((candidate) => candidate.id === slice.shotId);
    if (shot === undefined) {
      issues.push({
        message: `时间轴引用了不存在的镜头 ${slice.shotId}`,
        path: `timeline.shots[${i}].shotId`,
      });
      continue;
    }
    const render = byShot.get(slice.shotId);
    if (render === undefined) {
      issues.push({
        message: `镜头 ${slice.shotId} 还没有可用的渲染产物（先渲染并采用一版）`,
        path: `timeline.shots[${i}].shotId`,
      });
      continue;
    }
    used.add(slice.shotId);
    slices.push({
      durationSec: (slice.endFrame - slice.startFrame) / fps,
      outputUrl: render.outputUrl,
      renderId: render.renderId,
      shotId: slice.shotId,
    });
  }

  for (const [i, render] of renders.entries()) {
    if (!used.has(render.shotId)) {
      issues.push({
        message: `片段 ${render.renderId} 的镜头 ${render.shotId} 不在时间轴里`,
        path: `renders[${i}].shotId`,
      });
    }
  }

  if (issues.length > 0) {
    return { issues, plan: null };
  }
  const totalFrames = contract.timeline.totalFrames;
  const expectedDurationSec =
    Number.isFinite(totalFrames) && totalFrames > 0
      ? totalFrames / fps
      : slices.reduce((sum, slice) => sum + slice.durationSec, 0);
  return { issues: [], plan: { expectedDurationSec, slices } };
}
