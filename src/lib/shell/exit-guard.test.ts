import { describe, expect, it } from "vitest";

import type { ComfyRunningTask } from "~/lib/comfyui/queue-status-types";

import { activeTaskCount, parseExitConfirmRequest } from "./exit-guard";

const RUNNING: ComfyRunningTask = {
  model: "flux",
  nodeType: "KSampler",
  progress: 10,
  progressMax: 20,
  progressValue: 10,
  startedAt: 1,
  taskId: "task-1",
  workflowName: "生图流程",
};

describe("activeTaskCount", () => {
  it("全空时为 0（退出不拦）", () => {
    expect(activeTaskCount({ running: null, queued: 0, comfy: { running: 0, pending: 0 } })).toBe(
      0,
    );
  });

  it("本应用在跑 1 个 + 排队 2 个 + ComfyUI 待执行 3 个 = 6", () => {
    expect(
      activeTaskCount({ running: RUNNING, queued: 2, comfy: { running: 1, pending: 3 } }),
    ).toBe(6);
  });

  it("只在跑那一条记 1（不把 comfy.running 再加一遍，避免同一任务重复计）", () => {
    expect(
      activeTaskCount({ running: RUNNING, queued: 0, comfy: { running: 1, pending: 0 } }),
    ).toBe(1);
  });

  it("本应用没有在跑、只有 ComfyUI 待执行队列也算在跑", () => {
    expect(activeTaskCount({ running: null, queued: 0, comfy: { running: 0, pending: 1 } })).toBe(
      1,
    );
  });

  it("负数按 0、小数截断（外部快照字段防御）", () => {
    expect(
      activeTaskCount({ running: null, queued: -3, comfy: { running: 0, pending: 2.9 } }),
    ).toBe(2);
  });
});

describe("parseExitConfirmRequest", () => {
  it("合法载荷原样解析", () => {
    expect(parseExitConfirmRequest({ seq: 3, runningTasks: 2, source: "tray-quit" })).toEqual({
      seq: 3,
      runningTasks: 2,
      source: "tray-quit",
    });
  });

  it("缺 source 时退空串（不因为没有来源就丢掉整条请求）", () => {
    expect(parseExitConfirmRequest({ seq: 1, runningTasks: 4 })).toEqual({
      seq: 1,
      runningTasks: 4,
      source: "",
    });
  });

  it.for([
    null,
    undefined,
    "text",
    42,
    [],
    {},
    { seq: "1", runningTasks: 2 },
    { seq: 1, runningTasks: "2" },
    { seq: Number.NaN, runningTasks: 2 },
    { seq: 1 },
  ] as const)("形状不对返回 null：%j", (payload) => {
    expect(parseExitConfirmRequest(payload)).toBeNull();
  });
});
