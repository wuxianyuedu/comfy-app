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
 * ⚠️ 本 hook **要 tRPC Provider**，所以它只许留在宿主容器里，不许下到展示件。
 * 今天唯一调用点是设置页的 `app/(main)/settings/components/DataLocationSection` ——
 * 由它取一次形态、经 `format` 往下传给总表 `DataLocationOverview` 与各单点徽标
 * （`DataLocationBadge`）。**展示件一律不持有 IO**：它们嵌在模型标签、工作流库、
 * 尺寸预设等一大批与形态无关的视图里，在那里要一个 `useTRPC()` 会让那些不挂
 * Provider 的用例当场抛 `useTRPC() can only be used inside of a <TRPCProvider>`
 * （#5452 的 CI 现场）。单点徽标该不该收窄，由调用方按需把形态传进去；不问的
 * 调用点保持「都画」。这条形状由 `scripts/gates/check-passive-view-io.cjs` 硬闸拦
 * （规范 17 §17.3.1）。
 *
 * 归位在 `~/lib`（不是 `<feature>/hooks/`）按 §17.2 H2 与 §12.5.1：这枚 hook 不服务
 * 某一个视图，它只回读一份服务端事实，本文件之外谁要读都能复用。
 *
 * **读不到时返回 `undefined`**（不是猜一个默认值）：调用方按 `isDataLocationVisible`
 * 的口径把它当成「所有形态都成立」—— 宁可首次渲染多挂一枚徽标，也不要因为还没问到
 * 答案就把用户本来该看到的落点藏掉。
 *
 * 形态是**进程级常量**（服务端按可执行文件判，运行期不会变），同一次会话里问到一次
 * 就够 —— 复用 TanStack Query 的缓存，别处不另存一份副本。
 */

import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";

import type { DataLocationRunFormat } from "./data-locations";

export function useRuntimeFormat(): DataLocationRunFormat | undefined {
  const trpc = useTRPC();
  const query = useQuery(trpc.setting.runtimeFormat.queryOptions());
  return query.data?.format;
}
