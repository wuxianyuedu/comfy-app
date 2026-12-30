"use client";
/* 拆出来的 WorkflowEditorInner —— 内层编辑器，必须住在 ReactFlowProvider 里面。
 * 节点渲染器与注册表已移到 wf-editor-nodes.tsx（分组/IO 端口/便签节点、节点类型
 * 表、连线类型表与共享布局常量）。本组件是容器，纯逻辑编排收在 hooks/：
 * use-workflow-viewport-fit（画布聚焦）、use-workflow-graph-derivation（detail →
 * 图节点）、use-io-modes-commit（IO 模式落库）；过渡屏与浮层在 Overlays。 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import "@xyflow/react/dist/style.css";
import { refreshCustomNodes } from "~/config/custom-nodes";
import type { WorkflowDetail } from "../workflow/workflow-types";
import { buildEdges } from "../workflow/workflow-utils";
import { useReactFlow } from "@xyflow/react";
import { useMiniMapJump } from "../panels/use-mini-map-jump";
import { useCanvasSettings } from "../canvas/hooks/use-canvas-settings";
import {
  WFStoresProvider,
  useIOEditApi,
  useRgthreeApi,
  useViewerApi,
  useIOEditStore,
  selectIoEditMode,
  selectWorkflowIO,
  selectIoPreviewOpen,
  createIOEditStore,
  createRgthreeGroupsStore,
  createNodeJsonViewerStore,
} from "./WorkflowStores";

import { useWorkflowDetailLoader } from "./hooks/use-workflow-detail-loader";
import { useRfTableWriters } from "./hooks/use-rf-table-writers";
import { useWorkflowGraphDerivation } from "./hooks/use-workflow-graph-derivation";
import { useWorkflowViewportFit } from "./hooks/use-workflow-viewport-fit";
import { useIoModesCommit } from "./hooks/use-io-modes-commit";
import { useIoEditActions } from "./hooks/use-io-edit-actions";
import { useSubgraphSourceModal } from "./hooks/use-subgraph-source-modal";
import { useWorkflowPersistence } from "./hooks/use-workflow-persistence";
import { useWorkflowSaveMutation } from "./hooks/use-workflow-save";
import { useReferenceMountMode } from "./hooks/use-reference-mount-mode";
import { useEdgeClickActivation } from "./hooks/use-edge-click-activation";
import { WorkflowEditorBodyView } from "./WorkflowEditorBodyView";

function useWorkflowEditorCanvasState(workflowId: string) {
  const ioApi = useIOEditApi();
  const rgthreeApi = useRgthreeApi();
  const viewerApi = useViewerApi();
  const [detail, setDetail] = useState<WorkflowDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [paramMap, setParamMap] = useState<Record<string, unknown>>({});
  /* workflowIO / ioEditMode / ioPreviewOpen 已收进 Zustand IOEditStore。
   * 这里用 selector 订阅成响应式局部变量，让下方既有合并/预览/保存逻辑零改动。 */
  const workflowIO = useIOEditStore(selectWorkflowIO);
  const ioEditMode = useIOEditStore(selectIoEditMode);
  const ioPreviewOpen = useIOEditStore(selectIoPreviewOpen);
  const savePatch = useWorkflowSaveMutation();
  /* IO 预览的侧栏开关。默认关闭 —— 画布信息量已经很大，用户没主动要之前不宜再叠
   *  浮动面板。与 `ioEditMode` 双向耦合：开预览一并进编辑模式，关预览一并退出；
   *  反方向成立（关编辑模式一并关预览）。耦合写在 store 的 `setIoEditMode` /
   *  `setIoPreviewOpen` 里。 */
  /* 画布设置面板的开关 —— 与 ioPreviewOpen / viewJsonOpen 并列，
   * 由画布外框上的齿轮按钮打开。默认关闭。 */
  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState(false);
  /* 设置 hook 持有唯一一份「localStorage 持久化」的设置对象，
   *  驱动画布网格、标尺、缩放指示器与小地图。
   *  在 `hydrated` 为真之前一律用默认值渲染，避免 SSR / 首屏在读取完成前
   *  短暂闪出已保存的值。 */
  const {
    settings: canvasSettings,
    update: updateCanvasSetting,
    reset: resetCanvasSettings,
    hydrated: canvasSettingsHydrated,
  } = useCanvasSettings();
  /* 画布顶部「📋 查看 JSON」按钮 — 复用 SourceModal。
   *  数据直接从 `detail.graph/rawJson` 读 (缓存里的磁盘已保存版本)，
   *  无需网络请求；当前未保存的画布修改不在内，文案里写明。 */
  const [viewJsonOpen, setViewJsonOpen] = useState(false);
  /* IOEditStore 的两个受控出口（预览开关必须走 store 动作的判据
   * 见 use-io-edit-actions 文件头与 workflow-editor-topbar-config）。 */
  const { setWorkflowIO, setIoPreviewOpen } = useIoEditActions({ ioApi });
  const [error, setError] = useState("");
  /* 挂载时把磁盘上的自定义节点 manifest 同步进内存注册表一次，
   *  让 <PackageFooter> 能解析每个节点的「类型 → 所属包」映射，
   *  而不必让每个节点各自发一次 /api 请求。
   *  manifest 在首次解析后已经在服务端缓存，因此每次打开页面只花一次廉价往返。 */
  useEffect(() => {
    refreshCustomNodes().catch((error_: unknown) => {
      // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
      console.warn("[we] 节点清单刷新失败", error_);
    });
  }, []);
  /* 子工作流导航栈。查看顶层工作流时为空。
   *  每一项是 {uid, name}，供面包屑显示；点某一级会退回到那一层。 */
  const [subgraphStack, setSubgraphStack] = useState<
    Array<{ name: string; nodeId: string; uid: string }>
  >([]);
  /* 根工作流的显示名在**第一次**顶层拉取时记下，之后跨子工作流导航一直保留，
   *  于是面包屑总能渲染成「<根工作流> / <子图> …」。否则钻进子图会把首段改写成
   *  子图自己的名字，出现「subA / subA」重名，并触发「点子图名字 → 再进一层」的
   *  递归 bug。 */
  const [rootWorkflowName, setRootWorkflowName] = useState<string>("");
  const [subgraphLoading, setSubgraphLoading] = useState(false);
  const [subgraphError, setSubgraphError] = useState("");

  /* 「查看 JSON」在子视图要支持 RAW：sub-detail 只有 API graph，**不带 rawJson** ——
   *  sub 的 LiteGraph json 存在父 `rawJson.definitions.subgraphs[uid]`，没有独立的
   *  sub rawJson。所以 drill-in 的一瞬缓存**父 rawJson + 当前 sub uid**，SourceModal
   *  据此拼出该项；顶层视图下该 state 为 null、直读 `detail.rawJson`。不注入
   *  `detail.rawJson`：detail 的语义是工作流本身的原始格式，注入父图会污染语义。 */
  const [subgraphRawContext, setSubgraphRawContext] = useState<{
    parentRawJson: unknown;
    subUid: string;
  } | null>(null);
  /* 同步 detail 进 ref —— fetchDetail 是 useCallback, 内部读
   * `detail?.rawJson` 时, 因为 closure, 拿到的可能是 stale detail
   * (drill-in 之后 setDetail 已经把 detail 换成 sub 的)。detailRef
   * 总是反映**当前**的 detail, 配合 fetchDetail 顶部读取, 能稳定
   * 拿到"drill-in 那一瞬还是父 detail"的 rawJson。 */
  const detailRef = useRef<WorkflowDetail | null>(null);
  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  /* 「查看源文件」弹窗的源数据派生（sub 视图拼父 rawJson 的 subgraph 项，
   * 详见 use-subgraph-source-modal）。 */
  const sourceModalData = useSubgraphSourceModal({
    detail,
    subgraphStackLength: subgraphStack.length,
    subgraphRawContext,
  });

  const rf = useReactFlow();
  /* 小地图 → 主视口的单击跳转。
   *  与下面 <MiniMap pannable zoomable onClick={onMiniMapJump} /> 配对使用。 */
  const onMiniMapJump = useMiniMapJump(rf);

  /* IO 预览面板 → 画布节点定位（#4960）：点行首圆点时把视口移到该 pin 所属节点。
   *  用 getNode 做存在性判断（跨子图视图时内部 id 可能不在当前画布），命中才 fitView；
   *  保留当前缩放量级，maxZoom 1.2 防止低缩放下突然放到看不清全貌。 */
  const focusIONode = useCallback(
    (nodeId: string) => {
      if (!rf.getNode(nodeId)) {
        return;
      }
      void rf.fitView({ nodes: [{ id: nodeId }], duration: 300, padding: 0.2, maxZoom: 1.2 });
    },
    [rf],
  );

  /* 单调递增的令牌，防止后台拉取覆盖当前 fetchDetail 的提交。
   *  在 fetchDetail 内部自增；响应到达时持有最大编号的那次调用才有权写 state。
   *  这保证缓存键的升级不会落在「后台拉取悄悄更新了存储、界面却还是旧的」之后。 */
  const latestRequestIdRef = useRef(0);

  /* 拉取工作流详情（进入子工作流时则拉子图详情）。
   * 性能：按 URL 作键的会话级缓存（sessionStorage）让再次打开的画布
   * 立刻出画面，不必等网络。首次打开仍能享受服务端的 LRU 缓存
   *（见 src/lib/server-cache.ts）。命中缓存时立即渲染，
   * 随后在后台刷新存下来的副本，且不打扰界面。 */
  const { fetchDetail, forceReloadDetail, onEnterSubgraph, onExitSubgraph } =
    useWorkflowDetailLoader({
      workflowId,
      detail,
      detailRef,
      latestRequestIdRef,
      setDetail,
      setLoading,
      setError,
      setParamMap,
      setWorkflowIO,
      setSubgraphStack,
      setRootWorkflowName,
      setSubgraphLoading,
      setSubgraphRawContext,
      setSubgraphError,
    });
  /* 当前视图的宿主（外层封装）节点 id 链 —— 顶层为空串，下钻后是 `4`（或嵌套
   *  时的 `4:5`）。本层节点都是子图内部节点（id 形如 `1670`），带上它才能在勾选
   *  时落库「外层 + 内层」两个 id，运行期确定性还原成 `4:1670`（ISSUE #349 后续：
   *  不再靠「拿裸 id 扫一遍所有子图定义」兜底）。 */
  const viewHostNodeId = subgraphStack.at(-1)?.nodeId ?? "";
  return {
    ioApi,
    rgthreeApi,
    viewerApi,
    detail,
    setDetail,
    loading,
    saving,
    setSaving,
    paramMap,
    setParamMap,
    workflowIO,
    ioEditMode,
    ioPreviewOpen,
    savePatch,
    canvasSettingsOpen,
    setCanvasSettingsOpen,
    canvasSettings,
    updateCanvasSetting,
    resetCanvasSettings,
    canvasSettingsHydrated,
    viewJsonOpen,
    setViewJsonOpen,
    setIoPreviewOpen,
    error,
    setError,
    subgraphStack,
    setSubgraphStack,
    rootWorkflowName,
    subgraphLoading,
    subgraphError,
    setSubgraphError,
    subgraphRawContext,
    sourceModalData,
    rf,
    onMiniMapJump,
    focusIONode,
    fetchDetail,
    forceReloadDetail,
    onEnterSubgraph,
    onExitSubgraph,
    viewHostNodeId,
  };
}

/* 内层：全部既有逻辑。经 useIOEditApi/useRgthreeApi/useViewerApi 直读直写
 * store（hook 在 <WFStoresProvider> 之下才合法，故体逻辑用 *Api 访问）。 */
const WorkflowEditorBody = ({
  workflowId,
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave?: (() => void) | undefined;
  workflowId: string;
}) => {
  const state = useWorkflowEditorCanvasState(workflowId);

  /* 派生管线：raw meta / 按视图范围的详情 / 输出槽位名 / IO 富化数据源 /
   * 图节点；派生结果同时发布进 viewer / rgthree store
   * （详见 use-workflow-graph-derivation）。 */
  const { scopeDetail, outSlotNameById, ioDetailMap, graphNodes } = useWorkflowGraphDerivation({
    detail: state.detail,
    paramMap: state.paramMap,
    onEnterSubgraph: state.onEnterSubgraph,
    viewHostNodeId: state.viewHostNodeId,
    workflowId,
    viewerApi: state.viewerApi,
    rgthreeApi: state.rgthreeApi,
    subgraphRawContext: state.subgraphRawContext,
    subgraphStackLength: state.subgraphStack.length,
  });

  /* ── 对外参数映射：编辑器不碰 ──
   * 勾选 IO 只把 pin 暴露成对外参数（写 workflowIO 落库）。「对外参数 → 节点端口」
   * 的落点映射完全不在本编辑器编辑：画布上没有卡片，连线与落点在库详情「画布节点」
   * 页签。编辑器也不提供「恢复默认映射」，只把当前 `paramMap` **原样**保存回去
   * （见 useWorkflowPersistence），库内改过的落点不会被这里的一次保存抹掉。 */

  /* ── 节点 / 连线状态住在 React Flow 自己的 store 里（非受控画布）──
   *  拖拽/平移/缩放的逐帧位置更新只发生在 React Flow 内部 store（按节点订阅，
   *  只有被拖的那个节点重渲染），**不再**经 `setNodes` 把整个编辑器树
   *  （顶栏 / 浮层 / 画布外壳）每帧重渲染一遍 —— 那正是拖拽掉帧到 ~20fps
   *  的根源（ISSUE #4536）。图数据的同步（detail 到达 / 切子图 / 重置布局）
   *  走下方 effect 的 `rf.setNodes` / `rf.setEdges`；选中高亮等写回走同一对
   *  rf 包装 setter（引用稳定，依赖 rf 实例）。包装器必须**透传 updater**、
   *  不在调用点急切解析旧 store 快照 —— 否则下钻子图那拍新图会被同批的
   *  旧快照写回覆盖（ISSUE #5037，机制见 use-rf-table-writers 文件头）。
   *  画布挂载发生在 detail 就绪之后（loading 档先返回），`defaultNodes` /
   *  `defaultEdges` 拿到的就是当帧的派生图；此后同步全走 effect。 */
  const { rfSetNodes, rfSetEdges } = useRfTableWriters(state.rf);

  /* ── 参考图挂载编辑态（ISSUE #4534）── 逻辑收在 hook（规范 §17.2 第②层）：
   * 顶栏按钮进入 / 退出；编辑态里点击节点即标记 / 取消多参考图挂载点（即时
   * 落库）；装载计划按 image_0..N 规律把这些节点的图片口接成参考图落点。 */
  const {
    refMountMode,
    mountedNodeIds,
    toggleRefMountMode: handleToggleRefMountMode,
    handleNodeClick,
    decoratedNodes,
  } = useReferenceMountMode({
    workflowId,
    paramMap: state.paramMap,
    graphNodes,
    savePatch: state.savePatch,
    setParamMap: state.setParamMap,
  });

  /* 画布上只有**工作流图**本身：图节点与图连线都来自工作流自身
   * （`buildInitialNodes` / `buildEdges`）。对外参数卡片与其映射线已从编辑器移除
   * —— 它们会浮在图节点之上挡掉一片，且落点编辑已收敛到工作流库的「画布节点」
   * 页签（用户口径：「彻底不显示」）。 */
  /* 图或映射变化时同步节点与连线到 React Flow store。
   * 拖拽期间这些依赖都不变，effect 不会打断进行中的拖拽。
   * 节点走**装饰后**的列表（参考图挂载高亮，#4534）。 */
  useEffect(() => {
    state.rf.setNodes(decoratedNodes);
    /* 连线只有一种来源：工作流图自身的 `buildEdges`。 */
    state.rf.setEdges(buildEdges(scopeDetail, graphNodes, outSlotNameById));
  }, [decoratedNodes, graphNodes, scopeDetail, outSlotNameById, state.rf]);

  /* 视口贴合：自动聚焦的排程 / 收敛 / 「居中」出口收在
   * use-workflow-viewport-fit（聚焦路径的容器尺寸口径判据也随迁到那里）。
   * nodesCount 用派生图的长度：它在「图真的换了」的那一帧变化，触发重新聚焦；
   * 拖拽不改变它，不会抢视角。 */
  const { fitToContent, recenterCanvas } = useWorkflowViewportFit({
    rf: state.rf,
    canvasSettings: state.canvasSettings,
    fitKey: state.detail?.id ?? "__root__",
    nodesCount: graphNodes.length,
  });

  /* 惰性连线交互。画布的 defaultEdgeOptions 把 deletable / reconnectable
   *  都设成 false，未被动过的连线因此保持惰性；某条线第一次被点击时两个标志一起打开
   *（之后再点幂等），于是用户仍能像以前一样删除 / 重连它，
   * 而整张图不会为没人碰的连线白白付交互开销。 */
  const onEdgeClick = useEdgeClickActivation(rfSetEdges);

  /* 对外参数卡片的「已连线目标」高亮：卡片行上没有端点，靠宿主节点那一行
   * 的自带端口体现；这里只需保证被映射到的端口所在行能拿到 targetHandle
   * （WidgetInputRow 的 withHandle 已按 ioKey 挂 handle，无需额外标记）。 */

  const { resetLayout, handleSave, onNodeDragStop } = useWorkflowPersistence({
    workflowId,
    detail: state.detail,
    setDetail: state.setDetail,
    setNodes: rfSetNodes,
    paramMap: state.paramMap,
    workflowIO: state.workflowIO,
    fitToContent,
    savePatch: state.savePatch,
    ...(onSave === undefined ? {} : { onSave }),
    onClose,
    setSaving: state.setSaving,
    setError: state.setError,
    /* 重置布局之后重新拉当前视图：服务端已经把坐标覆盖删掉，重拉拿到的就是
     * 工作流自带的原始布局。 */
    reloadView: () => {
      state.forceReloadDetail(state.viewHostNodeId, true);
    },
    /* 子图视图下把宿主链路传进去：内部节点 id 要拼成 `宿主:内部` 才与
     *  `positions` 列里的键同口径（见 use-workflow-persistence 的说明）。 */
    hostNodeId: state.viewHostNodeId,
  });
  /* IO 预览面板的「模式集合变更」落库（编排细节见 use-io-modes-commit）。 */
  const handleModesChange = useIoModesCommit({
    ioApi: state.ioApi,
    detail: state.detail,
    setDetail: state.setDetail,
    savePatch: state.savePatch,
    workflowId,
  });

  return (
    <WorkflowEditorBodyView
      canvasSettings={state.canvasSettings}
      canvasSettingsHydrated={state.canvasSettingsHydrated}
      canvasSettingsOpen={state.canvasSettingsOpen}
      decoratedNodes={decoratedNodes}
      detail={state.detail}
      error={state.error}
      fetchDetail={state.fetchDetail}
      focusIONode={state.focusIONode}
      forceReloadDetail={state.forceReloadDetail}
      handleModesChange={handleModesChange}
      handleNodeClick={handleNodeClick}
      handleSave={handleSave}
      handleToggleRefMountMode={handleToggleRefMountMode}
      ioDetailMap={ioDetailMap}
      ioEditMode={state.ioEditMode}
      ioPreviewOpen={state.ioPreviewOpen}
      loading={state.loading}
      mountedNodeIds={mountedNodeIds}
      onClose={onClose}
      onEdgeClick={onEdgeClick}
      onExitSubgraph={state.onExitSubgraph}
      onMiniMapJump={state.onMiniMapJump}
      onNodeDragStop={onNodeDragStop}
      recenterCanvas={recenterCanvas}
      refMountMode={refMountMode}
      resetCanvasSettings={state.resetCanvasSettings}
      resetLayout={resetLayout}
      rfSetEdges={rfSetEdges}
      rfSetNodes={rfSetNodes}
      rootWorkflowName={state.rootWorkflowName}
      saving={state.saving}
      setCanvasSettingsOpen={state.setCanvasSettingsOpen}
      setIoPreviewOpen={state.setIoPreviewOpen}
      setSubgraphError={state.setSubgraphError}
      setSubgraphStack={state.setSubgraphStack}
      setViewJsonOpen={state.setViewJsonOpen}
      sourceModalData={state.sourceModalData}
      subgraphError={state.subgraphError}
      subgraphLoading={state.subgraphLoading}
      subgraphStack={state.subgraphStack}
      updateCanvasSetting={state.updateCanvasSetting}
      viewHostNodeId={state.viewHostNodeId}
      viewJsonOpen={state.viewJsonOpen}
      workflowIO={state.workflowIO}
    />
  );
};

/* ── 画布网格 ── 两层都原生 <Background>，网格才随视口平移/缩放（给
 *  `.react-flow__pane` 加 CSS 网格是静态的，pane 不做变换）。一格 = 10 画布单位，
 *  常见节点宽度落在整数格上；每 10 格一条粗线，最后绘制盖住细线，粗线层必须
 *  transparent（带 bgColor 会把下层刷白）。缩到约 0.65 以下细线淡出（返回量化后的
 *  透明度，只在跨档时重渲），60% 及以下整层隐藏；minZoom 是 0.15，不会拿不到档。 */

/* 外层：创建 3 个 per-instance Zustand store（经 createIOEditStore 等工厂），
 * 再经 <WFStoresProvider> 下发。状态判断逻辑与渲染子树都在这之下。 */
export const WorkflowEditorInner = ({
  workflowId,
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave?: () => void;
  workflowId: string;
}) => {
  /* 3 个按实例创建的 Zustand store，每次挂载只建一次。
   * 用 useState 的惰性初始化让它们保持稳定，又不必在渲染期去碰 ref
   *（否则触发 react-hooks/refs 规则）。 */
  const [stores] = React.useState<WFStoresHelper>(() => ({
    io: createIOEditStore(workflowId),
    rgthree: createRgthreeGroupsStore({ workflowId, detail: null }),
    viewer: createNodeJsonViewerStore({
      detail: null,
      rawMetaById: {},
      positions: null,
      subgraphRawContext: null,
      subgraphStackLength: 0,
    }),
  }));
  return (
    <WFStoresProvider stores={stores}>
      <WorkflowEditorBody onClose={onClose} onSave={onSave} workflowId={workflowId} />
    </WFStoresProvider>
  );
};

type WFStoresHelper = {
  io: ReturnType<typeof createIOEditStore>;
  rgthree: ReturnType<typeof createRgthreeGroupsStore>;
  viewer: ReturnType<typeof createNodeJsonViewerStore>;
};
