"use client";

import { X } from "lucide-react";
// DynamicWorkflowForm 的纯展示视图：只消费 controller 与展示开关，不发请求、
// 不算业务规则，交互一律通过 controller / 回调上抛。

import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { FilePicker } from "~/components/ui/file-picker";

import { WirePortRows } from "~/components/studio/workflow-form/WorkflowFormControls";
import type { EnrichedWidget } from "~/components/studio/workflow/workflow-io";
import type { WorkflowIOReorderHandler } from "./dynamic-workflow-form-config";
import type { DynamicWorkflowFormController } from "./hooks/use-dynamic-workflow-form";
import { SectionHeader } from "./SectionHeader";
import { EmptyStateHint } from "./sections/EmptyStateHint";
import { IoEndpointsSection } from "./sections/IoEndpointsSection";
import { LoadingSkeleton } from "./sections/LoadingSkeleton";
import { DynamicWorkflowFormRow } from "./DynamicWorkflowFormRow";
import { DraggableRow, GroupedBlock, isDropTargetForKey } from "./DynamicWorkflowFormBlocks";
import { SECTION_ACCENT } from "./constants";

type DynamicWorkflowFormViewProps = {
  /** 画布节点版式：更紧凑的间距 + 单列。 */
  compact: boolean;
  controller: DynamicWorkflowFormController;
  disabled: boolean;
  emptyHint?: ReactNode;
  loading: boolean;
  /** 多模式：当前模式码。传入后 renderRow 按该模式解析 required / seedMode
   * （resolveEntryRequired / resolveEntrySeedMode），使行内「必填/可选」与
   * seed 递增递减显示的是该模式的覆盖值。不传 = 按条目全局值（兼容旧场景）。 */
  mode?: string | null | undefined;
  onFocusNode?: ((nodeId: string) => void) | undefined;
  onLabelChange?: ((ioKey: string, label: string) => void) | undefined;
  onReorder?: WorkflowIOReorderHandler | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onSeedModeChange?: ((ioKey: string, mode: string) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  /** 参数名旁的只读徽标（如必填 / 可选标记）；省略不渲染。 */
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  /** 行尾附加的只读徽标（工作流库画布节点用它标出每个参数连到的「对外参数」）。 */
  rowTrailing?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  seedModes?: Record<string, string> | undefined;
  /** 参数行右侧常驻显示来源节点名（见 DynamicWorkflowFormProps.showNodeTitle）。 */
  showNodeTitle: boolean;
  showOutputs: boolean;
  /** IO 编辑态：行内 👁 切换参数在 visibilityMode 模式下的可见性。 */
  visibilityMode?: string | null | undefined;
  workflowId?: string | undefined;
};

function splitGroupedRows(
  widgetInputs: DynamicWorkflowFormController["widgetInputs"],
  widgetSectionEntries: DynamicWorkflowFormController["widgetSectionEntries"],
  groupAnchorKey: string | null,
): {
  afterGroupRows: DynamicWorkflowFormController["widgetSectionEntries"];
  beforeGroupRows: DynamicWorkflowFormController["widgetSectionEntries"];
} {
  const groupAnchorOrder =
    groupAnchorKey === null
      ? undefined
      : widgetInputs.find((entry) => entry.ioKey === groupAnchorKey)?.displayOrder;
  if (groupAnchorOrder === undefined) {
    return { afterGroupRows: [], beforeGroupRows: widgetSectionEntries };
  }
  const beforeGroupRows = widgetSectionEntries.filter(
    (entry) => (entry.displayOrder ?? Number.POSITIVE_INFINITY) < groupAnchorOrder,
  );
  const beforeGroupRowSet = new Set(beforeGroupRows);
  return {
    afterGroupRows: widgetSectionEntries.filter((entry) => !beforeGroupRowSet.has(entry)),
    beforeGroupRows,
  };
}

function hasGroupedControls(groups: DynamicWorkflowFormController["groups"]): boolean {
  return groups.dimension !== null || groups.video !== null;
}

function hasPortEntries(
  portEntries: DynamicWorkflowFormController["portEntries"],
  showOutputs: boolean,
  outputs: DynamicWorkflowFormController["outputs"],
): boolean {
  return portEntries.length > 0 || (showOutputs && outputs.length > 0);
}

const UploadErrorBanner = ({
  dismissUploadError,
  uploadError,
}: {
  dismissUploadError: () => void;
  uploadError: string | null;
}) => {
  if (uploadError === null || uploadError === "") {
    return null;
  }
  return (
    <div className="border-destructive/30 bg-destructive/10 text-destructive text-2xs flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 leading-relaxed">
      <span className="min-w-0 flex-1">上传失败：{uploadError}</span>
      <Button
        aria-label="关闭上传错误提示"
        className="nodrag nopan text-danger-strong hover:text-danger-strong h-auto shrink-0 rounded px-1"
        onClick={dismissUploadError}
        variant="ghost"
      >
        <X aria-hidden className="size-4" data-icon="inline-start" />
      </Button>
    </div>
  );
};

const FormPortSection = ({
  compact,
  controller,
  onReorder,
  onSeedModeChange,
  outputs,
  portEntries,
  rowBadge,
  seedModes,
  showOutputs,
  uploading,
  uploadTarget,
  values,
}: {
  compact: boolean;
  controller: DynamicWorkflowFormController;
  onReorder?: WorkflowIOReorderHandler | undefined;
  onSeedModeChange?: ((ioKey: string, mode: string) => void) | undefined;
  outputs: DynamicWorkflowFormController["outputs"];
  portEntries: DynamicWorkflowFormController["portEntries"];
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  seedModes?: Record<string, string> | undefined;
  showOutputs: boolean;
  uploading: boolean;
  uploadTarget: string | null;
  values: DynamicWorkflowFormController["values"];
}) => {
  if (!hasPortEntries(portEntries, showOutputs, outputs)) {
    return null;
  }
  return compact ? (
    <WirePortRows
      draggingKey={controller.draggingKey}
      dragOverKey={controller.dragOverKey}
      onPortDragEnd={controller.endDrag}
      onPortDragStart={controller.beginPortDrag}
      onReorder={onReorder}
      onSeedModeChange={onSeedModeChange}
      outputs={showOutputs ? outputs : []}
      pickFile={controller.pickFile}
      rowBadge={rowBadge}
      seedModes={seedModes}
      set={controller.set}
      /* 双层守卫：外层已按 showOutputs 过滤 outputs，这里再显式透传，
       * 避免日后重构成别的判断方式时复活 images 行 + 紫圆点。 */
      showOutputs={showOutputs}
      uploading={uploading}
      uploadTarget={uploadTarget}
      values={values}
      wireInputs={portEntries}
    />
  ) : (
    <IoEndpointsSection
      inputs={controller.inputs}
      outputs={outputs}
      showOutputs={showOutputs}
      wireInputs={controller.wireInputs}
    />
  );
};

export const DynamicWorkflowFormView = (props: DynamicWorkflowFormViewProps) => {
  const {
    controller,
    loading,
    disabled,
    compact,
    showOutputs,
    emptyHint,
    workflowId,
    seedModes,
    showNodeTitle,
    onSeedModeChange,
    onFocusNode,
    onLabelChange,
    onRequiredChange,
    visibilityMode,
    onVisibilityChange,
    onReorder,
    mode,
    rowBadge,
    rowTrailing,
  } = props;
  if (loading) {
    return <LoadingSkeleton />;
  }
  if (controller.isEmpty) {
    return <EmptyStateHint emptyHint={emptyHint} />;
  }

  const {
    values,
    inputs,
    outputs,
    widgetInputs,
    groups,
    portEntries,
    widgetSectionEntries,
    uploading,
    uploadTarget,
    uploadError,
    dismissUploadError,
    dragHandlers,
    draggingKey,
    dragOverKey,
    dropPosition,
    groupAnchorKey,
    fileInputProps,
  } = controller;

  /* ioLabel() 需要全量 pin 才能在标签撞名时回退到原始 name。 */
  const allPins = [...inputs, ...outputs];

  const renderRow = (entry: EnrichedWidget, withHandle: boolean) => (
    <DynamicWorkflowFormRow
      allPins={allPins}
      controller={controller}
      entry={entry}
      view={{
        compact,
        disabled,
        mode,
        onFocusNode,
        onLabelChange,
        onRequiredChange,
        onSeedModeChange,
        onVisibilityChange,
        rowBadge,
        rowTrailing,
        seedModes,
        showNodeTitle,
        visibilityMode,
      }}
      withHandle={withHandle}
    />
  );

  /* 参数行的拖拽外壳：普通行与组合参数块共用同一套手柄 / 插入线，不让任何
   * 一段参数「能看不能拖」（ISSUE #4073 复审第 5 条）。 */
  const renderDraggableRow = (entry: EnrichedWidget) => (
    <DraggableRow
      draggingKey={draggingKey}
      dragHandlers={dragHandlers}
      dragOverKey={dragOverKey}
      dropPosition={dropPosition}
      entry={entry}
      key={entry.ioKey}
    >
      {renderRow(entry, true)}
    </DraggableRow>
  );

  /* 组合块在参数序列里的落点：按其锚点键的 displayOrder 把普通行切成前后两段。
   * 没有 displayOrder 的既有工作流（稳定排序保住键序）沿用旧版式 —— 组合块仍在
   * 所有普通行之后，避免一次升级把老工作流的表单顺序整体挪位。 */
  const { afterGroupRows, beforeGroupRows } = splitGroupedRows(
    widgetInputs,
    widgetSectionEntries,
    groupAnchorKey,
  );
  const groupIsDropTarget =
    groupAnchorKey !== null && isDropTargetForKey(dragOverKey, groupAnchorKey, draggingKey);

  /* 组合参数：dimension / video 组用单一下拉切换录入范式，避免 width/height、
   * 时长/画质/比例散落成多个独立框。compact 时整块也可拖 —— 拖的是**整组**
   * ioKey（尺寸块底下压着宽/高或比例/像素/倍数），不是只挪一个代表键。 */
  const groupedBlock = hasGroupedControls(groups) ? (
    <GroupedBlock
      compact={compact}
      controller={controller}
      disabled={disabled}
      groupIsDropTarget={groupIsDropTarget}
      mode={mode}
      onRequiredChange={onRequiredChange}
      onVisibilityChange={onVisibilityChange}
      rowBadge={rowBadge}
      visibilityMode={visibilityMode}
      workflowId={workflowId}
    />
  ) : null;

  return (
    <div className={compact ? "" : "flex-col gap-3"}>
      <FilePicker {...fileInputProps} />

      {/* 上传失败的可读出口：ComfyUI 未运行 / 启动超时 / 素材不合规时给出原因，
 用户才知道该重试还是该去设置页启动（ISSUE #345）。 */}
      <UploadErrorBanner dismissUploadError={dismissUploadError} uploadError={uploadError} />

      {/* 可编辑参数（compact）：排在端口行之前，让所有输入行都压在输出之上。
       * 画布节点上去掉段头，避免引入节点稿之外的视觉噪音。
       * 组合参数块按锚点的 displayOrder 夹在前后两段普通行之间 —— 拖动后的
       * 新顺序才看得见（ISSUE #4073 复审第 4 / 5 条）。 */}
      {compact && beforeGroupRows.length > 0 && (
        <div className="">{beforeGroupRows.map(renderDraggableRow)}</div>
      )}
      {compact && groupedBlock}
      {compact && afterGroupRows.length > 0 && (
        <div className="">{afterGroupRows.map(renderDraggableRow)}</div>
      )}
      {/* 宽版表单（CreatePanel）不走拖拽：组合块保持在端口行之前的原有位置。 */}
      {!compact && groupedBlock}

      {/* I/O 端点：wire inputs（必须连线）+ outputs（供外部连线）。 */}
      <FormPortSection
        compact={compact}
        controller={controller}
        onReorder={onReorder}
        onSeedModeChange={onSeedModeChange}
        outputs={outputs}
        portEntries={portEntries}
        rowBadge={rowBadge}
        seedModes={seedModes}
        showOutputs={showOutputs}
        uploading={uploading}
        uploadTarget={uploadTarget}
        values={values}
      />

      {/* 可编辑参数（非 compact）：带段头的双段版本，给 CreatePanel 与
       * IO-edit 预览面板用。 */}
      {!compact && widgetSectionEntries.length > 0 && (
        <>
          <SectionHeader
            accent={SECTION_ACCENT}
            count={widgetSectionEntries.length}
            label="可编辑参数"
          />
          {widgetSectionEntries.map((entry) => renderRow(entry, false))}
        </>
      )}
    </div>
  );
};
