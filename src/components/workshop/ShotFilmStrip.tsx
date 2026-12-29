"use client";

import { useMemo } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { displayValue } from "~/lib/display-value";
import { asRecord } from "~/lib/is-record";
import { normalizeReviewVerdict } from "~/lib/production/review-types";
import type { Shot } from "~/lib/workshop/types";
import { shotLabel } from "~/lib/workshop/shot-label";

import { shotFrameView } from "./shot-status-config";

/** 镜号统一成两位（`01`…`16`）：胶片带的意义是**扫**，宽度不齐就扫不动。 */
export function formatShotIndex(index: number): string {
  return shotLabel(index).padStart(2, "0");
}

/** 评审通过谓词（ISSUE #5251）：复用 `shot.review`，共享 DB 下另一个检出审过的镜头一眼可见。
 *  模块级纯函数 —— 既能进 useMemo 依赖稳定的计数，也能给每帧角标用，不写第二份。 */
function isReviewed(shot: Shot): boolean {
  return normalizeReviewVerdict(asRecord(shot)?.["review"])?.pass === true;
}

/**
 * 镜头胶片带 —— 一排到底的镜头总览，点一帧跳到那一镜：纵向镜头卡回答不了「16 镜跑到哪了、哪几镜挂了」，失败帧在带上是可见缺口。刻意不做：选中态
 *（没有「当前镜头」概念，语义是导航动作，不挂 `aria-selected`）与假进度（帧底那根条只表达状态，百分比在镜头卡里给真数）。
 */
export const ShotFilmStrip = ({
  layout = "strip",
  shots,
  onJump,
  selectedId,
}: {
  /** 版式：`strip` = 一排横向胶片带；`grid` = 铺满左列的镜头板（缩略图 + 状态标题）。 */
  layout?: "strip" | "grid";
  /** 跳到某一镜（由调用处决定是滚动定位还是同时展开那张卡）。 */
  onJump: (shot: Shot) => void;
  /** 选中某一镜（ISSUE #5324）：给了才渲染选中态，不给仍是纯导航胶片带。 */
  selectedId?: string | undefined;
  shots: Array<Shot>;
}) => {
  const doneCount = useMemo(() => shots.filter((shot) => shot.status === "done").length, [shots]);
  const failedCount = useMemo(
    () => shots.filter((shot) => shot.status === "failed").length,
    [shots],
  );
  const reviewedCount = useMemo(() => shots.filter(isReviewed).length, [shots]);

  if (shots.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="镜头胶片带"
      className="border-border bg-surface-1 rounded-xl border p-2"
      data-component="workshop-shot-filmstrip"
    >
      <div className="mb-1.5 flex items-baseline gap-2 px-0.5">
        {/* 不是章节标题，是一行的标签：整条带的可访问名由 section 的 aria-label 给。
            工坊有「标题元素不许硬写字号、档位归一档」的判据，这里本来也不该占一档。 */}
        <span className="text-ink-bright text-xs font-medium">镜头胶片带</span>
        <span className="text-ink-fainter text-2xs tabular-nums">
          {doneCount}/{shots.length} 镜成图
          {failedCount > 0 ? ` · ${failedCount} 镜失败` : ""}
          {reviewedCount > 0 ? ` · 评审通过 ${reviewedCount} 镜` : ""}
        </span>
      </div>

      {/* 横向滚动条走 `.custom-scrollbar`（globals.css 里那份），不自绘滚动条。
          `grid` 版式是镜头板：按可用宽度自动铺列，缩略图用 16:9，扫描面积大得多。 */}
      <div
        className={
          layout === "grid"
            ? "grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2"
            : "custom-scrollbar flex gap-1.5 overflow-x-auto pb-1"
        }
      >
        {shots.map((shot) => {
          const frame = shotFrameView(shot.status);
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
          const heading = shot.sceneHeading?.trim();
          const frameButton = (
            <Button
              aria-label={`跳到镜头 ${formatShotIndex(shot.index)}${heading ? ` · ${heading}` : ""} · ${frame.label}`}
              aria-selected={selectedId === undefined ? undefined : selectedId === shot.id}
              className={
                layout === "grid"
                  ? `relative aspect-video w-full overflow-hidden rounded-lg border p-0 transition-colors${
                      selectedId === shot.id
                        ? " border-primary ring-primary/40 ring-2"
                        : shot.status === "failed"
                          ? " border-destructive/50 bg-destructive/10"
                          : " border-border bg-subtle hover:bg-surface-2"
                    }`
                  : // 固定尺寸 + 不收缩：一帧被压扁，整条带子的对齐就没了。
                    // `p-0` 把按钮内边距让给封面；状态条贴在底边，不参与布局。
                    `relative size-16 shrink-0 overflow-hidden rounded-lg border p-0 transition-colors${
                      selectedId === shot.id
                        ? " border-primary ring-primary/40 ring-2"
                        : shot.status === "failed"
                          ? " border-destructive/50 bg-destructive/10"
                          : " border-border bg-subtle hover:bg-surface-2"
                    }`
              }
              onClick={() => {
                onJump(shot);
              }}
              type="button"
              variant="ghost"
            >
              {shot.imageUrl !== undefined && shot.imageUrl !== "" ? (
                <MediaThumbnail alt="" className="size-full object-cover" src={shot.imageUrl} />
              ) : (
                /* 还没有成图：给出镜号本身，而不是一个灰块 —— 空帧也要说得出
                   「这是第几镜、还没出图」。 */
                <span className="text-ink-fainter flex size-full items-center justify-center text-sm tabular-nums">
                  {formatShotIndex(shot.index)}
                </span>
              )}

              {/* 镜角标：有封面时盖在图上，仍要能看出是第几镜 */}
              {shot.imageUrl !== undefined && shot.imageUrl !== "" && (
                <span className="text-4xs absolute top-0.5 left-0.5 rounded bg-black/60 px-1 leading-4 text-white tabular-nums">
                  {formatShotIndex(shot.index)}
                </span>
              )}

              {isReviewed(shot) && (
                <Badge
                  aria-hidden
                  className="pointer-events-none absolute top-0.5 right-0.5"
                  size="xs"
                  tone="success"
                >
                  已评审
                </Badge>
              )}

              <span aria-hidden className={`absolute inset-x-0 bottom-0 h-1 ${frame.barClass}`} />
            </Button>
          );

          return layout === "grid" ? (
            <div className="flex min-w-0 flex-col gap-1" key={shot.id}>
              <Hint
                label={`#${formatShotIndex(shot.index)} ${heading || displayValue(null)} · ${frame.label}`}
              >
                {frameButton}
              </Hint>
              {/* 镜头板标题：镜号 + 状态，空帧也能一眼扫出「哪一镜还没出图 / 挂了」。 */}
              <div className="flex items-baseline justify-between gap-1 px-0.5">
                <span className="text-ink-bright text-2xs truncate tabular-nums">
                  #{formatShotIndex(shot.index)}
                </span>
                <span
                  className={`text-2xs shrink-0 ${shot.status === "failed" ? "text-destructive" : "text-ink-fainter"}`}
                >
                  {frame.label}
                </span>
              </div>
            </div>
          ) : (
            <Hint
              key={shot.id}
              label={`#${formatShotIndex(shot.index)} ${heading || displayValue(null)} · ${frame.label}`}
            >
              {frameButton}
            </Hint>
          );
        })}
      </div>
    </section>
  );
};
