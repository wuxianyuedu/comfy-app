"use client";

// ── 历史记录列表：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载查询、筛选/排序/分页、详情弹层开关、取消/删除/重试三个动作。
// HistoryList 视图只消费本 hook 返回的 controller，不再自己发请求。

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { runAsyncAction, type ActionReport } from "~/lib/async-action";
/* 失败态的派生（#5697）单独成一处纯函数：文案翻译与「这是不是服务不可达」都走
   `~/lib/error-message` —— 与那里的网络层词表共用一份，不在历史页另写一套正则；
   派生单独成文件是为了不把本 hook 顶穿「函数长度 400 行」硬闸。 */
import { useHistoryListErrorState } from "./use-history-list-error-state";
/* 取消走集中出口（`task-cancel-client`）：这里此前自己挂了一份
 * `useMutation(trpc.task.cancel.mutationOptions())`，于是「取消失败怎么提示」在历史面板与画布
 * 面板各说一套（§12.14 端点收口）。取消的服务端语义见 ADR §14 D2。 */
import { cancelTask } from "~/lib/task-cancel-client";
/* 输出目录 / 复制去重投（ISSUE #4619）：与队列页同一份实现 ——
 * 目录走 `revealTaskFolder`（comfyapp:// 深链 + 失败文案单一出处），
 * 复制走 `useCopyResult`；#4769 起复制的载荷是**全量参数 JSON**（详情接口
 * 现取 + 与详情弹窗同一套派生），不再是只有三列的行内文本。 */
import { revealTaskFolder } from "~/lib/history-detail-actions";
import { useCopyResult } from "~/components/ui/use-copy-feedback";
import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";
import { useItemAction } from "~/components/ui/use-item-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";

import { useToast } from "../../ToastProvider";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import {
  buildModelTestRetryPayload,
  buildReprintPayload,
  taskWorkflowId,
  workflowIOOfDetailFull,
} from "../history-detail-derive";
import type { ModelTestRetryPayload } from "../history-detail-derive";
import {
  countByStatus,
  emptyStateText,
  filterTasks,
  groupByDate,
  paginateGroups,
} from "../history-list-derive";
import {
  FILTERS,
  type FilterKey,
  type HistoryDateRange,
  type HistoryMediaFilter,
  type SortKey,
  type TaskDetail,
  type TaskItem,
} from "../history-types";
import { useSimulatedProgress } from "../history-utils";
import { useStableHistoryTasks } from "./use-stable-history-tasks";
import { useHistoryRefresh } from "./use-history-refresh";
import { useHistoryFilters } from "./use-history-filters";
import { useHistorySelection } from "./use-history-selection";
import type { HistoryBatchReport } from "./use-history-selection";
import { useTRPC } from "~/trpc/react";

/** 空 IO 表：引用恒定（未查到工作流时沿用同一个对象，不每次渲染造新的）。 */
const EMPTY_WORKFLOW_IO: WorkflowIOMap = {};

export type HistoryListController = {
  /** 批量动作（#5704）：全部只编排既有单条出口，不复制删除 / 入库 / 复制实现。 */
  batch: {
    busy: boolean;
    cancelDelete: () => void;
    confirmDelete: () => Promise<void>;
    copySelected: () => Promise<void>;
    /** 批量入库的结果由弹窗交回，这里统一记结果并保留失败项选中（#5704）。 */
    noteResult: (report: HistoryBatchReport) => void;
    openFolders: () => Promise<void>;
    pendingDelete: boolean;
    removeSelected: () => void;
    report: HistoryBatchReport | null;
  };
  cancel: (id: string) => Promise<void>;
  /** 取消删除（ConfirmDialog 的关闭侧，ISSUE #3771）。 */
  cancelRemove: () => void;
  canLoadMore: boolean;
  /** 清除全部筛选（状态 / 关键词 / 项目 / 媒体 / 日期）。 */
  clearFilters: () => void;
  closeDetail: () => void;
  /** 关闭执行日志弹窗（ISSUE #4619）。 */
  closeLog: () => void;
  /** 确认删除待删目标（ConfirmDialog 的确认侧，ISSUE #3771）。 */
  confirmRemove: () => Promise<void>;
  /** 「复制去重投」：把本次提交的全部参数折成 JSON 复制到剪贴板（ISSUE #4769，
   *  粘贴侧 = 测试模型的 JSON 输入模式）。 */
  copyForReprint: (task: TaskItem) => Promise<void>;
  /** 各状态计数（服务端 GROUP BY 的**真实总数**，不是已拉取行的计数）；
   *  key 为 FilterKey 或任务 status。 */
  counts: Record<string, number>;
  /** 日期范围筛选（#5706）：all / today / 7d / 30d。 */
  dateRange: HistoryDateRange;
  detail: TaskDetail | null;
  /** 详情读取失败（与「不存在」分开，#5697）：null = 没失败。 */
  detailError: string | null;
  detailId: string | null;
  detailLoading: boolean;
  /** 详情确实不存在（服务端答 NOT_FOUND）—— 与「读取失败」分开（#5697）。 */
  detailMissing: boolean;
  /** 空态文案（区分「一条都没有」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  filter: FilterKey;
  filteredCount: number;
  /** 状态 / 关键词 / 项目 / 媒体 / 日期任一非默认（空态给「清除筛选」出口）。 */
  hasActiveFilters: boolean;
  /** 已经读到过数据吗（#5697）：刷新失败时为 true ⇒ 走「保留旧数据 + 轻提示」那一档，
   *  不整页替换成错误态（用户上下文不丢）。 */
  hasLoadedTasks: boolean;
  /** 「这一条在重试吗」的判据（收在 `useItemAction` 里，视图不再自己比较）。 */
  isRetrying: (id: string) => boolean;
  /** 这一条的动作（输出目录 / 复制去重投）正在进行吗。 */
  isRowBusy: (id: string) => boolean;
  /** 关键词输入（#5706）：提示词 / 模型名 / 工作流名；250ms 防抖后才进查询。 */
  keyword: string;
  /** 列表读取失败（#5697）：null = 没失败。有它就不该说「暂无任务记录」。 */
  listError: string | null;
  /** 这次失败是**服务不可达**（本地服务退出 / 连接被拒）—— 出口要指向 ComfyUI 页。 */
  listUnreachable: boolean;
  loading: boolean;
  /** 正在拉取下一页（滚动到底自动加载的请求在飞）。 */
  loadingMore: boolean;
  loadMore: () => void;
  /** 正在查看执行日志的那条（快照）；null = 弹窗关着。 */
  logTarget: QueueTaskLogTarget | null;
  /** 媒体类型筛选（#5706）：all / image / video / audio，服务端按应用层判据过滤。 */
  mediaFilter: HistoryMediaFilter;
  /** 模式契约注册表（只含用户改过的模式）：详情弹窗按它 + 任务模式枚举工坊对外口。
   *  未加载 / 失败时为 null，工坊参数回落内置默认契约。 */
  modeContracts: ReadonlyArray<ModeContract> | null;
  openDetail: (id: string) => void;
  /** 打开这一条的产物目录（comfyapp:// 深链，与队列页同一份实现）。 */
  openFolder: (task: TaskItem) => Promise<void>;
  /** 打开这一条的执行日志弹窗（与队列页同一份组件）。 */
  openLog: (task: TaskItem) => void;
  /** 进行中任务的模拟进度 Map。 */
  progressMap: Record<string, number>;
  /** 项目筛选（#5706）：空串 = 全部项目。 */
  projectFilter: string;
  /** 项目筛选的可选项（服务端项目表，按最近更新倒序）。 */
  projects: ReadonlyArray<{ id: string; name: string }>;
  refresh: () => void;
  /** 打开删除确认弹窗（非阻塞，ISSUE #3771）。 */
  remove: (id: string) => void;
  /** 待删除的任务 id（ConfirmDialog 的 open 侧，ISSUE #3771）。 */
  removeTarget: string | null;
  /** 「重试」= 带参回到测试模型的统一输入（#4841）：用户确认后点「生成」
   *  才真正重跑，不再直接复投。 */
  retry: (task: TaskItem) => Promise<void>;
  /** 重试读取详情（#5697）：失败态的出口。 */
  retryDetail: () => void;
  retryingId: string | null;
  /** 重试读取列表（#5697）：失败态的出口 —— 重新读一次，筛选与已加载页都不丢。 */
  retryList: () => void;
  /** 选择模型（#5704）：跨页保持，刷新不丢；批量动作只作用于已加载行。 */
  selection: {
    clear: () => void;
    count: number;
    ids: ReadonlySet<string>;
    isSelected: (id: string) => boolean;
    keepOnly: (ids: Array<string>) => void;
    selectFiltered: () => void;
    selectLoaded: () => void;
    toggle: (id: string) => void;
  };
  /** 日期范围（在下拉里选的预设）。 */
  setDateRange: (range: HistoryDateRange) => void;
  /** 关键词输入（受控值；查询吃 250ms 防抖副本）。 */
  setKeyword: (keyword: string) => void;
  setMediaFilter: (media: HistoryMediaFilter) => void;
  setProjectFilter: (projectId: string) => void;
  setSort: (sort: SortKey) => void;
  sort: SortKey;
  switchFilter: (filter: FilterKey) => void;
  tasks: Array<TaskItem>;
  /** 终态任务总数（服务端随页回带；首页还没拉到时为 null）。
   *  历史页「已加载 X / 总数 Y」的 Y。 */
  total: number | null;
  /** 当前可见的日期分组（已拉取各页的并集；翻页走服务端 skip，#4044）。 */
  visibleGroups: Array<{ items: Array<TaskItem>; key: string }>;
  visibleTotal: number;
  /** 本任务所用工作流的 IO 定义（参数可读名从它的 `label` 查）。
   *  工作流已被删除 / 查询未回来时是空表，参数名如实回落 pin 名。 */
  workflowIO: WorkflowIOMap;
};

/**
 * 历史记录列表的全部逻辑。「打开详情」只有列表行一个入口（HistoryList 每行挂 openDetail）。
 * 此前还订阅过一个 open-task 事件、注释称 VideoQueueModal 会派发，而派发方早已搬走 ——
 * 无触发源的监听器不报错，只误导后来者以为别处能打开详情；tests/app-event-pairing.test.ts 现在拦得住只剩一端的通道。
 */
export function useHistoryList(args: {
  /** 「重试」折好载荷后的落点（#4841）：工作区把载荷带到「测试模型」页预填
   *  并切页签。由 HistoryList 的 props 注入（工作区 → 页签栈 → 历史视图）。 */
  onReprintToModelTest: (payload: ModelTestRetryPayload) => void;
}): HistoryListController {
  const { onReprintToModelTest } = args;
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<FilterKey>("ALL");
  const [sort, setSort] = useState<SortKey>("newest");
  const [detailId, setDetailId] = useState<string | null>(null);
  /* 关键词 / 项目 / 媒体 / 日期（#5706）收在 useHistoryFilters：状态、防抖、
   * 项目候选与查询入参同一处；listInput 供无限查询键与缓存改写共用。 */
  const { filters, listInput } = useHistoryFilters({ filter, sort, trpc });
  /* 重试忙碌位收在 useItemAction（§16.2.4.40）：四处共用一份「同一条重复点」判据。 */
  const retryAction = useItemAction();
  /* 历史页刷新策略（#5700）：不轮询；刷新只重置当前筛选到第一页（1 个请求）。 */
  const isTabActive = useViewTabActive();
  const listKey = trpc.task.list.infiniteQueryKey(listInput);
  const tasksQ = useInfiniteQuery(
    trpc.task.list.infiniteQueryOptions(listInput, {
      getNextPageParam: (lastPage) => {
        if (!lastPage.hasMore) {
          return undefined;
        }
        /* cursor 是扫描前沿（#4741）：media 过滤时不能按命中数推进，否则重扫。 */
        return lastPage.nextScanCursor;
      },
      /* 首屏仍会拉一页；之后再启用（切回页签）不自动重取已加载的 N 页。
       * staleTime 置无穷：历史是终态只读列表，所有自动重取（切页签 / 重连 /
       * 聚焦）都应由本 hook 的 1 页刷新接管，而不是 TanStack 默认的全页重取。 */
      enabled: isTabActive,
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const hasMore = tasksQ.data?.pages.at(-1)?.hasMore ?? false;
  const loadedPageCount = tasksQ.data?.pages.length ?? 0;
  /* 终态任务总数（服务端随页回带，各页同值）：历史页「已加载 X / 总数 Y」的 Y。
   * 一页都没拉到（加载中）时为 null。媒体筛选的判据在应用层（扩展名 / 媒体元
   * 数据），SQL 计数复刻不出来 —— 带媒体筛选时服务端 total 是「SQL 口径」的
   * 行数、不是媒体命中数，界面退回「已加载」口径，不拿一个对不上的总数充数。 */
  const serverTotal = tasksQ.data?.pages.at(-1)?.total ?? null;
  const total = filters.mediaFilter === "all" ? serverTotal : null;
  /* 各页并集（按 id 去重、保持「新到旧」的页序）：渲染期从查询结果派生，
   * 不在 effect 里 setState（规范 8.6 / 2.4）；刷新内容不变时沿用旧引用，
   * 否则 100 张已 memo 的卡片会跟着新数组一起失效。 */
  const tasks = useStableHistoryTasks(tasksQ.data?.pages);
  const loading = tasksQ.isLoading;
  const progressMap = useSimulatedProgress(tasks);
  /* 读取失败 ≠ 没有记录（#5697）：失败态的派生与重试出口在
     `use-history-list-error-state`；刷新策略在 `useHistoryRefresh`（#5700）。 */
  const { refresh } = useHistoryRefresh({ isTabActive, listKey, loadedPageCount });

  const openDetail = useCallback((id: string) => {
    setDetailId(id);
  }, []);
  const closeDetail = useCallback(() => {
    setDetailId(null);
  }, []);

  const detailQ = useQuery(
    trpc.task.detail.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null && detailId !== "" },
    ),
  );
  /* 详情直接派生自查询结果：detailId 切换时 isPending 自动为 true、data 为 null，
     open 清空逻辑不再需要本地镜像 state。 */
  const detail = detailQ.isSuccess ? detailQ.data : null;
  const detailLoading = detailQ.isPending;
  const {
    detailError,
    detailMissing,
    hasLoadedTasks,
    listError,
    listUnreachable,
    retryDetail,
    retryList,
  } = useHistoryListErrorState({ detailQuery: detailQ, listQuery: tasksQ });
  /* 参数可读名要按工作流 IO 的作者标签查 —— 任务行里只存了 pin 名
   *（`replace` / `aspect_ratio` / `megapixels`），那是 ComfyUI 的程序名。
   * 必须用 `workflow.detailFull`：它把落库的「勾选了哪个 pin」富化成带 label
   *（作者标签 > 本地化名 > pin 名）与默认值的条目，IO 预览显示的就是这一套；
   * 轻量 `workflow.detail` 只给原始列，label 为空 → 历史只能回落 pin 名，
   * 且没提交值的端口整行缺失（ISSUE #5118）。工作流已被删除时查询失败，
   * 这里保持空表，参数名如实显示 pin 名 —— 不编。 */
  const detailWorkflowId = detail ? taskWorkflowId(detail) : null;
  const ioQ = useQuery(
    trpc.workflow.detailFull.queryOptions(
      { id: detailWorkflowId ?? "" },
      { enabled: detailWorkflowId !== null && detailWorkflowId !== "" },
    ),
  );
  const workflowIO = useMemo<WorkflowIOMap>(
    () => (ioQ.isSuccess ? workflowIOOfDetailFull(ioQ.data) : EMPTY_WORKFLOW_IO),
    [ioQ.isSuccess, ioQ.data],
  );
  /* 模式契约注册表：详情弹窗按「任务模式 + 生效契约」枚举工坊对外口（与工坊
   * 封装页、工作流库画布卡片同一份口径）。只在打开详情时拉，列表态不空跑。 */
  const contractsQ = useQuery(
    trpc.llm.modeContractsGet.queryOptions(undefined, {
      enabled: detailId !== null && detailId !== "",
    }),
  );
  /* SAFETY: 类型断言已复核 */
  const modeContracts = (contractsQ.data?.contracts ?? null) as ReadonlyArray<ModeContract> | null;

  /* 排序已在服务端完成（#5701，ORDER BY 与 cursor 同一顺序）；这里只做状态
   * 过滤兜底，不再对已加载行二次排序 —— 否则跨页会重排已可见卡片、日期分组
   * 与滚动锚点跟着跳。 */
  const filtered = useMemo(() => filterTasks(tasks, filter), [tasks, filter]);

  /* 状态枚上的计数用服务端的 GROUP BY（真实总数，不是「已拉取的行」的计数，
   * ISSUE #5009 反馈：历史有多少就显示多少）；首页未到时退回已拉取行的计数。
   * ALL = 终态任务总数。媒体筛选的判据在应用层、不进 SQL 计数 —— 此时服务端
   * 那组数与本屏能看到的行对不上（会出现「全部 0、已完成 13、下面却有卡片」），
   * 整组退回已加载口径，四枚角标与列表同一份事实。 */
  const serverStatusCounts = tasksQ.data?.pages.at(-1)?.statusCounts ?? null;
  const counts = useMemo<Record<string, number>>(() => {
    if (filters.mediaFilter !== "all") {
      return countByStatus(tasks);
    }
    const base = serverStatusCounts ?? countByStatus(tasks);
    return { ALL: total ?? base.ALL ?? 0, ...base };
  }, [filters.mediaFilter, serverStatusCounts, tasks, total]);
  /* 已拉取的行全部可见（分页走服务端 cursor，#4044）；「还有没有下一页」由
   * 服务端的 hasMore 回答——media 过滤的 400 行截断也因此对调用方可见。 */
  const { visibleGroups, visibleTotal } = useMemo(
    () => paginateGroups(groupByDate(filtered), tasks.length),
    [filtered, tasks],
  );
  const canLoadMore = hasMore;
  const empty = useMemo(() => {
    /* 有关键词 / 项目 / 媒体 / 日期（或状态）筛选时，「一条都没有」与
     * 「当前条件下没有」是两件事：后者要指回筛选本身，而不是让用户去
     * 创作台生成内容。 */
    if (filters.hasActiveFilters) {
      return {
        hint: "调整筛选条件，或清除筛选查看全部任务。",
        title: "没有匹配的任务",
      };
    }
    const label = FILTERS.find((f) => f.key === filter)?.label ?? "";
    return emptyStateText(filter, label);
  }, [filter, filters.hasActiveFilters]);

  const switchFilter = useCallback((filterKey: FilterKey) => {
    setFilter(filterKey);
  }, []);
  const loadMore = useCallback(() => {
    if (!hasMore) {
      return;
    }
    void tasksQ.fetchNextPage();
  }, [hasMore, tasksQ]);

  const deleteTask = useMutation(trpc.task.delete.mutationOptions());

  /* 反馈通道：成功 info、失败 error，文案统一走 ~/lib/async-action 的 errorMessage。 */
  const report: ActionReport = useCallback(
    (kind, message) => (kind === "ok" ? toast.info(message) : toast.error(message)),
    [toast],
  );

  const cancel = useCallback(
    async (id: string) => {
      await runAsyncAction(() => cancelTask(id), {
        report,
        failureText: "取消失败，请稍后重试",
        successText: "已发送取消请求",
      });
      refresh();
    },
    [refresh, report],
  );

  /* 删除走非阻塞确认弹窗（#3771）：原生 confirm() 在 IAB 里可冻结渲染进程。 */
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const remove = useCallback((id: string) => {
    setRemoveTarget(id);
  }, []);
  const cancelRemove = useCallback(() => {
    setRemoveTarget(null);
  }, []);
  const confirmRemove = useCallback(async () => {
    const id = removeTarget;
    if (!id) {
      return;
    }
    setRemoveTarget(null);
    await runAsyncAction(
      async () => {
        await deleteTask.mutateAsync({ id });
        /* 乐观移除：直接改无限查询缓存里的各页（避免本地镜像 state，#4044） */
        queryClient.setQueryData(
          trpc.task.list.infiniteQueryKey(listInput),
          /* 键自带 DataTag：`old` 的形状由查询结果推导，不再手写窄类型 */
          (old) => {
            if (!old) {
              return old;
            }
            return {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                tasks: page.tasks.filter((task) => task.id !== id),
              })),
            };
          },
        );
        if (detailId === id) {
          setDetailId(null);
        }
      },
      { report, failureText: "删除失败", successText: "已删除任务" },
    );
  }, [deleteTask, detailId, listInput, removeTarget, report, queryClient, trpc]);

  /* 重试 = 折成带参预填载荷交给「测试模型」，用户确认后点生成才真正重跑（#4841）。 */
  const retry = useCallback(
    async (task: TaskItem) => {
      await retryAction.run(task.id, async () => {
        await runAsyncAction(
          async () => {
            const taskDetail = await queryClient.fetchQuery(
              trpc.task.detail.queryOptions({ id: task.id }),
            );
            const contracts = await queryClient.fetchQuery(
              trpc.llm.modeContractsGet.queryOptions(undefined),
            );
            onReprintToModelTest(
              buildModelTestRetryPayload({
                detail: taskDetail,
                mode: taskDetail.type,
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                contracts: contracts.contracts ?? null,
              }),
            );
            return { ok: true as const };
          },
          {
            report,
            failureText: "重试失败：未能取到该任务的参数",
            successText: "已在「测试模型」预填该任务的参数 —— 确认后点「生成」开始重试",
          },
        );
      });
    },
    [onReprintToModelTest, queryClient, report, retryAction, trpc],
  );

  /* 行级动作（#4619）：目录 / 复制 / 日志都复用队列页同一份实现。 */
  const rowAction = useItemAction();
  const copyText = useCopyResult();

  const openFolder = useCallback(
    async (task: TaskItem) => {
      await rowAction.run(task.id, async () => {
        /* 成败与文案都由 `revealTaskFolder` 的 `{ ok, detail }` 表达（与队列页
         * 同一口径），这里不重复抄一份成功/失败判断。 */
        const result = await revealTaskFolder(task.id);
        await runAsyncAction(() => Promise.resolve(result), {
          report,
          failureText: "未能打开输出目录，可在任务详情里复制文件路径",
        });
      });
    },
    [report, rowAction],
  );

  const copyForReprint = useCallback(
    async (task: TaskItem) => {
      await rowAction.run(task.id, async () => {
        await runAsyncAction(
          async () => {
            /* 全量参数在详情接口里（task.list 的行只有提示词/工作流/类型三列，
             * ISSUE #4619 时的已知边界）。复制那一刻现取详情 + 模式契约，按详情
             * 弹窗同一套派生（buildReprintPayload）折成 JSON —— 复制走的与用户
             * 在详情里看到的参数表一字不差。 */
            const taskDetail = await queryClient.fetchQuery(
              trpc.task.detail.queryOptions({ id: task.id }),
            );
            const contractsData = await queryClient.fetchQuery(
              trpc.llm.modeContractsGet.queryOptions(),
            );
            const payload = buildReprintPayload({
              detail: taskDetail,
              mode: taskDetail.type,
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
              contracts: contractsData.contracts ?? null,
            });
            const copied = await copyText(JSON.stringify(payload, null, 2));
            if (!copied) {
              throw new Error("copy rejected");
            }
            return { ok: true as const };
          },
          {
            report,
            failureText: "复制失败，请检查是否允许访问剪贴板",
            successText: "已复制全部参数 JSON —— 到「测试模型」切到 JSON 输入粘贴即可重跑",
          },
        );
      });
    },
    [copyText, queryClient, report, rowAction, trpc],
  );

  /* 多选与批量（#5704）收在 useHistorySelection：只编排既有单条出口。 */
  const { batch, selection } = useHistorySelection({
    copyText,
    deleteTask,
    detailId,
    filtered,
    listInput,
    queryClient,
    setDetailId,
    tasks,
    trpc,
  });

  /* 日志弹窗的目标行：openLog 那一刻的快照（与队列页同一理由——轮询换对象
   * 身份不该重挂弹窗、重订 SSE）。 */
  const [logTarget, setLogTarget] = useState<QueueTaskLogTarget | null>(null);
  const openLog = useCallback((task: TaskItem) => {
    setLogTarget({
      error: task.error ?? null,
      id: task.id,
      status: task.status,
      workflowName: task.workflowName,
    });
  }, []);
  const closeLog = useCallback(() => {
    setLogTarget(null);
  }, []);

  /* 行级判据收成稳定函数（规范 04 §4.8）：此前 return 里现造两个箭头，
   * 每次 controller 重建都换身份，memo 的卡片列表因此陪跑。 */
  const isRetrying = useCallback((id: string) => retryAction.isBusy(id), [retryAction]);
  const isRowBusy = useCallback((id: string) => rowAction.isBusy(id), [rowAction]);

  return {
    tasks,
    loading,
    filter,
    sort,
    counts,
    visibleGroups,
    visibleTotal,
    filteredCount: filtered.length,
    total,
    loadingMore: tasksQ.isFetchingNextPage,
    canLoadMore,
    empty,
    /* 失败档（#5697）：失败 ≠ 没有记录。 */
    listError,
    listUnreachable,
    hasLoadedTasks,
    retryList,
    detailError,
    detailMissing,
    retryDetail,
    progressMap,
    retryingId: retryAction.busyId,
    isRetrying,
    isRowBusy,
    batch,
    selection,
    logTarget,
    detailId,
    detail,
    detailLoading,
    workflowIO,
    modeContracts,
    ...filters,
    setSort,
    switchFilter,
    loadMore,
    refresh,
    openDetail,
    closeDetail,
    openLog,
    closeLog,
    openFolder,
    copyForReprint,
    cancel,
    remove,
    removeTarget,
    confirmRemove,
    cancelRemove,
    retry,
  };
}
