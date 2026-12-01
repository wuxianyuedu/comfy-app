"use client";

/**
 * VideoViewer —— 「把一个视频看全」的通用出口（规范 16 §16.2.4.21：媒体渲染复用 `MediaThumbnail`）。
 * 用法：`<ViewableVideo>` 缩略图 + 点开，或受控 `<VideoViewer>`。
 * 播放 / 进度 / 音量 / 全屏都交给系统原生控件，本组件只负责「给足画布 + 标题 / 尺寸 / 时长读数 +
 * 统一关闭出口」（Esc / 点遮罩 / 右上角 ✕ 都走 `ui/dialog`）。
 * 刻意不做剪辑、转码、逐帧步进与播放列表：那是编辑器，不是查看器（与 `ui/image-viewer` 同一取舍）。
 */

import { useState } from "react";
import { Film, Maximize2, Minus, Play, Plus, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail, type MediaFallback } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { useMediaZoomPan } from "~/components/ui/use-media-zoom-pan";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";
import { formatDurationMs } from "~/lib/time-format";

/** 画布内单边留白（px）：视频不贴边，也参与「适应窗口」的可视区折算（与图片查看器同口径）。 */
const VIEWPORT_PADDING = 16;

/** 弹窗尺寸：贴视口但留出四周余量。视频以「完整画面」为先，宽度上限给到 1800px。 */
const VIEWER_POPUP_WIDTH = "w-[min(96vw,1800px)]";
const VIEWER_BODY_HEIGHT = "h-[min(90vh,1000px)]";

/** 视频加载失败的兜底：与调用处的盒子同尺寸，不留空洞、不跳布局（§16.2.4.21）。 */
const VIDEO_FALLBACK = (
  <span className="text-ink-fainter bg-canvas-deep flex h-full w-full items-center justify-center text-xs">
    视频不可用
  </span>
);

/** 已读到的视频元数据；地址换了旧读数立刻失效（与 `ImageViewer` 同一口径）。 */
type VideoMeta = {
  durationMs: number | null;
  size: NaturalSize | null;
  src: string;
};

export type VideoViewerProps = {
  alt?: string;
  /** 弹窗标题；缺省回退到 `alt`，再回退到一句通用文案。 */
  label?: string;
  /** 关闭（Esc / 点遮罩 / 右上角 ✕ 都走它）。 */
  onClose: () => void;
  /** 要查看的视频地址；`null` 时组件不渲染（调用处据此表达「关着」）。 */
  src: string | null;
};

/**
 * 受控的视频查看器。渲染时 `src` 必须有值 —— 需要「关着」的调用处传 `null`。
 */
export function VideoViewer({ src, alt = "", label, onClose }: VideoViewerProps) {
  const [loaded, setLoaded] = useState<VideoMeta | null>(null);
  const meta = loaded?.src === src ? loaded : null;

  /* 元数据在 `loadeddata` / `durationchange` 两个时刻都可能补全：前者给尺寸，
   * 后者在流式源上把时长补上（只认一次 `loadeddata` 会在部分源上读到 NaN）。 */
  const capture = (media: HTMLImageElement | HTMLVideoElement) => {
    if (src === null || src === "") {
      return;
    }
    const duration = "duration" in media ? media.duration : Number.NaN;
    setLoaded({
      src,
      size: readNaturalSize(media),
      durationMs: Number.isFinite(duration) && duration > 0 ? duration * 1000 : null,
    });
  };

  /* 缩放 / 滚轮 / 拖拽与图片查看器共用 `use-media-zoom-pan`：滚轮锚点、滚动位置对齐、
   * 拖拽节流都不是第二份。视频多一层「没放大时不接管指针」，保证点击画面仍能播放 / 暂停。 */
  const {
    contentRef,
    dragEnabled,
    handlePointerCancel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    scrollerRef,
    zoom,
  } = useMediaZoomPan({ naturalSize: meta?.size ?? null, padding: VIEWPORT_PADDING });

  if (src === null || src === "") {
    return null;
  }

  const title = firstText(label, alt) ?? "视频查看";
  const sizeText = meta?.size ? `${meta.size.width} × ${meta.size.height}` : null;
  const durationText = formatDurationMs(meta?.durationMs ?? null);
  /* 尺寸未知时先按「不超过可视区」显示，读到自然尺寸再切成像素尺寸（与图片查看器同口径）。 */
  const mediaStyle = meta?.size
    ? {
        width: Math.round(meta.size.width * zoom.scale),
        height: Math.round(meta.size.height * zoom.scale),
      }
    : undefined;
  const mediaClass =
    mediaStyle === undefined
      ? "block max-h-full max-w-full rounded-lg"
      : "block max-h-none max-w-none rounded-lg";
  const modeLabel =
    zoom.mode === "fit" ? "适应窗口" : zoom.mode === "actual" ? "原始大小" : "自定义缩放";

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open
    >
      <DialogContent
        className="bg-transparent p-0 ring-0"
        data-slot="video-viewer"
        popupClassName={VIEWER_POPUP_WIDTH}
        showCloseButton={false}
      >
        <div
          className={`border-border bg-panel flex flex-col overflow-hidden rounded-2xl border ${VIEWER_BODY_HEIGHT}`}
        >
          <div className="border-border-subtle flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Film aria-hidden="true" className="text-ink-muted shrink-0" size={15} />
              <Hint label={title}>
                <DialogTitle className="text-ink min-w-0 truncate text-sm font-semibold">
                  {title}
                </DialogTitle>
              </Hint>
              {sizeText !== null && (
                <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">{sizeText}</span>
              )}
              {durationText !== null && (
                <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">
                  {durationText}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                aria-label="缩小"
                className="text-ink-muted hover:text-ink rounded-md"
                onClick={zoom.zoomOut}
                size="icon-sm"
                title="缩小"
                variant="ghost"
              >
                <Minus data-icon="inline-start" size={14} />
              </Button>
              <span
                className="text-ink-muted text-2xs w-12 text-center tabular-nums"
                data-testid="video-viewer-percent"
              >
                {zoom.percent}%
              </span>
              <Button
                aria-label="放大"
                className="text-ink-muted hover:text-ink rounded-md"
                onClick={zoom.zoomIn}
                size="icon-sm"
                title="放大"
                variant="ghost"
              >
                <Plus data-icon="inline-start" size={14} />
              </Button>
              {/* 缩放档位「一排里选一个」走 SelectChip（与图片查看器同一形态）。 */}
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
              <Button
                aria-label="关闭"
                className="text-ink-muted hover:text-ink rounded-md"
                onClick={onClose}
                size="icon-sm"
                title="关闭"
                variant="ghost"
              >
                <X data-icon="inline-start" size={15} />
              </Button>
            </div>
          </div>

          {/* 画布：视频完整显示（`object-contain`）并由原生控件接管播放 / 进度 / 音量 / 全屏；
              放大 / 拖拽 / 滚轮见共用 hook（`use-media-zoom-pan`）。 */}
          <div
            className={`bg-canvas-deep relative min-h-0 flex-1 touch-none overflow-auto overscroll-contain ${
              dragEnabled ? "cursor-grab active:cursor-grabbing" : ""
            }`}
            data-testid="video-viewer-canvas"
            onDoubleClick={zoom.toggleFitActual}
            onPointerCancel={handlePointerCancel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            ref={scrollerRef}
          >
            <div
              className="flex h-max min-h-full w-max min-w-full items-center justify-center"
              data-testid="video-viewer-content"
              ref={contentRef}
              style={{ padding: VIEWPORT_PADDING }}
            >
              <MediaThumbnail
                alt={alt}
                as="video"
                autoPlay
                className={mediaClass}
                controls
                draggable={false}
                fallback={VIDEO_FALLBACK}
                muted
                onDurationChange={(event) => {
                  capture(event.currentTarget);
                }}
                onLoad={capture}
                preload="auto"
                src={src}
                style={mediaStyle}
              />
            </div>
          </div>

          <div className="border-border-subtle text-ink-fainter text-2xs flex h-8 shrink-0 items-center justify-between gap-3 border-t px-4">
            <span className="truncate">
              原生控件：播放 / 进度 / 音量 / 全屏 · 滚轮缩放 · 放大后拖拽平移 · 双击切换适应窗口 /
              原始大小
            </span>
            <span className="shrink-0" data-testid="video-viewer-mode">
              {modeLabel}
            </span>
            <span className="shrink-0">静音打开，可在控件里开声音 · Esc 关闭</span>
          </div>
        </div>

        <DialogDescription className="sr-only">
          视频查看器：原生控件可播放、拖动进度与全屏；可缩放、拖拽平移，按 Esc 关闭
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 取第一个「真的给了」的文案：空串与只有空白都算没给（与 `ImageViewer` 同一口径）。
 */
function firstText(...values: Array<string | undefined>): string | null {
  return values.find((value) => (value ?? "").trim() !== "") ?? null;
}

export type ViewableVideoProps = {
  alt?: string;
  /** 缩略图是否自动循环播放；默认 true（列表里当封面用，与图片缩略图同区位）。 */
  autoPlay?: boolean;
  /** 缩略图自身的 class（与 `MediaThumbnail` 同义）。 */
  className?: string;
  /** 加载失败兜底（透传 `MediaThumbnail`）；缺省用「视频不可用」占位。 */
  fallback?: MediaFallback;
  /** 查看器标题；缺省用 `alt`。 */
  label?: string;
  /** 循环播放；默认 true。 */
  loop?: boolean;
  src?: string | null;
  /** 缩略图上的提示文案（鼠标悬停）。 */
  title?: string;
};

/**
 * 缩略图 + 点开查看的组合形态：把原来的 `MediaThumbnail` 换成它即可获得
 * 视频查看器（键盘可达 —— 缩略图是按钮，回车 / 空格同样能打开）。
 */
export function ViewableVideo({
  src,
  alt = "",
  autoPlay = true,
  className,
  fallback,
  label,
  loop = true,
  title = "点击查看视频",
}: ViewableVideoProps) {
  const [open, setOpen] = useState(false);
  if (src === undefined || src === null || src === "") {
    return null;
  }
  const name = firstText(label, alt);
  return (
    <>
      <Button
        aria-label={name === null || name === "" ? "查看视频" : `查看视频：${name}`}
        className="group relative h-full w-full cursor-pointer rounded-xl p-0 hover:bg-transparent"
        onClick={() => {
          setOpen(true);
        }}
        title={title}
        variant="ghost"
      >
        <MediaThumbnail
          alt={alt}
          as="video"
          autoPlay={autoPlay}
          className={className}
          draggable={false}
          fallback={fallback ?? VIDEO_FALLBACK}
          loop={loop}
          muted
          src={src}
        />
        {/* 常驻的播放徽标：视频缩略图本身就在播，用户需要一眼看出「点开是查看器」而不是再播一次。 */}
        <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="bg-canvas-deep/70 text-ink-bright flex size-9 items-center justify-center rounded-full transition-transform duration-150 group-hover:scale-110">
            <Play data-icon="inline-start" size={15} />
          </span>
        </span>
      </Button>
      {open && (
        <VideoViewer
          alt={alt}
          label={name ?? undefined}
          onClose={() => {
            setOpen(false);
          }}
          src={src}
        />
      )}
    </>
  );
}
