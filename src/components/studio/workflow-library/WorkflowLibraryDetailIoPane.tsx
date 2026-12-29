"use client";

import React from "react";
import { ErrorBoundary } from "~/components/ui/error-boundary";
import { useLazyChunkFallback } from "~/components/ui/use-lazy-chunk-fallback";
import { TabsContent } from "~/components/ui/tabs";
import { TabContentLoading } from "./sections/DetailBody";
import { DETAIL_LOADING_LABEL } from "./workflow-library-detail-config";
import type { WorkflowLibraryDetailController } from "./hooks/use-workflow-library-detail";

/* IO 预览页签懒加载：它下面挂着 DynamicWorkflowForm 的编辑态，后者经 barrel
 * 拖出 @xyflow/react（见 check-barrel-heavy-deps 的静态可达图）。静态 import 会
 * 让打开工作流库就把画布引擎拉进 workspace 入口的静态图（规范 §12.19 / 02 §2.9），
 * 改成 dynamic 分块：只在切到 IO 预览页签时下载。 */
const LazyWorkflowLibraryIoPanel = React.lazy(() =>
  import("./sections/WorkflowLibraryIoPanel").then((m) => ({
    default: m.WorkflowLibraryIoPanel,
  })),
);

export type WorkflowLibraryDetailIoPaneProps = {
  controller: WorkflowLibraryDetailController;
  workflowId: string;
};

/** IO 预览页签：独立面板（不拉画布引擎），改动即时经 controller.patchWorkflowIO 落库。 */
export const WorkflowLibraryDetailIoPane = ({
  controller,
  workflowId,
}: WorkflowLibraryDetailIoPaneProps) => {
  const {
    activeMode,
    isLoading,
    metaEditor,
    ioSource,
    patchWorkflowIO,
    setActiveMode,
    storedIO,
    workflowIO,
    workflowModes,
  } = controller;
  /* dev server 重建后懒分块可能已被换掉，这一块自己给出路（与画布预览同款）。 */
  const ioChunkFallback = useLazyChunkFallback("IO 预览");
  return (
    <TabsContent className="min-h-0 flex-1 overflow-y-auto p-5" value="io">
      {/* 详情查询未排空时给局部加载态：不按空 IO 渲染，也不留空白。 */}
      {isLoading ? (
        <TabContentLoading label={DETAIL_LOADING_LABEL} />
      ) : (
        <ErrorBoundary fallback={ioChunkFallback}>
          {/* 懒分块的加载态收在本页签内容区（局部 Suspense）：没有这层边界，
              suspend 会冒到路由级 fallback 换来整屏加载。 */}
          <React.Suspense fallback={<TabContentLoading label="加载 IO 预览…" />}>
            <LazyWorkflowLibraryIoPanel
              activeMode={activeMode}
              /* 与编辑器 IO 面板同一口径的模式数据：真实 modes（不做
               * `[taskType]` 兜底）＋就地管理模式（落库走 patchModes）。 */
              defaultMode={metaEditor.defaultMode}
              /* 换工作流时重建草稿：详情面板是共用实例，不按 id 卸载，
               * 不重建会把上一条工作流的乐观编辑带到这一条。 */
              ioSource={ioSource}
              key={workflowId}
              modes={workflowModes}
              onActiveModeChange={setActiveMode}
              onModesChange={(modes, defaultMode) => {
                void metaEditor.patchModes(modes, defaultMode);
              }}
              onPatchWorkflowIO={patchWorkflowIO}
              storedIO={storedIO}
              workflowId={workflowId}
              workflowIO={workflowIO}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}
    </TabsContent>
  );
};
