"use client";
import { clamp } from "~/lib/clamp";
import React from "react";
import { Icon } from "~/components/ui/icon";
import { EmptyState } from "~/components/ui/empty-state";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Button } from "~/components/ui/button";
import { downloadJson } from "~/lib/browser-io";
import { fixed } from "~/lib/number-format";
import { SelectMenu } from "~/components/ui/select-menu";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { FormField } from "~/components/ui/form-field";
import { IndexDot } from "~/components/workshop/IndexDot";
import { Input } from "~/components/ui/input";
import {
  MOTION_LABELS,
  TRANSITION_LABELS,
  type MotionLevel,
  type Shot,
  type Transition,
} from "~/lib/workshop/types";

type Props = {
  /** 跳到「成片」视图（真出 MP4）。由父组件注入（内部走 workspace:navigate 广播）。 */
  onComposeFilm?: () => void;
  /** 空态动作：回到「场景分镜」（镜头来源）。 */
  onGoStoryboard: () => void;
  /** 缺片段提示：回到「视频生成」补齐。 */
  onGoVideo: () => void;
  /** Raised when the user exports the composition plan (合成清单已导出，非成片). */
  onRendered: () => void;
  /** 镜头列表所有者回调（时长 / 转场 / 运动编辑）。 */
  onShotsChange: (shots: Array<Shot>) => void;
  rendered: boolean;
  shots: Array<Shot>;
  title: string;
};

const TRANSITIONS: Array<Transition> = ["cut", "dissolve", "fade"];
const MOTIONS: Array<MotionLevel> = ["low", "medium", "high"];

/** 顺序播放预览中的一个时间线条目。 */
type TimelineEntry = {
  duration: number;
  shot: Shot;
};

const MOTION_PROMPTS: Record<MotionLevel, string> = {
  low: "subtle motion, gentle camera drift",
  medium: "moderate motion, smooth camera movement",
  high: "dynamic motion, dramatic camera movement",
};

/** 供视频阶段复用的运动提示词后缀。 */
export function motionPromptSuffix(motion: MotionLevel | undefined): string {
  return motion ? MOTION_PROMPTS[motion] : MOTION_PROMPTS.medium;
}

/**
 * 成片合成 stage：消费上游产出的镜头列表（imageUrl / clipUrl / duration /
 * transition / dialogue），做客户端时间线预览、逐镜编辑并导出合成清单（JSON）。
 *
 * 本阶段的目标是「规划与交接」：清单是后续真出片的输入，**不是** MP4 最终产物；
 * 真出片走「成片」视图（`onComposeFilm`）。因此本屏唯一实心主操作是导出清单，
 * 预览与去成片各降一档（#5954）。
 */
export function FinalComposer({
  shots,
  title,
  onShotsChange,
  onRendered,
  rendered,
  onComposeFilm,
  onGoStoryboard,
  onGoVideo,
}: Props) {
  const [playing, setPlaying] = React.useState(false);
  const [currentIdx, setCurrentIdx] = React.useState(0);
  const imageTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  /* 分镜编辑期频繁渲染：timeline 与两次聚合原样重建 + 重扫（#5224 A8），
   * shots 引用不变时直接复用。 */
  const timeline: Array<TimelineEntry> = React.useMemo(
    () =>
      shots.map((shot) => ({
        shot,
        duration: typeof shot.duration === "number" && shot.duration > 0 ? shot.duration : 4,
      })),
    [shots],
  );

  const clipsDone = React.useMemo(
    () =>
      timeline.filter((entry) => entry.shot.clipUrl !== undefined && entry.shot.clipUrl !== "")
        .length,
    [timeline],
  );
  const totalDuration = React.useMemo(
    () => timeline.reduce((acc, entry) => acc + entry.duration, 0),
    [timeline],
  );
  const current = timeline[currentIdx];

  React.useEffect(() => {
    return () => {
      if (imageTimerRef.current) {
        clearTimeout(imageTimerRef.current);
      }
    };
  }, []);

  /** 前进到下一条（或到末尾停住）。 */
  function advance() {
    if (imageTimerRef.current) {
      clearTimeout(imageTimerRef.current);
      imageTimerRef.current = null;
    }
    setCurrentIdx((idx) => {
      if (idx + 1 >= timeline.length) {
        setPlaying(false);
        return idx;
      }
      const next = timeline[idx + 1];
      /* 静止帧兜底：按住该镜头时长。**无画面镜头也要排**（#4428）：既无视频
       * （没有 onEnded）也无图（原先不排定时器）的镜头，两个推进源都缺席——
       * 播放到它就永久停住，只能手动「停止」。 */
      if (next && (next.shot.clipUrl === undefined || next.shot.clipUrl === "")) {
        imageTimerRef.current = setTimeout(() => {
          advance();
        }, next.duration * 1000);
      }
      return idx + 1;
    });
  }

  function startPlayback() {
    if (timeline.length === 0) {
      return;
    }
    if (imageTimerRef.current) {
      clearTimeout(imageTimerRef.current);
    }
    const first = timeline[0];
    setCurrentIdx(0);
    setPlaying(true);
    /* 与 advance 同口径：无画面镜头也排前进定时器（#4428），首个镜头即缺画面
     * 时不再卡死在第 1 镜。 */
    if (first && (first.shot.clipUrl === undefined || first.shot.clipUrl === "")) {
      imageTimerRef.current = setTimeout(() => {
        advance();
      }, first.duration * 1000);
    }
  }

  function stopPlayback() {
    setPlaying(false);
    if (imageTimerRef.current) {
      clearTimeout(imageTimerRef.current);
      imageTimerRef.current = null;
    }
  }

  function updateShot(id: string, patch: Partial<Shot>) {
    onShotsChange(shots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function exportPlan() {
    const plan = {
      project: title,
      exportedAt: new Date().toISOString(),
      totalShots: timeline.length,
      /* 「按一位小数写数」走`~/lib/number-format`（规范 16 §16.2.4.54）。 */
      totalDurationSec: Number(fixed(totalDuration, 1) ?? "0"),
      timeline: timeline.map((entry, i) => ({
        order: i + 1,
        shotId: entry.shot.id,
        scene: entry.shot.sceneHeading,
        shotType: entry.shot.shotType,
        prompt: entry.shot.prompt,
        imageUrl: entry.shot.imageUrl ?? null,
        clipUrl: entry.shot.clipUrl ?? null,
        durationSec: entry.duration,
        motion: entry.shot.motion ?? "medium",
        transition: entry.shot.transition ?? "cut",
        dialogue: entry.shot.dialogue ?? "",
      })),
    };
    downloadJson(plan, `${title || "composition"}-合成清单.json`);
    onRendered();
  }

  if (shots.length === 0) {
    return (
      <EmptyState
        action={
          <Button onClick={onGoStoryboard} size="xs" variant="primary">
            去「场景分镜」生成镜头
          </Button>
        }
        className="p-8 text-sm"
        description="先完成「场景分镜」与「视频生成」，再回到这里预览、调整时长与转场并导出合成清单。"
        minHeightClass="min-h-40"
        title="还没有镜头"
        variant="page"
      />
    );
  }

  return (
    <div className="flex-col gap-5">
      {/* Summary row */}
      <div className="border-border bg-surface flex flex-wrap items-center gap-3 rounded-2xl border p-4">
        <span className="text-ink text-sm font-semibold">成片时间线</span>
        <span className="bg-primary/12 text-primary-strong text-2xs rounded-lg px-3 py-1">
          {timeline.length} 镜 · 片长约 {Math.round(totalDuration)}s
        </span>
        <span
          className={`text-2xs rounded-lg px-3 py-1 ${
            clipsDone === timeline.length
              ? "bg-success/15 text-success-strong"
              : "bg-amber/15 text-warning-strong"
          }`}
        >
          片段 {clipsDone}/{timeline.length}
        </span>
        <div className="ml-auto flex gap-2">
          {playing ? (
            <Button
              className="text-ink bg-subtle hover:bg-surface-2 h-auto rounded-xl px-4 py-2 font-semibold"
              onClick={stopPlayback}
              variant="secondary"
            >
              停止
            </Button>
          ) : (
            <Button
              className="h-auto rounded-xl px-4 py-2 font-semibold"
              disabled={
                clipsDone === 0 &&
                timeline.every(
                  (entry) => entry.shot.imageUrl === undefined || entry.shot.imageUrl === "",
                )
              }
              onClick={startPlayback}
              variant="secondary"
            >
              <Icon className="mr-1" data-icon="inline-start" name="play" size={16} />
              串播预览
            </Button>
          )}
          <Button
            className="h-auto rounded-xl px-4 py-2 font-semibold"
            onClick={exportPlan}
            variant="primary-solid"
          >
            导出合成清单
          </Button>
        </div>
      </div>

      <div className="border-border bg-subtle text-ink flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2 text-xs">
        <span>
          {rendered ? "合成清单已导出（这是 JSON 清单，" : "导出合成清单只是 JSON 规划，"}
          <span className="font-semibold">还不是成片 MP4</span>
          。真出片请到「成片」视图。
        </span>
        {onComposeFilm && (
          <Button
            className="h-auto rounded-lg px-3 py-1.5 font-semibold"
            onClick={onComposeFilm}
            variant="outline"
          >
            去成片合成 MP4
          </Button>
        )}
      </div>

      {/* Preview player */}
      {playing && current && (
        <div className="border-border bg-surface rounded-2xl border p-4">
          <div className="text-muted-foreground text-2xs mb-2 flex items-center justify-between">
            <span>
              预览中 · 镜 {String(currentIdx + 1).padStart(2, "0")} /
              {String(timeline.length).padStart(2, "0")}
            </span>
            <span>{current.shot.sceneHeading}</span>
          </div>
          <div className="bg-bg grid min-h-60 place-items-center overflow-hidden rounded-xl">
            {current.shot.clipUrl !== undefined && current.shot.clipUrl !== "" ? (
              <MediaThumbnail
                autoPlay
                className="max-h-105 w-full"
                controls
                key={current.shot.id}
                onEnded={advance}
                src={current.shot.clipUrl}
              />
            ) : current.shot.imageUrl !== undefined && current.shot.imageUrl !== "" ? (
              <MediaThumbnail
                alt={current.shot.sceneHeading}
                className="max-h-105 w-full object-contain"
                src={current.shot.imageUrl}
              />
            ) : (
              <span className="text-muted-foreground text-xs">该镜头缺少画面，已跳过</span>
            )}
          </div>
          {current.shot.dialogue !== undefined && current.shot.dialogue !== "" && (
            <p className="text-ink mt-2 text-center text-xs">{current.shot.dialogue}</p>
          )}
        </div>
      )}

      {/* Timeline list */}
      <div className="flex flex-col gap-3">
        {timeline.map((entry, idx) => {
          const shot = entry.shot;
          const active = playing && idx === currentIdx;
          return (
            <div
              className={`border-border bg-surface flex items-center gap-3 rounded-xl border p-3 ${
                active ? "ring-primary/40 ring-1" : ""
              }`}
              key={shot.id}
            >
              <IndexDot index={idx + 1} size="lg" />
              <div className="bg-elevated h-14 w-20 shrink-0 overflow-hidden rounded-lg">
                {shot.imageUrl !== undefined && shot.imageUrl !== "" ? (
                  <MediaThumbnail
                    alt={shot.sceneHeading}
                    className="h-full w-full object-cover"
                    src={shot.imageUrl}
                  />
                ) : (
                  <div className="text-muted-foreground grid h-full place-items-center">
                    <Icon name="image" size={16} />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <TruncatedText className="text-ink truncate text-xs font-medium">
                  {shot.sceneHeading}
                </TruncatedText>
                <Hint
                  label={`${
                    shot.clipUrl !== undefined && shot.clipUrl !== ""
                      ? "片段就绪"
                      : shot.imageUrl !== undefined && shot.imageUrl !== ""
                        ? "待生成视频（以静帧占位）"
                        : "待生成画面"
                  }${shot.dialogue !== undefined && shot.dialogue !== "" ? ` · 字幕: ${shot.dialogue}` : ""}`}
                >
                  <div className="text-muted-foreground text-2xs mt-0.5 truncate">
                    {shot.clipUrl !== undefined && shot.clipUrl !== ""
                      ? "片段就绪"
                      : shot.imageUrl !== undefined && shot.imageUrl !== ""
                        ? "待生成视频（以静帧占位）"
                        : "待生成画面"}
                    {shot.dialogue !== undefined && shot.dialogue !== ""
                      ? ` · 字幕: ${shot.dialogue}`
                      : ""}
                  </div>
                </Hint>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <FormField label="时长(s)" labelClassName="text-muted-foreground mb-0.5 text-3xs">
                  {(field) => (
                    <Input
                      {...field}
                      className="border-border bg-bg text-ink focus-visible:border-primary h-auto w-14 rounded-md px-2 py-1 text-xs"
                      max={20}
                      min={1}
                      onChange={(event) => {
                        updateShot(shot.id, {
                          duration: clamp(Number(event.target.value) || 4, 1, 20),
                        });
                      }}
                      type="number"
                      value={entry.duration}
                    />
                  )}
                </FormField>
                <FormField label="转场" labelClassName="text-muted-foreground mb-0.5 text-3xs">
                  {(field) => (
                    <SelectMenu
                      {...field}
                      className="bg-subtle! border-border! text-xs"
                      labels={TRANSITION_LABELS}
                      onChange={(value) => {
                        const transition = TRANSITIONS.find((item) => item === value);
                        if (transition !== undefined) {
                          updateShot(shot.id, { transition });
                        }
                      }}
                      options={TRANSITIONS}
                      placeholder="转场"
                      value={shot.transition ?? "cut"}
                    />
                  )}
                </FormField>
                <FormField label="运动" labelClassName="text-muted-foreground mb-0.5 text-3xs">
                  {(field) => (
                    <SelectMenu
                      {...field}
                      className="bg-subtle! border-border! text-xs"
                      labels={MOTION_LABELS}
                      onChange={(value) => {
                        const motion = MOTIONS.find((item) => item === value);
                        if (motion !== undefined) {
                          updateShot(shot.id, { motion });
                        }
                      }}
                      options={MOTIONS}
                      placeholder="运动"
                      value={shot.motion ?? "medium"}
                    />
                  )}
                </FormField>
              </div>
            </div>
          );
        })}
      </div>

      {clipsDone < timeline.length && (
        <div className="text-muted-foreground bg-subtle flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs">
          <span>
            {timeline.length - clipsDone} 个镜头还没有视频片段 —
            可回到「视频生成」补齐；导出清单时缺片段镜头将以静帧占位。
          </span>
          <Button onClick={onGoVideo} size="xs" variant="outline">
            回「视频生成」补齐
          </Button>
        </div>
      )}
    </div>
  );
}
