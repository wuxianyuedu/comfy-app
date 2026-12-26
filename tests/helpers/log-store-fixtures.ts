/**
 * `src/components/studio/logs/log-store*.test.ts` 的共享夹具。
 *
 * 这些构造器与 store 重置原先住在单个 `log-store.test.ts`（2500+ 行）里；按 describe 组
 * 拆文件时抽到这里，避免同一段夹具在 6 份里各留一份（规范 §12.12）。
 *
 * `seq` 是模块级单调计数器：vitest 每个测试文件各自实例化模块，所以拆开后各文件有各自的
 * 计数（文件内唯一即够 —— 断言从不断言绝对值）。
 */
import {
  computeOriginCounts,
  selectFirstPageWindow,
  selectNewLogCount,
  useLogStore,
} from "../../src/components/studio/logs/log-store";
import type { LogEntry } from "../../src/components/studio/logs/log-store";

let seq = 0;

/** 当前计数器值（用例要「以此刻为基线」时读它）。 */
export function peekSeq(): number {
  return seq;
}

/** 把计数器设到指定值（用例要造「跨越大段 seq」的批次时用）。 */
export function setSeq(next: number): void {
  seq = next;
}

/** 计数器前进 n（不造条目、只占号）。 */
export function bumpSeq(n: number): void {
  seq += n;
}

export function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `test-${seq}`,
    seq,
    time: 1_700_000_000_000,
    level: "info",
    message: `msg-${seq}`,
    source: "system",
    ...overrides,
  };
}

/**
 * 造一条「跨运行累积来源」的行（app-runtime）：只有这类来源参与会话起点裁剪，
 * 所以「会话边界」相关用例必须用它——否则测的就不是那条规则了（见
 * `isSessionScopedOrigin` 与对应那次改动）。
 */
export function makeStale(overrides: Partial<LogEntry> = {}): LogEntry {
  return makeEntry({ origin: "app-runtime", ...overrides });
}

/** 每个用例前把 store 重置为已知初始状态,避免用例间污染。 */
export function resetStore() {
  /* counts 必须与空的 logs 一致：appendFileLogs 的空批次分支刻意不重算派生
   * 状态（保持「追加空数组不改状态」的契约），所以夹具负责给出自洽的初值。 */
  useLogStore.setState({
    logs: [],
    filteredLogs: [],
    filter: "all",
    origin: "all",
    search: "",
    isOpen: false,
    counts: { all: 0, debug: 0, info: 0, warn: 0, error: 0 },
    countsByOrigin: computeOriginCounts([]),
    sessionStart: null,
    bootId: null,
    page: 1,
    revision: 0,
    viewRevision: 0,
    viewSeenIds: new Set<string>(),
    followBaseline: 0,
    followResetAt: 0,
    autoScroll: true,
    anchorId: null,
    viewBaselineAfter: 0,
    droppedTotal: 0,
  });
  /* seq 计数器跨用例共享且单调递增，测试之间不重置：条目 id 由它派生，
   * 重置会导致不同用例造出同名条目（时间线去重会误判成重复行）。 */
}

export function idsOf(entries: Array<LogEntry>): Array<string | undefined> {
  return entries.map((e) => e.id);
}

/**
 * 「历史页有 N 条新日志」的当前值。
 * `autoScroll` 不在 store 里（它是面板的滚动状态），由用例显式传入——
 * 与 LogPanel 的调用方式一致（面板把两者组合后交给 selectNewLogCount）。
 */
export function newCount(page: number, autoScroll: boolean): number {
  const s = useLogStore.getState();
  /* 窗口口径与面板完全一致（面板也是这个算式）：
   *   第 1 页 → 锚定窗口（selectFirstPageWindow），`truncatedFromEnd` 即「锚点之后
   *             还没进窗口的条数」；没有锚点时退回尾部 pageSize 条，其后的都是新的。
   *   历史页 → 第 page 页之后（更新的）整段。 */
  const unseenAfterView =
    page === 1
      ? selectFirstPageWindow(s.filteredLogs, s.anchorId, s.pageSize).truncatedFromEnd
      : Math.max(0, s.filteredLogs.length - s.pageSize * page);
  return selectNewLogCount({
    unseenAfterView,
    baselineAfterView: s.viewBaselineAfter,
    page,
    autoScroll,
  });
}

/**
 * 造一条「时刻可控」的日志行（会话边界用例按 time 判定）。默认带 `origin: "app-runtime"`——只有跨运行
 * 累积的来源才参与会话裁剪，边界用例要测的就是那条规则，夹具必须落在会被裁的那一类里（覆盖重建的
 * launcher / dev 不参与，见 `isSessionScopedOrigin`）。
 */
export function entry(
  id: string,
  time: number,
  origin: LogEntry["origin"] = "app-runtime",
): LogEntry {
  return {
    id,
    /* 入库顺序由夹具自己维持单调：断言只看内容与顺序，与时间戳解耦。 */
    seq: (seq += 1),
    time,
    level: "info",
    message: `msg-${id}`,
    source: "system",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    ...(origin ? { origin } : {}),
  };
}
