"use client";

// ── 「模式契约」的模式选择导航：**一棵竖向的树**（规范 17 §17.2 第③层）。父行 = 输出类别（弱一档、可折叠），子行 = 模式（`aria-checked` 标当前）；
// 缩进与引导线由 `~/components/ui/tree-rows` 给全（§16.2.4.39，P36 硬闸）。
// 模式清单与展示名取生效注册表（含新增 / 改名 / 删除）；新增、删除走就地表单与行内确认，
// 保存链路收在 controller 里（自动保存到应用本机，开发检出可再写回项目基线）。

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";

import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { Button } from "~/components/ui/button";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { Input } from "~/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";

import { contractModeTree } from "../mode-contract-config";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import type { NewModeArgs } from "../hooks/use-mode-contract-modes";
import { ModeContractCreateForm } from "./ModeContractCreateForm";
import { ModeContractModeTree } from "./ModeContractModeTree";

/** 模式级增删改的入口组（一处收口，避免导航 props 超过 12 个）。 */
type ModeNavActions = {
  busy: boolean;
  clearError: () => void;
  error: string | null;
  onCreate: (args: NewModeArgs) => Promise<boolean>;
  onDelete: (mode: string) => Promise<boolean>;
};

export const ModeContractModeNav = ({
  activeMode,
  contracts,
  modeActions,
  onBatchApply,
  onBatchReset,
  onSelect,
  storedCustomized,
  unsavedMode = null,
  usage,
}: {
  /** 当前选中的模式码（null = 未选）。 */
  activeMode: string | null;
  /** 生效注册表（有它时按契约的中文名 / 类别分组，含新增、改名与删除）。 */
  contracts?: ReadonlyArray<ModeContract>;
  /** 新增 / 删除模式的动作与反馈。 */
  modeActions?: ModeNavActions;
  /** 批量把当前契约应用到选中的模式。 */
  onBatchApply?: (modes: ReadonlyArray<string>) => void;
  /** 批量还原选中的模式。 */
  onBatchReset?: (modes: ReadonlyArray<string>) => void;
  /** 选一个模式。 */
  onSelect: (mode: string) => void;
  /** 注册表里已被用户改过的模式（标「已改」）。 */
  storedCustomized: (mode: string) => boolean;
  /** 有未保存草稿的模式码（null = 没有）。 */
  unsavedMode?: string | null;
  /** 每个模式的使用量（与影响面区块同一份数字）。 */
  usage: ReadonlyMap<string, ModeUsage>;
}) => {
  /* 类别 → 是否展开。初始全部展开（把每个类别先表一次态），收起是「先看别的
     类别」的临时动作，默认折着等于把当前模式藏起来。 */
  const groups = useMemo(() => contractModeTree(contracts), [contracts]);
  const categoryExpansion = useExpansionSet(
    Object.fromEntries(contractModeTree().map((g) => [g.category, true])),
  );
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "modified" | "used">("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const toggleSelected = (code: string) => {
    setSelected((prev) =>
      prev.has(code) ? new Set([...prev].filter((x) => x !== code)) : new Set([...prev, code]),
    );
  };
  /* 搜索 / 筛选只改「显示哪几行」，不改当前选中模式；清空后恢复整棵树。 */
  const shownGroups = useMemo(() => {
    const needle = normalizeNeedle(search);
    return groups
      .map((group) => ({
        ...group,
        modes: group.modes.filter((t) => {
          if (filter === "modified" && !storedCustomized(t.code)) {
            return false;
          }
          const used = usage.get(t.code);
          if (filter === "used" && !((used?.workflows ?? 0) > 0 || (used?.models ?? 0) > 0)) {
            return false;
          }
          return matchesNeedle(needle, `${t.code} ${t.label} ${t.description}`);
        }),
      }))
      .filter((group) => group.modes.length > 0);
  }, [groups, search, filter, storedCustomized, usage]);
  const modeOrder = shownGroups.flatMap((group) => group.modes.map((mode) => mode.code));
  const narrowing = normalizeNeedle(search) !== "" || filter !== "all";
  const focusableMode = activeMode ?? modeOrder[0] ?? null;

  return (
    <>
      {modeActions && (
        <div className="mb-2">
          {creating ? (
            <ModeContractCreateForm
              busy={modeActions.busy}
              error={modeActions.error}
              onCancel={() => {
                setCreating(false);
                modeActions.clearError();
              }}
              onSubmit={modeActions.onCreate}
            />
          ) : (
            <Button
              aria-label="新增模式"
              className="w-full justify-start"
              onClick={() => {
                setCreating(true);
                modeActions.clearError();
              }}
              size="sm"
              variant="outline"
            >
              <Plus aria-hidden className="size-4" data-icon="inline-start" />
              新增模式
            </Button>
          )}
        </div>
      )}
      <div className="mb-2 flex flex-col gap-1">
        <Input
          aria-label="搜索模式"
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          placeholder="搜索模式名 / 模式码 / 说明"
          value={search}
        />
        <ToggleGroup
          aria-label="模式筛选"
          multiple={false}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked === "all" || picked === "modified" || picked === "used") {
              setFilter(picked);
            }
          }}
          size="sm"
          value={[filter]}
        >
          <ToggleGroupItem value="all">全部</ToggleGroupItem>
          <ToggleGroupItem value="modified">已改</ToggleGroupItem>
          <ToggleGroupItem value="used">在用</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {selected.size > 0 && (
        <div aria-label="批量操作" className="mb-2 flex flex-wrap gap-1" role="group">
          <span className="text-ink-muted text-2xs">已选 {selected.size} 个</span>
          <Button
            disabled={!onBatchApply}
            onClick={() => {
              onBatchApply?.([...selected]);
              setSelected(new Set());
            }}
            size="sm"
          >
            批量应用当前契约
          </Button>
          <Button
            disabled={!onBatchReset}
            onClick={() => {
              onBatchReset?.([...selected]);
              setSelected(new Set());
            }}
            size="sm"
            variant="outline"
          >
            批量还原默认
          </Button>
        </div>
      )}
      <ModeContractModeTree
        activeMode={activeMode}
        categoryExpansion={categoryExpansion}
        deleteControl={
          modeActions
            ? {
                confirm: {
                  busy: modeActions.busy,
                  contracts,
                  error: modeActions.error,
                  mode: confirmDelete,
                  onCancel: () => {
                    setConfirmDelete(null);
                    modeActions.clearError();
                  },
                  onConfirm: (mode) => {
                    setConfirmDelete(null);
                    void modeActions.onDelete(mode);
                  },
                },
                onStart: (mode) => {
                  setConfirmDelete(mode);
                  modeActions.clearError();
                },
              }
            : undefined
        }
        focusableMode={focusableMode}
        groups={shownGroups}
        narrowing={narrowing}
        onSelect={(code) => {
          onSelect(code);
          setSelected(new Set());
        }}
        onToggleSelected={toggleSelected}
        selected={selected}
        storedCustomized={storedCustomized}
        unsavedMode={unsavedMode}
        usage={usage}
      />
    </>
  );
};
