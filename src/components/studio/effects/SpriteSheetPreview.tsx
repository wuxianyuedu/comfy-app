"use client";

/**
 * 精灵图预览（规范 17 §17.2 第③层）：**播放核心 + 两处外壳**。
 *
 * 本文件导出两个组件，因为播放核心必须被两处复用，而它俩不能各写一份切帧口径：
 *   · `SpriteSequenceView` —— 只负责画面与播放 / 逐帧，不带导出工具条。特效库的
 *     结果卡要用它，**历史详情与资产库也要用它**（那里只需要看，不需要导出）；
 *   · `SpriteSheetPreview`  —— 结果卡外壳：播放核心 + 下载精灵图 / 下载 JSON /
 *     导出 PNG 序列工具条 + 导出错误提示。
 *
 * 为什么不给播放核心单独开一个文件：`src` 下的 `.tsx` 文件必须是 PascalCase（文件组织
 * 硬规则），而新建文件又要 kebab-case，两条判据互斥 —— 两处同名需求只能共用一个既有
 * 文件，与 `NodePreviewCard.tsx` 承载 `CardRow` / `NodeCardList` 是同一个做法。
 */
import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Pause, Play } from "lucide-react";

import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useInterval } from "~/components/ui/use-interval";
import { downloadBlob, downloadJson, downloadUrl } from "~/lib/browser-io";
import { clamp } from "~/lib/clamp";
import { naturalAspectRatio } from "~/lib/media/natural-size";
import {
  buildSpriteSheetMetadata,
  exportSpriteSheetSequence,
} from "~/lib/media/sprite-sheet-export";
import { spriteRows, type SpriteSheetParams } from "~/lib/media/sprite-sheet-params";

import {
  effectSequenceLabel,
  effectSequenceRows,
  normalizeEffectSequence,
} from "./effect-sequence";

/**
 * 「像特效一样播」的画面核心：按 `fps` 推进、暂停、逐帧（切帧靠 `translate`
 * 百分比裁切，列行数与元数据联动）。`params` 全部来自任务落库的 `sprite`。
 */
export const SpriteSequenceView = ({
  name = "序列帧",
  sprite,
  src,
}: {
  /** 只用于画面替代文字；调用点没有更具体的名字时按媒体类型叫。 */
  name?: string;
  sprite: SpriteSheetParams;
  src: string;
}) => {
  const { columns, fps, frames, loop } = sprite;
  const rows = spriteRows(sprite);
  const frameCount = frames;
  const [ratio, setRatio] = useState<number | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frameIndex = Math.min(frame, frameCount - 1);
  useInterval(
    () => {
      setFrame((prev) => {
        const base = prev >= frameCount ? 0 : prev;
        if (!loop && base >= frameCount - 1) {
          setPlaying(false);
          return frameCount - 1;
        }
        return loop ? (base + 1) % frameCount : base + 1;
      });
    },
    { immediate: false, ms: playing ? 1000 / fps : null },
  );
  const stepFrame = (delta: number) => {
    setPlaying(false);
    setFrame((prev) => {
      const next = prev + delta;
      return loop ? (next + frameCount) % frameCount : clamp(next, 0, frameCount - 1);
    });
  };
  const togglePlayback = () => {
    setPlaying((prev) => {
      if (!prev && !loop && frameIndex >= frameCount - 1) {
        setFrame(0);
      }
      return !prev;
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        className="bg-canvas-deep border-border relative overflow-hidden rounded-lg border"
        style={{ aspectRatio: ratio === null ? "16 / 10" : String(ratio) }}
      >
        <div className="absolute inset-0 overflow-hidden">
          <div
            className="h-full w-full"
            style={{
              height: `${String(rows * 100)}%`,
              transform: `translate(-${String(((frameIndex % columns) * 100) / columns)}%, -${String((Math.floor(frameIndex / columns) * 100) / rows)}%)`,
              width: `${String(columns * 100)}%`,
            }}
          >
            <MediaThumbnail
              alt={`${name} 精灵图`}
              className="h-full w-full object-contain"
              onLoad={(media) => {
                const next = naturalAspectRatio(media);
                if (next !== null) {
                  setRatio(next);
                }
              }}
              src={src}
            />
          </div>
        </div>
        {/* 静止时露网格线（判断切帧对不对）；播放时藏起来，画面才干净。 */}
        {playing ? null : (
          <svg
            aria-hidden="true"
            className="text-danger/70 pointer-events-none absolute inset-0 size-full"
            preserveAspectRatio="none"
            viewBox={`0 0 ${String(columns)} ${String(rows)}`}
          >
            {Array.from({ length: columns - 1 }, (_, index) => (
              <line
                key={`col-${String(index + 1)}`}
                stroke="currentColor"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                x1={index + 1}
                x2={index + 1}
                y1={0}
                y2={rows}
              />
            ))}
            {Array.from({ length: rows - 1 }, (_, index) => (
              <line
                key={`row-${String(index + 1)}`}
                stroke="currentColor"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                x1={0}
                x2={columns}
                y1={index + 1}
                y2={index + 1}
              />
            ))}
          </svg>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label="上一帧"
          disabled={frameIndex === 0}
          onClick={() => {
            stepFrame(-1);
          }}
          size="xs"
          variant="outline"
        >
          <ChevronLeft aria-hidden data-icon="inline-start" size={14} />
        </Button>
        <Button
          aria-label={playing ? "暂停序列" : "播放序列"}
          onClick={togglePlayback}
          size="xs"
          variant="outline"
        >
          {playing ? (
            <Pause aria-hidden data-icon="inline-start" size={14} />
          ) : (
            <Play aria-hidden data-icon="inline-start" size={14} />
          )}
          {playing ? "暂停" : "播放"}
        </Button>
        <Button
          aria-label="下一帧"
          disabled={!loop && frameIndex >= frameCount - 1}
          onClick={() => {
            stepFrame(1);
          }}
          size="xs"
          variant="outline"
        >
          <ChevronRight aria-hidden data-icon="inline-start" size={14} />
        </Button>
        <span aria-live="polite" className="text-ink-muted text-2xs tabular-nums" role="status">
          第 {frameIndex + 1} / {frameCount} 帧
        </span>
      </div>
    </div>
  );
};

/** 结果卡外壳：播放核心 + 下载 / 导出工具条（导出错误就地提示，不吞掉）。 */
export const SpriteSheetPreview = ({
  name,
  params,
  src,
}: {
  name: string;
  params: Readonly<Record<string, string>>;
  src: string;
}) => {
  const normalized = normalizeEffectSequence(params);
  const columns = Number(normalized.columns);
  const rows = effectSequenceRows(normalized);
  const [exportError, setExportError] = useState("");
  const exportBusy = useBusyAction();
  const sprite = {
    columns,
    fps: Number(normalized.fps),
    frames: Number(normalized.frames),
    loop: normalized.loop === "true",
  };
  const metadata = buildSpriteSheetMetadata({
    columns,
    fps: Number(normalized.fps),
    loop: normalized.loop === "true",
    name,
    rows,
  });
  const exportSequence = () => {
    setExportError("");
    void exportBusy.run(async () => {
      try {
        const { zip } = await exportSpriteSheetSequence({
          columns,
          fps: Number(normalized.fps),
          loop: normalized.loop === "true",
          name,
          rows,
          src,
        });
        downloadBlob(zip, `${name}-png-sequence.zip`);
      } catch (error) {
        setExportError(error instanceof Error ? error.message : String(error));
      }
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <SpriteSequenceView name={name} sprite={sprite} src={src} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ink-muted text-2xs">{effectSequenceLabel(normalized)}</span>
        <div className="flex flex-wrap gap-1.5">
          <Button
            onClick={() => {
              downloadUrl(src, `${name}-sprite-sheet.png`);
            }}
            size="xs"
            variant="outline"
          >
            <Download aria-hidden data-icon="inline-start" size={14} />
            下载精灵图
          </Button>
          <Button
            onClick={() => {
              downloadJson(metadata, `${name}-metadata.json`);
            }}
            size="xs"
            variant="outline"
          >
            下载 JSON
          </Button>
          <Button disabled={exportBusy.busy} onClick={exportSequence} size="xs" variant="outline">
            {exportBusy.busy ? "导出中…" : "导出 PNG 序列"}
          </Button>
        </div>
      </div>
      {exportError === "" ? null : (
        <p className="text-danger-strong text-xs" role="alert">
          {exportError}
        </p>
      )}
    </div>
  );
};
