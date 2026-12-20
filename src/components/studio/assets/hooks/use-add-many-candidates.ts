"use client";

/**
 * 素材库结果网格的「批量入库（远端候选）」（维度 C · Stage 3）：与 `use-asset-library`
 * 的 `addManyToLibrary` 同一形态 —— 逐条 createFromUrl、不在循环里 toast、失败明细
 * 汇总交回调用方。单独成文件是因为承载它的 `use-asset-library.ts` 已到文件长度基线
 * （不得增长），而这批调用只有结果网格一处消费。
 */
import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";

import type { AssetCategoryKey } from "../asset-categories";
import type { AssetCandidate } from "./use-asset-library";

export function useAddManyCandidates() {
  const queryClient = useQueryClient();
  const trpc = useTRPC();
  const urlMutation = useMutation(trpc.asset.createFromUrl.mutationOptions());

  const addManyCandidates = useCallback(
    async (args: {
      candidates: ReadonlyArray<AssetCandidate>;
      category: AssetCategoryKey;
      projectId?: string;
      scope: "public" | "project";
      subdir?: string;
    }): Promise<{ failed: Array<{ id: string; message: string }>; ok: number }> => {
      let ok = 0;
      const failed: Array<{ id: string; message: string }> = [];
      for (const item of args.candidates) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- 逐条入库要按条汇总成败，不能并发吞错
          await urlMutation.mutateAsync({
            category: args.category,
            ...(item.modelName === undefined ? {} : { modelName: item.modelName }),
            ...(item.negativePrompt === undefined ? {} : { negativePrompt: item.negativePrompt }),
            ...(item.params === undefined ? {} : { params: item.params }),
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            prompt: item.prompt,
            scope: args.scope,
            sourceUrl: item.sourceUrl,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            ...(item.workflowName === undefined ? {} : { workflowName: item.workflowName }),
          });
          ok += 1;
        } catch (error) {
          failed.push({ id: item.sourceUrl, message: errorText(error, "加入资产库失败") });
        }
      }
      if (ok > 0) {
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
      }
      return { failed, ok };
    },
    [queryClient, trpc, urlMutation],
  );

  return { addManyCandidates };
}
