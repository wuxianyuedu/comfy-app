// 工作流库左栏树的**纯构建**（#5394）：布局定义、分组、条目装配都是纯函数，
// 不碰 React / 网络。视图在 WorkflowLibraryList.tsx，三种布局共用同一份行数据，
// 只是分组维度不同（与 workshop/model-test-tree.ts 同一套路，但这里是工作流行）。

import {
  modeGroupLabel,
  SOURCE_LABELS,
  sourceOf,
  type WorkflowRow,
} from "./workflow-library-config";

/** 树形布局（顺序即展示顺序）。 */
export type WorkflowTreeLayoutId = "source" | "kind" | "model";

export const WORKFLOW_TREE_LAYOUTS: ReadonlyArray<{
  id: WorkflowTreeLayoutId;
  label: string;
}> = [
  { id: "source", label: "按来源" },
  { id: "kind", label: "按用途" },
  { id: "model", label: "按模型" },
];

export type WorkflowTreeNode = {
  children: Array<WorkflowTreeNode>;
  key: string;
  label: string;
  /** 叶子携带的工作流行（分组节点没有）。 */
  workflow?: WorkflowRow;
};

function leafNode(workflow: WorkflowRow, key: string): WorkflowTreeNode {
  return { children: [], key, label: workflow.name, workflow };
}

/** 按 keyOf 把行分到若干组，每组一个分组节点、组内每片叶子是一条工作流。 */
function groupNodes(
  workflows: ReadonlyArray<WorkflowRow>,
  keyOf: (workflow: WorkflowRow) => string,
  labelOf: (key: string, rows: ReadonlyArray<WorkflowRow>) => string,
  keyPrefix: string,
): Array<WorkflowTreeNode> {
  const groups = new Map<string, Array<WorkflowRow>>();
  for (const workflow of workflows) {
    const key = keyOf(workflow);
    const rows = groups.get(key);
    if (rows === undefined) {
      groups.set(key, [workflow]);
    } else {
      rows.push(workflow);
    }
  }
  const nodes: Array<WorkflowTreeNode> = [];
  for (const [key, rows] of groups) {
    nodes.push({
      children: rows.map((workflow) => leafNode(workflow, `${keyPrefix}${key}:${workflow.id}`)),
      key: `${keyPrefix}${key}`,
      label: labelOf(key, rows),
    });
  }
  return nodes;
}

/**
 * 按来源：磁盘 / 官方 / 云端 → 用途 → 工作流。
 *
 * 三类**恒定渲染**（#5869）：来源是这个视图的分类骨架，不是「有数据才出现的
 * 筛选结果」。空类也要露出来 —— 否则用户分不清「这个来源没有工作流」和
 * 「这个来源不存在」，截屏里只剩「官方」一类时尤其明显。空类的 `children`
 * 为空数组，视图据此渲染空态提示（见 `WorkflowLibraryList` 的分支行）。
 */
function buildSourceTree(workflows: ReadonlyArray<WorkflowRow>): Array<WorkflowTreeNode> {
  const nodes: Array<WorkflowTreeNode> = [];
  for (const source of ["disk", "official", "cloud"] as const) {
    const rows = workflows.filter((workflow) => sourceOf(workflow) === source);
    nodes.push({
      children: groupNodes(
        rows,
        (w) => modeGroupLabel(w.taskType),
        (key) => key,
        `source:${source}:`,
      ),
      key: `source:${source}`,
      label: SOURCE_LABELS[source],
    });
  }
  return nodes;
}

/** 按用途：用途（模式码对应中文标签）→ 工作流。 */
function buildKindTree(workflows: ReadonlyArray<WorkflowRow>): Array<WorkflowTreeNode> {
  return groupNodes(
    workflows,
    (w) => modeGroupLabel(w.taskType),
    (key) => key,
    "kind:",
  );
}

/** 按模型：模型标签 → 工作流；没挂标签的归到「未标记模型」。同一条工作流挂多个
 *  标签时在每个 tag 组各出现一次（这是「按模型」的预期：从任一模型都能找到它）。 */
function buildModelTree(workflows: ReadonlyArray<WorkflowRow>): Array<WorkflowTreeNode> {
  const byTag = new Map<string, Array<WorkflowRow>>();
  const untagged: Array<WorkflowRow> = [];
  for (const workflow of workflows) {
    const tags = workflow.modelTags ?? [];
    if (tags.length === 0) {
      untagged.push(workflow);
      continue;
    }
    for (const tag of tags) {
      const rows = byTag.get(tag);
      if (rows === undefined) {
        byTag.set(tag, [workflow]);
      } else {
        rows.push(workflow);
      }
    }
  }
  const nodes: Array<WorkflowTreeNode> = [];
  for (const [tag, rows] of byTag) {
    nodes.push({
      children: rows.map((workflow) => leafNode(workflow, `model:${tag}:${workflow.id}`)),
      key: `model:${tag}`,
      label: tag,
    });
  }
  if (untagged.length > 0) {
    nodes.push({
      children: untagged.map((workflow) => leafNode(workflow, `model:none:${workflow.id}`)),
      key: "model:none",
      label: "未标记模型",
    });
  }
  return nodes;
}

/** 按布局把行组树。三种布局共用同一份行，只是分组维度不同。 */
export function buildWorkflowTree(
  layout: WorkflowTreeLayoutId,
  workflows: ReadonlyArray<WorkflowRow>,
): Array<WorkflowTreeNode> {
  if (layout === "source") {
    return buildSourceTree(workflows);
  }
  if (layout === "model") {
    return buildModelTree(workflows);
  }
  return buildKindTree(workflows);
}

/** 分组节点 / 整棵树下的叶子数（Disclosure 行右侧的计数）。 */
export function leafCount(node: WorkflowTreeNode): number {
  if (node.workflow !== undefined) {
    return 1;
  }
  return node.children.reduce((sum, child) => sum + leafCount(child), 0);
}
