"use client";

// ── 测试模型 · 产物媒体预览 + 自然尺寸 / 时长读数（ISSUE #6576）──────────────
// 产物主预览（右栏）与运行记录 A/B 对比（中栏）都要「图 / 视频 + 一行尺寸（视频再
// 加时长）」。尺寸与时长不落进 `ModelTestResult`（避免持久化迁移），而是在渲染时从
// 媒体元素读：复用 `readNaturalSize`（读不到返回 null，不摆 0×0）与 `formatDurationMs`，
// 媒体渲染复用 `MediaThumbnail` / `ViewableImage`（规范 16 §16.2.4.31 / §16.2.4.21）。

import { useState } from "react";

import { ViewableImage } from "~/components/ui/image-viewer";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { formatDurationMs } from "~/lib/time-format";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";
import type { ModelTestRun } from "./model-test-runs";

type MediaMeta = { durationMs: number | null; size: NaturalSize | null };

/** 从媒体元素读一次尺寸 + 时长（视频 `duration` 是秒，折成 ms 交 `formatDurationMs`）。 */
function readMediaMeta(media: HTMLImageElement | HTMLVideoElement): MediaMeta {
  const duration = "duration" in media ? media.duration : Number.NaN;
  return {
    durationMs: Number.isFinite(duration) && duration > 0 ? duration * 1000 : null,
    size: readNaturalSize(media),
  };
}

/**
 * 图 / 视频产物预览，下方带「宽 × 高」（视频再 `· 时长`）。
 * - `zoomable`（图片）：产物主预览给 `true`（点开大图），对比缩略图给 `false`。
 * - 对话产物不在这里（文案 / 复制由调用处渲染），本组件只接 image / video。
 */
export const ModelTestMediaPreview = ({
  alt,
  className,
  kind,
  src,
  zoomable = false,
}: {
  alt?: string;
  className?: string;
  kind: "image" | "video";
  src: string;
  zoomable?: boolean;
}) => {
  const [reading, setReading] = useState<{ meta: MediaMeta; src: string } | null>(null);
  const meta = reading !== null && reading.src === src ? reading.meta : null;
  const capture = (media: HTMLImageElement | HTMLVideoElement) => {
    setReading({ meta: readMediaMeta(media), src });
  };
  const size = meta?.size ?? null;
  const durationText = kind === "video" ? formatDurationMs(meta?.durationMs ?? null) : null;
  return (
    <div className="flex flex-col gap-1">
      {kind === "image" && zoomable ? (
        <ViewableImage alt={alt} className={className} label={alt} onLoad={capture} src={src} />
      ) : (
        <MediaThumbnail
          alt={alt}
          as={kind}
          className={className}
          controls={kind === "video"}
          onDurationChange={
            kind === "video"
              ? (event) => {
                  capture(event.currentTarget);
                }
              : undefined
          }
          onLoad={capture}
          src={src}
        />
      )}
      {size !== null && (
        <div className="text-ink-soft text-3xs text-center tabular-nums">
          {size.width} × {size.height}
          {durationText === null ? null : ` · ${durationText}`}
        </div>
      )}
    </div>
  );
};

/** 运行记录每行的产物缩略图（#6597）：图 / 视频给小方图，对话给文字色块，无产物给虚线占位。 */
export const RunRowThumb = ({ run }: { run: ModelTestRun }) => {
  if (run.result !== null && run.result.kind !== "chat") {
    return (
      <MediaThumbnail
        alt="运行结果缩略图"
        as={run.result.kind}
        className="border-border bg-surface-2 size-12 shrink-0 rounded-md border object-cover"
        src={run.result.url}
      />
    );
  }
  if (run.result !== null) {
    return (
      <span className="border-border bg-surface-2 text-ink-muted text-3xs flex size-12 shrink-0 items-center justify-center rounded-md border">
        回复
      </span>
    );
  }
  return (
    <span className="border-border text-ink-fainter text-3xs flex size-12 shrink-0 items-center justify-center rounded-md border border-dashed">
      无产物
    </span>
  );
};
