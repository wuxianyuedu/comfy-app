"use client";

// ── 「立即同步」按钮的动作侧（底部状态栏数据库过期那一格）
// 视图层不得直接 fetch（规范 §17）：`POST /api/schema/push` 收在 hooks/，组件只拿
// `push` / `pushing`。服务端 spawn `scripts/db/db-sync.mjs --force`，结果走状态文件 →
// `GET /api/schema` 2s 轮询回到页面；本 hook 不管结果，只负责发起与在途态。

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

/** 「立即同步」的发起侧：`push` 幂等可重复调用（服务端有并发守卫）。 */
export function useSchemaSyncPush(): {
  push: () => Promise<void>;
  pushing: boolean;
} {
  const [pushing, setPushing] = useState(false);
  const stoppedRef = useRef(false);

  /* 卸载守卫：请求回来时组件可能已卸载（页签切走），别再 setState。 */
  useEffect(() => {
    stoppedRef.current = false;
    return () => {
      stoppedRef.current = true;
    };
  }, []);

  const push = useCallback(async () => {
    if (stoppedRef.current) {
      return;
    }
    setPushing(true);
    try {
      /* 结果不在这里消费：成败都会经状态文件反映到轮询到的相位上
       * （失败时相位仍是 stale/missing，提示格原样给出原因）。 */
      await fetchWithTimeout("/api/schema/push", { method: "POST" });
    } catch {
      /* catch-ignore: 网络层失败同理：下一次轮询（2s）会把真实状态带回来。 */
    } finally {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
      if (!stoppedRef.current) {
        setPushing(false);
      }
    }
  }, []);

  return { push, pushing };
}
