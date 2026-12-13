"use client";

/**
 * 设置页「object_info 缓存」分区的 controller hook（规范 17 §17.2 第②层）：
 * 持有 tRPC IO（缓存概览）与「展开哪个类看 def」的交互态，视图层只渲染。
 * 单个类的 def 按需取（点开才请求），避免首屏拉全量 object_info。
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useTRPC } from "~/trpc/react";

export function useObjectInfoCache() {
  const trpc = useTRPC();
  const statusQ = useQuery(trpc.setting.objectInfoCacheStatus.queryOptions());
  const [expanded, setExpanded] = useState<string | null>(null);
  /* 展开的类的 def：enabled 门控在 expanded 上，切换类时 TanStack 按 key 缓存。 */
  const classQ = useQuery(
    trpc.setting.objectInfoCacheClass.queryOptions(
      { name: expanded ?? "" },
      { enabled: expanded !== null },
    ),
  );

  return {
    status: statusQ.data ?? null,
    loading: statusQ.isPending,
    error: statusQ.error ? "缓存状态读取失败" : null,
    /* 视图只需可 await 的刷新动作，收窄掉 QueryObserverResult 的类型细节。 */
    refetch: () => {
      /* 视图只需「点一下重新取」；失败由 statusQ.error 竖给用户，不留未处理 Promise。 */
      statusQ.refetch().catch(() => undefined);
    },
    expanded,
    setExpanded,
    expandedDef: classQ.data?.def ?? null,
    expandedLoading: classQ.isFetching && expanded !== null,
    expandedError: classQ.error ? "该类定义读取失败" : null,
  };
}

export type ObjectInfoCacheController = ReturnType<typeof useObjectInfoCache>;
