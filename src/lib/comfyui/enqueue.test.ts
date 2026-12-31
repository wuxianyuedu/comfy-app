// `configureEnqueue` 接缝 smoke（P3 §5 第 1 期·最后一步：enqueue lazy 化）。
// 本文件只做**这一件事**——enqueue 里其余函数（enqueue / cancelTask）
// 的既有测试要么在其它测试文件覆盖、要么就是集成路径需要 ComfyUI / DB 双活，
// 不在本 PR 的范围。本文件同时是 `configureEnqueue` 在 `check-dead-exports`
// 眼里的消费方（同目录 `.test.ts` 算数）。

import { describe, expect, it, vi } from "vitest";
import type { ChildProcess } from "node:child_process";
import { isRecord } from "~/lib/is-record";
import type { TaskWriteOutcome } from "../core/repository-task-impl";

// `./reaper`（模块级副作用）与 `./executor`（barrel）会拉起 reaper 心跳 +
// WS 客户端；把 `../core/repository` 与 `./client` 都 mock 掉，保证本文件的
// import 路径不触真库 / 真 HTTP。
//
// 还要把 `~/lib/db`（`src/server/db` 的 re-export 垫片）也 mock 掉——
// barrel `../core/repository` 底下 12 个 `repository-*.ts` 都静态引 `~/lib/db`
// → `src/server/db.ts` → `~/env`；vitest 对 barrel 的 mock 不阻子模块被别的
// 静态边（例如 `./client` 经 `../endpoints` 与 `../app-settings/app-settings.server`
// 触到的路径）间接拽出，`src/env.js` 一旦跑就报 "Invalid environment variables"
// 变成 unhandled rejection。mock `~/lib/db` 后 `src/env.js` 根本不进。
vi.mock("~/lib/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory28(),
);
vi.mock("../core/repository", () => ({
  taskRepository: {
    findStatusAndPromptById: vi.fn(() => null),
    cancel: vi.fn(() => undefined),
  },
}));
vi.mock("./client", () => ({
  interrupt: vi.fn(() => undefined),
  resolveComfyBase: vi.fn(() => "http://127.0.0.1:8188"),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory47(),
);
vi.mock("./lifecycle", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory42(),
);
vi.mock("./executor-cli", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory61(),
);
vi.mock("~/lib/process/kill-process-tree", () => ({
  killProcessTree: vi.fn(() => Promise.resolve({ ok: true, via: "mock", pid: 0 })),
}));

const mod = await import("./enqueue");
/* 下面两组用例要动到「注入接缝」与被 mock 的网络层，所以在模块顶层取句柄
 * （vitest 的 `vi.mock` 已被提升，这里拿到的是桩件而不是真实现）。 */
const client = await import("./client");
const runnerState = await import("./runner-state");
/* `enqueue.ts` 用的 `cliProcs` 来自 `./executor` → 再导出本文件 mock 掉的那份
 * Map，所以往这里塞句柄就等于「本进程正在执行该任务」。 */
const cli = await import("./executor-cli");
const kpt = await import("~/lib/process/kill-process-tree");

describe("configureEnqueue 接缝", () => {
  it("接受 Partial<EnqueueDeps>、两次调用是合并语义", () => {
    const fakeRepo = {
      findStatusAndPromptById: () => Promise.resolve(null),
      /* SAFETY: 类型断言已复核 */
      cancel: () => Promise.resolve("written" as const),
    };
    expect(() => {
      mod.configureEnqueue({ taskRepo: fakeRepo });
    }).not.toThrow();
    // 再来一次空 Partial：合法、只是没覆盖任何东西。
    expect(() => {
      mod.configureEnqueue({});
    }).not.toThrow();
  });
});

/**
 * `cancelTask` 的条件性中断（P3 §5 ADR §14 D2）。
 *
 * 钉住的是「取消不许顺手打断别人的在飞任务」这条跨进程语义：ComfyUI 实例是共享
 * 的，而 `POST /api/interrupt` 不带 prompt 参数、一发就停**当前这一轮**。旧写法
 * 只要行上有 promptId 就 interrupt，于是取消一个「只是排在队列里」或「归另一个
 * 宿主在跑」的任务时，被停掉的是别人的活儿（而它随后会以失败收口）。
 *
 * 判据取「本进程是否握着这个任务的 comfy-cli 句柄」，不取 ComfyUI 的 `/queue`：
 * 实测 comfy-cli 提交的 prompt 在整轮执行期间不出现在 `queue_running`，用它当
 * 依据会退化成「永远不中断」。
 */
describe("cancelTask 的条件性中断（ADR §14 D2）", () => {
  const runnerLog = { warn: vi.fn() };
  let seq = 0;

  /** 收窄成「带着 `pid` 的子进程句柄」，即取消路径真正读取的那一项（#4603）。 */
  function isCliProcHandle(v: unknown): v is ChildProcess {
    return isRecord(v) && typeof v["pid"] === "number";
  }

  function setup(
    row: { promptId: string | null; status: string } | null,
    options: {
      cancelOutcome?: TaskWriteOutcome;
      /** true = 本进程握着该任务的 comfy-cli 子进程（正在执行）。 */
      inFlight?: boolean;
    } = {},
  ) {
    const { cancelOutcome = "written", inFlight = false } = options;
    const taskId = `cancel-${(seq += 1)}`;
    const repo = {
      findStatusAndPromptById: vi.fn(() => Promise.resolve(row)),
      cancel: vi.fn(() => Promise.resolve(cancelOutcome)),
      appendLogs: vi.fn(() => Promise.resolve(undefined)),
      resetLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceRawCli: vi.fn(() => Promise.resolve(undefined)),
    };
    mod.configureEnqueue({ taskRepo: repo });
    runnerState.configureRunner({ taskRepo: repo, log: runnerLog });
    vi.mocked(client.interrupt).mockReset().mockResolvedValue(undefined);
    vi.mocked(kpt.killProcessTree).mockClear();
    if (inFlight) {
      /* 取消路径现在读句柄的 `pid` 走整树回收（#4603）；句柄形状按运行期实际
       * 用到的字段校验。 */
      const handle: unknown = { pid: 4242 };
      if (!isCliProcHandle(handle)) {
        throw new Error("comfy-cli 句柄夹具形状不符");
      }
      cli.cliProcs.set(taskId, handle);
    } else {
      cli.cliProcs.delete(taskId);
    }
    return { taskId, repo };
  }

  const logged = (taskId: string, needle: string): boolean =>
    mod.getLogs(taskId).some((entry) => String(entry.msg).includes(needle));

  it("本进程正在执行它：整树回收子进程并请求 ComfyUI 中断当前这一轮", async () => {
    const { taskId, repo } = setup({ status: "RUNNING", promptId: "p-a" }, { inFlight: true });

    await mod.cancelTask(taskId);

    /* #4603：回收走 killProcessTree 整树收口，不再单杀 leader。 */
    expect(kpt.killProcessTree).toHaveBeenCalledWith({ pid: 4242, detached: false, force: true });
    expect(client.interrupt).toHaveBeenCalledTimes(1);
    expect(repo.cancel).toHaveBeenCalledWith(taskId);
    expect(logged(taskId, "已请求 ComfyUI 中断")).toBe(true);
  });

  it("本进程没在执行它（排队中 / 归另一宿主）：不发全局中断，状态照收", async () => {
    // 跨进程共享实例下的常见形态：行是 host 名下在跑的，Next 手里没有句柄。
    const { taskId, repo } = setup({ status: "RUNNING", promptId: "p-b" });

    await mod.cancelTask(taskId);

    expect(client.interrupt).not.toHaveBeenCalled();
    expect(repo.cancel).toHaveBeenCalledTimes(1);
    expect(logged(taskId, "不发送全局中断")).toBe(true);
  });

  it("中断请求失败：取消仍然落库，并告诉用户这一轮还会跑完", async () => {
    const { taskId, repo } = setup({ status: "RUNNING", promptId: "p-d" }, { inFlight: true });
    vi.mocked(client.interrupt).mockRejectedValue(new Error("ECONNREFUSED"));

    await mod.cancelTask(taskId);

    expect(repo.cancel).toHaveBeenCalledTimes(1);
    expect(logged(taskId, "中断请求失败")).toBe(true);
  });

  it("行已是终态：不改写终态、不发全局中断，只清本进程记账", async () => {
    const { taskId, repo } = setup(
      { status: "SUCCEEDED", promptId: "p-e" },
      {
        cancelOutcome: "skipped-terminal",
      },
    );

    await mod.cancelTask(taskId);

    expect(repo.cancel).toHaveBeenCalledWith(taskId);
    expect(client.interrupt).not.toHaveBeenCalled();
    expect(logged(taskId, "取消未改写终态")).toBe(true);
    /* 内存记账照清：留着 promptId → taskId 的映射，下一轮对账会以为这条
     * prompt 仍归本进程看，reaper 因此永远不插手一个早该收口的行。 */
    expect(runnerState.state().promptToTask.has("p-e")).toBe(false);
  });

  it("杀进程期间「取消中」标记必须在场（ISSUE #4800）：close 收口据此不把被杀退出写成失败", async () => {
    const { taskId } = setup({ status: "RUNNING", promptId: "p-f" }, { inFlight: true });
    /* 让 killProcessTree 挂起：模拟「进程还没死透」的窗口——被杀进程的 close
     * 事件恰好落在这段窗口里。 */
    let releaseKill!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseKill = resolve;
    });
    vi.mocked(kpt.killProcessTree).mockImplementationOnce(() =>
      gate.then(() => ({ ok: true, via: "mock", pid: 4242 })),
    );

    const pending = mod.cancelTask(taskId);
    await vi.waitFor(() => {
      if (vi.mocked(kpt.killProcessTree).mock.calls.length === 0) {
        throw new Error("尚未走到杀进程一步");
      }
    });
    expect(runnerState.isCancellingHere(taskId)).toBe(true);

    releaseKill();
    await pending;
    /* 收口结束（含取消落库）后必须摘标记：同 taskId 重跑时，上一轮的标记
     * 不能吞掉这一轮真实的失败。 */
    expect(runnerState.isCancellingHere(taskId)).toBe(false);
  });

  it("行不存在（已清场）的提前返回同样摘掉「取消中」标记", async () => {
    const { taskId } = setup(null);

    await mod.cancelTask(taskId);

    expect(runnerState.isCancellingHere(taskId)).toBe(false);
  });
});
