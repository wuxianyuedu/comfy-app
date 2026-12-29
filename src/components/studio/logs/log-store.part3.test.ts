// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：筛选派生、清空、isOpen、参数序列化、三类日志识别、面板自轮询、启动会话标记。
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { cleanup } from "@testing-library/react";
import {
  useLogStore,
  serialize,
  isNextDevNoise,
  isReactQueryLog,
  isRoutineRpcTimingLog,
  isRoutineRpcTimingLine,
  parseFileLogs,
  dedupeByIdentity,
  isPanelSelfPollingLine,
} from "./log-store";
import { makeEntry, resetStore, idsOf } from "../../../../tests/helpers/log-store-fixtures";

const HASH = "#";

afterEach(cleanup);
beforeEach(resetStore);

describe("setFilter / setSearch 派生正确性", () => {
  it("setFilter 只更新 filter 与 filteredLogs,不动 logs 与 counts", () => {
    useLogStore.getState().appendFileLogs([makeEntry({ id: "a", level: "warn" })]);
    useLogStore.getState().setFilter("warn");
    const { filter, logs, counts, filteredLogs } = useLogStore.getState();
    expect(filter).toBe("warn");
    expect(idsOf(logs)).toEqual(["a"]);
    expect(counts.all).toBe(1);
    expect(idsOf(filteredLogs)).toEqual(["a"]);
  });

  it("setSearch 更新 search 并保留已有 filter", () => {
    useLogStore.getState().appendFileLogs([makeEntry({ id: "a", message: "hello" })]);
    const s = useLogStore.getState();
    s.setFilter("info");
    s.setSearch("hello");
    const { search, filter, filteredLogs } = useLogStore.getState();
    expect(search).toBe("hello");
    expect(filter).toBe("info");
    expect(idsOf(filteredLogs)).toEqual(["a"]);
  });

  it("先 setSearch 后 setFilter 时两个条件叠加生效", () => {
    useLogStore
      .getState()
      .appendFileLogs([
        makeEntry({ id: "a", level: "warn", message: "alpha" }),
        makeEntry({ id: "b", level: "error", message: "alpha beta" }),
        makeEntry({ id: "c", level: "warn", message: "gamma" }),
      ]);
    const s = useLogStore.getState();
    s.setSearch("alpha");
    s.setFilter("warn");
    expect(idsOf(useLogStore.getState().filteredLogs)).toEqual(["a"]);
  });
});

/* ── clear 清空动作 ───────────────────────────────────────── */

describe("clear 清空动作", () => {
  it("clear 清空 logs / counts / filteredLogs", () => {
    useLogStore
      .getState()
      .appendFileLogs([makeEntry({ id: "a" }), makeEntry({ id: "b", level: "error" })]);
    useLogStore.getState().clear();
    const { logs, counts, filteredLogs } = useLogStore.getState();
    expect(logs).toEqual([]);
    expect(filteredLogs).toEqual([]);
    expect(counts).toEqual({ all: 0, debug: 0, info: 0, warn: 0, error: 0 });
  });

  it("clear 保留当前的 filter 与 search 设置", () => {
    const s = useLogStore.getState();
    s.setFilter("warn");
    s.setSearch("关键词");
    s.clear();
    const { filter, search } = useLogStore.getState();
    expect(filter).toBe("warn");
    expect(search).toBe("关键词");
  });
});

/* ── isOpen 开关 ──────────────────────────────────────────── */

describe("isOpen 开关", () => {
  it("setIsOpen 显式设置打开状态", () => {
    useLogStore.getState().setIsOpen(true);
    expect(useLogStore.getState().isOpen).toBe(true);
    useLogStore.getState().setIsOpen(false);
    expect(useLogStore.getState().isOpen).toBe(false);
  });

  it("toggleOpen 在关闭与打开之间往返切换", () => {
    useLogStore.getState().toggleOpen();
    expect(useLogStore.getState().isOpen).toBe(true);
    useLogStore.getState().toggleOpen();
    expect(useLogStore.getState().isOpen).toBe(false);
  });
});

/* ── serialize 参数序列化 ─────────────────────────────────── */

describe("serialize 参数序列化", () => {
  it("普通字符串原样保留并以空格连接", () => {
    expect(serialize(["hello", "world"])).toBe("hello world");
  });

  it("数字与布尔值转字符串", () => {
    expect(serialize([1, true, 2.5])).toBe("1 true 2.5");
  });

  it("null 与 undefined 输出字面量", () => {
    expect(serialize([null, undefined])).toBe("null undefined");
  });

  it("空参数数组输出空串", () => {
    expect(serialize([])).toBe("");
  });

  it("带 stack 的 Error 输出 name: message 换行堆栈", () => {
    const err = new Error("boom");
    const out = serialize([err]);
    expect(out.startsWith("Error: boom\n")).toBe(true);
    expect(out).toContain("at ");
  });

  it("无 stack 的 Error 只输出 name: message", () => {
    const err = new Error("no stack");
    err.stack = "";
    expect(serialize([err])).toBe("Error: no stack");
  });

  it("带 stack 字段的普通对象按错误样式序列化", () => {
    const fake = {
      name: "FakeError",
      message: "bad thing",
      stack: "FakeError: bad thing\n  at fake.ts:1:1",
    };
    expect(serialize([fake])).toBe("bad thing\nFakeError: bad thing\n  at fake.ts:1:1");
  });

  it("普通对象输出两空格缩进的 JSON", () => {
    expect(serialize([{ a: 1 }])).toBe('{\n  "a": 1\n}');
  });

  it("循环引用对象回退为空串而不抛异常", () => {
    const o: Record<string, unknown> = {};
    o["self"] = o;
    expect(serialize([o])).toBe("");
  });

  it("混合类型参数以空格连接", () => {
    expect(serialize(["code", 42, null])).toBe("code 42 null");
  });
});

/* ── isReactQueryLog ──────────────────────────────────────── */

describe("isReactQueryLog React Query 内部日志识别", () => {
  it("匹配 %c << query #N 形式", () => {
    expect(isReactQueryLog([`%c << query ${HASH}488 %cworkflowModel.list`, "color:red"])).toBe(
      true,
    );
  });

  it("匹配 >> 出站方向", () => {
    expect(isReactQueryLog([`%c >> query ${HASH}1`, "x"])).toBe(true);
  });

  it("参数不足两个时返回 false", () => {
    expect(isReactQueryLog([`%c << query ${HASH}1`])).toBe(false);
  });

  it("首参数不是字符串时返回 false", () => {
    expect(isReactQueryLog([42, "x"])).toBe(false);
  });

  it("普通业务日志返回 false", () => {
    expect(isReactQueryLog(["hello", "world"])).toBe(false);
  });

  it("不满足 query #N 模式的 %c 日志返回 false", () => {
    expect(isReactQueryLog(["%c styled output", "color:red"])).toBe(false);
  });

  it("匹配 mutation 方向（tRPC loggerLink 标准形态）", () => {
    expect(isReactQueryLog([`%c << mutation ${HASH}43 %cworkflow.update`, "color:red"])).toBe(true);
    expect(isReactQueryLog([`%c >> mutation ${HASH}7 %cfoo.bar`, "x"])).toBe(true);
  });

  it("匹配塌缩/重包装形态（React devtools 合并单串）", () => {
    expect(isReactQueryLog([`[[ << mutation ${HASH}43 ]workflow.update {}`])).toBe(true);
    expect(isReactQueryLog([`[ >> query ${HASH}2 ]workflow.list`])).toBe(true);
    expect(isReactQueryLog([`[<< mutation ${HASH}1 x`])).toBe(true);
  });

  it("不误吞含类似文案的普通业务日志", () => {
    expect(isReactQueryLog([`user typed >> mutation ${HASH}3 note`])).toBe(false);
    expect(isReactQueryLog(["business log about query result"])).toBe(false);
  });
});

/* ── isNextDevNoise ───────────────────────────────────────── */

describe("isNextDevNoise Next.js dev 提示识别", () => {
  it("识别 Fast Refresh 完成提示（不带样式参数）", () => {
    expect(isNextDevNoise(["[Fast Refresh] done in 7612ms"])).toBe(true);
    expect(isNextDevNoise(["[Fast refresh] finished in 1ms"])).toBe(true);
  });

  it("识别带 %c 样式参数的多参数形态", () => {
    expect(isNextDevNoise(["[Fast Refresh] done in 120ms", "color:555"])).toBe(true);
  });

  it("普通业务日志返回 false", () => {
    expect(isNextDevNoise(["完成加载，耗时 12ms"])).toBe(false);
    expect(isNextDevNoise(["refresh token 已更新"])).toBe(false);
    expect(isNextDevNoise([])).toBe(false);
  });
});

describe("isRoutineRpcTimingLog 常规 tRPC 调用计时识别（294）", () => {
  it("识别 [rpc]/[trpc] 命名空间的 info 计时行", () => {
    expect(isRoutineRpcTimingLog(['[rpc] setting.dbStudioStatus 155ms {"type":"query"}'])).toBe(
      true,
    );
    expect(isRoutineRpcTimingLog(["[trpc] generate.generate 25ms"])).toBe(true);
    expect(isRoutineRpcTimingLog(["rpc] setting.get 12ms"])).toBe(true);
  });

  it("业务日志与告警不误吞", () => {
    expect(isRoutineRpcTimingLog(["设置加载失败 未知错误"])).toBe(false);
    expect(isRoutineRpcTimingLog(["[task] 任务完成 abc"])).toBe(false);
    expect(isRoutineRpcTimingLog([])).toBe(false);
  });
});

describe("isRoutineRpcTimingLine 文件行侧过滤（294）", () => {
  it("app-runtime 常规 INFO 计时行返回 true（不进面板）", () => {
    expect(
      isRoutineRpcTimingLine(
        '[2026-09-15 10:20:30.123] [INFO] [rpc] setting.dbStudioStatus 155ms {"type":"query"}',
      ),
    ).toBe(true);
  });

  it("WARN 级别的慢查询行保留（返回 false）", () => {
    expect(
      isRoutineRpcTimingLine("[2026-09-15 10:20:30.123] [WARN] [trpc] generate.generate 1500ms"),
    ).toBe(false);
  });

  it("非 rpc 业务行保留", () => {
    expect(isRoutineRpcTimingLine("普通业务输出")).toBe(false);
  });
});

/* ── isPanelSelfPollingLine：面板自轮询行不进面板 ────────────────────────
 * 面板每 2s 轮询六路来源与 server-id，另有每 30s 一拍的 build-id；dev server 把请求原样打进 app 转录，
 * 下一轮又读回来，是自我反馈回路，不滤掉会以每轮数行无限累积（此前还把启动行从 2000 条缓冲里挤光）。
 * 业务请求不是回声，必须照常进面板。 */
describe("isPanelSelfPollingLine 面板自轮询行过滤", () => {
  it("只匹配面板自用端点的访问日志行", () => {
    expect(
      isPanelSelfPollingLine(
        "GET /api/logs/current?source=app&offset=5168432&bootId=dev-boot%3Ax 200 in 64ms (next.js: 36ms)",
      ),
    ).toBe(true);
    expect(isPanelSelfPollingLine("GET /api/logs/current 200 in 5ms")).toBe(true);
    expect(isPanelSelfPollingLine("GET /api/dev/server-id 200 in 3ms")).toBe(true);
    /* build-id 是端点族后来长出的第三个（代码更新检测，每 30s 一拍且切后台照打）。
     * 判据此前手抄了两个名字，它因此稳定漏滤 —— 集合改成从
     * `~/lib/log/panel-self-poll` 那份清单推之后，新增自用端点与过滤它是同一处
     * 改动（那次改动）。 */
    expect(isPanelSelfPollingLine("GET /api/dev/build-id 200 in 7ms")).toBe(true);
    /* 转录文件里的**原样形状**（行首一个空格 + 尾部的分段耗时）：
     * `log/current/nextjs/nextjs-panel-*.log` 里这样的一行有 472 条（一次约 5 小时的
     * dev 会话，每 30s 一拍），全部在改前稳定漏滤。 */
    expect(
      isPanelSelfPollingLine(
        " GET /api/dev/build-id 200 in 255ms (next.js: 135ms, proxy.ts: 19ms, application-code: 101ms)",
      ),
    ).toBe(true);
    /* 业务请求与面板之外的可观测端点不是回声 */
    expect(isPanelSelfPollingLine("GET /api/trpc/workflow.list 200 in 12ms")).toBe(false);
    expect(isPanelSelfPollingLine("POST /api/logs/app-runtime 204")).toBe(false);
    expect(isPanelSelfPollingLine("GET /api/logs/history?q=x 200")).toBe(false);
    /* 前缀相同但不是那条端点：`currentX` 不是 `/api/logs/current` 的查询形态，
     * 集合写宽会把真日志滤没 —— 那比多几行回声坏得多。 */
    expect(isPanelSelfPollingLine("GET /api/logs/currentX 200")).toBe(false);
  });

  it("parseFileLogs 丢弃裸形态与带时间戳前缀形态的自轮询行", () => {
    const entries = parseFileLogs(
      [
        "GET /api/logs/current?source=app&offset=1 200 in 12ms",
        "[10:22:24] [INFO ] GET /api/logs/current?source=dev 200 in 9ms",
        "GET /api/dev/server-id 200 in 3ms",
        "GET /api/dev/build-id 200 in 24ms",
        "[10:22:25] [INFO ] GET /api/dev/build-id 200 in 22ms",
        "业务日志照常保留",
      ].join("\n"),
      new Date(2026, 8, 13),
      "app",
    );
    expect(entries.map((e) => e.message)).toEqual(["业务日志照常保留"]);
  });
});

/* ── 启动会话标记：三份副本必须折叠成一条 ───────────────────── */

describe("壳写的启动会话标记在面板里的形态（那次改动）", () => {
  /** 壳写下的那一行（Rust `session_start_marker` 的原样输出，含时刻前缀）。 */
  const MARKER_LINE =
    "[2026-10-02 12:00:00.000] [INFO] === 启动会话开始（本次双击启动的会话边界；" +
    "壳已接手、即将拉起编排器；本行之后的内容都属于本次启动，面板据此裁掉历史日志；" +
    "shell_pid: 51972）";

  it("标记解析成一条 info 条目，后面紧跟的启动报告不被吞掉", () => {
    // 用户原话：「启动器日志中有很多 `=== 启动会话开始（shell_pid: …）`，只能看到
    // 启动了会话，启动会话是做什么的没有体现出来」。两件事都要成立：这一行自己
    // 说得清（Rust 侧的判据在 `shell_launch.rs` 的同名单测里），且**不是最后一条**
    // ——紧跟其后的启动报告才是「接下来会怎样」的那段现场。
    const entries = parseFileLogs(
      [
        MARKER_LINE,
        "[2026-10-02 12:00:00.100] [INFO] === 启动报告：壳已接手（双击 app.exe） ===",
        String.raw`[2026-10-02 12:00:00.200] [INFO]   项目根: F:\AI\Other\comfy-app-t3`,
      ].join("\n"),
      undefined,
      "shell-launch",
    );
    expect(entries).toHaveLength(3);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toContain("会话边界");
    expect(entries[0]?.message).toContain("编排器");
  });

  it("同一行落在三份文件里（壳侧编排 / 壳日志 / 启动器）折叠成一条", () => {
    // 壳把同一个标记写进 shell-launch.log / shell.log / dev-launcher-stderr.log。
    // 面板把三路合进同一条时间线，去重键是「时刻 + 级别 + 正文」——三份各自盖
    // 一个「此刻」就会被读成三条，用户看到的就是「这条标记有很多条」（那次改动）。
    // 判据的写法侧那一半（三份共用一个 `stamped`）在 `shell_launch.rs` 的单测里。
    /* SAFETY: 类型断言已复核 */
    const perSource = (["shell-launch", "shell", "launcher"] as const).map((origin) =>
      parseFileLogs(`${MARKER_LINE}\n`, undefined, origin),
    );
    expect(perSource.every((e) => e.length === 1)).toBe(true);
    const merged = dedupeByIdentity(perSource.flat());
    expect(merged).toHaveLength(1);
    expect(merged[0]?.message).toContain("启动会话开始");
  });
});

/* ── parseFileLogs ────────────────────────────────────────── */
