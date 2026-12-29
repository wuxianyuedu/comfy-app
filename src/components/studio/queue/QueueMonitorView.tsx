"use client";

import { memo } from "react";

import { Boxes, ListChecks, WifiOff, X } from "lucide-react";

import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { PageHeader } from "~/components/ui/page-header";
import { Skeleton } from "~/components/ui/skeleton";
import { SectionCard } from "~/components/workshop/ModelTestSectionCard";
import { ModelTestTree } from "~/components/workshop/ModelTestTree";

import type { QueueModelTreeController } from "./hooks/use-queue-model-tree";
import { useQueueMonitorViewState } from "./hooks/use-queue-monitor-view-state";
import type { QueueMonitorController } from "./hooks/use-queue-monitor";
import { QueueOverview } from "./QueueMonitorParts";
import {
  CancelAllDialog,
  CancelSingleDialog,
  QueueActionBar,
  QueueListFooter,
} from "./QueueMonitorActions";

/** 左树不需要「正在生成」标记：引用恒定的空集合，避免每次渲染造新 Set。 */
const EMPTY_GENERATING_MODELS = new Set<string>();

/** 在线时的跑动中富卡（#5075 从主视图拆出，守 400 行函数长度硬闸）：

/* #6444 拆件：三个子区块组件搬到 `QueueMonitorViewParts.tsx`，本文件留主视图本体。 */
import { QueueListSections, QueueRunningSection } from "./QueueMonitorViewParts";

const QueueMonitorAlerts = ({
  banner,
  c,
  empty,
  hasAny,
  onOpenComfyui,
}: {
  banner: { description: string; title: string };
  c: QueueMonitorController;
  empty: { description: string; title: string };
  hasAny: boolean;
  onOpenComfyui: () => void;
}) => (
  <>
    {c.refreshError === null ? null : (
      <div className="mb-6" role="alert">
        <EmptyState
          description={`${c.refreshError}。当前列表保留上一次成功读数，不代表实时队尾。`}
          variant="hint"
        />
      </div>
    )}

    {c.loadError !== null && c.loadError !== "" ? (
      <div className="mb-6" role="alert">
        <EmptyState
          className="mb-0"
          description="读不到任务记录时不沿用旧数据 —— 把已经结束的条目显示成还在跑，比读到空更坏。可能是服务未启动或网络中断。"
          title={c.loadError}
          variant="hint"
        />
        <div className="mt-2">
          <Button
            className="rounded-lg px-2.5"
            onClick={() => {
              c.refresh(true);
            }}
            size="xs"
            variant="outline"
          >
            重试
          </Button>
        </div>
      </div>
    ) : null}
    {/* 离线且还有任务：横幅说明「不会开始」，列表照常铺开（数据来自本地库） */}
    {!c.online && hasAny ? (
      <Alert className="mb-6" variant="warning">
        <WifiOff />
        <AlertTitle>{banner.title}</AlertTitle>
        <AlertDescription>{banner.description}</AlertDescription>
        <AlertAction>
          <Button
            className="border-warning/40 text-warning-strong hover:bg-warning/10 gap-1 rounded-lg px-2.5"
            onClick={onOpenComfyui}
            size="xs"
            variant="outline"
          >
            去「ComfyUI」页启动
          </Button>
        </AlertAction>
      </Alert>
    ) : null}

    {/* 离线且一条任务都没有：保留整页空态（有按钮的引导入口） */}
    {!c.online && !hasAny ? (
      <EmptyState
        action={
          <Button onClick={onOpenComfyui} size="sm" variant="outline">
            去「ComfyUI」页启动
          </Button>
        }
        description={empty.description}
        icon={ListChecks}
        title={empty.title}
      />
    ) : null}
  </>
);

const QueueMonitorViewInner = ({
  c,
  onOpenComfyui,
  onOpenVideoQueue,
  tree,
}: {
  c: QueueMonitorController;
  onOpenComfyui: () => void;
  onOpenVideoQueue: () => void;
  tree: QueueModelTreeController;
}) => {
  /* 先收成局部常量：属性上的收窄在事件闭包里会失效，不收就得写
   * `c.running?.id ?? ""` 这种「拿空串假装它存在」的兜底。 */
  const {
    banner,
    empty,
    handleCancel,
    handleCopy,
    handleMoveToPosition,
    handleMoveUp,
    handleOpenFolder,
    handleOpenLog,
    handleRetry,
    handleToggleParams,
    hasActive,
    hasAny,
    keepIds,
    offlineNote,
    queued,
    queuedRows,
    recent,
    running,
    runningHint,
    runningRows,
    totalQueueEtaText,
    treeCurrentKind,
  } = useQueueMonitorViewState({ c, tree });

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="wide"
    >
      {/* 屏名由页签给出，页头不再重复一次可见标题（`srTitle` 只留给读屏）——
          此前页签写「队列」、这里的大标题也写「队列」，同一件事占两行而读者
          什么都没多知道（ISSUE #1693，接 ISSUE #1423 没走完的那一半）。
          那句「多久读一次、位次怎么排」不是每次看屏都要读的，收成悬浮说明 ——
          由顶栏标题右侧那颗问号承载（`viewHelp()`），页头里不再放第二颗。 */}
      <PageHeader srTitle={pageHeaderTitle("queue")} />

      {/* 位次统计与操作挂到顶栏（`ViewActions`）—— 见 `ViewActions` 里那段
          「屏名由页签给出之后，留在屏内那一行只剩右对齐的几颗控件」（ISSUE #1871）。 */}
      <QueueActionBar
        cancelAllBusy={c.cancelAllBusy}
        hasActive={hasActive}
        lastSyncedAt={c.lastSyncedAt}
        onOpenVideoQueue={onOpenVideoQueue}
        pauseBusy={c.pauseBusy}
        paused={c.paused}
        pauseKnown={c.pauseKnown}
        refresh={c.refresh}
        refreshing={c.refreshing}
        requestCancelAll={c.requestCancelAll}
        togglePause={c.togglePause}
        waitingCount={c.waitingCount}
      />

      <QueueMonitorAlerts
        banner={banner}
        c={c}
        empty={empty}
        hasAny={hasAny}
        onOpenComfyui={onOpenComfyui}
      />

      {c.online || hasAny ? (
        <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
          {/* ── 左栏：用途 / 模式 / 模型 树（#5019）—— 选中一片叶子即按模型
              过滤右侧三段列表；再点同一片取消筛选。候选口径与测试模型页
              同一份（useModelTestTree）。 ── */}
          <aside className="w-full shrink-0 xl:w-64">
            <SectionCard hint="按模型筛选队列" icon={<Boxes />} title="用途 / 模式 / 模型">
              {tree.loading ? (
                <div aria-label="加载中" className="flex flex-col gap-2" role="status">
                  {[0, 1, 2].map((i) => (
                    <Skeleton className="h-9 w-full rounded-lg" key={i} />
                  ))}
                </div>
              ) : tree.entries.length === 0 ? (
                <p className="text-ink-muted bg-canvas rounded-lg px-3 py-2 text-xs leading-relaxed">
                  还没有可选的模型候选 —— 到测试模型页或「设置 → 远程模型」配置后出现在这里。
                </p>
              ) : (
                <ModelTestTree
                  className="text-sm"
                  currentKind={treeCurrentKind}
                  currentMode={tree.selection?.mode ?? ""}
                  entries={tree.entries}
                  generatingModels={EMPTY_GENERATING_MODELS}
                  loading={false}
                  onSelect={tree.select}
                  selectedValue={tree.selection?.value ?? ""}
                />
              )}
            </SectionCard>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col gap-6">
            {/* 筛选提示：选中模型后亮出来源与清除入口，不靠记忆记住当前筛的是谁。 */}
            {tree.activeLabel ? (
              <p
                className="border-primary/30 bg-primary-soft text-primary-strong flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs"
                role="status"
              >
                已按模型筛选：{tree.activeLabel}
                <Button
                  aria-label="清除模型筛选"
                  className="gap-1 rounded-full px-2"
                  onClick={tree.clear}
                  size="xs"
                  variant="ghost"
                >
                  <X aria-hidden className="size-3" data-icon="inline-start" />
                  清除
                </Button>
              </p>
            ) : null}

            {/* 搜索 / 状态筛选 / 全局指标：主视图只保留三段任务明细。 */}
            <QueueOverview
              hasMore={c.hasMore}
              loadedCount={c.loadedCount}
              loadingMore={c.loadingMore}
              matchedCount={c.matchedCount}
              onClearToday={c.clearTodayFilter}
              onLoadMore={c.loadMore}
              onSearchChange={c.setSearch}
              onStatusChange={c.setStatusFilter}
              onTodayFilter={c.selectTodayFilter}
              search={c.search}
              stats={c.stats}
              statusFilter={c.statusFilter}
              todayOnly={c.todayOnly}
              total={c.total}
            />
            <QueueRunningSection
              c={c}
              keepIds={keepIds}
              offlineNote={offlineNote}
              running={running}
              runningHint={runningHint}
              runningRows={runningRows}
            />

            <QueueListSections
              actions={{
                cancel: handleCancel,
                copy: handleCopy,
                moveToPosition: handleMoveToPosition,
                moveUp: handleMoveUp,
                openFolder: handleOpenFolder,
                openLog: handleOpenLog,
                retry: handleRetry,
                toggleParams: handleToggleParams,
              }}
              c={c}
              filterLabel={tree.activeLabel}
              onClearFilter={tree.clear}
              queued={queued}
              queuedRows={queuedRows}
              recent={recent}
              totalQueueEtaText={totalQueueEtaText}
            />
            <QueueListFooter c={c} />
          </div>
        </div>
      ) : null}

      <CancelAllDialog
        busy={c.cancelAllBusy}
        onClose={c.closeCancelAll}
        onConfirm={() => {
          void c.confirmCancelAll();
        }}
        open={c.cancelAllOpen}
      />
      <CancelSingleDialog
        busy={c.cancelConfirm !== null && c.isBusy(c.cancelConfirm.id)}
        onClose={c.closeCancelConfirm}
        onConfirm={() => {
          void c.confirmCancel();
        }}
        target={c.cancelConfirm}
      />
    </DocumentFrame>
  );
};

export const QueueMonitorView = memo(QueueMonitorViewInner);
