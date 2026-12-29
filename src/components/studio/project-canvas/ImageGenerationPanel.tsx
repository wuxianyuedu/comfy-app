"use client";

import { upperToken } from "~/lib/upper-token";
import { useEffect, useMemo, useRef } from "react";
import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
/* 直接引基础件与结果卡（不再经 CanvasNode 目录 barrel）：barrel 会 re-export
 *`CanvasNode`，而 CanvasNode.tsx 又渲染本组件 —— 经 barrel 就成了
 *`CanvasNode → ImageGenerationPanel → index → CanvasNode` 的循环（规范 12.7）。 */
import { Button } from "~/components/ui/button";
import { btnCls } from "./CanvasNode/CanvasNodePrimitives";
import { ResultCard } from "./CanvasNode/ResultCard";
import {
  ImagePanelGenerateActions,
  ImagePanelModelField,
  ImagePanelTypeField,
  ImagePanelWorkflowField,
} from "./ImageGenerationPanelFields";
import {
  ALL_WORKFLOW_TYPES,
  IMAGE_WORKFLOW_TYPES,
  VIDEO_WORKFLOW_TYPES,
  normalizeTaskType,
} from "~/lib/workflow/workflow-types";
import { setActiveTaskId } from "./active-task";
import { useCancelTask } from "./hooks/use-cancel-task";
import { useImageGenerationSelection } from "./hooks/use-image-generation-selection";
import type { ImageGenerationPanelProps } from "./ImageGenerationPanelParts";

export type { ImageGenerationPanelProps };

/* 生成面板：生图 / 生成视频 / 图片资产共用（抽自 CanvasNode 的 image/video 分支）。
 * image/video 顶部渲染 ResultCard；picture 不渲染（结果显示在节点主体上）。
 * 步骤日志不在节点内展示（空间小、逐节点开关无法统一）：生成开始 setActiveTaskId() 交给
 * 底部 GlobalStepLogPanel。
 */

/* 启发式兜底分类：早期导入的旧工作流 taskType 可能为空或误判（把 I2V 混进文生图），
 * 故按 wf.name 关键字补最可能的类型（含中文「图生视频」/「文生视频」，无英文 marker 也能识别）；
 * 推断不出返回空串，由上层 drop。 */
const inferTypeByName = (rawName: string): string => {
  const up = upperToken(rawName);
  /* 类型表声明了名字关键词的模式优先匹配（新增模式只需在类型表加关键词，
   * 不必回来改这串正则）。放在所有硬编码分支之前，保证 ST2I 这类与 I2I
   * 名字相近的模式不被更宽的分支抢先吞掉。 */
  for (const type of ALL_WORKFLOW_TYPES) {
    const keywords = type.capabilities?.nameKeywords;
    if (keywords?.some((kw) => up.includes(kw.toUpperCase()) || rawName.includes(kw))) {
      return type.code;
    }
  }
  // ── VIDEO 类（更具体优先；Chinese"图生视频" 出现在 I2V 之前，
  // 因为中文"图生视频" 后面可能不带"I2V" 字样）
  if (/图生视频|IMG2VIDEO/.test(rawName)) {
    return "I2V";
  }
  if (/文生视频|TXT2VIDEO/.test(rawName)) {
    return "T2V";
  }
  if (/首尾帧视频|FLFVIDEO|FLF2V|FL2V/.test(up)) {
    return "FLF2V";
  }
  if (/视频转视频|V2V/.test(up)) {
    return "V2V";
  }
  if (rawName.includes("图生视频") || up.includes("I2V")) {
    return "I2V";
  }
  if (up.includes("FMF2V")) {
    return "FMF2V";
  }
  if (up.includes("T2V")) {
    return "T2V";
  }
  if (up.includes("S2V")) {
    return "S2V";
  }
  if (up.includes("R2V")) {
    return "R2V";
  }
  if (/VR2V|VRC2V/.test(up)) {
    return "VR2V";
  }
  if (/视频|VIDEO/.test(rawName) || up.includes("VIDEO")) {
    return "T2V";
  } // 中文"视频"或VIDEO兜底
  // ── IMAGE 类
  if (/文生图|T2I|TXT2IMG/.test(rawName) || /T2I|TXT2IMG/.test(up)) {
    return "T2I";
  }
  if (/图生图|局部重绘|I2I|IMG2IMG/.test(rawName) || /I2I|IMG2IMG/.test(up)) {
    return "I2I";
  }
  if (up.includes("INPAINT")) {
    return "Inpaint";
  }
  if (up.includes("OUTPAINT")) {
    return "Outpaint";
  }
  if (up.includes("UPSCAL")) {
    return "Upscale";
  }
  if (up.includes("C2I")) {
    return "C2I";
  }
  if (up.includes("IMAGE")) {
    return "T2I";
  } // 兜底归 T2I
  return "";
};
/* name 推断优先于 DB。
 * 此前，老的 inferWorkflowTypeFromGraph 把 WanVideoSampler+LoadImage
 * 误判为 T2I 落库；name 现在能正确识别为 I2V，必须以 name 为准避免泄漏。 */
const effectiveTaskType = (w: {
  id?: string | null;
  name?: string | null;
  taskType?: string | null;
}): string => {
  const fromName = inferTypeByName(w.name ?? "");
  if (fromName) {
    return fromName;
  }
  const fromDb = normalizeTaskType(w.taskType ?? "");
  if (fromDb) {
    return fromDb;
  }
  return inferTypeByName(w.id ?? "");
};

/** 稳定的空工作流桶：避免 `?? []` 每次渲染造出新数组、击穿下游 useMemo。 */
const EMPTY_WORKFLOWS: Array<{
  id: string;
  modelTags?: Array<string>;
  name: string;
  sourcePath?: string | null;
  taskType?: string | null;
}> = [];

type WfList = ImageGenerationPanelProps["wfList"];

function buildWorkflowTypeIndex(wfList: WfList): Map<string, Array<WfList[number]>> {
  const index = new Map<string, Array<WfList[number]>>();
  for (const workflow of wfList) {
    const code = effectiveTaskType(workflow);
    const bucket = index.get(code);
    if (bucket) {
      bucket.push(workflow);
    } else {
      index.set(code, [workflow]);
    }
  }
  return index;
}

function filterWorkflowOptions(
  workflows: Array<WfList[number]>,
  genTag: string,
): Array<WfList[number]> {
  if (genTag === "") {
    return workflows;
  }
  return workflows.filter((workflow) => (workflow.modelTags ?? []).includes(genTag));
}

function filterModelTagOptions(
  modelTagLib: ImageGenerationPanelProps["modelTagLib"],
  workflows: Array<WfList[number]>,
): Array<ImageGenerationPanelProps["modelTagLib"][number]> {
  const available = new Set<string>();
  for (const workflow of workflows) {
    for (const tag of workflow.modelTags ?? []) {
      available.add(tag);
    }
  }
  return modelTagLib.filter((tag) => available.has(tag.name));
}

function shouldShowResultCard(
  kind: ImageGenerationPanelProps["kind"],
  resultPath: ImageGenerationPanelProps["d"]["resultPath"],
): boolean {
  return kind !== "picture" && resultPath !== undefined && resultPath !== "";
}

function hasSelectedWorkflow(workflowId: ImageGenerationPanelProps["d"]["workflowId"]): boolean {
  return workflowId !== undefined && workflowId !== "";
}

export const ImageGenerationPanel = ({
  kind,
  d,
  patch,
  wfList,
  modelTagLib,
  wfIO,
  wfIOLoading,
  wfListLoading = false,
  resetSeededFor,
  setWfModes,
  onGenerate,
  onReplaceResult,
}: ImageGenerationPanelProps) => {
  /* 执行步骤日志迁移到独立 GlobalStepLogPanel。
   * 本组件只负责生成交互；生成开始（d.taskId 就绪）时通过 setActiveTaskId()
   * 把当前任务交给全局面板，由其统一订阅 SSE、展示日志与结构化校验错误。 */

  // 把`patch` 放在 ref 里，好让取消处理器（由异步
  // 回调触发）总能读到最新的值，而不必被重建。
  const patchRef = useRef(patch);
  // oxlint-disable-next-line react/refs -- 渲染期把最新 props 写入 ref，供异步取消回调读取最新值（刻意模式）
  patchRef.current = patch;

  /* stuck-task cancel affordance —— 按钮的
   * 「取消中…」态与失败回滚都在 useCancelTask 里（视图零 IO）。 */
  const { cancelling, cancel: onCancel } = useCancelTask({
    taskId: d.taskId,
    onFailed: (reason) => {
      patchRef.current({ status: "error", error: reason });
    },
  });

  /* 节点拿到 taskId（生成开始）时，设为全局面板活跃
   * 任务，使 GlobalStepLogPanel 自动跟随。ImageGenerationPanel 仅在选中节点时
   * 挂载，而用户点「生成」时必然选中，故 taskId 一旦就绪即可被捕获。 */
  useEffect(() => {
    if (d.taskId !== undefined && d.taskId !== "") {
      setActiveTaskId(d.taskId);
    }
  }, [d.taskId]);

  const isVideo = kind === "video";
  const typeList = isVideo ? VIDEO_WORKFLOW_TYPES : IMAGE_WORKFLOW_TYPES;
  const genTag = d.genModelTag ?? "";
  /* 一次遍历建「类型 → 工作流」索引，替代原先渲染期六次全量扫描：
   * typeOptions 用 filter+some 嵌套 O(类型×工作流)，外加三次按类型 filter、两次
   * 标签 for 循环（#5224 A1）。effectiveTaskType 对同一条 wf 只算一次。 */
  const byType = useMemo(() => buildWorkflowTypeIndex(wfList), [wfList]);
  // Q3=B：列出全部类型，但隐藏无对应工作流的页签
  const typeOptions = useMemo(
    () => typeList.filter((typeOption) => byType.has(typeOption.code)),
    [byType, typeList],
  );
  const typeKnown = typeOptions.some((typeOption) => typeOption.code === d.mode);
  /* 模型 dropdown 列表只受「类型」影响，不受当前
   * 已选 genModelTag 影响 —— 否则选了 z-Anime 后下拉只剩一项。 */
  const typeFilteredWorkflows: Array<(typeof wfList)[number]> =
    byType.get(d.mode) ?? EMPTY_WORKFLOWS;
  // Q2=A：工作流同时按 taskType + 模型标签 严格匹配
  const workflowOptions = useMemo(
    () => filterWorkflowOptions(typeFilteredWorkflows, genTag),
    [genTag, typeFilteredWorkflows],
  );
  /* 模型 dropdown 按当前选中类型过滤 —
   * 源必须是 typeFilteredWorkflows（与 genTag 解耦）。 */
  const modelTagOptions = useMemo(
    () => filterModelTagOptions(modelTagLib, typeFilteredWorkflows),
    [modelTagLib, typeFilteredWorkflows],
  );

  const { selectModelTag, selectType, selectWorkflow } = useImageGenerationSelection({
    byType,
    d,
    genTag,
    patch,
    resetSeededFor,
    setWfModes,
    wfList,
  });

  return (
    <div className="flex flex-col gap-2">
      {/* 生成结果预览（image/video 顶部常驻；picture 由节点主体承载，不重复渲染） */}
      {shouldShowResultCard(kind, d.resultPath) ? (
        <ResultCard
          kind={kind}
          {...(d.resultMediaType === undefined ? {} : { mediaType: d.resultMediaType })}
          {...(d.workflowName === undefined ? {} : { name: d.workflowName })}
          onReplace={onReplaceResult ?? (() => undefined)}
          path={d.resultPath ?? ""}
          status={d.status}
        />
      ) : null}

      {/* 步骤 1：类型（chip 列已改为 dropdown） */}
      <ImagePanelTypeField
        onSelectType={selectType}
        typeKnown={typeKnown}
        typeOptions={typeOptions}
        value={d.mode}
      />

      {typeKnown ? (
        <>
          {/* 步骤 2：模型（按模型标签，与 workflow 筛选同源；空值 = 全部）
 只显示当前 type 下有工作流的模型标签，避免「文生图」下出现
 DaSiwaWan22 这种 video 模型。 */}
          <ImagePanelModelField
            genTag={genTag}
            modelTagOptions={modelTagOptions}
            onSelectModelTag={selectModelTag}
            wfListLoading={wfListLoading}
          />

          {/* 步骤 3：工作流（chip 列已改为 dropdown） */}
          <ImagePanelWorkflowField
            genTag={genTag}
            onSelectWorkflow={selectWorkflow}
            value={d.workflowId ?? ""}
            wfListLoading={wfListLoading}
            workflowOptions={workflowOptions}
          />
        </>
      ) : null}

      {/* 选完工作流：按自定义工作流样式渲染参数 + CTA（Q1=B 必须选工作流）*/}
      {hasSelectedWorkflow(d.workflowId) ? (
        <>
          <DynamicWorkflowForm
            compact
            io={wfIO ?? undefined}
            loading={wfIOLoading}
            onChange={(next) => {
              patch({ workflowInputs: next });
            }}
            onSeedModeChange={(ioKey, mode) => {
              patch({ seedModes: { ...d.seedModes, [ioKey]: mode } });
            }}
            seedModes={d.seedModes}
            showOutputs={false}
            values={d.workflowInputs ?? {}}
            workflowId={d.workflowId}
          />
          <ImagePanelGenerateActions
            cancelling={cancelling}
            onCancel={onCancel}
            onGenerate={onGenerate}
            status={d.status}
            taskId={d.taskId}
          />
          {/* 执行步骤日志不再在此节点内渲染——
           * 节点空间太小，且逐节点开关无法统一。请打开「调试模式」
           * （设置抽屉）+ 底部 GlobalStepLogPanel 查看每节点执行步骤、
           * 结构化校验错误与每条日志的调用来源。 */}
        </>
      ) : (
        <Button
          className={`${btnCls} mx-auto block h-auto w-auto px-6 opacity-40`}
          disabled
          variant="primary-solid"
        >
          请先选择工作流
        </Button>
      )}
    </div>
  );
};
