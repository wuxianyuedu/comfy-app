"use client";

// ── 测试模型的页面树（ISSUE #4952）────────────────────────────────────────
// 「用途 / 模式 / 模型」三大项在左栏合并成一棵就地展开的树，不再藏在模型下拉
// 浮层里（#4916 只把下拉做成了树，页面结构没变）。三种布局共用同一份条目：
// - 按用途：用途 → 模式 → 模型 → 来源（单来源时折叠来源层；对话没有模式层）
// - 按来源：磁盘 / 官方 / 云端 / 远端 / 本地 → 用途 → 模式 → 模型
// - 按模型：模型名 → 模式 → 来源 → 模型叶（同模型同模式的多工作流都保留）
// 折叠交互与 a11y 交给 Disclosure（§16.2.4.13），缩进与引导线走 TreeChildren
// （§16.2.4.39）；树构建在 model-test-tree.ts、取数在 hooks/use-model-test-tree.ts，
// 本文件只管交互与渲染（§17 第③层：不出现 fetch / api.*）。

import { useMemo, useState } from "react";
import type { KeyboardEvent } from "react";

import { Skeleton } from "~/components/ui/skeleton";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { normalizeNeedle } from "~/lib/list-filter";
import { cn } from "~/lib/utils";

import type { ModelTestKind } from "./model-test-config";
import { ModelTreeFacetBar, useModelTreeFacets } from "./ModelTestFacets";
import {
  buildModelTree,
  buildPinnedModelGroups,
  buildPinnedTree,
  filterModelTreeEntries,
  MODEL_TREE_LAYOUTS,
  modelNameListFromStorage,
  pushRecentModel,
  toggleModelName,
  type ModelTreeEntry,
  type ModelTreeLayoutId,
  type ModelTreeNode,
  type ModelTreePinnedGroup,
} from "./model-test-tree";
import { moveModelTreeLeafFocus, renderModelTreeBranch } from "./ModelTestTreeBranch";
import { GeneratingBadge } from "./ModelTestTreeParts";
import {
  ModelTestTreeActions,
  ModelTestTreeLayoutTabs,
  ModelTestTreeSearchBar,
  ModelTestTreeViewTabs,
  MODEL_TREE_VIEWS,
  type ModelTreeViewId,
} from "./ModelTestTreeToolbar";

export { GeneratingBadge };

/** 布局偏好的本地持久化键（写不进就退化为会话内记忆，不致命）。 */
const LAYOUT_STORAGE_KEY = "comfyapp:model-test:tree-layout";
/** 收藏 / 最近使用的本地持久化键（#5717）。 */
const FAVORITES_STORAGE_KEY = "comfyapp:model-test:tree-favorites";
const RECENT_STORAGE_KEY = "comfyapp:model-test:tree-recent";
/** 左栏视图页签（#6361）：「模型 / 最近使用 / 收藏」三选一，也跟着持久化。 */
const VIEW_STORAGE_KEY = "comfyapp:model-test:tree-view";

function readStoredView(): ModelTreeViewId {
  const raw = readStorageItem(VIEW_STORAGE_KEY);
  return MODEL_TREE_VIEWS.find((v) => v.id === raw)?.id ?? "all";
}

function readStoredLayout(): ModelTreeLayoutId {
  /* 存取走 ~/lib/browser-storage 的收口（P25 硬闸：视图层不自写 localStorage）；
   * 没有浏览器 / 读不到 / 写不进都回落默认布局。 */
  const raw = readStorageItem(LAYOUT_STORAGE_KEY);
  return MODEL_TREE_LAYOUTS.find((l) => l.id === raw)?.id ?? "kind";
}

/** 空态文案：完整树 / 最近使用 / 收藏三种页签各自说清「为什么这里是空的」（#6361）。
 *  搜索优先 —— 有查询词时统一是「没有匹配」。 */
function emptyTreeHint(view: ModelTreeViewId, query: string): string {
  if (normalizeNeedle(query) !== "") {
    return "没有匹配的模型 —— 换个关键词或清空搜索。";
  }
  if (view === "recent") {
    return "还没有最近用过的模型 —— 在「模型」页签里选中一个模型，它就会出现在这里。";
  }
  if (view === "favorites") {
    return "还没有收藏 —— 选中模型后点「收藏当前模型」，它会单独收在这一列。";
  }
  return "还没有可测的模型 —— 到设置页 / 工作流库添加候选后这里会出现树形清单。";
}

export const ModelTestTree = ({
  className,
  currentKind,
  currentMode,
  entries,
  generatingModels,
  loading,
  onSelect,
  selectedValue,
}: {
  className?: string;
  /** 页面当前的用途 / 模式：叶子的选中态用它。 */
  currentKind: ModelTestKind;
  currentMode: string;
  entries: ReadonlyArray<ModelTreeEntry>;
  /** 正在生成的模型取值集合（打「生成中」徽标）。 */
  generatingModels: ReadonlySet<string>;
  loading: boolean;
  /** 选中一片叶子：把该叶子的 用途 / 模式 / 模型取值一起交回页面。 */
  onSelect: (kind: ModelTestKind, mode: string, value: string) => void;
  selectedValue: string;
}) => {
  const [layout, setLayoutState] = useState<ModelTreeLayoutId>(readStoredLayout);
  /* 展开表态（键 = 节点 key）。缺键的默认值 = 展开（与「模式契约」的模式导航
   * 同一口径：折叠是「先看别的」的临时动作，默认折着等于把候选藏起来）。 */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  /* 视图页签（#6361）：最近使用 / 收藏各自独占一列，偏好本地持久化；写不进
   * 就退化为会话内记忆。 */
  const [view, setViewState] = useState<ModelTreeViewId>(readStoredView);
  /* 搜索 / 收藏 / 最近使用（#5717）：全部本地状态 + browser-storage 持久化，
   * 不改候选协议。 */
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Array<string>>(() =>
    modelNameListFromStorage(readStorageItem(FAVORITES_STORAGE_KEY)),
  );
  const [recent, setRecent] = useState<Array<string>>(() =>
    modelNameListFromStorage(readStorageItem(RECENT_STORAGE_KEY)),
  );
  /* 来源 / 用途多选筛选（#6534）：默认全勾（= 显示全部），本地持久化；可见条目由 hook 收窄。 */
  const { applyFacets, facets, visibleEntries } = useModelTreeFacets(entries);

  /* 「最近使用 / 收藏」是两块置顶页签（#6361 拆页签、#6440 定口径）：页签之间
     互斥视图，所以「模型」页签**照旧列全部条目** —— 曾经这里用 `pinned.rest`
     把已置顶的条目从模型页签摘走，摘除按条目算、没算「摘完这个用途还剩什么」，
     于是一个用途的全部条目恰好都在最近使用时整组静默消失（界面上只剩「对话」，
     而搜索仍能命中）。重复显示的病根是**同一棵树里**叠一层置顶组，那由页签
     拆分解决，不需要摘除。 */
  const pinned = useMemo(
    () => buildPinnedModelGroups({ entries: visibleEntries, favorites, recent }),
    [visibleEntries, favorites, recent],
  );
  const activePinned: ModelTreePinnedGroup | undefined =
    view === "recent" ? pinned.recent : view === "favorites" ? pinned.favorites : undefined;

  const tree = useMemo(() => {
    if (normalizeNeedle(query) !== "") {
      /* 搜索始终落在（facet 收窄后的）完整树上：命中路径全展开，与当前页签无关 —— 在「最近使用」
       * 里搜一个没在最近用过的模型，不该什么都不出来。 */
      return buildModelTree(layout, filterModelTreeEntries(visibleEntries, query));
    }
    if (activePinned !== undefined) {
      return buildPinnedTree(layout, activePinned);
    }
    return buildModelTree(layout, visibleEntries);
  }, [activePinned, visibleEntries, layout, query]);

  const selectedEntry = useMemo(
    () =>
      entries.find(
        (entry) =>
          entry.value === selectedValue && entry.kind === currentKind && entry.mode === currentMode,
      ),
    [currentKind, currentMode, entries, selectedValue],
  );
  const selectedFavorite =
    selectedEntry !== undefined && favorites.includes(selectedEntry.modelName);

  const toggleSelectedFavorite = () => {
    if (selectedEntry === undefined) {
      return;
    }
    const next = toggleModelName(favorites, selectedEntry.modelName);
    setFavorites(next);
    writeStorageItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
  };
  const clearRecent = () => {
    setRecent([]);
    writeStorageItem(RECENT_STORAGE_KEY, "[]");
  };

  /* 单选组的 roving tabindex（#5714）：整棵树只有一个 Tab 停点 —— 当前选中的
   * 叶子；没有选中（或选中的叶子在折叠组里）时落在第一片可见叶子上。 */
  /* 本次渲染的叶子顺序（DOM 顺序）：方向键据此从当前叶子推进到下一片。
   * 普通渲染期数组（不是 state）—— 它在事件发生前已填满，不触发额外渲染。 */
  const leavesInOrder: Array<ModelTreeEntry> = [];
  const selectedVisible = useMemo(() => {
    const matches = (entry: ModelTreeEntry) =>
      entry.value === selectedValue && entry.kind === currentKind && entry.mode === currentMode;
    const walk = (node: ModelTreeNode): boolean => {
      if (node.entry !== undefined) {
        return matches(node.entry);
      }
      if (!(expanded[node.key] ?? true)) {
        return false;
      }
      return node.children.some(walk);
    };
    return tree.some(walk);
  }, [tree, expanded, selectedValue, currentKind, currentMode]);

  const setView = (next: ModelTreeViewId) => {
    setViewState(next);
    /* 换页签 = 换可见条目集合，旧表态不作数。写失败只当本次会话内有效。 */
    setExpanded({});
    writeStorageItem(VIEW_STORAGE_KEY, next);
  };

  const setLayout = (next: ModelTreeLayoutId) => {
    setLayoutState(next);
    /* 换布局 = 换键空间，旧表态不作数。写失败（隐私模式 / 配额）只当本次
     * 会话内有效，静默即可。 */
    setExpanded({});
    writeStorageItem(LAYOUT_STORAGE_KEY, next);
  };

  /* 三种布局的叶子都自带用途 / 模式 / 取值：点一次就把三态一起回填。
   * 同时把模型记进「最近使用」（本地持久化，按真实选择更新）。 */
  const handleLeafClick = (entry: ModelTreeEntry) => {
    onSelect(entry.kind, entry.mode, entry.value);
    const next = pushRecentModel(recent, entry.modelName);
    setRecent(next);
    writeStorageItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  };

  /* 单选组方向键（APG radio group）的实现在 ModelTestTreeBranch，
     这里只把当前渲染的 DOM 引用与叶子顺序交过去。 */
  const handleLeafKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const group = event.currentTarget.closest<HTMLElement>('[role="radiogroup"]');
    moveModelTreeLeafFocus(event, group, leavesInOrder, onSelect);
  };

  /* 递归渲染的共享上下文（渲染实现见 ModelTestTreeBranch）：叶子顺序数组
     在本次渲染期填满，方向键据此推进。 */
  const branchContext = {
    currentKind,
    currentMode,
    expanded,
    generatingModels,
    layout,
    leavesInOrder,
    onLeafClick: handleLeafClick,
    onLeafKeyDown: handleLeafKeyDown,
    onToggleExpand: (key: string, open: boolean) => {
      setExpanded((prev) => ({ ...prev, [key]: !open }));
    },
    selectedValue,
    selectedVisible,
  };
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <ModelTestTreeViewTabs activeView={view} onSelect={setView} pinned={pinned} />
      <ModelTestTreeSearchBar onChange={setQuery} query={query} />
      {/* 来源 / 用途多选筛选（#6534）：只显示勾选集合，默认全勾。计数取全量条目（每档有多少看得见）。 */}
      <ModelTreeFacetBar entries={entries} facets={facets} onChange={applyFacets} />
      <ModelTestTreeActions
        activePinnedIsRecent={activePinned === pinned.recent}
        hasSelectedEntry={selectedEntry !== undefined}
        onClearRecent={clearRecent}
        onToggleFavorite={toggleSelectedFavorite}
        recentCount={recent.length}
        selectedFavorite={selectedFavorite}
      />
      <ModelTestTreeLayoutTabs layout={layout} onSelect={setLayout} />
      {loading ? (
        <div aria-label="加载中" className="flex flex-col gap-2" role="status">
          {[0, 1, 2].map((i) => (
            <Skeleton className="h-8 w-full rounded-lg" key={i} />
          ))}
        </div>
      ) : tree.length === 0 ? (
        <p className="text-ink-muted px-2 py-1.5 text-xs leading-relaxed">
          {entries.length > 0 && visibleEntries.length === 0
            ? "当前筛选把候选都藏起来了 —— 放宽「来源 / 用途」多选，或点全选。"
            : emptyTreeHint(view, query)}
        </p>
      ) : (
        /* 不自建滚动（ISSUE #4997 静态栏口径 / #5622）：这一列的高度随内容走，
           `overflow-y-auto` 只是给吸顶分组头造了一个**不会滚动的 scrollport** ——
           钉住的标签就永远钉不住。滚动交给页面那一层，吸顶相对页面滚动区生效。 */
        <div aria-label="用途 / 模式 / 模型树" className="pr-0.5" role="radiogroup">
          {tree.map((node) => renderModelTreeBranch(node, 0, branchContext))}
        </div>
      )}
    </div>
  );
};
