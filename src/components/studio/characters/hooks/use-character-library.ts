"use client";

// ── 角色库：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载列表查询（关键词 / 标签 AND / 状态）、预置入库、批量生图入队、生成对账
// 轮询、详情与删除。CharacterLibrary 视图只消费本 hook 返回的 controller。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { useInterval } from "~/components/ui/use-interval";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";

import { useToast } from "../../ToastProvider";
import { useCharacterCancel } from "./use-character-cancel";
import { useTRPC } from "~/trpc/react";
import type { CharacterStatusFilter } from "../character-status";

/** 列表接口的行形状（服务端响应原样；createdAt 跨 JSON 边界转字符串）。 */
const SYNC_INTERVAL_MS = 5000;

/** 搜索词防抖：输入框显示即时，喂给列表查询的值降频（#5205 / 规范 16 值侧唯一出口）。 */
const SEARCH_DEBOUNCE_MS = 250;
/* #6444 拆件：类型契约住 `-types`、子 hook 住 `-parts`。这里按原路径转出/导入，
 * `~/components/studio/characters/hooks/use-character-library` 的导入面零改动。 */
import {
  useCharacterDialogActions,
  useCharacterDetailExtras,
  useCharacterSelections,
} from "./use-character-library-parts";
import type { CharacterLibraryController, CharacterListItem } from "./use-character-library-types";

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

  const [q, setQ] = useState("");
  /* 显示即时、请求滞后：q 给输入框，debouncedQ 喂列表查询与空态（#5205）。 */
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);
  const [status, setStatus] = useState<CharacterStatusFilter>("all");
  const [selectedTags, setSelectedTags] = useState<Array<string>>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  /** 最近一次批量打分发现的问题立绘数（null = 还没打过分）。 */
  const [flaggedCount, setFlaggedCount] = useState<number | null>(null);
  /** 轮询去重：一次只允许一个对账请求在飞。 */
  const syncingRef = useRef(false);

  const listQ = useQuery(
    trpc.characterLibrary.list.queryOptions({
      q: debouncedQ,
      status,
      tags: selectedTags,
      take: 200,
    }),
  );
  const workflowsQ = useQuery(trpc.workflow.list.queryOptions(undefined));
  const workflows = useMemo(() => workflowsQ.data?.workflows ?? [], [workflowsQ.data]);
  const detailQ = useQuery(
    trpc.characterLibrary.detail.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null },
    ),
  );
  const invalidateList = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: trpc.characterLibrary.list.queryKey() });
  }, [queryClient, trpc]);
  /* 生成历史与候选删除同属详情域，拆到 useCharacterDetailExtras（函数长度硬闸）。 */
  const detailExtras = useCharacterDetailExtras({
    clearPortraitSelection,
    detailId,
    invalidateList,
    queryClient,
    selectedPortraitUrls,
    toast,
    trpc,
  });

  const items = useMemo<Array<CharacterListItem>>(
    () =>
      (listQ.data?.items ?? []).map((row) => ({
        ...row,
        createdAt:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      })),
    [listQ.data],
  );

  const seedMut = useMutation(trpc.characterLibrary.seed.mutationOptions());
  const enqueueMut = useMutation(trpc.characterLibrary.enqueueGeneration.mutationOptions());
  const syncMut = useMutation(trpc.characterLibrary.syncGeneration.mutationOptions());
  const deleteMut = useMutation(trpc.characterLibrary.delete.mutationOptions());
  const createMut = useMutation(trpc.characterLibrary.create.mutationOptions());
  const updateMut = useMutation(trpc.characterLibrary.update.mutationOptions());
  const scoreAllMut = useMutation(trpc.characterLibrary.scoreAllQuality.mutationOptions());
  const scoreOneMut = useMutation(trpc.characterLibrary.scoreQuality.mutationOptions());
  const regenerateMut = useMutation(trpc.characterLibrary.regenerateFlagged.mutationOptions());

  /** 手工创建一个角色（标签由服务端从描述提取）。 */
  const createCharacter = useCallback(
    async (values: { archetype: string; description: string; gender: string; name: string }) => {
      const result = await runAsyncAction(
        async () => {
          await createMut.mutateAsync(values);
          return { ok: true, detail: `已创建角色「${values.name}」` };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "创建角色失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [createMut, invalidateList, toast],
  );

  /** 更新角色档案（描述 / 原型变了由服务端重提标签；撞名转 409 文案）。 */
  const updateCharacter = useCallback(
    async (id: string, values: { archetype: string; description: string; gender: string }) => {
      const result = await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, ...values });
          return { ok: true, detail: "已保存修改" };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "保存修改失败，请稍后重试",
        },
      );
      invalidateList();
      void queryClient.invalidateQueries({ queryKey: trpc.characterLibrary.detail.queryKey() });
      return result.ok;
    },
    [invalidateList, queryClient, toast, trpc, updateMut],
  );

  const seed = useCallback(
    async (count: number): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await seedMut.mutateAsync({
            count,
            // 固定种子：同参数重跑幂等（撞名跳过），不会翻倍膨胀。
            seed: 20_261_125,
          });
          return {
            ok: true,
            detail:
              res.skipped > 0
                ? `已预置 ${res.created} 个角色（${res.skipped} 个与现有角色同名，已跳过）`
                : `已预置 ${res.created} 个角色`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "预置角色失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [invalidateList, seedMut, toast],
  );

  const enqueueGeneration = useCallback(
    async (workflowId: string, limit: number, ids?: Array<string>): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          /* 显式 ids 走「重跑指定角色」（已就绪也会出新候选）；不传则服务端取 draft / failed。 */
          const res = await enqueueMut.mutateAsync(
            ids === undefined ? { workflowId, limit } : { workflowId, limit, ids },
          );
          return {
            ok: true,
            detail: `已入队 ${res.enqueued} 个角色的生图任务（工作流：${res.workflowName}）`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "生图任务入队失败，请稍后重试",
        },
      );
      invalidateList();
      if (result.ok) {
        clearCharacterSelection();
      }
      return result.ok;
    },
    [clearCharacterSelection, enqueueMut, invalidateList, toast],
  );

  /** 对账一次：把生成中角色的任务终态回写，再刷新列表。 */
  const syncNow = useCallback(async () => {
    if (syncingRef.current) {
      return;
    }
    syncingRef.current = true;
    try {
      await syncMut.mutateAsync();
      invalidateList();
    } catch {
      /* catch-ignore: 对账失败不打断轮询：下一轮再试（任务仍在队列里推进）。 */
    } finally {
      syncingRef.current = false;
    }
  }, [invalidateList, syncMut]);

  /* 单条取消与队列页同口径：防连点走 useItemAction，成败文案走 runAsyncAction。 */
  const report = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
    [toast],
  );
  const cancelControl = useCharacterCancel({ items, report, syncNow });

  const confirmRemove = useCallback(async (): Promise<void> => {
    if (removeTarget === null) {
      return;
    }
    const target = items.find((row) => row.id === removeTarget)?.name ?? "角色";
    await runAsyncAction(
      async () => {
        await deleteMut.mutateAsync({ id: removeTarget });
        return { ok: true, detail: `已删除角色 ${target}` };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "删除失败，请稍后重试",
      },
    );
    setRemoveTarget(null);
    invalidateList();
  }, [deleteMut, invalidateList, items, removeTarget, toast]);

  /** 质量打分（批量）：依次给每张已就绪立绘打分；返回有问题的张数。 */
  const scoreAllQuality = useCallback(async (): Promise<number> => {
    let flagged = 0;
    const result = await runAsyncAction(
      async () => {
        const res = await scoreAllMut.mutateAsync();
        flagged = res.flagged.length;
        setFlaggedCount(res.flagged.length);
        return {
          ok: true,
          detail:
            res.flagged.length > 0
              ? `已为 ${res.scored} 张立绘打分：${res.flagged.length} 张有问题，建议重新生成`
              : `已为 ${res.scored} 张立绘打分：全部正常`,
        };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "质量打分失败，请稍后重试",
      },
    );
    invalidateList();
    return result.ok ? flagged : -1;
  }, [invalidateList, scoreAllMut, toast]);

  /** 质量打分（单张，详情弹窗用）。 */
  const scoreOne = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await scoreOneMut.mutateAsync({ id });
          return {
            ok: true,
            detail: `「${res.name}」立绘质量分 ${res.score}${res.needsRegeneration ? "（建议重新生成）" : ""}`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "质量打分失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [invalidateList, scoreOneMut, toast],
  );

  /** 重新生成有问题的立绘：低分角色退回待生成并按原链入队。 */
  const regenerateFlagged = useCallback(async (): Promise<boolean> => {
    const imageWorkflows = workflows.filter(
      (workflow) => workflow.taskType === "T2I" || workflow.taskType === "TXT2IMG",
    );
    const workflowId =
      imageWorkflows.find((workflow) => workflow.name.toLowerCase().includes("minimax"))?.id ??
      imageWorkflows[0]?.id ??
      null;
    if (workflowId === null) {
      toast.error("没有可用的文生图工作流，无法重新生成");
      return false;
    }
    const result = await runAsyncAction(
      async () => {
        const res = await regenerateMut.mutateAsync({ workflowId });
        return {
          ok: true,
          detail: `已重新生成 ${res.regenerated} 张问题立绘（工作流：${res.workflowName}）`,
        };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "重新生成失败，请稍后重试",
      },
    );
    invalidateList();
    return result.ok;
  }, [invalidateList, regenerateMut, toast, workflows]);

  /* ── 生成中角色的确定性轮询（P12：useInterval）；页签隐藏自动暂停。 ── */
  const generating = (listQ.data?.statusCounts.generating ?? 0) > 0;
  const generatingRef = useRef(false);
  useEffect(() => {
    generatingRef.current = generating;
  }, [generating]);

  useInterval(
    () => {
      if (!generatingRef.current) {
        return;
      }
      void syncNow();
    },
    { ms: SYNC_INTERVAL_MS },
  );
  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }, []);
  const { openDetail, openRemove } = useCharacterDialogActions(
    clearPortraitSelection,
    setDetailId,
    setRemoveTarget,
  );

  const empty = useMemo(() => {
    if (debouncedQ.trim() === "" && selectedTags.length === 0 && status === "all") {
      return {
        title: "角色库还是空的",
        hint: "先「预置角色」批量生成一批档案，再用「批量生图」给它们逐一立绘。",
      };
    }
    return { title: "没有匹配的角色", hint: "换个关键词、少选几个标签，或切一个状态档试试。" };
  }, [debouncedQ, selectedTags.length, status]);

  return {
    /* 生成历史 / 候选删除同属详情域，一次展开 `useCharacterDetailExtras` 的产物
     * （deleteSelectedPortraits / deletingPortraits / history / historyError /
     * historyLoading / retryHistory）——与逐个字段等价，且把控制器保持在函数长度硬闸内。 */
    ...detailExtras,
    cancelOne: cancelControl.cancelOne,
    cancelRemove: () => {
      setRemoveTarget(null);
    },
    clearCharacterSelection,
    clearPortraitSelection,
    closeDetail: () => {
      setDetailId(null);
      clearPortraitSelection();
    },
    confirmRemove,
    createCharacter,
    creating: createMut.isPending,
    deleting: deleteMut.isPending,
    detail: detailQ.isSuccess ? detailQ.data : null,
    detailId,
    detailLoading: detailQ.isFetching,
    empty,
    enqueueGeneration,
    enqueuing: enqueueMut.isPending,
    generating,
    isCancelBusy: cancelControl.isCancelBusy,
    items,
    loading: listQ.isPending,
    listError: listQ.isError ? errorText(listQ.error, "角色库读取失败") : null,
    openDetail,
    openRemove,
    q,
    refresh: invalidateList,
    retryList: invalidateList,
    removeTarget,
    seed,
    seeding: seedMut.isPending,
    selectedCharacterIdSet,
    addCharacterSelection: addManyCharacters,
    invertCharacterSelection: invertCharacters,
    clearTags: () => {
      setSelectedTags([]);
    },
    selectedCharacterIds,
    selectedPortraitUrls,
    selectedTags,
    setQ,
    setStatus,
    status,
    statusCounts: listQ.data?.statusCounts ?? {},
    syncNow: () => {
      void syncNow();
    },
    scoreAllQuality,
    scoring: scoreAllMut.isPending,
    scoreOne,
    regenerateFlagged,
    regenerating: regenerateMut.isPending,
    flaggedCount,
    tagFacets: listQ.data?.tagFacets ?? [],
    toggleCharacterSelection,
    togglePortraitSelection,
    toggleTag,
    updateCharacter,
    updating: updateMut.isPending,
    workflows,
    workflowsLoading: workflowsQ.isPending,
  };
}
