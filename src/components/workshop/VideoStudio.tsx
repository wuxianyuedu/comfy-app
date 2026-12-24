"use client";
/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */

import React from "react";
import { useThrottledProgressMap } from "~/components/ui/use-throttled-progress";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { useModelCatalog } from "./hooks/use-model-catalog";
import { ShotCard } from "./VideoStudio.parts";
import { useVideoStudioGeneration } from "./hooks/use-video-studio-generation";
import { Button } from "~/components/ui/button";
import { FieldLabel } from "~/components/ui/field";
import { SelectMenu } from "~/components/ui/select-menu";
import { Icon } from "~/components/ui/icon";
import { omitKey } from "~/lib/omit-key";
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";
import { runWithConcurrency } from "~/lib/async-pool";
import { ModelCascadeSelect } from "./ModelCascadeSelect";
import { VideoQualityPanel, hasBlockingQcFailure } from "./VideoQualityPanel";
import type { Shot } from "~/lib/workshop/types";
import { FPS_OPTIONS, reworkFailedOnlyImpl, reworkOneImpl } from "./VideoStudioShared";
import type { Props, ReworkDeps } from "./VideoStudioShared";
import { ReworkRegionPickerSlot, VideoStudioEmpty } from "./VideoStudioParts";

// ── 视频工坊主组件（#6444 拆件：共享件与子组件各住一份，本文件留主体）──
export const VideoStudio = ({
  shots,
  modelSelection,
  onModelSelectionChange,
  projectId,
  onOpenModelAdapters,
  onShotsChange,
  onNotice,
  onCancelShot,
  onPrevStage,
  onNextStage,
}: Props) => {
  /* 模型候选目录（#4834）：与测试模型页同一份读数；按选中模型分流本地 / 远端。 */
  const catalog = useModelCatalog("video", modelSelection.mode);
  const selectedCandidate = catalog.resolveCandidate(modelSelection.model);
  const isLocal = selectedCandidate?.workflow !== undefined;
  const channelLabel = selectedCandidate === null ? "未选模型" : isLocal ? "本地" : "API";
  const [fps, setFps] = React.useState(16);
  /* 多镜头同时在跑时的**按条目**进度表（节流 + 同值短路 + 卸载守卫都收在
   * 出口里，规范 16 §16.2.4.68）。此前这一行在两个文件里逐字相同。 */
  const { progress, report: reportProgress, flush: flushProgress } = useThrottledProgressMap();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  /* 批处理的忙碌位走唯一出口（规范 16 §16.2.4.71）：复位此前写在循环之后，
   * 循环里抛错就永远停在「批处理中」。 */
  const batch = useBusyAction();
  /* 局部重绘框选：哪一镜在画矩形（ISSUE #5506 local-redraw region）。 */
  const [regionPickerShotId, setRegionPickerShotId] = React.useState<string | null>(null);

  /* 生成期轮询的页签门控（ISSUE #4598）：轮询循环是跨渲染的 async 函数，
   * 读不到渲染期的 context 值——可见性走 ref（effect 内同步，不渲染期写 ref）。 */
  const isTabActive = useViewTabActive();
  const tabActiveRef = React.useRef(isTabActive);
  React.useEffect(() => {
    tabActiveRef.current = isTabActive;
  }, [isTabActive]);

  const { generateClip } = useVideoStudioGeneration({
    flushProgress,
    fps,
    modelSelection,
    onNotice,
    patchShot,
    projectId,
    reportProgress,
    selectedCandidate,
    setShotError,
    tabActiveRef,
  });

  /* 受控返修共享依赖（不持有额外 IO）。 */
  const reworkDeps: ReworkDeps = {
    shots,
    onNotice,
    runBatch: (fn) => batch.run(fn),
    generate: generateClip,
  };

  const doneCount = React.useMemo(
    () => shots.filter((s) => s.clipUrl !== undefined && s.clipUrl !== "").length,
    [shots],
  );
  const pending = React.useMemo(
    () =>
      shots.filter(
        (s) =>
          (s.clipUrl === undefined || s.clipUrl === "") &&
          (!s.clipStatus || s.clipStatus === "idle" || s.clipStatus === "failed"),
      ),
    [shots],
  );

  function patchShot(id: string, p: Partial<Shot>) {
    onShotsChange((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s)));
  }

  function setShotError(id: string, message: string | undefined) {
    setErrors((prev) => {
      if (message !== undefined && message !== "") {
        return { ...prev, [id]: message };
      }
      return omitKey(prev, id);
    });
  }

  async function generateBatch() {
    if (pending.length === 0) {
      return;
    }
    await batch.run(() =>
      /* 有界并发（见 WORKSHOP_BATCH_CONCURRENCY）：同镜头生图批量。 */
      runWithConcurrency([...pending], WORKSHOP_BATCH_CONCURRENCY, async (shot) => {
        if ((shot.clipUrl !== undefined && shot.clipUrl !== "") || shot.clipStatus === "running") {
          return;
        }
        await generateClip(shot);
      }),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 模型选择（#4834 统一级联）：先选模式（文生视频 / 图生视频…）再选模型；
          本地 ComfyUI 工作流以「本地模型」组出现，生成时按候选分流两条通道。 */}
      <div className="flex flex-wrap items-center gap-2">
        <ModelCascadeSelect
          kind="video"
          onSelectionChange={onModelSelectionChange}
          selection={modelSelection}
        />
        <Button
          className="text-ink-muted hover:text-ink bg-subtle hover:bg-surface-2 h-auto gap-1 rounded-lg px-3 py-1.5"
          onClick={onOpenModelAdapters}
          size="xs"
          variant="ghost"
        >
          <Icon data-icon="inline-start" name="settings" size={16} />
          模型适配
        </Button>
        <FieldLabel className="flex items-center gap-2 text-xs">
          <span className="text-ink-muted">帧率</span>
          <SelectMenu
            className="bg-subtle! border-border! text-xs"
            onChange={(v) => {
              setFps(Number(v) || 16);
            }}
            options={FPS_OPTIONS}
            placeholder="帧率"
            value={String(fps)}
          />
        </FieldLabel>
        <Button
          className="ml-auto h-auto rounded-lg px-3 py-1.5"
          disabled={batch.busy || pending.length === 0 || selectedCandidate === null}
          onClick={() => {
            void generateBatch();
          }}
          size="xs"
          variant="primary-solid"
        >
          {batch.busy ? "批量生成中…" : `批量生成视频 (${pending.length})`}
        </Button>
        <Button
          className="text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          disabled={hasBlockingQcFailure(shots)}
          onClick={onNextStage}
          size="xs"
          variant="secondary"
        >
          去合成 →
        </Button>
      </div>

      {shots.length === 0 ? (
        <VideoStudioEmpty onPrevStage={onPrevStage} />
      ) : (
        <div className="flex flex-col gap-3">
          {shots.map((shot) => (
            <ShotCard
              channelLabel={channelLabel}
              error={errors[shot.id]}
              fps={fps}
              key={shot.id}
              modelReady={selectedCandidate !== null}
              onCancel={() => {
                onCancelShot(shot);
              }}
              onGenerate={() => {
                void generateClip(shot);
              }}
              onPatch={(p) => {
                patchShot(shot.id, p);
              }}
              progress={progress[shot.id] ?? 0}
              shot={shot}
            />
          ))}
        </div>
      )}

      {shots.length > 0 && (
        <VideoQualityPanel
          onRework={(kind, shotId) => {
            const shot = shots.find((item) => item.id === shotId);
            if (shot === undefined) {
              return;
            }
            if (kind === "local-redraw") {
              setRegionPickerShotId(shot.id);
              return;
            }
            void reworkOneImpl(reworkDeps, shot, kind);
          }}
          onReworkFailed={() => {
            void reworkFailedOnlyImpl(reworkDeps);
          }}
          shots={shots}
        />
      )}
      <ReworkRegionPickerSlot
        onClose={() => {
          setRegionPickerShotId(null);
        }}
        onConfirmRegion={(shot, region) => {
          setRegionPickerShotId(null);
          void reworkOneImpl(reworkDeps, shot, "local-redraw", { region, reason: "局部重绘" });
        }}
        shotId={regionPickerShotId}
        shots={shots}
      />
      {shots.length > 0 && (
        <p className="text-ink-muted text-2xs">
          已完成 {doneCount}/{shots.length} 片段 —
          片段与首帧会自动进入「成片合成」时间线;可随时回来重跑单个镜头。
        </p>
      )}
      {shots.length > 0 && (
        <Button
          className="text-ink-muted hover:text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          onClick={onPrevStage}
          size="xs"
          variant="secondary"
        >
          ← 回镜头生图
        </Button>
      )}
    </div>
  );
};
