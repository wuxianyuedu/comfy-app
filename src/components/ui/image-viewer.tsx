"use client";

/**
 * ImageViewer —— 「把一张图看全」的通用出口（规范 16 §16.2.3；缩略图 / 失败兜底复用 §16.2.4.21 的 `MediaThumbnail`）。用法：`<ViewableImage>` 缩略图 + 点开，或受控 `<ImageViewer>`。
 * 滚轮缩放以光标为锚点；拖拽期间只改 transform、松手才写滚动偏移（逐帧写 `scrollLeft` 是主线程滚动，大图 120Hz 明显卡顿）。1:1 直接按像素给宽高，不用 `transform: scale`；Esc / 遮罩 / 关闭走 `ui/dialog`。
 * 刻意不做旋转 / 翻转 / 下载与相邻图切换：那是另一件事，塞进来会变成半成品编辑器。
 */

import { useState } from "react";
import { Maximize2, Minus, Plus, X, ZoomIn } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail, type MediaFallback } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { useMediaZoomPan } from "~/components/ui/use-media-zoom-pan";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";

/** 画布内单边留白（px）：图片不贴边，也参与「适应窗口」的可视区折算。 */
const VIEWPORT_PADDING = 16;

/** 弹窗尺寸：贴视口但留出四周余量，且不挡住底部状态栏。
 *  上限给足（2400×1300）：宽屏 / 4K 下 1400×880 会在两侧留出大片死区、
 *  图片几乎没「看大」，底部还会因画布高度不足溢出滚动条（ISSUE #4944）；
 *  小屏由 `min()` 的 96vw / 90vh 兜底，不受上限影响。 */
const VIEWER_POPUP_WIDTH = "w-[min(96vw,2400px)]";
const VIEWER_BODY_HEIGHT = "h-[min(90vh,1300px)]";

export type ImageViewerProps = {
  alt?: string;
  /** 弹窗标题；缺省回退到 `alt`，再回退到一句通用文案。 */
  label?: string;
  /** 关闭（Esc / 点遮罩 / 右上角 ✕ 都走它）。 */
  onClose: () => void;
  /** 要查看的图片地址；`null` 时组件不渲染（调用处据此表达「关着」）。 */
  src: string | null;
};

/**
 * 受控的图片查看器。渲染时 `src` 必须有值 —— 需要「关着」的调用处传 `null`。
 */
export function ImageViewer({ src, alt = "", label, onClose }: ImageViewerProps) {
  /* 已解码图片的尺寸与它对应的地址：地址换了旧尺寸立刻失效（否则新图会先按
   * 上一张的尺寸渲染一帧，尺寸差得远时肉眼可见地跳一下）。 */
  const [loaded, setLoaded] = useState<{
    size: NaturalSize;
    src: string;
  } | null>(null);
  const natural = loaded?.src === src ? loaded.size : null;

  /* 缩放 / 滚轮 / 拖拽的交互全部共用 `use-media-zoom-pan`（视频查看器是同一份）；
   * 本文件只保留「画布长什么样、工具栏怎么排」。 */
  const {
    contentRef,
    dragEnabled,
    handlePointerCancel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    scrollerRef,
    zoom,
  } = useMediaZoomPan({ naturalSize: natural, padding: VIEWPORT_PADDING });
  const naturalWidth = natural?.width ?? null;
  const naturalHeight = natural?.height ?? null;

  if (src === null || src === "") {
    return null;
  }

  const title = firstText(label, alt) ?? "图片查看";
  /* 尺寸未知（解码中）时先按「不超过可视区」显示，读到自然尺寸再切成像素尺寸
   * —— 直接按 1:1 渲染会让大图在第一帧撑出容器，看着像抖了一下。 */
  const mediaStyle =
    naturalWidth !== null && naturalHeight !== null
      ? {
          width: Math.round(naturalWidth * zoom.scale),
          height: Math.round(naturalHeight * zoom.scale),
        }
      : undefined;
  const mediaClass =
    mediaStyle === undefined
      ? "block max-h-full max-w-full object-contain select-none"
      : "block max-h-none max-w-none select-none";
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
        data-slot="image-viewer"
        popupClassName={VIEWER_POPUP_WIDTH}
        showCloseButton={false}
      >
        <div
          className={`border-border bg-panel flex flex-col overflow-hidden rounded-2xl border ${VIEWER_BODY_HEIGHT}`}
        >
          <div className="border-border-subtle flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <ZoomIn aria-hidden="true" className="text-ink-muted shrink-0" size={15} />
              <Hint label={title}>
                <DialogTitle className="text-ink min-w-0 truncate text-sm font-semibold">
                  {title}
                </DialogTitle>
              </Hint>
              {naturalWidth !== null && naturalHeight !== null && (
                <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">
                  {naturalWidth} × {naturalHeight}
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
                data-testid="image-viewer-percent"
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
              {/* 缩放档位「一排里选一个」走 SelectChip（规范 16 §16.2.4.75）。旧形态手搓三元 + `bg-surface-2`，且没钉字色悬停，`ghost` 的 `hover:text-foreground` 会把已选中那枚字色翻回未选中档。
                  注意 `zoom.mode` 还有第三种 `manual`（滚轮 / ± 按钮缩出来的自由倍数）—— 那时两枚都不选中，正是单选组「可以都不选」的合法状态（双击画布会收回前两档）。 */}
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

          {/* 画布：双击切换适应窗口 / 原始大小；滚轮与拖拽见上方 handler。 */}
          <div
            className={`bg-canvas-deep relative min-h-0 flex-1 touch-none overflow-auto overscroll-contain ${
              dragEnabled ? "cursor-grab active:cursor-grabbing" : ""
            }`}
            data-testid="image-viewer-canvas"
            onDoubleClick={zoom.toggleFitActual}
            onPointerCancel={handlePointerCancel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            ref={scrollerRef}
          >
            {/* 内层用 `w-max min-w-full h-max min-h-full` + 居中：图比可视区小时
                居中显示，比可视区大时内层恰好等于图宽/高，`justify-center` 不再
                产生偏移（经典 flex 居中会裁掉溢出内容的左/上边缘）。 */}
            <div
              className="flex h-max min-h-full w-max min-w-full items-center justify-center"
              data-testid="image-viewer-content"
              ref={contentRef}
              style={{ padding: VIEWPORT_PADDING }}
            >
              <MediaThumbnail
                alt={alt}
                className={mediaClass}
                draggable={false}
                fallback={<span className="text-ink-fainter text-xs">图片不可用</span>}
                onLoad={(media) => {
                  const size = readNaturalSize(media);
                  if (size) {
                    setLoaded({ src, size });
                  }
                }}
                src={src}
                style={mediaStyle}
              />
            </div>
          </div>

          <div className="border-border-subtle text-ink-fainter text-2xs flex h-8 shrink-0 items-center justify-between gap-3 border-t px-4">
            <span className="truncate">
              滚轮缩放 · 放大后拖拽平移 · 双击切换适应窗口 / 原始大小
            </span>
            <span className="shrink-0" data-testid="image-viewer-mode">
              {modeLabel}
            </span>
          </div>
        </div>

        <DialogDescription className="sr-only">
          图片查看器：可缩放、拖拽平移，按 Esc 关闭
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 取第一个「真的给了」的文案：空串与只有空白都算没给。`label ?? alt` 会让 `label=""` 挡住 `alt`，
 * 而 `label || alt` 会被 lint 判为该用 `??` —— 两者的差别恰是要表达的语义，故显式筛选。
 */
function firstText(...values: Array<string | undefined>): string | null {
  return values.find((value) => (value ?? "").trim() !== "") ?? null;
}

export type ViewableImageProps = {
  alt?: string;
  /** 缩略图自身的 class（与 `MediaThumbnail` 同义）。 */
  className?: string;
  /** 加载失败兜底（透传 `MediaThumbnail`）。 */
  fallback?: MediaFallback;
  /** 查看器标题；缺省用 `alt`。 */
  label?: string;
  src?: string | null;
  /** 缩略图上的提示文案（鼠标悬停）。 */
  title?: string;
};

/**
 * 缩略图 + 点开查看的组合形态：把原来的 `MediaThumbnail` 换成它即可获得
 * 查看器（键盘可达 —— 缩略图是按钮，回车 / 空格同样能打开）。
 */
export function ViewableImage({
  src,
  alt = "",
  className,
  label,
  fallback,
  title = "点击查看大图",
}: ViewableImageProps) {
  const [open, setOpen] = useState(false);
  if (src === undefined || src === null || src === "") {
    return null;
  }
  const name = firstText(label, alt);
  return (
    <>
      <Button
        aria-label={name !== null && name !== "" ? `查看大图：${name}` : "查看大图"}
        /* `h-full` 而不是 `h-auto`：调用处常在**有确定高度**的盒子里塞它
           （`aspect-square` 网格、定高缩略图位），缩略图的 `h-full` 要有参照
           才撑得满；父级高度是 auto 时 `h-full` 计算为 auto，行为不变。 */
        className="h-full w-full cursor-zoom-in rounded-xl p-0 hover:bg-transparent"
        onClick={() => {
          setOpen(true);
        }}
        title={title}
        variant="ghost"
      >
        <MediaThumbnail alt={alt} className={className} fallback={fallback} src={src} />
      </Button>
      {open && (
        <ImageViewer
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
