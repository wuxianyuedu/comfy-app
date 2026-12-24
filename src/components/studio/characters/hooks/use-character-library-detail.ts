"use client";

/**
 * 角色库详情弹层（`use-character-library` 的拆分件）：详情查询、删除确认目标、
 * 生成历史与候选立绘删除、打开 / 关闭动作。
 */
import { useCallback, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";

import type { useToast } from "../../panels/ToastProvider.tsx";
import type { useTRPC } from "~/trpc/react";
import { useCharacterDetailExtras, useCharacterDialogActions } from "./use-character-library-parts";

type CharacterDetailStateInput = {
  clearPortraitSelection: () => void;
  invalidateList: () => void;
  queryClient: QueryClient;
  selectedPortraitUrls: Array<string>;
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
};

export function useCharacterDetailState(input: CharacterDetailStateInput) {
  const { clearPortraitSelection, invalidateList, queryClient, selectedPortraitUrls, toast, trpc } =
    input;
  const [detailId, setDetailId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  const detailQ = useQuery(
    trpc.characterLibrary.detail.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null },
    ),
  );
  /* 生成历史与候选删除同属详情域，拆到 useCharacterDetailExtras。 */
  const detailExtras = useCharacterDetailExtras({
    clearPortraitSelection,
    detailId,
    invalidateList,
    queryClient,
    selectedPortraitUrls,
    toast,
    trpc,
  });
  const { openDetail, openRemove } = useCharacterDialogActions(
    clearPortraitSelection,
    setDetailId,
    setRemoveTarget,
  );
  const closeDetail = useCallback(() => {
    setDetailId(null);
    clearPortraitSelection();
  }, [clearPortraitSelection]);
  const cancelRemove = useCallback(() => {
    setRemoveTarget(null);
  }, []);

  return {
    cancelRemove,
    closeDetail,
    detail: detailQ.isSuccess ? detailQ.data : null,
    detailExtras,
    detailId,
    detailLoading: detailQ.isFetching,
    openDetail,
    openRemove,
    removeTarget,
    setRemoveTarget,
  };
}
