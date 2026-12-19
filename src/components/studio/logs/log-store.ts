"use client";

/**
 * log-store — 日志面板全局状态单例（Zustand）。规范 07 §7.4：日志状态用 Zustand、不用 React Context。
 * 时间线契约：① 排序键 `(time, seq)`，seq 只是同毫秒内稳定次键；② 多路读到的同一行按
 * `time + level + message` 去重；③ 读不到时刻的裸文本行钳到当时本地时刻，不落到历史行之前（ISSUE #346）。
 */

import { countAfterPage } from "~/lib/page-window";

import { create } from "zustand";

import { saveDiagnosticsPackage, saveLogExport } from "~/lib/log/log-file-client";

import { copyLogText, downloadLogText } from "./log-export";
import { formatForClipboard } from "./log-format";
import { useLogCategoryStore } from "./log-category-store";

/* 格式化口径落在 log-format（视图与 store 共用一份）；这里按原路径转出，
 * 既有导入（测试、面板）逐字不变。 */
export { formatEntryForClipboard, formatForClipboard, formatTime } from "./log-format";
/* 类型与共享叶子（`log-types`）+ 采集 / 解析 / 过滤纯函数（`log-analysis`）
 * 都从这里进入；主文件只留 store state / actions / selector。类型与函数
 * 通过底部 `export * from` 一并 re-export，消费者
 * `from "~/components/studio/logs/log-store"` 的路径**完全不变**。 */
import { LOG_PAGE_SIZE, type LogEntry } from "./log-types";
import {
  computeOriginCounts,
  dropStaleEntries,
  indexOfTimeline,
  mergeTimelineIndexed,
  nextId,
  nextSeq,
  rememberTimelineIndex,
} from "./log-analysis";
import { anchorOf, currentWatermark, followBaselineOf } from "./log-store-selectors";
import {
  applyView,
  capTimeline,
  derive,
  viewOf,
  welcomeEntry,
  type LogStoreState,
} from "./log-store-state";

export const useLogStore = create<LogStoreState>((set, get) => ({
  logs: typeof window === "undefined" ? [] : [welcomeEntry()],
  droppedTotal: 0,
  filteredLogs: [],
  filter: "all",
  origin: "all",
  search: "",
  isOpen: false,
  counts: { all: 0, debug: 0, info: 0, warn: 0, error: 0 },
  countsByOrigin: computeOriginCounts([]),
  header: {
    filteredLogs: [],
    filter: "all",
    origin: "all",
    search: "",
    isOpen: false,
    counts: { all: 0, debug: 0, info: 0, warn: 0, error: 0 },
    countsByOrigin: computeOriginCounts([]),
    page: 1,
    pageSize: LOG_PAGE_SIZE,
    bootId: null,
    autoScroll: true,
    anchorId: null,
    viewBaselineAfter: 0,
  },
  page: 1,
  pageSize: LOG_PAGE_SIZE,
  autoScroll: true,
  sessionStart: null,
  bootId: null,
  revision: 0,
  viewRevision: 0,
  viewSeenIds: new Set<string>(),
  viewBaselineAfter: 0,
  followBaseline: 0,
  followResetAt: 0,
  anchorId: null,

  addEntry: (entry) => {
    set((state) => {
      const full: LogEntry = {
        ...entry,
        id: nextId(),
        seq: nextSeq(),
        time: entry.time ?? Date.now(),
      };
      /* 与 `appendFileLogs` 走**同一支**索引复用版合并：`addEntry` 是
       * 控制台 / 系统行的入口，同样是「一条一条来」，同样不该每轮建两张全表
       * Map（见 `appendFileLogs` 的说明）。 */
      const merged = mergeTimelineIndexed(state.logs, [full], indexOfTimeline(state.logs));
      const logs = merged.logs;
      rememberTimelineIndex(logs, merged.index);
      const capped = capTimeline(logs);
      return {
        ...applyView(derive(capped.logs, state.search, state.revision + 1), viewOf(state)),
        droppedTotal: state.droppedTotal + capped.dropped,
      };
    });
  },

  appendFileLogs: (entries) => {
    set((state) => {
      const fresh = dropStaleEntries(entries, state.sessionStart);
      /* 空批次直接原样返回：计数/过滤结果不变（setState 浅合并，不覆盖
       * counts），与「追加空数组时状态保持不变」的既有契约一致。 */
      if (fresh.length === 0) {
        return { logs: state.logs };
      }
      /* 走**索引复用版**：面板每 2s 一轮、六路各写一次，而「这次送来的一两行
       * 是不是新的」若靠就地建两张全表 Map 来判，实测 5000 条时每轮白花
       * 2.27ms（占整次合并的 97%，排序只占 0.11ms）。索引按数组引用缓存在
       * `log-analysis` 里，因此这里只取不建。 */
      const merged = mergeTimelineIndexed(state.logs, fresh, indexOfTimeline(state.logs));
      const logs = merged.logs;
      /* 全批是重复行（或全被会话起点裁掉）→ 时间线没变，什么都不推进。 */
      if (logs === state.logs) {
        return { logs: state.logs };
      }
      rememberTimelineIndex(logs, merged.index);
      /* mergeTimeline 返回新数组 ⟺ 至少一条新行真正落板 → 推进 revision。
       * 内存上限（LOG_STORE_MAX）的截断放在 mergeTimeline **之后**、独立于
       * revision 判据：revision 只因为「真有新行落板」推进，截断本身不算新内容
       * 落板（满足文件早先「将来若恢复上限须恢复身份判据」的约束）。被截掉的
       * 旧行累计进 droppedTotal，面板据此显示「更早 N 条已折叠」。 */
      const capped = capTimeline(logs);
      return {
        ...applyView(derive(capped.logs, state.search, state.revision + 1), viewOf(state)),
        droppedTotal: state.droppedTotal + capped.dropped,
      };
    });
  },

  /* 会话起点到达得比首次轮询晚时，时间线里可能已经混进了上次运行的行：
   * 一次性收拢到底。应用运行中的 mtime 不会后移，因此这是幂等操作。 */
  setSessionStart: (sessionStart) => {
    set((state) => {
      const logs = dropStaleEntries(state.logs, sessionStart);
      const changed = logs.length !== state.logs.length;
      return {
        sessionStart,
        ...applyView(
          derive(logs, state.search, changed ? state.revision + 1 : state.revision),
          viewOf(state),
        ),
      };
    });
  },

  /* 服务端进程标识变化 = 真的换了进程。旧时间线里的行属于上一个进程，与本次
   * 会话没有可比性（且新进程会从头写自己的日志文件），一次性清干净并重置游标；
   * 页脚随后会显示新的标识。 */
  setBootId: (bootId) => {
    set((state) => {
      if (state.bootId === bootId) {
        return {};
      }
      /* 只有「从无到有 / 换了一个」才算换进程：首次拿到标识时时间线里还没有
       * 旧进程的行，不必清。 */
      const changed = state.bootId !== null && state.bootId !== bootId;
      return {
        bootId,
        ...(changed
          ? {
              ...applyView(
                derive([], state.search, state.revision + 1),
                // 视图入参取自写入前的 state，切片里的 bootId 在这里显式补齐
                { ...viewOf(state), bootId, page: 1 },
              ),
              viewRevision: state.revision + 1,
              viewSeenIds: new Set<string>(),
              viewBaselineAfter: 0,
              followResetAt: Date.now(),
              anchorId: null,
            }
          : { header: { ...state.header, bootId } }),
      };
    });
  },

  setFilter: (f) => {
    set((state) => {
      const next = {
        ...viewOf(state),
        filter: f,
        /* 过滤条件变了，当前页多半越界：
        回到最新一页，避免用户停在空白页。 */ page: 1,
      };
      const derived = derive(state.logs, next.search, state.revision);
      return {
        ...applyView(derived, next),
        /* 过滤条件变了 = 用户看到的这一段也变了：水位换成切完之后的那一段，
         * 新到的行仍留在水位之外，页脚的「有 N 条新的日志」因此不会凭空归零。 */
        viewSeenIds: currentWatermark(state),
        viewRevision: state.revision,
        /* 切筛选 / 搜索都会把页码拉回第 1 页 → 窗口就是最新一段，基线归零。 */
        viewBaselineAfter: 0,
        followResetAt: 0,
        ...anchorOf(state),
      };
    });
  },

  setOrigin: (o) => {
    set((state) => {
      const next = { ...viewOf(state), origin: o, page: 1 };
      const derived = derive(state.logs, next.search, state.revision);
      return {
        ...applyView(derived, next),
        /* 过滤条件变了 = 用户看到的这一段也变了：水位换成切完之后的那一段，
         * 新到的行仍留在水位之外，页脚的「有 N 条新的日志」因此不会凭空归零。 */
        viewSeenIds: currentWatermark(state),
        viewRevision: state.revision,
        /* 切筛选 / 搜索都会把页码拉回第 1 页 → 窗口就是最新一段，基线归零。 */
        viewBaselineAfter: 0,
        followResetAt: 0,
        ...anchorOf(state),
      };
    });
  },

  setSearch: (s) => {
    set((state) => {
      const next = { ...viewOf(state), search: s, page: 1 };
      const derived = derive(state.logs, next.search, state.revision);
      return {
        ...applyView(derived, next),
        /* 过滤条件变了 = 用户看到的这一段也变了：水位换成切完之后的那一段，
         * 新到的行仍留在水位之外，页脚的「有 N 条新的日志」因此不会凭空归零。 */
        viewSeenIds: currentWatermark(state),
        viewRevision: state.revision,
        /* 切筛选 / 搜索都会把页码拉回第 1 页 → 窗口就是最新一段，基线归零。 */
        viewBaselineAfter: 0,
        followResetAt: 0,
        ...anchorOf(state),
      };
    });
  },

  /* 翻页 = 用户「把这一刻的时间线当作已读基准」：水位取到当前位置，此后新增的行才算新来的
   * （ISSUE #346）。水位**不能**按「切完之后那一页的内容」取：停在第 3 页时说「只看到这 200 条」
   * 不成立，更新且已放弃追赶的那一大段同样不该算新的（实测据此从「有 401 条新的」开始报）。
   * 贴底基线同时按当前水位重取：换页 = 用户要在这里停下来看，新行只累积不推动。 */
  setPage: (page) => {
    set((state) => {
      const nextPage = Math.max(1, page);
      const seen = currentWatermark(state);
      return {
        page: nextPage,
        header: { ...state.header, page: nextPage },
        viewSeenIds: seen,
        viewRevision: state.revision,
        /* 「已翻过去的历史」= 第 1 页之外、压在这一页上面的那些条数。
         * 第 1 页恒为 0（窗口就是最新一段，其后本来就没有东西），否则用户一停下
         * 就会被报「有 200 条新的日志」——而那 200 条是他自己刚翻过去的。 */
        viewBaselineAfter:
          nextPage === 1 ? 0 : countAfterPage(state.filteredLogs.length, nextPage, state.pageSize),
        followBaseline: Math.max(0, state.filteredLogs.length - 1),
        followResetAt: 0,
        ...anchorOf(state),
      };
    });
  },

  /**
   * 贴底看最新 vs. 追最新：贴底（true）时面板按水位停在用户读过的地方，日志只在下面累积（页脚给出
   * 新增条数）；追最新（false）时不再自动滚动。`autoScroll` 同时写进 store：贴底基线的解绑与视图的
   * 贴底判定必须用同一份状态，否则会出现「面板说不自动滚动、却仍在滚」。
   */
  setFollowBottom: (follow) => {
    set((state) => ({
      autoScroll: follow,
      /* 用户自己滚回底部 = 他主动追最新：锚点与贴底基线一起重取，此后新行继续
       * 从他看的位置往下排。 */
      ...(follow
        ? {
            followResetAt: Date.now(),
            viewBaselineAfter: 0,
            followBaseline: followBaselineOf(state),
            ...anchorOf(state),
          }
        : {}),
      header: { ...state.header, autoScroll: follow },
    }));
  },

  /** 用户显式要求「回到最新」：解绑贴底基线，此后贴底一路追到最新。 */
  jumpToLatest: () => {
    set((state) => ({
      followResetAt: Date.now(),
      autoScroll: true,
      followBaseline: followBaselineOf(state),
      ...anchorOf(state),
      header: { ...state.header, autoScroll: true, page: 1 },
      page: 1,
    }));
  },
  setIsOpen: (open) => {
    set((state) => ({
      isOpen: open,
      header: { ...state.header, isOpen: open },
    }));
  },
  toggleOpen: () => {
    set((state) => {
      const isOpen = !state.isOpen;
      /* 打开面板 = 用户此刻看到的是「最新的那一段」：水位与贴底基线一起取到当前，
       * 后续新到的行才算「新的」。面板开着不动时两者都不随新日志前进，这正是
       * 「内容不要自己动」的实现（ISSUE #262 复审）。 */
      return {
        isOpen,
        header: { ...state.header, isOpen },
        ...(isOpen
          ? {
              viewSeenIds: currentWatermark(state),
              followBaseline: followBaselineOf(state),
              followResetAt: 0,
              ...anchorOf(state),
            }
          : {}),
      };
    });
  },

  clear: () => {
    set((state) => {
      const view = { ...viewOf(state), page: 1 };
      return {
        ...applyView(derive([], view.search, state.revision + 1), view),
        /* 清空后不再有「已读 / 未读」可言：水位里保留的那些 id 已经不在时间线上，
         * 下次新日志直接按「没取过水位」处理（水位为空即按「当前看到的全部」处理），贴底基线同时解绑，
         * 此后贴底直接追到最新。 */
        viewRevision: state.revision + 1,
        viewSeenIds: new Set<string>(),
        viewBaselineAfter: 0,
        followResetAt: Date.now(),
        anchorId: null,
        droppedTotal: 0,
      };
    });
  },

  /* 复制的范围 = **当前筛选下的全部日志**（来源 × 级别 × 搜索词，跨所有页），既不是全部日志
   * 也不是当前这一页（用户诉求原文：「复制日志，需要只复制当前选择类型的全部日志」；ISSUE #609）。
   * `filteredLogs` 正是这个范围：与面板显示的行同源，只是不受分页窗口限制。 */
  copyAll: () => copyLogText(formatForClipboard(get().filteredLogs)),
  download: () => {
    downloadLogText(formatForClipboard(get().filteredLogs));
  },
  saveExport: (label) => saveLogExport(label, formatForClipboard(get().filteredLogs)),
  saveDiagnostics: () => saveDiagnosticsPackage(),
}));

/* ── 分类开关联动：设置页关掉某类日志后，面板实时隐藏对应行 ───────
 * 分类开关住在独立的 `useLogCategoryStore`（设置页与面板共享）；这里订阅它，`enabled` 一变
 * 就按合并后的视图重算 `filteredLogs`，仅当引用变化才重算。SSR / node 下同样安全（不触碰 DOM）。 */
useLogCategoryStore.subscribe((state, prev) => {
  if (state.enabled === prev.enabled) {
    return;
  }
  const s = useLogStore.getState();
  useLogStore.setState(applyView(derive(s.logs, s.search, s.revision), viewOf(s)));
});

/* #6444 拆件：状态形状与派生（`-state`）与选择器（`-selectors`）原样再导出，
 * `~/components/studio/logs/log-store` 的导入面零改动。 */
export * from "./log-analysis";
export * from "./log-store-selectors";
export * from "./log-store-state";
export * from "./log-types";
