"use client";

/* FinalComposer 的展示层子件：空态、概览条、成片提示、预览播放器、逐镜编辑行与缺片段提示。
 * 全部只接收 props 渲染，状态与播放推进仍由 FinalComposer 持有。 */
import { clamp } from "~/lib/clamp";
import { Icon } from "~/components/ui/icon";
import { EmptyState } from "~/components/ui/empty-state";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Button } from "~/components/ui/button";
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

/** 顺序播放预览中的一个时间线条目。 */
export type TimelineEntry = {
  duration: number;
  shot: Shot;
};

const TRANSITIONS: Array<Transition> = ["cut", "dissolve", "fade"];
const MOTIONS: Array<MotionLevel> = ["low", "medium", "high"];

/** 空态：还没有镜头时引导回「场景分镜」。 */
export const FinalComposerEmpty = ({ onGoStoryboard }: { onGoStoryboard: () => void }) => {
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
};

/** 时间线概览条：镜数 / 片长 / 片段完成度 + 串播与导出动作。 */
export const FinalComposerSummary = ({
  timeline,
  totalDuration,
  clipsDone,
  playing,
  onStartPlayback,
  onStopPlayback,
  onExportPlan,
}: {
  clipsDone: number;
  onExportPlan: () => void;
  onStartPlayback: () => void;
  onStopPlayback: () => void;
  playing: boolean;
  timeline: Array<TimelineEntry>;
  totalDuration: number;
}) => {
  return (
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
            onClick={onStopPlayback}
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
            onClick={onStartPlayback}
            variant="secondary"
          >
            <Icon className="mr-1" data-icon="inline-start" name="play" size={16} />
            串播预览
          </Button>
        )}
        <Button
          className="h-auto rounded-xl px-4 py-2 font-semibold"
          onClick={onExportPlan}
          variant="primary-solid"
        >
          导出合成清单
        </Button>
      </div>
    </div>
  );
};

/** 成片出口提示条：声明导出的是 JSON 规划，并给「去成片合成 MP4」入口。 */
export const FinalComposerNotice = ({
  rendered,
  onComposeFilm,
}: {
  onComposeFilm?: (() => void) | undefined;
  rendered: boolean;
}) => {
  return (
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
  );
};

/** 串播预览播放器：有片段放视频，只有静帧放图，无画面给占位提示。 */
export const FinalComposerPreview = ({
  playing,
  current,
  currentIdx,
  total,
  onAdvance,
}: {
  current: TimelineEntry | undefined;
  currentIdx: number;
  onAdvance: () => void;
  playing: boolean;
  total: number;
}) => {
  if (!playing || !current) {
    return null;
  }
  return (
    <div className="border-border bg-surface rounded-2xl border p-4">
      <div className="text-ink-muted text-2xs mb-2 flex items-center justify-between">
        <span>
          预览中 · 镜 {String(currentIdx + 1).padStart(2, "0")} /{String(total).padStart(2, "0")}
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
            onEnded={onAdvance}
            src={current.shot.clipUrl}
          />
        ) : current.shot.imageUrl !== undefined && current.shot.imageUrl !== "" ? (
          <MediaThumbnail
            alt={current.shot.sceneHeading}
            className="max-h-105 w-full object-contain"
            src={current.shot.imageUrl}
          />
        ) : (
          <span className="text-ink-muted text-xs">该镜头缺少画面，已跳过</span>
        )}
      </div>
      {current.shot.dialogue !== undefined && current.shot.dialogue !== "" && (
        <p className="text-ink mt-2 text-center text-xs">{current.shot.dialogue}</p>
      )}
    </div>
  );
};

/** 时间线里的单个镜头行：缩略图、状态提示 + 时长 / 转场 / 运动编辑。 */
function shotStatusText(shot: Shot): string {
  if (shot.clipUrl !== undefined && shot.clipUrl !== "") {
    return "片段就绪";
  }
  if (shot.imageUrl !== undefined && shot.imageUrl !== "") {
    return "待生成视频（以静帧占位）";
  }
  return "待生成画面";
}

function shotStatusLabel(shot: Shot): string {
  const base = shotStatusText(shot);
  const dialogue =
    shot.dialogue !== undefined && shot.dialogue !== "" ? ` · 字幕: ${shot.dialogue}` : "";
  return base + dialogue;
}

function hasShotImage(shot: Shot): boolean {
  return shot.imageUrl !== undefined && shot.imageUrl !== "";
}

export const FinalComposerShotRow = ({
  entry,
  index,
  active,
  onUpdateShot,
}: {
  active: boolean;
  entry: TimelineEntry;
  index: number;
  onUpdateShot: (id: string, patch: Partial<Shot>) => void;
}) => {
  const shot = entry.shot;
  return (
    <div
      className={`border-border bg-surface flex items-center gap-3 rounded-xl border p-3 ${
        active ? "ring-primary/40 ring-1" : ""
      }`}
    >
      <IndexDot index={index + 1} size="lg" />
      <div className="bg-elevated h-14 w-20 shrink-0 overflow-hidden rounded-lg">
        {hasShotImage(shot) ? (
          <MediaThumbnail
            alt={shot.sceneHeading}
            className="h-full w-full object-cover"
            src={shot.imageUrl}
          />
        ) : (
          <div className="text-ink-muted grid h-full place-items-center">
            <Icon name="image" size={16} />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <TruncatedText className="text-ink truncate text-xs font-medium">
          {shot.sceneHeading}
        </TruncatedText>
        <Hint label={shotStatusLabel(shot)}>
          <div className="text-ink-muted text-2xs mt-0.5 truncate">{shotStatusLabel(shot)}</div>
        </Hint>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <FormField label="时长(s)" labelClassName="text-ink-muted mb-0.5 text-3xs">
          {(field) => (
            <Input
              {...field}
              className="border-border bg-bg text-ink focus-visible:border-primary h-auto w-14 rounded-md px-2 py-1 text-xs"
              max={20}
              min={1}
              onChange={(event) => {
                onUpdateShot(shot.id, {
                  duration: clamp(Number(event.target.value) || 4, 1, 20),
                });
              }}
              type="number"
              value={entry.duration}
            />
          )}
        </FormField>
        <FormField label="转场" labelClassName="text-ink-muted mb-0.5 text-3xs">
          {(field) => (
            <SelectMenu
              {...field}
              className="bg-subtle! border-border! text-xs"
              labels={TRANSITION_LABELS}
              onChange={(value) => {
                const transition = TRANSITIONS.find((item) => item === value);
                if (transition !== undefined) {
                  onUpdateShot(shot.id, { transition });
                }
              }}
              options={TRANSITIONS}
              placeholder="转场"
              value={shot.transition ?? "cut"}
            />
          )}
        </FormField>
        <FormField label="运动" labelClassName="text-ink-muted mb-0.5 text-3xs">
          {(field) => (
            <SelectMenu
              {...field}
              className="bg-subtle! border-border! text-xs"
              labels={MOTION_LABELS}
              onChange={(value) => {
                const motion = MOTIONS.find((item) => item === value);
                if (motion !== undefined) {
                  onUpdateShot(shot.id, { motion });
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
};

/** 缺片段提示：告诉用户哪些镜头会以静帧占位，并给回视频生成补齐的入口。 */
export const FinalComposerMissingClips = ({
  missingCount,
  onGoVideo,
}: {
  missingCount: number;
  onGoVideo: () => void;
}) => {
  if (missingCount <= 0) {
    return null;
  }
  return (
    <div className="text-ink-muted bg-subtle flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs">
      <span>
        {missingCount} 个镜头还没有视频片段 —
        可回到「视频生成」补齐；导出清单时缺片段镜头将以静帧占位。
      </span>
      <Button onClick={onGoVideo} size="xs" variant="outline">
        回「视频生成」补齐
      </Button>
    </div>
  );
};
