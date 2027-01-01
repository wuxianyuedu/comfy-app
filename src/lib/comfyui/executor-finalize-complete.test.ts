/**
 * 成功收口「产物已落盘、终态没落库」时的补偿清理。
 *
 * 复现的窗口就是这三条：`claimFinalize` 未抢到（同进程 / 对侧已收口）、
 * `writeTerminal` 返回非 written（终态归别人 / 不归本宿主）、下载半途抛错。
 * 那时没有任何 TaskImage 行指向刚写下的文件，留着就是永久孤儿 —— 删除链从
 * `localPath` 反推目录，而这些行压根不存在。
 *
 * 断言直接量磁盘：目录真的没了、文件真的清干净了，而不是「调用了某个函数」。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configureExecutorFinalize } from "./executor-finalize-deps";
import { claimFinalize, configureRunner } from "./runner-state";

const getViewMock = vi.hoisted(() =>
  vi.fn<(filename: string, subfolder: string, type: string) => Promise<Buffer>>(() =>
    Promise.resolve(Buffer.from("png")),
  ),
);
const historyEntry = vi.hoisted(() => ({
  outputs: {
    "7": {
      images: [
        { filename: "a.png", subfolder: "", type: "output" },
        { filename: "b.png", subfolder: "", type: "output" },
      ],
    },
  },
  status: { status_str: "success" },
}));
vi.mock("./client", () => ({
  getHistory: vi.fn(() => Promise.resolve({ "prompt-1": historyEntry })),
  getView: vi.fn(() => Promise.resolve(Buffer.from("png"))),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory47(),
);

const runtimeLog = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

const taskRow = {
  projectId: null,
  params: {},
  prompt: "p",
  negativePrompt: null,
  workflowName: "wf",
  referenceImages: [],
  createdAt: new Date("2026-01-01T00:00:00Z"),
  userId: "u1",
};

function repoWith(outcome: "written" | "skipped-terminal" | "skipped-not-owned") {
  return {
    findExecutionMeta: vi.fn(() => Promise.resolve(taskRow)),
    finalizeSuccessWithImages: vi.fn(() => Promise.resolve(outcome)),
    finalizeFailure: vi.fn(() => Promise.resolve("written" as const)),
    finalizeTimeout: vi.fn(() => Promise.resolve("written" as const)),
  };
}

let tmp = "";
let taskId = "";

beforeEach(() => {
  tmp = "";
  taskId = `task-${Math.random().toString(36).slice(2)}`;
});

afterEach(async () => {
  vi.clearAllMocks();
  if (tmp !== "") {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  vi.unstubAllEnvs();
});

/** 起一份临时产物根 + 一条待收口任务，返回本次收口会落盘的目录。 */
async function setup(repo: ReturnType<typeof repoWith>): Promise<string> {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "finalize-discard-"));
  vi.stubEnv("COMFYAPP_GENERATED_ROOT", tmp);
  configureExecutorFinalize({ getView: getViewMock, runtimeLog, taskRepo: repo });
  /* 成功分支要走 persistLogs / 写 manifest：两条都通过注入接缝避开 server-only 侧。 */
  configureRunner({
    log: { warn: vi.fn() },
    taskRepo: {
      appendLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceLogs: vi.fn(() => Promise.resolve(undefined)),
      replaceRawCli: vi.fn(() => Promise.resolve(undefined)),
      resetLogs: vi.fn(() => Promise.resolve(undefined)),
    },
  });
  return path.join(tmp, "image", "wf", "UNKNOWN", taskId);
}

describe("成功收口的补偿清理", () => {
  it("终态已由其它路径落库（claimFinalize 未抢到）→ 刚下载的产物与目录被清掉", async () => {
    const repo = repoWith("written");
    const dir = await setup(repo);
    /* 模拟同进程另一条收口路径已经认领了终态。 */
    claimFinalize(taskId);

    const { completeInner } = await import("./executor-finalize-complete");
    await completeInner(taskId, "prompt-1", null);

    expect(repo.finalizeSuccessWithImages).not.toHaveBeenCalled();
    await expect(fs.stat(dir)).rejects.toThrow();
  });

  it("终态归对侧宿主（writeTerminal 未写成）→ 产物行不补写，磁盘也不留残留", async () => {
    const repo = repoWith("skipped-not-owned");
    const dir = await setup(repo);

    const { completeInner } = await import("./executor-finalize-complete");
    await completeInner(taskId, "prompt-1", null);

    expect(repo.finalizeSuccessWithImages).toHaveBeenCalledTimes(1);
    await expect(fs.stat(dir)).rejects.toThrow();
  });

  it("下载半途抛错 → 已写下的那几条与目录一起清掉，错误照原样抛出", async () => {
    const repo = repoWith("written");
    const dir = await setup(repo);
    getViewMock.mockResolvedValueOnce(Buffer.from("first"));
    getViewMock.mockRejectedValueOnce(new Error("getView failed: 500"));

    const { completeInner } = await import("./executor-finalize-complete");
    await expect(completeInner(taskId, "prompt-1", null)).rejects.toThrow("getView failed");

    await expect(fs.stat(dir)).rejects.toThrow();
  });

  it("正常收口（written）→ 产物留在盘上、目录不被动", async () => {
    const repo = repoWith("written");
    const dir = await setup(repo);

    const { completeInner } = await import("./executor-finalize-complete");
    await completeInner(taskId, "prompt-1", null);

    const files = (await fs.readdir(dir)).sort();
    expect(files).toEqual(expect.arrayContaining(["img_0.png", "img_1.png"]));
  });
});
