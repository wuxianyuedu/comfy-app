"use client";

import React from "react";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { WaterFillProgress } from "~/components/ui/water-fill-progress";
import { comfyImageUrl } from "~/lib/media/media-url";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import type { SampleProgressText } from "~/lib/progress";

const MediaDropZone = ({
  isPic,
  onUploadFile,
}: {
  isPic: boolean;
  onUploadFile?: ((file: File, kind: "picture" | "movie") => void | Promise<void>) | undefined;
}) => {
  const [isDropOver, setIsDropOver] = React.useState(false);
  return (
    /* oxlint-disable-next-line jsx_a11y/no-static-element-interactions -- DnD 落点，不是点击交互 */
    <div
      className={`nodrag nopan text-ink-soft flex h-65 w-full flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed transition-colors ${
        isDropOver
          ? "text-ink-bright border-primary/70 bg-primary/10"
          : "border-ink-fainter bg-canvas-deep hover:text-ink-bright hover:border-ink-soft"
      }`}
      onDragLeave={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsDropOver(false);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const types = [...event.dataTransfer.types];
        if (types.includes("Files") && !isDropOver) {
          setIsDropOver(true);
        }
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsDropOver(false);
        const f = event.dataTransfer.files[0];
        if (f && onUploadFile) {
          void onUploadFile(f, isPic ? "picture" : "movie");
        }
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    >
      <Icon className="opacity-60" name={isPic ? "image" : "film"} size={38} />
      <span className="text-xs">{isPic ? "拖入上传图片" : "拖入上传视频"}</span>
    </div>
  );
};

const GalleryCountBadge = ({
  imageCount,
  onOpenGallery,
}: {
  imageCount: number;
  onOpenGallery: () => void;
}) => {
  return (
    <Hint label={`查看全部 ${imageCount} 张图片`}>
      <Button
        className="hover:bg-primary/80 text-3xs absolute top-2.5 right-2.5 h-auto min-w-5 rounded-full bg-black/70 px-1.5 font-medium text-white/90 tabular-nums shadow-md ring-1 ring-white/10 hover:text-white"
        onClick={onOpenGallery}
        size="icon-xs"
        variant="ghost"
      >
        {imageCount}
      </Button>
    </Hint>
  );
};

export const ContentAssetMediaPreview = ({
  accent,
  data,
  imageCount,
  kind,
  onOpenGallery,
  onPickMedia,
  onUploadFile,
  progress,
  progressDetail,
  status,
}: {
  accent: string;
  data: CanvasNodeData;
  imageCount: number;
  kind: "picture" | "movie";
  onOpenGallery: () => void;
  onPickMedia: (k: "picture" | "movie") => void;
  onUploadFile?: ((file: File, kind: "picture" | "movie") => void | Promise<void>) | undefined;
  progress?: number | undefined;
  progressDetail?: SampleProgressText | null | undefined;
  status?: CanvasNodeData["status"] | undefined;
}) => {
  const isPic = kind === "picture";
  const mediaSrc = comfyImageUrl({ filename: data.mediaPath ?? "" });

  return (
    <>
      {mediaSrc === null ? (
        <MediaDropZone isPic={isPic} onUploadFile={onUploadFile} />
      ) : isPic ? (
        <MediaThumbnail
          alt={data.mediaName ?? "参考图"}
          className="border-border-strong bg-canvas-deep h-65 w-full rounded-xl border object-cover"
          onClick={() => {
            if (imageCount > 1) {
              onOpenGallery();
            }
          }}
          src={mediaSrc}
          style={imageCount > 1 ? { cursor: "pointer" } : undefined}
        />
      ) : (
        <MediaThumbnail
          alt={`视频：${data.mediaName ?? "预览"}`}
          as="video"
          className="border-border-strong bg-canvas-deep h-65 w-full rounded-xl border object-cover"
          controls
          src={mediaSrc}
        />
      )}
      {status === "running" && (
        <WaterFillProgress detail={progressDetail} progress={progress ?? 0} />
      )}
      <Hint accessibleName label={isPic ? "上传图片" : "上传视频"}>
        <Button
          aria-label={isPic ? "上传图片" : "上传视频"}
          className="absolute right-3 bottom-3 rounded-full text-white shadow-lg shadow-black/30 transition-transform hover:scale-105 hover:bg-transparent hover:text-white"
          onClick={() => {
            onPickMedia(isPic ? "picture" : "movie");
          }}
          size="icon-lg"
          style={{ background: accent }}
          variant="ghost"
        >
          <Icon data-icon="inline-start" name="plus" size={18} />
        </Button>
      </Hint>
      {imageCount > 1 && mediaSrc !== null && (
        <GalleryCountBadge imageCount={imageCount} onOpenGallery={onOpenGallery} />
      )}
    </>
  );
};
