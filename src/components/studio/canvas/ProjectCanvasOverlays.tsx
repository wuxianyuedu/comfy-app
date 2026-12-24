"use client";

import type { Dispatch, SetStateAction } from "react";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import type { ProductionProgress } from "~/lib/production/progress";
import { CanvasProgressIndicator } from "../project-canvas/CanvasProgressIndicator.tsx";
import { CanvasPanelToolbar, type CanvasPanelType } from "../project-canvas/CanvasPanelToolbar.tsx";
import { MaterialLibraryPanel } from "../project-canvas/MaterialLibraryPanel.tsx";
import { HistoryPanel } from "../project-canvas/HistoryPanel.tsx";
import { ProjectSettingsButton, ProjectSettingsDrawer } from "./ProjectCanvasSettings";
import { GlobalStepLogPanel } from "../project-canvas/GlobalStepLogPanel.tsx";
import { CanvasContextMenu } from "../project-canvas/CanvasContextMenu.tsx";
import { CanvasToolbar } from "../project-canvas/CanvasToolbar.tsx";
import { EmptyCanvasHint } from "../project-canvas/EmptyCanvasHint.tsx";
import { historyTemplateDisplayName } from "~/lib/project-canvas/canvas-helpers";
import type { useCanvasMenu } from "../project-canvas/hooks/use-canvas-menu.ts";
import type { useCanvasDrop } from "../project-canvas/hooks/use-canvas-drop.ts";

export const ProjectCanvasOverlays = ({
  activePanel,
  applyClearCanvas,
  canvasEmpty,
  clearCanvas,
  confirmClear,
  createNode,
  createTestWorkflowNode,
  exportJson,
  hydrating,
  menu,
  onFitView,
  openAddMenu,
  placeMediaNode,
  progress,
  projectId,
  projectSettingsOpen,
  setActivePanel,
  setConfirmClear,
  setMenu,
  setProjectSettingsOpen,
}: {
  activePanel: CanvasPanelType;
  applyClearCanvas: () => void;
  canvasEmpty: boolean;
  clearCanvas: () => void;
  confirmClear: boolean;
  createNode: ReturnType<typeof useCanvasMenu>["createNode"];
  createTestWorkflowNode: ReturnType<typeof useCanvasMenu>["createTestWorkflowNode"];
  exportJson: () => void;
  hydrating: boolean;
  menu: { x: number; y: number } | null;
  onFitView: () => void;
  openAddMenu: ReturnType<typeof useCanvasMenu>["openAddMenu"];
  placeMediaNode: ReturnType<typeof useCanvasDrop>["placeMediaNode"];
  progress: ProductionProgress | null;
  projectId: string | null;
  projectSettingsOpen: boolean;
  setActivePanel: Dispatch<SetStateAction<CanvasPanelType>>;
  setConfirmClear: Dispatch<SetStateAction<boolean>>;
  setMenu: Dispatch<SetStateAction<{ x: number; y: number } | null>>;
  setProjectSettingsOpen: Dispatch<SetStateAction<boolean>>;
}) => {
  return (
    <>
      {/* 浮动工具栏（居中） */}
      <CanvasToolbar
        onAddNode={openAddMenu}
        onClear={clearCanvas}
        onExport={exportJson}
        onFitView={onFitView}
      />

      {/* 生产进度（与工坊共读 production 行的 progress 一份，Phase 4b / §7）——
          仅当该项目已有生产数据时展示；定位与 pointer-events 收在指示器内部。 */}
      {progress && <CanvasProgressIndicator progress={progress} />}

      {/* 项目画布设置（右上角齿轮）。从右边缘滑出抽屉，内含
       *  「调试模式」开关。状态经 useDebugMode 与
       *  工作流编辑器共享。 */}
      <ProjectSettingsButton
        onClick={() => {
          setProjectSettingsOpen(true);
        }}
      />
      {projectSettingsOpen && (
        <ProjectSettingsDrawer
          onClose={() => {
            setProjectSettingsOpen(false);
          }}
        />
      )}

      {/* 项目画布也需要挂载执行日志入口：面板内部靠 useActiveTaskId()
       *  自动跟随全工作区正在跑 / 刚跑完的任务。缺了这处挂载，在项目画布
       *  里打开「日志面板」开关会毫无反应。 */}
      <GlobalStepLogPanel />

      {/* 空态提示 —— 加载中 / 建节点引导（仅当项目确实无内容且已加载完成时展示） */}
      {hydrating && canvasEmpty && <EmptyCanvasHint loading onAddNode={openAddMenu} />}
      {canvasEmpty && !hydrating && <EmptyCanvasHint loading={false} onAddNode={openAddMenu} />}

      {menu && (
        <CanvasContextMenu
          onClose={() => {
            setMenu(null);
          }}
          onPick={createNode}
          onPickTest={createTestWorkflowNode}
          x={menu.x}
          y={menu.y}
        />
      )}

      {/* ── 用自定义深色弹窗替换 window.confirm ── */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="清空"
        danger
        description="画布上的所有节点和连线将被移除，但项目本身会保留。"
        onClose={() => {
          setConfirmClear(false);
        }}
        onConfirm={applyClearCanvas}
        open={confirmClear}
        title="清空当前画布？"
      />

      {/* ── 画布面板系统：工具栏 + 滑出面板 ── */}
      {activePanel ? (
        /* 面板打开时：工具栏紧贴面板左侧，同一 flex 容器内 */
        <div className="z-canvas-ui absolute inset-y-0 left-0 flex">
          <CanvasPanelToolbar active={activePanel} floating={false} onSelect={setActivePanel} />
          {activePanel === "materials" && (
            <MaterialLibraryPanel
              onClose={() => {
                setActivePanel(null);
              }}
              onUse={(item) =>
                placeMediaNode({
                  url: item.url,
                  displayName: item.name,
                  mediaType: item.kind,
                })
              }
              projectId={projectId}
            />
          )}
          {activePanel === "history" && (
            <HistoryPanel
              onClose={() => {
                setActivePanel(null);
              }}
              onUse={(template) =>
                placeMediaNode({
                  url: template.cover,
                  displayName: historyTemplateDisplayName(template),
                  mediaType: template.mediaType,
                })
              }
              projectId={projectId}
            />
          )}
        </div>
      ) : (
        /* 面板关闭时：工具栏独立浮动在画布左侧 */
        <CanvasPanelToolbar active={null} onSelect={setActivePanel} />
      )}
    </>
  );
};
