"use client";

/* 工作流库「画布节点」预览左侧的对外参数卡片列：每个对外参数一张卡片（视觉本体
 * 复用 workflow-editor/WorkflowParamCard）。一个口一颗圆点，尺寸卡每个形态一行
 * 一颗点。卡片可连线（ISSUE #355）：拖圆点到宿主某一行即改落点，卡片头 ↺ 撤销。
 * 端点由消费方注入 `<Handle>`（ISSUE #529），「能不能连」由画布判，卡片列不碰
 * React Flow。卡片说「由哪些端口组成」，表单行说「填什么值」，不重复表达。 */

import { SIZE_SUB_IDS } from "~/lib/workflow/workflow-param-mapping";
import { useMemo } from "react";
import {
  CARD_WIDTH,
  ParamCardSlot,
  type WorkflowParamCardColumnProps,
} from "./WorkflowParamCardColumnCards";

export type { WorkflowParamCardColumnProps };

export const WorkflowParamCardColumn = (props: WorkflowParamCardColumnProps) => {
  const { entries, canWire = false } = props;
  /* 尺寸卡只画一次：六子口聚成一张卡（每行一形态），原实现把
   * `entries.filter(...)` 放进 `entries.map()` 的循环里，每个尺寸子口都全量重扫
   * 一遍（#5224 A2，典型 O(n²)）。这里在循环外算一次。 */
  const sizeForms = useMemo(
    () => entries.filter((item) => SIZE_SUB_IDS.includes(item.cls)),
    [entries],
  );

  if (entries.length === 0) {
    return null;
  }

  return (
    <aside
      aria-label="对外参数"
      className="flex shrink-0 flex-col gap-2 self-start"
      data-testid="workflow-param-card-column"
      style={{ width: CARD_WIDTH }}
    >
      <p className="text-ink-faint text-2xs px-0.5 font-medium">
        {canWire ? "对外参数 · 拖圆点改落点" : "对外参数"}
      </p>
      {entries.map((entry) => (
        <ParamCardSlot key={entry.id} {...props} entry={entry} sizeForms={sizeForms} />
      ))}
    </aside>
  );
};
