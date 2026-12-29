import { describe, expect, it } from "vitest";
import {
  buildQueueSnapshot,
  classifyQueueKind,
  queueInfoForTask,
  type QueueHistoryRow,
  type QueueTaskRow,
} from "./queue";

function taskRow(overrides: Partial<QueueTaskRow> & { id: string }): QueueTaskRow {
  return {
    claimedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    finishedAt: null,
    params: {},
    priority: 0,
    progress: 0,
    projectId: "proj_1",
    shotId: null,
    sortOrder: 0,
    status: "QUEUED",
    type: "image",
    workflowName: "文生图",
    ...overrides,
  };
}

function historyRow(kind: "image" | "video", seconds: number): QueueHistoryRow {
  const created = new Date("2026-01-01T00:00:00.000Z");
  return {
    claimedAt: created,
    createdAt: created,
    finishedAt: new Date(created.getTime() + seconds * 1000),
    type: kind === "video" ? "video" : "image",
    workflowName: kind === "video" ? "视频生成" : "文生图",
  };
}

describe("共享 GPU 队列纯函数", () => {
  it("两个任务入队后按 FIFO 给出 0 起始排位，预计等待使用粗略量级", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({ id: "task-a", createdAt: new Date("2026-01-01T00:00:00.000Z") }),
        taskRow({ id: "task-b", createdAt: new Date("2026-01-01T00:00:01.000Z") }),
      ],
      now,
    });
    expect(snapshot.items.map((item) => item.taskId)).toEqual(["task-a", "task-b"]);
    expect(snapshot.items.map((item) => item.queuePosition)).toEqual([0, 1]);
    expect(snapshot.items[0]?.etaSeconds).toBe(30);
    expect(snapshot.items[1]?.etaSeconds).toBe(60);
    expect(snapshot.queuedCount).toBe(2);
    expect(snapshot.runningCount).toBe(0);
    expect(snapshot.activeCount).toBe(2);
  });

  it("优先级与 sortOrder 决定排位，同值按创建时间与 id 决胜", () => {
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({ id: "task-b", sortOrder: 0, createdAt: new Date("2026-01-01T00:00:02.000Z") }),
        taskRow({ id: "task-a", sortOrder: 0, createdAt: new Date("2026-01-01T00:00:02.000Z") }),
        taskRow({ id: "task-p", priority: 5, createdAt: new Date("2026-01-01T00:00:09.000Z") }),
      ],
    });
    expect(snapshot.items.map((item) => item.taskId)).toEqual(["task-p", "task-a", "task-b"]);
    expect(snapshot.items.map((item) => item.queuePosition)).toEqual([0, 1, 2]);
  });

  it("运行中任务按历史耗时估算剩余，排队项等待包含运行剩余", () => {
    const now = new Date("2026-01-01T00:00:20.000Z");
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({
          id: "running-1",
          status: "RUNNING",
          claimedAt: new Date("2026-01-01T00:00:00.000Z"),
          progress: 50,
        }),
        taskRow({ id: "queued-1", createdAt: new Date("2026-01-01T00:00:21.000Z") }),
      ],
      history: [historyRow("image", 50), historyRow("image", 70)],
      now,
    });
    const running = snapshot.items.find((item) => item.taskId === "running-1");
    const queued = snapshot.items.find((item) => item.taskId === "queued-1");
    expect(running?.status).toBe("running");
    expect(running?.etaSeconds).toBe(40);
    expect(queued?.status).toBe("pending");
    expect(queued?.queuePosition).toBe(0);
    expect(queued?.etaSeconds).toBe(100);
  });

  it("历史耗时缺失时按任务类型粗略量级估算，不返回 NaN", () => {
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({ id: "v1", type: "video", workflowName: "T2V", createdAt: new Date(0) }),
      ],
    });
    const eta = snapshot.items[0]?.etaSeconds;
    expect(eta).toBe(600);
    expect(Number.isNaN(eta)).toBe(false);
  });

  it("完成 / 不存在的任务队列读数为缺省，不造 NaN", () => {
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({ id: "done", status: "SUCCEEDED", finishedAt: new Date() }),
        taskRow({ id: "queued", status: "QUEUED" }),
      ],
    });
    expect(snapshot.items.some((item) => item.taskId === "done")).toBe(false);
    expect(queueInfoForTask(snapshot, "done")).toBeUndefined();
    expect(queueInfoForTask(snapshot, "missing")).toBeUndefined();
    const info = queueInfoForTask(snapshot, "queued");
    expect(info?.queuePosition).toBe(0);
    expect(info?.etaSeconds).toBe(30);
  });

  it("按项目过滤任务，actor 从 params 读取，缺省为 workshop-bridge", () => {
    const snapshot = buildQueueSnapshot({
      activeTasks: [
        taskRow({
          id: "a",
          projectId: "proj_1",
          params: { actor: "agent:claude" },
        }),
        taskRow({ id: "b", projectId: "proj_2" }),
      ],
      projectId: "proj_1",
    });
    expect(snapshot.items.map((item) => item.taskId)).toEqual(["a"]);
    expect(snapshot.items[0]?.actor).toBe("agent:claude");
    const all = buildQueueSnapshot({
      activeTasks: [taskRow({ id: "b", projectId: "proj_2" })],
    });
    expect(all.items[0]?.actor).toBe("workshop-bridge");
  });

  it("成片合成账本项按项目过滤并计入运行中", () => {
    const snapshot = buildQueueSnapshot({
      activeTasks: [],
      composeTasks: [
        {
          projectId: "proj_1",
          sessionId: "sess_1",
          startedAt: new Date("2026-01-01T00:00:00.000Z"),
          status: "running",
          taskId: "compose:sess_1",
        },
      ],
      projectId: "proj_1",
      now: new Date("2026-01-01T00:00:10.000Z"),
    });
    expect(snapshot.runningCount).toBe(1);
    expect(snapshot.items[0]).toMatchObject({
      kind: "compose",
      queuePosition: 0,
      status: "running",
      taskId: "compose:sess_1",
    });
    expect(snapshot.items[0]?.etaSeconds).toBe(110);
  });

  it("classifyQueueKind 覆盖 compose / tts / video / image", () => {
    expect(classifyQueueKind("COMPOSE", "合成")).toBe("compose");
    expect(classifyQueueKind("tts", "配音")).toBe("tts");
    expect(classifyQueueKind("video", "T2V")).toBe("video");
    expect(classifyQueueKind("image", "文生图")).toBe("image");
  });
});
