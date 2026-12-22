/**
 * 应用内工坊媒体执行器：提交即回两段（submitShotImage / submitCompose）与
 * 统一状态查询（getTaskStatus）的行为判据（ISSUE 7032）。
 * 阻塞版 renderShotImage / renderShotVideo / compose 的编排链不在本面内
 * （另有路由层与编排器用例）——这里只钉「提交 2 秒量级回句柄、产物由后台
 * 等待补齐、状态查询先 compose 账本再任务行」三件事。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunWorkflowInput } from "~/lib/workshop/workflow-run.server";

const taskRepo = vi.hoisted(() => ({
  findExecutionProgress: vi.fn<
    (taskId: string) => Promise<{
      error: string | null;
      progress: number;
      resultImages: unknown;
      status: string;
    } | null>
  >(),
  findById: vi.fn(),
}));
const workflowRepo = vi.hoisted(() => ({
  getSession: vi.fn<
    () => Promise<{
      characters: Array<Record<string, unknown>>;
      id: string;
      projectId: string;
      shots: Array<{
        description: string;
        id: string;
        imageUrl?: string;
        params?: unknown;
        status?: string;
      }>;
    } | null>
  >(),
  updateState: vi.fn<
    (
      sessionId: string,
      state: {
        characters: Array<Record<string, unknown>>;
        shots: Array<{
          description: string;
          id: string;
          imageUrl?: string;
          params?: unknown;
          status?: string;
        }>;
      },
    ) => Promise<unknown>
  >(),
}));
const productionRepo = vi.hoisted(() => ({
  getByProjectId: vi.fn<(projectId: string) => Promise<{ userId: string }>>(),
}));
const workflowRun = vi.hoisted(() => ({
  createWorkflowRunTask:
    vi.fn<
      (
        input: RunWorkflowInput,
      ) => Promise<{ taskId: string; taskType: string; workflowName: string }>
    >(),
}));
const orchestrator = vi.hoisted(() => ({
  composeFinal:
    vi.fn<
      (
        sessionId: string,
        input?: { render?: boolean; title?: string },
      ) => Promise<{ outputPath?: string; plan: unknown; planPath: string; renderNote?: string }>
    >(),
}));
const activity = vi.hoisted(() => ({
  publishLiveActivity: vi.fn<
    (
      sessionId: string,
      activity: { detail?: string; kind: string; label: string } | null,
    ) => Promise<unknown>
  >(() => Promise.resolve({ ok: true })),
  withLiveActivity: vi.fn(
    <T>(
      _sessionId: string,
      _activity: { kind: string; label: string },
      fn: () => Promise<T>,
    ): Promise<T> => fn(),
  ),
}));
const film = vi.hoisted(() => ({
  createFilmFromProject: vi.fn(),
  startFilm: vi.fn(),
}));
const enqueue = vi.hoisted(() => ({
  cancelTask: vi.fn<(taskId: string) => Promise<unknown>>(),
}));

vi.mock("~/lib/core/repository-task", () => ({ taskRepository: taskRepo }));
vi.mock("~/server/workshop/repository", () => workflowRepo);
vi.mock("~/lib/core/repository-production", () => ({ productionRepository: productionRepo }));
vi.mock("~/lib/workshop/workflow-run.server", () => workflowRun);
vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/server/workshop/orchestrator-activity", () => activity);
vi.mock("~/server/film/orchestrator", () => film);
vi.mock("~/lib/comfyui/enqueue", () => enqueue);
vi.mock("~/lib/comfyui/firstframe", () => ({ synthesizeFirstFrame: vi.fn() }));

import { createAppMediaExecutor } from "./workshop-media-executor";

function sessionState() {
  return {
    id: "sess_1",
    projectId: "proj_1",
    characters: [],
    shots: [{ id: "s1", description: "猫抬头", imageUrl: "", status: "todo" }],
  };
}

describe("app media executor：提交即回两段（ISSUE 7032）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workflowRepo.getSession.mockResolvedValue(sessionState());
    productionRepo.getByProjectId.mockResolvedValue({ userId: "u1" });
    workflowRun.createWorkflowRunTask.mockResolvedValue({
      taskId: "task-1",
      taskType: "image",
      workflowName: "文生图",
    });
  });

  it("submitShotImage：建应用任务行后立刻回 taskId，不在调用内等出图", async () => {
    const media = createAppMediaExecutor();
    const t0 = Date.now();
    const res = await media.submitShotImage({
      sessionId: "sess_1",
      shotId: "s1",
      workflowId: "wf1",
    });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("task-1");
    expect(workflowRun.createWorkflowRunTask).toHaveBeenCalledTimes(1);
    const call = workflowRun.createWorkflowRunTask.mock.calls[0]![0];
    expect(call.userId).toBe("u1");
    expect(call.workflowId).toBe("wf1");
    expect(call.projectId).toBe("proj_1");
    expect(call.values.prompt).toBe("猫抬头");
    expect(call.values.seed).toBeDefined();
  });

  it("生图任务终态后由后台等待回写镜头产物（对客户端透明）", async () => {
    const media = createAppMediaExecutor();
    taskRepo.findExecutionProgress.mockResolvedValue({
      error: null,
      progress: 100,
      resultImages: [{ mediaType: "image", localPath: "/api/generated/a.png" }],
      status: "SUCCEEDED",
    });
    await media.submitShotImage({ sessionId: "sess_1", shotId: "s1", workflowId: "wf1" });
    await vi.waitFor(
      () => {
        expect(workflowRepo.updateState).toHaveBeenCalled();
      },
      { timeout: 3000 },
    );
    const written = workflowRepo.updateState.mock.calls[0]![1];
    expect(written.shots[0]?.imageUrl).toBe("/api/generated/a.png");
  });

  it("生图任务失败由后台等待记日志收尾，不抛给提交方", async () => {
    const media = createAppMediaExecutor();
    taskRepo.findExecutionProgress.mockResolvedValue({
      error: "ComfyUI 拒收",
      progress: 0,
      resultImages: [],
      status: "FAILED",
    });
    const res = await media.submitShotImage({
      sessionId: "sess_1",
      shotId: "s1",
      workflowId: "wf1",
    });
    expect(res.status).toBe("submitted");
    await vi.waitFor(
      () => {
        expect(taskRepo.findExecutionProgress).toHaveBeenCalledTimes(1);
      },
      {
        timeout: 3000,
      },
    );
  });

  it("submitCompose：提交即回 compose 句柄并落活性；完成由后台段写账本", async () => {
    const media = createAppMediaExecutor();
    orchestrator.composeFinal.mockResolvedValue({
      plan: {},
      planPath: "/tmp/plan.json",
      outputPath: "/tmp/final.mp4",
    });
    const res = await media.submitCompose({ sessionId: "sess_1", render: true });
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("compose:sess_1");
    expect(activity.publishLiveActivity).toHaveBeenCalledWith(
      "sess_1",
      expect.objectContaining({ kind: "compose_final" }),
    );
    await vi.waitFor(
      async () => {
        const st = await media.getTaskStatus("compose:sess_1");
        expect(st.status).toBe("succeeded");
        expect(st.videoUrl).toBe("/tmp/final.mp4");
      },
      { timeout: 3000 },
    );
  });

  it("getTaskStatus：compose 账本先行；工作流行带 progress；缺行如实报", async () => {
    const media = createAppMediaExecutor();
    taskRepo.findExecutionProgress.mockResolvedValue({
      error: null,
      progress: 40,
      resultImages: [],
      status: "RUNNING",
    });
    const running = await media.getTaskStatus("task-9");
    expect(running.status).toBe("running");
    expect(running.progress).toBe(40);
    taskRepo.findExecutionProgress.mockResolvedValue(null);
    const missing = await media.getTaskStatus("task-none");
    expect(missing.status).toBe("failed");
    expect(missing.error).toBe("任务不存在");
  });

  it("cancelTask 走与应用任务同一取消口", async () => {
    const media = createAppMediaExecutor();
    enqueue.cancelTask.mockResolvedValue({ ok: true });
    const res = await media.cancelTask("task-1");
    expect(res.cancelled).toBe(true);
    expect(enqueue.cancelTask).toHaveBeenCalledWith("task-1");
  });
});
