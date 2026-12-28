/**
 * 「ComfyUI 队列里有外部任务」的纯判据（执行器入队前探测与队列状态栏共用）。
 *
 * 官方 comfy-mcp（以及 ComfyUI 原生界面）会把 prompt 直接投进应用自己管理的那个
 * ComfyUI 实例，绕开应用的任务系统：没有任务行、没有历史 / 花费登记，还会和应用
 * 的串行任务抢同一张显卡。应用侧不改 ComfyUI 的队列（只提示、不驱逐），这里只做
 * 两件事：从 `/queue` 里挑出不属于本应用尚未收口任务的 prompt_id，并给出一句统一
 * 口径的提示文案。
 */

import { queueTraceSummary } from "./queue-summary";

/** 外部任务提示文案的统一前缀（浮窗据此把长说明从常驻行里识别出来，改挂悬停提示）。 */
export const EXTERNAL_QUEUE_NOTICE_PREFIX = "ComfyUI 里有外部任务";

/** `/queue` 快照里不属于 `ownPromptIds` 的 prompt_id（running 在前、pending 在后，去重）。 */
export function externalQueuePromptIds(
  queueSnapshot: unknown,
  ownPromptIds: Iterable<string>,
): Array<string> {
  const own = new Set(ownPromptIds);
  const { running, pending } = queueTraceSummary(queueSnapshot);
  return [...new Set([...running, ...pending])].filter((id) => !own.has(id));
}

/** 外部任务提示文案；没有外部任务返回 null（不占位）。 */
export function externalQueueNotice(count: number): string | null {
  if (count <= 0) {
    return null;
  }
  return `${EXTERNAL_QUEUE_NOTICE_PREFIX}（${String(count)} 个非本应用提交的 prompt）：它们绕开任务系统直投，不进任务历史 / 花费统计，还会与应用任务争抢同一张显卡；应用不会驱逐它们，请等它跑完或到 ComfyUI 原生界面处理。`;
}
