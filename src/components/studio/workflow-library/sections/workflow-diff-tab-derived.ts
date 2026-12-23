/** 工作流差异页签的纯派生：节点类型集合、筛选结果与摘要文本（删掉 JSX 也能测）。 */
import { uniqueSorted } from "~/lib/ordered-set";
import type { WorkflowFileDiff } from "~/lib/workflow/workflow-file-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { RouterOutputs } from "~/trpc/react";

import { SOURCE_LABELS } from "../workflow-library-config";
import { metaSummaryOf, type WorkflowDiffMeta } from "./WorkflowMetaChanges";

export type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;
export type Target = NonNullable<RouterOutputs["workflow"]["diff"]["target"]>;
export type Variant = NonNullable<RouterOutputs["workflow"]["diff"]["variants"]>[number];
export type KindFilter = "all" | "added" | "removed" | "changed";

/** 原版（当前行）侧的对外参数配置 + id / 名，喂「对外参数对比」的只读画布。 */
export type DiffSelfMeta = {
  defaultMode: string | null;
  id?: string;
  io: WorkflowIOMap | null | undefined;
  modes: ReadonlyArray<string>;
  name?: string;
  paramMap: unknown;
};

export type FilteredDiff = {
  added: Diff["added"];
  changed: Diff["changed"];
  linkChanges: Diff["linkChanges"];
  removed: Diff["removed"];
};

/** 收集差异里出现过的全部节点类型（按字典序）。 */
export function collectNodeTypes(diff: Diff | null | undefined): Array<string> {
  if (!diff) {
    return [];
  }
  const set = new Set<string>();
  for (const node of diff.added) {
    if (node.type) {
      set.add(node.type);
    }
  }
  for (const node of diff.removed) {
    if (node.type) {
      set.add(node.type);
    }
  }
  for (const node of diff.changed) {
    for (const type of [node.beforeType, node.afterType]) {
      if (type) {
        set.add(type);
      }
    }
  }
  return uniqueSorted([...set]);
}

/** 按改动类别 + 节点类型筛选三组节点差异；连线差异不做筛选。 */
export function filterDiff(
  diff: Diff | null | undefined,
  kindFilter: KindFilter,
  nodeTypeFilter: string,
): FilteredDiff | null {
  if (!diff) {
    return null;
  }
  const typeMatch = (type?: string, beforeType?: string, afterType?: string) => {
    if (nodeTypeFilter === "all") {
      return true;
    }
    return type === nodeTypeFilter || beforeType === nodeTypeFilter || afterType === nodeTypeFilter;
  };
  const keep = (kind: KindFilter) => kindFilter === "all" || kindFilter === kind;
  return {
    added: keep("added") ? diff.added.filter((n) => typeMatch(n.type)) : [],
    removed: keep("removed") ? diff.removed.filter((n) => typeMatch(n.type)) : [],
    changed: keep("changed")
      ? diff.changed.filter((n) => typeMatch(undefined, n.beforeType, n.afterType))
      : [],
    linkChanges: diff.linkChanges,
  };
}

/** 复制摘要按钮产出的纯文本。 */
export function buildDiffSummaryText(input: {
  diff: Diff | null | undefined;
  fileDiff: WorkflowFileDiff | null | undefined;
  metaDiff: WorkflowDiffMeta | null | undefined;
  target: Target | null | undefined;
}): string {
  const { diff, fileDiff, metaDiff, target } = input;
  if (!diff || !target) {
    return "";
  }
  const lines = [
    `目标：${target.name}（${SOURCE_LABELS[target.source]}）`,
    `节点：新增 ${diff.added.length} · 删除 ${diff.removed.length} · 改动 ${diff.changed.length}`,
    `顶层连线差异：${diff.linkChanges.length}`,
    ...(metaDiff === undefined || metaDiff === null ? [] : [metaSummaryOf(metaDiff)]),
    ...(fileDiff !== undefined && fileDiff !== null
      ? [
          `文件差异：${fileDiff.identical ? "两份一致" : fileDiff.tooLarge ? "文件过大未计算" : `${String(fileDiff.hunks.length)} 个 hunk`}`,
        ]
      : []),
    ...diff.added.map((n) => `+ ${n.title ?? n.id}${n.type === undefined ? "" : ` (${n.type})`}`),
    ...diff.removed.map((n) => `- ${n.title ?? n.id}${n.type === undefined ? "" : ` (${n.type})`}`),
    ...diff.changed.map(
      (n) =>
        `~ ${n.titleAfter ?? n.titleBefore ?? n.id}${n.afterType === undefined ? "" : ` (${n.afterType})`}`,
    ),
  ];
  return lines.join("\n");
}
