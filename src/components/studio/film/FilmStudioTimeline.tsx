"use client";
/* 影片工坊中栏的时间线：标尺 + 视频/字幕/BGM 三条轨道。
 * 当前为只读示意，尚未接剪辑 / 播放控制。 */
import { Music } from "lucide-react";

import { TruncatedText } from "~/components/ui/truncated-text";
import { bgmDisplayName } from "~/lib/film/bgm-library";
import { VIDEO_CLIPS } from "./film-studio-config";

type FilmStudioTimelineProps = {
  bgmName: string | null;
  /** 首条字幕文本（只读示意；真实校对在右栏「字幕」页签）。 */
  subtitleText?: string;
};

export const FilmStudioTimeline = ({
  bgmName,
  subtitleText = "暂无字幕",
}: FilmStudioTimelineProps) => {
  return (
    <div className="border-border-subtle bg-panel-deep mt-auto rounded-xl border p-3">
      {/* Time ruler：明确标注只读，避免把示意当成可拖剪的时间线。 */}
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-ink-fainter text-3xs">时间线示意（只读）</span>
        <span className="flex items-center gap-4">
          <span className="text-ink-fainter text-3xs font-mono">00:00</span>
          <span className="text-ink-fainter text-3xs font-mono">00:05</span>
          <span className="text-ink-fainter text-3xs font-mono">00:10</span>
        </span>
      </div>

      {/* Tracks container */}
      <div className="relative flex flex-col gap-1">
        {/* Video track */}
        <div className="bg-subtle flex h-11 items-center gap-2 rounded-md px-2">
          <span className="text-ink-faint text-3xs w-12 shrink-0">视频轨</span>
          <div className="flex flex-1 gap-1.5">
            {VIDEO_CLIPS.map((clip) => (
              <div
                className={`flex h-8 items-center rounded-md bg-linear-to-r ${clip.colorClass} px-2.5 shadow-sm`}
                key={clip.id}
                style={{ width: `${clip.width}px` }}
              >
                <span className={`text-3xs font-semibold ${clip.textColorClass}`}>
                  {clip.label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Subtitle track */}
        <div className="flex h-9 items-center gap-2 rounded-md px-2">
          <span className="text-ink-fainter text-3xs w-12 shrink-0">字幕轨</span>
          <div
            className="bg-success/15 ring-success/25 flex h-6 flex-1 items-center rounded px-2.5 ring-1 ring-inset"
            style={{ width: "280px" }}
          >
            <span className="text-info-strong text-4xs truncate">{subtitleText}</span>
          </div>
        </div>

        {/* BGM / 音轨 */}
        <div className="flex h-9 items-center gap-2 rounded-md px-2">
          <span className="text-ink-fainter text-3xs w-12 shrink-0">BGM</span>
          <div
            className="bg-info/20 from-info/20 to-primary-500/20 flex h-6 flex-1 items-center rounded bg-linear-to-r px-2.5"
            style={{ width: "200px" }}
          >
            <Music
              aria-hidden
              className="text-primary-strong mr-1.5 shrink-0"
              data-icon="inline-start"
              size={16}
            />
            <TruncatedText className="text-primary-strong text-4xs truncate">
              {bgmDisplayName(bgmName) ?? "背景音乐 · 氛围感配乐"}
            </TruncatedText>
          </div>
        </div>
      </div>
    </div>
  );
};
