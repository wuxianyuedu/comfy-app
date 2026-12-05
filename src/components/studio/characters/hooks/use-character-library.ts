"use client";

// ── 角色库：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载列表查询（关键词 / 标签 AND / 状态）、预置入库、批量生图入队、生成对账
// 轮询、详情与删除。CharacterLibrary 视图只消费本 hook 返回的 controller。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";
import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { useInterval } from "~/components/ui/use-interval";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import type { RouterOutputs } from "~/trpc/react";

import { useToast } from "../../ToastProvider";
import { useCharacterCancel } from "./use-character-cancel";
import { useTRPC } from "~/trpc/react";
import type { CharacterStatusFilter } from "../character-status";

/** 列表接口的行形状（服务端响应原样；createdAt 跨 JSON 边界转字符串）。 */
export type CharacterListItem = Omit<
  RouterOutputs["characterLibrary"]["list"]["items"][number],
  "createdAt"
> & {
  createdAt: string;
};

/** 详情接口的行形状。 */
export type CharacterDetail = RouterOutputs["characterLibrary"]["detail"];

/** 工作流库列表行（生图工作流选择器用）。 */
export type WorkflowRow = RouterOutputs["workflow"]["list"]["workflows"][number];

/**
 * 生成历史行：一张候选立绘对应一次生图任务，由详情页按候选的 taskId / url 对上号。
 * 形状直接取服务端 router 出参，避免 UI 侧另抄一份会漂移的契约。
 */
export type CharacterHistoryRow = RouterOutputs["characterLibrary"]["history"][number];

/** 生成对账的轮询间隔（有生成中角色时；确定性短间隔，ISSUE #4118 口径）。 */
const SYNC_INTERVAL_MS = 5000;

/** 搜索词防抖：输入框显示即时，喂给列表查询的值降频（#5205 / 规范 16 值侧唯一出口）。 */
const SEARCH_DEBOUNCE_MS = 250;

export type CharacterLibraryController = {
  /** 并入一批角色 id（全选当前筛选 / Shift 范围）。 */
  addCharacterSelection: (ids: ReadonlyArray<string>) => void;
  /** 单条取消正在生成的角色任务（只对有 taskId 的生成中行生效）。 */
  cancelOne: (id: string) => Promise<void>;
  /** 取消删除（ConfirmDialog 的关闭侧）。 */
  cancelRemove: () => void;
  /** 清空角色多选。 */
  clearCharacterSelection: () => void;
  /** 清空详情里的候选立绘勾选。 */
  clearPortraitSelection: () => void;
  /** 清空标签筛选（#5816）。 */
  clearTags: () => void;
  /** 关闭详情弹层（open 由 detailId 派生，不清掉它就「关不掉」）。 */
  closeDetail: () => void;
  /** 删除（非阻塞确认由视图挂 ConfirmDialog 承接）。 */
  confirmRemove: () => Promise<void>;
  /** 手工创建角色（标签由服务端从描述提取）。 */
  createCharacter: (values: {
    archetype: string;
    description: string;
    gender: string;
    name: string;
  }) => Promise<boolean>;
  /** 创建进行中（按钮禁用）。 */
  creating: boolean;
  /** 删除详情里勾选的候选立绘；成功清勾选并刷新 detail / list。 */
  deleteSelectedPortraits: () => Promise<boolean>;
  /** 删除进行中（按钮禁用）。 */
  deleting: boolean;
  /** 删除选中候选进行中（按钮禁用）。 */
  deletingPortraits: boolean;
  /** 详情弹层的内容（打开时现取；关闭时为 null）。 */
  detail: CharacterDetail | null;
  /** 详情弹层正在展示的角色 id。 */
  detailId: string | null;
  detailLoading: boolean;
  /** 空态文案（区分「还没有角色」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  /** 批量生图（入队后立即刷新列表；进度由轮询对账推进）。显式 ids 可重跑已就绪角色。 */
  enqueueGeneration: (workflowId: string, limit: number, ids?: Array<string>) => Promise<boolean>;
  /** 生图入队进行中（按钮禁用）。 */
  enqueuing: boolean;
  /** 最近一次批量打分发现的问题立绘数（null = 还没打过分）。 */
  flaggedCount: number | null;
  /** 是否存在「生成中」角色（驱动轮询与按钮态）。 */
  generating: boolean;
  /** 当前角色的全部生成历史（null = 没打开详情 / 还没取到）。 */
  history: Array<CharacterHistoryRow> | null;
  /** 生成历史读取失败的原因（#5984 P1-b）：null = 没失败或正在重试。 */
  historyError: string | null;
  /** 生成历史在取数中。 */
  historyLoading: boolean;
  /** 当前角色是否正在取消任务（防连点判据，视图不自己记 id）。 */
  /** 反选当前筛选结果（集合外的选中保留）。 */
  invertCharacterSelection: (ids: ReadonlyArray<string>) => void;
  isCancelBusy: (id: string) => boolean;
  /** 角色行（列表接口的形状）。 */
  items: Array<CharacterListItem>;
  /** 列表查询失败的可读原因（#6096：读失败 ≠ 角色库是空的）。null = 没失败。 */
  listError: string | null;
  loading: boolean;
  /** 打开详情弹层。 */
  openDetail: (id: string) => void;
  /** 打开删除确认弹窗（非阻塞，与资产库同一纪律）。 */
  openRemove: (id: string) => void;
  /** 关键词（受控输入）。 */
  q: string;
  refresh: () => void;
  /** 重新生成有问题的立绘（低分者退回待生成并按原链入队）。 */
  regenerateFlagged: () => Promise<boolean>;
  /** 重生成进行中（按钮禁用）。 */
  regenerating: boolean;
  /** 待删除目标（ConfirmDialog 的 open 侧）。 */
  removeTarget: string | null;
  /** 重取当前角色的生成历史（#5984 P1-b）：历史错误态的「重试」出口。 */
  retryHistory: () => void;
  /** 重试读取列表（#6096 错误态出口）。 */
  retryList: () => void;
  /** 质量打分（批量）：依次给每张已就绪立绘打分；返回有问题的张数（失败 = -1）。 */
  scoreAllQuality: () => Promise<number>;
  /** 质量打分（单张，详情弹窗用）。 */
  scoreOne: (id: string) => Promise<boolean>;
  /** 批量打分进行中（按钮禁用）。 */
  scoring: boolean;
  /** 预置一批角色（组合式生成器；同种子重跑幂等）。 */
  seed: (count: number) => Promise<boolean>;
  seeding: boolean;
  /** 角色卡多选（批量生图只对选中的 id 入队）。 */
  selectedCharacterIds: Array<string>;
  /** 选中 id 的集合视图：卡片判 selected 用 O(1) 的 has，不再逐项 includes。 */
  selectedCharacterIdSet: ReadonlySet<string>;
  /** 详情里勾选待删的候选立绘 url。 */
  selectedPortraitUrls: Array<string>;
  /** 当前选中的标签（多选，AND 语义）。 */
  selectedTags: Array<string>;
  /** 关键词输入。 */
  setQ: (q: string) => void;
  /** 切状态过滤档。 */
  setStatus: (status: CharacterStatusFilter) => void;
  status: CharacterStatusFilter;
  /** 状态角标（各状态角色数）。 */
  statusCounts: Record<string, number>;
  /** 手动触发一次生成对账（轮询之外的即时口）。 */
  syncNow: () => void;
  /** 标签分面（当前过滤条件下每个标签的命中数，降序）。 */
  tagFacets: Array<{ count: number; tag: string }>;
  /** 切换一张角色卡的多选态。 */
  toggleCharacterSelection: (id: string) => void;
  /** 切换一张候选立绘的删除勾选态。 */
  togglePortraitSelection: (url: string) => void;
  /** 切换一个标签的选中态。 */
  toggleTag: (tag: string) => void;
  /** 更新角色档案（描述 / 原型变了由服务端重提标签）。 */
  updateCharacter: (
    id: string,
    values: { archetype: string; description: string; gender: string },
  ) => Promise<boolean>;
  /** 保存修改进行中（按钮禁用）。 */
  updating: boolean;
  /** 工作流库列表（生图工作流选择器；挑可执行图片工作流的职责在视图）。 */
  workflows: Array<WorkflowRow>;
  workflowsLoading: boolean;
};

/** 角色卡多选 + 详情候选勾选的状态与切换（从主 controller 拆出，守住函数长度硬闸）。 */
function useCharacterSelections() {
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
function useCharacterDialogActions(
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
type DetailExtrasInput = {
  clearPortraitSelection: () => void;
  detailId: string | null;
  invalidateList: () => void;
  queryClient: QueryClient;
  selectedPortraitUrls: Array<string>;
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
};

/** 生成历史取数与候选立绘删除：同属详情域，一起拆出以守住函数长度硬闸。 */
function useCharacterDetailExtras(input: DetailExtrasInput) {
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

  const items = useMemo<CharacterListItem[]>(
    () =>
      (listQ.data?.items ?? []).map((row) => ({
        ...row,
        createdAt:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      })),
    [listQ.data],
  );

  /* ── 写动作：预置 / 入队 / 对账 / 删除 ─────────────────────────── */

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
      // 对账失败不打断轮询：下一轮再试（任务仍在队列里推进）。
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
    clearTags: () => setSelectedTags([]),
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
