"use client";

/**
 * 局部重绘区域框选（ISSUE #5506 G-QA-REDO local-redraw）。
 *
 * 在图片/视频上拖一个矩形，输出**归一 0~1** `{x,y,width,height}`；不覆盖原产物，
 * 不发起 IO；`onConfirm(region)` 交给调用方走 `planRework(kind:"local-redraw", region)`。
 */
import { useCallback, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { fixed } from "~/lib/number-format";
import { clamp } from "~/lib/clamp";

export type ReworkRegion = { height: number; width: number; x: number; y: number };

type Point = { x: number; y: number };

function normalizePoint(el: HTMLElement, clientX: number, clientY: number): Point {
  const rect = el.getBoundingClientRect();
  const x = rect.width <= 0 ? 0 : (clientX - rect.left) / rect.width;
  const y = rect.height <= 0 ? 0 : (clientY - rect.top) / rect.height;
  return { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
}

function rectFrom(a: Point, b: Point): ReworkRegion {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  return { height, width, x, y };
}

export function ReworkRegionPicker({
  src,
  alt,
  onCancel,
  onConfirm,
}: {
  alt?: string;
  onCancel: () => void;
  onConfirm: (region: ReworkRegion) => void;
  src: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [start, setStart] = useState<Point | null>(null);
  const [region, setRegion] = useState<ReworkRegion | null>(null);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (containerRef.current === null) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = normalizePoint(containerRef.current, event.clientX, event.clientY);
    setStart(p);
    setRegion({ height: 0, width: 0, x: p.x, y: p.y });
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (start === null || containerRef.current === null) {
        return;
      }
      const p = normalizePoint(containerRef.current, event.clientX, event.clientY);
      setRegion(rectFrom(start, p));
    },
    [start],
  );

  const onPointerUp = useCallback(() => {
    setStart(null);
  }, []);

  const ready = region !== null && region.width > 0.005 && region.height > 0.005;

  return (
    <div className="flex flex-col gap-2">
      <div
        aria-label="拖动框选局部重绘区域"
        className="relative w-full touch-none overflow-hidden rounded-lg border select-none"
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={containerRef}
        role="application"
      >
        {/* 局部重绘底图；不覆盖原产物。 */}
        <MediaThumbnail alt={alt ?? ""} className="block w-full" src={src} />
        {region !== null && ready && (
          <div
            className="border-primary bg-primary/10 pointer-events-none absolute border-2"
            style={{
              left: `${region.x * 100}%`,
              top: `${region.y * 100}%`,
              width: `${region.width * 100}%`,
              height: `${region.height * 100}%`,
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">
          {ready
            ? `区域 x=${fixed(region.x, 3)} y=${fixed(region.y, 3)} w=${fixed(region.width, 3)} h=${fixed(region.height, 3)}（0~1）`
            : "在图上拖动框选要重绘的区域"}
        </span>
        <Button
          disabled={!ready}
          onClick={() => {
            if (region !== null && ready) {
              onConfirm(region);
            }
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          局部重绘此区域
        </Button>
        <Button onClick={onCancel} size="sm" type="button" variant="ghost">
          取消
        </Button>
      </div>
    </div>
  );
}
