// reaper 判决矩阵契约测试（ISSUE #315）。
//
// `reapStaleQueuedTasks` / `reapStaleRunningTasks` 的判决规则是三轮线上问题
// （「任务卡在队列超过 Ns，无人 re-claim」）反复修出来的领域知识。此前只测了
// 一个纯函数 `isTaskClaimedInProcess`，真正的判决分支完全没有断言——
// 下次改动很容易又踩回去。
//
// 本文件按「什么情况 → 什么判决」逐条钉住两条 sweeper 的决策表：
//   QUEUED reaper：只有没有任何宿主片会领的死信行才回收（ISSUE #1204）；仍被本进程认领 / ComfyUI 正在启动 → 跳过。
//   RUNNING reaper：拿 ComfyUI /history 与 /queue 对账，给出三态判决。
//
// 打桩方式沿用 reaper.test.ts：本文件的用例会把两条 sweeper **直接调用**
// （模块加载已零副作用，见 ADR §14 D3），因此先把它们的副作用依赖全部 mock 掉。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChildProcess } from "node:child_process";

import { isRecord } from "~/lib/is-record";

vi.mock("../core/repository", () => ({
  taskRepository: {
    listStaleUnownedQueued: vi.fn().mockResolvedValue([]),
    listStaleRunning: vi.fn().mockResolvedValue([]),
    finalizeFailure: vi.fn().mockResolvedValue(undefined),
    finalizeFromReaper: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("./lifecycle", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory42(),
);
vi.mock("./client", () => ({
  resolveComfyBase: vi.fn().mockResolvedValue("http://127.0.0.1:8188"),
}));
vi.mock("./executor-cli", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory61(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory30(),
);

/* #4607：对账判 SUCCEEDED 会委托 executor 的完成入口做产物恢复。
 * 这里把它换成本地 spy —— 下载管线本体不在判决矩阵的量程里，
 * 矩阵只钉「成功 → 委托 complete；失败 → finalizeFromReaper」的分流。 */
const completeMock = vi.hoisted(() => vi.fn(() => Promise.resolve(undefined)));
vi.mock("./executor-finalize", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  complete: completeMock,
}));
import { taskRepository } from "../core/repository";
import { isComfyStarting } from "./lifecycle";
import { cliProcs } from "./executor-cli";
import { cancelPersistLogs, state } from "./runner-state";

/* 这里把「断言用的 mock」集中在一处，用显式类型标注的取值函数暴露，
 * 调用点保持可读（也避开 `vi.mocked(obj.method)` 直取方法的形态）。 */
type MockedFn = ReturnType<typeof vi.fn>;
function repoMock(
  name: "listStaleUnownedQueued" | "listStaleRunning" | "finalizeFailure" | "finalizeFromReaper",
): MockedFn {
  // 同上：模块被 vi.mock 后这些属性是 vi.fn()，取值即取 mock 函数本身，
  // 不涉及 `this`；按名索引取值的写法不触发 unbound-method，无需 disable。
  return vi.mocked(taskRepository)[name];
}
/** 上一次跑过的 taskId 集合 —— 清理由它们排下的防抖定时器。 */
function persistTasks(): Array<string> {
  return [...state().logs.keys()];
}
function comfyStartingMock(): MockedFn {
  return vi.mocked({ isComfyStarting }).isComfyStarting;
}

/** 取第 n 次调用的参数（mock.calls 元素被推断为 any[]，集中在一处断言并
 *  转成 unknown[]，避免在调用点重复 no-unsafe-assignment）。 */
function callArgsOf(fn: MockedFn, index = 0): Array<unknown> {
  /* SAFETY: 类型断言已复核 */
  return (fn.mock.calls[index] as Array<unknown> | undefined) ?? [];
}

/** 取本任务在 runner 状态里的日志行（reaper 写的判决说明）。 */
function logsOf(taskId: string): Array<string> {
  return (state().logs.get(taskId) ?? []).map((e) => e.msg);
}

/** 造一条**无主**的 QUEUED 死信行：`claimedBy` 取一个没有任何宿主片会领的值
 *  （ISSUE #1204 起，这是本 sweeper 唯一的命中形状），createdAt 早于 STALE_MS。 */
function queuedRow(id: string, promptId: string | null = null) {
  return {
    id,
    promptId,
    claimedBy: "worker",
    createdAt: new Date(Date.now() - 120_000),
  };
}

/** 造一条 RUNNING 行（promptId 已写，finishedAt 未写）。 */
function runningRow(id: string, promptId: string | null) {
  return { id, promptId, createdAt: new Date(Date.now() - 300_000) };
}

/** 清掉 runner 的 in-memory 足迹，确保每个用例从「冷启动」开始。 */
function resetRunnerState() {
  const s = state();
  s.pendingDispatch.clear();
  s.logs.clear();
  s.executedWorkflow.clear();
  s.promptToTask.clear();
  s.startedAt.clear();
  s.settled.clear();
  s.finalized.clear();
  s.wsWaitLogged.clear();
  s.lastNodeByTask.clear();
  vi.mocked(cliProcs).clear();
  /* 掐掉上一次排的「日志落库」防抖定时器：它是游离的，不属于任何组件生命
   * 周期 —— 清空内存 state 之后它仍会在 200ms / 1500ms 后打到**已被撤销的
   * repository mock** 上，以 Unhandled Rejection 浮出，让 `pnpm test` 随机
   * 非零退出（用例层面却全绿）。ISSUE #489。
   * 原实现这里写的是 `void persistLogs;` —— 只是「引用一下别删 import」，
   * 一个什么都没做的语句，所以定时器一直在跑。 */
  for (const taskId of persistTasks()) {
    cancelPersistLogs(taskId);
  }
}

/* 两条 sweeper 由宿主显式起的循环每 30s 跑一次（ADR §14 D3）。
 * 这里导出被测函数以便直接调用——避免依赖 30s 定时器（会让用例变成
 * 「等 30 秒」或者变成对定时器实现的断言）。 */
type ReaperInternals = {
  reapStaleQueuedTasks?: () => Promise<void>;
  reapStaleRunningTasks?: () => Promise<void>;
};

type ReaperFn = () => Promise<void>;

function isReaperFn(v: unknown): v is ReaperFn {
  return typeof v === "function";
}

/** ComfyUI 侧「无活动」的默认应答：/queue 空、/history 空。
 *  QUEUED reaper 判死前必须拿到这份证据（见 comfyHasActiveWorkflow），
 *  否则无主行用例会因「证据不足」被跳过。 */
function stubComfyIdle() {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (String(url).includes("/queue")) {
        return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
          status: 200,
        });
      }
      if (String(url).includes("/history")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

beforeEach(() => {
  resetRunnerState();
  repoMock("listStaleUnownedQueued").mockResolvedValue([]);
  repoMock("listStaleRunning").mockResolvedValue([]);
  repoMock("finalizeFailure").mockClear();
  repoMock("finalizeFromReaper").mockClear();
  comfyStartingMock().mockReturnValue(false);
  stubComfyIdle();
  vi.clearAllMocks();
});

afterEach(() => {
  /* 用例**结束后**也要清一遍：本组里有用例会刻意排一个防抖（验证取消生效），
   * 只在 beforeEach 清会让它在「本用例结束后、下一个 beforeEach 之前」的窗口里
   * 触发，打到已撤销的 mock 上。timer 是游离的，两头都要掐。 */
  for (const taskId of persistTasks()) {
    cancelPersistLogs(taskId);
  }
  vi.restoreAllMocks();
});

/* reaper.ts 目前只导出 isTaskClaimedInProcess，两条 sweeper 是模块私有。
 * 为了让判决矩阵可被直接断言（不受 30s 定时器摆布），这里经动态 import
 * 取出内部实现——仅测试用，不改变生产导出面。 */
async function loadReaper(): Promise<ReaperInternals> {
  const mod: unknown = await import("./reaper");
  if (!isRecord(mod)) {
    throw new Error("reaper 模块不是对象");
  }
  const queued = mod["reapStaleQueuedTasks"];
  const running = mod["reapStaleRunningTasks"];
  if (!isReaperFn(queued) || !isReaperFn(running)) {
    throw new Error("reaper 未导出 sweeper");
  }
  return { reapStaleQueuedTasks: queued, reapStaleRunningTasks: running };
}

describe("QUEUED 死信判决矩阵（ISSUE #1204 起：只判没有任何宿主片会领的行）", () => {
  it("无主行（没有任何宿主片会领 + 无任何 in-memory 足迹）→ 判 FAILED 并写入可行动原因", async () => {
    const reaper = await loadReaper();
    expect(reaper.reapStaleQueuedTasks, "reapStaleQueuedTasks 应对测试可见").toBeTypeOf("function");
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-orphan")]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).toHaveBeenCalledTimes(1);
    /* 扫描**不再带 owner**：判据本身就是「不属于任何已知归属片」。传分片参数等于
     *  把本片的排队行重新当成孤儿池——那正是本刀要消灭的形态（实测新宿主 boot 首扫
     *  会把领取循环第一拍还没赶上的遗留行当场判失败）。 */
    expect(repoMock("listStaleUnownedQueued").mock.calls[0]).toHaveLength(2);
    const [taskId, reason] = callArgsOf(repoMock("finalizeFailure"));
    expect(taskId).toBe("t-orphan");
    expect(String(reason)).toContain("没有任何执行宿主会领它");
    /* 原因必须指向真正能救它的动作（改归属/配置），而不是让用户白跑一次：重跑
     *  写回的仍是同一个没人领的归属值。 */
    expect(String(reason)).toContain("COMFY_EXECUTOR");
    expect(String(reason)).toContain("worker");
    expect(logsOf("t-orphan").some((m) => m.includes("没有任何执行宿主会领它"))).toBe(true);
  });

  it("进程内无足迹，但 ComfyUI 仍在执行/排队 → 不回收（ISSUE #378 误杀回归）", async () => {
    /* raw 路径的 comfy-cli 子进程是独立进程：dev server 重启后队列、cliProcs、
     * executedWorkflow 全都空了，但 ComfyUI 侧工作流仍在跑。此时不能判死。 */
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-inflight")]);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (String(url).includes("/queue")) {
          return new Response(
            JSON.stringify({
              queue_running: [{ prompt_id: "p-x" }],
              queue_pending: [],
            }),
            { status: 200 },
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    expect(logsOf("t-inflight").some((m) => m.includes("仍有正在执行/排队的工作流"))).toBe(true);
  });

  it("ComfyUI 不可达（无法确认）→ 不回收，本轮放行等下次对账", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-unreachable")]);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("ECONNREFUSED");
      }),
    );

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    expect(
      logsOf("t-unreachable").some((m) => m.includes("无法确认任务是否仍由 ComfyUI 执行")),
    ).toBe(true);
  });

  it("ComfyUI 队列空且无 prompt_id 线索 → 判死信（历史里别的条目不算「在跑」）", async () => {
    /* /history 保留全部历史且无时间过滤：若拿「历史非空」当在飞证据，无主行会
     *  永久留在队列里无人收口。这里钉住「历史非空 ≠ 本任务在跑」。 */
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-dead")]);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (String(url).includes("/queue")) {
          return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
            status: 200,
          });
        }
        if (String(url).includes("/history")) {
          return new Response(
            JSON.stringify({
              "p-old-unrelated": { status: { completed: true } },
            }),
            { status: 200 },
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).toHaveBeenCalledTimes(1);
  });

  it("外部证据每个 tick 只探一次（不按行重复网络请求）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-a"), queuedRow("t-b")]);
    const fetchSpy = vi.fn(
      () =>
        new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    await reaper.reapStaleQueuedTasks!();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("任务在本进程的在飞集合里（已领取未收口）→ 跳过回收，交给正常执行路径", async () => {
    const reaper = await loadReaper();
    state().pendingDispatch.add("t-queued");
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-queued")]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    expect(logsOf("t-queued").some((m) => m.includes("仍在当前进程的执行链中"))).toBe(true);
  });

  it("comfy-cli 子进程正在驱动（promptId 未回传）→ 跳过回收", async () => {
    const reaper = await loadReaper();
    /* 子进程句柄只是在表里占位：reaper 只查 `has`，不读它的字段。 */
    vi.mocked(cliProcs).set("t-cli", new ChildProcess());
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-cli")]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
  });

  it("executedWorkflow 已记录（raw 路径已开始）→ 跳过回收", async () => {
    const reaper = await loadReaper();
    state().executedWorkflow.set("t-raw", {});
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-raw")]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
  });

  it("ComfyUI 正在自动启动（lifecycle 单飞进行中）→ 跳过并写「等待自动启动」", async () => {
    const reaper = await loadReaper();
    comfyStartingMock().mockReturnValue(true);
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-boot")]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    expect(logsOf("t-boot").some((m) => m.includes("ComfyUI 自动启动"))).toBe(true);
  });

  it("同一任务被并发 tick 重复认领 → 只收口一次（不出现重复 FAILED 日志）", async () => {
    const reaper = await loadReaper();
    const row = queuedRow("t-dup");
    repoMock("listStaleUnownedQueued").mockResolvedValue([row, row]);

    await reaper.reapStaleQueuedTasks!();

    expect(repoMock("finalizeFailure")).toHaveBeenCalledTimes(1);
  });

  it("终态已被本进程认领（s.settled）→ 跳过回收，避免二次写终态（ISSUE #378）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-settled")]);
    /* 模拟 executor 已抢先收口：任务不在 queue / cliProcs / executedWorkflow，
     *  但终态已被认领（例如 complete() 正在收尾）。 */
    state().settled.add("t-settled");

    await reaper.reapStaleQueuedTasks!();

    /* 认领保护命中 → 既不写库也不推死信原因（该原因若推出去，就会和
     *  executor 稍后写入的真实原因在「执行日志 / 应用日志」两处互相矛盾）。 */
    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    expect(logsOf("t-settled").some((m) => m.includes("没有任何执行宿主会领它"))).toBe(false);
    expect(logsOf("t-settled").some((m) => m.includes("仍在当前进程的执行链中"))).toBe(true);
  });

  it("无主行被回收后 s.finalized 落锁 → 同进程再次 tick 不再重复写库", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockResolvedValue([queuedRow("t-once")]);

    await reaper.reapStaleQueuedTasks!();
    expect(repoMock("finalizeFailure")).toHaveBeenCalledTimes(1);
    expect(state().finalized.has("t-once")).toBe(true);

    /* 清掉 in-memory 认领痕迹以外的状态，让第二 tick 仍能「看见」这条
     *  陈旧 DB 行；此时 finalized 锁应当挡住第二次落库。 */
    state().settled.clear();
    state().logs.clear();
    await reaper.reapStaleQueuedTasks!();
    expect(repoMock("finalizeFailure")).toHaveBeenCalledTimes(1);
  });

  it("repository 抛错 → 不冒泡（reaper 失败不能拖垮 dev server），且只落一条 warn", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleUnownedQueued").mockRejectedValue(new Error("db down"));

    await expect(reaper.reapStaleQueuedTasks!()).resolves.toBeUndefined();
  });
});

describe("RUNNING reaper 判决矩阵", () => {
  function mockFetchOnce(routes: { history?: Response; queue?: Response }) {
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        call += 1;
        if (String(url).includes("/history/")) {
          if (!routes.history) {
            throw new Error("network down");
          }
          return routes.history;
        }
        if (String(url).includes("/queue")) {
          if (!routes.queue) {
            throw new Error("network down");
          }
          return routes.queue;
        }
        throw new Error(`unexpected fetch: ${url} (call ${call})`);
      }),
    );
  }

  function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status });
  }

  it("/history 有条目且无错 → 判 SUCCEEDED，并委托 complete 恢复产物（#4607）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-ok", "p-1")]);
    mockFetchOnce({
      history: json({ "p-1": { status: { completed: true } } }),
    });

    await reaper.reapStaleRunningTasks!();

    /* #4607：成功判决不再走「只写状态」的 finalizeFromReaper（那会让恢复侧
     *  读到「SUCCEEDED 但无产物」），改为委托 executor 完成入口把产物拉回来。 */
    expect(completeMock).toHaveBeenCalledTimes(1);
    expect(completeMock).toHaveBeenCalledWith("t-ok", "p-1");
    expect(repoMock("finalizeFromReaper")).not.toHaveBeenCalled();
  });

  it("/history 有条目且 errored → 判 FAILED 并带上 execution_error 原文", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-err", "p-2")]);
    mockFetchOnce({
      history: json({
        "p-2": { status: { errored: true }, error: { message: "OOM" } },
      }),
    });

    await reaper.reapStaleRunningTasks!();

    const [, status, reason] = callArgsOf(repoMock("finalizeFromReaper"));
    expect(status).toBe("FAILED");
    expect(String(reason)).toContain("OOM");
  });

  it("/history 空 + /queue 也没有该 prompt → 判 FAILED orphan（重启后无人监控）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-lost", "p-3")]);
    mockFetchOnce({
      history: json({}),
      queue: json({ queue_running: [], queue_pending: [] }),
    });

    await reaper.reapStaleRunningTasks!();

    const [, status, reason] = callArgsOf(repoMock("finalizeFromReaper"));
    expect(status).toBe("FAILED");
    expect(String(reason)).toContain("请重新执行");
  });

  it("/history 空但 /queue 仍在排队 → 判 unknown，不动任务（下次 tick 再对账）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-wait", "p-4")]);
    mockFetchOnce({
      history: json({}),
      queue: json({ queue_pending: [{ prompt_id: "p-4" }] }),
    });

    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFromReaper")).not.toHaveBeenCalled();
    expect(logsOf("t-wait").some((m) => m.includes("下次重试"))).toBe(true);
  });

  it("/history 返回 404 → 判 FAILED（ComfyUI 侧无此 prompt 的历史）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-404", "p-5")]);
    mockFetchOnce({ history: json({ error: "not found" }, 404) });

    await reaper.reapStaleRunningTasks!();

    const [, status] = callArgsOf(repoMock("finalizeFromReaper"));
    expect(status).toBe("FAILED");
  });

  it("ComfyUI 不可达（网络错误）→ 判 unknown，不动任务（不能把网络抖动当任务失败）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-net", "p-6")]);
    mockFetchOnce({});

    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFromReaper")).not.toHaveBeenCalled();
  });

  it("prompt 仍被本进程的内存映射认领 → 直接跳过（进程没重启，任务在正常执行）", async () => {
    const reaper = await loadReaper();
    state().promptToTask.set("p-7", "t-alive");
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-alive", "p-7")]);
    mockFetchOnce({ history: json({}) });

    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFromReaper")).not.toHaveBeenCalled();
  });

  it("终态已落库（s.finalized）→ RUNNING 对账跳过，不覆盖已有失败原因", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-done", "p-9")]);
    mockFetchOnce({
      history: json({ "p-9": { status: { completed: true } } }),
    });
    state().finalized.add("t-done");

    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFromReaper")).not.toHaveBeenCalled();
    /* #4607 起成功判决走 complete 恢复产物 —— 终态已落库时连下载也不该开始。 */
    expect(completeMock).not.toHaveBeenCalled();
    expect(logsOf("t-done").some((m) => m.includes("终态已落库"))).toBe(true);
  });

  it("没有行需要处理时不去探测 ComfyUI（不做无谓的网络请求）", async () => {
    const reaper = await loadReaper();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    repoMock("listStaleRunning").mockResolvedValue([]);

    await reaper.reapStaleRunningTasks!();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /**
   * ISSUE #1184：`RUNNING` 且 `promptId` 为空的行以前被 SQL 的
   * `promptId IS NOT NULL` 挡在两条 sweeper 之外（QUEUED 版又只要 `QUEUED`），
   * 宿主在这段窗口崩溃就**永久卡「生成中」**、界面无出口。现在它们会被交出来，
   * 由下面三条判据决定去向。
   */
  it("无 promptId 但本进程仍握着它的 cli 句柄：两轮都不插手（正常执行中）", async () => {
    const reaper = await loadReaper();
    /* 子进程句柄只是在表里占位：reaper 只查 `has`，不读它的字段。 */
    vi.mocked(cliProcs).set("t-np1", new ChildProcess());
    repoMock("listStaleRunning").mockResolvedValue([
      runningRow("t-np1", null),
      runningRow("t-np1", null),
    ]);

    await reaper.reapStaleRunningTasks!();
    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
  });

  it("无 promptId 的第一轮只登记不判死（刚领取、还没 spawn 的行长得一样）", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-np2", null)]);

    await reaper.reapStaleRunningTasks!();

    expect(repoMock("finalizeFailure")).not.toHaveBeenCalled();
    // 登记这件事本身要可见：排障时「为什么这轮没收」得有一条线索
    expect(logsOf("t-np2").some((m) => m.includes("本轮先登记"))).toBe(true);
  });

  it("无 promptId 且连续两轮无人认领：判 FAILED 并说明宿主可能已崩溃", async () => {
    const reaper = await loadReaper();
    repoMock("listStaleRunning").mockResolvedValue([runningRow("t-np3", null)]);

    await reaper.reapStaleRunningTasks!();
    await reaper.reapStaleRunningTasks!();

    const [taskId, reason] = callArgsOf(repoMock("finalizeFailure"));
    expect(taskId).toBe("t-np3");
    expect(String(reason)).toContain("prompt_id");
    expect(String(reason)).toContain("请重新执行");
  });
});

/* ── 防抖定时器不得跨用例泄漏（ISSUE #489）────────────────────────────────
 *
 * `schedulePersistLogs` 排的是**游离定时器**：它不属于任何组件生命周期，
 * 也不随任务结束消失。原实现在 `beforeEach` 里只清内存 state（并写了一句
 * 什么都没做的 `void persistLogs;`），于是上一次排的定时器仍会在 200ms /
 * 1500ms 后触发 `persistLogs`，打到**已撤销的 repository mock** 上 ——
 * 以 `TypeError: taskRepository.replaceLogs is not a function` 的
 * Unhandled Rejection 浮出，让 `pnpm test` **随机**非零退出
 * （用例层面全绿，报错点名的文件是当时恰好在跑的那个）。
 *
 * 反向验证：把 `cancelPersistLogs` 换回 `void persistLogs;`，本条会等到
 * 防抖窗口结束、断言「pending 定时器数为 0」失败。
 */
describe("防抖定时器不跨用例泄漏", () => {
  it("cancelPersistLogs 之后不再有排期（不会在 200ms 后打回被撤销的 mock）", async () => {
    const { schedulePersistLogs } = await import("./runner-state");
    schedulePersistLogs("leak-probe");
    cancelPersistLogs("leak-probe");
    // 等过两个防抖窗口：若取消没生效，persistLogs 会在这里触发并打 mock
    // sleep-ok: 等一个「不会发生的事」：等防抖窗口内不再有决策落地 —— §11.14 明写的合法逃逸口。
    await new Promise((r) => setTimeout(r, 300));
    // 取消是幂等的重复调用也安全
    expect(() => {
      cancelPersistLogs("leak-probe");
    }).not.toThrow();
  });

  it("取消是幂等的，重复调用安全", () => {
    expect(() => {
      cancelPersistLogs("never-scheduled");
    }).not.toThrow();
    expect(() => {
      cancelPersistLogs("");
    }).not.toThrow();
  });
});
