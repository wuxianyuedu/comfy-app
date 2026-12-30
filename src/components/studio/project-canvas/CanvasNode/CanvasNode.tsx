"use client";

/* ── 主编点组件 ──
 * 行为不变地拆成 hook：上传管线 / 工作流 IO / 生成与重试 / 错误面板住在兄弟模块。
 * 本文件保留状态组装、patch 与「按 kind 渲染 body」的 JSX。
 */
import React, { useCallback } from "react";
import { useReactFlow, type NodeProps } from "@xyflow/react";
import type { CanvasNodeType } from "~/lib/project-canvas/canvas-types";
import { useWorkflowModes } from "./hooks/use-workflow-modes";
import { DebugChainFooter } from "../../debug/DebugChainFooter";
import { getProjectCanvasRenderChain } from "../canvas-render-chain";
import { OutputRowPort, SelectedToolbar } from "./SelectedToolbar";
import { useFileUpload } from "./hooks/use-file-upload";
import { useNodePatch } from "./hooks/use-node-patch";
import { useWorkflowCallbacks } from "./hooks/use-workflow-callbacks";
import { useWorkflowIo } from "./hooks/use-workflow-io";
import { useGenerate } from "./hooks/use-generate";
import { useShotGenerationWriteback } from "./hooks/use-shot-generation-writeback";
import { requestShotRedo } from "~/lib/production/shot-writeback";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "../../project-workspace/ProjectScope";
import { ErrorPanel } from "./ErrorPanel";
import { FilePicker } from "~/components/ui/file-picker";
import { resolveWorkflowMode } from "~/lib/workflow/workflow-types";
import { CanvasNodeContent, CanvasNodeKindBody } from "./CanvasNodeBody";

export const CanvasNode = React.memo(({ id, data, selected }: NodeProps<CanvasNodeType>) => {
  const d = data;
  const scopedProjectId = useScopedProjectId();
  const { setNodes, getNode, setEdges, fitView, screenToFlowPosition } = useReactFlow();

  /* 镜头节点生成落定 → 回写对应 Shot（Phase 3c-2b，见 hook 注释）。 */
  useShotGenerationWriteback(d);

  const { deleteSelf, patch } = useNodePatch(id);

  /* 镜头节点「退回让 AI 重做」：本地先回落 idle（清结果），并写回统一项目（清 imageUrl/clipUrl
   * + rev 自增）；run 若在跑，规划器下一步会重做该镜。IO 走 lib 客户端，本视图不碰 fetch。 */
  const redoShot = useCallback(() => {
    if (d.shotId === undefined || d.shotId === "") {
      return;
    }
    patch({ status: "idle", resultPath: undefined });
    void requestShotRedo(scopedProjectId ?? getActiveId() ?? "", d.shotId);
  }, [d.shotId, patch, scopedProjectId]);

  const focusNode = () => fitView({ nodes: [{ id }], duration: 300, padding: 0.2, maxZoom: 1.2 });

  /* 文件上传管线：生成器图片输入、内容载体媒体选择器与
   * 拖放用的选取 / 上传处理器。隐藏 input 的 props 由管线给出，
   * 渲染成 `<FilePicker {...imageInputProps} />`。 */
  const { imageInputProps, pickFile, mediaInputProps, pickMedia, onUploadFile } = useFileUpload({
    patch,
  });

  /* 共享工作流列表 + 动态 IO 表 + 模式 / 来源筛选 + 播种。 */
  const {
    wfList,
    wfListLoading,
    modelTagLib,
    modelFilter,
    setModelFilter,
    wfIO,
    wfIOLoading,
    wfParamMap,
    wfModes,
    setWfModes,
    sourceFilter,
    setSourceFilter,
    resetSeededFor,
  } = useWorkflowIo({ d, patch });

  /* 多模式保存：乐观更新 + 失败回滚都在这个 hook 里（视图零 IO）。
   * onFailed 收成 useCallback：hook 把它列入 saveModes 的依赖，内联箭头会让
   * saveModes 每次都是新引用，击穿 WorkflowNode 的 memo。 */
  const handleModeFailed = useCallback(
    (reason: string) => {
      patch({ error: reason, status: "error" });
    },
    [patch],
  );
  const { saveModes } = useWorkflowModes({
    workflowId: d.workflowId,
    modes: wfModes,
    setModes: setWfModes,
    onFailed: handleModeFailed,
  });

  /* 任务运行逻辑：挂载时对账 + runGenerate + 错误面板重试。 */
  /* 运行期与编辑器取同一个生效模式：`defaultMode → modes[0] → taskType`。
   * 运行期表单按这个模式解析默认值与落点，落库的键也是`source.mode:<模式>`。 */
  const wfMode = resolveWorkflowMode({
    modes: wfModes?.modes,
    defaultMode: wfModes?.defaultMode,
    taskType: d.workflowTaskType ?? null,
  });

  const { progressDetail, runGenerate, retryGenerate } = useGenerate({
    id,
    d,
    patch,
    wfIO,
    wfParamMap,
    wfMode,
    setNodes,
    setEdges,
    getNode,
    screenToFlowPosition,
  });

  const { onFormChange, onGenerate, onModesChange, onSeedModeChange, onSelectWorkflow } =
    useWorkflowCallbacks({
      patch,
      runGenerate,
      saveModes,
      seedModes: d.seedModes,
      resetSeededFor,
      wfList,
    });

  const body = (
    <CanvasNodeKindBody
      d={d}
      modelTagLib={modelTagLib}
      onUploadFile={onUploadFile}
      patch={patch}
      pickFile={pickFile}
      pickMedia={pickMedia}
      progressDetail={progressDetail}
      resetSeededFor={resetSeededFor}
      runGenerate={runGenerate}
      selected={selected}
      setWfModes={setWfModes}
      wfIO={wfIO}
      wfIOLoading={wfIOLoading}
      wfList={wfList}
      wfListLoading={wfListLoading}
    />
  );

  return (
    /* 选中态边框：Card 在 selected 时加 2px 紫色 outline + 4px offset + 紫光晕投影；
     * 非选中态保持 1px border + 低调黑投影。transition 150ms 让选中切换视觉平滑；
     * Handle 骑跨设计保留（右下紫色 Handle 圆点设计在外露 +6，与 outline-offset 4 不冲突）。 */
    <div
      /* 节点卡宽度从 340 提到 380，好让标签列（「宽度」/「高度」/「步数」…）完整渲染
       * 2 字 CJK 标签；步进器以 max-w-[180px] 封顶，布局为 [label flex-1] … [type chip] / [stepper ≤180]。 */
      className="border-border-strong bg-card rounded-node relative w-95 border transition-[outline,box-shadow] duration-150"
      style={
        selected
          ? {
              outline: "2px solid var(--color-primary)",
              outlineOffset: "4px",
              boxShadow:
                "0 0 0 1px color-mix(in srgb, var(--color-primary) 50%, transparent), 0 4px 24px color-mix(in srgb, var(--color-primary) 30%, transparent)",
            }
          : {
              boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
            }
      }
    >
      {selected && (
        <SelectedToolbar
          onDelete={deleteSelf}
          onFocusNode={focusNode}
          onRedo={d.shotId !== undefined && d.shotId !== "" ? redoShot : undefined}
        />
      )}
      {/* 头部按节点类型分支：自定义工作流走 Ardot 稿 v2 精确 token
       * （紫色 W 圆角方块 + 标题 + 状态胶囊）；其它节点保留通用 NodeChip。
       * 外壳严格对齐 9:27/9:61：radius12、无投影、padding20；表单区包一层
       * 暗色面板 #0B0B10/radius10/border #26262E/padding14，与头部间距 14。 */}
      <CanvasNodeContent
        body={body}
        d={d}
        deleteSelf={deleteSelf}
        id={id}
        modelFilter={modelFilter}
        modelTagLib={modelTagLib}
        onFormChange={onFormChange}
        onGenerate={onGenerate}
        onModesChange={onModesChange}
        onSeedModeChange={onSeedModeChange}
        onSelectWorkflow={onSelectWorkflow}
        patch={patch}
        setModelFilter={setModelFilter}
        setSourceFilter={setSourceFilter}
        sourceFilter={sourceFilter}
        wfIO={wfIO}
        wfIOLoading={wfIOLoading}
        wfList={wfList}
        wfListLoading={wfListLoading}
        wfModes={wfModes}
      />
      {/* 可折叠错误面板 —— 状态 / 推导 / JSX 都在 ErrorPanel；
       * 节点没有可见错误时它自己渲染 null。 */}
      <ErrorPanel
        error={d.error}
        errorContext={d.errorContext}
        errorStatus={d.errorStatus}
        kind={d.kind}
        nodeId={id}
        onRetry={retryGenerate}
        status={d.status}
        taskId={d.taskId}
        validationErrors={d.validationErrors}
        workflowId={d.workflowId}
        workflowName={d.workflowName}
      />
      <FilePicker {...imageInputProps} />
      {/* 内容载体上传输入 —— 同时接受图片与视频 */}
      <FilePicker {...mediaInputProps} />
      {/* 主输出端口 + 类型标签 — 改为与 WorkflowNode.outputs row 同款结构
       * （label + typeChip + PortHandle）。image / video / script 通用。 */}
      {(d.kind === "image" || d.kind === "video" || d.kind === "script") && (
        <div className="border-border-strong border-t">
          <OutputRowPort kind={d.kind} wfIO={wfIO ?? null} />
        </div>
      )}
      {/* 调试模式：渲染链路模块标签（仅 debug-store 开启时由
       * DebugChainFooter 自行显示，kind 决定链路）。 */}
      <DebugChainFooter modules={getProjectCanvasRenderChain(d.kind)} />
    </div>
  );
});
CanvasNode.displayName = "CanvasNode";
