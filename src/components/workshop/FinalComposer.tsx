"use client";
import React from "react";
import { downloadJson } from "~/lib/browser-io";
import { fixed } from "~/lib/number-format";
import type { MotionLevel, Shot } from "~/lib/workshop/types";
import {
  FinalComposerEmpty,
  FinalComposerMissingClips,
  FinalComposerNotice,
  FinalComposerPreview,
  FinalComposerShotRow,
  FinalComposerSummary,
  type TimelineEntry,
} from "./FinalComposerParts";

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
 * 预览与去成片各降一档。
 */
export const FinalComposer = ({
  shots,
  title,
  onShotsChange,
  onRendered,
  rendered,
  onComposeFilm,
  onGoStoryboard,
  onGoVideo,
}: Props) => {
  const [playing, setPlaying] = React.useState(false);
  const [currentIdx, setCurrentIdx] = React.useState(0);
  const imageTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  /* 分镜编辑期频繁渲染：timeline 与两次聚合原样重建 + 重扫，shots 引用不变时直接复用。 */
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
      /* 静止帧兜底：按住该镜头时长。无画面镜头也要排：既无视频（没有 onEnded）
       * 也无图的镜头，两个推进源都缺席——播放到它就永久停住，只能手动「停止」。 */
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
    /* 与 advance 同口径：无画面镜头也排前进定时器，首个镜头即缺画面时不再卡死在第 1 镜。 */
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
      /* 「按一位小数写数」走 `~/lib/number-format`（规范 16 §16.2.4.54）。 */
      totalDurationSec: Number(fixed(totalDuration, 1) ?? "0"),
      timeline: timeline.map((entry, i) => ({
        order: i + 1,
        shotId: entry.shot.id,
        scene: entry.shot.sceneHeading,
        shotType: entry.shot.shotType,
        cameraAngle: entry.shot.cameraAngle ?? null,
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
    return <FinalComposerEmpty onGoStoryboard={onGoStoryboard} />;
  }

  return (
    <div className="flex-col gap-5">
      <FinalComposerSummary
        clipsDone={clipsDone}
        onExportPlan={exportPlan}
        onStartPlayback={startPlayback}
        onStopPlayback={stopPlayback}
        playing={playing}
        timeline={timeline}
        totalDuration={totalDuration}
      />
      <FinalComposerNotice onComposeFilm={onComposeFilm} rendered={rendered} />
      <FinalComposerPreview
        current={current}
        currentIdx={currentIdx}
        onAdvance={advance}
        playing={playing}
        total={timeline.length}
      />
      {/* Timeline list */}
      <div className="flex flex-col gap-3">
        {timeline.map((entry, idx) => {
          const active = playing && idx === currentIdx;
          return (
            <FinalComposerShotRow
              active={active}
              entry={entry}
              index={idx}
              key={entry.shot.id}
              onUpdateShot={updateShot}
            />
          );
        })}
      </div>
      <FinalComposerMissingClips missingCount={timeline.length - clipsDone} onGoVideo={onGoVideo} />
    </div>
  );
};
