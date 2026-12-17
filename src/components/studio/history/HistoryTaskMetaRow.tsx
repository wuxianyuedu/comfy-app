"use client";

/* ── 卡片信息列底部的「尺寸 / 时长」行 ──
 * 尺寸 = 提交口径（比例 / 百万像素等，列表随行派生）叠上封面实测像素：封面是
 * 产物图本身 / 视频首帧，实测值经 useSizeLabel 走浏览器缓存读出，不新增请求。
 * 多产物任务的其余产物尺寸可能不同 —— 如实只报封面这一张。
 * 缺哪项就不显示哪项。 */

import { useSizeLabel } from "./hooks/use-media-natural-size";

export const HistoryTaskMetaRow = ({
  cover,
  durationText,
  sizeText,
}: {
  cover: string | null;
  durationText: string | null;
  sizeText: string | null;
}) => {
  const label = useSizeLabel(sizeText, cover);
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
