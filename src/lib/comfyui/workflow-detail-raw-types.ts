/**
 * RAW 详情构建器共享的**形状契约**（叶子类型模块）。
 *
 * 5 个 interface 从 `workflow-detail-raw.ts` 抽出，让 detail 主模块与拆分件
 * `workflow-detail-raw-inputs.ts` 都从这里 `import type`——依赖方向**单向**，
 * 不构成 §12.7 禁止的模块循环。原路径
 * `~/lib/comfyui/workflow-detail-raw` 的 re-export 保持不变，
 * `workflow-detail-io` / `workflow-subgraph-parse` 等下游消费者无需改 import。
 */
import type { ApiWorkflowNode } from "~/lib/comfyui/raw";

/** rawInputsById / raw_inputs 的单条输入元数据（镜像客户端 RawInputMeta）。 */
export type RawInputEntry = {
  /** wrapper 解析的内部暂存字段：代理目标 (class, field)，COMBO 解析后删除 */
  comboClass?: string | undefined;
  comboField?: string;
  /** COMBO 候选列表（object_info 解析成功时写入，随 detail 下发） */
  comboOptions?: Array<string>;
  imageRef?: { filename: string; subfolder: string; type: string };
  /** 哨兵边界线（子图暴露输入/输出）标记，画布渲染 Handle 用 */
  isBoundary?: boolean;
  isConnection: boolean;
  label?: string | undefined;
  localized?: string | undefined;
  multiline?: boolean;
  name: string;
  preview?: boolean;
  /** 子工作流封装节点暴露口背后的「内部真实字段」。
   *
   *  wrapper 的 `inputs[]` 里那一条是本层生成的别名槽位（ComfyUI 为
   *  proxyWidgets 自动编号成 `value_1` / `value_2`），字段名与业务语义都在
   *  内部节点上（`proxyWidgets[i] = [internalNodeId, fieldName]`）。富化只按
   *  `name` 回查时拿不到内部字段的业务名，标签就退化成别名（ISSUE #349）。
   *  这里把解析结果随条目下发，让富化（workflow-detail-io）能在别名之外
   *  找到真实字段名与它的 label / localized。 */
  proxyField?: {
    field: string;
    label?: string;
    localized?: string;
    nodeId: string;
  };
  /** 工作流原件里紧跟在 seed 控件后的 `control_after_generate` 值，已折算成
   *  前端四态（fixed / increment / decrement / random）；原件没有哨兵槽时
   *  缺省（不替工作流编造默认值）。 */
  seedMode?: string;
  type: string;
  widget?: { name: string };
  widgetValue?: unknown;
};

/** outputs[] 单条元数据（镜像客户端 RawOutputMeta；isBoundary 仅子图路径写入）。 */
export type RawOutputEntry = {
  isBoundary?: boolean;
  label?: string | undefined;
  links: Array<number>;
  localized?: string | undefined;
  name: string;
  type: string;
};

/** 图里一个 IMAGE / MASK 连线输入口的候选条目（#4405）。
 *  参考图装载「追加端口」的下拉候选；`ioKey` 与 workflowIO 同一键空间
 *  （`<nodeId>::param::<name>`），`label` 供下拉与胶囊直接显示；
 *  `nodeId` / `name` 供装载计划构造覆盖项（暴露面查不到的口从这里取）。 */
export type WorkflowImageInputPort = {
  ioKey: string;
  label: string;
  name: string;
  nodeId: string;
};

/** sparse raw-node 元数据（detail.rawNodes / subgraph rawNodeMeta）。 */
export type RawNodeMeta = {
  flags: Record<string, unknown>;
  id: string;
  mode: number;
  outputs: Array<RawOutputEntry>;
  /** 自定义节点 properties（rgthree Fast Groups Bypasser 等）；子图路径未采集 */
  properties?: Record<string, unknown>;
  widgets_values: Array<unknown>;
};

/** detail.nodes / rawView.nodes / 子图 nodes 的条目形状（镜像客户端 ComfyGraphNode）。 */
export type DetailNodeView = {
  boundary_input?: { name: string; type: string; value: unknown } | null;
  boundary_output?: { name: string; type: string } | null;
  class_type: string;
  connects_from?: string | null;
  connects_to?: string | null;
  id: string;
  is_input_endpoint?: boolean;
  is_output_endpoint?: boolean;
  is_subgraph: boolean;
  raw_inputs: Array<RawInputEntry>;
  size?: [number, number] | undefined;
  title: string;
};

/** RAW 视图数据包（从 rawJson 派生、保留 subgraph wrapper）。 */
export type RawViewPacket = {
  graph: Record<string, ApiWorkflowNode>;
  nodes: Array<DetailNodeView>;
  positions: Record<string, [number, number]>;
};
