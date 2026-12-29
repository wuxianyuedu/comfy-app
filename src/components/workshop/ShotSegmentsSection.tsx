"use client";

// 生成选段分区内容体：一段生成里挑多个可用选段，成片合成按第一段裁剪。
// 纯展示 + 回调上抛；形状收窄复用 segments.ts 的判据，不写第二份。

import React from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { RangeSlider } from "~/components/ui/range-slider";
import { clamp } from "~/lib/clamp";
import { fixed } from "~/lib/number-format";
import { MAX_SEGMENTS, type ShotSegment } from "~/lib/workshop/segments";

export type ShotSegmentsSectionProps = {
  /** 写回 shot.segments（父层整表 patch）。 */
  onChange: (segments: Array<ShotSegment>) => void;
  /** 镜头片段地址；有片段才显示可拖动预览与挑段按钮。 */
  previewUrl?: string | undefined;
  /** 外来选段列表（形状不对由 normalize 判据在消费侧跳过）。 */
  segments: ReadonlyArray<ShotSegment>;
  /** 镜头整段时长（秒）；视频元数据未到时作为滑杆上限兜底。 */
  shotDuration?: number | null | undefined;
};

type SeekState = { duration: number; time: number; url: string };

function patchAt(
  segments: ReadonlyArray<ShotSegment>,
  index: number,
  patch: Partial<ShotSegment>,
): Array<ShotSegment> {
  return segments.map((segment, i) => (i === index ? { ...segment, ...patch } : segment));
}

function usableSeconds(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export const ShotSegmentsSection = ({
  onChange,
  previewUrl,
  segments,
  shotDuration,
}: ShotSegmentsSectionProps) => {
  const source = previewUrl ?? "";
  const hasPreview = source !== "";
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [seek, setSeek] = React.useState<SeekState>({ duration: 0, time: 0, url: "" });
  const active = seek.url === source ? seek : { duration: 0, time: 0, url: source };
  const duration = active.duration > 0 ? active.duration : usableSeconds(shotDuration);
  const time = duration > 0 ? clamp(active.time, 0, duration) : active.time;
  const pickTime = Math.round(time * 100) / 100;

  const updateSeek = (nextTime: number, nextDuration: number) => {
    setSeek({ duration: nextDuration, time: nextTime, url: source });
  };

  const add = () => {
    const last = segments.at(-1);
    const start = last?.end ?? 0;
    onChange([...segments, { end: start + 2, purpose: "", start }].slice(0, MAX_SEGMENTS));
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-soft text-2xs leading-relaxed">
        一段生成可能含多个可用片段；成片只取第一段（按起点裁剪），无选段则用整段。
      </p>

      {hasPreview ? (
        <div className="border-border bg-bg flex flex-col gap-1.5 rounded-lg border p-2">
          <MediaThumbnail
            alt="镜头片段预览"
            className="border-border max-h-64 w-full rounded-md border object-contain"
            controls
            key={source}
            onLoad={(media) => {
              if (media instanceof HTMLVideoElement) {
                videoRef.current = media;
                const mediaDuration =
                  Number.isFinite(media.duration) && media.duration > 0 ? media.duration : duration;
                updateSeek(media.currentTime, mediaDuration);
              }
            }}
            onTimeUpdate={(event) => {
              const video = event.currentTarget;
              if (!(video instanceof HTMLVideoElement)) {
                return;
              }
              const mediaDuration =
                Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
              updateSeek(video.currentTime, mediaDuration);
            }}
            src={source}
          />
          <div className="text-ink-muted text-3xs flex items-center justify-between gap-2 tabular-nums">
            <span>预览定位</span>
            <span>
              {fixed(time, 2) ?? "0.00"}s /{" "}
              {duration > 0 ? `${fixed(duration, 2) ?? "0.00"}s` : "时长未知"}
            </span>
          </div>
          {duration > 0 && (
            <RangeSlider
              aria-label="选段预览定位"
              className="w-full"
              max={duration}
              min={0}
              onChange={(next) => {
                const clamped = clamp(next, 0, duration);
                updateSeek(clamped, duration);
                if (videoRef.current !== null) {
                  videoRef.current.currentTime = clamped;
                }
              }}
              step={0.05}
              value={time}
            />
          )}
          <p className="text-faint text-3xs leading-relaxed">
            播放或拖动进度条定位画面，再点某段的「入点取当前 / 出点取当前」回填秒数。
          </p>
        </div>
      ) : (
        <p className="text-faint text-3xs">
          生成片段后可在这里预览画面、拖动定位并直接打入点 / 出点；也可以先手填秒数。
        </p>
      )}

      {segments.length === 0 ? (
        <p className="text-faint text-2xs">未挑选段，成片使用整段。</p>
      ) : (
        segments.map((segment, index) => {
          const invalid = segment.end <= segment.start;
          return (
            <div
              className="border-border bg-surface flex flex-col gap-1.5 rounded-lg border p-2"
              key={index}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={
                    index === 0
                      ? "text-primary-strong text-3xs font-semibold"
                      : "text-ink-muted text-3xs"
                  }
                >
                  {index === 0 ? "成片采用此段" : `选段 ${index + 1}`}
                </span>
                <Button
                  className="text-ink-muted hover:text-ink h-auto px-2 py-0.5"
                  onClick={() => {
                    onChange(segments.filter((_, i) => i !== index));
                  }}
                  size="xs"
                  variant="ghost"
                >
                  移除
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  aria-label={`选段 ${index + 1} 起点`}
                  className="border-border bg-bg text-ink w-20 text-xs"
                  min={0}
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { start: Number(event.target.value) }));
                  }}
                  step={0.1}
                  type="number"
                  value={segment.start}
                />
                <span className="text-ink-muted text-2xs">→</span>
                <Input
                  aria-label={`选段 ${index + 1} 终点`}
                  className="border-border bg-bg text-ink w-20 text-xs"
                  min={0}
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { end: Number(event.target.value) }));
                  }}
                  step={0.1}
                  type="number"
                  value={segment.end}
                />
                <Input
                  aria-label={`选段 ${index + 1} 用途`}
                  className="border-border bg-bg text-ink min-w-0 flex-1 text-xs"
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { purpose: event.target.value }));
                  }}
                  placeholder="如：开场表情 / 挂断"
                  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                  value={segment.purpose ?? ""}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  aria-label={`用当前画面作选段 ${index + 1} 起点`}
                  className="h-auto px-2 py-0.5"
                  disabled={!hasPreview}
                  onClick={() => {
                    onChange(patchAt(segments, index, { start: pickTime }));
                  }}
                  size="xs"
                  variant="secondary"
                >
                  入点取当前
                </Button>
                <Button
                  aria-label={`用当前画面作选段 ${index + 1} 终点`}
                  className="h-auto px-2 py-0.5"
                  disabled={!hasPreview}
                  onClick={() => {
                    onChange(patchAt(segments, index, { end: pickTime }));
                  }}
                  size="xs"
                  variant="secondary"
                >
                  出点取当前
                </Button>
              </div>
              {invalid && <p className="text-destructive text-3xs">终点必须大于起点</p>}
            </div>
          );
        })
      )}
      <Button
        className="h-auto self-start rounded-lg px-3 py-1.5"
        disabled={segments.length >= MAX_SEGMENTS}
        onClick={add}
        size="xs"
        variant="secondary"
      >
        添加选段（最多 {MAX_SEGMENTS}）
      </Button>
    </div>
  );
};
