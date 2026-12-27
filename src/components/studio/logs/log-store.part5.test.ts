// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：会话边界契约、时间线合并、重复折叠、倒序分页、回到最新与新日志计数。
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { act, cleanup } from "@testing-library/react";
import {
  useLogStore,
  mergeTimeline,
  dedupeRepeats,
  selectPageLogs,
  selectShouldPinToLatest,
  LOG_PAGE_SIZE,
  selectFirstPageWindow,
  CONSOLE_ORIGIN,
} from "./log-store";
import type { LogEntry } from "./log-store";
import {
  makeEntry,
  resetStore,
  idsOf,
  newCount,
  entry,
} from "../../../../tests/helpers/log-store-fixtures";

afterEach(cleanup);
beforeEach(resetStore);

describe("mergeTimeline：时间线按时刻排序，时刻相同再按入库顺序（262）", () => {
  it("迟到的旧时刻行被插回它该在的位置，而不是堆到末尾", () => {
    const out = mergeTimeline([entry("a", 300)], [entry("b", 100)]);
    expect(idsOf(out)).toEqual(["b", "a"]);
  });

  it("乱序批次合并后整体按时刻升序", () => {
    const out = mergeTimeline(
      [entry("d", 400)],
      [entry("c", 300), entry("a", 100), entry("b", 200)],
    );
    expect(idsOf(out)).toEqual(["a", "b", "c", "d"]);
    expect(out.map((e) => e.time)).toEqual([100, 200, 300, 400]);
  });

  it("同一毫秒内的多行按入库顺序（seq）保持稳定，不随排序抖动", () => {
    const same = 1000;
    const a: LogEntry = { ...entry("a", same), seq: 10 };
    const b: LogEntry = { ...entry("b", same), seq: 11 };
    const c: LogEntry = { ...entry("c", same), seq: 12 };
    // 即使被乱序送达，同一毫秒内仍按入库顺序排（seq 是稳定次键）
    const out = mergeTimeline([b, c], [a]);
    expect(idsOf(out)).toEqual(["a", "b", "c"]);
  });

  it("跨毫秒只看时刻：更早到达但时刻更晚的行排在后面", () => {
    const first = [entry("late-time", 2000)];
    const second = [entry("early-time", 500)];
    expect(idsOf(mergeTimeline(first, second))).toEqual(["early-time", "late-time"]);
  });

  it("同一行被两路读到（时刻/级别/内容全同）时只保留一条", () => {
    // launcher 转写会包含 dev 输出：同一行可能在两个来源里各出现一次。
    const dup = { ...entry("dev-copy", 1000) };
    const other = { ...dup, id: "launcher-copy", seq: dup.seq + 1 };
    const out = mergeTimeline([dup], [other]);
    expect(idsOf(out)).toEqual(["dev-copy"]);
  });

  it("内容相同但时刻不同的行都保留（同一句话在两个时间点各发生一次）", () => {
    const a = entry("a", 1000);
    const b = { ...entry("b", 2000), message: a.message };
    expect(mergeTimeline([a], [b])).toHaveLength(2);
  });

  it("全是重复行时返回原数组引用（不产生无谓的状态更新）", () => {
    const current = [entry("a", 1)];
    expect(mergeTimeline(current, [{ ...entry("b", 1), message: current[0]!.message }])).toBe(
      current,
    );
  });

  it("空批返回原数组引用", () => {
    const current = [entry("a", 1)];
    expect(mergeTimeline(current, [])).toBe(current);
  });

  it("后到但时刻更早的一批全部并入：时间线不设上限，谁也不被裁掉", () => {
    const current = [entry("newest", 1000)];
    // 后到达但时刻更早的一批：合并后按时刻排在前面
    const late = [entry("ancient", 1), entry("old", 2), entry("new", 3), entry("mid", 500)];
    const out = mergeTimeline(current, late);
    expect(idsOf(out)).toEqual(["ancient", "old", "new", "mid", "newest"]);
  });
});

describe("appendFileLogs 走时间线合并（262 回归）", () => {
  it("后到的批次时刻更早时，面板里仍按时刻顺序排列", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "newer", time: 5000 })]);
    });
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "older", time: 1000 })]);
    });
    expect(idsOf(useLogStore.getState().logs)).toEqual(["older", "newer"]);
  });

  it("同一批内容被重复轮询回来时不会重复入库（面板条数＝真实行数）", () => {
    const batch = [
      makeEntry({ id: "x1", message: "第一行", time: 1000 }),
      makeEntry({ id: "x2", message: "第二行", time: 1100 }),
    ];
    act(() => {
      useLogStore.getState().appendFileLogs(batch);
    });
    // 文件被整段重读（首帧窗口 / 服务端要求回退重读）→ 同一批行再次送达
    act(() => {
      useLogStore.getState().appendFileLogs(batch.map((e, i) => ({ ...e, id: `dup-${i}` })));
    });
    expect(useLogStore.getState().logs.map((e) => e.message)).toEqual(["第一行", "第二行"]);
  });
});

/* ── 连续重复行折叠（让「有信息量」落到显示层）─────────────────────────
 * 一屏里连续 N 条完全相同的行（每轮轮询写一条同样的慢查询 / 重连提示）是最常见
 * 的「没信息量」形态。写入侧已按时间桶聚合（§7.14.1），显示层再兜一道：只折叠
 * **连续**重复，且只保留前 limit 条 + 一条「重复 N 次」说明。
 */
describe("dedupeRepeats 连续重复行折叠", () => {
  /* 连续重复 = 「级别 + 内容」相同的**相邻**行（同一条应用在每轮轮询里重写一遍，
   * 时刻必然不同，因此折叠键不带时刻）。这里逐秒递增模拟真实节奏：同一毫秒的
   * 同一段正文属于另一条规则——那是「同一条日志被多路读到」的跨来源副本，
   * 由 `mergeTimeline` 收成一条，根本走不到显示层（见 `arrivalKey`）。 */
  const repeat = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeEntry({
        id: `r-${i}`,
        message: "ComfyUI 未就绪，等待中",
        time: 1000 + i * 1000,
      }),
    );

  it("少于等于阈值时原样保留", () => {
    expect(dedupeRepeats(repeat(5))).toHaveLength(5);
  });

  it("超过阈值时保留前几条 + 一条「重复 N 次」说明", () => {
    const out = dedupeRepeats(repeat(400), 5);
    // 5 条原文 + 1 条折叠说明
    expect(out).toHaveLength(6);
    expect(out[5]?.message).toBe("…（以上内容连续重复 395 次）");
  });

  it("只折叠连续重复：中间隔着别的行时不合并", () => {
    const entries = [
      ...repeat(3),
      makeEntry({ id: "other", message: "别的事件", time: 2000 }),
      ...repeat(3),
    ];
    expect(dedupeRepeats(entries)).toHaveLength(7);
  });

  it("折叠只影响显示，不改动时间线（原文仍在 store 里）", () => {
    act(() => {
      useLogStore.getState().appendFileLogs(repeat(50));
    });
    const before = useLogStore.getState().logs.length;
    dedupeRepeats(useLogStore.getState().logs);
    expect(before).toBe(50);
    expect(useLogStore.getState().logs).toHaveLength(50);
  });
});

/* ── 分页选择器（262：显示多少条 ≠ 内存上限）────────────────────────── */

describe("selectPageLogs 倒序分页", () => {
  const logs = Array.from({ length: 450 }, (_, i) => makeEntry({ id: `p-${i}`, time: i, seq: i }));

  it("第 1 页是最新的一段，往前翻看到更早的", () => {
    const first = selectPageLogs(logs, 1, 200);
    expect(first.entries[0]?.id).toBe("p-250");
    expect(first.entries[199]?.id).toBe("p-449");
    const second = selectPageLogs(logs, 2, 200);
    expect(second.entries[0]?.id).toBe("p-50");
    expect(second.entries[199]?.id).toBe("p-249");
  });

  it("页码超界时钳到最后一页（并回传钳后的页码）", () => {
    const out = selectPageLogs(logs, 99, 200);
    expect(out.page).toBe(3);
    expect(out.totalPages).toBe(3);
    expect(out.entries).toHaveLength(50);
  });

  it("空时间线恒为第 1 页、共 1 页", () => {
    const out = selectPageLogs([], 5, 200);
    expect(out.page).toBe(1);
    expect(out.totalPages).toBe(1);
    expect(out.entries).toEqual([]);
  });

  it("总页数随过滤结果变化（450 条 / 每页 200 → 3 页）", () => {
    expect(selectPageLogs(logs, 1, 200).totalPages).toBe(3);
    expect(selectPageLogs(logs.slice(0, 100), 1, 200).totalPages).toBe(1);
  });
});

describe("selectShouldPinToLatest 何时该给「回到最新」出口", () => {
  it("停在第 1 页且贴底：不需要出口", () => {
    expect(selectShouldPinToLatest(1, true)).toBe(false);
  });

  it("翻到历史页：需要出口（即使滚动条在底部）", () => {
    expect(selectShouldPinToLatest(3, true)).toBe(true);
  });

  it("用户上滚离开底部：需要出口（新日志不该把他的阅读位置冲走）", () => {
    expect(selectShouldPinToLatest(1, false)).toBe(true);
  });
});

/* ── 「有 N 条新的日志」：窗口口径（那次改动 / 262 复审）──────────────
 * 翻到历史位置时内容不因新日志改变，用户此前只能看到「计数在涨、页面却不动」。判据在 346 是「水位 +
 * 长度差」，262 复审换成**窗口几何量**：用户看的那一段之后还有多少条。旧口径两处必然失灵：① 时间线
 * 封顶时长度差恒为 0，明明在涨却报「没有新日志」（用户读到的就是「翻页翻不动」）；② 写入路径顺手刷新
 * 水位，新行当场被标已读、同样报 0。窗口口径是几何量，与「谁什么时候读了什么」无关，两处都不会发生。 */
describe("「有 N 条新的日志」按窗口口径计数（346 / 262 复审）", () => {
  /* 需要**多于两页**的内容才谈得上「翻到历史页」：第 1 页是最新 200 条，翻到第 2 页
   * 之后仍有更新的日志压在上面，这些就是「我没看、但已经来了」的那批。 */
  const seedPages = (extra = 0) => {
    const base = LOG_PAGE_SIZE * 2 + extra;
    act(() => {
      useLogStore.getState().appendFileLogs(
        Array.from({ length: base }, (_, i) =>
          makeEntry({
            id: `h-${i}`,
            message: `事件 ${i}`,
            time: i * 10,
            seq: i,
          }),
        ),
      );
    });
  };

  it("翻到历史页后新到的日志计入条数", () => {
    seedPages();
    act(() => {
      useLogStore.getState().setPage(2);
    });
    expect(newCount(2, true)).toBe(0);

    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "later", time: 999_999 })]);
    });
    expect(newCount(2, true)).toBe(1);
  });

  it("迟到的旧时刻行也算新增（谁排在窗口之后，谁就是新的）", () => {
    seedPages();
    act(() => {
      useLogStore.getState().setPage(2);
    });
    /* 迟到的一条时刻更早，会插到时间线**中间**：末条不变、窗口却确实往后挪了。 */
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "late", time: 5, seq: 9999 })]);
    });
    expect(newCount(2, true)).toBe(1);
  });

  it("回到第 1 页即视为已读，计数归零", () => {
    seedPages();
    act(() => {
      useLogStore.getState().setPage(2);
    });
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "later", time: 999_999 })]);
    });
    expect(newCount(2, true)).toBe(1);

    act(() => {
      useLogStore.getState().setPage(1);
    });
    expect(newCount(1, true)).toBe(0);
  });

  it("停在第 1 页但用户上滚离开底部时，也提示有新日志", () => {
    seedPages();
    /* setPage(1) = 用户把第 1 页（最新一段）当作已读基线，锚点随之就位。 */
    act(() => {
      useLogStore.getState().setPage(1);
    });
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry({ id: "later", time: 999_999 })]);
    });
    /* 用户上滚 = autoScroll false：这正是「新日志把他的阅读位置冲走」的场景 */
    expect(newCount(1, false)).toBe(1);
  });

  it("全批都是重复行（时间线未变）时不虚报新增", () => {
    seedPages();
    /* 先让这条内容落板，再翻到历史页（此刻看不到它，但它的位置已经恒定）。 */
    const line = makeEntry({ id: "dup-src", message: "同一行", time: 999_999 });
    act(() => {
      useLogStore.getState().appendFileLogs([line]);
    });
    act(() => {
      useLogStore.getState().setPage(2);
    });
    const settled = newCount(2, true);
    /* 再送来**同一行**（时间/级别/内容全同，只是 id 不同）：时间线按内容去重，
     * 什么都没有新增，计数也不该动。 */
    act(() => {
      useLogStore.getState().appendFileLogs([{ ...line, id: "dup" }]);
    });
    expect(newCount(2, true)).toBe(settled);
  });
});

/* ── 第 1 页锚定窗口：用户正在看的那一段不被新日志推走（262 复审）────────
 * 用户原话：「…内容就不断移动，我想复制其中某一项就十分困难…刚选择就刷新把我的选择弄没了。」
 * 直接原因在真实浏览器里量到了：第 1 页取尾部 200 条，每来一条窗口前移一格，React 卸载最上面那条、
 * 挂上新的最末条——框在首行里的文本随节点被卸载，选区当场消失（滚动位置甚至没动）。修法是给第 1 页
 * 一个锚点：窗口钉在「用户看过的那一段」上，新行列在它之后。 */
describe("selectFirstPageWindow 第 1 页锚定窗口（262 复审）", () => {
  const logs = Array.from({ length: 300 }, (_, i) => makeEntry({ id: `w-${i}`, time: i, seq: i }));

  it("有锚点时以锚点为窗口起点，且给出「后面还有多少条更新的日志」", () => {
    const out = selectFirstPageWindow(logs, "w-50", 200);
    expect(out.entries[0]?.id).toBe("w-50");
    expect(out.entries).toHaveLength(200);
    /* 300 - (50 + 200) = 50 条比窗口更新的日志 */
    expect(out.truncatedFromEnd).toBe(50);
  });

  it("新日志到达时窗口不动（这正是选区不被冲掉的原因）", () => {
    const before = selectFirstPageWindow(logs, "w-50", 200);
    const grown = [...logs, makeEntry({ id: "w-new", time: 9999, seq: 9999 })];
    const after = selectFirstPageWindow(grown, "w-50", 200);
    /* 窗口内容逐条相同（DOM 节点不会被重建），只是「后面的」多了 1 条 */
    expect(after.entries.map((e) => e.id)).toEqual(before.entries.map((e) => e.id));
    expect(after.truncatedFromEnd).toBe(before.truncatedFromEnd + 1);
  });

  it("锚点已被环形缓冲挤出去时退回尾部窗口（不报错、也不留空页）", () => {
    const out = selectFirstPageWindow(logs, "已经被挤掉的 id", 200);
    expect(out.entries).toHaveLength(200);
    expect(out.entries[199]?.id).toBe("w-299");
    expect(out.truncatedFromEnd).toBe(0);
  });

  it("没有锚点（首次打开）时就是尾部窗口", () => {
    const out = selectFirstPageWindow(logs, null, 200);
    expect(out.entries[0]?.id).toBe("w-100");
    expect(out.truncatedFromEnd).toBe(0);
  });

  it("时间线短于窗口时整段都在窗口里", () => {
    const out = selectFirstPageWindow(logs.slice(0, 20), "w-0", 200);
    expect(out.entries).toHaveLength(20);
    expect(out.truncatedFromEnd).toBe(0);
  });
});

/* ── 来源筛选（262）────────────────────────────────────────────────── */

describe("setOrigin 按来源筛选", () => {
  const seed = () => {
    act(() => {
      useLogStore.getState().appendFileLogs([
        {
          ...makeEntry({ id: "dev-1", time: 1000, message: "开发服务已就绪" }),
          origin: "dev",
        },
        {
          ...makeEntry({ id: "app-1", time: 2000, message: "任务入队" }),
          origin: "app-runtime",
        },
        {
          ...makeEntry({ id: "app-2", time: 3000, message: "任务完成" }),
          origin: "app-runtime",
        },
      ]);
    });
  };

  it("只看应用运行日志时启动行被挡在外面", () => {
    seed();
    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["app-1", "app-2"]);
    expect(useLogStore.getState().counts.all).toBe(3);
  });

  it("只看启动日志时应用行被挡在外面", () => {
    seed();
    act(() => {
      useLogStore.getState().setOrigin("dev");
    });
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["dev-1"]);
  });

  it("切回全部来源恢复完整时间线", () => {
    seed();
    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });
    act(() => {
      useLogStore.getState().setOrigin("all");
    });
    expect(useLogStore.getState().filteredLogs).toHaveLength(3);
  });

  it("来源筛选与级别筛选、搜索叠加生效", () => {
    seed();
    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });
    act(() => {
      useLogStore.getState().setSearch("任务完成");
    });
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["app-2"]);
  });

  it("切换来源后回到第 1 页（避免停在越界的空白页）", () => {
    seed();
    act(() => {
      useLogStore.getState().setPage(2);
    });
    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });
    expect(useLogStore.getState().page).toBe(1);
  });

  /* 那次改动 六审：一部分行（console 拦截 / Tauri 事件 / 全局错误）没有文件
   * 来源，此前只在「全部来源」下可见。现在它们有自己的分类。 */
  it("「控制台 / 全局错误」筛出无文件来源的行（console / tauri / system）", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([
        {
          ...makeEntry({
            id: "console-1",
            time: 1000,
            message: "ResizeObserver",
          }),
          source: "console",
        },
        {
          ...makeEntry({ id: "tauri-1", time: 2000, message: "Tauri 事件" }),
          source: "tauri",
        },
        {
          ...makeEntry({ id: "dev-1", time: 3000, message: "开发服务已就绪" }),
          origin: "dev",
        },
      ]);
    });

    act(() => {
      useLogStore.getState().setOrigin(CONSOLE_ORIGIN);
    });
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["console-1", "tauri-1"]);
    /* 计数与过滤同口径：切过去看到的条数就是下拉上写的那个数。 */
    const state = useLogStore.getState();
    expect(state.countsByOrigin[CONSOLE_ORIGIN].all).toBe(2);
    expect(state.filteredLogs).toHaveLength(state.countsByOrigin[CONSOLE_ORIGIN].all);
  });

  it("有来源的行不会漏进「控制台 / 全局错误」", () => {
    seed();
    act(() => {
      useLogStore.getState().setOrigin(CONSOLE_ORIGIN);
    });
    expect(useLogStore.getState().filteredLogs).toHaveLength(0);
  });
});

/* ── 单行复制（那次改动 六审）────────────────────────────────────────
 * 用户的原话是「日志多了我想复制报错文本还是复制不了，我刚选中内容就刷走了，
 * 需要每条日志后面加一个复制按钮」。行的复制按钮与「复制全部日志」共用这一份
 * 文本拼装，所以口径放在这里测。 */
