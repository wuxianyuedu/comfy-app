// @vitest-environment jsdom
// 「应用服务为什么断了」在 controller 层的取数契约（ISSUE #1692）。
// 锁三件事：① 只在服务成功应答后才读记录（探活走刚死服务的 HTTP）；
// ② 每个 bootId 只读一次（2s 轮询，不设闸等于每拍打一次端点）；
// ③ 只认「说的是上一次运行」的记录（runId 与当前进程相同的不显示）。
// 判据本身在 `~/lib/shell/app-service-exit` 单测，这里只验取数时机与去重。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import {
  DEV_SERVER_PROBE_MS,
  OFFLINE_CONFIRM_FAILURES,
  PROBE_TIMEOUT_MS,
  probeGapMs,
  useDevServerLiveness,
} from "./use-dev-server-liveness";

import type * as ShellClient from "~/lib/shell/desktop-shell-client";

/* 壳侧进程外信号（ISSUE #4146）的桩：默认 null（= 没有这条通道，退回纯 HTTP 判据），
 * 双信号那组用例按需改写 answer。只替换这一个导出，其余走真实实现——
 * `readAppServiceExitRecord` 在 jsdom（非壳）里本就回 null。 */
const shellLiveness = vi.hoisted(() => ({
  answer: null as boolean | null,
  calls: 0,
}));

vi.mock("~/lib/shell/desktop-shell-client", async (importOriginal) => {
  const actual = await importOriginal<typeof ShellClient>();
  return {
    ...actual,
    readAppServiceProcessAlive: vi.fn(() => {
      shellLiveness.calls += 1;
      return Promise.resolve(shellLiveness.answer);
    }),
  };
});

const EXIT_RECORD = {
  at: "2026-10-10T10:00:00.000Z",
  kind: "dev-server",
  code: 137,
  signal: null,
  reason: "Next.js dev server 提前退出（exit=137）",
  port: 3100,
  runId: "run-old",
};

/** 取请求 URL（输入可能是字符串 / URL / Request 三种形态）。 */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/** 造一条 fetch 实现：按 URL 分派，并记录每个端点被打了几次。 */
function stubFetch({
  bootId = "dev-boot:new",
  runId = "a1b2c3",
  currentRunId = "run-new",
  record = EXIT_RECORD,
  checkout = {
    checkoutRoot: "/repo/comfy-app-t3-branch1",
    checkoutName: "comfy-app-t3-branch1",
  },
}: {
  bootId?: string;
  /** 探活应答里的检出身份；`null` = standalone 分发（字段为 null）。 */
  checkout?: { checkoutName: string | null; checkoutRoot: string | null } | null;
  currentRunId?: string | null;
  record?: unknown;
  runId?: string | null;
} = {}) {
  const calls = { serverId: 0, lastExit: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/dev/server-id")) {
        calls.serverId += 1;
        const identity = checkout ?? { checkoutRoot: null, checkoutName: null };
        return new Response(JSON.stringify({ bootId, runId, ...identity }), { status: 200 });
      }
      if (url.includes("/api/dev/last-exit")) {
        calls.lastExit += 1;
        return new Response(JSON.stringify({ record, currentRunId }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useDevServerLiveness：上一次结束的原因", () => {
  it("探通之后才去读记录，并把原因折叠成可渲染的通知", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.everOnline).toBe(true);
    await expect.poll(() => result.current.lastExit).not.toBeNull();

    // 读的是「上一次」那份（runId 与当前不同）。
    expect(calls.lastExit).toBeGreaterThan(0);
    expect(result.current.lastExit?.why).toContain("自身退出");
    // 技术摘要与动作都带上了：只说「为什么」不够，用户还要知道做什么。
    expect(result.current.lastExit?.detail).toContain("137");
    expect(result.current.lastExit?.action.length).toBeGreaterThan(0);
    expect(result.current.lastExitAt).toBe(Date.parse(EXIT_RECORD.at));
  });

  it("同一个 bootId 只读一次（轮询 2s 一拍，没有这道闸就是每拍都打一次端点）", async () => {
    /* 真推进轮询：`useInterval` 是 2s 一拍的真实定时器，不推进就只测到「首探读了
     * 一次」——那道去重闸根本不会被碰到（本用例第一版就是这样，恒绿但测不到东西，
     * 把 `if` 改成 `if (true)` 也不红）。这里用假定时器把时间推过好几拍。 */
    vi.useFakeTimers();
    try {
      const calls = stubFetch();
      renderHook(() => useDevServerLiveness());
      /* 首探（immediate） + 若干拍：每拍都要 flush 微任务让 fetch 的 promise 落定。 */
      await vi.advanceTimersByTimeAsync(2000 * 4 + 100);

      // 探活跑了很多拍（证明「多拍」这件事真的发生了）。
      expect(calls.serverId).toBeGreaterThan(1);
      // 而记录只读了一次。
      expect(calls.lastExit).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("记录说的就是当前这份进程（runId 相同）→ 不显示（描写的不是过去那一次）", async () => {
    const calls = stubFetch({
      record: { ...EXIT_RECORD, runId: "run-new" },
      currentRunId: "run-new",
    });
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.everOnline).toBe(true);
    /* 等「取过那一轮」这个**事实**成立，而不是等一段时间：读取没发生就不该断言
     * 结果（§11.14 —— 赌时间会在条件早已成立时空等、条件永不成立时只留一句超时）。 */
    await expect.poll(() => calls.lastExit).toBe(1);
    expect(result.current.lastExit).toBeNull();
  });

  it("端点没有记录（record: null）→ lastExit 保持 null，不编一个原因", async () => {
    const calls = stubFetch({ record: null });
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.everOnline).toBe(true);
    await expect.poll(() => calls.lastExit).toBe(1);
    expect(result.current.lastExit).toBeNull();
  });

  it("记录坏掉（半个对象）→ 同样按「没有原因可讲」处理，不炸", async () => {
    const calls = stubFetch({ record: { at: "t" } });
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.everOnline).toBe(true);
    await expect.poll(() => calls.lastExit).toBe(1);
    expect(result.current.lastExit).toBeNull();
  });

  it("端点挂了不影响探活本身（探测那一格仍照常工作）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          return new Response(JSON.stringify({ bootId: "b1" }), {
            status: 200,
          });
        }
        throw new Error("boom");
      }),
    );
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.probeOk).toBe(true);
    expect(result.current.lastExit).toBeNull();
  });
});

describe("useDevServerLiveness：当前是哪一次启动（runId）", () => {
  /* 消息中心按 runId 把历史消息分成「每一次启动」一组（手验反馈：多次启动的
   * 记录混在了一起）。runId 与 bootId 在**同一次探测**里回来，理由是两条都只在
   * 服务应答时才拿得到——拆成两次请求就会在「刚恢复」那一刻还拿着旧值。 */

  it("探测成功即带上 runId（与 bootId 同批落，恢复边沿那刻拿到的已是新一次）", async () => {
    stubFetch({ runId: "a1b2c3" });
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.currentRunId).toBe("a1b2c3");
    /* 与连通性同一拍：不会出现「状态已 online、runId 还是 null」的中间态。 */
    expect(result.current.probeOk).toBe(true);
  });

  it("服务不在时**留住**上一次的 runId（断开那条要盖「正在死的这次启动」的戳）", async () => {
    let serverOk = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          if (!serverOk) {
            throw new Error("probe timeout");
          }
          return new Response(JSON.stringify({ bootId: "b1", runId: "a1b2c3" }), { status: 200 });
        }
        return new Response(JSON.stringify({ record: null, currentRunId: "a1b2c3" }), {
          status: 200,
        });
      }),
    );
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.currentRunId).toBe("a1b2c3");

    serverOk = false;
    await expect.poll(() => result.current.probeOk).toBe(false);
    /* 清成 null 就等于「这次断开不知道属于哪一次启动」——消息会掉进
     * 「未标记启动」那一组，而它明明属于正在死的那一次。 */
    expect(result.current.currentRunId).toBe("a1b2c3");
  });

  it("端点没带 runId（纯手工 pnpm dev，没走 launcher）→ null，不编一个值", async () => {
    stubFetch({ runId: null });
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.probeOk).toBe(true);
    expect(result.current.currentRunId).toBeNull();
  });
});

describe("useDevServerLiveness：这个窗口跑的是哪个检出（ISSUE #5683）", () => {
  /* 同时开多个实例时，界面上没有任何一处说得清「这个窗口是哪份代码」。身份与
   * bootId / runId 同一条应答回来 —— 它是同一个进程级事实，不另开请求。 */
  it("探测成功即带上检出身份（目录名 + 完整路径）", async () => {
    stubFetch({
      checkout: {
        checkoutRoot: String.raw`G:\ComfyAPP\comfy-app-t3-branch1`,
        checkoutName: "comfy-app-t3-branch1",
      },
    });
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.probeOk).toBe(true);
    expect(result.current.checkout).toEqual({
      name: "comfy-app-t3-branch1",
      root: String.raw`G:\ComfyAPP\comfy-app-t3-branch1`,
    });
  });

  it("standalone 分发（端点回 null）→ null，界面整格不画", async () => {
    stubFetch({ checkout: null });
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.probeOk).toBe(true);
    expect(result.current.checkout).toBeNull();
  });

  it("字段残缺（只有路径没有名字 / 空串）→ null，不当成身份用", async () => {
    stubFetch({ checkout: { checkoutRoot: String.raw`G:\x`, checkoutName: "" } });
    const { result } = renderHook(() => useDevServerLiveness());

    await expect.poll(() => result.current.probeOk).toBe(true);
    expect(result.current.checkout).toBeNull();
  });

  it("服务断开时**留住**上一次的身份（那一格不该因为抖一下就消失）", async () => {
    let serverOk = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          if (!serverOk) {
            throw new Error("probe timeout");
          }
          return new Response(
            JSON.stringify({
              bootId: "b1",
              runId: "a1b2c3",
              checkoutRoot: String.raw`G:\repo\checkout-a`,
              checkoutName: "checkout-a",
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ record: null, currentRunId: "run-new" }), {
          status: 200,
        });
      }),
    );
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.checkout?.name).toBe("checkout-a");

    serverOk = false;
    await expect.poll(() => result.current.probeOk).toBe(false);
    expect(result.current.checkout?.name).toBe("checkout-a");
  });
});

describe("useDevServerLiveness：单拍抖动不算断开", () => {
  /* 手验现场：应用刚起、Turbopack 在按需编译某条路由，探活那一拍超过 2.5s
   * 超时。旧判据把「这一拍没应答」直接当成断开，于是界面在服务好好的情况
   * 下翻成「应用服务已断开」，消息中心写下「断开 + 已恢复」两条，而那两秒里
   * 服务一直在应答（截图里就是断开 15:00:28 / 恢复 15:00:31）。 */
  it("失败一拍仍可达，连续失败到门槛才算断开，重新探通即归零", async () => {
    let serverOk = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          if (!serverOk) {
            throw new Error("probe timeout");
          }
          return new Response(JSON.stringify({ bootId: "b1" }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ record: null, currentRunId: "run-new" }), {
          status: 200,
        });
      }),
    );
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useDevServerLiveness());
      /* act 包住推进：探测的 promise 链落在定时器推进之外，不包住的话
       * setState 不会在这一步落定（断言读到的是首帧的 false）。 */
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.everOnline).toBe(true);
      expect(result.current.probeOk).toBe(true);

      serverOk = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.probeOk).toBe(false);
      expect(result.current.consecutiveFailures).toBe(1);
      expect(result.current.reachable).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.consecutiveFailures).toBe(OFFLINE_CONFIRM_FAILURES);
      expect(result.current.reachable).toBe(false);

      serverOk = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.reachable).toBe(true);
      expect(result.current.consecutiveFailures).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useDevServerLiveness：单拍探活超时（ISSUE #4140）", () => {
  /* 现场：ComfyUI 同进程启动的 70s 重载窗口里，2.5s 单拍超时连续两拍失守
   * （≈4.5s 无应答），把好好的服务翻成「已断开」。进程真死是立即拒连、不走
   * 超时，所以放宽超时只放慢「活着一时答不上」那一档的判出，真实断开不变慢。 */
  it("单拍超时是 5s：重载窗口的慢应答（≤5s）不再计为探测失败", () => {
    expect(PROBE_TIMEOUT_MS).toBe(5000);
  });
});

describe("useDevServerLiveness：双信号——失败时问壳进程还在吗（ISSUE #4146）", () => {
  /** 探活一直失败的桩：server-id 抛错（超时形态），其余端点照常应答。 */
  function stubFailingProbe() {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          throw new Error("probe timeout");
        }
        return new Response(JSON.stringify({ record: null, currentRunId: null }), {
          status: 200,
        });
      }),
    );
  }

  beforeEach(() => {
    shellLiveness.answer = null;
    shellLiveness.calls = 0;
  });

  it("探活失败时问壳，答案供成 processAlive（true = 进程还在）", async () => {
    stubFailingProbe();
    shellLiveness.answer = true;
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.processAlive).toBe(true);
    expect(shellLiveness.calls).toBeGreaterThan(0);
  });

  it("壳说进程没了 → processAlive=false（真断开那一档）", async () => {
    stubFailingProbe();
    shellLiveness.answer = false;
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.processAlive).toBe(false);
  });

  it("壳也拿不到（null）→ processAlive 保持 null：判据退回纯 HTTP 行为", async () => {
    stubFailingProbe();
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => shellLiveness.calls).toBeGreaterThan(0);
    expect(result.current.processAlive).toBeNull();
  });

  it("探通即清回 null：旧答案不在下一轮判断里冒充现在的事实", async () => {
    let serverOk = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          if (!serverOk) {
            throw new Error("probe timeout");
          }
          return new Response(JSON.stringify({ bootId: "b1" }), { status: 200 });
        }
        return new Response(JSON.stringify({ record: null, currentRunId: null }), {
          status: 200,
        });
      }),
    );
    shellLiveness.answer = true;
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useDevServerLiveness());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.processAlive).toBe(true);
      serverOk = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(result.current.probeOk).toBe(true);
      expect(result.current.processAlive).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useDevServerLiveness：探活端点 404（陈旧路由表）", () => {
  /* 现场（ISSUE #1918）：Turbopack 会话级路由失效，页面本身还在被同一个进程
   * 正常渲染，而 `/api/dev/server-id` 返回 404。旧实现把任何非 2xx 都并进
   * 「不可达」，于是 `everOnline` 永远为假、状态栏**永久**停在「应用服务连接
   * 中」—— 用户眼前摆着一个能打开的页面，读到一句「正在连接」。 */
  function stubNotFound() {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          return new Response("{}", { status: 404 });
        }
        return new Response(JSON.stringify({ record: null, currentRunId: null }), { status: 200 });
      }),
    );
  }

  it("404 与「没应答」分得开：routeTableStale 为真而 probeOk 仍为假", async () => {
    stubNotFound();
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.routeTableStale).toBe(true);
    /* 仍然不冒充在线：拿 404 当「探通」会把断开/恢复的边沿一起喂错。 */
    expect(result.current.probeOk).toBe(false);
    expect(result.current.everOnline).toBe(false);
  });

  it("恢复应答后 routeTableStale 归零（它不是一次性的事实，是每拍的状态）", async () => {
    let notFound = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          return notFound
            ? new Response("{}", { status: 404 })
            : new Response(JSON.stringify({ bootId: "b1" }), { status: 200 });
        }
        return new Response(JSON.stringify({ record: null, currentRunId: null }), { status: 200 });
      }),
    );
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.routeTableStale).toBe(true);
    notFound = false;
    await expect.poll(() => result.current.routeTableStale).toBe(false);
    expect(result.current.probeOk).toBe(true);
  });

  it("网络层失败不设 routeTableStale（没拿到应答就谈不上「答的是 404」）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (urlOf(input).includes("/api/dev/server-id")) {
          throw new Error("ECONNREFUSED");
        }
        return new Response(JSON.stringify({ record: null, currentRunId: null }), { status: 200 });
      }),
    );
    const { result } = renderHook(() => useDevServerLiveness());
    await expect.poll(() => result.current.consecutiveFailures).toBeGreaterThan(0);
    expect(result.current.routeTableStale).toBe(false);
  });
});

describe("probeGapMs：这一拍之前没人在探测的那一段", () => {
  /* 这一格的用途（见 `DevServerLiveness.unprobedMs`）：探活会因窗口失焦 / 页面
   * 进后台而**暂停**，停表期间墙钟照走，于是「断开持续了多久」里混着一段没人
   * 问过服务的时间。`unprobedMs` 就不让那段时长冒充「服务真的死了这么久」。 */

  it("连拍（间隔正好是一拍）算 0：那一拍本来就该走完，不算停表", () => {
    expect(probeGapMs(1000, 1000 + DEV_SERVER_PROBE_MS)).toBe(0);
    /* 定时器略早 / 略晚落都在正常范围里，不能算出「负数停表」。 */
    expect(probeGapMs(1000, 1000 + DEV_SERVER_PROBE_MS - 50)).toBe(0);
  });

  it("首拍（没有上一拍）算 0，不编一段停表", () => {
    expect(probeGapMs(null, 5000)).toBe(0);
  });

  it("停表 = 实际间隔扣掉本该走的那一拍（失焦两分钟就很明显）", () => {
    expect(probeGapMs(1000, 1000 + 120_000)).toBe(120_000 - DEV_SERVER_PROBE_MS);
  });

  it("时钟回拨不产生负值", () => {
    expect(probeGapMs(10_000, 5000)).toBe(0);
  });
});

describe("useDevServerLiveness：停表那一段供成事实（A 的可信度注脚）", () => {
  /* 停表机制在共享轮询内核（`~/lib/poll-timer`）：页面进后台**暂停**探活、回前台
   * **立即补跑**一次。本 hook 不碰那套判据，只把「这一段没人问过服务」算出来供出去。 */

  /** 在 jsdom 里把页面翻成「进后台 / 回前台」，触发内核那套 `visibilitychange`。
   *  用完在 `afterEach` 里还原 —— 下一用例必须看到初始的 visible。 */
  function setVisibility(state: "visible" | "hidden"): void {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }

  afterEach(() => {
    /* 去掉这一份自有属性，露出 jsdom 原型上的原始 getter（恢复 visible）。 */
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("进后台暂停、回前台补跑，并把停表那一段算成 unprobedMs（不是 0）", async () => {
    const calls = stubFetch();
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useDevServerLiveness());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      const beforeHide = calls.serverId;
      expect(beforeHide).toBeGreaterThan(0);
      /* 连拍之间没有停表。 */
      expect(result.current.unprobedMs).toBeLessThan(DEV_SERVER_PROBE_MS);

      /* 进后台两分钟：探活暂停，一拍都不发（否则就是「后台空转」）。 */
      act(() => {
        setVisibility("hidden");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(calls.serverId).toBe(beforeHide);

      /* 回前台：立即补跑一次，并把这 120 秒里**没探测**的那一段算出来。 */
      await act(async () => {
        setVisibility("visible");
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(calls.serverId).toBe(beforeHide + 1);
      /* ≈120 秒减去本该走的那一拍（2 秒）。 */
      expect(result.current.unprobedMs).toBeGreaterThan(100_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
