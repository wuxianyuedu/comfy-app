"use client";

// 详情面板主体：画布预览 / 参考图装载 / 源文件等页签的内容。纯展示。

import React from "react";

import type { SourceModalData } from "~/components/studio/panels/SourceModal";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { DETAIL_LOADING_LABEL, type DetailTab } from "../workflow-library-detail-config";
import type { WorkflowRow } from "../workflow-library-config";
import { LazyJsonViewer } from "~/components/ui/lazy-json-viewer";
import { ErrorBoundary } from "~/components/ui/error-boundary";
import { useLazyChunkFallback } from "~/components/ui/use-lazy-chunk-fallback";
import { PageLoading } from "~/components/ui/page-loading";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { SelectMenu } from "~/components/ui/select-menu";
import { modeGroupLabel, modeLabel } from "../workflow-library-config";
import { ReferenceLoaderTab } from "./ReferenceLoaderTab";

/* ── 两个页签的重型内容各自懒加载（规范 §12.19 / 02 §2.9）──
 * 本面板常驻，下面挂着画布引擎 `@xyflow/react` 与 `react18-json-view`；此前静态
 * import，打开工作流库看一眼列表也要把两者拖进静态图（见 check-barrel-heavy-deps）。
 * 改 `React.lazy` 后只在切到对应页签时下载；`key=workflow.id` 重建语义不变。 */
const LazyWorkflowCanvasNodePreview = React.lazy(() =>
  import("../WorkflowCanvasNodePreview").then((m) => ({
    default: m.WorkflowCanvasNodePreview,
  })),
);

/** 页签内容区的局部加载态：懒分块还在下载 / 现编译时，spinner 只占这一块
 *  面板，不冒泡到路由级边界（那里换来的整屏加载会把侧栏一起顶掉 —— 不允许）。
 *  导出给 `WorkflowLibraryDetailView` 的 IO 页签 Suspense 用：同一件事只写一份。 */
export const TabContentLoading = ({ label }: { label: string }) => {
  return (
    <div className="flex h-full min-h-40 items-center justify-center">
      <PageLoading label={label} />
    </div>
  );
};

type DetailBodyProps = {
  /** **两个页签共用的当前模式**（详情层持有，见 `WorkflowLibraryDetailController`
   *  的 `activeMode`）：画布卡片列按它渲染，与详情头部的类型徽标同一件事。 */
  activeMode: string | null;
  isLoading: boolean;
  /** 多模式工作流的模式切换（画布预览节点的类型 chip 可点选默认模式）。 */
  meta?: {
    defaultMode: string;
    modes: Array<string>;
    onModeChange: (code: string) => void;
  };
  /** 对外参数落点持久化（画布预览拖圆点改落点）。 */
  onPatchParamMap?: (next: Record<string, unknown>) => Promise<void>;
  /** seed 类参数的「控件后行为」持久化（画布预览节点与 IO 编辑一致）。 */
  onSeedModeChange?: (ioKey: string, mode: string) => void;
  /** 模板 paramMap（对外参数落点），画布节点页签据此标出对外参数与落点。 */
  paramMap: Record<string, unknown>;
  sourceData: SourceModalData | null;
  /** 本面板承载的页签 —— 每个页签各自一个面板（`ui/tabs` 的 Panel）。 */
  tab: DetailTab;
  usable: boolean;
  workflow: WorkflowRow;
  workflowIO: WorkflowIOMap | null;
};

export const DetailBody = ({
  workflow,
  tab,
  isLoading,
  workflowIO,
  paramMap,
  sourceData,
  usable,
  activeMode,
  meta,
  onSeedModeChange,
  onPatchParamMap,
}: DetailBodyProps) => {
  /* 懒加载的画布预览撞上「分块已被换掉」时，这一块自己给出路（见下方边界）。 */
  const chunkFallback = useLazyChunkFallback("画布预览");
  /* 换工作流 / 首次打开时详情查询尚未排空：此时表单拿不到 IO，预览会先渲染
   * 一遍无参卡片再被真实 IO 顶掉（整块高度改变 → 页面跳一下），参数页签同
   * 理。统一的处理是「还没就绪就不渲染页签内容」——container 用 min-h-0 撑满
   * 父级，不会出现半渲染的中间态。但查询可能跑好几秒（detailFull 实测 4s+），
   * 期间只留空白会让「选中工作流后卡在详情」看起来像死机（ISSUE #4592），
   * 所以这一段给**局部**加载态：spinner 只占页签内容区，头部与页签条照常显示；
   * 后台 refetch（数据已在，isLoading 为假）不走这一支，不会闪。 */
  if (isLoading) {
    return <TabContentLoading label={DETAIL_LOADING_LABEL} />;
  }

  /* 生效模式（#5351：模式行收拢到画布面板左上角，宿主卡片与 use 面板不再各挂
   * 一份）：初值取详情层的当前模式，未切过回落 meta 的默认模式，再回落类型。
   * 与画布预览内部 `resolveWorkflowMode` 的回退链同一形状。 */
  const effectiveMode = activeMode ?? meta?.defaultMode;

  return (
    <>
      {(tab === "canvas" || tab === "use") && (
        /* 「编辑对外参数 / 实际使用」是同一份预览的两个视图模式：两个分支**必须
         * 渲染同一棵元素树**（同样包裹层 + `WorkflowCanvasNodePreview`，只差
         * `viewMode`），页签切换时 React 才认成同一实例，表单值/运行态/结果图不丢
         * （外层常驻容器见 `WorkflowLibraryDetailView`）。画布页签吃满可用高度
         * （ISSUE #596），外层 `min-h-0 flex-1` 与本层 `h-full` 缺一不可。
         * 编辑器入口只保留详情头部那颗（同一 `onEdit`，#5345）——
         * 此前预览行里那颗是与它逐字重复的第二入口。 */
        <div className="border-border bg-panel-deep flex h-full min-h-105 flex-col rounded-2xl border p-1">
          {/* 模式行（#5351：从宿主卡片与 use 面板收拢到面板左上角）。落点写入
              `paramMap.source.mode:<模式>`、生成载荷按生效模式组装——归属哪个
              模式必须可读可切。多模式渲染下拉（选模式 = 同时改当前模式与默认
              模式，落库，与原卡片下拉同一语义）；单模式给只读 chip。这一行在
              canvas / use 两分支**原样渲染**——共享实例契约要求两棵树一致。 */}
          <div className="flex items-center gap-2 px-3 py-2">
            <span className="text-ink-faint text-xs font-medium">模式</span>
            {meta && meta.modes.length > 1 ? (
              <SelectMenu
                autoFitFromOptions={false}
                className="border-border-strong! text-2xs h-auto bg-transparent! px-2 py-0.5"
                labels={Object.fromEntries(meta.modes.map((code) => [code, modeLabel(code)]))}
                onChange={meta.onModeChange}
                options={meta.modes}
                popoverMinWidth={150}
                value={effectiveMode ?? workflow.taskType}
              />
            ) : (
              <span className="border-border-strong text-ink-bright text-2xs rounded-md border px-2 py-0.5 font-medium">
                {modeGroupLabel(effectiveMode ?? workflow.taskType)}
              </span>
            )}
          </div>
          {/* 画布预览：宿主运行卡片居中，两侧各并排一列卡片 —— 左侧是「对外
              输入参数」（要什么、落到哪一行），右侧是「对外输出参数」（给什么）。
              三列一起参与居中，不用固定留白挂靠；窄面板放不下时由 outer 的
              `overflow-auto` 横向滚动。 */}
          <div className="flex min-h-0 flex-1 justify-center px-2 py-4">
            {/* 横向仍可滚（三列常宽过面板）；纵向交给画布撑开（见上面的高度链条）。*/}
            <div className="flex min-h-0 w-full min-w-0 flex-1 justify-center overflow-x-auto overflow-y-hidden">
              {/* key=workflow.id：切换左侧工作流时重建预览，避免上一工作流的
                运行结果/状态/表单残留（详情区复用的是同一 DOM 位置）。 */}
              {/* 画布预览是懒加载的（下面挂着画布引擎）：dev server 重建后它的分块
                  可能已被换掉，`import()` 只剩 reject。没有这层边界时错误会冒到路由级
                  边界、把整个工作流库打成错误页。 */}
              {/* Suspense 同理必须在**本地**：懒分块下载期间组件会 suspend，没有
                  局部边界就会一路冒到路由级 fallback（app/loading.tsx），把侧栏 +
                  列表 + 详情整屏顶成「加载中」（ISSUE #3800）。fallback 只占画布区，
                  外层卡片框架立即出现，切换页签不闪整屏。 */}
              <ErrorBoundary fallback={chunkFallback}>
                <React.Suspense fallback={<TabContentLoading label="加载画布预览…" />}>
                  <LazyWorkflowCanvasNodePreview
                    /* 生效模式取详情层那一份（两个页签共用）；`defaultMode` 仍传，
                     * 作为「未切过时的初值」与卡片上的默认标记。 */
                    defaultMode={activeMode ?? meta?.defaultMode}
                    key={workflow.id}
                    modes={meta?.modes}
                    onPatchParamMap={onPatchParamMap}
                    onSeedModeChange={onSeedModeChange}
                    paramMap={paramMap}
                    taskType={workflow.taskType}
                    usable={usable}
                    /* 页签即视图模式：「画布」页签可生成、可看结果，
                     * 「编辑对外参数」页签是参数落点编辑画布。 */
                    viewMode={tab === "use" ? "use" : "edit"}
                    workflowId={workflow.id}
                    workflowIO={workflowIO}
                    workflowName={workflow.name}
                  />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          </div>
        </div>
      )}

      {tab === "reference" && (
        /* 「参考图装载」独立页签（ISSUE #4526）：与列表行徽标同一份契约口取数，
         * 只渲染参考图槽位的装载配置。轻面板，不拉画布引擎。#4593：传入 RAW
         * 原件，挂载节点按名字展示。 */
        <ReferenceLoaderTab
          activeMode={activeMode}
          io={workflowIO}
          onPatchParamMap={onPatchParamMap}
          paramMap={paramMap}
          rawJson={sourceData?.source}
        />
      )}

      {tab === "source" && (
        <div className="border-border bg-panel-deep flex flex-col rounded-2xl border p-1">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-ink-faint text-xs font-medium">工作流(RAW)格式原件</span>
          </div>
          <div
            className={`bg-canvas-deep ${EMBEDDED_SCROLL_MAX_HEIGHT} min-h-0 overflow-hidden rounded-xl`}
          >
            {sourceData?.source === null || sourceData?.source === undefined ? (
              <div className="flex h-full items-center justify-center px-4 py-10">
                <p className="text-ink-fainter text-center text-xs">暂无源文件数据</p>
              </div>
            ) : (
              <LazyJsonViewer
                data={sourceData.source}
                initialCollapsedDepth={1}
                /* key=workflow.id：react18-json-view 的 JsonNode 按值类型条件式调
                 * useState（primitive 分支两个、object/array 分支零个）。不重建时换
                 * 工作流 = 同一实例收到一棵结构不同的树，同位置节点类型一变就触发
                 * React「change in the order of Hooks」(ISSUE #4406 第 2 条)。重建后
                 * 每条工作流从全新 JsonView 实例挂载，内部 useState(_src) 也从新值起步。
                 * 与画布预览 / IO 面板 / 封装面板的 key={workflow.id} 同一策略。 */
                key={workflow.id}
                title="工作流(RAW)格式"
              />
            )}
          </div>
        </div>
      )}
    </>
  );
};
