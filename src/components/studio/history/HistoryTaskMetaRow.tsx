"use client";

/* ── 卡片信息列底部的「尺寸 / 时长」行 ──
 * 尺寸 = 提交口径（比例 / 百万像素等，列表随行派生）叠上**实际像素**。
 * 实际像素有两个来源，按权威性排：
 *   ① 产物行的 `width` / `height`（执行收口时随产物落库，视频同样准）；
 *   ② 没有①时才走封面解码探针（与封面同 URL，走浏览器缓存，不新增请求）。
 * 多产物任务的其余产物尺寸可能不同 —— 如实只报封面这一张。
 * 缺哪项就不显示哪项。
 *
 * 入参收成一整行（而不是四枚散参）：调用点是六行 JSX 属性，收起来只剩一行。 */

import type { NaturalSize } from "~/lib/media/natural-size";

import type { TaskItem } from "./history-types";
import { useSizeLabel } from "./hooks/use-media-natural-size";

export const HistoryTaskMetaRow = ({ task }: { task: TaskItem }) => {
  const { cover, coverHeight, coverWidth } = task;
  const known: NaturalSize | null =
    typeof coverWidth === "number" &&
    coverWidth > 0 &&
    typeof coverHeight === "number" &&
    coverHeight > 0
      ? { height: coverHeight, width: coverWidth }
      : null;
  const label = useSizeLabel(task.sizeText ?? null, cover, known);
  const durationText = task.durationText ?? null;
  if (label === null && durationText === null) {
    return null;
  }
  return (
    <div className="text-ink-faint text-3xs flex min-w-0 flex-wrap items-center gap-x-2.5">
      {label !== null && <span className="truncate">尺寸 {label}</span>}
      {durationText !== null && <span>时长 {durationText}</span>}
    </div>
  );
};
