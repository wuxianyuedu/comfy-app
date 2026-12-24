"use client";

// DynamicWorkflowForm 的全部业务逻辑：IO 切分与分组、行拖拽手势、图片上传、
// 值写入。视图层只消费这里返回的 controller，不持有任何业务规则。

import type { FilePicker } from "~/components/ui/file-picker";
import type { ComponentProps } from "react";

import type {
  EnrichedWidget,
  inferGroups,
  WorkflowIOEntry,
} from "~/components/studio/workflow/workflow-io.ts";
import type { DynamicWorkflowFormProps } from "../dynamic-workflow-form-config";
import type { WorkflowIODropPosition } from "~/components/studio/workflow/workflow-types.ts";
import { useDynamicWorkflowDrag } from "./use-dynamic-workflow-drag";
import type { RowDragHandlers } from "./use-dynamic-workflow-drag";
import { useDynamicWorkflowFormDerived } from "./use-dynamic-workflow-form-derived";
import { useDynamicWorkflowUpload } from "./use-dynamic-workflow-upload";

export type { RowDragHandlers } from "./use-dynamic-workflow-drag";

export type DynamicWorkflowFormController = {
  /** 端口行被拿起时回传本 controller —— 端口行自身不持有拖拽状态。 */
  beginPortDrag: (ioKey: string) => void;
  dismissUploadError: () => void;
  draggingKey: string | null;
  /** 未开启重排（调用方未传 onReorder）时为 null。 */
  dragHandlers: RowDragHandlers | null;
  dragOverKey: string | null;
  /** 指示线画在 `dragOverKey` 那一行的上缘还是下缘 —— 与 reorderIO 收到的
   *  `position` 同源，指示线永远画在实际插入位置。 */
  dropPosition: WorkflowIODropPosition;
  endDrag: () => void;
  /** 隐藏图片选择 input 的 props（渲染成 `<FilePicker {...fileInputProps} />`，#3692）。 */
  fileInputProps: ComponentProps<typeof FilePicker>;
  /** `groupedDragKeys` 的第一项：组合块参与拖拽 / 接收落点时用的锚点 ioKey。 */
  groupAnchorKey: string | null;
  /** 组合参数（尺寸 / 视频）在视觉上只是一块，底下压着多个 ioKey。拖动这块时
   *  把它们当作一个整体搬移，顺序 = 当前 displayOrder（`widgetInputs` 已排好）。 */
  groupedDragKeys: Array<string>;
  groups: ReturnType<typeof inferGroups>;
  /** 全量输入（wire + widget），按 displayOrder 稳定排序。 */
  inputs: Array<EnrichedWidget>;
  /** 没有任何输入/输出端点 —— 视图据此渲染空态提示。 */
  isEmpty: boolean;
  /** 用户刚选过这张图时的本地预览地址（data URL）；没有则 undefined，
   *  由控件回退到按值算出的 ComfyUI 代理地址。让「选完就能看到」不依赖 ComfyUI。 */
  localPreviewUrl: (ioKey: string) => string | undefined;
  /** 整表写入口：GroupedControls 这类批量写入的组件直接用它，`set` 是它的
   *  单键快捷方式。 */
  onChange: (next: Record<string, unknown>) => void;
  outputs: Array<WorkflowIOEntry & { ioKey: string }>;
  pickFile: (ioKey: string) => void;
  /** 端口行：wire inputs + 数值 widget（已分组的 pin 除外）。 */
  portEntries: Array<EnrichedWidget>;
  /** 上传是异步的（读文件 + 调接口），但 `<input type=file>` 的 onChange 只
   *  要求 void 返回 —— 调用方不需要 await，失败在这里转成 uploadError。 */
  set: (ioKey: string, value: unknown) => void;
  /** 上传失败的可读原因（未运行 / 启动超时…）；下一次选择文件时清空。
   *  视图据此在表单内渲染提示条——上传位本身没有错误区。 */
  uploadError: string | null;
  uploading: boolean;
  uploadTarget: string | null;
  /** 当前值表（keyed by ioKey）—— 调用方持有，这里只读透传。 */
  values: Record<string, unknown>;
  widgetInputs: Array<EnrichedWidget>;
  /** 可编辑参数行：非数值 widget（已分组的 pin 除外）。 */
  widgetSectionEntries: Array<EnrichedWidget>;
  wireInputs: Array<EnrichedWidget>;
};

export function useDynamicWorkflowForm(
  props: DynamicWorkflowFormProps,
): DynamicWorkflowFormController {
  /* 逐字段取出回调：React Compiler 不接受依赖写成 `props.x` 之外的可选链，
   * 也让 deps 表读起来是具体字段而不是整个 props 对象。 */
  const { onUploadError, onUploadProgress } = props;
  const { values, onChange, onReorder } = props;

  /* 派生视图数据、拖拽手势与上传各自成子 hook：行数按职责收口，返回字段
   * 仍是同一个 controller 形状（view 无感）。 */
  const derived = useDynamicWorkflowFormDerived(props);
  const drag = useDynamicWorkflowDrag(onReorder);
  const upload = useDynamicWorkflowUpload({
    values,
    onChange,
    onUploadError,
    onUploadProgress,
  });

  return {
    values,
    onChange,
    inputs: derived.inputs,
    outputs: derived.shownOutputs,
    wireInputs: derived.shownWireInputs,
    widgetInputs: derived.shownWidgetInputs,
    groups: derived.groups,
    portEntries: derived.portEntries,
    widgetSectionEntries: derived.widgetSectionEntries,
    isEmpty: derived.inputs.length === 0 && derived.shownOutputs.length === 0,
    uploading: upload.uploading,
    uploadTarget: upload.uploadTarget,
    fileInputProps: upload.fileInputProps,
    pickFile: upload.pickFile,
    localPreviewUrl: upload.localPreviewUrl,
    uploadError: upload.uploadError,
    dismissUploadError: upload.dismissUploadError,
    set: upload.set,
    dragHandlers: drag.dragHandlers,
    draggingKey: drag.draggingKey,
    dragOverKey: drag.dragOverKey,
    dropPosition: drag.dropPosition,
    groupedDragKeys: derived.groupedDragKeys,
    groupAnchorKey: derived.groupAnchorKey,
    beginPortDrag: drag.beginPortDrag,
    endDrag: drag.endDrag,
  };
}
