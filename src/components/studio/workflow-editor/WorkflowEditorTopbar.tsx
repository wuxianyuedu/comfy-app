"use client";
/* 工作流编辑器顶栏：面包屑、统计、IO 开关、JSON 查看器、重置与保存按钮。
 * IO 相关状态直接读 Zustand IOEditStore（useIOEditApi / useIOEditStore，
 * 与 WorkflowEditorBody 同模式），因此本组件只接收 workflow/view/nav 类 props。 */
import React, { useCallback } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import type { WorkflowDetail } from "../workflow/workflow-types.ts";
import { isNoteType } from "../workflow/workflow-utils.ts";
import { useDebugStore } from "../debug/debug-store";
import {
  useIOEditApi,
  useIOEditStore,
  selectIoEditMode,
  selectWorkflowIO,
  selectIoPreviewOpen,
} from "./WorkflowStores";
import { Button } from "~/components/ui/button";
import { lastSegments } from "~/lib/path-display";
import { TOP_BAR_BREADCRUMB_CLASS, TOP_BAR_ROOT_CLASS } from "./workflow-editor-topbar-config";
import { Hint } from "~/components/ui/hint";
import { WorkflowEditorTopBarControls } from "./WorkflowEditorTopBarControls";

export type WorkflowEditorTopBarProps = {
  detail: WorkflowDetail;
  error: string;
  fetchDetail: (opts?: {
    bust?: boolean;
    /** 目标层级的宿主链（`4` / `4:5`），子图坐标按它拼键读回。 */
    hostNodeId?: string;
    parentTitle?: string;
    subgraphUid?: string;
  }) => Promise<void>;
  /** 强制重载当前视图：必须带上本视图的宿主链，否则子图里拖过的坐标
   *  会因为读错命名空间而全部丢失。`silent` 用于重置布局这类主动重拉，
   *  不把画布打成 loading。 */
  forceReloadDetail: (hostNodeId?: string, silent?: boolean) => void;
  handleSave: () => void;
  onClose: () => void;
  onExitSubgraph: () => void;
  /** 参考图挂载编辑态（ISSUE #4534）：激活时点击节点即标记 / 取消挂载。 */
  onToggleRefMountMode: () => void;
  /** 已标记的挂载节点数（按钮上的计数徽标）。 */
  refMountCount: number;
  refMountMode: boolean;
  resetLayout: () => void;
  rootWorkflowName: string;
  saving: boolean;
  setSubgraphStack: React.Dispatch<
    React.SetStateAction<Array<{ name: string; nodeId: string; uid: string }>>
  >;
  setViewJsonOpen: React.Dispatch<React.SetStateAction<boolean>>;
  subgraphStack: Array<{ name: string; nodeId: string; uid: string }>;
  /** 当前视图的宿主链（顶层为空串，下钻后 `4` / `4:5`）。 */
  viewHostNodeId: string;
};

function rootWorkflowLabel(rootWorkflowName: string, detailName: string): string {
  return rootWorkflowName || detailName;
}

function rootCrumbHint(
  rootWorkflowName: string,
  detailName: string,
  hasSubgraphs: boolean,
): string {
  const label = rootWorkflowLabel(rootWorkflowName, detailName);
  return hasSubgraphs ? `${label}（返回顶层工作流）` : label;
}

function workflowStatsLabel(
  detail: WorkflowDetail,
  workflowIO: Record<string, unknown>,
  subgraphStack: Array<{ name: string; nodeId: string; uid: string }>,
): {
  groupCount: number;
  ioCount: number;
  nodeCount: number;
  noteCount: number;
  subgraphUid: string | null;
} {
  return {
    nodeCount: detail.nodes.filter((node) => !isNoteType(node.class_type)).length,
    ioCount: Object.keys(workflowIO).length,
    noteCount: detail.notes?.length ?? 0,
    groupCount: detail.groups?.length ?? 0,
    subgraphUid: subgraphStack.at(-1)?.uid ?? null,
  };
}

function statsLabelText(stats: ReturnType<typeof workflowStatsLabel>): string {
  const suffix = stats.subgraphUid === null ? "" : ` · 子工作流 #${stats.subgraphUid}`;
  return `${stats.nodeCount} 个节点 · ${stats.ioCount} 个暴露 IO · ${stats.noteCount} 个注释 · ${stats.groupCount} 个分组${suffix}`;
}

const WorkflowSourceNotice = ({ detail }: { detail: WorkflowDetail }) => {
  const sourcePath = detail.sourcePath;
  if (sourcePath === undefined || sourcePath === null || sourcePath === "") {
    return null;
  }
  if (detail.sourceMissing === true) {
    return (
      <p className="border-destructive/30 bg-destructive/10 text-danger-strong text-2xs mt-1 flex items-center gap-1.5 rounded-md border px-2 py-1">
        <span className="font-semibold">本地文件已丢失：</span>
        <Hint label={sourcePath}>
          <span className="truncate font-mono">{lastSegments(sourcePath, 3)}</span>
        </Hint>
        <span className="text-danger-strong/80 ml-1 shrink-0">· 修改保存后刷新将自动重连</span>
      </p>
    );
  }
  if (detail.sourceOutdated === true) {
    return (
      <p className="border-warning/30 bg-warning/10 text-warning-strong text-2xs mt-1 flex items-center gap-1.5 rounded-md border px-2 py-1">
        <span className="font-semibold">磁盘文件有更新</span>
        <span className="opacity-80">· 回工作流库点「同步」拉取最新内容</span>
        <Hint label={sourcePath}>
          <span className="text-success-strong/80 truncate font-mono">
            {lastSegments(sourcePath, 3)}
          </span>
        </Hint>
      </p>
    );
  }
  return (
    <Hint label={sourcePath}>
      <p className="border-success/20 bg-success/5 text-success-strong/80 text-2xs mt-1 truncate rounded-md border px-2 py-1">
        已连接本地文件 · 文件改动后刷新即可同步
      </p>
    </Hint>
  );
};

export const WorkflowEditorTopBar = React.memo(
  ({
    onClose,
    detail,
    rootWorkflowName,
    subgraphStack,
    setSubgraphStack,
    fetchDetail,
    onExitSubgraph,
    forceReloadDetail,
    setViewJsonOpen,
    resetLayout,
    viewHostNodeId,
    handleSave,
    saving,
    error,
    refMountMode,
    refMountCount,
    onToggleRefMountMode,
  }: WorkflowEditorTopBarProps) => {
    const ioApi = useIOEditApi();
    const workflowIO = useIOEditStore(selectWorkflowIO);
    const ioEditMode = useIOEditStore(selectIoEditMode);
    const ioPreviewOpen = useIOEditStore(selectIoPreviewOpen);
    const debugMode = useDebugStore((state) => state.debugMode);
    const toggleDebugMode = useDebugStore((state) => state.toggleDebugMode);
    /* detail 类型上恒真（WorkflowDetail），这里保运行期「尚未就绪」的防御判据。 */
    const detailReady = Boolean(detail);
    /* 开关编辑模式 / 预览一律走 store 动作（不要再手写 `ioApi.setState(...)`）：
     *  关编辑模式连带走预览、关预览连带走编辑模式，两层耦合都落在 store 里。
     *  绕过动作直接写状态就会留下「没有勾选框的预览面板」，或反过来留下
     *  「面板已消失、勾选框还挂在节点上」的半截状态。 */
    const setIoEditMode = useCallback(
      (v: boolean | ((prev: boolean) => boolean)) => {
        ioApi
          .getState()
          .setIoEditMode(typeof v === "function" ? v(ioApi.getState().ioEditMode) : v);
      },
      [ioApi],
    );
    const setIoPreviewOpen = useCallback(
      (v: boolean | ((prev: boolean) => boolean)) => {
        ioApi
          .getState()
          .setIoPreviewOpen(typeof v === "function" ? v(ioApi.getState().ioPreviewOpen) : v);
      },
      [ioApi],
    );
    /* 顶栏 stats 行（节点数 / IO 数 / 注释 / 分组 / 子图层）—— 窄屏截断时展开提示取这一份全文。 */
    const stats = workflowStatsLabel(detail, workflowIO, subgraphStack);
    const statsLabel = statsLabelText(stats);

    return (
      <header
        className={TOP_BAR_ROOT_CLASS}
        style={{
          background: "color-mix(in srgb, var(--color-panel) 85%, transparent)",
        }}
      >
        <div className={TOP_BAR_BREADCRUMB_CLASS}>
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-soft rounded-lg"
            onClick={onClose}
            size="icon-lg"
            variant="ghost"
          >
            <ArrowLeft data-icon="inline-start" size={18} />
          </Button>
          <div className="flex flex-col">
            {/* 面包屑：根工作流名 · 子图 1 · 子图 2 …。首段永远是**根**工作流的显示名
              （首次顶层拉取时捕获，跨子图导航保留），下钻不会把首段改写成子图名；
              点根段回顶层，中间各层是可点按钮。**最后**一段（当前子图）是不可交互的
              span + 紫色选择框 —— 点它会重入同一子图、把另一层压进 `subgraphStack`。
              `max-w` + `truncate` 截断，全名经悬停提示读到。 */}
            <div className="flex items-center gap-1.5 text-xs">
              <Hint label={rootCrumbHint(rootWorkflowName, detail.name, subgraphStack.length > 0)}>
                <Button
                  /* 标题本身就是触发器：吃掉基元的高度/圆角/内边距（`h-auto`），
                   *  只留 hover 变色（16 §16.2.4.2）。 */
                  className="text-ink-bright font-title hover:text-primary-strong h-auto max-w-70 truncate rounded-md px-0 py-0 text-lg leading-tight font-bold tracking-tight hover:bg-transparent"
                  onClick={() => {
                    if (subgraphStack.length > 0) {
                      setSubgraphStack([]);
                      void fetchDetail();
                    }
                  }}
                  variant="ghost"
                >
                  {rootWorkflowLabel(rootWorkflowName, detail.name)}
                </Button>
              </Hint>
              {subgraphStack.map((crumb, i) => {
                const isLast = i === subgraphStack.length - 1;
                /* 所有面包屑通用的截断样式。 */
                const baseCls = "max-w-65 truncate text-sm font-medium transition-colors";
                if (isLast) {
                  /* 当前子图：不可点击的 span，配紫色
                   *  选中药丸，视觉上钉住「此处」
                   *  标记。不用按钮 = 不会误触重入
                   *  （那会把幽灵层压进
                   *  `subgraphStack`）。 */
                  return (
                    <React.Fragment key={crumb.uid + i}>
                      <span className="text-ink-fainter text-sm">/</span>
                      <Hint label={crumb.name}>
                        <span
                          className={`${baseCls} border-primary-500/40 bg-primary-500/15 text-primary-strong rounded-md border px-2 py-0.5`}
                          style={{ cursor: "default" }}
                        >
                          {crumb.name}
                        </span>
                      </Hint>
                    </React.Fragment>
                  );
                }
                /* 中间层子图（i < last）：可点击按钮，
                 *  下钻回到那一层（把栈截到 i+1
                 *  并重新拉取该子图的数据）。 */
                return (
                  <React.Fragment key={crumb.uid + i}>
                    <span className="text-ink-fainter text-sm">/</span>
                    <Hint label={`${crumb.name}（跳到此层）`}>
                      <Button
                        className={`${baseCls} text-ink-soft hover:bg-subtle hover:text-primary-strong h-auto rounded-md px-1.5 py-0.5`}
                        onClick={() => {
                          const next = subgraphStack.slice(0, i + 1);
                          setSubgraphStack(next);
                          /* 跳到第 i 层：宿主链是这一层之前所有 wrapper id 的
                           *  拼接（与 runtimeNodeId 同口径），少拼一层就会读到
                           *  别的层级的坐标。 */
                          const hostChain = next
                            .slice(0, -1)
                            .map((c) => c.nodeId)
                            .join(":");
                          void fetchDetail({
                            subgraphUid: crumb.uid,
                            parentTitle: crumb.name,
                            hostNodeId: hostChain,
                          });
                        }}
                        variant="ghost"
                      >
                        {crumb.name}
                      </Button>
                    </Hint>
                  </React.Fragment>
                );
              })}
              {subgraphStack.length > 0 && (
                <Hint label="返回上一级">
                  <Button
                    className="text-2xs ml-2 h-auto rounded-md px-2 py-0.5"
                    onClick={onExitSubgraph}
                    variant="primary"
                  >
                    <ArrowLeft data-icon="inline-start" size={10} strokeWidth={2.5} />
                    返回上一级
                  </Button>
                </Hint>
              )}
              {/* 终极方案 #4：🔄 一键强制重载缓存.
               *   - 清 sessionStorage + 跳过 server LRU + 重置 in-flight req
               *   - 任何 之前的旧缓存条目都不会被读到，因为入口扫描删了
               *   - 任何之后人为改了 route.ts 没同步 SCHEMA_FINGERPRINT 的，
               *     schema 不匹配会直接导致 cacheKey 不命中，走冷路径 */}
              <Hint label="强制重载（清 sessionStorage + 跳过 server LRU + 重拉数据）">
                <Button
                  className="text-2xs ml-1 h-auto rounded-md px-2 py-0.5"
                  onClick={() => {
                    forceReloadDetail(viewHostNodeId);
                  }}
                  variant="danger"
                >
                  <RotateCw data-icon="inline-start" size={10} strokeWidth={2.5} />
                  强制重载
                </Button>
              </Hint>
            </div>
            <Hint label={statsLabel}>
              <p className="text-ink-soft text-2xs mt-0.5 truncate font-medium">
                {stats.nodeCount} 个节点
                <span className="text-ink-fainter mx-1.5">·</span>
                {stats.ioCount} 个暴露 IO
                <span className="text-ink-fainter mx-1.5">·</span>
                {stats.noteCount} 个注释
                <span className="text-ink-fainter mx-1.5">·</span>
                {stats.groupCount} 个分组
                {stats.subgraphUid === null ? null : (
                  <>
                    <span className="text-ink-fainter mx-1.5">·</span>
                    <span className="text-primary-strong">子工作流 #{stats.subgraphUid}</span>
                  </>
                )}
              </p>
            </Hint>
            <WorkflowSourceNotice detail={detail} />
          </div>
        </div>

        <WorkflowEditorTopBarControls
          debugMode={debugMode}
          detailReady={detailReady}
          error={error}
          handleSave={handleSave}
          ioEditMode={ioEditMode}
          ioPreviewOpen={ioPreviewOpen}
          onToggleRefMountMode={onToggleRefMountMode}
          refMountCount={refMountCount}
          refMountMode={refMountMode}
          resetLayout={resetLayout}
          saving={saving}
          setIoEditMode={setIoEditMode}
          setIoPreviewOpen={setIoPreviewOpen}
          setViewJsonOpen={setViewJsonOpen}
          subgraphStack={subgraphStack}
          toggleDebugMode={toggleDebugMode}
          workflowIO={workflowIO}
        />
      </header>
    );
  },
);
WorkflowEditorTopBar.displayName = "WorkflowEditorTopBar";
