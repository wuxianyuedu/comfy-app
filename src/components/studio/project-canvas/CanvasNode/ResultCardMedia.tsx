"use client";

import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import type { CanvasNodeData, NodeKind } from "~/lib/project-canvas/canvas-types";
import { NodeChip, StatusBadge } from "./CanvasNodePrimitives";

export const ResultCardMedia = ({
  displayName,
  isVideo,
  kind,
  onReplace,
  src,
  status,
}: {
  displayName: string;
  isVideo: boolean;
  kind: NodeKind;
  onReplace: () => void;
  src?: string | undefined;
  status: CanvasNodeData["status"];
}) => {
  return (
    <div className="nodrag nopan border-border-strong bg-subtle relative mt-2 overflow-hidden rounded-xl border">
      {/* 头部 —— 左上：类型字符 + 名字；右上：状态徽标 */}
      <div className="border-border-strong bg-canvas-deep flex items-center justify-between border-b px-2.5 py-1.5">
        <NodeChip kind={kind} name={displayName} size="sm" />
        <StatusBadge status={status} />
      </div>
      <div className="from-subtle to-canvas-deep relative flex aspect-video items-center justify-center bg-linear-to-br">
        {src !== undefined && src !== "" ? (
          isVideo ? (
            <MediaThumbnail
              as="video"
              autoPlay
              className="max-h-56 w-full object-contain"
              controls
              loop
              muted
              src={src}
            />
          ) : (
            <MediaThumbnail alt="result" className="max-h-56 w-full object-contain" src={src} />
          )
        ) : (
          <Icon className="text-ink-fainter" name={isVideo ? "film" : "image"} size={32} />
        )}
      </div>
      <div className="border-border-strong flex items-center justify-center border-t py-2">
        <Button
          className="bg-canvas-deep text-ink-bright ring-border-strong hover:bg-surface-2 text-2xs flex h-auto items-center gap-1.5 rounded-full px-3 py-1.5 font-normal ring-1"
          onClick={onReplace}
          variant="outline"
        >
          <Icon data-icon="inline-start" name="refresh" size={11} />
          替换
        </Button>
      </div>
    </div>
  );
};
