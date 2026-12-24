"use client";

/**
 * WorkflowCanvasNodePreview — 工作流库「画布样式预览」：单节点静态环境就地运行（SSE
 * 进度/结果图/错误内联），对外参数落点映射可编辑（三列画布见 WorkflowLibraryCanvas）。
 * 容器组件（§17.2 ④），状态与编排收在 hooks/：use-workflow-canvas-node-preview 等。
 */

import { useRef } from "react";

import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io.ts";
import { useWorkflowCanvasNodePreview } from "./hooks/use-workflow-canvas-node-preview";
import { LibraryHostCard } from "./LibraryHostCard";
import { ParamOwnerTag } from "./ParamOwnerTag";
import { WorkflowLibraryCanvas } from "./WorkflowLibraryCanvas";
import { WorkflowPreviewRunFeedback } from "./WorkflowPreviewRunFeedback";
import { WorkflowPreviewUsePanel } from "./WorkflowPreviewUsePanel";
import { WorkflowRunLogModal } from "./WorkflowRunLogModal";

type Props = {
  defaultMode?: string;
  /** 多模式工作流：生效模式按它解析（切换收拢在画布面板左上角的模式行）。 */
  modes?: Array<string>;
  /** 对外参数落点的持久化回调（库里拖圆点改落点，写回
   *  `paramMap.source.mode:<模式>`）。不传时卡片列只呈现当前落点、不可拖。 */
  onPatchParamMap?: (next: Record<string, unknown>) => void | Promise<void>;
  /** seed 类参数「控件后行为」的持久化回调（与 IO 编辑一致）。 */
  onSeedModeChange?: (ioKey: string, mode: string) => void;
  /** 模板 paramMap（含 `source.mode:<模式>` 的对外参数落点）。 */
  paramMap?: Record<string, unknown>;
  taskType: string;
  usable: boolean;
  /** 视图模式（受控，顶层页签持有）：
   *  "edit" = 编辑对外参数（参数连线画布，禁止执行生成）
   *  "use"  = 实际使用（简化视图，可生成、可看结果）
   *  缺省按 "edit"（首个页签；测试等只读消费方无需关心视图模式）。 */
  viewMode?: "edit" | "use";
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
  workflowName: string;
};

export const WorkflowCanvasNodePreview = ({
  workflowId,
  workflowName,
  taskType,
  workflowIO,
  paramMap,
  usable,
  modes,
  defaultMode,
  onSeedModeChange,
  onPatchParamMap,
  viewMode: viewModeProp,
}: Props) => {
  const {
    canRun,
    contractEntries,
    contractStatusById,
    debugOutputIds,
    effectiveMode,
    handleSelectOutput,
    handleSelectParam,
    inputs,
    logView,
    missingLabels,
    nodeLabel,
    notice,
    onConnect,
    onConnectOutput,
    onDeleteWire,
    onResetOutput,
    onResetParam,
    onSizeFromReferenceChange,
    outputCards,
    outputs,
    paramCards,
    paramEntries,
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
    sizeFromReference,
    uploadNotice,
    values,
    viewMode,
  } = useWorkflowCanvasNodePreview({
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
  });

  /* 宿主卡片此刻真的画得出来的端口（ioKey）：右侧候选圆点按它收窄，否则拖过去
   * 只会被落点解析拒绝。行集合随模式/折叠/IO 富化变化，故渲染后从 DOM 现收。 */
  const hostRef = useRef<HTMLDivElement | null>(null);

  const renderEditPanel = () => {
    const hasWiring = effectiveMode !== null && onPatchParamMap !== undefined;
    return (
      <>
        {/* ── edit 模式：参数连线画布（三列 React Flow） ── */}
        {effectiveMode === null && onPatchParamMap !== undefined && (
          /* 未配置模式的提示：落点必须归属一个模式，没有
           *  模式时两列无处归属、连线被拒 —— 现在连两列都不渲染，只留这句可操作
           *  的出口（过去两列空摆着、拖线没反应）。只读消费方（无 onPatchParamMap）
           *  不提示，但仍按 hasMode 收窄两列。 */
          <p className="bg-warning/10 text-warning-strong text-2xs w-full rounded-lg px-3 py-2">
            这条工作流还没有配置模式，对外输入 / 输出暂不显示（落点必须归属一个模式）。
            到工作流编辑器顶栏「编辑 IO」配置模式集合后，回这里就能看到两列并拖卡片圆点连线。
          </p>
        )}
        {notice !== null && (
          <p className="bg-warning/10 text-warning-strong text-2xs w-full rounded-lg px-3 py-2">
            {notice}
          </p>
        )}
        <WorkflowLibraryCanvas
          canWire={hasWiring}
          contractEntries={contractEntries}
          /* 闸门（`isValidConnection`）按它判类型 —— 必须与卡片列**同一份**
                 契约（含作者自定义的口），否则自定义口的圆点拖到宿主行上会被判成
                 「这一行不收这个口子」，而卡片列明明画着它。 */
          contractStatusById={contractStatusById}
          entries={paramEntries}
          /* 未配置模式：两列无处归属、不能连线，连空壳都不显示。
           * 只读消费方同样收窄 —— 空壳对只读的人也是误导。 */
          hideSideColumns={effectiveMode === null}
          host={
            <LibraryHostCard
              form={
                <DynamicWorkflowForm
                  compact
                  disabled
                  io={workflowIO ?? undefined}
                  mode={effectiveMode}
                  onChange={setValuesAndClearFailure}
                  onSeedModeChange={onSeedModeChange}
                  onUploadError={setUploadNotice}
                  onUploadProgress={setUploadNotice}
                  rowTrailing={(entry) => (
                    <ParamOwnerTag label={paramCards.ownersByPin[entry.ioKey]} />
                  )}
                  seedModes={seedModes}
                  showOutputs={false}
                  values={values}
                  workflowId={workflowId}
                />
              }
              hostRef={hostRef}
              inputs={inputs}
              outputs={outputs}
              workflowName={workflowName}
            />
          }
          io={workflowIO}
          onConnect={hasWiring ? onConnect : undefined}
          onConnectOutput={hasWiring ? onConnectOutput : undefined}
          onDeleteWire={hasWiring ? onDeleteWire : undefined}
          onResetOutput={onResetOutput}
          onResetParam={onResetParam}
          onSelectOutput={handleSelectOutput}
          onSelectParam={handleSelectParam}
          onSizeFromReferenceChange={onSizeFromReferenceChange}
          outputCards={outputCards}
          paramCards={paramCards}
          selectedEntryId={selectedParamId}
          selectedOutputId={selectedOutputId}
          sizeFromReference={sizeFromReference}
        />
      </>
    );
  };

  return (
    <div
      className={`flex h-full min-h-0 w-full flex-col items-center gap-3 ${
        /* use 模式的产出（表单 + 进度 + 结果图 + 提示）比可视区高是常态，
           而它所在的父级是 `overflow-y-hidden`（edit 模式的画布靠它兜住
           React Flow 的撑高）—— 纵向滚动只能由本层自己出，否则结果图下半
           截被裁掉且滚不到（用户实测：「产出内容看不全」）。 */
        viewMode === "use" ? "custom-scrollbar overflow-y-auto" : ""
      }`}
    >
      {viewMode === "edit" && renderEditPanel()}
      {/* ── use 模式：简化视图（表单 + 生成按钮 + 日志入口 + 模式切换） ── */}
      {viewMode === "use" && (
        <WorkflowPreviewUsePanel
          canRun={canRun}
          debugOutputIds={debugOutputIds}
          effectiveMode={effectiveMode}
          logViewTaskId={logView.viewTaskId}
          missingLabels={missingLabels}
          onDebugOutputIdsChange={setDebugOutputIds}
          onOpenLog={logView.openLog}
          onSeedModeChange={onSeedModeChange}
          onUploadNotice={setUploadNotice}
          onValuesChange={setValuesAndClearFailure}
          pct={pct}
          run={run}
          running={running}
          seedModes={seedModes}
          values={values}
          workflowId={workflowId}
          workflowIO={workflowIO}
          workflowName={workflowName}
        />
      )}

      {/* ── 运行的内联反馈（进度 / 结果 / 失败原因 / 上传与缺参提示） ── */}
      <WorkflowPreviewRunFeedback
        missingLabels={missingLabels}
        nodeLabel={nodeLabel}
        onDismissUploadNotice={() => {
          setUploadNotice(null);
        }}
        pct={pct}
        phase={phase}
        results={results}
        running={running}
        uploadNotice={uploadNotice}
        viewMode={viewMode}
        workflowName={workflowName}
      />
      <WorkflowRunLogModal
        onClose={logView.closeLog}
        onViewTaskIdChange={logView.setViewTaskId}
        open={logView.open}
        source="canvas-node"
        viewTaskId={logView.viewTaskId}
        workflowId={workflowId}
      />
    </div>
  );
};
