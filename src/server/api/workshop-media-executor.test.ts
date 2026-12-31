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
        clipUrl?: string;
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
          clipUrl?: string;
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
  createWorkflowRunTask: vi.fn<
    (input: RunWorkflowInput) => Promise<{
      taskId: string;
      taskType: string;
      warnings?: Array<string>;
      workflowName: string;
    }>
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
  createFilmFromProject: vi.fn<(input: unknown) => Promise<{ id: string }>>(),
  startFilm:
    vi.fn<
      (
        id: string,
        opts?: { skipCompose?: boolean },
      ) => Promise<{ warnings?: Array<string> } | undefined>
    >(),
}));
const workshopCompose = vi.hoisted(() => ({
  runWorkshopCompose: vi.fn<
    (args: {
      input: {
        encodeProfile?: "master" | "review";
        fps?: number;
        interpolate?: boolean;
        resolution?: string;
        strict?: boolean;
        title?: string;
      };
      plan: unknown;
      planPath: string;
      projectId: string;
      sessionId: string;
      userId: string;
    }) => Promise<{
      error?: string;
      filmId?: string;
      missingShots: Array<{ order: number; reason: string; shotId: string }>;
      outputPath?: string;
      planPath: string;
      renderNote?: string;
      status: "failed" | "succeeded";
    }>
  >(),
}));
const enqueue = vi.hoisted(() => ({
  cancelTask: vi.fn<(taskId: string) => Promise<unknown>>(),
}));
const prodBridge = vi.hoisted(() => ({ readProductionRunRow: vi.fn() }));
const coreRepo = vi.hoisted(() => ({
  filmRepository: { findById: vi.fn((): Promise<unknown> => Promise.resolve(null)) },
  filmShotRepository: { listByFilm: vi.fn((): Promise<Array<unknown>> => Promise.resolve([])) },
}));
vi.mock("~/lib/core/repository-task", () => ({ taskRepository: taskRepo }));
vi.mock("~/server/workshop/repository", () => workflowRepo);
vi.mock("~/lib/core/repository-production", () => ({ productionRepository: productionRepo }));
vi.mock("~/lib/workshop/workflow-run.server", () => workflowRun);
vi.mock("~/server/workshop/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory07(orchestrator),
);
vi.mock("~/server/workshop/orchestrator-activity", () => activity);
vi.mock("~/server/film/orchestrator", () => film);
vi.mock("~/server/film/workshop-compose", () => workshopCompose);
vi.mock("~/lib/core/repository", () => coreRepo);
vi.mock("~/server/workshop/production-bridge", () => prodBridge);
vi.mock("~/lib/comfyui/enqueue", () => enqueue);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory52(),
);
import { createAppMediaExecutor } from "./workshop-media-executor";

function sessionState() {
  return {
    id: "sess_1",
    projectId: "proj_1",
    meta: {
      logline: "",
      negativeExtra: "",
      title: "",
      tone: "",
      type: "short_video",
      visualBible: "",
    },
    characters: [],
    shots: [{ id: "s1", description: "猫抬头", imageUrl: "", status: "todo" }],
  };
}
describe("app media executor：提交即回两段（ISSUE 7032）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workflowRepo.getSession.mockResolvedValue(sessionState());
    productionRepo.getByProjectId.mockResolvedValue({ userId: "u1" });
    prodBridge.readProductionRunRow.mockResolvedValue({
      run: {},
      workflowDefaults: { imageWorkflowId: "wf1", videoWorkflowId: "wf-video" },
    });
    coreRepo.filmRepository.findById.mockResolvedValue(null);
    coreRepo.filmShotRepository.listByFilm.mockResolvedValue([]);
    orchestrator.composeFinal.mockResolvedValue({
      plan: {
        exportedAt: "",
        project: "猫",
        segments: [
          {
            clipUrl: "/api/generated/clips/s1.mp4",
            dialogue: "",
            durationSec: 3,
            imageUrl: null,
            motion: "medium",
            order: 1,
            prompt: "猫抬头",
            scene: "场景",
            shotId: "s1",
            shotType: "medium",
            transition: "cut",
          },
        ],
        totalDurationSec: 3,
        totalShots: 1,
      },
      planPath: "/tmp/plan.json",
    });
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
    expect(call.values.prompt).toContain("猫抬头");
    expect(call.values.seed).toBeDefined();
  });

  it("submitShotImage：入队有未生效参数时 MCP 回包透传 warnings", async () => {
    workflowRun.createWorkflowRunTask.mockResolvedValueOnce({
      taskId: "task-warn",
      taskType: "image",
      workflowName: "文生图",
      warnings: ["负向提示词未生效"],
    });
    const media = createAppMediaExecutor();
    const res = await media.submitShotImage({
      sessionId: "sess_1",
      shotId: "s1",
      workflowId: "wf1",
    });
    expect(res.status).toBe("submitted");
    expect(res.warnings).toEqual(["负向提示词未生效"]);
  });

  it("renderShotVideo：成片管线入队有未生效参数时透传 warnings", async () => {
    film.createFilmFromProject.mockResolvedValueOnce({ id: "film-warn" });
    film.startFilm.mockResolvedValueOnce({ warnings: ["负向提示词未生效"] });
    const media = createAppMediaExecutor();
    const res = await media.renderShotVideo({ sessionId: "sess_1", shotId: "s1" });
    expect(res).toEqual({
      status: "submitted",
      taskId: "film-warn",
      pollWith: "workshop_poll_video",
      warnings: ["负向提示词未生效"],
      promptDialect: "natural",
      promptDialectReason: "未声明方言且无法从底模族推断，按通用英文短句处理",
      promptDialectSource: "default",
    });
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
    workshopCompose.runWorkshopCompose.mockResolvedValue({
      filmId: "film_1",
      missingShots: [],
      outputPath: "/tmp/final.mp4",
      planPath: "/tmp/plan.json",
      status: "succeeded",
    });
    const res = await media.submitCompose({
      encodeProfile: "review",
      fps: 30,
      interpolate: true,
      render: true,
      resolution: "2k",
      sessionId: "sess_1",
    });
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("compose:sess_1");
    expect(activity.publishLiveActivity).toHaveBeenCalledWith(
      "sess_1",
      expect.objectContaining({ kind: "compose_final" }),
    );
    await vi.waitFor(
      () => {
        expect(workshopCompose.runWorkshopCompose).toHaveBeenCalled();
      },
      { timeout: 3000 },
    );
    const passed = workshopCompose.runWorkshopCompose.mock.calls[0]?.[0];
    expect(passed?.planPath).toBe("/tmp/plan.json");
    expect(passed?.projectId).toBe("proj_1");
    expect(passed?.userId).toBe("u1");
    expect(passed?.input.encodeProfile).toBe("review");
    expect(passed?.input.fps).toBe(30);
    expect(passed?.input.interpolate).toBe(true);
    expect(passed?.input.resolution).toBe("2k");
    await vi.waitFor(
      async () => {
        const st = await media.getTaskStatus("compose:sess_1");
        expect(st.status).toBe("succeeded");
        expect(st.videoUrl).toBe("/tmp/final.mp4");
        expect(st.filmId).toBe("film_1");
      },
      { timeout: 3000 },
    );
  });

  it("submitCompose：零镜头会话在提交前同步失败，不建任务、不落活性", async () => {
    const media = createAppMediaExecutor();
    orchestrator.composeFinal.mockResolvedValueOnce({
      plan: {
        exportedAt: "",
        project: "空会话",
        segments: [],
        totalDurationSec: 0,
        totalShots: 0,
      },
      planPath: "/tmp/empty-plan.json",
    });
    const res = await media.submitCompose({ render: true, sessionId: "sess_zero" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("没有可合成的镜头");
    expect(res.taskId).toBeUndefined();
    expect(activity.publishLiveActivity).not.toHaveBeenCalled();
    expect(workshopCompose.runWorkshopCompose).not.toHaveBeenCalled();
    taskRepo.findExecutionProgress.mockResolvedValueOnce(null);
    const st = await media.getTaskStatus("compose:sess_zero");
    expect(st).toEqual({ error: "任务不存在", status: "failed", taskId: "compose:sess_zero" });
  });

  it("submitCompose：strict 下缺片段在提交前同步失败并回传 missingShots", async () => {
    const media = createAppMediaExecutor();
    orchestrator.composeFinal.mockResolvedValueOnce({
      plan: {
        exportedAt: "",
        project: "缺片段",
        segments: [
          {
            clipUrl: null,
            dialogue: "",
            durationSec: 3,
            imageUrl: null,
            motion: "medium",
            order: 1,
            prompt: "猫抬头",
            scene: "场景",
            shotId: "s1",
            shotType: "medium",
            transition: "cut",
          },
        ],
        totalDurationSec: 3,
        totalShots: 1,
      },
      planPath: "/tmp/gap-plan.json",
    });
    const res = await media.submitCompose({ render: true, sessionId: "sess_gap" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("缺镜，无法合成成片");
    expect(res.error).toContain("第 1 镜（s1）：没有视频片段");
    expect(res.missingShots).toEqual([expect.objectContaining({ order: 1, shotId: "s1" })]);
    expect(activity.publishLiveActivity).not.toHaveBeenCalled();
    expect(workshopCompose.runWorkshopCompose).not.toHaveBeenCalled();
  });

  it("submitCompose：应用成片管线报缺镜时账本保留镜号与原因", async () => {
    const media = createAppMediaExecutor();
    workshopCompose.runWorkshopCompose.mockResolvedValue({
      error: "缺镜，无法合成成片：第 2 镜（s2）：没有视频片段",
      missingShots: [{ order: 2, reason: "没有视频片段", shotId: "s2" }],
      planPath: "/tmp/plan.json",
      status: "failed",
    });
    const res = await media.submitCompose({ render: true, sessionId: "sess_1" });
    expect(res.status).toBe("submitted");
    await vi.waitFor(
      async () => {
        const st = await media.getTaskStatus("compose:sess_1");
        expect(st.status).toBe("failed");
        expect(st.error).toContain("第 2 镜");
        expect(st.missingShots).toEqual([{ order: 2, reason: "没有视频片段", shotId: "s2" }]);
      },
      { timeout: 3000 },
    );
  });

  it("compose（阻塞版）返回应用成片结果的 filmId 与 outputPath", async () => {
    const media = createAppMediaExecutor();
    workshopCompose.runWorkshopCompose.mockResolvedValue({
      filmId: "film_2",
      missingShots: [],
      outputPath: "/api/generated/films/film_2.mp4",
      planPath: "/tmp/plan.json",
      status: "succeeded",
    });
    const result = await media.compose({
      fps: 24,
      render: true,
      resolution: "1080p",
      sessionId: "sess_1",
    });
    expect(result).toEqual(
      expect.objectContaining({
        filmId: "film_2",
        outputPath: "/api/generated/films/film_2.mp4",
        status: "succeeded",
      }),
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

  it("getVideoStatus：按镜头读取视频状态", async () => {
    workflowRepo.getSession.mockResolvedValue({
      ...sessionState(),
      shots: [
        {
          id: "s1",
          description: "猫抬头",
          imageUrl: "",
          status: "todo",
          clipUrl: "http://video.mp4",
        },
      ],
    });
    const media = createAppMediaExecutor();
    const res = await media.getVideoStatus({ sessionId: "sess_1", shotId: "s1" });
    expect(res.status).toBe("succeeded");
    expect(res.url).toBe("http://video.mp4");
  });
});
