"use client";

import type { Dispatch, SetStateAction } from "react";
import { useToast } from "../panels/ToastProvider.tsx";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { topBarButtonClass, topBarGroupClass } from "./workflow-editor-topbar-config";

/** 顶栏右侧按钮组：调试 / 参考图挂载 / IO 编辑与预览 / JSON / 重置 / 保存。 */
function debugButtonClass(debugMode: boolean): string {
  return topBarButtonClass(
    "ghost",
    "compact",
    debugMode ? "bg-primary-500 text-primary-foreground hover:bg-primary-600 shadow" : "",
  );
}

function debugButtonLabel(debugMode: boolean): string {
  return debugMode ? "✓ 调试中" : "调试";
}

function refMountButtonClass(refMountMode: boolean): string {
  return topBarButtonClass(refMountMode ? "ioOn" : "outline", "compact");
}

function refMountButtonLabel(refMountMode: boolean): string {
  return refMountMode ? "✓ 参考图挂载中" : "🔗 参考图挂载";
}

function ioEditButtonClass(ioEditMode: boolean): string {
  return topBarButtonClass(ioEditMode ? "ioOn" : "outline", "compact");
}

function ioEditButtonLabel(ioEditMode: boolean): string {
  return ioEditMode ? "✓ 编辑 IO 中" : "📌 编辑 IO";
}

function ioPreviewButtonClass(ioPreviewOpen: boolean): string {
  return topBarButtonClass(
    ioPreviewOpen ? "ioPreviewOn" : "outline",
    "compact",
    "disabled:opacity-40",
  );
}

function ioPreviewButtonLabel(ioPreviewOpen: boolean): string {
  return ioPreviewOpen ? "👁 关闭预览" : "👁 预览 IO";
}

function ioPreviewDisabled(ioEditMode: boolean, ioPreviewOpen: boolean, ioCount: number): boolean {
  return !ioEditMode && !ioPreviewOpen && ioCount === 0;
}

export const WorkflowEditorTopBarControls = ({
  debugMode,
  detailReady,
  error,
  handleSave,
  ioEditMode,
  ioPreviewOpen,
  onToggleRefMountMode,
  refMountCount,
  refMountMode,
  resetLayout,
  saving,
  setIoEditMode,
  setIoPreviewOpen,
  setViewJsonOpen,
  subgraphStack,
  toggleDebugMode,
  workflowIO,
}: {
  debugMode: boolean;
  detailReady: boolean;
  error: string;
  handleSave: () => void;
  ioEditMode: boolean;
  ioPreviewOpen: boolean;
  onToggleRefMountMode: () => void;
  refMountCount: number;
  refMountMode: boolean;
  resetLayout: () => void;
  saving: boolean;
  setIoEditMode: (v: boolean | ((prev: boolean) => boolean)) => void;
  setIoPreviewOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setViewJsonOpen: Dispatch<SetStateAction<boolean>>;
  subgraphStack: Array<{ name: string; nodeId: string; uid: string }>;
  toggleDebugMode: () => void;
  workflowIO: Record<string, unknown>;
}) => {
  const toast = useToast();
  const ioCount = Object.keys(workflowIO).length;
  return (
    <div className={topBarGroupClass("compact")}>
      {/* 单一格式（不再区分 RAW / API 视图），节点布局统一由
       *  detail.positions 决定；RAW / API 切换 UI 已移除。 */}
      {/* 调试模式 — 节点卡片叠加显示渲染链路模块标签。
       *  读写全局 debug-store（与项目画布共用同一开关），激活态高亮。
       *  开启后 wf-node 卡片底部渲染 DebugChainFooter。 */}
      <Hint label="调试模式：在节点卡片上叠加显示渲染链路模块标签（点击复制完整路径）">
        <Button className={debugButtonClass(debugMode)} onClick={toggleDebugMode} variant="ghost">
          {debugButtonLabel(debugMode)}
        </Button>
      </Hint>
      {error && <span className="text-destructive text-xs">{error}</span>}
      {/* 参考图挂载编辑态：只在顶层视图可用 —— 挂载节点是
            工作流级配置，装载计划按顶层节点 id 解析，子图内部标记无法落库。 */}
      {subgraphStack.length === 0 && (
        <Hint
          label="参考图挂载编辑：点击画布上的节点，把它标记为多参考图的挂载节点（其 image_0..N 图片口按序自动接线）；再次点击节点取消标记"
          wrap
        >
          <Button
            className={refMountButtonClass(refMountMode)}
            onClick={onToggleRefMountMode}
            variant="ghost"
          >
            {refMountButtonLabel(refMountMode)}
            {refMountCount > 0 && (
              <span className="bg-primary-500/30 text-primary-strong text-2xs ml-1 rounded-full px-1.5 font-bold">
                {refMountCount}
              </span>
            )}
          </Button>
        </Hint>
      )}
      {/* 「编辑 IO」/「预览 IO」在**两层**都可用：子图本身没有独立 IO 契约，但**父
            工作流**可以把参数暴露在子图内部的节点上（LoadImage `image`、PrimitiveInt
            `value`…），下钻后仍能勾选，勾选时带上 `IoRef.hostNodeId`，运行期据此把内部
            节点 id 还原成 comfy-cli 展开后的 `宿主id:内部id`。内层没有服务端富化
            （子图路由不产出 workflowIO），预览按当前视图节点原始元数据就地派生。 */}
      <Hint label="进入 IO 编辑模式：在每个节点参数前显示勾选框，勾选即把该参数暴露为工作流的外部输入或输出。退出编辑模式时会一并关闭 IO 预览">
        <Button
          className={ioEditButtonClass(ioEditMode)}
          onClick={() => {
            setIoEditMode((value) => !value);
          }}
          variant="ghost"
        >
          {ioEditButtonLabel(ioEditMode)}
          {ioEditMode && ioCount > 0 && (
            <span className="bg-warning/30 text-warning-strong text-2xs ml-1 rounded-full px-1.5 font-bold">
              {ioCount}
            </span>
          )}
        </Button>
      </Hint>
      {/* IO 预览开关，挨着「编辑 IO」放。编辑模式外禁用 —— 预览要有 IO 选择可渲染；
            用户打开面板但还没进编辑模式时自动切进编辑，让复选框与预览一起可用。
            两个方向都耦合：关预览一并退出编辑；关编辑也一并关预览。落在 store 的
            `setIoEditMode` / `setIoPreviewOpen`，不在这里手写两处 setState。 */}
      <Hint
        label="预览当前勾选的 IO 在最终表单中的样子；预览面板中每个名称都可点击重命名。关闭预览时会一并退出 IO 编辑模式"
        wrap
      >
        <Button
          className={ioPreviewButtonClass(ioPreviewOpen)}
          disabled={ioPreviewDisabled(ioEditMode, ioPreviewOpen, ioCount)}
          onClick={() => {
            setIoPreviewOpen((value) => !value);
          }}
          variant="ghost"
        >
          {ioPreviewButtonLabel(ioPreviewOpen)}
        </Button>
      </Hint>
      {/* 顶部直达 JSON 源码查看器。复用 WorkflowLibrary
       *  的 SourceModal —— 从缓存里的 disk snapshot 拿 graph/rawJson,
       *  无需再 fetch。打开 modal 前判读 detail 是否已就绪,否则 toast 提醒。 */}
      <Hint label="查看当前工作流的 RAW 源码（基于磁盘已保存版本，未保存的画布修改不在内）" wrap>
        <Button
          className={topBarButtonClass("outline", "compact", "disabled:opacity-40")}
          disabled={!detailReady}
          onClick={() => {
            if (!detailReady) {
              toast.info("工作流尚未加载完成");
              return;
            }
            setViewJsonOpen(true);
          }}
          variant="ghost"
        >
          📋 查看 JSON
        </Button>
      </Hint>
      <Hint label="把所有节点恢复到进入工作流时的原始位置（撤销全部手动拖动）">
        <Button
          className={topBarButtonClass("outline", "compact")}
          onClick={resetLayout}
          variant="ghost"
        >
          重置布局
        </Button>
      </Hint>
      <Button
        className={topBarButtonClass("solid", "compact", "disabled:opacity-50")}
        disabled={saving}
        onClick={handleSave}
        variant="ghost"
      >
        {saving ? "保存中…" : "💾 保存"}
      </Button>
    </div>
  );
};
