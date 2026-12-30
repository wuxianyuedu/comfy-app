"use client";

// ── 「模式契约」的模式选择导航：**一棵竖向的树**（规范 17 §17.2 第③层）。父行 = 输出类别（弱一档、可折叠），子行 = 模式（`aria-checked` 标当前）；
// 缩进与引导线由 `~/components/ui/tree-rows` 给全（§16.2.4.39，P36 硬闸）。
// 模式清单与展示名取生效注册表（含新增 / 改名 / 删除）；新增、删除走就地表单与行内确认，
// 保存链路收在 controller 里（自动保存到应用本机，开发检出可再写回项目基线）。

import { useMemo, useState } from "react";

import { errorMessage } from "~/lib/error-message";
import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { Button } from "~/components/ui/button";
import { useExpansionSet } from "~/components/ui/expansion-set";

import { contractModeTree, type ContractModeTreeGroup } from "../mode-contract-config";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { ModeContractModeTree } from "./ModeContractModeTree";
import {
  ModeContractNavBatchActions,
  ModeContractNavCreate,
  ModeContractNavFilters,
  type ModeFilter,
  type ModeNavActions,
} from "./ModeContractModeNavParts";

const EMPTY_FAILED_MODES: ReadonlyArray<string> = [];

function toggleSelection(previous: ReadonlySet<string>, code: string): ReadonlySet<string> {
  return previous.has(code)
    ? new Set([...previous].filter((item) => item !== code))
    : new Set([...previous, code]);
}

function filterModeGroups({
  filter,
  groups,
  search,
  storedCustomized,
  usage,
}: {
  filter: ModeFilter;
  groups: Array<ContractModeTreeGroup>;
  search: string;
  storedCustomized: (mode: string) => boolean;
  usage: ReadonlyMap<string, ModeUsage>;
}): Array<ContractModeTreeGroup> {
  const needle = normalizeNeedle(search);
  return groups
    .map((group) => ({
      ...group,
      modes: group.modes.filter((mode) => {
        if (filter === "modified" && !storedCustomized(mode.code)) {
          return false;
        }
        const used = usage.get(mode.code);
        if (filter === "used" && !((used?.workflows ?? 0) > 0 || (used?.models ?? 0) > 0)) {
          return false;
        }
        return matchesNeedle(needle, `${mode.code} ${mode.label} ${mode.description}`);
      }),
    }))
    .filter((group) => group.modes.length > 0);
}

export const ModeContractModeNav = ({
  activeMode,
  contracts,
  failedModes = EMPTY_FAILED_MODES,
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
  /** 保存失败、仍留着草稿的模式（左栏持久标「保存失败」）。 */
  failedModes?: ReadonlyArray<string>;
  /** 新增 / 删除模式的动作与反馈。 */
  modeActions?: ModeNavActions;
  /** 批量把当前契约应用到选中的模式。 */
  onBatchApply?: (modes: ReadonlyArray<string>) => Promise<void> | void;
  /** 批量还原选中的模式。 */
  onBatchReset?: (modes: ReadonlyArray<string>) => Promise<void> | void;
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
  const groups = useMemo(
    () => contractModeTree(contracts && contracts.length > 0 ? contracts : undefined),
    [contracts],
  );
  const categoryExpansion = useExpansionSet(
    Object.fromEntries(contractModeTree().map((group) => [group.category, true])),
  );
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ModeFilter>("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [batchMode, setBatchMode] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const failedSet = useMemo(() => new Set(failedModes), [failedModes]);

  const shownGroups = useMemo(
    () => filterModeGroups({ filter, groups, search, storedCustomized, usage }),
    [filter, groups, search, storedCustomized, usage],
  );
  const modeOrder = useMemo(
    () => shownGroups.flatMap((group) => group.modes.map((mode) => mode.code)),
    [shownGroups],
  );
  /* 选中集合只在当前可见的模式里生效（搜索 / 筛选 / 删除都会清空选择，
   * 这里再按可见清单取交集，批量操作不会误伤看不见或不存在的模式）。 */
  const visibleSelected = useMemo(() => {
    const visible = new Set(modeOrder);
    return new Set([...selected].filter((code) => visible.has(code)));
  }, [modeOrder, selected]);
  const narrowing = normalizeNeedle(search) !== "" || filter !== "all";
  const focusableMode = activeMode ?? modeOrder[0] ?? null;

  const runBatch = async (
    action: ((modes: ReadonlyArray<string>) => Promise<void> | void) | undefined,
    modes: ReadonlyArray<string>,
  ) => {
    if (!action || modes.length === 0 || batchBusy) {
      return;
    }
    setBatchBusy(true);
    setBatchError(null);
    try {
      await action(modes);
      setSelected(new Set());
    } catch (error) {
      /* catch-ignore: 批量操作失败转为左栏可见错误反馈，不再上抛 */
      setBatchError(errorMessage(error, "批量操作失败，请重试"));
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <>
      {modeActions && <ModeContractNavCreate modeActions={modeActions} />}
      <ModeContractNavFilters
        batchMode={batchMode}
        filter={filter}
        onBatchChange={(next) => {
          setBatchMode(next);
          setBatchError(null);
          if (!next) {
            setSelected(new Set());
          }
        }}
        onFilterChange={(next) => {
          setFilter(next);
          setSelected((previous) => (previous.size > 0 ? new Set() : previous));
        }}
        onSearchChange={(value) => {
          setSearch(value);
          setSelected((previous) => (previous.size > 0 ? new Set() : previous));
        }}
        search={search}
      />
      <ModeContractNavBatchActions
        batchBusy={batchBusy}
        batchError={batchError}
        canApply={Boolean(onBatchApply)}
        canReset={Boolean(onBatchReset)}
        count={visibleSelected.size}
        onApply={() => {
          void runBatch(onBatchApply, [...visibleSelected]);
        }}
        onReset={() => {
          void runBatch(onBatchReset, [...visibleSelected]);
        }}
      />
      {shownGroups.length === 0 ? (
        <div className="border-border-subtle bg-surface-1 flex flex-col items-center gap-2 rounded-lg border px-3 py-4 text-center">
          <p className="text-ink-soft text-xs">没有匹配的模式</p>
          <Button
            onClick={() => {
              setSearch("");
              setFilter("all");
              setBatchError(null);
            }}
            size="xs"
            variant="outline"
          >
            清空搜索与筛选
          </Button>
        </div>
      ) : (
        <ModeContractModeTree
          actions={{
            deleteControl: modeActions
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
                      const nextSelected = new Set(visibleSelected);
                      nextSelected.delete(mode);
                      setSelected(nextSelected);
                      void modeActions.onDelete(mode);
                    },
                  },
                  onStart: (mode) => {
                    setConfirmDelete(mode);
                    modeActions.clearError();
                  },
                }
              : undefined,
            onSelect: (code) => {
              onSelect(code);
              setSelected(new Set());
            },
            onToggleSelected: (code) => {
              setSelected((previous) => toggleSelection(previous, code));
            },
          }}
          categories={{ categoryExpansion, groups: shownGroups, narrowing }}
          state={{
            activeMode,
            batchMode,
            failedModes: failedSet,
            focusableMode,
            selected: visibleSelected,
            storedCustomized,
            unsavedMode,
            usage,
          }}
        />
      )}
    </>
  );
};
