"use client";

/**
 * ImageViewer —— 「把一张图看全」的通用出口（规范 16 §16.2.3；缩略图 / 失败兜底复用 §16.2.4.21 的 `MediaThumbnail`）。用法：`<ViewableImage>` 缩略图 + 点开，或受控 `<ImageViewer>`。
 * 外壳（弹窗 / 头部 / 缩放工具 / 画布 / 底部提示）与视频查看器共用 `MediaViewerFrame`；
 * 本文件只决定「标题 / 元数据 / 里面放哪张图」。1:1 直接按像素给宽高，不用 `transform: scale`。
 * 刻意不做旋转 / 翻转 / 下载与相邻图切换：那是另一件事，塞进来会变成半成品编辑器。
 */

import { useState } from "react";
import { ZoomIn } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail, type MediaFallback } from "~/components/ui/media-thumbnail";
import { MediaViewerFrame } from "~/components/ui/media-viewer-frame";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";

/** 弹窗尺寸：贴视口但留出四周余量，且不挡住底部状态栏。
 *  上限给足（2400×1300）：宽屏 / 4K 下 1400×880 会在两侧留出大片死区、
 *  图片几乎没「看大」，底部还会因画布高度不足溢出滚动条（ISSUE #4944）；
 *  小屏由 `min()` 的 96vw / 90vh 兜底，不受上限影响。 */
const VIEWER_POPUP_WIDTH = "w-[min(96vw,2400px)]";
const VIEWER_BODY_HEIGHT = "h-[min(90vh,1300px)]";

export type ImageViewerProps = {
  alt?: string;
  /** 弹窗标题；缺省回退到 `alt`，再回退到一句通用文案。 */
  label?: string | undefined;
  /** 关闭（Esc / 点遮罩 / 右上角 ✕ 都走它）。 */
  onClose: () => void;
  /** 要查看的图片地址；`null` 时组件不渲染（调用处据此表达「关着」）。 */
  src: string | null;
};

/**
 * 受控的图片查看器。渲染时 `src` 必须有值 —— 需要「关着」的调用处传 `null`。
 */
export const ImageViewer = ({ src, alt = "", label, onClose }: ImageViewerProps) => {
  /* 已解码图片的尺寸与它对应的地址：地址换了旧尺寸立刻失效（否则新图会先按
   * 上一张的尺寸渲染一帧，尺寸差得远时肉眼可见地跳一下）。 */
  const [loaded, setLoaded] = useState<{
    size: NaturalSize;
    src: string;
  } | null>(null);
  const natural = loaded?.src === src ? loaded.size : null;

  if (src === null || src === "") {
    return null;
  }

  const title = firstText(label, alt) ?? "图片查看";
  const sizeText = natural ? `${natural.width} × ${natural.height}` : null;

  return (
    <MediaViewerFrame
      bodyHeightClass={VIEWER_BODY_HEIGHT}
      description="图片查看器：可缩放、拖拽平移，按 Esc 关闭"
      footerHint="滚轮缩放 · 放大后拖拽平移 · 双击切换适应窗口 / 原始大小"
      footerRight="Esc 关闭"
      icon={<ZoomIn aria-hidden="true" size={15} />}
      label={title}
      naturalSize={natural}
      onClose={onClose}
      popupClassName={VIEWER_POPUP_WIDTH}
      renderMedia={({ scale }) => {
        /* 尺寸未知（解码中）时先按「不超过可视区」显示，读到自然尺寸再切成像素尺寸
         * —— 直接按 1:1 渲染会让大图在第一帧撑出容器，看着像抖了一下。 */
        const style = natural
          ? {
              width: Math.round(natural.width * scale),
              height: Math.round(natural.height * scale),
            }
          : undefined;
        return (
          <MediaThumbnail
            alt={alt}
            className={
              style === undefined
                ? "block max-h-full max-w-full object-contain select-none"
                : "block max-h-none max-w-none select-none"
            }
            draggable={false}
            fallback={<span className="text-ink-fainter text-xs">图片不可用</span>}
            onLoad={(media) => {
              const size = readNaturalSize(media);
              if (size) {
                setLoaded({ src, size });
              }
            }}
            src={src}
            style={style}
          />
        );
      }}
      sizeText={sizeText}
      testId="image-viewer"
    />
  );
};

/**
 * 取第一个「真的给了」的文案：空串与只有空白都算没给。`label ?? alt` 会让 `label=""` 挡住 `alt`，
 * 而 `label || alt` 会被 lint 判为该用 `??` —— 两者的差别恰是要表达的语义，故显式筛选。
 */
function firstText(...values: Array<string | undefined>): string | null {
  return values.find((value) => (value ?? "").trim() !== "") ?? null;
}

export type ViewableImageProps = {
  alt?: string | undefined;
  /** 缩略图自身的 class（与 `MediaThumbnail` 同义）。 */
  className?: string | undefined;
  /** 加载失败兜底（透传 `MediaThumbnail`）。 */
  fallback?: MediaFallback;
  /** 查看器标题；缺省用 `alt`。 */
  label?: string | undefined;
  /** 加载成功时回调，拿到底层媒体元素（读自然尺寸 / 宽高比走这里，别自己摸 `naturalWidth`，与 `MediaThumbnail` 同口径；本组件恒为图片，实参即 `<img>`）。 */
  onLoad?: (media: HTMLImageElement | HTMLVideoElement) => void;
  src?: string | null;
  /** 缩略图上的提示文案（鼠标悬停）。 */
  title?: string;
};

/**
 * 缩略图 + 点开查看的组合形态：把原来的 `MediaThumbnail` 换成它即可获得
 * 查看器（键盘可达 —— 缩略图是按钮，回车 / 空格同样能打开）。
 */
export const ViewableImage = ({
  src,
  alt = "",
  className,
  label,
  fallback,
  onLoad,
  title = "点击查看大图",
}: ViewableImageProps) => {
  const [open, setOpen] = useState(false);
  /* 失败兜底（`MediaThumbnail` 默认占位）会在按钮里渲染可见文字「图片不可用」；
   * 可访问名必须把这句可见文字带上（WCAG 2.5.3 label in name，ISSUE #6371）。 */
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (src === undefined || src === null || src === "") {
    return null;
  }
  const failed = failedSrc === src && fallback === undefined;
  const name = firstText(label, alt);
  const baseName = name !== null && name !== "" ? `查看大图：${name}` : "查看大图";
  return (
    <>
      <Hint label={title}>
        <Button
          aria-label={failed ? `${baseName}（图片不可用）` : baseName}
          /* `h-full` 而不是 `h-auto`：调用处常在**有确定高度**的盒子里塞它
             （`aspect-square` 网格、定高缩略图位），缩略图的 `h-full` 要有参照
             才撑得满；父级高度是 auto 时 `h-full` 计算为 auto，行为不变。 */
          className="h-full w-full cursor-zoom-in rounded-xl p-0 hover:bg-transparent"
          onClick={() => {
            setOpen(true);
          }}
          variant="ghost"
        >
          <MediaThumbnail
            alt={alt}
            className={className}
            fallback={fallback}
            onLoad={onLoad}
            onLoadError={() => {
              setFailedSrc(src);
            }}
            src={src}
          />
        </Button>
      </Hint>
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
};
