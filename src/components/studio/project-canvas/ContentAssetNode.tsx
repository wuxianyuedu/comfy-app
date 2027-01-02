"use client";

import React from "react";
import { textHandler } from "~/lib/form-props";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { useContentAssetGallery } from "./hooks/use-content-asset-gallery";
import { ContentAssetGalleryDialog } from "./ContentAssetGalleryDialog";
import { ContentAssetMediaPreview } from "./ContentAssetMediaPreview";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import type { SampleProgressText } from "~/lib/progress";

/* 项目画布 · 内容载体节点主体（text / picture / movie）。
 * 只负责「内容区 + 右下 36×36 类型色 FAB」；端口 Handle 仍由 CanvasNode 渲染，
 * 避免破坏连线 / 选择行为。类型配色是独立内容色表（图紫 / 文粉 / 视频橙），
 * 不与品牌 token 取齐：语义来源是「内容类型」，不是品牌。 */

export const ASSET_ACCENT: Record<"text" | "picture" | "movie", string> = {
  text: "#FF5CA8",
  picture: "#7C5CFC",
  movie: "#FB923C",
};

export const ContentAssetBody = ({
  kind,
  data,
  onPatch,
  onPickMedia,
  onUploadFile,
  status,
  progress,
  progressDetail,
}: {
  data: CanvasNodeData;
  kind: "text" | "picture" | "movie";
  onPatch: (p: Partial<CanvasNodeData>) => void;
  onPickMedia: (k: "picture" | "movie") => void;
  onUploadFile?: (file: File, kind: "picture" | "movie") => void | Promise<void>;
  progress?: number;
  progressDetail?: SampleProgressText | null;
  status?: CanvasNodeData["status"];
}) => {
  const accent = ASSET_ACCENT[kind];
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const gallery = useContentAssetGallery({
    taskId: data.taskId,
    enabled: kind === "picture",
  });
  if (kind === "text") {
    return (
      <div className="relative">
        <Textarea
          className="border-border-strong bg-canvas-deep text-ink-bright field-sizing-normal focus-visible:border-primary/40 h-65 w-full resize-none rounded-xl border px-3 py-2.5 text-xs leading-relaxed transition-colors"
          onChange={textHandler((content) => {
            onPatch({ content });
          })}
          placeholder="输入要喂给下游生成节点的提示词 / 参考文字…"
          ref={textareaRef}
          value={data.content ?? ""}
        />
        <Hint accessibleName label="编辑文本">
          <Button
            className="absolute right-3 bottom-3 rounded-full text-white shadow-lg shadow-black/30 transition-transform hover:scale-105 hover:bg-transparent hover:text-white"
            onClick={() => textareaRef.current?.focus()}
            size="icon-lg"
            style={{ background: accent }}
            variant="ghost"
          >
            <Icon data-icon="inline-start" name="pen" size={16} />
          </Button>
        </Hint>
      </div>
    );
  }

  const galleryImages = gallery.images ?? [];
  const openGallery = () => {
    gallery.setIndex(0);
    gallery.setOpen(true);
  };

  return (
    <div className="relative">
      <ContentAssetMediaPreview
        accent={accent}
        data={data}
        imageCount={galleryImages.length}
        kind={kind}
        onOpenGallery={openGallery}
        onPickMedia={onPickMedia}
        onUploadFile={onUploadFile}
        progress={progress}
        progressDetail={progressDetail}
        status={status}
      />
      <ContentAssetGalleryDialog gallery={gallery} images={galleryImages} />
    </div>
  );
};
