"use client";

// 画布节点预览的状态与派生编排（从 WorkflowCanvasNodePreview 拆出）：
// 视图模式、输入值播种、IO 拆分、缺参提示、seed 模式、运行器、日志视图、
// 选中态与映射编排都收在这里，组件只负责把返回值摆成三块界面。

import { useCallback, useMemo, useState } from "react";

import { resolveWorkflowMode } from "~/lib/workflow/workflow-types";
import {
  getMissingRequiredInputs,
  inferGroups,
  resolveEntrySeedMode,
  splitWorkflowIO,
  type WorkflowIOMap,
} from "../../workflow/workflow-io";

import { useCanvasSelection } from "./use-canvas-selection";
import { useDefaultValueSeeding } from "./use-default-value-seeding";
import { useGenerationRunner } from "./use-generation-runner";
import { useRunLogView } from "./use-run-log-view";
import { useWorkflowCanvasNodePreviewMapping } from "./use-workflow-canvas-node-preview-mapping";

export function useWorkflowCanvasNodePreview({
  defaultMode,
  modes,
  onPatchParamMap,
  paramMap,
  taskType,
  usable,
  viewModeProp,
  workflowId,
  workflowIO,
  workflowName,
}: {
  defaultMode?: string | undefined;
  modes?: Array<string> | undefined;
  onPatchParamMap?: ((next: Record<string, unknown>) => void | Promise<void>) | undefined;
  paramMap?: Record<string, unknown> | undefined;
  taskType: string;
  usable: boolean;
  viewModeProp?: "edit" | "use" | undefined;
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
  workflowName: string;
}) {
  /* 视图模式归一：未指定按 "edit"（首个页签，见 Props 注释）。 */
  const viewMode = viewModeProp ?? "edit";
  /* 素材上传的可见出口：ComfyUI 未运行 / 正在启动 / 启动超时都落在这里。
   * 上传位自身没有错误区，只记 console 用户看不到任何原因。 */
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  /* 画布选中态（左列卡片 / 右列输出口，互斥；回调引用稳定）。 */
  const {
    selectOutput: handleSelectOutput,
    selectParam: handleSelectParam,
    selectedOutputId,
    selectedParamId,
  } = useCanvasSelection();
  /* 调试用的部分执行目标（comfy-cli `--output-node-ids`）：勾选的输出
   *  节点（cli 展开后 id）。空 = 整图执行，与旧行为一致。 */
  const [debugOutputIds, setDebugOutputIds] = useState<Array<string>>([]);

  /* 生效模式与节点上的模式 chip 同一口径（defaultMode → modes[0] → taskType）——
   * 卡片列、宿主表单、seed 模式、必填判定全都按它解析，不会再出现「chip 显示着
   * 单图生视频、卡片却说需要先选模式」这类自相矛盾。 */
  const effectiveMode = useMemo(
    () => resolveWorkflowMode({ modes, defaultMode, taskType }),
    [modes, defaultMode, taskType],
  );

  /* 输入值状态 + 模式默认值播种（见 use-default-value-seeding）。 */
  const { values, setValues } = useDefaultValueSeeding({
    workflowId,
    workflowIO,
    effectiveMode,
  });

  /* 与画布 WorkflowNode 同源的双行结构：inputs 由 DynamicWorkflowForm(compact)
   * 渲染（库内无 React Flow 上下文，不带端点），outputs 单独成段在表单之后。
   * 拆一次按 workflowIO 记忆，供卡片派生 / 缺参标签 / 组合控件判定共用。 */
  const { inputs, outputs, widgetInputs } = useMemo(
    () => splitWorkflowIO(workflowIO),
    [workflowIO],
  );

  const missing = useMemo(
    () => (workflowIO ? getMissingRequiredInputs(workflowIO, values, effectiveMode) : []),
    [workflowIO, values, effectiveMode],
  );
  /* 缺参提示人性化：ioKey（76::widget::text）→ 展示标签（pos text 等）。 */
  const missingLabels = useMemo(
    () =>
      missing.map((ioKey) => {
        const entry = workflowIO?.[ioKey];
        if (!entry) {
          return ioKey;
        }
        const fromInputs = inputs.find((input) => input.ioKey === ioKey);
        return fromInputs?.label ?? fromInputs?.name ?? ioKey;
      }),
    [missing, inputs, workflowIO],
  );

  /* seed 类参数的「控件后行为」：按生效模式解析（模式覆盖优先，回退条目全局）。
   *  没有模式时与旧行为一致，只读条目全局 seedMode。 */
  const seedModes = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [ioKey, entry] of Object.entries(workflowIO ?? {})) {
      const resolved = resolveEntrySeedMode(entry, effectiveMode);
      if (resolved !== undefined && resolved !== "") {
        map[ioKey] = resolved;
      }
    }
    return map;
  }, [workflowIO, effectiveMode]);

  /* 组合控件（宽/高、比例/像素/倍数、时长/画质/比例）把这些端口收进同一块控件，
   *  表单里因此**没有独立的一行**（窄版的组合控件仍把这几个端口摆成逐行参数，
   *  各带自己的端点）。对外参数卡片据此不再重复列这些端口 —— 那块控件本身就是
   *  它们的入口。判定与表单同一份（`inferGroups`），不另算一遍避免漂移。 */
  const groupedKeys = useMemo(() => inferGroups(widgetInputs).groupedKeys, [widgetInputs]);

  /* 生成运行器。`enabled` 是除「已在运行」外的可运行条件；载荷（含生效映射）
   * 由下面的 run() 在点击时组装 —— 生效映射持有在 wiring 里，倒灌进运行器
   * 会与 useParamWiring 的回调依赖互相成环。 */
  const { phase, running, canRun, results, startRun, clearFailure } = useGenerationRunner({
    workflowId,
    enabled: usable && missing.length === 0 && viewMode === "use",
  });

  /* 失败态只保留到用户采取行动前：改输入值或改落点都算「采取了行动」。 */
  const setValuesAndClearFailure = useCallback(
    (
      next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
    ) => {
      clearFailure();
      setValues(next);
    },
    [clearFailure, setValues],
  );

  /* 本页签独立的「执行日志」入口：按钮带 canvas-node 来源过滤，弹窗同理。 */
  const logView = useRunLogView(workflowId, "canvas-node");

  const pct = phase.kind === "running" ? phase.pct : 0;
  const nodeLabel =
    phase.kind === "running" && phase.node?.label !== undefined && phase.node.label !== ""
      ? phase.node.label
      : null;

  /* 对外参数 / 输出卡片、连线与尺寸来源编排（见 use-workflow-canvas-node-preview-mapping）。 */
  const mapping = useWorkflowCanvasNodePreviewMapping({
    clearFailure,
    effectiveMode,
    groupedKeys,
    onPatchParamMap,
    paramMap,
    workflowIO,
  });

  /** 提交到本机生成并等待落定（相位与 SSE 订阅在 use-generation-runner）。 */
  function run() {
    if (!canRun) {
      return;
    }
    startRun({
      workflowId,
      workflowName,
      taskType,
      workflowIO,
      effectiveMode,
      values,
      effectiveParamMap: mapping.effectiveParamMap,
      seedModes,
      /* 调试：勾了输出就只跑这些分支（comfy-cli --output-node-ids）。 */
      ...(debugOutputIds.length > 0 ? { outputNodeIds: debugOutputIds } : {}),
    });
  }

  return {
    ...mapping,
    canRun,
    debugOutputIds,
    effectiveMode,
    handleSelectOutput,
    handleSelectParam,
    inputs,
    logView,
    missingLabels,
    nodeLabel,
    outputs,
    pct,
    phase,
    results,
    run,
    running,
    seedModes,
    selectedOutputId,
    selectedParamId,
    setDebugOutputIds,
    setUploadNotice,
    setValuesAndClearFailure,
    uploadNotice,
    values,
    viewMode,
  };
}
