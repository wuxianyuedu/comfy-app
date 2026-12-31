/**
 * 入队前外部任务提示的契约：执行器入队前读一次 ComfyUI `/queue`，发现不属于
 * 本应用未收口任务的 prompt 时只在任务日志与应用日志提示，不驱逐、不阻断入队。
 * 单独成文件：`executor-dispatch.test.ts` 已超文件长度基线与收缩上限，不得再增长。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { isRecord } from "~/lib/is-record";
import type * as ExecutorCliModule from "./executor-cli";

vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory68(),
);
vi.mock("./executor-cli", async (importOriginal) => {
  const actual = await importOriginal<typeof ExecutorCliModule>();
  return { ...actual, executeViaComfyCli: vi.fn() };
});
vi.mock("./executor-ws", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory62(),
);
vi.mock("./executor-finalize", () => ({ finalizeFailure: vi.fn() }));
vi.mock("./client", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory64(),
);
vi.mock("../core/repository", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory76(),
);

const mod = await import("./executor-dispatch");
const cli = await import("./executor-cli");
const logger = await import("~/lib/core/logger");
const client = await import("./client");
const runner = await import("./runner-state");

type ExecJobRow = {
  execPayload: unknown;
  params: unknown;
  workflowName: string;
};

const runnerPersist = {
  appendLogs: vi.fn(() => Promise.resolve(undefined)),
  resetLogs: vi.fn(() => Promise.resolve(undefined)),
  replaceLogs: vi.fn(() => Promise.resolve(undefined)),
  replaceRawCli: vi.fn(() => Promise.resolve(undefined)),
};

function fakeRepo(overrides: Record<string, unknown> = {}) {
  return {
    claimNextQueued: vi.fn((): Promise<Array<string>> => Promise.resolve([])),
    peekNextQueued: vi.fn((): Promise<{ id: string; type: string } | null> =>
      Promise.resolve(null),
    ),
    getGenerationPauseState: vi.fn((): Promise<{ paused: boolean; pausedAt: Date | null }> =>
      Promise.resolve({ paused: false, pausedAt: null }),
    ),
    findExecJob: vi.fn((): Promise<ExecJobRow | null> => Promise.resolve(null)),
    finalizeFailure: vi.fn((): Promise<"written"> => Promise.resolve("written")),
    listQueuedIds: vi.fn((): Promise<Array<string>> => Promise.resolve([])),
    listActivePromptIds: vi.fn((): Promise<Array<string>> => Promise.resolve([])),
    ...overrides,
  };
}

function isOpenWebSocket(v: unknown): v is WebSocket {
  return isRecord(v) && v["readyState"] === WebSocket.OPEN;
}

function openWs() {
  const candidate: unknown = { readyState: WebSocket.OPEN };
  if (!isOpenWebSocket(candidate)) {
    throw new Error("就绪门控夹具形状不符");
  }
  runner.state().ws = candidate;
}

function logsOf(taskId: string): Array<string> {
  return (runner.state().logs.get(taskId) ?? []).map((e) => e.msg);
}

beforeEach(() => {
  const s = runner.state();
  s.pendingDispatch.clear();
  s.ws = null;
  s.logs.clear();
  s.queuedEntries.clear();
  s.wsWaitLogged.clear();
  s.executedWorkflow.clear();
  s.promptToTask.clear();
  s.startedAt.clear();
  s.lastNodeByTask.clear();
  s.settled.clear();
  s.finalized.clear();
  s.lastLogPct.clear();
  s.taskTimeoutMs.clear();
  vi.clearAllMocks();
  vi.mocked(cli.executeViaComfyCli).mockResolvedValue(undefined);
  vi.mocked(client.getComfyQueue).mockResolvedValue(null);
  mod.configureDispatch({ taskRepo: fakeRepo(), owner: "inline" });
  runner.configureRunner({ taskRepo: runnerPersist, log: { warn: vi.fn() } });
});

afterEach(() => {
  mod.stopDispatchLoop();
  vi.restoreAllMocks();
});

describe("入队前外部任务提示", () => {
  it("有非本应用 prompt：任务日志与应用日志都提示，且不阻断入队", async () => {
    openWs();
    const repo = fakeRepo({
      claimNextQueued: vi.fn(() => Promise.resolve(["t-ext"])),
      findExecJob: vi.fn((): Promise<ExecJobRow | null> =>
        Promise.resolve({ workflowName: "w", execPayload: { nodes: [] }, params: {} }),
      ),
      listActivePromptIds: vi.fn(() => Promise.resolve(["own-prompt"])),
    });
    mod.configureDispatch({ taskRepo: repo, owner: "inline" });
    vi.mocked(client.getComfyQueue).mockResolvedValue({
      queue_running: [{ prompt_id: "own-prompt" }],
      queue_pending: [{ prompt_id: "ext-1" }, { prompt_id: "ext-2" }],
    });

    expect(await mod.claimAndDispatchOnce()).toBe("t-ext");
    expect(cli.executeViaComfyCli).toHaveBeenCalled();
    const taskLogs = logsOf("t-ext").join("\n");
    expect(taskLogs).toContain("ComfyUI 里有外部任务");
    expect(taskLogs).toContain("2 个非本应用提交的 prompt");
    const warned = vi
      .mocked(logger.logger.warn)
      .mock.calls.some(
        (call) => typeof call[0] === "string" && call[0].includes("ComfyUI 里有外部任务"),
      );
    expect(warned).toBe(true);
  });

  it("只有本应用自己的 prompt：不报外部任务", async () => {
    openWs();
    const repo = fakeRepo({
      claimNextQueued: vi.fn(() => Promise.resolve(["t-own"])),
      findExecJob: vi.fn((): Promise<ExecJobRow | null> =>
        Promise.resolve({ workflowName: "w", execPayload: { nodes: [] }, params: {} }),
      ),
      listActivePromptIds: vi.fn(() => Promise.resolve(["own-prompt"])),
    });
    mod.configureDispatch({ taskRepo: repo, owner: "inline" });
    vi.mocked(client.getComfyQueue).mockResolvedValue({
      queue_running: [{ prompt_id: "own-prompt" }],
      queue_pending: [],
    });

    expect(await mod.claimAndDispatchOnce()).toBe("t-own");
    expect(logsOf("t-own").some((m) => m.includes("ComfyUI 里有外部任务"))).toBe(false);
  });
});
