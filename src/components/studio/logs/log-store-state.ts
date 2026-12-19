"use client";

/**
 * log-store — 日志面板全局状态单例（Zustand）。规范 07 §7.4：日志状态用 Zustand、不用 React Context。
 * 时间线契约：① 排序键 `(time, seq)`，seq 只是同毫秒内稳定次键；② 多路读到的同一行按
 * `time + level + message` 去重；③ 读不到时刻的裸文本行钳到当时本地时刻，不落到历史行之前（ISSUE #346）。
 */
// #6444 拆件：本文件是日志面板的**状态形状与派生** —— 面板状态与切片类型、时间线封顶、
// `derive` / `applyView` 这一对「时间线 + 计数」的派生口径，以及欢迎行。
// store 单例与 selector 都从这里取，方向单一。

import type { SavedLogExport } from "~/lib/log/log-file-client";

import { disabledCategories } from "./log-category-store";

/* 类型与共享叶子（`log-types`）+ 采集 / 解析 / 过滤纯函数（`log-analysis`）
 * 都从这里进入；主文件只留 store state / actions / selector。类型与函数
 * 通过底部 `export * from` 一并 re-export，消费者
 * `from "~/components/studio/logs/log-store"` 的路径**完全不变**。 */
import type {
  LogEntry,
  LogFilter,
  LogLevelCounts,
  LogOriginCounts,
  LogOriginFilter,
} from "./log-types";
import {
  computeCounts,
  computeFiltered,
  computeOriginCounts,
  indexOfTimeline,
  nextId,
  nextSeq,
  rememberTimelineIndex,
  trimTimelineIndex,
} from "./log-analysis";

export function welcomeEntry(): LogEntry {
  return {
    id: nextId(),
    seq: nextSeq(),
    time: Date.now(),
    level: "info",
    message: "日志面板已启用。按 Ctrl+Shift+L 或点击状态栏日志按钮打开/关闭。",
    source: "system",
  };
}

export type LogStoreState = {
  /* `time` 可选：console 中继在**打印时刻**入队、轮询回调里才入库（渲染期安全，
   * ISSUE #4919）——入库沿用打印时刻，时间线不因排空晚而漂移。缺省 = 现在。 */
  addEntry: (entry: Omit<LogEntry, "id" | "time" | "seq"> & { time?: number }) => void;
  /**
   * 第 1 页窗口的**锚点**：用户「正在看的那一段」的头一条 id（null = 不锚定）。不锚定时窗口每来新行
   * 就前移一格，React 卸载最上面那条、挂上新的最末条，用户刚框住的文本随节点卸载而消失（ISSUE #262 复审）。
   * 锚定后窗口原地不动，新行列在其后；打开面板 / 回到最新 / 换页 / 切筛选 / 搜索 / 滚到底时重取。
   */
  anchorId: string | null;
  appendFileLogs: (entries: Array<LogEntry>) => void;
  /**
   * 贴底看最新（true，默认）：面板停在「已看过的最新一条」，新日志在下面累积；false = 用户手动上滚
   * 离开底部或关掉了自动滚动。它同时决定页脚「回到最新」出口是否出现（selectShouldPinToLatest），
   * 必须与 `setFollowBottom` 一起看在 store 里，视图只读、不再各存一份。
   */
  autoScroll: boolean;
  /**
   * 当前提供日志的服务端进程标识（bootId）。进程重启（或另一实例接管端口）后它变化，
   * 面板据此清空时间线并重读，而不是把两个进程的输出混成一条线；页脚展示它，
   * 报障时能说清连的是哪个进程（ISSUE #360）。
   */
  bootId: string | null;
  clear: () => void;
  /** 复制当前筛选下的全部日志；返回值 = 是否真的进了剪贴板（反馈归面板，§16.2.4.43）。 */
  copyAll: () => Promise<boolean>;
  counts: LogLevelCounts;
  /**
   * 每个来源各自的级别计数（含 `all` 汇总）：面板在级别按钮与来源下拉上各显示
   * 一份，用户不必先切来源才知道那边有几个警告（见 computeOriginCounts）。
   */
  countsByOrigin: LogOriginCounts;
  download: () => void;
  /**
   * 因内存上限（`LOG_STORE_MAX`）被折叠掉的更早日志**累计**条数。上限是刻意
   * 恢复的（见 appendFileLogs：真新行才推进 revision、截断不推进，满足文件早先
   * 「将来若恢复上限须恢复身份判据」的约束）。面板据此显示「更早 N 条已折叠」。
   */
  droppedTotal: number;
  filter: LogFilter;
  filteredLogs: Array<LogEntry>;
  /**
   * 「贴底基线」：面板开着且用户贴着底看时，**只追到这里**。此前「内容一变就滚到
   * scrollHeight」几乎每轮轮询都成立，内容每两秒整体上移、刚框住的文本被冲掉（ISSUE #262 复审）；
   * 现在只追到面板打开时已看过的最后一条，新行默默累积，页脚给「有 N 条新的日志 · 回到最新」。
   */
  followBaseline: number;
  /**
   * 用户主动按下「回到最新」的时刻；此后贴底直接追到最新，不再受
   * {@link followBaseline} 约束。
   */
  followResetAt: number;
  /**
   * 面板渲染一帧所需的全部状态（见 {@link LogPanelSlice}）。
   * 它随时间线或筛选变化整体重建，面板只订阅这一个字段，视图不必自己拼装状态，
   * 也就不会出现「来源切了、计数还停在切之前」这类漏项。
   */
  header: LogPanelSlice;
  isOpen: boolean;
  /** 用户点击「回到最新」：解绑贴底基线并回到第 1 页（见 jumpToLatest）。 */
  jumpToLatest: () => void;
  logs: Array<LogEntry>;
  /** 来源筛选（#262：启动日志与应用运行日志混在一屏，需要能分开看）。 */
  origin: LogOriginFilter;
  /** 翻页：当前页（1 起，倒序查看，1 = 最新一页）与每页条数。 */
  page: number;
  pageSize: number;
  /**
   * 生成 `logs` 切片的生成号（每次时间线变化 +1）。
   * 它是「store 有没有新日志」的判据，而不是末条 seq：时间线按时刻排序，一条迟到但
   * 时刻更早的行会插进中间、末条不变——只看末条会漏掉这种新增。
   */
  revision: number;
  /** 打包整份诊断现场（跑 `current/` + 最近几次 `runs/`，见 log-file-client）。 */
  saveDiagnostics: () => Promise<SavedLogExport>;
  /**
   * 把当前筛选下的**全部日志**保存到本机 `log/exports/`（返回落盘路径）。
   * 与 `download` 并存而不替换：浏览器下载在桌面壳里不一定真的落盘，排障要的是
   * 「文件确实在、路径说得出」（ISSUE #609 反馈第 3 条）。
   */
  saveExport: (label: string) => Promise<SavedLogExport>;
  search: string;
  /**
   * 本次运行的开始时间（毫秒）；null = 未知（非 launcher 启动）。
   * 面板只显示本次运行：行时刻早于它即上一次运行的残留（见 dropStaleEntries）。
   */
  sessionStart: number | null;
  /** 记录当前服务端进程标识；变化时清掉时间线（跨进程的行不可比）。 */
  setBootId: (bootId: string | null) => void;
  setFilter: (f: LogFilter) => void;
  /** 用户滚到底部/离开底部时由视图上报（见 setFollowBottom）。 */
  setFollowBottom: (follow: boolean) => void;
  setIsOpen: (open: boolean) => void;
  setOrigin: (o: LogOriginFilter) => void;
  setPage: (page: number) => void;
  setSearch: (s: string) => void;
  setSessionStart: (sessionStart: number | null) => void;
  toggleOpen: () => void;
  /**
   * 「已翻过去的历史」：翻到这一页那一刻，窗口之后本来就有多少条。
   * 页脚「有 N 条新的日志」= 窗口之后的条数 − 它，否则停在第 2 页会一开口就报
   * 「有 200 条新的日志」——那 200 条是用户自己翻过去的。第 1 页恒为 0。
   */
  viewBaselineAfter: number;
  /**
   * 「已读水位」的生成号：翻到历史页那一刻的 `revision`。判据是 `revision` 变化（时间线真的
   * 变过）而不是「末条变了」——迟到的旧时刻行会插进中间、末条不动（ISSUE #346）。⚠️ `revision`
   * 只在**新行落板**时推进：截断不算落板，推进它会让新日志被当成已读、页脚永远报 0（ISSUE #262 复审）。
   */
  viewRevision: number;
  /**
   * 「已读水位」：翻到历史位置那一刻**已经看到**的条目。
   * 它是 `selectNewLogCount` 的输入，回答「我看到的之后又来了几条」；同时决定贴底滚到哪，
   * 两者用同一份水位，「说有几条新的」与「实际滚到哪」不会各说各话。
   */
  viewSeenIds: ReadonlySet<string>;
};

/** 面板渲染一帧需要的全部状态（`LogPanelState` 的别称，视图侧更短的写法）。 */
export type LogPanelState = LogStoreState;

/**
 * 面板状态切片（`LogPanel()` 内部的 `useLogPanel(state => state.panel)`）。
 * 面板订阅**状态本身**：store 只在时间线/筛选真正变化时重建这些对象，选它不会引入逐帧比较。
 * 这样写而不是视图里用 `useShallow` 现拼，是为了让「面板读哪些状态」只写一遍。
 */
export type LogPanelSlice = {
  /** 第 1 页窗口的锚点（见 {@link LogStoreState.anchorId}）。 */
  anchorId: string | null;
  /** 贴底看最新（见 {@link LogStoreState.autoScroll}）。 */
  autoScroll: boolean;
  bootId: string | null;
  counts: LogLevelCounts;
  countsByOrigin: LogOriginCounts;
  filter: LogFilter;
  filteredLogs: Array<LogEntry>;
  isOpen: boolean;
  origin: LogOriginFilter;
  page: number;
  pageSize: number;
  search: string;
  /** 「已翻过去的历史」条数（见 {@link LogStoreState.viewBaselineAfter}）。 */
  viewBaselineAfter: number;
};

/**
 * 派生出「时间线 + 计数」这两件随时间线走的东西。不碰视图状态——那些由 {@link applyView}
 * 收口，保证 `header` 切片反映写入之后的状态。⚠️ **`filteredLogs` 不在这里算**（ISSUE #1782）：
 * 它吃合并后的视图，调用点紧接着就会 `applyView` 逐字覆盖；上限 5000 条时实测 2.9ms × 每轮 6 次。
 */
/**
 * 时间线内存上限（刻意值）。超出即折叠最旧的、`droppedTotal` 累计，面板显示
 * 「更早 N 条已折叠」。截断发生在 `mergeTimeline` **之后**，所以不影响
 * 「真新行落板才推进 revision」这条身份判据（见 appendFileLogs 注释）。
 */
export const LOG_STORE_MAX = 5000;

/**
 * 把合并后的时间线裁到上限；返回裁后数组、本次被折叠的条数与被折叠那一段。顺带把去重索引里**已出窗口**的键摘掉（{@link trimTimelineIndex}）：索引按数组引用挂在 `log-analysis` 的进程内缓存上，截断产出新数组必须把索引搬到它名下，否则面板一顶到上限就每轮因未命中退回 O(n) 建表。
 * 摘键是 O(被折叠条数)，与重建整表差一个量级。
 */
export function capTimeline(logs: Array<LogEntry>): {
  dropped: number;
  logs: Array<LogEntry>;
} {
  if (logs.length <= LOG_STORE_MAX) {
    return { logs, dropped: 0 };
  }
  const cut = logs.length - LOG_STORE_MAX;
  const droppedEntries = logs.slice(0, cut);
  const kept = logs.slice(cut);
  trimTimelineIndex(indexOfTimeline(logs), droppedEntries);
  rememberTimelineIndex(kept, indexOfTimeline(logs));
  return { logs: kept, dropped: cut };
}

export function derive(logs: Array<LogEntry>, search: string, revision: number) {
  return {
    logs,
    counts: computeCounts(logs, search),
    countsByOrigin: computeOriginCounts(logs, search),
    revision,
  };
}

/** 从当前状态里摘出视图那几项（`applyView` 的入参形状）。 */
export function viewOf(state: LogStoreState): LogPanelView {
  return {
    filter: state.filter,
    origin: state.origin,
    search: state.search,
    isOpen: state.isOpen,
    page: state.page,
    pageSize: state.pageSize,
    bootId: state.bootId,
    autoScroll: state.autoScroll,
    anchorId: state.anchorId,
    viewBaselineAfter: state.viewBaselineAfter,
  };
}

/** 视图状态（筛选条件 + 页码 + 收缩状态），`applyView` 的入参。 */
type LogPanelView = {
  anchorId: string | null;
  autoScroll: boolean;
  bootId: string | null;
  filter: LogFilter;
  isOpen: boolean;
  origin: LogOriginFilter;
  page: number;
  pageSize: number;
  search: string;
  viewBaselineAfter: number;
};

/**
 * 把视图状态与派生字段合成一次 `set` 的载荷。面板订阅的 `header` 必须是**写入之后**的状态：`set` 的
 * 浅合并不会回头重算切片，任何写入路径漏带它，面板上就是「来源切了、计数还停在切之前」——所有改视图
 * 状态的路径都从这里出去。`filteredLogs` 按合并后的视图算是**唯一**计算点（ISSUE #1782）；`page` 由调用方钳好再传入。
 */
export function applyView(derived: ReturnType<typeof derive>, view: LogPanelView) {
  const filteredLogs = computeFiltered(
    derived.logs,
    view.filter,
    view.search,
    view.origin,
    disabledCategories(),
  );
  return {
    ...derived,
    ...view,
    filteredLogs,
    header: {
      filteredLogs,
      filter: view.filter,
      origin: view.origin,
      search: view.search,
      isOpen: view.isOpen,
      counts: derived.counts,
      countsByOrigin: derived.countsByOrigin,
      page: view.page,
      pageSize: view.pageSize,
      bootId: view.bootId,
      autoScroll: view.autoScroll,
      anchorId: view.anchorId,
      viewBaselineAfter: view.viewBaselineAfter,
    },
  };
}
