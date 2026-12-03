"use client";

/** 精灵图结果预览：网格叠加 + 帧元数据 + 下载（规范 17 §17.2 第③层）。 */
import { useState } from "react";
import { Download } from "lucide-react";

import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { downloadBlob, downloadJson, downloadUrl } from "~/lib/browser-io";
import { naturalAspectRatio } from "~/lib/media/natural-size";
import {
  buildSpriteSheetMetadata,
  exportSpriteSheetSequence,
} from "~/lib/media/sprite-sheet-export";

import {
  effectSequenceLabel,
  effectSequenceRows,
  normalizeEffectSequence,
} from "./effect-sequence";

export function SpriteSheetPreview({
  name,
  params,
  src,
}: {
  name: string;
  params: Readonly<Record<string, string>>;
  src: string;
}) {
  const normalized = normalizeEffectSequence(params);
  const columns = Number(normalized.columns);
  const rows = effectSequenceRows(normalized);
  const [ratio, setRatio] = useState<number | null>(null);
  const [exportError, setExportError] = useState("");
  const exportBusy = useBusyAction();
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
      <div
        className="bg-canvas-deep border-border relative overflow-hidden rounded-lg border"
        style={{ aspectRatio: ratio === null ? "16 / 10" : String(ratio) }}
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
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground text-2xs">{effectSequenceLabel(normalized)}</span>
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
}
