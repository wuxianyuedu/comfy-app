"use client";
/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
import React from "react";
import { useThrottledProgressMap } from "~/components/ui/use-throttled-progress";
import { Button } from "~/components/ui/button";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useItemAction } from "~/components/ui/use-item-action";
import type { Shot } from "~/lib/workshop/types";
import { autoselectShot } from "~/lib/production/run-client";
import { reviewScoreMean } from "~/lib/production/review-types";
import { fixed } from "~/lib/number-format";
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";
import { runWithConcurrency } from "~/lib/async-pool";
import { useModelCatalog } from "./hooks/use-model-catalog";
import { parseShotSize, type ShotSizeState } from "./shot-size-config";
import { useShotStudioGeneration } from "./hooks/use-shot-studio-generation";
import { ShotFilmStrip } from "./ShotFilmStrip";
import { ShotInspector } from "./ShotInspector";
import { errorMessage } from "~/lib/error-message";
import { ShotReviewDialog } from "~/components/agent-run/ShotReviewDialog";
import { omitKey } from "~/lib/omit-key";
import { ShotStudioToolbar } from "./ShotStudioToolbar";
import type { Props } from "./ShotStudioParts";
import { ShotStudioEmpty, useAutoFillPrompts } from "./ShotStudioParts";

export const ShotStudio = ({
  shots,
  scenes,
  characters,
  styles,
  modelSelection,
  onModelSelectionChange,
  projectId,
  onOpenModelAdapters,
  onShotsChange,
  onNotice,
  onCancelShot,
  onNextStage,
  onPrevStage,
}: Props) => {
  /* 模型候选目录（#4834）：与测试模型页同一份读数；按选中模型分流本地 / 远端。 */
  const catalog = useModelCatalog("image", modelSelection.mode);
  const selectedCandidate = catalog.resolveCandidate(modelSelection.model);
  const isLocal = selectedCandidate?.workflow !== undefined;
  const channelLabel = selectedCandidate === null ? "未选模型" : isLocal ? "本地" : "API";
  /** 高级 · 种子输入（空 = 每次自动随机；数字 = pin 住复现）。 */
  const [seedInput, setSeedInput] = React.useState("");
  /** 全镜头共用的「比例 + 像素 + 对齐」尺寸三段状态（issue #145 需求 3）。
   * 初值取第一条镜头已带的 WxH 参数反解，历史尺寸不丢。 */
  const [shotSize, setShotSize] = React.useState<ShotSizeState>(() =>
    parseShotSize(shots[0]?.params.size ?? undefined),
  );
  /* 多镜头同时在跑时的**按条目**进度表（节流 + 同值短路 + 卸载守卫都收在
   * 出口里，规范 16 §16.2.4.68）。此前这一行在两个文件里逐字相同。 */
  const { progress, report: reportProgress, flush: flushProgress } = useThrottledProgressMap();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  /* 批处理的忙碌位走唯一出口（规范 16 §16.2.4.71）：它此前复位写在循环之后，
   * 循环里抛错就永远停在「批处理中」。 */
  const batch = useBusyAction();
  /** 提示词被用户手改过的镜头 —— 自动预填不得覆盖。 */
  const editedRef = React.useRef<Set<string>>(new Set());

  const busyCount = React.useMemo(
    () => shots.filter((s) => s.status === "running").length,
    [shots],
  );
  const doneCount = React.useMemo(
    () => shots.filter((s) => s.imageUrl !== undefined && s.imageUrl !== "").length,
    [shots],
  );
  const failedCount = React.useMemo(
    () => shots.filter((s) => s.status === "failed").length,
    [shots],
  );
  const pending = React.useMemo(
    () =>
      shots.filter(
        (s) =>
          (s.imageUrl === undefined || s.imageUrl === "") &&
          (s.status === "idle" || s.status === "failed"),
      ),
    [shots],
  );

  // ── 自动预填：分镜输出 → 图片提示词（逻辑收在 useAutoFillPrompts）──
  useAutoFillPrompts(shots, { scenes, characters, styles }, onShotsChange, editedRef);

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

  const { generateShot } = useShotStudioGeneration({
    characters,
    flushProgress,
    modelSelection,
    onNotice,
    patchShot,
    projectId,
    reportProgress,
    seedInput,
    selectedCandidate,
    setShotError,
    shotSize,
  });

  /** 抽卡优选（FR-QA-04④ · #2612）：连发 N 次单镜生成收集候选任务号，
   *  服务端逐张视觉评审选均分最高者；赢家 imageUrl / taskId / 评审判定
   *  patch 回镜头草稿（草稿自动保存落 production）。仅本地通道有任务行可评。
   *  忙标记走 useItemAction（P37 出口），不自己养一条「某一条在忙」。 */
  const gachaAction = useItemAction();
  const gachaShot = (shot: Shot, count: number): Promise<void> =>
    gachaAction.run(shot.id, async () => {
      const taskIds: Array<string> = [];
      for (let i = 0; i < count; i++) {
        const tid = await generateShot(shot);
        if (tid !== null && tid !== "") {
          taskIds.push(tid);
        }
      }
      if (taskIds.length < 2) {
        onNotice("有效候选不足 2 张（生成失败或无任务行），无法优选");
        return;
      }
      try {
        const res = await autoselectShot(projectId, shot.id, taskIds);
        patchShot(shot.id, {
          taskId: res.winnerTaskId,
          imageUrl: res.winnerImageUrl,
          status: "done",
        });
        const summary = res.candidates
          .map((c) => {
            const mean = c.verdict ? reviewScoreMean(c.verdict) : null;
            return `${c.taskId.slice(-4)}：${mean === null ? "无产物" : (fixed(mean, 1) ?? "?")}`;
          })
          .join(" / ");
        onNotice(`优选完成：…${res.winnerTaskId.slice(-4)} 胜出（${summary}）`);
      } catch (error: unknown) {
        onNotice(errorMessage(error, "优选失败"));
      }
    });

  /* 当前检查器里的镜头（ISSUE #5324）：缺省落在第一镜，删镜后回落到新的第一镜。
   * 胶片条只负责选中，不再「滚动到卡片」——属性都在右侧检查器里。 */
  const [selectedShotId, setSelectedShotId] = React.useState<string | null>(null);
  const selectedShot = shots.find((shot) => shot.id === selectedShotId) ?? shots[0] ?? null;
  /* AI 评审 / 人工裁决复用既有弹窗（网络在 useShotReview 里），这里只管打开哪一镜。 */
  const [reviewShotId, setReviewShotId] = React.useState<string | null>(null);
  const reviewShot = shots.find((shot) => shot.id === reviewShotId) ?? null;

  async function generateBatch() {
    if (pending.length === 0) {
      return;
    }
    await batch.run(() =>
      /* 有界并发（见 WORKSHOP_BATCH_CONCURRENCY）：在跑的与排队的同存，
       * 不再「await 一条到底再提交下一条」地空转。 */
      runWithConcurrency([...pending], WORKSHOP_BATCH_CONCURRENCY, async (shot) => {
        // 每轮重新检查存活 —— 用户可能在运行中编辑 / 删除。
        if (shot.status === "running" || (shot.imageUrl !== undefined && shot.imageUrl !== "")) {
          return;
        }
        await generateShot(shot);
      }),
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ShotStudioToolbar
        batchBusy={batch.busy}
        batchReady={selectedCandidate !== null}
        busyCount={busyCount}
        doneCount={doneCount}
        failedCount={failedCount}
        modelSelection={modelSelection}
        onGenerateBatch={() => {
          void generateBatch();
        }}
        onJumpToFailure={() => {
          const failed = shots.find((shot) => shot.status === "failed");
          if (failed !== undefined) {
            setSelectedShotId(failed.id);
          }
        }}
        onModelSelectionChange={onModelSelectionChange}
        onOpenModelAdapters={onOpenModelAdapters}
        onSeedChange={setSeedInput}
        onShotSizeChange={setShotSize}
        pendingCount={pending.length}
        seedInput={seedInput}
        shotSize={shotSize}
        totalCount={shots.length}
      />
      {shots.length === 0 ? (
        <ShotStudioEmpty onPrevStage={onPrevStage} />
      ) : (
        /* 镜头板 + 属性检查器（ISSUE #5324）：左列用可扫的镜头板总览进度，
         * 右列检查器承载选中镜头的全部可编辑属性，按语义分区折叠。 */
        <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-2">
            <ShotFilmStrip
              layout="grid"
              onJump={(shot) => {
                setSelectedShotId(shot.id);
              }}
              selectedId={selectedShot?.id}
              shots={shots}
            />
            <p className="text-ink-soft text-2xs">
              点选镜头查看与编辑属性；镜头板上的状态条显示成图 / 失败 / 评审进度。
            </p>
          </div>
          {selectedShot !== null && (
            <ShotInspector
              allShots={shots}
              busyCount={busyCount}
              channelLabel={channelLabel}
              characters={characters}
              error={errors[selectedShot.id]}
              gachaBusy={gachaAction.isBusy(selectedShot.id)}
              isLocal={isLocal}
              modelReady={selectedCandidate !== null}
              onAnchorsChange={(id, anchors) => {
                patchShot(id, { anchors });
              }}
              onCancel={(s) => {
                onCancelShot(s);
              }}
              onCoverageChange={(id, patch) => {
                patchShot(id, patch);
              }}
              onGacha={(s, n) => {
                void gachaShot(s, n);
              }}
              onGenerate={(s) => {
                void generateShot(s);
              }}
              onOpenReview={(s) => {
                setReviewShotId(s.id);
              }}
              onPromptChange={(id, prompt) => {
                editedRef.current.add(id);
                patchShot(id, { prompt });
              }}
              onReferenceImagesChange={(id, images) => {
                patchShot(id, { referenceImages: images });
              }}
              onRolesChange={(id, roles) => {
                patchShot(id, { referenceRoles: roles });
              }}
              onSegmentsChange={(id, segments) => {
                patchShot(id, { segments });
              }}
              progress={progress[selectedShot.id] ?? 0}
              scenes={scenes}
              shot={selectedShot}
            />
          )}
        </div>
      )}

      {/* 收尾行：状态与阶段导航同级但不同权重——导航是 ghost，真正的本段主操作在列表之上。 */}
      <div className="border-border-subtle flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="text-ink-muted text-2xs">
          {shots.length > 0
            ? `已生成 ${doneCount}/${shots.length} 镜 — 图片会自动作为下一阶段「视频生成」的首帧;缺失镜头仍可回上一阶段补齐。`
            : "镜头就绪后可在上方批量出图。"}
        </p>
        <Button onClick={onNextStage} size="sm" variant="ghost">
          下一阶段 →
        </Button>
      </div>

      {reviewShot !== null && (
        <ShotReviewDialog
          onOpenChange={(open) => {
            if (!open) {
              setReviewShotId(null);
            }
          }}
          open
          projectId={projectId}
          shot={{
            id: reviewShot.id,
            name: reviewShot.sceneHeading || `镜头 ${reviewShot.index + 1}`,
          }}
        />
      )}
    </div>
  );
};
