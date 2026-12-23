"use client";

// 测试模型左栏树的工具条区块（从 ModelTestTree 抽出的纯展示组件）：
// 视图页签、搜索框、收藏 / 清除最近使用按钮、布局切换。状态与回调整理在
// ModelTestTree 里，这里只负责把控件摆出来。

import { Search, Star, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { cn } from "~/lib/utils";

import {
  MODEL_TREE_LAYOUTS,
  type ModelTreeLayoutId,
  type ModelTreePinnedGroup,
} from "./model-test-tree";

/** 左栏的视图页签：完整树 / 最近使用 / 收藏。最近使用与收藏各自独占一个
 *  页签，不再作为置顶组混在完整树里。 */
export type ModelTreeViewId = "all" | "favorites" | "recent";

export const MODEL_TREE_VIEWS: ReadonlyArray<{ id: ModelTreeViewId; label: string }> = [
  { id: "all", label: "模型" },
  { id: "recent", label: "最近使用" },
  { id: "favorites", label: "收藏" },
];

export const ModelTestTreeViewTabs = ({
  activeView,
  onSelect,
  pinned,
}: {
  activeView: ModelTreeViewId;
  onSelect: (view: ModelTreeViewId) => void;
  pinned: { favorites: ModelTreePinnedGroup; recent: ModelTreePinnedGroup };
}) => {
  return (
    /* 视图页签：最近使用 / 收藏各自独占一列，不再当置顶组混进完整树 ——
       那样同一模型会同时出现在顶部组和下面的完整树里，每项显示两遍。
       计数口径同分组头（不同模型名数，来源副本只算一个）。 */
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
              onSelect(item.id);
            }}
            selected={activeView === item.id}
            shape="pill"
          >
            {item.label}
            {item.id === "all" ? "" : ` ${String(count)}`}
          </SelectChip>
        );
      })}
    </div>
  );
};

export const ModelTestTreeSearchBar = ({
  query,
  onChange,
}: {
  onChange: (query: string) => void;
  query: string;
}) => {
  return (
    /* 搜索：搜索始终落在完整树上，命中路径自然展开（树由过滤后的条目重建）。 */
    <div className="relative">
      <Search
        aria-hidden
        className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
      />
      <Input
        aria-label="搜索模型"
        className="bg-surface-1 h-8 pl-8 text-xs"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="搜索模型、来源、用途…"
        value={query}
      />
    </div>
  );
};

export const ModelTestTreeActions = ({
  activePinnedIsRecent,
  hasSelectedEntry,
  onClearRecent,
  onToggleFavorite,
  recentCount,
  selectedFavorite,
}: {
  activePinnedIsRecent: boolean;
  hasSelectedEntry: boolean;
  onClearRecent: () => void;
  onToggleFavorite: () => void;
  recentCount: number;
  selectedFavorite: boolean;
}) => {
  if (!hasSelectedEntry && recentCount === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {hasSelectedEntry && (
        <Button
          aria-label={selectedFavorite ? "取消收藏当前模型" : "收藏当前模型"}
          className="text-2xs px-2"
          onClick={onToggleFavorite}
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
      {/* 「清除最近使用」只在那一列里有意义：完整树里不再有最近
          使用组，摆在上面会让人以为点一下能把模型从树上清掉。 */}
      {recentCount > 0 && activePinnedIsRecent && (
        <Button
          className="text-2xs px-2"
          onClick={onClearRecent}
          size="xs"
          type="button"
          variant="ghost"
        >
          <Trash2 className="size-4" data-icon="inline-start" />
          清除最近使用
        </Button>
      )}
    </div>
  );
};

export const ModelTestTreeLayoutTabs = ({
  layout,
  onSelect,
}: {
  layout: ModelTreeLayoutId;
  onSelect: (layout: ModelTreeLayoutId) => void;
}) => {
  return (
    /* 布局切换：三种布局共用同一份条目，就地挂在树上方。 */
    <div aria-label="切换树形布局" className="flex flex-wrap gap-1.5" role="radiogroup">
      {MODEL_TREE_LAYOUTS.map((l) => (
        <SelectChip
          key={l.id}
          onClick={() => {
            onSelect(l.id);
          }}
          selected={layout === l.id}
          shape="pill"
        >
          {l.label}
        </SelectChip>
      ))}
    </div>
  );
};
