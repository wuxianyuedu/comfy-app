"use client";

/**
 * VideoViewer —— 「把一个视频看全」的通用出口（规范 16 §16.2.4.21：媒体渲染复用 `MediaThumbnail`）。
 * 用法：`<ViewableVideo>` 缩略图 + 点开，或受控 `<VideoViewer>`。
 * 外壳（弹窗 / 头部 / 缩放工具 / 画布 / 底部提示）与图片查看器共用 `MediaViewerFrame`；
 * 播放 / 进度 / 音量 / 全屏仍交给系统原生控件，本文件只决定「标题 / 元数据 / 里面放哪个视频」。
 * 刻意不做剪辑、转码、逐帧步进与播放列表：那是编辑器，不是查看器（与 `ui/image-viewer` 同一取舍）。
 */

import { useEffect, useRef, useState } from "react";
import { Film, Play } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail, type MediaFallback } from "~/components/ui/media-thumbnail";
import { MediaViewerFrame } from "~/components/ui/media-viewer-frame";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";
import { formatDurationMs } from "~/lib/time-format";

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
  label?: string | undefined;
  /** 关闭（Esc / 点遮罩 / 右上角 ✕ 都走它）。 */
  onClose: () => void;
  /** 要查看的视频地址；`null` 时组件不渲染（调用处据此表达「关着」）。 */
  src: string | null;
};

/**
 * 受控的视频查看器。渲染时 `src` 必须有值 —— 需要「关着」的调用处传 `null`。
 */
export const VideoViewer = ({ src, alt = "", label, onClose }: VideoViewerProps) => {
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

  if (src === null || src === "") {
    return null;
  }

  const title = firstText(label, alt) ?? "视频查看";
  const sizeText = meta?.size ? `${meta.size.width} × ${meta.size.height}` : null;
  const durationText = formatDurationMs(meta?.durationMs ?? null);

  return (
    <MediaViewerFrame
      bodyHeightClass={VIEWER_BODY_HEIGHT}
      description="视频查看器：原生控件可播放、拖动进度与全屏；可缩放、拖拽平移，按 Esc 关闭"
      footerHint="原生控件：播放 / 进度 / 音量 / 全屏 · 滚轮缩放 · 放大后拖拽平移 · 双击切换适应窗口 / 原始大小"
      footerRight="静音打开，可在控件里开声音 · Esc 关闭"
      icon={<Film aria-hidden="true" size={15} />}
      label={title}
      meta={
        durationText === null ? undefined : (
          <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">{durationText}</span>
        )
      }
      naturalSize={meta?.size ?? null}
      onClose={onClose}
      popupClassName={VIEWER_POPUP_WIDTH}
      renderMedia={({ scale }) => {
        /* 尺寸未知时先按「不超过可视区」显示，读到自然尺寸再切成像素尺寸（与图片查看器同口径）。 */
        const style = meta?.size
          ? {
              width: Math.round(meta.size.width * scale),
              height: Math.round(meta.size.height * scale),
            }
          : undefined;
        return (
          <MediaThumbnail
            alt={alt}
            as="video"
            autoPlay
            className={
              style === undefined
                ? "block max-h-full max-w-full rounded-lg"
                : "block max-h-none max-w-none rounded-lg"
            }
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
            style={style}
          />
        );
      }}
      sizeText={sizeText}
      testId="video-viewer"
    />
  );
};

/**
 * 取第一个「真的给了」的文案：空串与只有空白都算没给（与 `ImageViewer` 同一口径）。
 */
function firstText(...values: Array<string | undefined>): string | null {
  return values.find((value) => (value ?? "").trim() !== "") ?? null;
}

export type ViewableVideoProps = {
  alt?: string;
  /** 缩略图是否自动播放；默认 false（网格 / 列表里显示首帧，避免多视频同时解码）。
   *  需要自动预览的单个主预览显式传 true；自动播放时会随视口与页面可见性暂停。 */
  autoPlay?: boolean;
  /** 缩略图自身的 class（与 `MediaThumbnail` 同义）。 */
  className?: string;
  /** 加载失败兜底（透传 `MediaThumbnail`）；缺省用「视频不可用」占位。 */
  fallback?: MediaFallback;
  /** 查看器标题；缺省用 `alt`。 */
  label?: string;
  /** 循环播放；默认 false。 */
  loop?: boolean;
  src?: string | null;
  /** 缩略图上的提示文案（鼠标悬停）。 */
  title?: string;
};

/**
 * 缩略图 + 点开查看的组合形态：把原来的 `MediaThumbnail` 换成它即可获得
 * 视频查看器（键盘可达 —— 缩略图是按钮，回车 / 空格同样能打开）。
 */
export const ViewableVideo = ({
  src,
  alt = "",
  autoPlay = false,
  className,
  fallback,
  label,
  loop = false,
  title = "点击查看视频",
}: ViewableVideoProps) => {
  const [open, setOpen] = useState(false);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!autoPlay) {
      return;
    }
    const el = thumbRef.current;
    if (!el) {
      return;
    }
    let inView = true;
    const sync = () => {
      const video = el.querySelector("video");
      if (!video) {
        return;
      }
      if (inView && !document.hidden) {
        void video.play().catch(() => {
          /* catch-ignore: 自动播放被浏览器策略拒绝时保持静音首帧，不打断界面 */
        });
      } else {
        video.pause();
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (entry) {
                inView = entry.isIntersecting;
                sync();
              }
            },
            { threshold: 0.01 },
          );
    observer?.observe(el);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [autoPlay, src]);
  if (src === undefined || src === null || src === "") {
    return null;
  }
  const name = firstText(label, alt);
  return (
    <>
      <Hint label={title}>
        <Button
          aria-label={name === null || name === "" ? "查看视频" : `查看视频：${name}`}
          className="group relative h-full w-full cursor-pointer rounded-xl p-0 hover:bg-transparent"
          onClick={() => {
            setOpen(true);
          }}
          variant="ghost"
        >
          <span className="block h-full w-full" ref={thumbRef}>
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
          </span>
          {/* 常驻的播放徽标：视频缩略图本身就在播，用户需要一眼看出「点开是查看器」而不是再播一次。 */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 grid place-items-center"
          >
            <span className="bg-canvas-deep/70 text-ink-bright flex size-9 items-center justify-center rounded-full transition-transform duration-150 group-hover:scale-110">
              <Play data-icon="inline-start" size={15} />
            </span>
          </span>
        </Button>
      </Hint>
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
};
