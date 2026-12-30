"use client";

import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import type {
  FilterKey,
  HistoryDateRange,
  HistoryMediaFilter,
  SortKey,
  TaskDetail,
  TaskItem,
} from "../history-types";
import type { HistoryBatchReport } from "./use-history-selection";

export type HistoryListController = {
  /** 批量动作（相关记录）：全部只编排既有单条出口，不复制删除 / 入库 / 复制实现。 */
  batch: {
    busy: boolean;
    cancelDelete: () => void;
    confirmDelete: () => Promise<void>;
    copySelected: () => Promise<void>;
    /** 批量入库的结果由弹窗交回，这里统一记结果并保留失败项选中（相关记录）。 */
    noteResult: (report: HistoryBatchReport) => void;
    openFolders: () => Promise<void>;
    pendingDelete: boolean;
    removeSelected: () => void;
    report: HistoryBatchReport | null;
  };
  cancel: (id: string) => Promise<void>;
  /** 取消删除（ConfirmDialog 的关闭侧，相关记录）。 */
  cancelRemove: () => void;
  canLoadMore: boolean;
  /** 清除全部筛选（状态 / 关键词 / 项目 / 媒体 / 日期）。 */
  clearFilters: () => void;
  closeDetail: () => void;
  /** 关闭执行日志弹窗（相关记录）。 */
  closeLog: () => void;
  /** 确认删除待删目标（ConfirmDialog 的确认侧，相关记录）。 */
  confirmRemove: () => Promise<void>;
  /** 「复制去重投」：把本次提交的全部参数折成 JSON 复制到剪贴板（相关记录，
   *  粘贴侧 = 测试模型的 JSON 输入模式）。 */
  copyForReprint: (task: TaskItem) => Promise<void>;
  /** 各状态计数（服务端 GROUP BY 的**真实总数**，不是已拉取行的计数）；
   *  key 为 FilterKey 或任务 status。 */
  counts: Record<string, number>;
  /** 日期范围筛选（相关记录）：all / today / 7d / 30d。 */
  dateRange: HistoryDateRange;
  detail: TaskDetail | null;
  /** 详情读取失败（与「不存在」分开，相关记录）：null = 没失败。 */
  detailError: string | null;
  detailId: string | null;
  detailLoading: boolean;
  /** 详情确实不存在（服务端答 NOT_FOUND）—— 与「读取失败」分开（相关记录）。 */
  detailMissing: boolean;
  /** 空态文案（区分「一条都没有」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  filter: FilterKey;
  filteredCount: number;
  /** 状态 / 关键词 / 项目 / 媒体 / 日期任一非默认（空态给「清除筛选」出口）。 */
  hasActiveFilters: boolean;
  /** 已经读到过数据吗（相关记录）：刷新失败时为 true ⇒ 走「保留旧数据 + 轻提示」那一档，
   *  不整页替换成错误态（用户上下文不丢）。 */
  hasLoadedTasks: boolean;
  /** 「这一条在重试吗」的判据（收在 `useItemAction` 里，视图不再自己比较）。 */
  isRetrying: (id: string) => boolean;
  /** 这一条的动作（输出目录 / 复制去重投）正在进行吗。 */
  isRowBusy: (id: string) => boolean;
  /** 关键词输入（相关记录）：提示词 / 模型名 / 工作流名；250ms 防抖后才进查询。 */
  keyword: string;
  /** 列表读取失败（相关记录）：null = 没失败。有它就不该说「暂无任务记录」。 */
  listError: string | null;
  /** 这次失败是**服务不可达**（本地服务退出 / 连接被拒）—— 出口要指向 ComfyUI 页。 */
  listUnreachable: boolean;
  loading: boolean;
  /** 正在拉取下一页（滚动到底自动加载的请求在飞）。 */
  loadingMore: boolean;
  loadMore: () => void;
  /** 正在查看执行日志的那条（快照）；null = 弹窗关着。 */
  logTarget: QueueTaskLogTarget | null;
  /** 媒体类型筛选（相关记录）：all / image / video / audio，服务端按应用层判据过滤。 */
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
  /** 项目筛选（相关记录）：空串 = 全部项目。 */
  projectFilter: string;
  /** 项目筛选的可选项（服务端项目表，按最近更新倒序）。 */
  projects: ReadonlyArray<{ id: string; name: string }>;
  refresh: () => void;
  /** 打开删除确认弹窗（非阻塞，相关记录）。 */
  remove: (id: string) => void;
  /** 待删除的任务 id（ConfirmDialog 的 open 侧，相关记录）。 */
  removeTarget: string | null;
  /** 「重试」= 带参回到测试模型的统一输入（相关记录）：用户确认后点「生成」
   *  才真正重跑，不再直接复投。 */
  retry: (task: TaskItem) => Promise<void>;
  /** 重试读取详情（相关记录）：失败态的出口。 */
  retryDetail: () => void;
  retryingId: string | null;
  /** 重试读取列表（相关记录）：失败态的出口 —— 重新读一次，筛选与已加载页都不丢。 */
  retryList: () => void;
  /** 选择模型（相关记录）：跨页保持，刷新不丢；批量动作只作用于已加载行。 */
  selection: {
    actionableCount: number;
    clear: () => void;
    count: number;
    deselect: (ids: Array<string>) => void;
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
  /** 当前可见的日期分组（已拉取各页的并集；翻页走服务端 skip，相关记录）。 */
  visibleGroups: Array<{ items: Array<TaskItem>; key: string }>;
  visibleTotal: number;
  /** 本任务所用工作流的 IO 定义（参数可读名从它的 `label` 查）。
   *  工作流已被删除 / 查询未回来时是空表，参数名如实回落 pin 名。 */
  workflowIO: WorkflowIOMap;
};
