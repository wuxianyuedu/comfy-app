/* ── 画布历史面板：controller hook（第②层逻辑）
 * 承载列表查询（project/all + 类型筛选）、空时探全局的引导探测、进行中任务 4s 轮询。
 * 错误通道只此一份，且不会被随后轮询清空（§17.5.4：错误由发起动作方即「重试」清）。
 * 视图态（网格/列表密度）也在这里，视图只剩 JSX + props。
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRefreshTicket } from "~/components/ui/use-refresh-ticket";

import { useInterval } from "~/components/ui/use-interval";
import { clamp } from "~/lib/clamp";
import { errorMessage } from "~/lib/error-message";
import { beginStaleRun } from "~/lib/stale-run";
import {
  fetchHistoryTaskPage,
  probeGlobalTaskCount,
  type HistoryListParams,
} from "~/lib/project-canvas/history-panel-client";
import {
  countActive,
  type DisplayMode,
  type HistoryFilter,
  type HistoryScope,
  type HistoryTaskRow,
} from "~/lib/project-canvas/history-panel-types";

/** 每页条数；「加载更多」按服务端 cursor 继续取，不再固定只看最近 80 条。 */
const TAKE = 80;
/** 画布侧栏单次刷新最多拉多少条（服务端 take 上限 200）；更早记录走历史页。 */
const MAX_ROWS = 200;
/** 有任务在跑时的轮询间隔。 */
const POLL_MS = 4000;

/** 逐字段判等：4s 轮询回来的行内容往往一字未变，只是新 JSON 对象。 */
function sameHistoryRow(a: HistoryTaskRow, b: HistoryTaskRow): boolean {
  return (
    a.id === b.id &&
    a.type === b.type &&
    a.workflowName === b.workflowName &&
    a.status === b.status &&
    a.prompt === b.prompt &&
    a.createdAt === b.createdAt &&
    (a.cover ?? null) === (b.cover ?? null) &&
    a.mediaType === b.mediaType &&
    (a.projectId ?? null) === (b.projectId ?? null) &&
    a.progress === b.progress &&
    (a.error ?? null) === (b.error ?? null)
  );
}

/** 值不变就沿用上一次的数组引用（#5124）：否则每 4s 80 行全部重渲，
 *  即便任务在跑、界面上什么都没变。与历史页 `useStableHistoryTasks` 同口径。 */
function sameRows(
  prev: ReadonlyArray<HistoryTaskRow>,
  next: ReadonlyArray<HistoryTaskRow>,
): boolean {
  if (prev === next) {
    return true;
  }
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i += 1) {
    const before = prev[i];
    const after = next[i];
    if (before === undefined || after === undefined || !sameHistoryRow(before, after)) {
      return false;
    }
  }
  return true;
}

/** 下一页按 id 去重后追加到已加载行后面，保持「新到旧」顺序。 */
function mergeRows(
  prev: ReadonlyArray<HistoryTaskRow>,
  next: Array<HistoryTaskRow>,
): Array<HistoryTaskRow> {
  const seen = new Set(prev.map((row) => row.id));
  const merged = [...prev];
  for (const row of next) {
    if (!seen.has(row.id)) {
      seen.add(row.id);
      merged.push(row);
    }
  }
  return merged;
}

function listParams(args: {
  cursor: number;
  filter: HistoryFilter;
  projectId?: string | null | undefined;
  scope: HistoryScope;
  take: number;
}): HistoryListParams {
  const params: HistoryListParams = { cursor: args.cursor, take: args.take };
  if (
    args.scope === "project" &&
    args.projectId !== undefined &&
    args.projectId !== null &&
    args.projectId !== ""
  ) {
    params.projectId = args.projectId;
  }
  /* "all" 不是服务端认识的 media 枚举，只在筛选非全部时才带上。 */
  if (args.filter !== "all") {
    params.media = args.filter;
  }
  return params;
}

export type UseHistoryPanelArgs = {
  /** 当前画布项目 id；有值时默认只看本项目记录。 */
  projectId?: string | null | undefined;
};

export type HistoryPanelController = {
  /** 进行中任务数（>0 时轮询开启）。 */
  activeCount: number;
  canLoadMore: boolean;
  display: DisplayMode;
  error: string | null;
  filter: HistoryFilter;
  /** 全局记录数；null = 未探测/探测失败，不显示「查看全部」引导。 */
  globalCount: number | null;
  /** 服务端还有更早记录（含到达侧栏 200 条上限的截断态）。 */
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  refresh: () => void;
  scope: HistoryScope;
  setDisplay: (display: DisplayMode) => void;
  setFilter: (filter: HistoryFilter) => void;
  setScope: (scope: HistoryScope) => void;
  tasks: Array<HistoryTaskRow>;
};

export function useHistoryPanel({ projectId }: UseHistoryPanelArgs): HistoryPanelController {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [scope, setScope] = useState<HistoryScope>(
    projectId !== undefined && projectId !== null && projectId !== "" ? "project" : "all",
  );
  const [display, setDisplay] = useState<DisplayMode>("list");

  const [tasks, setTasks] = useState<Array<HistoryTaskRow>>([]);
  const lastRows = useRef<ReadonlyArray<HistoryTaskRow>>([]);
  const stableSetTasks = useCallback((rows: Array<HistoryTaskRow>) => {
    if (sameRows(lastRows.current, rows)) {
      return;
    }
    lastRows.current = rows;
    setTasks(rows);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextCursor = useRef(0);
  const queryKeyRef = useRef("");
  const loadMoreGuardRef = useRef<ReturnType<typeof beginStaleRun> | null>(null);
  /* 「按需求重跑一遍取数」走唯一出口（规范 16 §16.2.4.70）。 */
  const { ticket: reloadKey, refresh } = useRefreshTicket();

  /** 全局是否有记录 —— 本项目为空时用来决定是否提示「查看全部」。 */
  const [globalCount, setGlobalCount] = useState<number | null>(null);

  /* ── 拉取任务 ── */
  useEffect(() => {
    /* 这一轮的作废守卫（规范 16 §16.2.4.34）：卸载、或切筛选 / 作用域、
     * 或点「重试」都会重开一轮，旧轮次的结果（**含失败文案与空列表**）
     * 一律不落地。 */
    const guard = beginStaleRun();
    const queryKey = `${scope}|${projectId ?? ""}|${filter}`;
    const sameQuery = queryKeyRef.current === queryKey;
    /* 同一查询下刷新时按已加载条数重取，避免轮询把「加载更多」拉回来的行冲掉；
     * 切换筛选/作用域则回到第一页 80 条。 */
    const take = sameQuery ? clamp(lastRows.current.length, TAKE, MAX_ROWS) : TAKE;
    queryKeyRef.current = queryKey;
    const run = async () => {
      const hasRows = lastRows.current.length > 0;
      if (!hasRows) {
        setLoading(true);
      }
      setLoadingMore(false);
      if (!sameQuery) {
        nextCursor.current = 0;
        setHasMore(false);
      }
      setError(null);
      const params = listParams({ cursor: 0, filter, projectId, scope, take });
      try {
        const page = await fetchHistoryTaskPage(params);
        guard.commit(() => {
          nextCursor.current = page.nextScanCursor;
          setHasMore(page.hasMore);
          stableSetTasks(page.tasks);
          setError(null);
        });
      } catch (error_) {
        /* catch-ignore: 后台轮询失败时保留已有列表，只把错误写入状态 */
        guard.commit(() => {
          setError(errorMessage(error_, "读取历史记录失败"));
          if (lastRows.current.length === 0) {
            setTasks([]);
          }
        });
      } finally {
        guard.commit(() => {
          setLoading(false);
        });
      }
    };
    void run();
    return () => {
      guard.dispose();
      loadMoreGuardRef.current?.dispose();
      loadMoreGuardRef.current = null;
    };
  }, [projectId, scope, filter, reloadKey, stableSetTasks]);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore || lastRows.current.length >= MAX_ROWS) {
      return;
    }
    const take = Math.min(TAKE, MAX_ROWS - lastRows.current.length);
    if (take <= 0) {
      return;
    }
    const params = listParams({
      cursor: nextCursor.current,
      filter,
      projectId,
      scope,
      take,
    });
    const queryKey = queryKeyRef.current;
    const guard = beginStaleRun();
    loadMoreGuardRef.current?.dispose();
    loadMoreGuardRef.current = guard;
    setLoadingMore(true);
    void fetchHistoryTaskPage(params)
      .then((page) => {
        guard.commit(() => {
          if (queryKeyRef.current !== queryKey) {
            return;
          }
          const merged = mergeRows(lastRows.current, page.tasks);
          nextCursor.current = page.nextScanCursor;
          stableSetTasks(merged);
          setHasMore(page.hasMore);
        });
      })
      .catch((error_: unknown) => {
        /* catch-ignore: 加载更多失败保留已有列表，只把错误写入状态 */
        guard.commit(() => {
          if (queryKeyRef.current !== queryKey) {
            return;
          }
          setError(errorMessage(error_, "加载更多历史记录失败"));
        });
      })
      .finally(() => {
        guard.commit(() => {
          setLoadingMore(false);
        });
      });
  }, [filter, hasMore, loadingMore, projectId, scope, stableSetTasks]);

  /* ── 本项目为空时探一次全局，以便给出「查看全部」引导 ── */
  useEffect(() => {
    if (scope !== "project" || loading || tasks.length > 0 || globalCount !== null) {
      return;
    }
    const guard = beginStaleRun();
    void probeGlobalTaskCount().then((count) => {
      guard.commit(() => {
        setGlobalCount(count);
      });
    });
    return () => {
      guard.dispose();
    };
  }, [scope, loading, tasks.length, globalCount]);

  const activeCount = countActive(tasks);

  /* ── 有任务在跑时轮询（4s），跑完自动停 ── */
  /* 有任务在跑时轮询（4s），跑完自动停。`useInterval` 内部把回调放 ref，
   * 所以这里不必再自己维护 `refreshRef`（规范 16 §16.2.4.15）。 */
  useInterval(refresh, { ms: activeCount > 0 ? POLL_MS : null });

  return {
    tasks,
    loading,
    loadingMore,
    loadMore,
    hasMore,
    canLoadMore: hasMore && tasks.length < MAX_ROWS,
    error,
    scope,
    filter,
    display,
    activeCount,
    globalCount,
    setScope,
    setFilter,
    setDisplay,
    refresh,
  };
}
