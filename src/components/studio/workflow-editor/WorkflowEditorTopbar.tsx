"use client";
/* 工作流编辑器顶栏：面包屑、统计、IO 开关、JSON 查看器、重置与保存按钮。
 * IO 相关状态直接读 Zustand IOEditStore（useIOEditApi / useIOEditStore，
 * 与 WorkflowEditorBody 同模式），因此本组件只接收 workflow/view/nav 类 props。 */
import React, { useCallback } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import type { WorkflowDetail } from "../workflow-types";
import { useToast } from "../ToastProvider";
import { isNoteType } from "../workflow-utils";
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
import {
  TOP_BAR_BREADCRUMB_CLASS,
  TOP_BAR_ROOT_CLASS,
  topBarButtonClass,
  topBarGroupClass,
} from "./workflow-editor-topbar-config";
import { Hint } from "~/components/ui/hint";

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
    const toast = useToast();
    /* 顶栏 stats 行（节点数 / IO 数 / 注释 / 分组 / 子图层）—— 窄屏截断时展开提示取这一份全文。 */
    const statsLabel = `${detail.nodes.filter((node) => !isNoteType(node.class_type)).length} 个节点 · ${Object.keys(workflowIO).length} 个暴露 IO · ${detail.notes?.length ?? 0} 个注释 · ${detail.groups?.length ?? 0} 个分组${subgraphStack.length > 0 ? ` · 子工作流 #${subgraphStack.at(-1)?.uid}` : ""}`;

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
              <Hint
                label={
                  subgraphStack.length
                    ? `${rootWorkflowName || detail.name}（返回顶层工作流）`
                    : rootWorkflowName || detail.name
                }
              >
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
                  {rootWorkflowName || detail.name}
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
                {detail.nodes.filter((node) => !isNoteType(node.class_type)).length} 个节点
                <span className="text-ink-fainter mx-1.5">·</span>
                {Object.keys(workflowIO).length} 个暴露 IO
                <span className="text-ink-fainter mx-1.5">·</span>
                {detail.notes?.length ?? 0} 个注释
                <span className="text-ink-fainter mx-1.5">·</span>
                {detail.groups?.length ?? 0} 个分组
                {subgraphStack.length > 0 && (
                  <>
                    <span className="text-ink-fainter mx-1.5">·</span>
                    <span className="text-primary-strong">
                      子工作流 #{subgraphStack.at(-1)?.uid}
                    </span>
                  </>
                )}
              </p>
            </Hint>
            {detail.sourcePath !== undefined &&
            detail.sourcePath !== null &&
            detail.sourcePath !== "" ? (
              detail.sourceMissing === true ? (
                <p className="border-destructive/30 bg-destructive/10 text-danger-strong text-2xs mt-1 flex items-center gap-1.5 rounded-md border px-2 py-1">
                  <span className="font-semibold">本地文件已丢失：</span>
                  <Hint label={detail.sourcePath}>
                    <span className="truncate font-mono">{lastSegments(detail.sourcePath, 3)}</span>
                  </Hint>
                  <span className="text-danger-strong/80 ml-1 shrink-0">
                    · 修改保存后刷新将自动重连
                  </span>
                </p>
              ) : detail.sourceOutdated === true ? (
                <p className="border-warning/30 bg-warning/10 text-warning-strong text-2xs mt-1 flex items-center gap-1.5 rounded-md border px-2 py-1">
                  <span className="font-semibold">磁盘文件有更新</span>
                  <span className="opacity-80">· 回工作流库点「同步」拉取最新内容</span>
                  <Hint label={detail.sourcePath}>
                    <span className="text-success-strong/80 truncate font-mono">
                      {lastSegments(detail.sourcePath, 3)}
                    </span>
                  </Hint>
                </p>
              ) : (
                <Hint label={detail.sourcePath}>
                  <p className="border-success/20 bg-success/5 text-success-strong/80 text-2xs mt-1 truncate rounded-md border px-2 py-1">
                    已连接本地文件 · 文件改动后刷新即可同步
                  </p>
                </Hint>
              )
            ) : null}
          </div>
        </div>

        <div className={topBarGroupClass("compact")}>
          {/* 单一格式（不再区分 RAW / API 视图），节点布局统一由
           *  detail.positions 决定；RAW / API 切换 UI 已移除。 */}
          {/* 调试模式 — 节点卡片叠加显示渲染链路模块标签。
           *  读写全局 debug-store（与项目画布共用同一开关），激活态高亮。
           *  开启后 wf-node 卡片底部渲染 DebugChainFooter。 */}
          <Hint label="调试模式：在节点卡片上叠加显示渲染链路模块标签（点击复制完整路径）">
            <Button
              className={topBarButtonClass(
                "ghost",
                "compact",
                debugMode
                  ? "bg-primary-500 text-primary-foreground hover:bg-primary-600 shadow"
                  : "",
              )}
              onClick={toggleDebugMode}
              variant="ghost"
            >
              {debugMode ? "✓ 调试中" : "调试"}
            </Button>
          </Hint>
          {error && <span className="text-destructive text-xs">{error}</span>}
          {/* 参考图挂载编辑态（ISSUE #4534）：只在顶层视图可用 —— 挂载节点是
            工作流级配置，装载计划按顶层节点 id 解析，子图内部标记无法落库。 */}
          {subgraphStack.length === 0 && (
            <Hint
              label="参考图挂载编辑：点击画布上的节点，把它标记为多参考图的挂载节点（其 image_0..N 图片口按序自动接线）；再次点击节点取消标记"
              wrap
            >
              <Button
                className={topBarButtonClass(refMountMode ? "ioOn" : "outline", "compact")}
                onClick={onToggleRefMountMode}
                variant="ghost"
              >
                {refMountMode ? "✓ 参考图挂载中" : "🔗 参考图挂载"}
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
              className={topBarButtonClass(ioEditMode ? "ioOn" : "outline", "compact")}
              onClick={() => {
                setIoEditMode((value) => !value);
              }}
              variant="ghost"
            >
              {ioEditMode ? "✓ 编辑 IO 中" : "📌 编辑 IO"}
              {ioEditMode && Object.keys(workflowIO).length > 0 && (
                <span className="bg-warning/30 text-warning-strong text-2xs ml-1 rounded-full px-1.5 font-bold">
                  {Object.keys(workflowIO).length}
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
              className={topBarButtonClass(
                ioPreviewOpen ? "ioPreviewOn" : "outline",
                "compact",
                "disabled:opacity-40",
              )}
              disabled={!ioEditMode && !ioPreviewOpen && Object.keys(workflowIO).length === 0}
              onClick={() => {
                setIoPreviewOpen((value) => !value);
              }}
              variant="ghost"
            >
              {ioPreviewOpen ? "👁 关闭预览" : "👁 预览 IO"}
            </Button>
          </Hint>
          {/* 顶部直达 JSON 源码查看器。复用 WorkflowLibrary
           *  的 SourceModal —— 从缓存里的 disk snapshot 拿 graph/rawJson,
           *  无需再 fetch。打开 modal 前判读 detail 是否已就绪,否则 toast 提醒。 */}
          <Hint
            label="查看当前工作流的 RAW 源码（基于磁盘已保存版本，未保存的画布修改不在内）"
            wrap
          >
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
      </header>
    );
  },
);
WorkflowEditorTopBar.displayName = "WorkflowEditorTopBar";
