"use client";
/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */

/* oxlint-disable no-console -- LogProvider 是 console 拦截器本体：读取原始 console 方法并替换为日志转发 */

import React, { useCallback, useEffect, useRef } from "react";

import { useInterval } from "~/components/ui/use-interval";
import { useHotkey } from "~/components/ui/use-hotkey";
import { beginStaleRun } from "~/lib/stale-run";
import { isRecord } from "~/lib/is-record";
import { fetchFileLogSlice } from "~/lib/log/log-file-client";
import { clampLogTime } from "~/lib/log/log-session-scope";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";

import {
  type LogLevel,
  type LogStoreState,
  captureLocation,
  isNextDevNoise,
  isNoisyFrameworkLog,
  isReactQueryLog,
  isRoutineRpcTimingLog,
  parseFileLogs,
  serialize,
  useLogStore,
} from "./log-store";
import { drainPendingConsoleEntries, queueConsoleEntry } from "./console-relay";

export type { LogEntry, LogFilter, LogLevel, LogOriginFilter } from "./log-store";

/**
 * 订阅日志 store 的指定字段（规范 07 §7.4：组件只订阅自己需要的字段，
 * 避免高频日志更新导致所有消费组件 re-render）。
 */
export function useLogPanel<T>(selector: (state: LogStoreState) => T): T {
  return useLogStore(selector);
}

/* ── 全局未捕获错误进面板（规范 07：操作出问题在日志里要能看到）──────────
 * window.onerror / unhandledrejection 此前没有任何钩子：页面级异常（如设置页 tRPC 拿到 HTML 报
 * "Unexpected token '<'"）只出现在 devtools，用户反馈时面板一片空白。这里统一捕获进面板
 * （source: "system"），与 console 拦截、Tauri 事件并列；监听器只调 addEntry，自身零副作用。 */

/** unknown 抛值 → 可读文本（Error 带堆栈；对象取 message；其余 JSON/String 兜底）。 */
export function describeGlobalError(reason: unknown): string {
  if (reason instanceof Error) {
    return `${reason.name}: ${reason.message}\n${reason.stack ?? ""}`;
  }
  if (typeof reason === "string") {
    return reason;
  }
  if (isRecord(reason) && "message" in reason && typeof reason["message"] === "string") {
    return reason["message"];
  }
  try {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return JSON.stringify(reason, null, 2) ?? String(reason);
  } catch {
    return String(reason);
  }
}

/** unhandledrejection 的 reason → 可读文本；字符串场景补一句说明（纯 reject("x") 无堆栈可查）。 */
export function describeUnhandledRejection(reason: unknown): string {
  if (typeof reason === "string") {
    return `${reason}（未提供错误对象，仅有此信息）`;
  }
  return describeGlobalError(reason);
}

/**
 * 面板轮询的日志来源与顺序。顺序即请求顺序，也决定同一批轮询的入库先后：`dev` / `launcher` 是启动链路（dev-launcher.log 及其 stderr）；`shell-launch` / `shell` 是壳侧启动链路（双击启动最早的现场只在这两份里）。
 * `app` 是应用服务自身输出（Next dev server 转录，首屏编译错误 / Turbopack FATAL / 未捕获的服务端异常，ISSUE #360）；`app-runtime` 是运行期业务操作。
 * 各行都带写入时刻，合并后由 `mergeTimeline` 按时刻排序，到达顺序不影响时间序（ISSUE #262）。 */
/* SAFETY: 类型断言已复核 */
const POLL_SOURCES = ["launcher", "shell-launch", "shell", "dev", "app", "app-runtime"] as const;
type PollSource = (typeof POLL_SOURCES)[number];

/** 轮询间隔：日志「实时感」与请求量的折中（对齐规范 07 §7.8 的增量轮询）。 */
const POLL_MS = 2000;
/** 面板关闭时的放宽间隔：无人看时间线，日志照进缓冲与计数徽标，间隔放宽到
 *  30s 把六路请求的后台空转压下来（E3：实测静置 12s 有 18 次 `/api/logs/current`）。
 *  不暂停：启动期日志与 console 中继仍要靠这一拍入库，暂停会让故障现场丢条目。 */
export const POLL_IDLE_MS = 30_000;

type FileLogSlice = NonNullable<Awaited<ReturnType<typeof fetchFileLogSlice>>>;

function applyBootIdChange(
  source: PollSource,
  data: FileLogSlice,
  refs: {
    bootIdRef: { current: string };
    offsetsRef: { current: Partial<Record<PollSource, number>> };
    setBootId: (bootId: string) => void;
  },
): void {
  let forceReread = false;
  if (typeof data.bootId === "string" && data.bootId !== "") {
    if (refs.bootIdRef.current !== "" && data.bootId !== refs.bootIdRef.current) {
      forceReread = true;
      for (const key of POLL_SOURCES) {
        refs.offsetsRef.current[key] = 0;
      }
    }
    refs.bootIdRef.current = data.bootId;
    refs.setBootId(data.bootId);
  }
  if (data.mismatch === true) {
    forceReread = true;
  }
  if (forceReread) {
    refs.offsetsRef.current[source] = 0;
  }
}

function useConsoleInterceptor(addEntry: LogStoreState["addEntry"]) {
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    /* SAFETY: 类型断言已复核 */
    const originals = {
      log: console.log,
      info: console.info,
      warn: console.warn,
      error: console.error,
      debug: console.debug,
    } as const;

    const makeLogger =
      (level: LogLevel) =>
      (...args: Array<unknown>) => {
        /* 已识别的框架噪声不写日志面板，输出级别降级为 debug。 */
        if (
          isReactQueryLog(args) ||
          isRoutineRpcTimingLog(args) ||
          isNoisyFrameworkLog(args) ||
          isNextDevNoise(args)
        ) {
          originals.debug(...args);
          return;
        }
        const original = originals[level];
        if (typeof original === "function") {
          original(...args);
        }
        const location = captureLocation();
        const message = serialize(args);
        /* 入库走「入队 → 轮询回调排空」，避免在渲染期写 store。 */
        queueConsoleEntry({
          level,
          message,
          source: "console",
          location,
          time: Date.now(),
        });
      };

    console.log = makeLogger("info");
    console.info = makeLogger("info");
    console.warn = makeLogger("warn");
    console.error = makeLogger("error");
    console.debug = makeLogger("debug");

    return () => {
      console.log = originals.log;
      console.info = originals.info;
      console.warn = originals.warn;
      console.error = originals.error;
      console.debug = originals.debug;
    };
  }, [addEntry]);
}

function useTauriLogListener(addEntry: LogStoreState["addEntry"]) {
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const guard = beginStaleRun();
    let unlisten: (() => void) | undefined;

    const setup = async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const off = await listen<{ level: string; message: string }>("log:emit", (event) => {
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
          const lv = event.payload?.level ?? "info";
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
          const message = event.payload?.message ?? "";
          if (!message) {
            return;
          }
          const level: LogLevel =
            lv === "error" ? "error" : lv === "warn" ? "warn" : lv === "debug" ? "debug" : "info";
          addEntry({ level, message, source: "tauri" });
        });
        guard.commit(() => {
          unlisten = off;
        });
      } catch (error) {
        /* catch-ignore: 浏览器非壳形态下监听不可用属正常，壳内失败已写入面板 */
        if (isDesktopShell()) {
          addEntry({
            level: "warn",
            message: `未能订阅壳日志（log:emit）：${String(error)}`,
            source: "system",
          });
        }
      }
    };

    void setup();
    return () => {
      guard.dispose();
      unlisten?.();
    };
  }, [addEntry]);
}

function useGlobalLogErrors(addEntry: LogStoreState["addEntry"]) {
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const onError = (event: ErrorEvent) => {
      const message = describeGlobalError(event.error ?? event.message);
      addEntry({ level: "error", message, source: "system" });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const message = describeUnhandledRejection(event.reason);
      addEntry({ level: "error", message, source: "system" });
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [addEntry]);
}

export const LogProvider = ({ children }: { children: React.ReactNode }) => {
  const addEntry = useLogStore((s) => s.addEntry);
  const appendFileLogs = useLogStore((s) => s.appendFileLogs);
  const toggleOpen = useLogStore((s) => s.toggleOpen);
  const isOpen = useLogStore((s) => s.isOpen);

  useConsoleInterceptor(addEntry);
  useTauriLogListener(addEntry);
  useGlobalLogErrors(addEntry);

  // ── 加载启动器日志文件：启动日志 + 持续的 dev-server 输出 ──
  // 增量读取靠服务端回传的字节游标（`data.size`）。此前把「本轮新增」错当游标，而服务端在文件超出
  // 首屏窗口时会把 offset 归零并要求重读整文件，于是每轮都在重读整段、重复行反复入库（ISSUE #262）。
  // 现在 `offset` 是「本段在文件里的起点」，游标只推进到 `size`，回退重读由 mergeTimeline 去重兜底。
  // 面板只显示本次运行：`dev` 每次覆盖重建、`app-runtime` 追加不轮转，服务端带回会话起点、按行时刻裁掉。
  const offsetsRef = useRef<Partial<Record<PollSource, number>>>({
    dev: 0,
    launcher: 0,
    app: 0,
    "app-runtime": 0,
  });
  const setSessionStart = useLogStore((s) => s.setSessionStart);
  const setBootId = useLogStore((s) => s.setBootId);
  /* 上一轮看到的服务端进程标识：带上它再问，服务端才能在「换个进程回答」时
   * 回报真实重启（见 /api/logs/current 的 bootId/mismatch）。 */
  const bootIdRef = useRef<string>("");
  /* 拉不到日志 = 应用服务本身不可达（接口 5xx / 网络层失败）。这不是「本次
   * 运行没有日志」，而是「面板的数据源断了」——必须说出来，否则用户看到空白
   * 面板会以为「日志里什么也没有」，正是 ISSUE #360 里最难排查的那种空白。
   * 只在**状态翻转**时写一条（不刷屏），恢复后再翻转回正常。 */
  const unreachableRef = useRef(false);
  /* 背压闸：上一轮六路来源还没跑完时跳过这一拍。理由见本轮拉取处的说明
   * （一轮六路并行的突发会占满浏览器的同源连接预算）。`false` = 空闲。 */
  const roundBusyRef = useRef(false);
  /* 卸载守卫：`useInterval` 卸载即停间隔，但**已发出的那次请求仍可能回来**
   * 并在组件消失后 `setState` —— 所以 `mountedRef` 保留（规范 16 §16.2.4.15）。 */
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const poll = useCallback(async () => {
    if (typeof window === "undefined") {
      return;
    }

    /* 排空 console 中继队列（ISSUE #4919）：入库只发生在轮询回调这类非渲染期，
     * 任何渲染期的 console.* 都不再能触发渲染期 setState。 */
    drainPendingConsoleEntries(addEntry);

    const pollSource = async (source: PollSource) => {
      try {
        const offset = offsetsRef.current[source] ?? 0;
        const data = await fetchFileLogSlice(source, offset, bootIdRef.current);
        if (!data || !mountedRef.current) {
          return;
        }

        /* 服务端进程换过了：重置全部游标，本轮从头读。 */
        applyBootIdChange(source, data, { bootIdRef, offsetsRef, setBootId });

        /* 裸文本行（读不到时间戳）按解析当时的时刻落板；钳到本地当前时刻，
         * 保证面板时间线不会被未来的时间戳顶穿。 */
        const entries = parseFileLogs(data.content).map((entry) => ({
          ...entry,
          time: clampLogTime(entry.time, Date.now()),
          origin: source,
        }));
        /* 时间线截断的判据要比首帧条目先就位，否则历史行会先落板再被清掉，
         * 用户能观察到一次闪现。 */
        if (typeof data.sessionStart === "number") {
          setSessionStart(data.sessionStart);
        }
        if (entries.length > 0) {
          appendFileLogs(entries);
        }
        /* 游标只能推进到服务端报告的文件末尾：`data.size` 是文件总字节数，
         * 下一轮从它之后继续读。`data.offset === 0`（服务端要求重读整文件）
         * 时同样落到 size，避免下一轮再从头读一遍。 */
        offsetsRef.current[source] = data.size;
        if (unreachableRef.current) {
          unreachableRef.current = false;
          addEntry({
            level: "info",
            message: `日志面板已恢复与「应用服务」的连接，继续接收 ${POLL_SOURCES.length} 路日志。`,
            source: "system",
          });
        }
      } catch {
        /* 网络层失败：应用服务不可达（还在编译 / 已退出 / 端口被别人占用）。
         * 只记一次，避免每 2s 轮询刷屏；恢复时上面再记一条。 */
        if (!unreachableRef.current) {
          unreachableRef.current = true;
          addEntry({
            level: "warn",
            message:
              "日志面板暂时读不到日志：应用服务（Next dev server）当前不可达。" +
              "常见原因：还在首屏编译、进程已退出、或端口被别的实例占用。" +
              "请先确认应用能正常打开；启动相关的日志见「启动器」来源与 log/current/launcher/。",
            source: "system",
          });
        }
      }
    };

    /* 六路来源**串行**拉取（此前 `Promise.all` 并行）。浏览器对同源 HTTP/1.1 只有 **6 条**连接预算，
     * 六路并行一轮就占满——叠加 server-id 探活、comfy 长轮询 / SSE、tRPC 与按需编译分块，网络栈当场
     * 报 `net::ERR_INSUFFICIENT_RESOURCES`（本机 3885 实测，连按需设置的 `import()` 都失败并触发整页刷新）。
     * 串行把「任何时刻至多 1 条在途日志请求」变成不变量，一轮耗时仍远小于 `POLL_MS`；单源 try/catch
     * 不中断整轮，`roundBusyRef` 另给背压闸（超间隔时跳过一拍，不再叠第二轮）。 */
    if (roundBusyRef.current) {
      return;
    }
    roundBusyRef.current = true;
    try {
      for (const source of POLL_SOURCES) {
        /* 卸载即停：剩下的来源不必再问（已发出的那一发由 pollSource 自查
         * `mountedRef`）。 */
        if (!mountedRef.current) {
          return;
        }
        await pollSource(source);
      }
    } finally {
      roundBusyRef.current = false;
    }
  }, [addEntry, appendFileLogs, setSessionStart, setBootId]);

  /* 每 `POLL_MS` 拉一次；挂载即先拉一次（`immediate`），切后台暂停
   * （规范 16 §16.2.4.15）。面板关闭时放宽到 `POLL_IDLE_MS`，减少无人观察时
   * 的后台往返；`ms` 变化会让 useInterval 重挂并按当前可见性立即补跑一次。 */
  useInterval(poll, { ms: isOpen ? POLL_MS : POLL_IDLE_MS });

  /* 键盘快捷键：⌘/Ctrl+Shift+L —— 收在 `useHotkey` 里（`mod` 同时覆盖 ⌘ 与
   * Ctrl，此前只判 `ctrlKey`，macOS 上按 ⌘ 没有任何反应）。 */
  useHotkey({ key: "l", mod: true, shift: true }, toggleOpen);

  return <>{children}</>;
};
