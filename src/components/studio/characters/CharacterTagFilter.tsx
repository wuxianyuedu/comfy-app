"use client";

// 角色库标签筛选行（#5816）：默认只展示高频前 N 枚 + 「更多标签」，可搜索
// 标签名（已选标签恒可见）、一键清空已选；展开状态本地记忆。
// 从 CharacterLibrary 拆出（§12.13 函数长度硬闸），自身只持展示状态。
import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";

import { buildTagChips, TAG_FILTER_COLLAPSED, visibleTagChips, type TagFacet } from "./tag-chips";

/** 标签行展开状态的本地记忆键。 */
const TAG_EXPANDED_KEY = "comfyapp:characters:tags-expanded";

export const CharacterTagFilter = ({
  onClear,
  onToggle,
  selectedTags,
  tagFacets,
}: {
  onClear: () => void;
  onToggle: (tag: string) => void;
  selectedTags: ReadonlyArray<string>;
  tagFacets: ReadonlyArray<TagFacet>;
}) => {
  const chips = useMemo(() => buildTagChips(tagFacets, selectedTags), [selectedTags, tagFacets]);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => readStorageItem(TAG_EXPANDED_KEY) === "1");
  const visibleTags = useMemo(
    () => visibleTagChips(chips, { expanded, query, selectedTags }),
    [chips, expanded, query, selectedTags],
  );
  const canExpand = chips.length > TAG_FILTER_COLLAPSED;
  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    writeStorageItem(TAG_EXPANDED_KEY, next ? "1" : "0");
  };

  if (chips.length === 0) {
    return null;
  }

  return (
    <div className="mb-4 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-44 max-w-full">
          <Search
            aria-hidden
            className="text-ink-fainter pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2"
          />
          <Input
            aria-label="搜索标签"
            className="h-7 pl-7 text-xs"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="搜索标签…"
            value={query}
          />
        </div>
        {canExpand && (
          <Button
            className="text-2xs h-7 px-2"
            onClick={toggleExpanded}
            size="xs"
            type="button"
            variant="outline"
          >
            {expanded ? "收起标签" : `更多标签（${String(chips.length)}）`}
          </Button>
        )}
        {selectedTags.length > 0 && (
          <Button
            className="text-2xs h-7 px-2"
            onClick={onClear}
            size="xs"
            type="button"
            variant="ghost"
          >
            清空已选（{String(selectedTags.length)}）
          </Button>
        )}
      </div>
      <div
        aria-label="按标签筛选"
        className="custom-scrollbar flex flex-wrap gap-1.5 overflow-y-auto"
      >
        {visibleTags.map((chip) => (
          <SelectChip
            key={chip.tag}
            onClick={() => {
              onToggle(chip.tag);
            }}
            selected={selectedTags.includes(chip.tag)}
            shape="pill"
          >
            <span>
              {chip.tag}
              {chip.count > 0 ? ` ${chip.count}` : ""}
            </span>
          </SelectChip>
        ))}
      </div>
    </div>
  );
};
