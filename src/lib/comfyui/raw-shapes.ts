/**
 * ComfyUI raw（UI 格式）工作流的**形状契约与收窄守卫**（#6471 从 `raw.ts` 拆出）。
 *
 * 本文件只回答「这颗 unknown 是不是我以为的那份 JSON」：`RawWorkflow` /
 * `RawNode` / `RawDefinitions` / `RawSubgraphDef` 与它们的读取视图，加上子图
 * 定义内部那两张 zod schema（外部输入边界，规范 §5.5）。抓取、坐标抽取、
 * 控件名还原都在 `raw-positions` / `raw-object-info` / `raw.ts`。
 * 本模块**不做**任何「raw → API 图」的转换（理由见 `raw.ts` 文件头）。
 */

import { z } from "zod";

import { isPlainRecord } from "~/lib/is-record";

/* ── raw JSON 收窄工具（§5.6：外部输入 unknown + 守卫）──────────────────
 * 这些 helper 是本模块与 workflow-detail-* / workflow-subgraph-parse 共用的
 * JSON 收窄原语：把 DB Json 列 / JSON.parse 产物的 unknown 收成可读视图，
 * 运行时零转换（断言只在编译期）。
 *
 * 判据本身（`asRecord` / `isPlainRecord`）已收到 `~/lib/is-record`（ISSUE #672）：
 * 收口前这里与 `components/studio/workflow-utils`、`lib/workshop/api-channel-core`
 * 各写一份「宽松对象视图」，其中一处还**叫 isPlainRecord 却不排除数组**。
 * 这里只留兼容再导出（本模块的 `asRecord` 有三个既有 import 点）。 */
export { asRecord } from "~/lib/is-record";

/** 根是普通对象且 `nodes` 为数组时收窄成 RawWorkflow（其余字段读取点自行守卫）。 */
function isRawWorkflow(v: unknown): v is RawWorkflow {
  return isPlainRecord(v) && Array.isArray(v["nodes"]);
}

/** DB Json 列 / JSON.parse 产物 → RawWorkflow 视图。根不是普通对象时返回
 *  null（下游均有 `Array.isArray(raw.nodes)` 类守卫，路径与旧代码等价）。 */
export function asRawWorkflow(v: unknown): RawWorkflow | null {
  return isRawWorkflow(v) ? v : null;
}

/** `String(v)` 的类型收窄等价：值全部来自 JSON 反序列化产物（无 symbol /
 *  自定义 toString），运行时行为与 String(v) 完全一致 —— 对象走其 toString
 *  （普通对象即 Object.prototype.toString → "[object Object]"）。显式收窄
 *  只为满足 no-base-to-string（该规则把 String(unknown/{}) 一律视为误报）。 */
export function toStringValue(v: unknown): string {
  if (typeof v === "string") {
    return v;
  }
  if (v === null) {
    return "null";
  }
  if (v === undefined) {
    return "undefined";
  }
  /* SAFETY: 类型断言已复核 */
  return (v as { toString(): string }).toString();
}

/** raw UI 格式节点的 inputs[] 条目（ComfyUI 只把「转为输入」的槽位写进来）。
 *  字段值来自外部 JSON，一律 unknown，读取点自行 typeof 守卫。 */
export type RawNodeInput = {
  [k: string]: unknown;
  /** 槽位序号（新版 ComfyUI 写入；旧版按数组序） */
  idx?: number;
  label?: unknown;
  /** raw.links 里的 link id；null 表示该槽位没有接线 */
  link?: number | null;
  /** zh-CN 本地化标签（ComfyUI 逐节点保存） */
  localized_name?: unknown;
  name?: unknown;
  type?: unknown;
  /** 暴露内部控件的槽位标记（值存于 widgets_values） */
  widget?: { name?: unknown } | null;
};

/** raw UI 格式节点的 outputs[] 条目。 */
export type RawNodeOutput = {
  [k: string]: unknown;
  /** 槽位序号（新版 ComfyUI 写入；旧版按数组序） */
  idx?: number;
  label?: unknown;
  /** 下游 link id 列表 */
  links?: Array<number>;
  localized_name?: unknown;
  name?: unknown;
  type?: unknown;
};

export type RawNode = {
  /** 其余动态字段（color 等），按需 typeof 守卫后读取 */
  [k: string]: unknown;
  /** LiteGraph 运行时 flags（如 collapsed / bypass） */
  flags?: Record<string, unknown>;
  /** 节点 id — ComfyUI 导出为 number，畸形数据可能是 string；统一 String() 后使用 */
  id: number | string;
  /** 部分工作流的 raw 节点也会显式包含 inputs/outputs（用于嵌套连接） */
  inputs?: Array<RawNodeInput>;
  /**
   * LiteGraph 执行模式：0=ALWAYS(正常) 1=ON_EVENT 2=NEVER(静音) 3=ON_TRIGGER 4=BYPASS。
   * ComfyUI 前端在导出 prompt 时会剔除 2/4 的节点，4 还要把连线「穿透」过去。
   * 提交前的这步收拾见 `execution-graph.ts`。
   */
  mode?: number;
  outputs?: Array<RawNodeOutput>;
  /** 画布坐标 [x, y]（LiteGraph 绝对坐标） */
  pos?: Array<number>;
  /** 节点属性，如 title / proxyWidgets */
  properties?: Record<string, unknown>;
  /** 节点盒尺寸 [w, h] */
  size?: Array<number>;
  title?: string;
  /** 节点类名（raw 格式没有 class_type） */
  type?: string;
  /** 节点控件值的有序数组，含义由 class_type 决定 */
  widgets_values?: Array<unknown>;
};

export type RawWorkflow = {
  [k: string]: unknown;
  config?: Record<string, unknown>;
  /** ComfyUI ≥ v0.7 的子图定义（subgraph wrapper） */
  definitions?: RawDefinitions;
  extra?: Record<string, unknown>;
  groups?: Array<unknown>;
  last_link_id?: number;
  last_node_id?: number;
  /** 每条 link 是 [link_id, src_id, src_slot, dst_id, dst_slot, type]（元素动态） */
  links?: Array<Array<unknown>>;
  nodes: Array<RawNode>;
};

/** ComfyUI v0.7+ 子图定义容器（rawJson.definitions）。 */
export type RawDefinitions = {
  [k: string]: unknown;
  /** 子图定义：键为 UUID 或数字序号；wrapper 的 class_type 即对应 UUID */
  subgraphs?: Record<string, RawSubgraphDef>;
};

/** 单个子图定义（rawJson.definitions.subgraphs[uid]）。
 *  与顶层 raw 的差异：links 是对象数组（非元组），inputs/outputs 是边界 pin。 */
export type RawSubgraphDef = {
  [k: string]: unknown;
  /** 内部分组框 */
  groups?: Array<unknown>;
  /** 子图 UUID（与 wrapper 的 class_type 对应；键可能是数字序号） */
  id?: unknown;
  /** 边界输入 pin 定义 */
  inputs?: Array<unknown>;
  /** 对象形式连线：{ id, origin_id, origin_slot, target_id, target_slot, type } */
  links?: Array<unknown>;
  /** 子图显示名（wrapper 卡片标题） */
  name?: unknown;
  /** 内部节点（与顶层 nodes 同构） */
  nodes?: Array<RawNode>;
  /** 边界输出 pin 定义 */
  outputs?: Array<unknown>;
};

/* ── 子图定义内部的形状契约（外部输入边界，规范 §5.5）────────────────────
 * schema 放在 `RawSubgraphDef` 的声明处（同一处定义、同一处演进），消费方
 * `workflow-subgraph-parse` 只负责调用，不再自己写一套判据。
 *
 * 两条都刻意只硬约束「身份字段」，其余保持宽松 —— 它们是**用户可扩展且各版本
 * 漂移**的结构，收紧会把「一个字段形态不认识」升级成「整条数据被丢掉」，而丢掉
 * 的后果是静默的（画布上少一根线 / 边界口凭空消失，没有任何报错）。 */

/** 子图内部连线条目（`definitions.subgraphs[u].links` 的对象形态）。
 *  `id` 必须存在（它是查表的键）；端点用 `number | string`，读取点各自判
 *  `Number.isFinite` —— 畸形数据里它们是字符串或缺失是常态。 */
export const SubgraphLinkSchema = z.looseObject({
  id: z.union([z.number(), z.string()]),
  origin_id: z.union([z.number(), z.string()]).optional(),
  origin_slot: z.union([z.number(), z.string()]).optional(),
  target_id: z.union([z.number(), z.string()]).optional(),
  target_slot: z.union([z.number(), z.string()]).optional(),
  type: z.unknown().optional(),
});

/** 暴露口 pin（`definitions.subgraphs[u].inputs / .outputs`）。
 *  只要求 `id` 是非空字符串（没有 id 的条目无法回填 boundaryLinks）；不同
 *  ComfyUI 版本对「这个 pin 关联了哪些连线」用过三种键名（`linkIds` / `link` /
 *  `links`），所以那些字段一律不设 schema。 */
export const SubgraphPinSchema = z.looseObject({ id: z.string().min(1) });

/**
 * `_meta` 的官方用途只有 `title`。这里额外携带的字段**仅用于本地存储 / 画布
 * 展示与提交前穿透**，在 `execution-graph.prepareGraphForExecution()` 里会被
 * 剥到只剩 `title`，绝不外发给 ComfyUI。
 */
export type ApiNodeMeta = {
  /** 入参名的槽位顺序（bypass 穿透时按槽位匹配） */
  inputOrder?: Array<string>;
  /** 入参名 → 类型（bypass 穿透时按类型匹配） */
  inputTypes?: Record<string, string>;
  /** LiteGraph mode，仅在 !== 0 时写入 */
  mode?: number;
  /** 出参槽位 → 类型（bypass 穿透时确定目标类型） */
  outputTypes?: Array<string>;
  title?: string;
  /** PrimitiveNode 的字面量取值，执行期直接内联给下游 */
  value?: unknown;
  /** 纯前端节点标记（Reroute / PrimitiveNode / Note …） */
  virtual?: boolean;
};

export type ApiWorkflowNode = {
  _meta?: ApiNodeMeta;
  /** 部分导出携带的其余动态字段（如旧 rgthree 导出的 type） */
  [k: string]: unknown;
  class_type: string;
  /** API inputs: 命名参数；数组 [nodeId, slotIdx] 表示连线 */
  inputs: Record<string, unknown>;
};
