"use client";

/**
 * 本次运行的**形态**（ISSUE #5450）：检出（`dev-checkout`）还是分发（`standalone`）。
 *
 * 为什么要有这一层：数据存放位置的登记里有几项只在检出形态下成立 —— 它们落在
 * **项目代码库**里（`src/lib/...` 那几份项目默认 JSON）。standalone 分发（安装版 /
 * 免安装版）的载荷里没有 `src/`，用户那边既找不到那个文件、也没有可迁移的副本，
 * 界面却照样挂着一枚「项目代码库」徽标 —— 这就是 #5450 截图 2 圈出来的那句话。
 *
 * 判据在服务端（`setting.runtimeFormat`，与「官方预制可不可写」同一条 `isDevCheckout`）：
 * 前端不自己探测 UI 推断「源码在不在手里」，那是同一件事的第二份实现。
 *
 * **读不到时返回 `undefined`**（不是猜一个默认值）：调用方按 `isDataLocationVisible`
 * 的口径把它当成「所有形态都成立」—— 宁可首次渲染多挂一枚徽标，也不要因为还没问到
 * 答案就把用户本来该看到的落点藏掉。
 */

import { useQuery } from "@tanstack/react-query";

import type { DataLocationRunFormat } from "~/lib/data-location/data-locations";
import { useTRPC } from "~/trpc/react";

export function useRuntimeFormat(): DataLocationRunFormat | undefined {
  const trpc = useTRPC();
  const query = useQuery(trpc.setting.runtimeFormat.queryOptions());
  return query.data?.format;
}
