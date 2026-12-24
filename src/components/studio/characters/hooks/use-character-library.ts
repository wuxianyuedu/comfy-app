"use client";

// ── 角色库：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载列表查询（关键词 / 标签 AND / 状态）、预置入库、批量生图入队、生成对账
// 轮询、详情与删除。CharacterLibrary 视图只消费本 hook 返回的 controller。

import { useQueryClient } from "@tanstack/react-query";

import { useToast } from "../../panels/ToastProvider.tsx";
import { useTRPC } from "~/trpc/react";
import { useCharacterSelections } from "./use-character-library-parts";
import { useCharacterListState } from "./use-character-library-list";
import { useCharacterDetailState } from "./use-character-library-detail";
import { useCharacterCrud } from "./use-character-library-crud";
import { useCharacterGeneration } from "./use-character-library-generation";
import type { CharacterLibraryController } from "./use-character-library-types";

export type {
  CharacterDetail,
  CharacterHistoryRow,
  CharacterLibraryController,
  CharacterListItem,
  WorkflowRow,
} from "./use-character-library-types";

export function useCharacterLibrary(): CharacterLibraryController {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const {
    addManyCharacters,
    clearCharacterSelection,
    clearPortraitSelection,
    invertCharacters,
    selectedCharacterIdSet,
    selectedCharacterIds,
    selectedPortraitUrls,
    toggleCharacterSelection,
    togglePortraitSelection,
  } = useCharacterSelections();

  const {
    clearTags,
    empty,
    generating,
    invalidateList,
    items,
    listError,
    loading,
    q,
    selectedTags,
    setQ,
    setStatus,
    status,
    statusCounts,
    tagFacets,
    toggleTag,
    workflows,
    workflowsLoading,
  } = useCharacterListState();

  const {
    cancelRemove,
    closeDetail,
    detail,
    detailExtras,
    detailId,
    detailLoading,
    openDetail,
    openRemove,
    removeTarget,
    setRemoveTarget,
  } = useCharacterDetailState({
    clearPortraitSelection,
    invalidateList,
    queryClient,
    selectedPortraitUrls,
    toast,
    trpc,
  });

  const {
    confirmRemove,
    creating,
    createCharacter,
    deleting,
    seed,
    seeding,
    updateCharacter,
    updating,
  } = useCharacterCrud({
    invalidateList,
    items,
    queryClient,
    removeTarget,
    setRemoveTarget,
    toast,
    trpc,
  });

  const {
    cancelOne,
    enqueueGeneration,
    enqueuing,
    flaggedCount,
    isCancelBusy,
    regenerateFlagged,
    regenerating,
    scoreAllQuality,
    scoreOne,
    scoring,
    syncNow,
  } = useCharacterGeneration({
    clearCharacterSelection,
    generating,
    invalidateList,
    items,
    toast,
    trpc,
    workflows,
  });

  return {
    /* 生成历史 / 候选删除同属详情域，一次展开 `useCharacterDetailExtras` 的产物
     * （deleteSelectedPortraits / deletingPortraits / history / historyError /
     * historyLoading / retryHistory）——与逐个字段等价。 */
    ...detailExtras,
    cancelOne,
    cancelRemove,
    clearCharacterSelection,
    clearPortraitSelection,
    closeDetail,
    confirmRemove,
    createCharacter,
    creating,
    deleting,
    detail,
    detailId,
    detailLoading,
    empty,
    enqueueGeneration,
    enqueuing,
    generating,
    isCancelBusy,
    items,
    loading,
    listError,
    openDetail,
    openRemove,
    q,
    refresh: invalidateList,
    retryList: invalidateList,
    removeTarget,
    seed,
    seeding,
    selectedCharacterIdSet,
    addCharacterSelection: addManyCharacters,
    invertCharacterSelection: invertCharacters,
    clearTags,
    selectedCharacterIds,
    selectedPortraitUrls,
    selectedTags,
    setQ,
    setStatus,
    status,
    statusCounts,
    syncNow,
    scoreAllQuality,
    scoring,
    scoreOne,
    regenerateFlagged,
    regenerating,
    flaggedCount,
    tagFacets,
    toggleCharacterSelection,
    togglePortraitSelection,
    toggleTag,
    updateCharacter,
    updating,
    workflows,
    workflowsLoading,
  };
}
