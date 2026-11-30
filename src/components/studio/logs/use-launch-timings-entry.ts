"use client";

/* ── 启动耗时入口：把 store 的水合与读数收成一处 ─────────────────────────
 * 每个消费点（顶栏 / 侧栏 / 设置页）都挂一次 hydrate —— 它幂等（只生效一次），
 * 于是"谁先挂载谁触发恢复"不影响结果。水合延到提交之后（setTimeout 0），
 * 避免 effect 体内同步 setState 触发级联渲染（与 `AppearanceSection` 同款）。
 */

import { useEffect } from "react";

import { useLaunchTimingsEntryStore } from "./launch-timings-entry-store";

export function useLaunchTimingsEntryHydrate(): void {
  const hydrate = useLaunchTimingsEntryStore((s) => s.hydrate);
  useEffect(() => {
    const timer = setTimeout(hydrate, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [hydrate]);
}
