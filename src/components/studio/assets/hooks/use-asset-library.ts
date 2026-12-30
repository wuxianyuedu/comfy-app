"use client";
/* sequential-await: 逐条入库要按任务汇总成败，不能并发吞错 */

// ── 资产库：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载列表查询（归属 / 分类 / 关键词）、卡片尺寸档（本地记忆）、详情弹层与删除。
// AssetLibrary 视图只消费本 hook 返回的 controller，不再自己发请求。

import { useCallback, type CSSProperties } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { runAsyncAction } from "~/lib/async/async-action";
import { errorText } from "~/lib/error-message";

import { useToast } from "../../panels/ToastProvider";
import { useTRPC } from "~/trpc/react";
import { ASSET_SIZE_PRESETS, type AssetCategoryKey, type AssetSizeKey } from "../asset-categories";
import type { AssetListItem } from "./use-asset-library-parts";

export type {
  AssetBatchReport,
  AssetDetail,
  AssetLibraryController,
  AssetUploadFailure,
  AssetUploadOptions,
  AssetUploadResult,
} from "./use-asset-library-parts";
export { useAssetLibrary } from "./use-asset-library-parts";
export type { AssetListItem };

/** 列表行的完整形状（createdAt 已是字符串）：网格 / 选择集共用。 */
export type AssetRow = AssetListItem & { createdAt: string };

/** 调研页（脸库 / 风格库）远端生图结果的入库候选：没有任务行，参数由调用方随行带。 */
export type AssetCandidate = {
  category: AssetCategoryKey;
  modelName?: string;
  negativePrompt?: string;
  params?: Record<string, unknown>;
  prompt: string;
  sourceUrl: string;
  workflowName?: string;
};

/** 「加入资产库」弹窗的逻辑（历史页与调研页共用；与列表页互不共享状态）。 */
export function useAddToAssetLibrary(onDone?: () => void) {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const mutation = useMutation(trpc.asset.createFromTask.mutationOptions());
  const urlMutation = useMutation(trpc.asset.createFromUrl.mutationOptions());

  const addToLibrary = useCallback(
    async (args: {
      category: AssetCategoryKey;
      projectId?: string;
      scope: "public" | "project";
      subdir?: string;
      taskId: string;
    }): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await mutation.mutateAsync({
            category: args.category,
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            scope: args.scope,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            taskId: args.taskId,
          });
          /* 成功文案按入库结论定制（信封的 `detail` 由 runAsyncAction 原样
           * 上屏）：全部重复不是失败，但也不能说「已加入」。 */
          return {
            ok: true,
            detail:
              res.created === 0 && res.duplicated > 0
                ? "该资产已在此目录中"
                : res.skipped > 0
                  ? `已加入资产库（${res.skipped} 张读取失败已跳过）`
                  : "已加入资产库",
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
          failureText: "加入资产库失败，请稍后重试",
        },
      );
      if (result.ok) {
        /* 写后失效列表缓存：全局 staleTime 30s（src/trpc/query-client.ts）内，
         * 资产库页会继续显示加入前的旧列表（空态 / 角标不变），像「加入了
         * 却没进去」。与同文件删除路径的 refresh() 同一纪律：写成功即失效
         * asset.list，两个视图立刻看到新资产。 */
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
        onDone?.();
      }
      return result.ok;
    },
    [mutation, onDone, queryClient, toast, trpc],
  );

  /** 批量版：逐条调用同一个 createFromTask，返回成功数与失败明细（#5704）。
   *  刻意不在循环里 toast：批量结果由调用方汇总一次，避免 N 条成功弹 N 次。 */
  const addManyToLibrary = useCallback(
    async (args: {
      category: AssetCategoryKey;
      projectId?: string;
      scope: "public" | "project";
      subdir?: string;
      taskIds: Array<string>;
    }): Promise<{ failed: Array<{ message: string; taskId: string }>; ok: number }> => {
      let ok = 0;
      const failed: Array<{ message: string; taskId: string }> = [];
      for (const taskId of args.taskIds) {
        try {
          await mutation.mutateAsync({
            category: args.category,
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            scope: args.scope,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            taskId,
          });
          ok += 1;
        } catch (error) {
          failed.push({ taskId, message: errorText(error, "加入资产库失败") });
        }
      }
      if (ok > 0) {
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
      }
      return { failed, ok };
    },
    [mutation, queryClient, trpc],
  );

  /** 远端生图结果入库（无任务行）：复用同一个弹窗的归属 / 分类 / 子目录，走 createFromUrl。 */
  const addFromCandidate = useCallback(
    async (
      args: AssetCandidate & {
        projectId?: string;
        scope: "public" | "project";
        subdir?: string;
      },
    ): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          await urlMutation.mutateAsync({
            category: args.category,
            ...(args.modelName === undefined ? {} : { modelName: args.modelName }),
            ...(args.negativePrompt === undefined ? {} : { negativePrompt: args.negativePrompt }),
            ...(args.params === undefined ? {} : { params: args.params }),
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            prompt: args.prompt,
            scope: args.scope,
            sourceUrl: args.sourceUrl,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            ...(args.workflowName === undefined ? {} : { workflowName: args.workflowName }),
          });
          return { ok: true, detail: "已加入资产库" };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
          failureText: "加入资产库失败，请稍后重试",
        },
      );
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
        onDone?.();
      }
      return result.ok;
    },
    [onDone, queryClient, toast, trpc, urlMutation],
  );

  return {
    addFromCandidate,
    addManyToLibrary,
    addToLibrary,
    pending: mutation.isPending || urlMutation.isPending,
  };
}
/** 尺寸档 → 网格列宽（Tailwind 任意值走 style，避免动态类名被 purge）。 */
export function assetGridStyle(size: AssetSizeKey): CSSProperties {
  const preset = ASSET_SIZE_PRESETS[size];
  return {
    gridTemplateColumns: `repeat(auto-fill, minmax(${preset.minWidth}px, 1fr))`,
  };
}
