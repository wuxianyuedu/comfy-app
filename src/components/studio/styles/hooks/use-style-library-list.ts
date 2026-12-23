"use client";

// 风格库 · 列表与搜索（`useStyleLibrary` 的拆件）：
// 画风列表随搜索词防抖刷新；读取失败给可读错误，并经 reload 用当前搜索词重开一轮。

import { useCallback, useState } from "react";

import { useDebouncedLoader } from "~/components/ui/use-debounced-loader";
import { vanillaApi } from "~/trpc/vanilla";

import type { StyleItem } from "./use-style-library-parts";
import { parseStyles } from "./use-style-library-parts";

export function useStyleLibraryList() {
  const [search, setSearch] = useState("");
  const [styles, setStyles] = useState<Array<StyleItem>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  /** 读取失败后的重试票据：并入 `useDebouncedLoader` 的 deps，
   *  用当前搜索词重开一轮，不另写一套加载实现。 */
  const [reloadNonce, setReloadNonce] = useState(0);

  /** 画风列表随搜索词刷新；防抖 + 旧轮次作废走加载型防抖唯一出口。 */
  useDebouncedLoader({
    value: search,
    delayMs: 120,
    depsKey: String(reloadNonce),
    load: (q, commit) => {
      void (async () => {
        setLoading(true);
        try {
          const data = await vanillaApi.skill.list.query({ category: "style", q: q.trim() });
          commit(() => {
            setStyles(parseStyles(data.skills));
            setLoadError("");
          });
        } catch {
          /* catch-ignore: 失败原因已写入列表加载错误提示，不重抛 */
          commit(() => {
            setLoadError("画风列表读取失败");
          });
        } finally {
          commit(() => {
            setLoading(false);
          });
        }
      })();
    },
  });

  const reload = useCallback(() => {
    setReloadNonce((nonce) => nonce + 1);
  }, []);

  return { loadError, loading, reload, search, setSearch, styles };
}
