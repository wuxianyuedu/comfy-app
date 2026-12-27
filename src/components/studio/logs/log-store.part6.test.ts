// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：来源筛选、剪贴板文本、服务端进程与会话边界、内存上限、去重索引复用。
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup } from "@testing-library/react";
import {
  useLogStore,
  mergeTimeline,
  mergeTimelineIndexed,
  buildTimelineIndex,
  trimTimelineIndex,
  LOG_STORE_MAX,
  formatEntryForClipboard,
} from "./log-store";
import type { LogEntry } from "./log-store";
import { makeEntry, resetStore, idsOf, entry } from "../../../../tests/helpers/log-store-fixtures";

afterEach(cleanup);
beforeEach(resetStore);

describe("formatEntryForClipboard 单行文本", () => {
  it("带全日期、级别与正文（与「复制全部日志」同一口径）", () => {
    const text = formatEntryForClipboard(
      makeEntry({
        time: new Date(2026, 0, 2, 3, 4, 5, 6).getTime(),
        level: "error",
        message: "任务失败：连接超时",
      }),
    );
    /* 时刻必须带日期：复制出去的文本离开了面板的上下文（贴进 issue），
     * 只有时分秒说不清是哪天的事。 */
    expect(text).toContain("01-02");
    expect(text).toContain("[ERROR]");
    expect(text).toContain("任务失败：连接超时");
  });

  it("多行正文（Error 的 stack 会带换行）原样保留，不被压成一行", () => {
    const text = formatEntryForClipboard(
      makeEntry({ level: "error", message: "boom\n  at foo (bar.ts:1:1)" }),
    );
    expect(text).toContain("\n  at foo (bar.ts:1:1)");
  });

  /* 那次改动：位置与来源此前**不进复制文本**。用户拿着日志去报障时，面板上
   * 能定位问题的那一列在粘贴这一步丢了，剩下的是「Encountered two children with
   * the same key」这类谁都在打的框架文案 —— 于是「只看日志看不出是哪里的问题」。 */
  it("带上调用位置与来源（报障时贴出去仍能定位）", () => {
    const text = formatEntryForClipboard(
      makeEntry({
        level: "error",
        message: "boom",
        location: "src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx:67",
        origin: "app",
      }),
    );
    expect(text).toContain("<src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx:67>");
    expect(text).toContain("· app");
  });

  it("无位置 / 无来源的行与旧文本逐字相同（不多个空分隔符）", () => {
    const text = formatEntryForClipboard(
      makeEntry({
        time: new Date(2026, 0, 2, 3, 4, 5, 6).getTime(),
        level: "info",
        message: "就绪",
      }),
    );
    expect(text).toBe("01-02 03:04:05.006 [INFO] 就绪");
  });
});

/* ── 服务端进程标识（那次改动）──────────────────────────────
 * 面板此前无法回答「这条日志来自哪个应用服务进程」，于是「应用服务没起来」时
 * 用户既看不到日志、也说不出自己连的是谁。bootId 同时承担展示与「真重启后
 * 重置时间线」两件事。 */
describe("log store — 服务端进程标识与会话边界", () => {
  beforeEach(() => {
    resetStore();
  });

  it("首次写入 bootId 不清空时间线（只是记录，不是重启）", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([makeEntry({ time: 1_700_000_000_000, origin: "app" })]);
    });
    expect(useLogStore.getState().logs).toHaveLength(1);

    act(() => {
      useLogStore.getState().setBootId("dev-boot:1:a");
    });
    expect(useLogStore.getState().bootId).toBe("dev-boot:1:a");
    // 首次记录不是重启：既有行保留
    expect(useLogStore.getState().logs).toHaveLength(1);
  });

  it("bootId 变化 = 换了进程：清空时间线并重置分页", () => {
    act(() => {
      useLogStore.getState().setBootId("dev-boot:1:a");
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry({ time: 1_700_000_000_000, origin: "app" }),
          makeEntry({ time: 1_700_000_001_000, origin: "app" }),
        ]);
    });
    expect(useLogStore.getState().logs).toHaveLength(2);
    act(() => {
      useLogStore.getState().setPage(3);
    });
    expect(useLogStore.getState().page).toBe(3);

    act(() => {
      useLogStore.getState().setBootId("dev-boot:2:b");
    });
    const state = useLogStore.getState();
    expect(state.bootId).toBe("dev-boot:2:b");
    /* 旧进程的行与本次会话没有可比性，必须清掉；否则重启前后输出混成一条线 */
    expect(state.logs).toHaveLength(0);
    expect(state.page).toBe(1);
  });

  it("同一 bootId 重复写入是幂等的（轮询每 2s 都会带一次）", () => {
    act(() => {
      useLogStore.getState().setBootId("dev-boot:1:a");
      useLogStore.getState().appendFileLogs([makeEntry({ time: 1_700_000_000_000 })]);
    });
    const before = useLogStore.getState();
    act(() => {
      useLogStore.getState().setBootId("dev-boot:1:a");
    });
    const after = useLogStore.getState();
    expect(after.logs).toBe(before.logs);
    expect(after.revision).toBe(before.revision);
  });
});

describe("内存上限 LOG_STORE_MAX：时间线折叠更旧行 + droppedTotal 累计", () => {
  it("超过上限时裁到 LOG_STORE_MAX，最旧 N 条折叠进 droppedTotal", () => {
    resetStore();
    const over = LOG_STORE_MAX + 50;
    const made = Array.from({ length: over }, () => makeEntry());
    act(() => {
      useLogStore.getState().appendFileLogs(made);
    });
    const s = useLogStore.getState();
    expect(s.logs).toHaveLength(LOG_STORE_MAX);
    expect(s.droppedTotal).toBe(50);
    const kept = new Set(s.logs.map((e) => e.id));
    // 最旧的 50 条被折叠，第 51 条起（含最新）保留。
    expect(kept.has(made[0]!.id)).toBe(false);
    expect(kept.has(made[49]!.id)).toBe(false);
    expect(kept.has(made[50]!.id)).toBe(true);
    expect(kept.has(made[over - 1]!.id)).toBe(true);
  });

  it("重投当前已保留的时间线（真全重复）：不涨、时间线不变（身份判据）", () => {
    resetStore();
    act(() => {
      useLogStore.getState().appendFileLogs(Array.from({ length: LOG_STORE_MAX + 50 }, makeEntry));
    });
    const before = useLogStore.getState();
    // 只重投「还留在时间线里」的行——mergeTimeline 全判重复 → 原样返回，
    // 既不推进 revision 也不再折叠。
    act(() => {
      useLogStore.getState().appendFileLogs([...before.logs]);
    });
    const after = useLogStore.getState();
    expect(after.droppedTotal).toBe(before.droppedTotal);
    expect(after.logs).toBe(before.logs);
    expect(after.revision).toBe(before.revision);
  });

  it("clear() 把 droppedTotal 归零（时间线是全新开始）", () => {
    resetStore();
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs(Array.from({ length: LOG_STORE_MAX + 10 }, () => makeEntry()));
    });
    expect(useLogStore.getState().droppedTotal).toBe(10);
    act(() => {
      useLogStore.getState().clear();
    });
    expect(useLogStore.getState().droppedTotal).toBe(0);
  });
});

/* ── 时间线去重索引：跨轮复用与截断摘键（那次改动 轮次）──
 * 背景：`mergeTimeline` 原本每轮对**整条时间线**建两张 Map，只为判送来的一两行是不是新的。5000 条下
 * 实测 2.27ms/轮全花在这一点上（占整次合并的 97%，排序 0.11ms）。这组守两件事：① **行为等价**——
 * 索引复用版与每次重建结果逐字一致（含截断之后）；② **索引真的被复用**——退回重建时下面那条会红。
 * ②是必需的：只断言①那些用例在退回重建时全绿（结果本来就一样），而性能恰恰是这次改动的全部目的。 */
describe("时间线去重索引：跨轮复用（那次改动 性能轮次）", () => {
  it("索引复用版与「每轮重建」在整段序列上逐字一致", () => {
    // 混入乱序时刻、同秒副本行、跨来源同一行，把去重两条规则都走到
    const freshBatches: Array<Array<LogEntry>> = [
      [entry("a", 300)],
      [entry("b", 100)],
      [
        { ...entry("c", 300), origin: "app" }, // 同秒同正文的副本行（并 origin）
        entry("d", 200),
      ],
      [{ ...entry("a", 300), origin: "launcher" }], // 完全同 key，应被丢弃
      [entry("e", 100)],
    ];

    // 路径①：索引复用
    let reused: Array<LogEntry> = [];
    let index = buildTimelineIndex(reused);
    for (const batch of freshBatches) {
      const out = mergeTimelineIndexed(reused, batch, index);
      reused = out.logs;
      index = out.index;
    }

    // 路径②：每轮从零重建（等价对照）
    let rebuilt: Array<LogEntry> = [];
    for (const batch of freshBatches) {
      rebuilt = mergeTimeline(rebuilt, batch);
    }

    expect(idsOf(reused)).toEqual(idsOf(rebuilt));
    expect(reused.map((e) => [e.time, e.seq, e.origin])).toEqual(
      rebuilt.map((e) => [e.time, e.seq, e.origin]),
    );
  });

  it("截断摘键后仍与「按保留段重建」结果一致（出窗口的行会被新内容重新补进来）", () => {
    // 造 6 条，上限 3：前 3 条出窗口
    const all = [entry("a", 100), entry("b", 200), entry("c", 300)];
    let logs = all;
    let index = buildTimelineIndex(logs);
    // 追加 3 条触发截断（上限设 3）
    const more = [entry("d", 400), entry("e", 500), entry("f", 600)];
    for (const one of more) {
      const out = mergeTimelineIndexed(logs, [one], index);
      logs = out.logs;
      index = out.index;
      const cut = logs.length - 3;
      if (cut > 0) {
        const dropped = logs.slice(0, cut);
        const kept = logs.slice(cut);
        trimTimelineIndex(index, dropped);
        logs = kept;
      }
    }
    // 保留段 = d/e/f
    expect(idsOf(logs)).toEqual(["d", "e", "f"]);
    // 出窗口的 a 现在**可以**重新落板（与「按保留段重建」同语义）
    const out = mergeTimelineIndexed(logs, [entry("a", 100)], index);
    expect(idsOf(out.logs)).toEqual(["a", "d", "e", "f"]);
    // 仍在窗口里的 f 重投则被丢弃
    const again = mergeTimelineIndexed(out.logs, [{ ...out.logs[3]! }], out.index);
    expect(again.logs).toBe(out.logs);
  });

  it("截断摘键只摘「真出窗口的那一条」：同 key 仍有副本留在窗口里时不摘", () => {
    /* **这条守 `trimTimelineIndex` 的引用比对**。场景：两条 entryKey 相同（时刻/级别/正文全同、id 不同）的
     * 行——真实里来自「文件被整段重读」或「多路读到同一段副本」。截断只把**靠前那一条**挤出窗口，另一条
     * 仍在窗口里；此时若无脑按 key 删，索引会把仍在窗口那条也忘掉——它再被重投就会被当成新行、落第二份。
     * 判据直接对着索引：先建表，再只摘出窗口那一条，然后看重投是否仍被识别为重复。 */
    const inWindow: LogEntry = {
      ...entry("kept", 100),
      level: "info",
    };
    // 同 key 的旧副本（id / seq 不同，时刻与正文全同）
    const dropped: LogEntry = {
      ...inWindow,
      id: "dropped",
      seq: inWindow.seq - 1,
    };
    const index = buildTimelineIndex([dropped, inWindow]);

    trimTimelineIndex(index, [dropped]);

    // 仍在窗口的那条重投：必须仍被识别为重复（返回原数组引用）
    const current = [inWindow];
    const out = mergeTimelineIndexed(current, [{ ...inWindow, id: "again" }], index);
    expect(out.logs).toBe(current);
  });

  it("同一秒的副本行并进已落板那条的 origin，而不是新落一份", () => {
    /* 这条是**既有语义**的直判据（`arrivalKey` 那条规则）：启动行只写在
     * launcher / dev-launcher 的副本里，用户切到「启动器」却看不到时，问题就
     * 出在这一步没做。此前只有 store 级的间接覆盖，增量索引这一版把它挑明了。
     * 变异（去掉并 origin 那一步）会让本用例红。 */
    const landed: LogEntry = {
      ...entry("landed", 1000),
      origin: "dev",
      message: "同一段正文",
    };
    /* 副本行：**同一秒内**、时刻差几毫秒（`entryKey` 不同而 `arrivalKey` 相同）
     * —— 这正是 `arrivalKey` 存在的那条缝：同一条日志被两路各自读到时，两边
     * 写下的时刻不会逐毫秒相同。 */
    const copy: LogEntry = {
      ...landed,
      id: "copy",
      seq: landed.seq + 1,
      time: landed.time + 4,
      origin: "launcher",
    };
    const out = mergeTimelineIndexed([landed], [copy], buildTimelineIndex([landed]));
    // 时间线仍只有一条……
    expect(out.logs).toHaveLength(1);
    // ……但它的 origin 被并成了后到的那一路（用户要找的那个来源）
    expect(out.logs[0]!.origin).toBe("launcher");
  });

  it("索引被跨轮复用：整段追加过程中不对整条时间线重复建表", () => {
    /* **这条是「性能就是目的」的那条判据**（见本组抬头 ②）。手法：量 `mergeTimelineIndexed` 之后
     * **新建 Map 的次数**——复用路径下一轮只在新行登记时写表，重建路径每轮都要把 5000 条重写一遍。
     * 用「索引条目数是否与时间线同量级」判定太弱；这里直接数 **`Map.prototype.set` 调用次数**
     * （猴子补丁，仅本用例内）。 */
    resetStore();
    act(() => {
      useLogStore.getState().appendFileLogs(Array.from({ length: LOG_STORE_MAX }, makeEntry));
    });
    const before = useLogStore.getState();

    /* 计数手法走 `vi.spyOn`（类型安全，且 `mockRestore` 保证不污染别的用例）。
     * 计的是「整轮追加一共往 Map 里写了多少次」。 */
    const spy = vi.spyOn(Map.prototype, "set");
    try {
      const ROUNDS = 50;
      for (let r = 0; r < ROUNDS; r += 1) {
        const one = makeEntry({ time: 1_700_000_500_000 + r });
        act(() => {
          useLogStore.getState().appendFileLogs([one]);
        });
      }
      const setCalls = spy.mock.calls.length;
      /* 每轮只该为**新到的这一行**写表（seen + sameArrival ≈ 2 次），再留一点
       * 余量给派生计数用到的 Map。退回「每轮重建两张全表 Map」时，次数会变成
       * ROUNDS × 5000 × 2 量级 —— 相差三个数量级，判据不靠临界值。 */
      expect(setCalls).toBeLessThan(ROUNDS * 50);
    } finally {
      spy.mockRestore();
    }
    expect(useLogStore.getState().logs.length).toBe(LOG_STORE_MAX);
    expect(before.logs.length).toBe(LOG_STORE_MAX);
  });
});
