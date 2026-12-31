import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { isRecord } from "~/lib/is-record";

vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory68(),
);
vi.mock("./executor-cli", () => ({ executeViaComfyCli: vi.fn(), sanitizeOutputNodeIds: vi.fn() }));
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
const runner = await import("./runner-state");

function isOpenWebSocket(value: unknown): value is WebSocket {
  return isRecord(value) && value["readyState"] === WebSocket.OPEN;
}

function openWs(): void {
  const candidate: unknown = { readyState: WebSocket.OPEN };
  if (!isOpenWebSocket(candidate)) {
    throw new Error("ws fixture invalid");
  }
  runner.state().ws = candidate;
}

function fakeFarmRepo(overrides: Record<string, unknown> = {}) {
  return {
    claimNextQueued: vi.fn(() => Promise.resolve([] as Array<string>)),
    claimQueuedById: vi.fn(() => Promise.resolve(true)),
    peekNextQueued: vi.fn(() => Promise.resolve(null)),
    getGenerationPauseState: vi.fn(() => Promise.resolve({ paused: false, pausedAt: null })),
    getFarmQuotaPolicy: vi.fn(() => Promise.resolve({ maxActiveTotal: 1 })),
    findExecJob: vi.fn(() => Promise.resolve(null)),
    finalizeFailure: vi.fn(() => Promise.resolve("written" as const)),
    listActivePromptIds: vi.fn(() => Promise.resolve([])),
    listActiveTaskOwners: vi.fn(() => Promise.resolve([])),
    listQueuedCandidates: vi.fn(() =>
      Promise.resolve([
        { id: "low", priority: 1, projectId: "p1", type: "T2I", userId: "u1" },
        { id: "high", priority: 9, projectId: "p1", type: "T2I", userId: "u1" },
      ]),
    ),
    listQueuedIds: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

beforeEach(() => {
  const s = runner.state();
  s.pendingDispatch.clear();
  s.logs.clear();
  s.queuedEntries.clear();
  s.wsWaitLogged.clear();
  s.pauseWaitLogged.clear();
  s.executedWorkflow.clear();
  s.promptToTask.clear();
  s.startedAt.clear();
  s.lastNodeByTask.clear();
  s.settled.clear();
  s.finalized.clear();
  s.lastLogPct.clear();
  s.taskTimeoutMs.clear();
  openWs();
  runner.configureRunner({
    taskRepo: {
      appendLogs: vi.fn(() => Promise.resolve(undefined)),
      resetLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceRawCli: vi.fn(() => Promise.resolve(undefined)),
    },
    log: { warn: vi.fn() },
  });
});

afterEach(() => {
  mod.stopDispatchLoop();
  vi.restoreAllMocks();
});

describe("Render Farm 领活配额接入派发", () => {
  it("配额已满时整条候选都不领，行留在队列（claimQueuedById 不调用）", async () => {
    const repo = fakeFarmRepo({
      listActiveTaskOwners: vi.fn(() => Promise.resolve([{ projectId: "p1", userId: "u1" }])),
    });
    mod.configureDispatch({ taskRepo: repo, owner: "host" });
    expect(await mod.claimAndDispatchOnce()).toBeNull();
    expect(repo.claimQueuedById).not.toHaveBeenCalled();
    expect(repo.claimNextQueued).not.toHaveBeenCalled();
  });

  it("配额允许时按优先级选高优先级候选并原子领取", async () => {
    const repo = fakeFarmRepo();
    mod.configureDispatch({ taskRepo: repo, owner: "host" });
    const taskId = await mod.claimAndDispatchOnce();
    expect(taskId).toBe("high");
    expect(repo.claimQueuedById).toHaveBeenCalledWith("high", "host");
    expect(repo.claimNextQueued).not.toHaveBeenCalled();
  });
});
