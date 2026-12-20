// ── 「测试模型」树形菜单的纯构建（ISSUE #4916）──────────────────────────
// 模型下拉从「本地 / 远端两组平铺」升级为树形，且布局可切换。本文件只放
// 布局定义、条目装配与树构建这些纯函数（不碰 React / 网络）：视图在
// ModelTestTree.tsx，跨用途取数在 hooks/use-model-test-tree.ts（复用
// useTestCatalog，不另立第二份取数口径）。

import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";

import {
  MODEL_TEST_KIND_LABELS,
  candidateLabel,
  candidateModelName,
  candidateValue,
  workflowSupportsMode,
  type AdaptersByModel,
  type ModelTestKind,
  type TestCandidate,
} from "./model-test-config";
import type {
  ModelTreeLayoutId,
  ModelTreeSource,
  ModelTreeEntry,
  ModelTreeNode,
  ModelTreePinnedGroup,
} from "./model-test-tree-parts";
import { TREE_SOURCES, generativeModeCodes } from "./model-test-tree-parts";

export { buildModelTree, buildPinnedTree } from "./model-test-tree-parts";
export type {
  ModelTreeLayoutId,
  ModelTreeSource,
  ModelTreeEntry,
  ModelTreeNode,
  ModelTreePinnedGroup,
};
export { TREE_SOURCES };

export const MODEL_TREE_LAYOUTS: ReadonlyArray<{
  id: ModelTreeLayoutId;
  label: string;
}> = [
  { id: "kind", label: "按用途" },
  { id: "source", label: "按来源" },
  { id: "model", label: "按模型" },
];

/** 装配一个用途的树条目：工作流候选按 modes 声明展开（与模式收窄同一条判据
 *  workflowSupportsMode）；远端候选按已配适配器展开（与左栏模式页签的计数
 *  口径 modeTabsForKind 同源）；对话没有模式维度，一条候选一片叶子。
 *  不认 Register 表之外的模式码（脏适配器不进树）。 */
export function modelTreeEntriesForKind(args: {
  adaptersByModel: AdaptersByModel | undefined;
  candidates: ReadonlyArray<TestCandidate>;
  kind: ModelTestKind;
}): Array<ModelTreeEntry> {
  const { adaptersByModel, candidates, kind } = args;
  const modeCodes = new Set(generativeModeCodes(kind));
  const entries: Array<ModelTreeEntry> = [];
  for (const candidate of candidates) {
    const base = {
      kind,
      label: candidateLabel(candidate),
      local: candidate.local,
      modelName: candidateModelName(candidate),
      source: candidate.workflow?.source ?? (candidate.local ? "local" : "remote"),
      ...(candidate.supplier !== null && candidate.supplier !== undefined
        ? { supplier: candidate.supplier }
        : {}),
      value: candidateValue(candidate),
    } satisfies Omit<ModelTreeEntry, "mode">;
    if (candidate.workflow !== undefined) {
      for (const code of generativeModeCodes(kind)) {
        if (workflowSupportsMode(candidate.workflow, code)) {
          entries.push({ ...base, mode: code });
        }
      }
      continue;
    }
    if (kind === "chat") {
      entries.push({ ...base, mode: "" });
      continue;
    }
    for (const adapter of adaptersByModel?.[candidate.name] ?? []) {
      if (modeCodes.has(adapter.mode)) {
        entries.push({ ...base, mode: adapter.mode });
      }
    }
  }
  return entries;
}

/** 分组节点右侧计数的口径（#5712）：同一个模型的磁盘 / 官方 / 云端副本是
 *  **来源变体**，不是多个模型。模型组 / 模式组 / 用途组数不同 `modelName`；
 *  来源组（含「按来源」布局的顶层来源目录）数工作流变体。 */
export type ModelTreeCount = { count: number; unit: "模型" | "工作流" };

/** 子树里的叶子（递归；树的深度固定 ≤4，不需要缓存）。 */
function leavesOf(node: ModelTreeNode): Array<ModelTreeEntry> {
  if (node.entry !== undefined) {
    return [node.entry];
  }
  return node.children.flatMap(leavesOf);
}

/** 分组节点计数：来源组数来源变体（工作流来源 = 去重后的工作流数，远端 /
 *  本地来源 = 去重后的模型数）；其余 = 不同模型名数（#5712）。 */
export function modelTreeCountOf(node: ModelTreeNode): ModelTreeCount {
  /* 来源组：带 source、且不是「模型组下的模型节点」——模型节点带 modelName，
   * 它下面的来源子分组才把 modelName 留空。 */
  if (node.source !== undefined && node.modelName === undefined) {
    const values = new Set(leavesOf(node).map((entry) => entry.value));
    /* 磁盘 / 官方 / 云端的一条取值 = 一份工作流；远端 / 本地的一条 = 一个模型。
     * 按 value 去重让「同一工作流的 T2I + I2I」只算一份。 */
    const workflowSource =
      node.source === "disk" || node.source === "official" || node.source === "cloud";
    return { count: values.size, unit: workflowSource ? "工作流" : "模型" };
  }
  const names = new Set<string>();
  for (const entry of leavesOf(node)) {
    names.add(entry.modelName);
  }
  return { count: names.size, unit: "模型" };
}

/* ── 搜索 / 收藏 / 最近使用（#5717）────────────────────────────────────── */

/** 即时搜索：模型名片段、来源（中英文）、用途（中文 / 码）任一命中。 */
export function filterModelTreeEntries(
  entries: ReadonlyArray<ModelTreeEntry>,
  query: string,
): Array<ModelTreeEntry> {
  const keyword = normalizeNeedle(query);
  if (keyword === "") {
    return [...entries];
  }
  return entries.filter((entry) => {
    const hitSourceLabel =
      TREE_SOURCES.find((item) => item.id === entry.source)?.label ?? entry.source;
    /* 命中字段是域决定（模型名 / 显示名 / 用途 / 来源，中英文都收）；归一化与
     * 大小写不敏感判决走 ~/lib/list-filter 的唯一出口（P13）。 */
    return matchesNeedle(
      keyword,
      `${entry.modelName} ${entry.label} ${entry.kind} ${MODEL_TEST_KIND_LABELS[entry.kind]} ${entry.source} ${hitSourceLabel}`,
    );
  });
}

/** 按「用途 / 来源」多选集合过滤树条目（#6534）。空集合 = 该维什么都不显示；
 *  传满全部取值 = 该维不筛（等价「全部」）。两维取交集。 */
export function applyModelTreeFacets(
  entries: ReadonlyArray<ModelTreeEntry>,
  facets: { kinds: ReadonlyArray<ModelTestKind>; sources: ReadonlyArray<ModelTreeSource> },
): Array<ModelTreeEntry> {
  const kinds = new Set(facets.kinds);
  const sources = new Set(facets.sources);
  return entries.filter((entry) => kinds.has(entry.kind) && sources.has(entry.source));
}

/** 本地存储里的模型名清单（坏数据 / 非字符串一律丢弃，不抛）。 */
export function modelNameListFromStorage(raw: string | null): Array<string> {
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === "string" && item !== "");
  } catch {
    return [];
  }
}

/**
 * 把一份条目切成「收藏 / 最近使用」两块置顶页签（#5717 / #6361）。
 *
 * 两块之间互斥：已收藏的不再重复进最近使用。
 *
 * **这里不再产出「其余」那块**：曾经它用来把已置顶的条目从「模型」页签里摘走
 * （#6361 治「同一项显示两遍」），但摘除是按条目算的，没算「摘完这个用途还剩
 * 什么」—— 一个用途的全部条目都恰好进了最近使用，整组就静默消失，界面上只剩
 * 「对话」（实测：把最近使用设成两条图片工作流，图片分组即不见，而搜索仍能命中）。
 * 页签本来就是互斥视图，「模型」列全部、「最近使用」列其子集是正常语义，重叠
 * 不构成重复显示；重复显示的病根是**同一棵树里**叠一层置顶组，那由页签拆分解决。
 */
export function buildPinnedModelGroups(args: {
  entries: ReadonlyArray<ModelTreeEntry>;
  favorites: ReadonlyArray<string>;
  recent: ReadonlyArray<string>;
}): {
  favorites: ModelTreePinnedGroup;
  recent: ModelTreePinnedGroup;
} {
  const favoriteSet = new Set(args.favorites);
  const recentOnly = args.recent.filter((name) => !favoriteSet.has(name));
  const recentSet = new Set(recentOnly);
  return {
    favorites: {
      entries: args.entries.filter((entry) => favoriteSet.has(entry.modelName)),
      key: "pin:favorites",
      label: "收藏",
    },
    recent: {
      entries: args.entries.filter((entry) => recentSet.has(entry.modelName)),
      key: "pin:recent",
      label: "最近使用",
    },
  };
}

/** 收藏开关：已在列表里则移除，否则追加（保持插入顺序）。 */
export function toggleModelName(list: ReadonlyArray<string>, name: string): Array<string> {
  return list.includes(name) ? list.filter((item) => item !== name) : [...list, name];
}
/** 最近使用：移到最前、去重、只保留最近 `limit` 个。 */
export function pushRecentModel(
  list: ReadonlyArray<string>,
  name: string,
  limit = 6,
): Array<string> {
  return [name, ...list.filter((item) => item !== name)].slice(0, limit);
}
