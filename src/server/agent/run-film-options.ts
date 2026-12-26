// run 上的成片选项 → createFilmFromProject 入参（逐镜视频 / 成片两个执行器共用）：
// 空值回落 undefined，让建片沿用项目 / 默认档（不把「未指定」传成空串盖掉项目视觉圣经）。
import type { ProductionRun } from "~/lib/production/run-types";

export function filmOptionsFromRun(run: ProductionRun) {
  return {
    visualBible: run.visualBible || undefined,
    negativeExtra: run.negativeExtra || undefined,
    styleSlug: run.skillSlug || run.styleSlug || undefined,
    size: run.size ?? undefined,
    fps: run.fps > 0 ? run.fps : undefined,
    ttsWorkflowId: run.ttsWorkflowId || undefined,
  };
}
