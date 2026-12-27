// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：时间线上限与裁剪、水位与 revision、级别过滤与搜索、分类开关。
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { act, cleanup } from "@testing-library/react";
import {
  useLogStore,
  selectPageLogs,
  LOG_PAGE_SIZE,
  selectFirstPageWindow,
  computeFiltered,
} from "./log-store";
import type { LogEntry } from "./log-store";
import { useLogCategoryStore } from "./log-category-store";
import { LOG_CATEGORY_FILTERS, type LogCategoryFilter } from "./log-types";
import {
  makeEntry,
  bumpSeq,
  peekSeq,
  setSeq,
  resetStore,
  idsOf,
  newCount,
} from "../../../../tests/helpers/log-store-fixtures";

afterEach(cleanup);
beforeEach(resetStore);

describe("时间线在上限内不裁剪（分页可翻历史）", () => {
  it("批量追加超过旧上限（2000 条）时一条不丢，最旧的还在最前面", () => {
    /* 夹具的 seq 跨用例共享且单调递增：先造 1995 条「旧」的、再造 10 条
     * 「新」的，两批的时间戳与 seq 都天然有序。 */
    const baseSeq = peekSeq();
    const oldLogs: Array<LogEntry> = Array.from({ length: 1995 }, (_, i) =>
      makeEntry({
        id: `old-${i}`,
        message: `old-${i}`,
        time: 1000 + i,
        seq: baseSeq + 1 + i,
      }),
    );
    setSeq(baseSeq + 1995);
    useLogStore.setState({ logs: oldLogs });
    const fresh: Array<LogEntry> = Array.from({ length: 10 }, (_, i) =>
      makeEntry({
        id: `new-${i}`,
        message: `new-${i}`,
        time: 10_000 + i,
        seq: peekSeq() + 1 + i,
      }),
    );
    bumpSeq(10);
    useLogStore.getState().appendFileLogs(fresh);

    const { logs, counts } = useLogStore.getState();
    /* 1995 + 10 = 2005，超过旧上限：一条不丢，首尾都对 */
    expect(logs).toHaveLength(2005);
    expect(logs[0]?.id).toBe("old-0");
    expect(logs[2004]?.id).toBe("new-9");
    expect(counts.all).toBe(2005);
  });

  it("addEntry 只追加、不挤出旧行", () => {
    const oldLogs: Array<LogEntry> = Array.from({ length: 2001 }, (_, i) =>
      makeEntry({ id: `old-${i}`, time: i, seq: i - 2001 }),
    );
    useLogStore.setState({ logs: oldLogs });
    useLogStore.getState().addEntry({ level: "warn", message: "最新一条", source: "system" });

    const { logs } = useLogStore.getState();
    expect(logs).toHaveLength(2002);
    expect(logs[0]?.id).toBe("old-0");
    expect(logs.at(-1)?.message).toBe("最新一条");
  });

  it("显示的上限只由每页大小承担：时间线超过一页时分页接管", () => {
    const total = LOG_PAGE_SIZE + 500;
    useLogStore.getState().appendFileLogs(
      Array.from({ length: total }, (_, i) =>
        makeEntry({
          id: `bulk-${i}`,
          message: `bulk-${i}`,
          time: i,
          seq: i + 1,
        }),
      ),
    );
    const { logs, filteredLogs } = useLogStore.getState();
    expect(logs).toHaveLength(total);
    /* 第 1 页是最新的 LOG_PAGE_SIZE 条，更早的翻页可达——而不是被裁掉 */
    const out = selectPageLogs(filteredLogs, 1, LOG_PAGE_SIZE);
    expect(out.totalPages).toBe(2);
    expect(out.entries).toHaveLength(LOG_PAGE_SIZE);
  });
});

/* ── 长时间线下的水位与 revision（262 复审）──────────────────────────
 * 时间线已不设总数上限，但这组契约仍成立，且是「将来若恢复内存上限，不得把截断当成有新行」的防线
 * （规范 §7.22.4）：① `revision` 只在新行落板时推进（全批重复行不算）；② 水位与贴底基线只由显式动作
 * （翻页 / 回到底部 / 回到最新）推进，写入路径不顺手扩展，否则新行当场被标已读、页脚永远报 0；
 * ③ 「有 N 条新的日志」按**窗口几何量**计数，与长度、与「谁什么时候读了什么」无关。 */
describe("长时间线下的水位与 revision（262 复审）", () => {
  /** 灌出一条长线（2000 条）：id 单调，time 单调。 */
  function fillLong() {
    const baseSeq = peekSeq();
    /* 不用 makeEntry：它会递增共享计数器并**覆盖**这里显式给出的 seq，
     * 让「时间线里谁在前谁在后」变得不可预测（用例要的是确定性顺序）。 */
    const full: Array<LogEntry> = Array.from({ length: 2000 }, (_, i) => ({
      id: `full-${i}`,
      message: `full-${i}`,
      time: 1_700_000_000_000 + i,
      seq: baseSeq + 1 + i,
      /* SAFETY: 类型断言已复核 */
      level: "info" as const,
      /* SAFETY: 类型断言已复核 */
      source: "system" as const,
    }));
    setSeq(baseSeq + 2000);
    /* 直接 setState 灌时间线时 `filteredLogs` 不会跟着派生，而 setPage 的水位
     * 取自 filteredLogs —— 不显式补齐，水位就恒为空集（用例会误判成「一切皆未读」）。 */
    useLogStore.setState({ logs: full, filteredLogs: full });
    /* setPage(1) = 「我在看最新一段」：锚点与基线一起就位，此后到达的才算新的。 */
    act(() => {
      useLogStore.getState().setPage(1);
    });
    return full;
  }

  it("长线上新到一条：revision 推进（有新行落板），旧行不丢、水位不动", () => {
    fillLong();
    const before = useLogStore.getState();

    act(() => {
      useLogStore.getState().appendFileLogs([
        makeEntry({
          id: "overflow-1",
          message: "溢出的一条",
          time: before.logs.at(-1)!.time + 1,
          seq: peekSeq() + 1,
        }),
      ]);
    });

    const after = useLogStore.getState();
    /* 不设上限：新行追加在末尾，旧行一条不丢 */
    expect(after.logs).toHaveLength(before.logs.length + 1);
    expect(after.logs[0]?.id).toBe("full-0");
    expect(after.revision).toBe(before.revision + 1);
    /* 关键是水位**没被写入路径动过**：新行仍在「未读」里，页脚因此报得出它。 */
    expect(after.viewSeenIds.has("overflow-1")).toBe(false);
    expect(after.viewSeenIds.has("full-0")).toBe(true);
  });

  it("全批都是重复行：时间线原样返回，revision 不推进", () => {
    fillLong();
    const before = useLogStore.getState();
    const lastTime = before.logs.at(-1)!.time;

    act(() => {
      useLogStore.getState().appendFileLogs([
        makeEntry({
          id: "fresh-1",
          message: "独一份的一行",
          time: lastTime + 1,
          seq: peekSeq() + 1,
        }),
      ]);
    });
    const landed = useLogStore.getState();
    expect(landed.revision).toBe(before.revision + 1);

    /* 同一行再送一次（内容/时刻/级别全同，只是 id 不同）：跨来源去重把整批
     * 判成重复、时间线原样返回——revision 不动，页脚不会虚报「有新的日志」。 */
    const again = useLogStore.getState().logs.find((e) => e.id === "fresh-1")!;
    act(() => {
      useLogStore.getState().appendFileLogs([{ ...again, id: "dup-again" }]);
    });
    const after = useLogStore.getState();
    expect(after.logs).toHaveLength(landed.logs.length);
    expect(after.revision).toBe(landed.revision);
  });

  it("贴底基线不再被每次新增拉动（复制文本时内容不动）", () => {
    fillLong();
    const baseline = useLogStore.getState().followBaseline;

    const baseSeq = peekSeq();
    const overflow: Array<LogEntry> = Array.from({ length: 5 }, (_, i) =>
      makeEntry({
        id: `ov-${i}`,
        message: `ov-${i}`,
        time: 1_800_000_000_000 + i,
        seq: baseSeq + 1 + i,
      }),
    );
    setSeq(baseSeq + 5);
    act(() => {
      useLogStore.getState().appendFileLogs(overflow);
    });

    /* 基线是「面板要滚到页面里的第几个条目」，只由显式动作（翻页 / 回到底部 /
     * 点回到最新）推进——新日志到达时保持原值，内容才不会自己动。 */
    expect(useLogStore.getState().followBaseline).toBe(baseline);
  });

  it("新行仍能被数出来：窗口口径与长度无关", () => {
    fillLong();
    const beforeLen = useLogStore.getState().filteredLogs.length;
    /* 时间戳必须**大于**那批的最大值，否则新行会排到中间、不落在窗口之后。
     * 不用 makeEntry：它会递增共享计数器、并覆盖这里显式给出的 seq。 */
    const lastTime = useLogStore.getState().logs.at(-1)!.time;

    act(() => {
      useLogStore.getState().appendFileLogs([
        {
          id: "unread-1",
          message: "没看过的一条",
          time: lastTime + 1,
          seq: peekSeq() + 1,
          level: "info",
          source: "system",
        },
      ]);
    });
    const s = useLogStore.getState();
    /* 不设上限：长度随新行增长；「有没有新内容」仍由窗口给出，两者独立 */
    expect(s.filteredLogs.length).toBe(beforeLen + 1);
    expect(s.anchorId).not.toBeNull();
    /* 「有没有新内容」这个数由窗口给出，与总量无关。
     * 注意贴底看第 1 页时（autoScroll=true）页脚**不显示**这个入口——新内容本来
     * 就自动呈现在眼前；显式的「回到最新」只在用户上滚离开底部、或翻到历史页时给。 */
    expect(selectFirstPageWindow(s.filteredLogs, s.anchorId, s.pageSize).truncatedFromEnd).toBe(1);
    expect(newCount(1, false)).toBe(1);
  });

  it("点「回到最新」后窗口追到尾部，计数归零", () => {
    fillLong();
    /* 刚在最新一段：没有新内容，也没有出口（`selectShouldPinToLatest(1, true)`） */
    expect(newCount(1, true)).toBe(0);

    const lastTime = useLogStore.getState().logs.at(-1)!.time;
    act(() => {
      useLogStore.getState().appendFileLogs([
        {
          id: "later-1",
          message: "后面又来的一条",
          time: lastTime + 1,
          seq: peekSeq() + 1,
          level: "info",
          source: "system",
        },
      ]);
    });
    /* 锚点在尾部窗口头一条 → 窗口之后就是刚追加的那条 */
    expect(newCount(1, false)).toBe(1);

    act(() => {
      useLogStore.getState().jumpToLatest();
    });
    expect(newCount(1, false)).toBe(0);
  });
});

/* ── computeFiltered:级别过滤 / 搜索 ──────────────────────── */

describe("computeFiltered 级别过滤与搜索", () => {
  function seedFixture() {
    const fixture: Array<LogEntry> = [
      makeEntry({
        id: "e1",
        level: "info",
        message: "kernel panic in module",
        source: "console",
        location: "src/app/api/run.ts:42",
      }),
      makeEntry({
        id: "e2",
        level: "error",
        message: "Kernel Boom",
        source: "tauri",
      }),
      makeEntry({
        id: "e3",
        level: "warn",
        message: "启动检查完成",
        source: "system",
      }),
      makeEntry({
        id: "e4",
        level: "debug",
        message: "started",
        source: "console",
        location: "src/lib/x.ts:1",
      }),
    ];
    // 通过 action 种入,保证 filteredLogs / counts 派生同步更新
    useLogStore.getState().appendFileLogs(fixture);
  }

  it("filter=all 时返回全部日志", () => {
    seedFixture();
    expect(useLogStore.getState().filteredLogs).toHaveLength(4);
  });

  it("按级别过滤时只保留对应级别的日志", () => {
    seedFixture();
    useLogStore.getState().setFilter("error");
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["e2"]);
  });

  it("切换为 debug 级别后 filteredLogs 跟随更新", () => {
    seedFixture();
    useLogStore.getState().setFilter("debug");
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["e4"]);
  });

  it("搜索匹配 message 且不区分大小写", () => {
    seedFixture();
    useLogStore.getState().setSearch("KERNEL");
    expect(idsOf(useLogStore.getState().filteredLogs).sort()).toEqual(["e1", "e2"]);
  });

  it("搜索匹配 location 字段", () => {
    seedFixture();
    useLogStore.getState().setSearch("run.ts");
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["e1"]);
  });

  it("搜索 location 同样不区分大小写", () => {
    seedFixture();
    useLogStore.getState().setSearch("RUN.TS");
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["e1"]);
  });

  it("级别过滤与搜索为 AND 组合", () => {
    seedFixture();
    const s = useLogStore.getState();
    s.setFilter("error");
    s.setSearch("kernel");
    // e1 命中搜索但级别是 info;e2 级别命中且 message 含 kernel
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["e2"]);
  });

  it("空串搜索不过滤任何日志", () => {
    seedFixture();
    useLogStore.getState().setSearch("");
    expect(useLogStore.getState().filteredLogs).toHaveLength(4);
  });

  it("纯空白搜索会被 trim,等效于不过滤", () => {
    seedFixture();
    useLogStore.getState().setSearch("   ");
    expect(useLogStore.getState().filteredLogs).toHaveLength(4);
  });

  it("无匹配时 filteredLogs 为空数组", () => {
    seedFixture();
    useLogStore.getState().setSearch("完全不存在xyz");
    const { filteredLogs } = useLogStore.getState();
    expect(filteredLogs).toEqual([]);
  });

  it("search 字段保存原始输入,过滤时才做 trim", () => {
    seedFixture();
    useLogStore.getState().setSearch("  kernel  ");
    const { search, filteredLogs } = useLogStore.getState();
    expect(search).toBe("  kernel  ");
    expect(filteredLogs).toHaveLength(2);
  });
});

/* ── 日志分类开关：被关掉的分类从面板隐藏 ───────────────────────
 * 开关住在独立的 `useLogCategoryStore`，与「来源筛选下拉」正交：下拉决定看哪一类，
 * 开关决定某类是否整体可见。计数维度不读开关——下拉仍显示真实条数。 */
describe("日志分类开关过滤", () => {
  /** 每条用例前后把所有分类复位为开启，避免用例间污染（store 是模块级单例）。 */
  beforeEach(() => {
    for (const c of LOG_CATEGORY_FILTERS) {
      useLogCategoryStore.getState().setEnabled(c, true);
    }
  });
  afterEach(() => {
    for (const c of LOG_CATEGORY_FILTERS) {
      useLogCategoryStore.getState().setEnabled(c, true);
    }
  });

  function seedByCategory() {
    useLogStore
      .getState()
      .appendFileLogs([
        makeEntry({ id: "app-runtime-1", origin: "app-runtime" }),
        makeEntry({ id: "app-1", origin: "app" }),
        makeEntry({ id: "dev-1", origin: "dev" }),
        makeEntry({ id: "launcher-1", origin: "launcher" }),
        makeEntry({ id: "console-1", source: "console" }),
      ]);
  }

  it("默认全开时全部 5 类都显示", () => {
    seedByCategory();
    expect(useLogStore.getState().filteredLogs).toHaveLength(5);
  });

  it("关掉「应用服务」后，面板不再显示该分类（含全部来源视图）", () => {
    seedByCategory();
    useLogCategoryStore.getState().setEnabled("app", false);
    const ids = idsOf(useLogStore.getState().filteredLogs);
    expect(ids).toContain("app-runtime-1");
    expect(ids).not.toContain("app-1");
    expect(ids).toHaveLength(4);
  });

  it("关掉 console 分类也会隐藏无文件来源的行", () => {
    seedByCategory();
    useLogCategoryStore.getState().setEnabled("console", false);
    const ids = idsOf(useLogStore.getState().filteredLogs);
    expect(ids).not.toContain("console-1");
    expect(ids).toHaveLength(4);
  });

  it("同时关掉多类：被关的都隐藏，未被关的保留", () => {
    seedByCategory();
    useLogCategoryStore.getState().setEnabled("dev", false);
    useLogCategoryStore.getState().setEnabled("launcher", false);
    const ids = idsOf(useLogStore.getState().filteredLogs);
    expect(ids).toEqual(["app-runtime-1", "app-1", "console-1"]);
  });

  it("重新开启后恢复显示（开关实时生效，无需重开面板）", () => {
    seedByCategory();
    useLogCategoryStore.getState().setEnabled("app", false);
    expect(idsOf(useLogStore.getState().filteredLogs)).not.toContain("app-1");
    useLogCategoryStore.getState().setEnabled("app", true);
    expect(idsOf(useLogStore.getState().filteredLogs)).toContain("app-1");
  });

  it("关掉的分类在来源筛选下拉里仍计入真实条数", () => {
    seedByCategory();
    useLogCategoryStore.getState().setEnabled("app", false);
    const counts = useLogStore.getState().countsByOrigin;
    // 计数维度不读开关：应用服务的计数仍是 1（只是不显示）
    expect(counts.app.all).toBe(1);
    expect(useLogStore.getState().filteredLogs).toHaveLength(4);
  });

  it("computeFiltered 的 disabled 参数可独立生效", async () => {
    const { computeFiltered: compute } = await import("./log-store");
    const base = [
      makeEntry({ id: "x1", origin: "app-runtime" }),
      makeEntry({ id: "x2", origin: "app" }),
    ];
    const open = compute(base, "all", "", "all");
    /* SAFETY: 类型断言已复核 */
    const hidden = computeFiltered(base, "all", "", "all", ["app"] as Array<LogCategoryFilter>);
    expect(idsOf(open)).toEqual(["x1", "x2"]);
    expect(idsOf(hidden)).toEqual(["x1"]);
  });
});

/* ── setFilter / setSearch 派生正确性 ─────────────────────── */
