"use client";

import type { RawMetaEntry } from "./workflow-types";

export const META_KEY = "_meta";

/* 逐字段收敛的 Raw 节点 JSON 形状 ──
 * 服务端返回的 LiteGraph 节点/RawMeta 荷载是无约束 JSON；组件只消费下述
 * 已声明字段，其余一律保持 unknown 接收，不再以 any 逃生。 */
export type RawNodeJson = {
  _meta?: Record<string, unknown> | undefined;
  [key: string]: unknown;
  class_type?: string | undefined;
  flags?: Record<string, unknown> | undefined;
  id?: string | undefined;
  inputs?: Record<string, unknown> | undefined;
  mode?: number | undefined;
  outputs?: Array<unknown> | undefined;
  pos?: [number, number] | undefined;
  properties?: Record<string, unknown> | undefined;
  type?: string | undefined;
  widgets_values?: Array<unknown> | undefined;
};

export type RawNodeView = {
  entry: RawNodeJson | null;
  pos: [number, number] | null;
  /** 与 `RawMetaEntry` 同源（同一份节点元数据，可选字段在原件里可能缺失）。 */
  raw?: RawMetaEntry | undefined;
  rawNode?: RawNodeJson | null | undefined;
};

/**
 * 从「运行视图」快照组装可展示的节点 JSON（view 页签正文来源）：优先原样透出完整 `rawNode`，否则
 * 按 entry / raw 里确实存在的字段收进新对象（mode / widgets_values / outputs / flags / properties
 * 仅非空时收），最后补 pos；全空返回 null（调用方退回 saved 页签降级文案）。纯派生（§17.1）。
 */
export function buildViewJson(nodeView: RawNodeView | null): RawNodeJson | null {
  if (!nodeView) {
    return null;
  }
  if (nodeView.rawNode && typeof nodeView.rawNode === "object") {
    return nodeView.rawNode;
  }
  const out: RawNodeJson = {};
  const e = nodeView.entry;
  const r = nodeView.raw;
  if (e && typeof e.class_type === "string") {
    out.class_type = e.class_type;
  }
  if (e && typeof e === "object" && "inputs" in e && e.inputs && typeof e.inputs === "object") {
    out.inputs = e.inputs;
  }
  if (e?.[META_KEY] && Object.keys(e[META_KEY]).length) {
    out[META_KEY] = e[META_KEY];
  }
  if (r) {
    if (r.mode !== 0) {
      out.mode = r.mode;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (r.widgets_values?.length) {
      out.widgets_values = r.widgets_values;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (r.outputs?.length) {
      out.outputs = r.outputs;
    }
    const flagKeys = Object.keys(r.flags ?? {});
    if (flagKeys.length) {
      out.flags = r.flags;
    }
    const propKeys = Object.keys(r.properties ?? {});
    if (propKeys.length) {
      out.properties = r.properties;
    }
  }
  if (nodeView.pos) {
    out.pos = nodeView.pos;
  }
  return Object.keys(out).length ? out : null;
}
