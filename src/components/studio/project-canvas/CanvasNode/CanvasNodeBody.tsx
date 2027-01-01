"use client";

/* CanvasNode 的纯展示部分：按 kind 渲染 body，以及「头部 + body」的组装。
 * 逻辑（状态 / 副作用 / IO）仍由 CanvasNode 与它的 hooks 持有，这里只接 props 出 JSX。 */
import React from "react";
import { Handle, Position } from "@xyflow/react";
import { WorkflowNode, type WorkflowNodeProps } from "../WorkflowNode";
import { ContentAssetBody } from "../ContentAssetNode";
import { ImageGenerationPanel, type ImageGenerationPanelProps } from "../ImageGenerationPanel";
import { type CanvasNodeData, NODE_META } from "~/lib/project-canvas/canvas-types";
import type { WorkflowSourceFilter } from "../workflow-node-types";
import type { SampleProgressText } from "~/lib/progress";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { NodeChip, PORT_STYLE, StatusBadge, StatusDot } from "./CanvasNodePrimitives";

type CanvasNodeKindBodyProps = {
  d: CanvasNodeData;
  modelTagLib: ImageGenerationPanelProps["modelTagLib"];
  onUploadFile: (file: File, kind: "picture" | "movie") => Promise<void>;
  patch: ImageGenerationPanelProps["patch"];
  pickFile: (target: "inputImage" | "firstFrame" | "lastFrame" | "media") => void;
  pickMedia: (k: "picture" | "movie") => void;
  progressDetail: SampleProgressText | null;
  resetSeededFor: ImageGenerationPanelProps["resetSeededFor"];
  runGenerate: () => Promise<void>;
  selected?: boolean;
  setWfModes: ImageGenerationPanelProps["setWfModes"];
  wfIO: ImageGenerationPanelProps["wfIO"];
  wfIOLoading: ImageGenerationPanelProps["wfIOLoading"];
  wfList: WorkflowNodeProps["workflowList"];
  wfListLoading: ImageGenerationPanelProps["wfListLoading"];
};

/** 按节点 kind 渲染主体：生成器面板 / 内容载体 / 图片资产。 */
export const CanvasNodeKindBody = (props: CanvasNodeKindBodyProps) => {
  const {
    d,
    selected,
    patch,
    modelTagLib,
    runGenerate,
    pickFile,
    pickMedia,
    onUploadFile,
    progressDetail,
    resetSeededFor,
    setWfModes,
    wfIO,
    wfIOLoading,
    wfList,
    wfListLoading,
  } = props;
  if (d.kind === "image" || d.kind === "video") {
    /* 生图/生成视频节点本体即生成器 —— 复用 ImageGenerationPanel（与 picture 节点同源），
     * 渲染「类型→模型→工作流」三步级联 + 参数表单 + 生成 CTA。 */
    return (
      <ImageGenerationPanel
        d={d}
        kind={d.kind}
        modelTagLib={modelTagLib}
        onGenerate={runGenerate}
        onReplaceResult={() => {
          pickFile("inputImage");
        }}
        patch={patch}
        resetSeededFor={resetSeededFor}
        setWfModes={setWfModes}
        wfIO={wfIO}
        wfIOLoading={wfIOLoading}
        wfList={wfList}
        wfListLoading={wfListLoading}
      />
    );
  }
  if (d.kind === "text" || d.kind === "movie") {
    /* 内容载体节点（text / movie）：边框内约 100% 预览（视频填满、文本 textarea 填满），
     * 空状态居中类型图标 + helper；右下 36×36 圆 FAB（类型色 + 白色图标）触发编辑/上传。
     * Handle 在本组件渲染，内容区与 FAB 抽离到 ContentAssetBody 便于复用与单测。 */
    const outStyle = d.kind === "text" ? PORT_STYLE.condition : PORT_STYLE.image;
    return (
      <div className="relative -mx-3.5">
        {/* 右侧 source Handle — 与 picture 左输入 Handle 同 parent 同 top:50%，自然共 Y；
         * 对 text 用 condition（橙）/ movie 用 image（绿）。 */}
        <Handle
          id="output"
          position={Position.Right}
          style={{
            position: "absolute",
            right: -5,
            top: "50%",
            transform: "translateY(-50%)",
            width: 10,
            height: 10,
            background: outStyle.gradient,
            border: `1.5px solid ${outStyle.color}`,
            boxShadow: `0 0 10px ${outStyle.glow}, 0 0 0 1px rgba(255,255,255,0.08)`,
            borderRadius: 9999,
          }}
          type="source"
        />
        <ContentAssetBody
          data={d}
          kind={d.kind}
          onPatch={patch}
          onPickMedia={pickMedia}
          onUploadFile={onUploadFile}
          {...(d.progress === undefined ? {} : { progress: d.progress })}
          progressDetail={progressDetail}
          status={d.status}
        />
      </div>
    );
  }
  if (d.kind === "picture") {
    /* 图片资产 = 生图节点整体：主体永远显示预览（ContentAssetBody，含 input/output
     * Handle + FAB）；仅当选中节点时在预览下方展开 ImageGenerationPanel。
     * 取消选中后下半部分隐藏，但已填的 workflowId / workflowInputs / genModelTag
     * 仍存于 d（patch 落库），重选即恢复；生成成功的图片写回 mediaPath。 */
    const outStyle = PORT_STYLE.image;
    return (
      <div className="flex flex-col gap-2">
        <div className="relative -mx-3.5">
          {/* 左侧 IMAGE input Handle — 上游工作流 outputs 连入自动接收生成图，
           * 也可作为本节点生成时的参考/底图（runGenerate 透传 d.inputImage）。 */}
          <Handle
            id="inputImage"
            position={Position.Left}
            style={{
              position: "absolute",
              left: -5,
              top: "50%",
              transform: "translateY(-50%)",
              width: 10,
              height: 10,
              background: PORT_STYLE.image.gradient,
              border: `1.5px solid ${PORT_STYLE.image.color}`,
              boxShadow: `0 0 10px ${PORT_STYLE.image.glow}, 0 0 0 1px rgba(255,255,255,0.08)`,
              borderRadius: 9999,
            }}
            type="target"
          />
          {/* 右侧 source Handle：生成结果（或上传图）作为下游 inputImage 源。 */}
          <Handle
            id="output"
            position={Position.Right}
            style={{
              position: "absolute",
              right: -5,
              top: "50%",
              transform: "translateY(-50%)",
              width: 10,
              height: 10,
              background: outStyle.gradient,
              border: `1.5px solid ${outStyle.color}`,
              boxShadow: `0 0 10px ${outStyle.glow}, 0 0 0 1px rgba(255,255,255,0.08)`,
              borderRadius: 9999,
            }}
            type="source"
          />
          <ContentAssetBody
            data={d}
            kind="picture"
            onPatch={patch}
            onPickMedia={pickMedia}
            onUploadFile={onUploadFile}
            {...(d.progress === undefined ? {} : { progress: d.progress })}
            progressDetail={progressDetail}
            status={d.status}
          />
        </div>
        {selected && (
          <div className="border-border-strong border-t pt-2">
            <ImageGenerationPanel
              d={d}
              kind="picture"
              modelTagLib={modelTagLib}
              onGenerate={runGenerate}
              patch={patch}
              resetSeededFor={resetSeededFor}
              setWfModes={setWfModes}
              wfIO={wfIO}
              wfIOLoading={wfIOLoading}
              wfList={wfList}
              wfListLoading={wfListLoading}
            />
          </div>
        )}
      </div>
    );
  }
  return null;
};

type CanvasNodeContentProps = {
  body: React.ReactNode;
  d: CanvasNodeData;
  deleteSelf: () => void;
  id: string;
  modelFilter: string;
  modelTagLib: ImageGenerationPanelProps["modelTagLib"];
  onFormChange: WorkflowNodeProps["onFormChange"];
  onGenerate: WorkflowNodeProps["onGenerate"];
  onModesChange: WorkflowNodeProps["onModesChange"];
  onSeedModeChange: WorkflowNodeProps["onSeedModeChange"];
  onSelectWorkflow: WorkflowNodeProps["onSelectWorkflow"];
  patch: ImageGenerationPanelProps["patch"];
  setModelFilter: (filter: string) => void;
  setSourceFilter: (filter: WorkflowSourceFilter) => void;
  sourceFilter: WorkflowSourceFilter;
  wfIO: ImageGenerationPanelProps["wfIO"];
  wfIOLoading: ImageGenerationPanelProps["wfIOLoading"];
  wfList: WorkflowNodeProps["workflowList"];
  wfListLoading: ImageGenerationPanelProps["wfListLoading"];
  wfModes: WorkflowNodeProps["workflowModes"];
};

/** 节点内容区：workflow 走 WorkflowNode；其余走「头部 + body」外壳。
 * 资产节点（text/picture/movie）不参与运行态，头部不渲染状态徽标与删除按钮。 */
export const CanvasNodeContent = (props: CanvasNodeContentProps) => {
  const {
    d,
    id,
    body,
    deleteSelf,
    modelFilter,
    modelTagLib,
    onFormChange,
    onGenerate,
    onModesChange,
    onSeedModeChange,
    onSelectWorkflow,
    patch,
    setModelFilter,
    setSourceFilter,
    sourceFilter,
    wfIO,
    wfIOLoading,
    wfList,
    wfListLoading,
    wfModes,
  } = props;
  if (d.kind === "workflow") {
    return (
      <WorkflowNode
        data={d}
        id={id}
        modelFilter={modelFilter}
        modelTagLib={modelTagLib}
        onFormChange={onFormChange}
        onGenerate={onGenerate}
        onModelFilterChange={setModelFilter}
        onModesChange={onModesChange}
        onPatch={patch}
        onSeedModeChange={onSeedModeChange}
        onSelectWorkflow={onSelectWorkflow}
        onSourceFilterChange={setSourceFilter}
        sourceFilter={sourceFilter}
        workflowIO={wfIO}
        workflowIOLoading={wfIOLoading}
        workflowList={wfList}
        {...(wfListLoading === undefined ? {} : { workflowListLoading: wfListLoading })}
        {...(wfModes === undefined ? {} : { workflowModes: wfModes })}
      />
    );
  }
  const isAssetNode = d.kind === "text" || d.kind === "picture" || d.kind === "movie";
  const meta = NODE_META[d.kind];
  return (
    <>
      {/* 资产节点是「内容载体」，不参与运行态，状态徽标/关闭按钮与画布语义无关 →
       * 头部只留 NodeChip。无障碍与误删保护由 SelectedToolbar 的 ⌫ 按钮统一承担。 */}
      <div className="border-border-strong flex items-center justify-between gap-2 border-b px-3.5 py-2.5">
        <NodeChip kind={d.kind} name={meta.label} />
        {!isAssetNode && (
          <div className="flex shrink-0 items-center gap-1.5">
            <StatusDot status={d.status} />
            <StatusBadge status={d.status} />
            <Hint accessibleName label="删除节点">
              <Button
                className="text-ink-muted hover:text-destructive ml-1 h-auto p-0 hover:bg-transparent"
                onClick={deleteSelf}
                size="icon-xs"
                variant="ghost"
              >
                <Icon data-icon="inline-start" name="close" size={14} />
              </Button>
            </Hint>
          </div>
        )}
      </div>
      <div className="px-3.5 py-2.5">{body}</div>
    </>
  );
};
