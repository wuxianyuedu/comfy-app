"use client";
/* 画布**布局**两件（#6444 从 `workflow-utils.ts` 拆出）：最长路径拓扑排布
 * （`computeKahnLayout`）与分组嵌套深度（`computeGroupDepths`）。 */
/* 纯模块级工具函数 —— 没有 JSX，也不用 React hook。 */
import { asRecord } from "~/lib/is-record";
import { linkTargetId } from "~/lib/comfyui/workflow";
import type { ComfyGraphNode, WorkflowGroup } from "./workflow-types";
/* `rectToAnchor` 已迁到 `~/lib/dom-rect` 的 `rectToAnchorRect`
 * （规范 16 §16.2.4.41：「把活着的 DOMRect 冻成可存对象」只在一处定义）。
 * 本文件不再导出它 —— 迁移时连带检查过：唯一调用方是 `WorkflowStores`。 */

function buildLayoutAdjacency(
  realNodes: Array<ComfyGraphNode>,
  graph: Record<string, unknown>,
): {
  incoming: Record<string, Set<string>>;
  outAdj: Record<string, Set<string>>;
} {
  const incoming: Record<string, Set<string>> = {};
  const outAdj: Record<string, Set<string>> = {};
  for (const node of realNodes) {
    incoming[node.id] = new Set();
    outAdj[node.id] = new Set();
  }
  for (const [id, raw] of Object.entries(graph)) {
    const inputs = asRecord(asRecord(raw)?.["inputs"]);
    if (!inputs) {
      continue;
    }
    for (const value of Object.values(inputs)) {
      const srcId = linkTargetId(value);
      if (srcId === undefined || srcId === "") {
        continue;
      }
      const ownIncoming = incoming[id];
      const srcOut = outAdj[srcId];
      if (!ownIncoming || !srcOut) {
        continue;
      }
      ownIncoming.add(srcId);
      srcOut.add(id);
    }
  }
  return { incoming, outAdj };
}

function assignTopologicalLevels(
  realNodes: Array<ComfyGraphNode>,
  incoming: Record<string, Set<string>>,
  outAdj: Record<string, Set<string>>,
): Record<string, number> {
  const level: Record<string, number> = {};
  const remaining = new Map(Object.entries(incoming).map(([key, links]) => [key, links.size]));
  const queue: Array<string> = [];
  for (const [id, deg] of remaining) {
    if (deg === 0) {
      level[id] = 0;
      queue.push(id);
    }
  }
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined) {
      break;
    }
    const ownLevel = level[id] ?? 0;
    const neighbors = outAdj[id] ?? new Set<string>();
    for (const nxt of neighbors) {
      level[nxt] = Math.max(level[nxt] ?? 0, ownLevel + 1);
      const nextDegree = (remaining.get(nxt) ?? 0) - 1;
      remaining.set(nxt, nextDegree);
      if (nextDegree === 0) {
        queue.push(nxt);
      }
    }
  }
  for (const node of realNodes) {
    if (!(node.id in level)) {
      level[node.id] = 0;
    }
  }
  return level;
}

function groupNodeIdsByLevel(
  realNodes: Array<ComfyGraphNode>,
  level: Record<string, number>,
): Map<number, Array<string>> {
  const byLevel = new Map<number, Array<string>>();
  for (const node of realNodes) {
    const lv = level[node.id] ?? 0;
    const bucket = byLevel.get(lv);
    if (bucket === undefined) {
      byLevel.set(lv, [node.id]);
    } else {
      bucket.push(node.id);
    }
  }
  for (const arr of byLevel.values()) {
    arr.sort();
  }
  return byLevel;
}

/* 最长路径（Kahn）拓扑布局。为**每一个**真实图节点都算出位置 ——
 * 不做截断，而 `buildWorkflowPreview` 为了卡片预览会截到 14 个。
 * 两条路径都用它：自动布局兜底（原件里没有保存位置），
 * 以及新的「API 布局」视图模式（不管导入的 rawJson 布局如何，
 * 强制按执行图拓扑排布）。 */
export function computeKahnLayout(
  realNodes: Array<ComfyGraphNode>,
  graph: Record<string, unknown>,
  layout: { colW: number; padX: number; padY: number; rowH: number },
): Record<string, { x: number; y: number }> {
  const { colW, rowH, padX, padY } = layout;
  const { incoming, outAdj } = buildLayoutAdjacency(realNodes, graph);
  const level = assignTopologicalLevels(realNodes, incoming, outAdj);
  /* 按层收拢同层的节点 id：用 Map 而不是 `Record<number, …>` —— 后者索引读出来的
   * 类型是「必有数组」，于是「没有就先建一个」这一步会被 `no-unnecessary-condition`
   * 读成恒真（实际第一次读一定是 undefined）。 */
  const byLevel = groupNodeIdsByLevel(realNodes, level);

  const pos: Record<string, { x: number; y: number }> = {};
  for (const node of realNodes) {
    const lv = level[node.id] ?? 0;
    const arr = byLevel.get(lv) ?? [];
    const row = arr.indexOf(node.id);
    pos[node.id] = { x: padX + lv * colW, y: padY + row * rowH };
  }
  return pos;
}

/* 按包围盒包含关系算出每个分组的嵌套深度。分组深度 = 有多少个其它分组
 * 直接或间接地包含它 —— 子框据此画在父框**之上**，嵌套分组才读得对。 */
export function computeGroupDepths(groups: Array<WorkflowGroup>): Record<string, number> {
  if (groups.length === 0) {
    return {};
  }
  const inside = (inner: WorkflowGroup, outer: WorkflowGroup) => {
    const [ix, iy, iw, ih] = inner.bounding;
    const [ox, oy, ow, oh] = outer.bounding;
    const tolerance = 2;
    const same = ix === ox && iy === oy && iw === ow && ih === oh;
    return (
      !same &&
      ox - tolerance <= ix &&
      oy - tolerance <= iy &&
      ox + ow + tolerance >= ix + iw &&
      oy + oh + tolerance >= iy + ih
    );
  };
  const findParent = (group: WorkflowGroup): WorkflowGroup | null => {
    let best: WorkflowGroup | null = null;
    let bestArea = Infinity;
    for (const candidate of groups) {
      if (candidate.id === group.id) {
        continue;
      }
      if (inside(group, candidate)) {
        const area = candidate.bounding[2] * candidate.bounding[3];
        if (area < bestArea) {
          bestArea = area;
          best = candidate;
        }
      }
    }
    return best;
  };
  const depth: Record<string, number> = {};
  for (const group of groups) {
    let depthCount = 0;
    let parent = findParent(group);
    const visited = new Set<string>([group.id]);
    // 防御：两个几乎重合的框（在容差内）会互相把对方认成父级、形成环，
    // 展开子图时能把主线程挂死。这里直接退出（深度封顶 64 层）。
    while (parent && !visited.has(parent.id) && depthCount < 64) {
      visited.add(parent.id);
      depthCount++;
      parent = findParent(parent);
    }
    depth[group.id] = depthCount;
  }
  return depth;
}
