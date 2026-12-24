"use client";

// #6444 拆件：角色库 hook 的**子 hook**（选择 / 对话框动作 / 详情附加读数）。
// 从 `use-character-library.ts` 搬出，主 hook 从这里导入它们，方向单一。

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";

import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";
import { runAsyncAction } from "~/lib/async/async-action";
import { errorText } from "~/lib/error-message";
import type { useToast } from "../../panels/ToastProvider.tsx";
import type { useTRPC } from "~/trpc/react";

export function useCharacterSelections() {
  const characters = useLibrarySelection<string>();
  const portraits = useLibrarySelection<string>();
  const selectedCharacterIdSet = useMemo(() => new Set(characters.selected), [characters.selected]);

  return {
    addManyCharacters: characters.addMany,
    clearCharacterSelection: characters.clear,
    clearPortraitSelection: portraits.clear,
    invertCharacters: characters.invert,
    selectedCharacterIdSet,
    selectedCharacterIds: characters.selected,
    selectedPortraitUrls: portraits.selected,
    toggleCharacterSelection: characters.toggle,
    togglePortraitSelection: portraits.toggle,
  };
}

/**
 * 详情 / 删除弹层的打开动作：作为 memo 卡片的回调 prop，必须跨渲染稳定（规范 14 C7）。
 * 只收 setter 与一个稳定清理回调，独立成 hook 也让主 controller 守住函数长度硬闸。
 */
export function useCharacterDialogActions(
  clearPortraitSelection: () => void,
  setDetailId: (id: string | null) => void,
  setRemoveTarget: (id: string | null) => void,
) {
  const openDetail = useCallback(
    (id: string) => {
      setDetailId(id);
      clearPortraitSelection();
    },
    [clearPortraitSelection, setDetailId],
  );
  const openRemove = useCallback(
    (id: string) => {
      setRemoveTarget(id);
    },
    [setRemoveTarget],
  );
  return { openDetail, openRemove };
}

/** 详情新能力（生成历史 + 候选删除）的依赖面；全部由主 controller 注入，不另立判定。 */
export type DetailExtrasInput = {
  clearPortraitSelection: () => void;
  detailId: string | null;
  invalidateList: () => void;
  queryClient: QueryClient;
  selectedPortraitUrls: Array<string>;
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
};

/** 生成历史取数与候选立绘删除：同属详情域，一起拆出以守住函数长度硬闸。 */
export function useCharacterDetailExtras(input: DetailExtrasInput) {
  const {
    clearPortraitSelection,
    detailId,
    invalidateList,
    queryClient,
    selectedPortraitUrls,
    toast,
    trpc,
  } = input;
  const historyQ = useQuery(
    trpc.characterLibrary.history.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null },
    ),
  );
  const deletePortraitsMut = useMutation(trpc.characterLibrary.deletePortraits.mutationOptions());

  const deleteSelectedPortraits = useCallback(async (): Promise<boolean> => {
    if (detailId === null || selectedPortraitUrls.length === 0) {
      return false;
    }
    const result = await runAsyncAction(
      async () => {
        const res = await deletePortraitsMut.mutateAsync({
          id: detailId,
          urls: selectedPortraitUrls,
        });
        return { ok: true, detail: `已删除 ${res.removed} 张候选立绘` };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "删除候选立绘失败，请稍后重试",
      },
    );
    if (result.ok) {
      clearPortraitSelection();
      /* 历史 queryKey 取自 tRPC 工厂，不手拼（失效口径与 list / detail 一致）。 */
      void queryClient.invalidateQueries({
        queryKey: trpc.characterLibrary.history.queryKey({ id: detailId }),
      });
      void queryClient.invalidateQueries({ queryKey: trpc.characterLibrary.detail.queryKey() });
      invalidateList();
    }
    return result.ok;
  }, [
    clearPortraitSelection,
    deletePortraitsMut,
    detailId,
    invalidateList,
    queryClient,
    selectedPortraitUrls,
    toast,
    trpc,
  ]);

  return {
    deleteSelectedPortraits,
    deletingPortraits: deletePortraitsMut.isPending,
    history: historyQ.isSuccess ? historyQ.data : null,
    /* 读取失败 ≠ 从没生成过（#5984 P1-b）：isError 时把原因给到弹窗换错误态；
       refetch 期间清掉旧错误以免弹窗停在失败。 */
    historyError:
      historyQ.isError && !historyQ.isFetching
        ? errorText(historyQ.error, "生成历史读取失败")
        : null,
    historyLoading: historyQ.isFetching,
    retryHistory: () => {
      void historyQ.refetch();
    },
  };
}
