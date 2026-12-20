"use client";

import { useMemo, useState } from "react";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { ExtractToolbar } from "~/components/workshop/ExtractToolbar";
import { useStoryboardPlanner, type Props } from "./use-storyboard-planner";
import { ShotListRow, ShotRow } from "./StoryboardPlanner.parts";
import { ShotReviewPanel } from "./ShotReviewPanel";
import { useShotReview } from "./hooks/use-shot-review";
import { ContentVersionPanel } from "./ContentVersionPanel";
import { useContentVersions } from "./hooks/use-content-versions";

export const StoryboardPlanner = (props: Props) => {
  const { shots, scenes, characters, styles } = props;
  const planner = useStoryboardPlanner(props);
  const {
    aiBusy,
    aiProgress,
    aiError,
    config,
    extractChannelValue,
    setExtractChannelValue,
    extractBusy,
    extractProgress,
    extractStatus,
    extractError,
    extractionLog,
    hasScript,
    handleExtract,
    handleImportFile,
    importFromScript,
    handleAISplit,
    clearShots,
    clearConfirmOpen,
    confirmClearShots,
    cancelClearShots,
    polishIsBusy,
    polishOne,
    setShotApproved,
  } = planner;

  /* 帧级评审的选中镜头：默认第一镜；新增/删除后由读到 shots 的求值得出。 */
  const [reviewShotId, setReviewShotId] = useState<string | null>(null);
  const selectedReviewId = shots.some((shot) => shot.id === reviewShotId)
    ? reviewShotId
    : (shots[0]?.id ?? null);
  const review = useShotReview({
    onShotsChange: props.onShotsChange,
    shotId: selectedReviewId,
    shots,
  });
  const versions = useContentVersions();
  const selectedShot = useMemo(
    () => shots.find((shot) => shot.id === selectedReviewId) ?? null,
    [selectedReviewId, shots],
  );
  /* 「AI 智能拆镜」禁用原因的唯一点（#5951）：未接模型 / 无场景都收进
   * 按钮的 Hint，不再单独占一条横贯提示。 */
  const splitHint =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    config === null || config === undefined
      ? "未配置 LLM：先到右上角「LLM 设置」接入模型；也可用「从剧本导入」。"
      : scenes.length === 0
        ? "先在「剧本」阶段生成场景，再回来拆镜。"
        : undefined;

  return (
    <div className="flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="u-title">
            分镜规划
            <span className="text-ink-muted">({shots.length})</span>
          </h3>
          <p className="text-ink-muted mt-1 text-xs">
            {shots.length > 0
              ? "下一步：逐镜审批。左侧选择镜头，右侧编辑景别、描述与提示词；审批通过后才会进入正式生图。"
              : "把剧本拆成可逐镜审批的镜头序列：从剧本导入，或用 AI 智能拆镜。"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            className="border-border text-primary-strong hover:bg-subtle h-auto rounded-lg px-3 py-1.5"
            disabled={scenes.length === 0 || aiBusy}
            onClick={importFromScript}
            size="xs"
            variant="outline"
          >
            ↓ 从剧本导入
          </Button>
          <Hint label={splitHint} wrap>
            <Button
              className="h-auto rounded-lg px-3 py-1.5"
              disabled={scenes.length === 0 || aiBusy}
              onClick={handleAISplit}
              size="xs"
              variant="primary-solid"
            >
              {aiBusy ? (
                "AI 拆镜中…"
              ) : (
                <>
                  <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={16} />
                  AI 智能拆镜
                </>
              )}
            </Button>
          </Hint>
          {shots.length > 0 && (
            <Button
              className="border-border text-ink-muted hover:bg-subtle h-auto rounded-lg px-3 py-1.5"
              onClick={clearShots}
              size="xs"
              variant="outline"
            >
              清空
            </Button>
          )}
          {/* 出图统一在「镜头生图」页签完成（#5528），这里不再放批量生成。 */}
        </div>
      </div>

      {/* 从剧本提取分镜：分组下拉（工具/本地/远端）+ 提取 */}
      <ExtractToolbar
        busy={extractBusy}
        channelValue={extractChannelValue}
        description="也可用模型从剧本提取分镜；主操作仍是上方的「AI 智能拆镜」。"
        emphasize={false}
        errorText={extractError}
        executionLog={extractionLog}
        extractDisabled={!hasScript}
        extractDisabledReason="未获取到剧本文本(在「剧本」阶段编写后可提取)。仍可用「外部导入」载入分镜脚本或角色卡文件。"
        logStage="character"
        modelEmptyHint="short"
        onChannelValueChange={setExtractChannelValue}
        onExtract={() => {
          void handleExtract();
        }}
        onImportFile={(file) => {
          void handleImportFile(file);
        }}
        progressText={extractProgress}
        statusText={extractStatus}
        title="从剧本提取分镜"
      />

      {aiError ? (
        <div
          className="bg-destructive/10 text-destructive flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
          role="alert"
        >
          <span className="min-w-0 flex-1">{aiError} 修改剧本后重试。</span>
          <Button
            disabled={scenes.length === 0 || aiBusy}
            onClick={handleAISplit}
            size="xs"
            variant="outline"
          >
            重试
          </Button>
        </div>
      ) : aiProgress ? (
        <div className="bg-primary/10 text-primary-strong rounded-lg px-3 py-2 text-xs">
          {aiProgress}
        </div>
      ) : null}

      {shots.length === 0 ? (
        <EmptyState
          action={
            scenes.length > 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button disabled={aiBusy} onClick={importFromScript} size="xs" variant="outline">
                  从剧本导入
                </Button>
                <Button disabled={aiBusy} onClick={handleAISplit} size="xs" variant="primary">
                  AI 智能拆镜
                </Button>
              </div>
            ) : undefined
          }
          className="py-8 text-sm"
          description={
            scenes.length === 0
              ? "先在「剧本」阶段完成剧本与场景，再回来生成分镜。"
              : "剧本已有场景，用「从剧本导入」按场景建议拆，或让 AI 智能拆镜。"
          }
          minHeightClass="min-h-40"
          title="还没有分镜"
          variant="page"
        />
      ) : (
        <>
          {/* 主从双栏：左侧镜头列表回答「有哪几镜、各自到哪一步」，右侧只编辑选中镜。 */}
          <div className="grid min-w-0 gap-3 xl:grid-cols-[260px_minmax(0,1fr)]">
            <aside aria-label="镜头列表" className="min-w-0">
              <div className="border-border bg-surface rounded-xl border p-2">
                <div className="text-ink-muted text-2xs flex items-center justify-between px-1.5 pt-0.5 pb-1.5">
                  <span>镜头</span>
                  <span className="tabular-nums">{shots.length}</span>
                </div>
                <div className="flex flex-col gap-1">
                  {shots.map((shot) => (
                    <ShotListRow
                      key={shot.id}
                      onSelect={() => {
                        setReviewShotId(shot.id);
                      }}
                      selected={selectedReviewId === shot.id}
                      shot={shot}
                    />
                  ))}
                </div>
              </div>
            </aside>
            <div className="min-w-0">
              {selectedShot !== null && (
                <ShotRow
                  characters={characters}
                  key={selectedShot.id}
                  onPolish={() => {
                    void polishOne(selectedShot);
                  }}
                  onRemove={planner.removeShot}
                  onToggleApproval={setShotApproved}
                  onUpdate={planner.updateShot}
                  polishBusy={polishIsBusy(selectedShot.id)}
                  /* 润色错误挂在**这一条**上（规范 16 §16.2.4.33）。 */
                  polishError={planner.polishErrors.get(selectedShot.id)}
                  shot={selectedShot}
                  styles={styles}
                />
              )}
            </div>
          </div>
          {selectedReviewId !== null && (
            <div className="grid min-w-0 gap-3 xl:grid-cols-2">
              <ShotReviewPanel
                c={review}
                onSelect={setReviewShotId}
                selectedId={selectedReviewId}
                shots={shots}
              />
              {selectedShot !== null && (
                <ContentVersionPanel
                  c={versions}
                  currentSnapshot={selectedShot}
                  entityId={selectedShot.id}
                  kind="shot"
                />
              )}
            </div>
          )}
        </>
      )}
      {/* 清空确认走非阻塞弹窗（ISSUE #3771）：原生 confirm() 在内嵌浏览器里
          未被处置会以 0 CPU 卡死同源渲染进程（连 splash.html 都冻结）。 */}
      <ConfirmDialog
        confirmLabel="清空"
        danger
        description="将移除当前全部分镜，不可撤销。"
        onClose={cancelClearShots}
        onConfirm={confirmClearShots}
        open={clearConfirmOpen}
        title="清空所有分镜？"
      />
    </div>
  );
};
