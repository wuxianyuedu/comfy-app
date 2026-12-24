"use client";

/* WorkflowEditorBody 的纯展示视图：把编辑器的状态与回调原样铺到顶栏 / 画布 /
 * 浮层上。逻辑与状态仍由 WorkflowEditorBody 持有。 */
import { FullScreenLayer } from "../fullscreen/FullScreenLayer";
import { zClass } from "~/lib/shell/overlay-z";
import { SourceModal } from "../panels/SourceModal.tsx";
import type { WorkflowDetail } from "../workflow/workflow-types.ts";
import { CanvasSettingsPanel } from "../canvas/CanvasSettingsPanel";
import { WorkflowEditorTopBar, type WorkflowEditorTopBarProps } from "./WorkflowEditorTopbar";
import { WorkflowIoPreviewPanel } from "../workflow/WorkflowIOPreviewPanel.tsx";
import { WorkflowEditorCanvas } from "./WorkflowEditorCanvas";
import {
  CanvasHintTooltip,
  IoEditModeBanner,
  RefMountModeBanner,
  SubgraphErrorToast,
  SubgraphLoadingOverlay,
  WorkflowEditorErrorScreen,
  WorkflowEditorLoadingScreen,
} from "./WorkflowEditorCanvasOverlays";

export const WorkflowEditorBodyView = ({
  canvasSettings,
  canvasSettingsHydrated,
  canvasSettingsOpen,
  decoratedNodes,
  detail,
  error,
  fetchDetail,
  focusIONode,
  forceReloadDetail,
  handleModesChange,
  handleNodeClick,
  handleSave,
  handleToggleRefMountMode,
  ioDetailMap,
  ioEditMode,
  ioPreviewOpen,
  loading,
  mountedNodeIds,
  onClose,
  onEdgeClick,
  onExitSubgraph,
  onMiniMapJump,
  onNodeDragStop,
  recenterCanvas,
  refMountMode,
  resetCanvasSettings,
  resetLayout,
  rfSetEdges,
  rfSetNodes,
  rootWorkflowName,
  saving,
  setCanvasSettingsOpen,
  setIoPreviewOpen,
  setSubgraphError,
  setSubgraphStack,
  setViewJsonOpen,
  sourceModalData,
  subgraphError,
  subgraphLoading,
  subgraphStack,
  updateCanvasSetting,
  viewHostNodeId,
  viewJsonOpen,
  workflowIO,
}: {
  canvasSettings: Parameters<typeof WorkflowEditorCanvas>[0]["canvasSettings"];
  canvasSettingsHydrated: Parameters<typeof WorkflowEditorCanvas>[0]["canvasSettingsHydrated"];
  canvasSettingsOpen: boolean;
  decoratedNodes: Parameters<typeof WorkflowEditorCanvas>[0]["defaultNodes"];
  detail: WorkflowDetail | null;
  error: string;
  fetchDetail: WorkflowEditorTopBarProps["fetchDetail"];
  focusIONode: (nodeId: string) => void;
  forceReloadDetail: WorkflowEditorTopBarProps["forceReloadDetail"];
  handleModesChange: Parameters<typeof WorkflowIoPreviewPanel>[0]["onModesChange"];
  handleNodeClick: Parameters<typeof WorkflowEditorCanvas>[0]["onNodeClick"];
  handleSave: () => void;
  handleToggleRefMountMode: () => void;
  ioDetailMap: Parameters<typeof WorkflowIoPreviewPanel>[0]["detailIOMap"];
  ioEditMode: boolean;
  ioPreviewOpen: boolean;
  loading: boolean;
  mountedNodeIds: ReadonlyArray<string>;
  onClose: () => void;
  onEdgeClick: Parameters<typeof WorkflowEditorCanvas>[0]["onEdgeClick"];
  onExitSubgraph: () => void;
  onMiniMapJump: Parameters<typeof WorkflowEditorCanvas>[0]["onMiniMapJump"];
  onNodeDragStop: Parameters<typeof WorkflowEditorCanvas>[0]["onNodeDragStop"];
  recenterCanvas: () => void;
  refMountMode: boolean;
  resetCanvasSettings: () => void;
  resetLayout: () => void;
  rfSetEdges: Parameters<typeof WorkflowEditorCanvas>[0]["setEdges"];
  rfSetNodes: Parameters<typeof WorkflowEditorCanvas>[0]["setNodes"];
  rootWorkflowName: string;
  saving: boolean;
  setCanvasSettingsOpen: (value: boolean) => void;
  setIoPreviewOpen: (value: boolean) => void;
  setSubgraphError: (value: string) => void;
  setSubgraphStack: WorkflowEditorTopBarProps["setSubgraphStack"];
  setViewJsonOpen: WorkflowEditorTopBarProps["setViewJsonOpen"];
  sourceModalData: Parameters<typeof SourceModal>[0]["data"];
  subgraphError: string;
  subgraphLoading: boolean;
  subgraphStack: WorkflowEditorTopBarProps["subgraphStack"];
  updateCanvasSetting: Parameters<typeof CanvasSettingsPanel>[0]["update"];
  viewHostNodeId: string;
  viewJsonOpen: boolean;
  workflowIO: Parameters<typeof WorkflowIoPreviewPanel>[0]["workflowIO"];
}) => {
  if (loading) {
    return <WorkflowEditorLoadingScreen />;
  }
  if (error || !detail) {
    return <WorkflowEditorErrorScreen error={error} onClose={onClose} />;
  }
  return (
    <FullScreenLayer className="bg-canvas flex flex-col pb-6" zClass={zClass("modal")}>
      {/* ── Top bar ── */}
      <WorkflowEditorTopBar
        detail={detail}
        error={error}
        fetchDetail={fetchDetail}
        forceReloadDetail={forceReloadDetail}
        handleSave={handleSave}
        onClose={onClose}
        onExitSubgraph={onExitSubgraph}
        onToggleRefMountMode={handleToggleRefMountMode}
        refMountCount={mountedNodeIds.length}
        refMountMode={refMountMode}
        resetLayout={resetLayout}
        rootWorkflowName={rootWorkflowName}
        saving={saving}
        setSubgraphStack={setSubgraphStack}
        setViewJsonOpen={setViewJsonOpen}
        subgraphStack={subgraphStack}
        viewHostNodeId={viewHostNodeId}
      />

      {/* IO 编辑模式提示：顶栏下方的流内横条，不叠在画布上。 */}
      {ioEditMode && <IoEditModeBanner />}
      {/* 参考图挂载编辑态提示：同款流内横条。 */}
      {refMountMode && <RefMountModeBanner count={mountedNodeIds.length} />}

      {/* ── Canvas ── */}
      <div className="relative min-h-0 flex-1">
        {subgraphLoading && <SubgraphLoadingOverlay />}
        {subgraphError && (
          <SubgraphErrorToast
            error={subgraphError}
            onDismiss={() => {
              setSubgraphError("");
            }}
          />
        )}
        {/* IO 预览侧栏：与 CreatePanel / 画布节点消费同一个 DynamicWorkflowForm，
            数据来自**实时**的 `workflowIO`，勾一个复选框立刻看到新行。本地状态只有
            toggleIO 写的身份字段（无 type/defaultValue/nodeTitle/multiline），必须叠加
            `detail.workflowIO[key]` 的服务端富化，否则新勾的针脚退化成只读 `link`；
            再叠本地 `label` 让未保存的重命名立即生效。 */}
        {ioPreviewOpen && (
          <WorkflowIoPreviewPanel
            defaultMode={detail.defaultMode ?? null}
            detailIOMap={ioDetailMap}
            modes={detail.availableModes ?? []}
            onClose={() => {
              setIoPreviewOpen(false);
            }}
            onFocusNode={focusIONode}
            onModesChange={handleModesChange}
            workflowIO={workflowIO}
          />
        )}
        <WorkflowEditorCanvas
          canvasSettings={canvasSettings}
          canvasSettingsHydrated={canvasSettingsHydrated}
          defaultNodes={decoratedNodes}
          onEdgeClick={onEdgeClick}
          onMiniMapJump={onMiniMapJump}
          onNodeClick={handleNodeClick}
          onNodeDragStop={onNodeDragStop}
          onOpenSettings={() => {
            setCanvasSettingsOpen(true);
          }}
          onRecenter={recenterCanvas}
          /* 选中节点后由画布把「相关连线」与「相关端口行」标记分别写回 edges /
           * 节点 data（连线加粗提亮，落到的端口行同步提亮）。 */
          setEdges={rfSetEdges}
          setNodes={rfSetNodes}
        />
        <CanvasHintTooltip />
        {/* 右边缘画布设置抽屉。面板自己把内容 portal 到
         *  document.body，好让它压在
         *  WorkflowCanvasEditor 根遮罩栈（`modal` 档）之上；只在
         *  点击齿轮按钮时渲染。 */}
        {canvasSettingsOpen && (
          <CanvasSettingsPanel
            onClose={() => {
              setCanvasSettingsOpen(false);
            }}
            reset={resetCanvasSettings}
            settings={canvasSettings}
            update={updateCanvasSetting}
          />
        )}
        {/* 工作流编辑画布是纯配置界面（不存在执行），不再挂执行日志入口；
         *  执行期的日志仍由项目画布的 GlobalStepLogPanel 承担。 */}
        {/* 顶部「📋 查看 JSON」触发的全屏 modal：派生数据由 `sourceModalData` 给出 ——
            顶层 detail 用 detail 的 graph/rawJson；sub 视图用 sub-detail 的 graph，
            rawJson 切自父级 `definitions.subgraphs[uid]`。关闭即清空 viewJsonOpen。 */}
        {viewJsonOpen && sourceModalData && (
          <SourceModal
            data={sourceModalData}
            onClose={() => {
              setViewJsonOpen(false);
            }}
          />
        )}
      </div>
    </FullScreenLayer>
  );
};
