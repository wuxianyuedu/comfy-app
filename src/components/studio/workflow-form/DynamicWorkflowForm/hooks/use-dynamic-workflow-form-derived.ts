"use client";

// DynamicWorkflowForm 的派生视图数据：按模式可见性过滤、耦合分组、端口行与
// 参数行切分。视图层只消费原 controller，这里只做纯派生、不持有状态与 IO。

import { useMemo } from "react";

import {
  filterVisibleInMode,
  inferGroups,
  splitWorkflowIO,
} from "~/components/studio/workflow/workflow-io.ts";
import { isNumericWidget, type DynamicWorkflowFormProps } from "../dynamic-workflow-form-config";

export function useDynamicWorkflowFormDerived(props: DynamicWorkflowFormProps) {
  const { io, onReorder, mode } = props;

  /* IO-edit 作者态（含 rowTrailing）：数值参数也必须渲染成完整参数行，
   *  否则必填 / 👁 / 行尾徽标永远不渲染（seed 曾因此被挤没）；
   *  无这些回调的运行期只读表单（CreatePanel / 画布节点）仍走紧凑端口行 + SeedMode。 */
  const isAuthoringEdit = !!(
    props.onRequiredChange ??
    props.onLabelChange ??
    props.onVisibilityChange ??
    props.rowTrailing ??
    onReorder
  );

  const { wireInputs, widgetInputs, outputs } = useMemo(() => splitWorkflowIO(io), [io]);

  /* 多模式：只做展示层过滤，隐藏参数仍在 values 里（调用方已用
   *  defaultInputValues(io, mode) 播种），提交给 ComfyUI 的 payload 不会缺字段。
   *  `showHiddenInMode`（IO 编辑预览）不过滤：隐藏行置灰，作者靠行内 👁 恢复显示。 */
  const visibilityFilterMode = props.showHiddenInMode === true ? null : mode;
  const shownWireInputs = useMemo(
    () => filterVisibleInMode(wireInputs, visibilityFilterMode),
    [wireInputs, visibilityFilterMode],
  );
  const shownWidgetInputs = useMemo(
    () => filterVisibleInMode(widgetInputs, visibilityFilterMode),
    [widgetInputs, visibilityFilterMode],
  );
  const shownOutputs = useMemo(
    () => filterVisibleInMode(outputs, visibilityFilterMode),
    [outputs, visibilityFilterMode],
  );
  const inputs = useMemo(
    () => [...shownWireInputs, ...shownWidgetInputs],
    [shownWireInputs, shownWidgetInputs],
  );

  /* 耦合的 widget 组（尺寸 = 宽 + 高；视频 = 时长 +
   * 比例 + 画质）会被挡在通用逐 widget 行之外，
   * 改由 `GroupedControls` 渲染 —— 一个下拉在 分别填写 与
   * 友好预设范式之间切换。`groupedKeys` 是
   * 各组消费的 ioKey 集合。 */
  const groups = useMemo(() => inferGroups(shownWidgetInputs), [shownWidgetInputs]);
  const { groupedKeys } = groups;

  /* 组合块的整体拖拽键：以当前展示序（shownWidgetInputs 已按 displayOrder 排好）
   *  为准，锚点取第一项。视图层用它给 GroupedControls 包 draggable + ⋮⋮，
   *  并把整组 key 随 onReorder 上抛 —— 不能只挪一个代表键。 */
  const groupedDragKeys = useMemo(
    () => shownWidgetInputs.filter((widget) => groupedKeys.has(widget.ioKey)).map((w) => w.ioKey),
    [shownWidgetInputs, groupedKeys],
  );
  const groupAnchorKey = groupedDragKeys[0] ?? null;

  /* 端口行 = 连线输入 + 数值 widget（seed/steps/cfg），共用可连接的单行布局；
   *  已分组的针脚排除在外，避免与 GroupedControls 重复渲染。
   *  IO 编辑作者态下数值 widget 改由 widgetSectionEntries 渲染成完整参数行，否则必填 / 👁 无从编辑。 */
  const portEntries = useMemo(
    () => [
      ...shownWireInputs,
      ...shownWidgetInputs.filter(
        (widgetInput) =>
          isNumericWidget(widgetInput) && !groupedKeys.has(widgetInput.ioKey) && !isAuthoringEdit,
      ),
    ],
    [shownWireInputs, shownWidgetInputs, groupedKeys, isAuthoringEdit],
  );

  const widgetSectionEntries = useMemo(
    () =>
      shownWidgetInputs.filter(
        (widgetInput) =>
          !groupedKeys.has(widgetInput.ioKey) && (isAuthoringEdit || !isNumericWidget(widgetInput)),
      ),
    [shownWidgetInputs, groupedKeys, isAuthoringEdit],
  );

  return {
    groupAnchorKey,
    groupedDragKeys,
    groups,
    inputs,
    portEntries,
    shownOutputs,
    shownWidgetInputs,
    shownWireInputs,
    widgetSectionEntries,
  };
}
