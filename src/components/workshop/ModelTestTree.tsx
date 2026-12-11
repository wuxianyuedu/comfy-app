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

import { useCallback, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Search, Star, Trash2 } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { Skeleton } from "~/components/ui/skeleton";
import { SourceTag } from "~/components/ui/source-tag";
import { StatusDot } from "~/components/ui/status-dot";
import { stickyTreeHeaderClass, TreeChildren } from "~/components/ui/tree-rows";
import { TruncatedText } from "~/components/ui/truncated-text";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { isRecord } from "~/lib/is-record";
import { isKeyIn } from "~/lib/keyboard";
import { normalizeNeedle } from "~/lib/list-filter";
import { cn } from "~/lib/utils";
import { MultiSelectMenu } from "~/components/ui/multi-select-menu";

import { MODEL_TEST_KINDS, MODEL_TEST_KIND_LABELS, type ModelTestKind } from "./model-test-config";
import {
  applyModelTreeFacets,
  buildModelTree,
  buildPinnedModelGroups,
  buildPinnedTree,
  filterModelTreeEntries,
  MODEL_TREE_LAYOUTS,
  modelNameListFromStorage,
  modelTreeCountOf,
  pushRecentModel,
  toggleModelName,
  TREE_SOURCES,
  type ModelTreeEntry,
  type ModelTreeLayoutId,
  type ModelTreeNode,
  type ModelTreePinnedGroup,
  type ModelTreeSource,
} from "./model-test-tree";

/** 布局偏好的本地持久化键（写不进就退化为会话内记忆，不致命）。 */
const LAYOUT_STORAGE_KEY = "comfyapp:model-test:tree-layout";
/** 收藏 / 最近使用的本地持久化键（#5717）。 */
const FAVORITES_STORAGE_KEY = "comfyapp:model-test:tree-favorites";
const RECENT_STORAGE_KEY = "comfyapp:model-test:tree-recent";
/** 来源 / 用途多选筛选的本地持久化键（#6534）。 */
const FACETS_STORAGE_KEY = "comfyapp:model-test:tree-facets";
/** 左栏视图页签（#6361）：「模型 / 最近使用 / 收藏」三选一，也跟着持久化。 */
const VIEW_STORAGE_KEY = "comfyapp:model-test:tree-view";

/** 左栏的视图页签：完整树 / 最近使用 / 收藏。最近使用与收藏各自独占一个
 *  页签，不再作为置顶组混在完整树里（#6361）。 */
type ModelTreeViewId = "all" | "favorites" | "recent";

const MODEL_TREE_VIEWS: ReadonlyArray<{ id: ModelTreeViewId; label: string }> = [
  { id: "all", label: "模型" },
  { id: "recent", label: "最近使用" },
  { id: "favorites", label: "收藏" },
];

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

/** 来源 / 用途多选集合（#6534）。 */
type ModelTreeFacets = { kinds: Array<ModelTestKind>; sources: Array<ModelTreeSource> };

const ALL_FACETS = (): ModelTreeFacets => ({
  kinds: [...MODEL_TEST_KINDS],
  sources: TREE_SOURCES.map((item) => item.id),
});

const isModelTestKind = (value: unknown): value is ModelTestKind =>
  typeof value === "string" && (MODEL_TEST_KINDS as ReadonlyArray<string>).includes(value);
const isModelTreeSource = (value: unknown): value is ModelTreeSource =>
  typeof value === "string" && TREE_SOURCES.some((item) => item.id === value);

/** 来源 / 用途多选筛选的本地恢复（#6534）：坏数据 / 缺项一律回落「全勾」（= 显示全部）。
 *  只认取值空间内的项，脏值丢弃。 */
function readStoredFacets(): ModelTreeFacets {
  const all = ALL_FACETS();
  const raw = readStorageItem(FACETS_STORAGE_KEY);
  if (raw === null) {
    return all;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return all;
    }
    return {
      kinds: Array.isArray(parsed.kinds) ? parsed.kinds.filter(isModelTestKind) : all.kinds,
      sources: Array.isArray(parsed.sources)
        ? parsed.sources.filter(isModelTreeSource)
        : all.sources,
    };
  } catch {
    return all;
  }
}

/** 「生成中」徽标（ISSUE #4838 同款形态的省空间版，本轮）：可见只剩一颗呼吸圆点
 *  （分组级再带一个数量），「生成中」三个字收进 `aria-label` 留给读屏 —— 左栏窄，
 *  文字占横向空间。走 `ui/badge` + `ui/status-dot`（§16.2.4 棘轮）。 */
export function GeneratingBadge({ className, count }: { className?: string; count?: number }) {
  return (
    <Badge
      aria-label={count === undefined ? "生成中" : `${count} 个生成中`}
      className={className}
      size="pill-md"
      tone="warning"
    >
      <StatusDot pulse sizeClass="size-1.5" state="busy" />
      {count === undefined ? null : <span className="tabular-nums">{count}</span>}
    </Badge>
  );
}

/** 该节点子树里正在生成的**不同取值**数（分组节点的「N 生成中」徽标）。 */
function generatingCount(node: ModelTreeNode, generatingModels: ReadonlySet<string>): number {
  const values = new Set<string>();
  const walk = (current: ModelTreeNode) => {
    if (current.entry !== undefined) {
      if (generatingModels.has(current.entry.value)) {
        values.add(current.entry.value);
      }
      return;
    }
    current.children.forEach(walk);
  };
  walk(node);
  return values.size;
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

/** 来源 / 用途多选筛选：状态 + 落盘 + 可见条目（#6534）。抽成 hook 让 ModelTestTree 主体
 *  不撑破函数长度硬闸（§12.13）。 */
function useModelTreeFacets(entries: ReadonlyArray<ModelTreeEntry>) {
  const [facets, setFacets] = useState(readStoredFacets);
  const applyFacets = useCallback((next: ModelTreeFacets) => {
    setFacets(next);
    writeStorageItem(FACETS_STORAGE_KEY, JSON.stringify(next));
  }, []);
  const visibleEntries = useMemo(() => applyModelTreeFacets(entries, facets), [entries, facets]);
  return { applyFacets, facets, visibleEntries };
}

/** 稳定选项清单（§5225 G 档：不在渲染期现建 options 数组）；计数走 counts 映射。 */
const FACET_SOURCE_OPTIONS = TREE_SOURCES.map((item) => ({ label: item.label, value: item.id }));
const FACET_KIND_OPTIONS = MODEL_TEST_KINDS.map((kind) => ({
  label: MODEL_TEST_KIND_LABELS[kind],
  value: kind,
}));

/** 左栏「来源 / 用途」多选筛选条（#6534）：只显示勾选集合，默认全勾；计数取全量条目。 */
const ModelTreeFacetBar = ({
  entries,
  facets,
  onChange,
}: {
  entries: ReadonlyArray<ModelTreeEntry>;
  facets: ModelTreeFacets;
  onChange: (next: ModelTreeFacets) => void;
}) => {
  const sourceCounts: Record<string, number> = {};
  const kindCounts: Record<string, number> = {};
  for (const entry of entries) {
    sourceCounts[entry.source] = (sourceCounts[entry.source] ?? 0) + 1;
    kindCounts[entry.kind] = (kindCounts[entry.kind] ?? 0) + 1;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选模型"
        counts={sourceCounts}
        onChange={(next) => {
          onChange({ ...facets, sources: next.filter(isModelTreeSource) });
        }}
        options={FACET_SOURCE_OPTIONS}
        popoverMinWidth={150}
        selected={facets.sources}
      />
      <MultiSelectMenu
        allLabel="全部用途"
        aria-label="按用途筛选模型"
        counts={kindCounts}
        onChange={(next) => {
          onChange({ ...facets, kinds: next.filter(isModelTestKind) });
        }}
        options={FACET_KIND_OPTIONS}
        popoverMinWidth={150}
        selected={facets.kinds}
      />
    </div>
  );
};

export function ModelTestTree({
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
}) {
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
  const groupRef = useRef<HTMLDivElement | null>(null);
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

  /* 单选组方向键（#5714，APG radio group）：四向 + Home / End 在**可见叶子**
   * 之间移动并同时选中（选择跟随焦点）。分组展开 / 折叠按钮不在 `[role=radio]`
   * 集合里，仍按 Tab 顺序可达；方向键不抢它们的焦点。 */
  const handleLeafKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const handledKeys = ["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp", "Home", "End"];
    if (!isKeyIn(event.key, handledKeys)) {
      return;
    }
    const group = groupRef.current;
    if (group === null) {
      return;
    }
    const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
    const index = radios.indexOf(event.currentTarget);
    if (index === -1) {
      return;
    }
    event.preventDefault();
    let nextIndex: number;
    if (isKeyIn(event.key, ["Home"])) {
      nextIndex = 0;
    } else if (isKeyIn(event.key, ["End"])) {
      nextIndex = radios.length - 1;
    } else if (isKeyIn(event.key, ["ArrowDown", "ArrowRight"])) {
      nextIndex = (index + 1) % radios.length;
    } else {
      nextIndex = (index - 1 + radios.length) % radios.length;
    }
    const nextEntry = leavesInOrder[nextIndex];
    const nextRadio = radios[nextIndex];
    if (nextEntry === undefined || nextRadio === undefined) {
      return;
    }
    nextRadio.focus();
    /* 方向键只回填三态，不改写「最近使用」：它在每次选择后会把该模型提到置顶组，
     * 树随即重排、刚聚焦的叶子被卸载（#5714 的焦点跟随契约当场断掉）。「最近使用」
     * 记录的是点选（handleLeafClick 里的那一路）。 */
    onSelect(nextEntry.kind, nextEntry.mode, nextEntry.value);
  };

  /* 递归渲染：分组节点 = Disclosure（chevron + 计数），叶子 = 可选按钮。
     普通函数（非组件）递归，避免内联组件每轮重挂。 */
  const renderBranch = (node: ModelTreeNode, depth: number): ReactNode => {
    const entry = node.entry;
    if (entry !== undefined) {
      /* 同一取值会挂多片叶子（多模式 / 多工作流）：只亮「当前用途 + 模式」
         那一片，与页面的会话格对得上。 */
      const selected =
        entry.value === selectedValue && entry.kind === currentKind && entry.mode === currentMode;
      leavesInOrder.push(entry);
      /* roving tabindex（#5714）：选中叶子是唯一 Tab 停点；没有可见选中时
       * 第一片可见叶子兜底，保证 Tab 能一次进入树。 */
      const tabIndex = selected || (!selectedVisible && leavesInOrder.length === 1) ? 0 : -1;
      /* #6503：叶子标签本身就是来源名（asLeaf 折叠）、或来源已由顶层分组承担
         （按来源布局）时，不再重复挂同一枚来源徽标；其余（对话列的远端 / 本地）
         来源未被任何祖先分组表达，保留徽标便于扫读。 */
      const showSourceBadge = node.labelIsSource !== true && layout !== "source";
      /* 叶子是密集列表行：用 11px 具名档（text-2xs），否则长模型名（如
       * MiniMax H3 Image）在侧栏里会被截成省略号（#5082）。 */
      return (
        <Button
          aria-checked={selected}
          className={cn(
            "h-auto w-full justify-start gap-1.5 rounded-md px-2 py-1.5 font-normal",
            /* 选中态 = 一圈品牌色框（ISSUE #5405 第三轮 / #5454）：树是密集列表，
               整行品牌浅底读起来就是「一片紫」。 */
            selected ? "u-selection text-ink" : "text-ink-muted hover:bg-subtle hover:text-ink",
          )}
          data-model-value={entry.value}
          data-tree-key={node.key}
          key={node.key}
          onClick={() => {
            handleLeafClick(entry);
          }}
          onKeyDown={handleLeafKeyDown}
          role="radio"
          tabIndex={tabIndex}
          variant="ghost"
        >
          <TruncatedText className="text-2xs min-w-0 flex-1 truncate text-left">
            {node.label}
          </TruncatedText>
          {generatingModels.has(entry.value) && <GeneratingBadge />}
          {showSourceBadge ? (
            entry.source === "remote" || entry.source === "local" ? (
              <Badge size="pill-md" tone="neutral">
                {entry.source === "remote" ? "远端" : "本地"}
              </Badge>
            ) : (
              <SourceTag source={entry.source} />
            )
          ) : null}
        </Button>
      );
    }
    const open = expanded[node.key] ?? true;
    const running = generatingCount(node, generatingModels);
    /* 计数口径按节点角色分开（#5712）：模型 / 模式 / 用途组数**不同模型名**，
     * 来源组数工作流变体 —— 同一模型挂磁盘 / 官方 / 云端三条工作流时，模型组
     * 显示 1，来源组显示各自的 1 工作流，不再把来源副本当成多个模型。 */
    const nodeCount = modelTreeCountOf(node);
    /* 模型名级（聚合同名候选的那一层，label 就是模型名）不再显示「N 模型」计数
       （本轮）：它本就代表一个模型，计数冗余，且模型名占的空间有限，让位给名字。
       用途 / 模式 / 来源级仍按 #5712 口径计数。 */
    const isModelNameNode = node.modelName !== undefined && node.mode === undefined;
    return (
      <Disclosure
        className={cn(
          /* 分组头吸顶（ISSUE #5622）：一级钉在显示区顶、二级叠在一级下沿 ——
             长分组滚下去之后仍读得出这一片项目属于哪个用途 / 模式。底色取卡片底
             （本件的外壳恒为 `SectionCard`），否则滚过去的行会从标签下面透出来。 */
          stickyTreeHeaderClass(depth, "bg-surface"),
          "rounded-md px-2 py-1.5 hover:bg-subtle",
          depth === 0 ? "text-ink text-xs font-semibold" : "text-ink-muted text-xs font-medium",
        )}
        key={node.key}
        marker="chevron"
        onOpenChange={() => {
          setExpanded((prev) => ({ ...prev, [node.key]: !open }));
        }}
        open={open}
        panelClassName="mb-1"
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-1.5" data-tree-key={node.key}>
            <TruncatedText className="min-w-0 flex-1 truncate text-left">
              {node.label}
            </TruncatedText>
            {running > 0 && <GeneratingBadge count={running} />}
            {!isModelNameNode && (
              <span className="text-ink-muted text-2xs shrink-0 tabular-nums">
                {nodeCount.count} {nodeCount.unit}
              </span>
            )}
          </span>
        }
      >
        <TreeChildren className="flex flex-col gap-0.5" depth={depth + 1}>
          {node.children.map((child) => renderBranch(child, depth + 1))}
        </TreeChildren>
      </Disclosure>
    );
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {/* 视图页签（#6361）：最近使用 / 收藏各自独占一列，不再当置顶组混进
          完整树 —— 那样同一模型会同时出现在顶部组和下面的完整树里，每项显示
          两遍。计数口径同分组头（不同模型名数，来源副本只算一个）。 */}
      <div aria-label="切换模型视图" className="flex flex-wrap gap-1.5" role="radiogroup">
        {MODEL_TREE_VIEWS.map((item) => {
          const groupEntries =
            item.id === "recent"
              ? pinned.recent.entries
              : item.id === "favorites"
                ? pinned.favorites.entries
                : [];
          const count = new Set(groupEntries.map((entry) => entry.modelName)).size;
          return (
            <SelectChip
              key={item.id}
              onClick={() => {
                setView(item.id);
              }}
              selected={view === item.id}
              shape="pill"
            >
              {item.label}
              {item.id === "all" ? "" : ` ${String(count)}`}
            </SelectChip>
          );
        })}
      </div>
      {/* 搜索（#5717）：搜索始终落在完整树上，命中路径自然展开（树由过滤后的
          条目重建）。 */}
      <div className="relative">
        <Search
          aria-hidden
          className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
        />
        <Input
          aria-label="搜索模型"
          className="bg-surface-1 h-8 pl-8 text-xs"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          placeholder="搜索模型、来源、用途…"
          value={query}
        />
      </div>
      {/* 来源 / 用途多选筛选（#6534）：只显示勾选集合，默认全勾。计数取全量条目（每档有多少看得见）。 */}
      <ModelTreeFacetBar entries={entries} facets={facets} onChange={applyFacets} />
      {(selectedEntry !== undefined || recent.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedEntry !== undefined && (
            <Button
              aria-label={selectedFavorite ? "取消收藏当前模型" : "收藏当前模型"}
              className="text-2xs px-2"
              onClick={toggleSelectedFavorite}
              size="xs"
              type="button"
              variant="outline"
            >
              <Star
                className={cn("size-4", selectedFavorite && "fill-current")}
                data-icon="inline-start"
              />
              {selectedFavorite ? "取消收藏" : "收藏当前模型"}
            </Button>
          )}
          {/* 「清除最近使用」只在那一列里有意义（#6361）：完整树里不再有最近
              使用组，摆在上面会让人以为点一下能把模型从树上清掉。 */}
          {recent.length > 0 && activePinned === pinned.recent && (
            <Button
              className="text-2xs px-2"
              onClick={clearRecent}
              size="xs"
              type="button"
              variant="ghost"
            >
              <Trash2 className="size-4" data-icon="inline-start" />
              清除最近使用
            </Button>
          )}
        </div>
      )}
      {/* 布局切换：三种布局共用同一份条目（#4916），就地挂在树上方。 */}
      <div aria-label="切换树形布局" className="flex flex-wrap gap-1.5" role="radiogroup">
        {MODEL_TREE_LAYOUTS.map((l) => (
          <SelectChip
            key={l.id}
            onClick={() => {
              setLayout(l.id);
            }}
            selected={layout === l.id}
            shape="pill"
          >
            {l.label}
          </SelectChip>
        ))}
      </div>
      {loading ? (
        <div aria-label="加载中" className="flex flex-col gap-2" role="status">
          {[0, 1, 2].map((i) => (
            <Skeleton className="h-8 w-full rounded-lg" key={i} />
          ))}
        </div>
      ) : tree.length === 0 ? (
        <p className="text-muted-foreground px-2 py-1.5 text-xs leading-relaxed">
          {entries.length > 0 && visibleEntries.length === 0
            ? "当前筛选把候选都藏起来了 —— 放宽「来源 / 用途」多选，或点全选。"
            : emptyTreeHint(view, query)}
        </p>
      ) : (
        /* 不自建滚动（ISSUE #4997 静态栏口径 / #5622）：这一列的高度随内容走，
           `overflow-y-auto` 只是给吸顶分组头造了一个**不会滚动的 scrollport** ——
           钉住的标签就永远钉不住。滚动交给页面那一层，吸顶相对页面滚动区生效。 */
        <div aria-label="用途 / 模式 / 模型树" className="pr-0.5" ref={groupRef} role="radiogroup">
          {tree.map((node) => renderBranch(node, 0))}
        </div>
      )}
    </div>
  );
}
