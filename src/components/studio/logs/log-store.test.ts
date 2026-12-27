// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：来源 × 级别计数、追加 / 批量追加、过期清理与会话起点。
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { act, cleanup } from "@testing-library/react";
import {
  useLogStore,
  dropStaleEntries,
  isSessionScopedOrigin,
  computeOriginCounts,
  computeFiltered,
  bucketOf,
  CONSOLE_ORIGIN,
} from "./log-store";
import {
  makeEntry,
  makeStale,
  resetStore,
  idsOf,
} from "../../../../tests/helpers/log-store-fixtures";

afterEach(cleanup);
beforeEach(resetStore);

describe("computeOriginCounts 来源 × 级别二维计数（360）", () => {
  it("逐来源独立计数，all 是全部来源的汇总", () => {
    const table = computeOriginCounts([
      makeEntry({ origin: "launcher", level: "info" }),
      makeEntry({ origin: "launcher", level: "warn" }),
      makeEntry({ origin: "app", level: "warn" }),
      makeEntry({ origin: "app", level: "warn" }),
      makeEntry({ origin: "app", level: "error" }),
      makeEntry({ origin: "dev", level: "info" }),
    ]);

    expect(table.launcher).toEqual({
      all: 2,
      debug: 0,
      info: 1,
      warn: 1,
      error: 0,
    });
    expect(table.app).toEqual({ all: 3, debug: 0, info: 0, warn: 2, error: 1 });
    expect(table.dev).toEqual({ all: 1, debug: 0, info: 1, warn: 0, error: 0 });
    expect(table["app-runtime"]).toEqual({
      all: 0,
      debug: 0,
      info: 0,
      warn: 0,
      error: 0,
    });
    expect(table.all).toEqual({ all: 6, debug: 0, info: 2, warn: 3, error: 1 });
  });

  it("无来源的行（console 拦截 / Tauri 事件 / 全局错误）归入「控制台 / 全局错误」", () => {
    const table = computeOriginCounts([
      makeEntry({ level: "error" }),
      makeEntry({ level: "warn" }),
      makeEntry({ origin: "app", level: "warn" }),
    ]);

    expect(table.all).toEqual({ all: 3, debug: 0, info: 0, warn: 2, error: 1 });
    /* 那次改动 六审：这类行过去**只**计入 all——它们在来源下拉里没有名字，
     * 选中任何一个来源都会整批消失。现在它们有自己的桶，且带完整级别计数。 */
    expect(table[CONSOLE_ORIGIN]).toEqual({
      all: 2,
      debug: 0,
      info: 0,
      warn: 1,
      error: 1,
    });
    /* SAFETY: 类型断言已复核 */
    for (const origin of [
      "dev",
      "launcher",
      "shell-launch",
      "shell",
      "app",
      "app-runtime",
    ] as const) {
      expect(table[origin].all).toBe(origin === "app" ? 1 : 0);
    }
  });

  it("「某一来源没警告」必须是真 0，而不是继承了全局数", () => {
    const table = computeOriginCounts([
      makeEntry({ origin: "app", level: "warn" }),
      makeEntry({ origin: "app", level: "warn" }),
      makeEntry({ origin: "launcher", level: "info" }),
    ]);

    /* 全局有 2 条警告，但启动器那条来源里一条都没有——切过去就是空列表，
     * 这正是用户看到的「看着警告很多、切过去是空的」。界面据此把 0 显示出来，
     * 用户就不会以为日志丢了。 */
    expect(table.all.warn).toBe(2);
    expect(table.launcher.warn).toBe(0);
    expect(table.launcher.all).toBe(1);
  });

  it("空时间线的表是完整的全零结构（视图可直接索引）", () => {
    const zero = { all: 0, debug: 0, info: 0, warn: 0, error: 0 };
    expect(computeOriginCounts([])).toEqual({
      all: zero,
      dev: zero,
      launcher: zero,
      "shell-launch": zero,
      shell: zero,
      app: zero,
      "app-runtime": zero,
      [CONSOLE_ORIGIN]: zero,
    });
  });

  /* 那次改动 六审：「有的日志只在全部页签才显示，这种也要有自己的分类或是归入其他分类」。判据是一条
   * **守恒关系**：各分类加起来 = 全部来源，把「有没有行落不进任何分类」变成可断言等式（新来源忘建桶就红）。
   * ⚠️ 用的是**互不重复**的行（每行内容不同、各属一个来源）：真实面板里同一条启动行躺在四份文件里，
   * 那时「逐来源各数一份」与「全部来源按条去重」本来就不相等（见 `ORIGIN_TEXT.all` 与 `dedupeByIdentity`）。 */
  it("守恒：各分类之和 = 全部来源（没有行落不进任何分类）", () => {
    const logs = [
      makeEntry({ origin: "dev" }),
      makeEntry({ origin: "launcher", level: "warn" }),
      makeEntry({ origin: "shell-launch" }),
      makeEntry({ origin: "shell", level: "warn" }),
      makeEntry({ origin: "app" }),
      makeEntry({ origin: "app-runtime", level: "error" }),
      makeEntry({ level: "error" }), // console 拦截
      makeEntry({ source: "tauri" }), // Tauri 事件（同样无 origin）
      makeEntry({ source: "system", level: "warn" }), // 全局未捕获错误
    ];
    const table = computeOriginCounts(logs);
    /* SAFETY: 类型断言已复核 */
    const buckets = [
      "dev",
      "launcher",
      "shell-launch",
      "shell",
      "app",
      "app-runtime",
      CONSOLE_ORIGIN,
    ] as const;

    const sum = buckets.reduce((acc, key) => acc + table[key].all, 0);
    expect(sum).toBe(table.all.all);
    expect(sum).toBe(logs.length);
    /* 逐级别也同样守恒（否则「全部」下的警告数与各分类加起来对不上）。 */
    /* SAFETY: 类型断言已复核 */
    for (const level of ["debug", "info", "warn", "error"] as const) {
      const perLevel = buckets.reduce((acc, key) => acc + table[key][level], 0);
      expect(perLevel).toBe(table.all[level]);
    }
  });

  /* 那次改动：e2e 那条守恒在整批跑时红（`Expected: 5000, Received: 3335`），根因不是撞上限，而是
   * **同一批行的副本**——六路来源各读自己那份文件，其中若干装的是同一段内容（`dev-launcher.log` 转写
   * dev 输出、`shell-launch.log` 与 launcher 重叠）。同一条日志只在「全部来源」算一条（all = 身份数），
   * 在它落过的每个来源各算一条（「切过去会看到几行」）。因此该等式在副本面前本来就不成立，强行断言等于
   * 把两个不同语义的量画成可相加的分项。 */
  it("同一条日志被多路读到：全部来源算一条，逐来源各算一份（守恒只在来源内成立）", () => {
    const dup = {
      time: 1_700_000_000_000,
      /* SAFETY: 类型断言已复核 */
      level: "info" as const,
      message: "同一行",
    };
    const table = computeOriginCounts([
      makeEntry({ ...dup, origin: "dev" }),
      makeEntry({ ...dup, origin: "launcher" }),
      makeEntry({ ...dup, origin: "shell" }),
      makeEntry({ ...dup, origin: "shell-launch" }),
      makeEntry({ origin: "app", message: "别的行" }),
    ]);

    /* 「全部来源」= 两条不同的日志（副本不重复算）。 */
    expect(table.all.all).toBe(2);
    /* 逐来源 = 那份文件里的行数：切到「启动器」确实会看到那一行。 */
    /* SAFETY: 类型断言已复核 */
    for (const origin of ["dev", "launcher", "shell", "shell-launch"] as const) {
      expect(table[origin].all).toBe(1);
    }
    expect(table.app.all).toBe(1);
    /* 逐来源**内部**守恒仍然成立（该来源的四个级别之和 = 该来源的总数）。 */
    /* SAFETY: 类型断言已复核 */
    for (const origin of [
      "dev",
      "launcher",
      "shell-launch",
      "shell",
      "app",
      "app-runtime",
      CONSOLE_ORIGIN,
      "all",
    ] as const) {
      const c = table[origin];
      expect(c.info + c.debug + c.warn + c.error).toBe(c.all);
    }
  });

  it("「全部来源」与逐来源同口径落到「切过去有几行」上（筛选结果与计数对齐）", () => {
    const dup = {
      time: 1_700_000_000_000,
      /* SAFETY: 类型断言已复核 */
      level: "warn" as const,
      message: "同一行",
    };
    const logs = [makeEntry({ ...dup, origin: "launcher" }), makeEntry({ ...dup, origin: "dev" })];
    /* 全部来源：副本只显示一次（时间线上不出现两条一模一样的行）。 */
    expect(computeFiltered(logs, "all", "", "all")).toHaveLength(1);
    /* 具体来源：照给，那是用户切过去要找的那一份。 */
    expect(computeFiltered(logs, "all", "", "launcher")).toHaveLength(1);
    expect(computeFiltered(logs, "all", "", "dev")).toHaveLength(1);
    /* 计数与筛选同口径：全部来源数 1，与上面那行对得上。 */
    expect(computeOriginCounts(logs).all.all).toBe(1);
  });

  it("bucketOf 是归类规则的唯一事实来源：无来源归 console，有来源归自己", () => {
    expect(bucketOf({ origin: "dev" })).toBe("dev");
    expect(bucketOf({ origin: "app-runtime" })).toBe("app-runtime");
    expect(bucketOf({})).toBe(CONSOLE_ORIGIN);
    expect(bucketOf({ origin: undefined })).toBe(CONSOLE_ORIGIN);
  });

  it("store 在每次时间线变化后重算二维计数", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry({ origin: "app", level: "error" }),
          makeEntry({ origin: "launcher", level: "warn" }),
        ]);
    });
    const state = useLogStore.getState();
    expect(state.countsByOrigin.all).toEqual({
      all: 2,
      debug: 0,
      info: 0,
      warn: 1,
      error: 1,
    });
    expect(state.countsByOrigin.app.error).toBe(1);
    expect(state.countsByOrigin.launcher.error).toBe(0);

    act(() => {
      useLogStore.getState().clear();
    });
    expect(useLogStore.getState().countsByOrigin.all.all).toBe(0);
    expect(useLogStore.getState().countsByOrigin.app.all).toBe(0);
  });
});

/* ── addEntry ─────────────────────────────────────────────── */

describe("addEntry 追加日志", () => {
  it("追加一条日志后自动补 id 与 time 并更新计数", () => {
    useLogStore.getState().addEntry({
      level: "warn",
      message: "磁盘空间不足",
      source: "tauri",
    });
    const { logs, counts } = useLogStore.getState();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.message).toBe("磁盘空间不足");
    expect(logs[0]?.id).toBeTruthy();
    expect(typeof logs[0]?.time).toBe("number");
    expect(counts).toEqual({ all: 1, debug: 0, info: 0, warn: 1, error: 0 });
  });

  it("多次追加按调用顺序排列", () => {
    const s = useLogStore.getState();
    s.addEntry({ level: "info", message: "第一条", source: "system" });
    s.addEntry({ level: "error", message: "第二条", source: "system" });
    s.addEntry({ level: "debug", message: "第三条", source: "console" });
    const { logs, counts } = useLogStore.getState();
    expect(logs.map((e) => e.message)).toEqual(["第一条", "第二条", "第三条"]);
    expect(counts).toEqual({ all: 3, debug: 1, info: 1, warn: 0, error: 1 });
  });

  it("每次追加生成的 id 互不相同", () => {
    const s = useLogStore.getState();
    s.addEntry({ level: "info", message: "a", source: "system" });
    s.addEntry({ level: "info", message: "b", source: "system" });
    const { logs } = useLogStore.getState();
    expect(logs[0]?.id).not.toBe(logs[1]?.id);
  });

  it("追加的日志会按当前过滤条件即时进入 filteredLogs", () => {
    useLogStore.setState({ filter: "error" });
    const s = useLogStore.getState();
    s.addEntry({ level: "info", message: "普通消息", source: "system" });
    s.addEntry({ level: "error", message: "出错了", source: "system" });
    const { filteredLogs, counts } = useLogStore.getState();
    expect(filteredLogs).toHaveLength(1);
    expect(filteredLogs[0]?.level).toBe("error");
    expect(counts.all).toBe(2);
  });
});

/* ── appendFileLogs ───────────────────────────────────────── */

describe("appendFileLogs 批量追加", () => {
  it("批量条目按传入顺序追加到已有日志之后", () => {
    useLogStore.setState({ logs: [makeEntry({ id: "a" })] });
    useLogStore.getState().appendFileLogs([makeEntry({ id: "b" }), makeEntry({ id: "c" })]);
    const { logs } = useLogStore.getState();
    expect(idsOf(logs)).toEqual(["a", "b", "c"]);
  });

  it("批量追加后 counts 与 filteredLogs 一并重算", () => {
    useLogStore.setState({ search: "启动" });
    useLogStore
      .getState()
      .appendFileLogs([
        makeEntry({ id: "m1", message: "启动完成" }),
        makeEntry({ id: "m2", message: "其他消息" }),
        makeEntry({ id: "m3", level: "error", message: "启动失败" }),
      ]);
    const { counts, filteredLogs } = useLogStore.getState();
    /* counts 与 filteredLogs 同一口径（都跟着搜索词收窄）：搜索命中 m1/m3，
     * 计数也只数这两条——面板上「按钮写着 2」与「列表里确实 2 条」才对得上。 */
    expect(counts).toEqual({ all: 2, debug: 0, info: 1, warn: 0, error: 1 });
    expect(idsOf(filteredLogs)).toEqual(["m1", "m3"]);
  });

  it("追加空数组时状态保持不变", () => {
    useLogStore.setState({ logs: [makeEntry({ id: "keep" })] });
    useLogStore.getState().appendFileLogs([]);
    const { logs, counts } = useLogStore.getState();
    expect(idsOf(logs)).toEqual(["keep"]);
    /* 空批次不改派生状态：counts 保持刚 setState 的空值，logs 原样保留。 */
    expect(counts.all).toBe(0);
  });
});

/* ── 会话边界：裁剪机制（那次改动 之后本集合为空）───────────
 * 这套机制回答「某来源文件里混着前几次运行的行，面板怎么只显示本次」。四份 runtime 日志改成一次启动
 * 一份文件后，`app-runtime` 不再混历史、`app` 也每进程一份，集合因此空了。留着不是「以后可能用」，
 * 而是它是「来源变成跨运行累积」时的**唯一**出口：删掉它，下一个人只会在面板里再写一遍时间线比较。
 * 因此这里断言**机制本身还在且口径正确**，而不是「哪个来源现在需要裁」（后者是上面空集合的属性）。 */

describe("dropStaleEntries 的口径（机制保留）", () => {
  const cutoff = 1_700_000_000_000;

  it("起点未知（null）时不做时间线截断", () => {
    const entries = [makeEntry({ id: "any", time: cutoff - 60_000 })];
    expect(idsOf(dropStaleEntries(entries, null))).toEqual(["any"]);
  });

  it("集合为空时任何来源都不参与裁剪（行时刻多老都保留）", () => {
    const entries = [
      makeEntry({
        id: "old",
        time: cutoff - 60_000,
        origin: "app-runtime",
      }),
      makeEntry({ id: "new", time: cutoff + 1000, origin: "app-runtime" }),
    ];
    expect(idsOf(dropStaleEntries(entries, cutoff))).toEqual(["old", "new"]);
  });
});

describe("isSessionScopedOrigin 是这条规则的唯一事实来源", () => {
  it("四个来源都不再需要裁剪（一次启动一份文件 / 每次运行覆盖重建）", () => {
    /* `app-runtime`：一次启动一份文件（那次改动），文件内容天生只有本次。 */
    expect(isSessionScopedOrigin("app-runtime")).toBe(false);
    /* `app`（nextjs-panel-<pid>-<ts>.log）：文件名按进程命名，同样是每进程一份。 */
    expect(isSessionScopedOrigin("app")).toBe(false);
    /* 每次运行覆盖重建 → 拿起点去裁只会把本次启动早期的行误判成历史
     * （那次改动 复审：「启动和启动器日志丢失」）。 */
    expect(isSessionScopedOrigin("launcher")).toBe(false);
    expect(isSessionScopedOrigin("dev")).toBe(false);
    /* 壳侧两路虽然也是追加写累积，但锚点晚于壳的启动报告——裁剪会把
     * 「为什么起不来」的头几行裁掉，与 launcher / dev 同口径（不裁）。 */
    expect(isSessionScopedOrigin("shell")).toBe(false);
    expect(isSessionScopedOrigin("shell-launch")).toBe(false);
    /* 运行期生成、无文件来源 */
    expect(isSessionScopedOrigin(undefined)).toBe(false);
  });
});

describe("setSessionStart（机制保留，集合为空时它是幂等的空操作）", () => {
  const cutoff = 1_700_000_000_000;

  it("集合为空时起点不裁任何行，但起点本身照常记下来", () => {
    /* 起点仍在契约里（服务端仍会在响应里带 `sessionStart`），只是当前没有任何
     * 来源认它。把它丢掉会让「将来某个来源变成累积」时少一条可用通道。 */
    useLogStore.setState({
      logs: [
        makeStale({ id: "old", time: cutoff - 60_000 }),
        makeStale({ id: "new", time: cutoff + 1000 }),
      ],
    });
    useLogStore.getState().setSessionStart(cutoff);
    const { logs, sessionStart } = useLogStore.getState();
    expect(idsOf(logs)).toEqual(["old", "new"]);
    expect(sessionStart).toBe(cutoff);
  });

  it("重复设置同一个起点是幂等的", () => {
    useLogStore.setState({
      logs: [makeStale({ id: "new", time: cutoff + 1 })],
    });
    useLogStore.getState().setSessionStart(cutoff);
    useLogStore.getState().setSessionStart(cutoff);
    expect(idsOf(useLogStore.getState().logs)).toEqual(["new"]);
  });
});

/* ── 时间线不设总数上限，只限「同时显示数」──────────────────────────
 * 用户要求：能往前翻完整段日志，不再被「保留最近 2000 条」截断。此前 2000 条环形缓冲被应用服务来源
 * 的高频行占满，启动 / 启动器写在启动早期的行被整批挤出去——用户看到那两个来源恒为空。现在「一次看多少」
 * 只由分页（每页 ≤ LOG_PAGE_SIZE）决定；内存里只在 LOG_STORE_MAX=5000 之外才折叠最旧的。 */
