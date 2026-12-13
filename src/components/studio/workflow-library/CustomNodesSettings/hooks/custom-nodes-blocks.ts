/**
 * 自定义节点的**按父目录分组与合计**（`use-custom-nodes-settings` 的拆分件）。
 *
 * 三段都是纯派生：给「已保存路径 + 发现结果 + 落库行」算出父卡片的分组与计数。
 * 从 hook 体移出既守住函数长度硬口径，也让这段判据能脱离 React 直接验。
 */
import { deriveRowState, pathKey } from "../parsing";

import type { DiscoveredSubpkg, SummaryPkg } from "../types";

type RowState = ReturnType<typeof deriveRowState>;

export type ParentBlock = {
  cnt: {
    empty: number;
    error: number;
    loaded: number;
    missing: number;
    outdated: number;
    unimported: number;
  };
  parent: string;
  subs: Array<{
    saved: SummaryPkg | undefined;
    state: RowState;
    sub: DiscoveredSubpkg;
  }>;
  total: number;
};

/** 按父目录分组子包并统计各状态数（§12.13 纯派生，从 hook 体移出以守住函数长度硬闸）。
 *  一个顶层包即便用户输入的是父路径也只显示一次 —— 不渲染父卡片本身。 */
export function deriveParentBlocks(
  savedPaths: Array<string>,
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>,
  byPath: Record<string, SummaryPkg>,
): Array<ParentBlock> {
  return savedPaths.map((parent) => {
    const subs = discoveredByParent[parent] ?? [];
    const enriched = subs.map((sub) => {
      const saved = byPath[pathKey(sub.path)];
      return { sub, saved, state: deriveRowState(sub, saved) };
    });
    const cnt = { loaded: 0, outdated: 0, unimported: 0, error: 0, missing: 0, empty: 0 };
    for (const e of enriched) {
      cnt[e.state.kind] += 1;
    }
    return { parent, subs: enriched, cnt, total: enriched.length };
  });
}

/** 跨所有父目录的四项合计（loaded / outdated / unimported / total）。 */
export function deriveTotals(blocks: Array<ParentBlock>) {
  return blocks.reduce(
    (acc, b) => ({
      loaded: acc.loaded + b.cnt.loaded,
      outdated: acc.outdated + b.cnt.outdated,
      unimported: acc.unimported + b.cnt.unimported,
      total: acc.total + b.total,
    }),
    { loaded: 0, outdated: 0, unimported: 0, total: 0 },
  );
}
