"use client";

// ── 资产库多选（#5811）：选择集住在视图层，不混进列表 / 目录两个逻辑 hook ──
// 语义：普通点击切换；Shift 选一段；「选择已加载」只加传入的可见项（ISSUE #6068
// 改名：按钮说的是「已加载」——列表按 take 封顶且无继续加载，「当前筛选」会把没
// 加载的也冒进去）；选择行保存快照，搜索把某项过滤掉后仍算已选；只有当前是完整
// 列表（无关键词 / 无子目录）时才按现存行剔除失效 id。

import { useCallback, useEffect, useMemo, useState } from "react";

import type { AssetRow } from "./use-asset-library";

type SelectionState = {
  /** Shift 连选的起点。 */
  anchorId: string | null;
  /** 分类 / 归属键：换分类即清空选择。 */
  key: string;
  /** id → 选中时的行快照（跨搜索保留）。 */
  rows: Map<string, AssetRow>;
};

const EMPTY_ROWS = new Map<string, AssetRow>();

export type AssetSelectionController = {
  clear: () => void;
  isSelected: (id: string) => boolean;
  /** 只从选择集移除给定 id（批量删除 / 移动成功后剔除成功项、保留失败项，）。 */
  remove: (ids: ReadonlyArray<string>) => void;
  /** 选择已加载项（只加传入的可见项，不冒充整个资产库；跨搜索累加，见文件头）。 */
  selectAll: (items: ReadonlyArray<AssetRow>) => void;
  selectedAssets: ReadonlyArray<AssetRow>;
  selectedCount: number;
  selectedIds: ReadonlyArray<string>;
  /** 选中但不在当前 `items` 里的份数（#6068）：搜索把快照行过滤掉后仍算已选，
   *  批量条按它披露「其中 M 份不在当前列表」；完整列表下剪枝保证恒为 0。 */
  selectedOutsideCount: number;
  /** 点卡片 / 勾选框：普通切换，Shift 在起点与当前项之间连选。 */
  toggle: (asset: AssetRow, shift: boolean) => void;
};

export function useAssetSelection(
  items: ReadonlyArray<AssetRow>,
  key: string,
  /** 当前列表是否完整（无关键词、无子目录）——只有这时才能判「id 失效」。 */
  authoritative: boolean,
): AssetSelectionController {
  const [state, setState] = useState<SelectionState>({ anchorId: null, key, rows: EMPTY_ROWS });

  /* 换分类 / 归属：旧选择整体作废（切回来也不复活）。 */
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 选择集随筛选键重置（不是渲染期写状态）
    setState((prev) => (prev.key === key ? prev : { anchorId: null, key, rows: new Map() }));
  }, [key]);

  /* 换分类 / 归属：旧选择不再适用（key 不匹配时直接失效，不额外清 state）。 */
  const current = state.key === key ? state : { ...state, anchorId: null, key, rows: EMPTY_ROWS };

  /* 完整列表下把已经不在结果里的 id 剔掉（删除 / 外部变更）；搜索态保留快照。 */
  useEffect(() => {
    if (!authoritative) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- 选择集修剪（外部删除后剔除失效 id）
    setState((prev) => {
      if (prev.key !== key) {
        return { anchorId: null, key, rows: new Map() };
      }
      const liveIds = new Set(items.map((item) => item.id));
      let changed = false;
      const rows = new Map<string, AssetRow>();
      for (const [id, row] of prev.rows) {
        if (liveIds.has(id)) {
          rows.set(id, row);
        } else {
          changed = true;
        }
      }
      if (!changed) {
        return prev;
      }
      return {
        ...prev,
        anchorId: prev.anchorId !== null && !liveIds.has(prev.anchorId) ? null : prev.anchorId,
        rows,
      };
    });
  }, [authoritative, items, key]);

  const selectedAssets = useMemo(() => [...current.rows.values()], [current.rows]);
  const selectedIds = useMemo(() => selectedAssets.map((row) => row.id), [selectedAssets]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedOutsideCount = useMemo(() => {
    const visibleIds = new Set(items.map((item) => item.id));
    return selectedIds.filter((id) => !visibleIds.has(id)).length;
  }, [items, selectedIds]);

  const toggle = useCallback(
    (asset: AssetRow, shift: boolean) => {
      setState((prev) => {
        const base = prev.key === key ? prev : { ...prev, anchorId: null, key, rows: new Map() };
        const rows = new Map<string, AssetRow>(base.rows);
        if (shift && base.anchorId !== null) {
          const from = items.findIndex((item) => item.id === base.anchorId);
          const to = items.findIndex((item) => item.id === asset.id);
          if (from !== -1 && to !== -1) {
            const [start, end] = from <= to ? [from, to] : [to, from];
            for (let index = start; index <= end; index += 1) {
              const item = items[index];
              if (item !== undefined) {
                rows.set(item.id, item);
              }
            }
            return { anchorId: asset.id, key, rows };
          }
        }
        if (rows.has(asset.id)) {
          rows.delete(asset.id);
        } else {
          rows.set(asset.id, asset);
        }
        return { anchorId: asset.id, key, rows };
      });
    },
    [items, key],
  );

  const selectAll = useCallback(
    (visible: ReadonlyArray<AssetRow>) => {
      setState((prev) => {
        const base = prev.key === key ? prev : { ...prev, anchorId: null, key, rows: new Map() };
        const rows = new Map<string, AssetRow>(base.rows);
        for (const item of visible) {
          rows.set(item.id, item);
        }
        return {
          anchorId: visible.at(-1)?.id ?? base.anchorId,
          key,
          rows,
        };
      });
    },
    [key],
  );

  const clear = useCallback(() => {
    setState({ anchorId: null, key, rows: new Map() });
  }, [key]);

  const remove = useCallback(
    (ids: ReadonlyArray<string>) => {
      if (ids.length === 0) {
        return;
      }
      const drop = new Set(ids);
      setState((prev) => {
        if (prev.key !== key) {
          return prev;
        }
        let changed = false;
        const rows = new Map<string, AssetRow>();
        for (const [id, row] of prev.rows) {
          if (drop.has(id)) {
            changed = true;
          } else {
            rows.set(id, row);
          }
        }
        if (!changed) {
          return prev;
        }
        return {
          ...prev,
          anchorId: prev.anchorId !== null && drop.has(prev.anchorId) ? null : prev.anchorId,
          rows,
        };
      });
    },
    [key],
  );

  const isSelected = useCallback((id: string) => selectedIdSet.has(id), [selectedIdSet]);

  return {
    clear,
    isSelected,
    remove,
    selectAll,
    selectedAssets,
    selectedOutsideCount,
    selectedCount: selectedAssets.length,
    selectedIds,
    toggle,
  };
}
