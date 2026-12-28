/**
 * 工坊成片合成的就绪判据（纯函数，MCP / 应用执行器 / 成片管线共用）。
 *
 * 提交任务前先判「有没有镜头、镜头有没有可用片段引用」：
 * 零镜头或明显缺片段时直接回可行动错误，不建任务、不把 stage 推到 final_edit。
 */
export type ComposePlanReadinessSegment = {
  clipUrl: string | null;
  order: number;
  shotId: string;
};

export type ComposePlanReadinessLike = {
  segments: ReadonlyArray<ComposePlanReadinessSegment>;
};

export type ComposePlanGap = {
  order: number;
  reason: string;
  shotId: string;
};

export const NO_COMPOSE_SHOTS_ERROR = "没有可合成的镜头：请先完成分镜与视频片段";

/** 只判「片段引用本身不可用」的缺镜原因；文件存在性 / 远程可达性留给后台准备段。 */
export function missingClipReason(clipUrl: string | null | undefined): string | null {
  const ref = clipUrl?.trim() ?? "";
  if (ref === "") {
    return "没有视频片段（只有图片或尚未生成视频）";
  }
  if (ref.startsWith("task:")) {
    return `视频任务尚未完成（${ref}）`;
  }
  return null;
}

export function findStructuralMissingShots(plan: ComposePlanReadinessLike): Array<ComposePlanGap> {
  const missing: Array<ComposePlanGap> = [];
  for (const segment of plan.segments) {
    const reason = missingClipReason(segment.clipUrl);
    if (reason !== null) {
      missing.push({ order: segment.order, reason, shotId: segment.shotId });
    }
  }
  return missing;
}

export function formatMissingShotsMessage(missing: ReadonlyArray<ComposePlanGap>): string {
  const detail = missing
    .map((item) => `第 ${item.order} 镜（${item.shotId}）：${item.reason}`)
    .join("；");
  return `缺镜，无法合成成片：${detail}。请先补齐/重新生成这些镜头后重试`;
}

export function composePlanReadinessError(
  plan: ComposePlanReadinessLike,
  options: { requireClips?: boolean } = {},
): { error: string; missingShots: Array<ComposePlanGap> } | null {
  if (plan.segments.length === 0) {
    return { error: NO_COMPOSE_SHOTS_ERROR, missingShots: [] };
  }
  if (options.requireClips === false) {
    return null;
  }
  const missing = findStructuralMissingShots(plan);
  if (missing.length === 0) {
    return null;
  }
  return { error: formatMissingShotsMessage(missing), missingShots: missing };
}
