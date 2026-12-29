/* ── 形状契约 + 子图定义解析（`raw-overrides` 的拆分件）──
 *
 * 本份装「外部输入边界」那一层：JSON 宽松视图、节点 / 子图身份的 zod 形状、
 * 覆盖项与节点的类型，以及子图定义（`definitions.subgraphs`）的查表。
 *
 * 为什么单独立一份：入口的 `applyRawOverrides` 要按宿主链下钻子图，子图同步那
 * 一份又要认同一个定义表 —— 两边都从这里取，叶子只在最底层，谁都不用回头引用
 * 谁（§12.7 只认 AST 里有没有 import 边，`import type` 也算）。
 */

import { z } from "zod";

import { isRecord } from "~/lib/is-record";

/** 任意 JSON 对象的宽松视图（外部输入的中间层窄化用）。 */
export type JsonRecord = Record<string, unknown>;

/* ── 形状契约（外部输入边界，规范 §5.5）────────────────────────────────
 * 本模块只对「**身份字段**」做硬约束 —— 节点 / 子图定义要能被查表找到，靠的
 * 就是 `id`。其余字段（`inputs` / `widgets_values` / `nodes` / `links`）刻意
 * 保持宽松：它们是**用户可扩展且各版本漂移**的结构，把 schema 收紧会让「一个
 * 字段形态不认识」升级成「整条覆盖项静默不生效」—— 那正是 ISSUE #349 反复
 * 修的那类症状（改了参数没反应，且没有任何报错）。所以这里用「校验身份 +
 * 逐字段容错读取」，而不是「整条结构一次校验通过才认」。 */
export const UiNodeIdentitySchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
});
const SubgraphIdentitySchema = z.looseObject({ id: z.string() });

/** 前端下发的工作流覆盖项（nodeId / name / value）。 */
export type RawWorkflowOverride = {
  name: string;
  nodeId: string;
  value?: unknown;
};

/**
 * Raw UI-format（LiteGraph）节点输入槽的最小结构视图 —— 字段随节点类型
 * 漂移，只取本模块读写（`name` / `widget`）的部分，其余原样保留。
 */
export type RawUiNodeInput = {
  /** 该槽是否由连线喂入（非空 = 值来自上游节点，widget 里存的只是旧值）。 */
  link?: unknown;
  name?: unknown;
  /** 部分序列化形态把控件值直接挂在输入槽上。 */
  value?: unknown;
  widget?: unknown;
};

/**
 * Raw UI-format（LiteGraph）节点的最小结构视图 —— 只取注入
 * `widgets_values` 所需的字段（`id` / `inputs` / `widgets_values`）；
 * `type` 用于判断该节点是否为子图 wrapper（`class_type` 为子图 UUID）。
 */
export type RawUiNode = {
  id?: unknown;
  inputs?: Array<RawUiNodeInput>;
  type?: unknown;
  widgets_values?: Array<unknown>;
};
/** 把 API 格式的节点 id（例如 "4:1670"）或顶层 id 映射到原始 UI 节点。
 *
 *  子图内部的覆盖项落库时会把「宿主 id 链」与「内部节点 id」都记下来，运行期
 *  拼成 comfy-cli 展开后的 `4:1670`（嵌套时 `4:5:1670`）。本函数按这条链**逐层
 *  下钻**：每一段在前一层的节点表里找到 wrapper，取它的 `type`（子图 UUID）定位
 *  子图定义，再用下一段在该定义里继续找 —— 而不是「拿最后一段的裸 id 去所有
 *  子图定义里扫一遍」。后者在同名内部 id、或定义缺失时会撞上错的节点 / 静默
 *  落空（`slot < 0 → continue`，用户看到「改了没生效」），逐层下钻才是确定性的。 */

/** ComfyUI 在子图定义里给合成边界节点用的哨兵 id：`-10` 是输入轨，`-20` 是
 *  输出轨。连线的 origin 是 `-10` 表示「这个内部输入由暴露出来的子图引脚供给」
 *  —— 这正是 ComfyUI 标记「已提升为宿主所有」控件的方式。 */
export const SUBGRAPH_INPUT_NODE_ID = -10;
/** 子图定义 `inputs[]` 引脚列表里一项的最小视图。 */
export type SubgraphPin = {
  linkIds?: unknown;
  name?: unknown;
};
/** 子图定义内部一条连线对象的最小视图（含 id、起止节点与槽位、类型等字段：
 *  依次是 id、源节点、源槽、目标节点、目标槽、类型。 */
export type SubgraphLink = {
  id?: unknown;
  origin_id?: unknown;
  target_id?: unknown;
  target_slot?: unknown;
};
/** 子图定义（`definitions.subgraphs[uid]`）的最小视图。 */
export type RawSubgraph = {
  id?: unknown;
  inputs?: unknown;
  links?: unknown;
  nodes?: unknown;
};
/** 收集所有子图定义，按其 UUID（`sub.id`）作键。 */
export function subgraphDefs(raw: JsonRecord): Map<string, RawSubgraph> {
  const out = new Map<string, RawSubgraph>();
  const defs = raw["definitions"];
  const subs = isRecord(defs) ? defs["subgraphs"] : undefined;
  const list: Array<unknown> = Array.isArray(subs)
    ? subs
    : subs !== null && subs !== undefined && typeof subs === "object"
      ? Object.values(subs)
      : [];
  for (const sg of list) {
    const parsed = SubgraphIdentitySchema.safeParse(sg);
    if (!parsed.success) {
      continue;
    }
    out.set(parsed.data.id, parsed.data);
  }
  return out;
}

/**
 * 把落在子图 wrapper 上的覆盖项同步到内层节点。
 *
 * 背景：ComfyUI 的子图 wrapper 只保存**宿主值**（`widgets_values` 按「第 i 个
 * 提升到控件的子图输入」位置排列），内层节点保存的是**默认/上游值**。comfy-cli
 * 做 UI→API 转换时会把子图展开成 `wrapperId:innerId`，而展开过程中内层节点的
 * `widgets_values` 才是节点入参的来源；wrapper 的宿主值只在转换器的
 * promoted-widget 回写阶段（comfy-cli ≥ 1.20）被应用。只改 wrapper 不改内层，
 * 在老版本 comfy-cli 上覆盖会被内层默认值整段盖掉。
 *
 * 映射规则与 ComfyUI 前端一致（`SubgraphNode._resolveInputWidget`）：子图定义
 * 的 `inputs[i]` 取其 `linkIds` 中第一条「起点是 `-10`（输入轨）」的边界连线，
 * 该连线的 `target_id` / `target_slot` 即内层节点与其入参槽位；外层 wrapper 的
 * `inputs[]` 与定义 `inputs[]` 按**名字**对齐（顺序可能不同）。
 */
/** 一个子图 wrapper 的「提升输入 → 内层节点」解析结果。 */
