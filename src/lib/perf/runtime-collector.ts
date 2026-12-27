"use client";
/**
 * 运行时性能采集器（#5195）：在真实使用中**自动**收集长任务 / LoAF（长动画帧）
 * / 慢交互 / 慢资源 / 堆占用，按批 POST 到 `/api/perf/collect` 落
 * `log/current/perf/runtime.jsonl`，供 `pnpm perf:report` 汇总成「哪里慢」，
 * 后续按读数排期优化（采集本身不改任何产品行为）。
 *
 * 为什么零新依赖、只用原生 PerformanceObserver：目标宿主是 Chromium（桌面壳
 * WebView2 / 开发浏览器），`long-animation-frame`（LoAF）原生就有，且**它
 * 本身就是归因信息**（script / style / layout / 渲染各占多少、涉及哪些脚本），
 * 比引入 web-vitals 之类再包一层更贴近本单「收集起来后续优化」的目的。规范
 * §2.11 的 react-scan 一次性探针口径不变（用完即弃、不进依赖）。
 *
 * 采集边界（与 §2.10.1「人工审计看不见持续跑的循环」同一条精神：数据要是真的，
 * 噪声要能辨认）：
 * - 只在 dev 默认开启；生产构建**默认关闭**，需要显式
 *   `NEXT_PUBLIC_PERF_COLLECT=1` 打开（桌面壳用户无感，不把遥测当默认行为）。
 * - 有界：内存里最多 400 条待发记录，单次 payload 截到 200 条；flush 间隔 30s，
 *   页面隐藏时补发一次。
 * - 永不抛错：任何采集 / 发送失败都只是少一条读数，不影响界面。
 */
import { isPlainRecord } from "~/lib/is-record";

export type PerfCollectMode = "full" | "off";

/** 是否启用采集（纯函数，便于单测）。默认 dev 开、生产关；生产可用环境变量打开。
 *  @param env 可用 `NODE_ENV` 与 `NEXT_PUBLIC_PERF_COLLECT` 覆盖（测试注入）。 */
export function resolvePerfCollectMode(env: {
  collectFlag?: string | undefined;
  nodeEnv?: string;
}): PerfCollectMode {
  const flag = (env.collectFlag ?? "").trim();
  if (flag === "1") {
    return "full";
  }
  if (flag === "0") {
    return "off";
  }
  return env.nodeEnv === "production" ? "off" : "full";
}

/** 一条采集记录（JSONL 的每行形状；服务端只追加、不解析业务含义）。 */
export type PerfRuntimeRecord =
  | {
      at: number;
      durationMs: number;
      kind: "longtask";
      view: string;
    }
  | {
      at: number;
      blockingMs: number;
      durationMs: number;
      kind: "loaf";
      scriptMs: number;
      sourceUrls: Array<string>;
      styleLayoutMs: number;
      view: string;
    }
  | {
      at: number;
      durationMs: number;
      kind: "slow-event";
      name: string;
      view: string;
    }
  | {
      at: number;
      durationMs: number;
      kind: "slow-resource";
      name: string;
      view: string;
    }
  | {
      at: number;
      durationMs: number;
      /** 交互分组键（INP 算法按「每次交互取最大事件时长」聚合；0 = 浏览器没给）。 */
      interactionId: number;
      kind: "interaction";
      name: string;
      view: string;
    }
  | {
      at: number;
      kind: "heap";
      totalMb: number;
      usedMb: number;
      view: string;
    };

/** 采集器运行期状态（模块级单例）。 */
type CollectorState = {
  queue: Array<PerfRuntimeRecord>;
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
};

const MAX_QUEUE = 400;
const MAX_PER_FLUSH = 200;
const FLUSH_MS = 30_000;

const state: CollectorState = { queue: [], started: false, timer: null };

/** 当前视图名（读 URL 最后一段；首页回落 home）。@returns {string} */
function currentView(): string {
  if (typeof window === "undefined") {
    return "ssr";
  }
  const parts = window.location.pathname.split("/").filter(Boolean);
  return parts.at(-1) ?? "home";
}

/** 记一条（有界；满了丢最旧的一条 —— 宁可丢旧读数也不给页面加负担）。 */
function push(record: PerfRuntimeRecord): void {
  state.queue.push(record);
  if (state.queue.length > MAX_QUEUE) {
    state.queue.splice(0, state.queue.length - MAX_QUEUE);
  }
  /* 队列过半就提前发一批（长交互密集的窗口里，等 30s 会丢最旧的读数）。 */
  if (state.queue.length >= MAX_QUEUE / 2) {
    flush();
  }
}

/** 发一批（`sendBeacon` 优先：页面隐藏时也要送达；失败静默）。 */
function flush(): void {
  if (state.queue.length === 0) {
    return;
  }
  const batch = state.queue.splice(0, MAX_PER_FLUSH);
  const payload = JSON.stringify({ records: batch });
  try {
    if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon("/api/perf/collect", blob)) {
        return;
      }
    }
    void fetch("/api/perf/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      /* 采集器的失败不算产品失败 */
    });
  } catch {
    /* catch-ignore: 与相邻 catch 同一忽略原因，不影响主流程 */
  }
}

/** LoAF 条目在 TS 标准库里还没有类型：按用到的最小面声明。 */
type LoAFEntry = PerformanceEntry & {
  blockingDuration?: number;
  renderStart?: number;
  scripts?: Array<{ duration?: number; sourceURL?: string }>;
  styleAndLayoutStart?: number;
};

/** 启动采集（模块级只起一次；浏览器外 / 未启用时静默跳过）。 */
export function startPerfCollector(): void {
  if (state.started || typeof window === "undefined") {
    return;
  }
  const mode = resolvePerfCollectMode({
    nodeEnv: process.env.NODE_ENV,
    collectFlag: process.env["NEXT_PUBLIC_PERF_COLLECT"],
  });
  if (mode === "off") {
    return;
  }
  state.started = true;

  /** 统一包一层：任何一种 observer 在该环境不支持都只是少一类读数。 */
  const observe = (
    type: string,
    handler: (entries: PerformanceEntryList) => void,
    options: Record<string, unknown> = {},
  ): void => {
    try {
      const observer = new PerformanceObserver((list) => {
        handler(list.getEntries());
      });
      observer.observe({ type, buffered: false, ...options });
    } catch {
      /* catch-ignore: 不支持的事件类型，跳过不参与统计 */
    }
  };

  observe("longtask", (entries) => {
    for (const entry of entries) {
      push({
        kind: "longtask",
        at: Math.round(entry.startTime),
        durationMs: Math.round(entry.duration),
        view: currentView(),
      });
    }
  });

  observe("long-animation-frame", (entries) => {
    for (const raw of entries) {
      const entry = raw as LoAFEntry;
      const styleLayoutMs = Math.max(
        0,
        (entry.renderStart ?? 0) > 0
          ? entry.duration - ((entry.renderStart ?? 0) - entry.startTime)
          : 0,
      );
      const scriptMs = (entry.scripts ?? []).reduce(
        (sum, script) => sum + (script.duration ?? 0),
        0,
      );
      const sourceUrls = [
        ...new Set(
          (entry.scripts ?? [])
            .map((script) => (script.sourceURL ?? "").split("?")[0] ?? "")
            .filter((url) => url !== ""),
        ),
      ].slice(0, 8);
      push({
        kind: "loaf",
        at: Math.round(entry.startTime),
        durationMs: Math.round(entry.duration),
        blockingMs: Math.round(entry.blockingDuration ?? 0),
        styleLayoutMs: Math.round(styleLayoutMs),
        scriptMs: Math.round(scriptMs),
        sourceUrls,
        view: currentView(),
      });
    }
  });

  observe(
    "event",
    (entries) => {
      for (const entry of entries) {
        /* interactionId 是非标字段（Chromium 有、TS 标准库无）：按结构读，
         * 不走类型断言（no-unsafe-type-assertion 会给窄化徽标）。 */
        const interactionId =
          isPlainRecord(entry) && typeof entry["interactionId"] === "number"
            ? entry["interactionId"]
            : 0;
        /* >100ms 才进「慢交互」表（人读的排行）；16ms 起记录**全部**交互作为
         * INP 的原料（INP = 每次交互取最大事件时长后的 P98，见 perf-report）。 */
        if (entry.duration >= 100) {
          push({
            at: Math.round(entry.startTime),
            durationMs: Math.round(entry.duration),
            interactionId,
            kind: "interaction",
            name: entry.name,
            view: currentView(),
          });
          continue;
        }
        if (entry.duration >= 16) {
          push({
            at: Math.round(entry.startTime),
            durationMs: Math.round(entry.duration),
            interactionId,
            kind: "interaction",
            name: entry.name,
            view: currentView(),
          });
        }
      }
    },
    { durationThreshold: 16 },
  );

  observe("resource", (entries) => {
    for (const entry of entries) {
      if (entry.duration < 500) {
        continue;
      }
      push({
        kind: "slow-resource",
        at: Math.round(entry.startTime),
        name: (entry.name.split("?")[0] ?? entry.name).slice(0, 200),
        durationMs: Math.round(entry.duration),
        view: currentView(),
      });
    }
  });

  state.timer = setInterval(() => {
    /* 堆读数：Chromium 上 performance.memory 非标但可用；拿不到就跳过。 */
    try {
      const memory = (
        performance as Performance & {
          memory?: { totalJSHeapSize: number; usedJSHeapSize: number };
        }
      ).memory;
      if (memory) {
        push({
          kind: "heap",
          at: Math.round(performance.now()),
          usedMb: Math.round(memory.usedJSHeapSize / 1_048_576),
          totalMb: Math.round(memory.totalJSHeapSize / 1_048_576),
          view: currentView(),
        });
      }
    } catch {
      /* catch-ignore: 该条目不可用，跳过并继续处理其余条目 */
    }
    flush();
  }, FLUSH_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flush();
    }
  });
}
