"use client";

import { Gauge, RefreshCw, Search, Sparkles, UserPlus, Wand2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { CHARACTER_STATUS_FILTERS, type CharacterStatusFilter } from "./character-status";

export type CharacterLibraryToolbarProps = {
  generating: boolean;
  onCreate: () => void;
  onGenerate: () => void;
  onOpenSeed: () => void;
  onScoreAll: () => void;
  onSearchChange: (value: string) => void;
  onSelectingToggle: () => void;
  onStatusChange: (status: CharacterStatusFilter) => void;
  onSyncNow: () => void;
  q: string;
  scoring: boolean;
  selectedCount: number;
  selectingCharacters: boolean;
  status: CharacterStatusFilter;
  statusCounts: Record<string, number>;
};

/** 角色库工具行：关键词搜索 + 状态档 + 选择模式 / 生成进度 / 打分 / 新建 / 预置 / 批量生图。 */
export const CharacterLibraryToolbar = ({
  generating,
  onCreate,
  onGenerate,
  onOpenSeed,
  onScoreAll,
  onSearchChange,
  onSelectingToggle,
  onStatusChange,
  onSyncNow,
  q,
  scoring,
  selectedCount,
  selectingCharacters,
  status,
  statusCounts,
}: CharacterLibraryToolbarProps) => {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="relative w-56">
        <Search
          aria-hidden
          className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
        />
        <Input
          aria-label="搜索角色"
          className="h-8 pl-8 text-xs"
          onChange={(event) => {
            onSearchChange(event.target.value);
          }}
          placeholder="搜索名字、原型、描述…"
          value={q}
        />
      </div>
      <div aria-label="按状态筛选" className="flex flex-wrap gap-1.5" role="radiogroup">
        {CHARACTER_STATUS_FILTERS.map((option) => (
          <SelectChip
            key={option.key}
            onClick={() => {
              onStatusChange(option.key);
            }}
            selected={status === option.key}
            shape="pill"
          >
            <span>
              {option.label}
              {option.key !== "all" && statusCounts[option.key] !== undefined
                ? ` ${statusCounts[option.key]}`
                : ""}
            </span>
          </SelectChip>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <SelectChip onClick={onSelectingToggle} selected={selectingCharacters} shape="pill">
          <span>{selectingCharacters ? `已选 ${selectedCount} 个角色` : "选择角色"}</span>
        </SelectChip>
        {generating ? (
          <Button onClick={onSyncNow} size="sm" type="button" variant="outline">
            <RefreshCw aria-hidden className="size-4" data-icon="inline-start" />
            同步进度（每 5 秒自动）
          </Button>
        ) : null}
        <Button disabled={scoring} onClick={onScoreAll} size="sm" type="button" variant="ghost">
          <Gauge aria-hidden className="size-4" data-icon="inline-start" />
          {scoring ? "打分中…" : "质量打分"}
        </Button>
        <Button onClick={onCreate} size="sm" type="button" variant="ghost">
          <UserPlus aria-hidden className="size-4" data-icon="inline-start" />
          新建角色
        </Button>
        <Button onClick={onOpenSeed} size="sm" type="button" variant="ghost">
          <Sparkles aria-hidden className="size-4" data-icon="inline-start" />
          预置角色
        </Button>
        <Button
          disabled={selectingCharacters && selectedCount === 0}
          onClick={onGenerate}
          size="sm"
          type="button"
        >
          <Wand2 aria-hidden className="size-4" data-icon="inline-start" />
          {selectingCharacters ? `批量生图（${selectedCount}）` : "批量生图"}
        </Button>
      </div>
    </div>
  );
};
