"use client";

/**
 * 媒体查看器的**外壳**：弹窗 / 头部（标题、尺寸、时长、缩放工具）/ 可缩放画布 /
 * 底部提示，图片与视频共用一份（§12.12：两份查看器逐行重合 80% 会撞孪生对硬闸）。
 *
 * 分工：本文件拥有「看全一个媒体」的骨架与缩放交互（`use-media-zoom-pan`）；
 * 调用处只决定「里面放什么」（`renderMedia`：`MediaThumbnail` 的图片或视频形态）
 * 与几段文案。滚动容器 / 内层 ref / 指针与滚轮事件都在这里，调用处不再自己接线。
 *
 * 刻意不做旋转 / 翻转 / 下载与相邻媒体切换：那是另一件事，塞进来会变成半成品编辑器。
 */

import { Maximize2, Minus, Plus, X } from "lucide-react";
import type React from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";
import { SelectChip } from "~/components/ui/select-chip";
import { useMediaZoomPan } from "~/components/ui/use-media-zoom-pan";
import type { NaturalSize } from "~/lib/media/natural-size";

/** 画布内单边留白（px）：媒体不贴边，也参与「适应窗口」的可视区折算。 */
export const MEDIA_VIEWER_PADDING = 16;

export type MediaViewerFrameProps = {
  /** 弹窗主体的高度 class（图片与视频的尺寸上限不同）。 */
  bodyHeightClass: string;
  /** 读屏用的一句话（`DialogDescription`）。 */
  description: string;
  /** 底部左侧提示（操作说明）。 */
  footerHint: string;
  /** 底部右侧提示（如静音 / Esc）。 */
  footerRight: string;
  /** 头部左侧图标（图片 / 视频各一枚）。 */
  icon: React.ReactNode;
  /** 弹窗标题。 */
  label: string;
  /** 额外元数据（视频的时长）；没有就不渲染。 */
  meta?: React.ReactNode;
  /** 媒体自然尺寸；`null` = 还没读到（解码 / 元数据未到）。 */
  naturalSize: NaturalSize | null;
  onClose: () => void;
  /** 弹窗宽度 class（图片与视频的上限不同）。 */
  popupClassName: string;
  /** 渲染媒体本身；拿到当前缩放倍数用于给像素宽高。 */
  renderMedia: (input: { scale: number }) => React.ReactNode;
  /** 原始像素尺寸文案；`null` = 还没读到。 */
  sizeText: string | null;
  /** `data-slot` / `data-testid` 前缀（`image-viewer` / `video-viewer`）。 */
  testId: string;
};

/**
 * 受控媒体查看器的骨架：关闭（Esc / 点遮罩 / 右上角 ✕）统一走 `onClose`。
 */
export const MediaViewerFrame = ({
  bodyHeightClass,
  description,
  footerHint,
  footerRight,
  icon,
  label,
  meta,
  naturalSize,
  onClose,
  popupClassName,
  renderMedia,
  sizeText,
  testId,
}: MediaViewerFrameProps) => {
  const {
    contentRef,
    dragEnabled,
    handlePointerCancel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    scrollerRef,
    zoom,
  } = useMediaZoomPan({ naturalSize, padding: MEDIA_VIEWER_PADDING });
  const modeLabel =
    zoom.mode === "fit" ? "适应窗口" : zoom.mode === "actual" ? "原始大小" : "自定义缩放";

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        className="bg-transparent p-0 ring-0"
        data-slot={testId}
        popupClassName={popupClassName}
        showCloseButton={false}
      >
        <div
          className={`border-border bg-panel flex flex-col overflow-hidden rounded-2xl border ${bodyHeightClass}`}
        >
          <div className="border-border-subtle flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-ink-muted flex shrink-0 items-center">{icon}</span>
              <Hint label={label}>
                <DialogTitle className="text-ink min-w-0 truncate text-sm font-semibold">
                  {label}
                </DialogTitle>
              </Hint>
              {sizeText !== null && (
                <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">{sizeText}</span>
              )}
              {meta}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Hint label="缩小">
                <Button
                  aria-label="缩小"
                  className="text-ink-muted hover:text-ink rounded-md"
                  onClick={zoom.zoomOut}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Minus data-icon="inline-start" size={14} />
                </Button>
              </Hint>
              <span
                className="text-ink-muted text-2xs w-12 text-center tabular-nums"
                data-testid={`${testId}-percent`}
              >
                {zoom.percent}%
              </span>
              <Hint label="放大">
                <Button
                  aria-label="放大"
                  className="text-ink-muted hover:text-ink rounded-md"
                  onClick={zoom.zoomIn}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Plus data-icon="inline-start" size={14} />
                </Button>
              </Hint>
              {/* 缩放档位「一排里选一个」走 SelectChip（规范 16 §16.2.4.75）。 */}
              <div aria-label="缩放档位" className="flex items-center gap-0.5" role="radiogroup">
                <SelectChip
                  className="gap-1 px-2 py-1"
                  onClick={zoom.fit}
                  selected={zoom.mode === "fit"}
                  shape="compact"
                >
                  适应窗口
                </SelectChip>
                <SelectChip
                  className="gap-1 px-2 py-1"
                  onClick={zoom.actualSize}
                  selected={zoom.mode === "actual"}
                  shape="compact"
                >
                  <Maximize2 data-icon="inline-start" size={11} />
                  原始大小
                </SelectChip>
              </div>
              <Hint label="关闭">
                <Button
                  aria-label="关闭"
                  className="text-ink-muted hover:text-ink rounded-md"
                  onClick={onClose}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X data-icon="inline-start" size={15} />
                </Button>
              </Hint>
            </div>
          </div>

          {/* 画布：双击切换适应窗口 / 原始大小；滚轮与拖拽见共用 hook。 */}
          <div
            className={`bg-canvas-deep relative min-h-0 flex-1 touch-none overflow-auto overscroll-contain ${
              dragEnabled ? "cursor-grab active:cursor-grabbing" : ""
            }`}
            data-testid={`${testId}-canvas`}
            onDoubleClick={zoom.toggleFitActual}
            onPointerCancel={handlePointerCancel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            ref={scrollerRef}
          >
            {/* 内层用 `w-max min-w-full h-max min-h-full` + 居中：媒体比可视区小时
                居中显示，比可视区大时内层恰好等于媒体宽/高，`justify-center` 不再
                产生偏移（经典 flex 居中会裁掉溢出内容的左/上边缘）。 */}
            <div
              className="flex h-max min-h-full w-max min-w-full items-center justify-center"
              data-testid={`${testId}-content`}
              ref={contentRef}
              style={{ padding: MEDIA_VIEWER_PADDING }}
            >
              {renderMedia({ scale: zoom.scale })}
            </div>
          </div>

          <div className="border-border-subtle text-ink-fainter text-2xs flex h-8 shrink-0 items-center justify-between gap-3 border-t px-4">
            <span className="truncate">{footerHint}</span>
            <span className="shrink-0" data-testid={`${testId}-mode`}>
              {modeLabel}
            </span>
            <span className="shrink-0">{footerRight}</span>
          </div>
        </div>

        <DialogDescription className="sr-only">{description}</DialogDescription>
      </DialogContent>
    </Dialog>
  );
};
