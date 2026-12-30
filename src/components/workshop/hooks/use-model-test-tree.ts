"use client";

// ── 测试模型树形菜单的取数装配（ISSUE #4916）────────────────────────────
// 三种用途各接一份 useTestCatalog（configGet / 工作流清单 / 模式契约的
// queryKey 相同，React Query 自动去重，不产生额外网络请求；适配器按候选名
// fetchQuery，同名也只取一次），再把每份候选按「支持哪些模式」展开成树条目
// （展开口径在 model-test-tree.ts 纯函数）。视图层不出现 fetch / api.*。

import { useMemo } from "react";

import { useTRPC } from "~/trpc/react";

import { defaultModeForKind } from "../model-test-config";
import type { ModelTestCatalogErrors } from "../model-test-config";
import { modelTreeEntriesForKind, type ModelTreeEntry } from "../model-test-tree";
import { useTestCatalog } from "./use-model-test-catalog";

export type ModelTestTreeCatalog = {
  /** 全部用途的树条目（每条 = 某用途下某模式可测的一个候选）。 */
  entries: Array<ModelTreeEntry>;
  /** 三份候选来源的失败读数（#5709）：条目为空且这里有值时是「没取到」，
   *  不是「真的没有候选」—— 左栏据此给错误态与重试。 */
  errors: ModelTestCatalogErrors;
  /** 候选取数的加载态（与测试页同一批查询）。 */
  loading: boolean;
  /** 重新取数（保留当前页面的用途 / 模式 / 选中模型）。 */
  retry: () => void;
  /** 重试请求在途。 */
  retrying: boolean;
};

export function useModelTestTree(): ModelTestTreeCatalog {
  const trpc = useTRPC();
  /* 固定三次调用（用途是常量元组、顺序稳定，不违反 hook 规则）。mode 传
   * 各用途默认值即可 —— 树只吃 candidates / adaptersByModel，不消费按模式
   * 收窄后的结果。 */
  const image = useTestCatalog({
    kind: "image",
    mode: defaultModeForKind("image"),
    selectedModel: "",
    trpc,
  });
  const video = useTestCatalog({
    kind: "video",
    mode: defaultModeForKind("video"),
    selectedModel: "",
    trpc,
  });
  const chat = useTestCatalog({ kind: "chat", mode: "", selectedModel: "", trpc });

  const entries = useMemo(
    () => [
      ...modelTreeEntriesForKind({
        adaptersByModel: image.adaptersByModel,
        candidates: image.candidates,
        kind: "image",
      }),
      ...modelTreeEntriesForKind({
        adaptersByModel: video.adaptersByModel,
        candidates: video.candidates,
        kind: "video",
      }),
      ...modelTreeEntriesForKind({
        adaptersByModel: chat.adaptersByModel,
        candidates: chat.candidates,
        kind: "chat",
      }),
    ],
    [
      image.adaptersByModel,
      image.candidates,
      video.adaptersByModel,
      video.candidates,
      chat.adaptersByModel,
      chat.candidates,
    ],
  );

  /* 三份查询在三个用途间共享（同一 queryKey），任一份失败三处都一样；
   * 按「有没有值」合并即可，不需要按用途区分。 */
  const errors: ModelTestCatalogErrors = {
    adapters: image.errors.adapters ?? video.errors.adapters ?? chat.errors.adapters,
    config: image.errors.config ?? video.errors.config ?? chat.errors.config,
    contracts: image.errors.contracts ?? video.errors.contracts ?? chat.errors.contracts,
    workflows: image.errors.workflows ?? video.errors.workflows ?? chat.errors.workflows,
  };

  return {
    entries,
    errors,
    loading: image.loading || video.loading || chat.loading,
    retry: image.retry,
    retrying: image.retrying,
  };
}
