/**
 * 工坊 MCP 媒体面：提交即回 + poll_task 有界等待。
 * 这一组判「注入媒体执行器后，媒体工具走 submit/poll 两段」的翻译关系；
 * 工具面表格与 orchestrator 翻译判据在 workshop-mcp.test.ts，scaffold（orchestrator 桩）就近自持。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type { RenderShotVideoResult, SubmitTaskResult } from "./media-executor";

const orchestrator = vi.hoisted(() => ({
  readProjectWorkflowDefaultsByProjectId: vi.fn(() => ({
    imageWorkflowId: "",
    videoWorkflowId: "",
    lipSyncWorkflowId: "",
    ttsWorkflowId: "",
  })),
  getProjectOwnerByProjectId: vi.fn(() => ({ id: "proj_1", name: "P", userId: "u1" })),
  getOwnedWorkflowTemplateById: vi.fn(async () => ({
    id: "wf_img",
    name: "出图流",
    taskType: "T2I",
  })),
  upsertProjectWorkflowDefaultsByProjectId: vi.fn(() => undefined),

  generateImage: vi.fn(() => ({ taskId: "t1" })),
  submitVideo: vi.fn(() => ({ clipTaskId: "ct1" })),
  pollVideo: vi.fn(() => ({ status: "done" })),
  composeFinal: vi.fn(() => ({ filmUrl: "/api/generated/f.mp4" })),
  getSession: vi.fn(() => ({
    characters: [{ id: "c1" }],
    idea: "",
    meta: { logline: "", scriptMarkdown: "", title: "", tone: "", type: "" },
    projectId: "p1",
    scenes: [],
    shots: [
      { characterIds: ["c1"], duration: 3, id: "s1", imageUrl: "", status: "idle" },
      {
        characterIds: ["c1"],
        duration: 3,
        id: "s2",
        imageUrl: "http://img/s2.png",
        status: "stale",
      },
    ],
    stage: "storyboard",
  })),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
/* 生效表换桩：判据不随本机 data/size-presets.json 漂移。 */
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

const SESSION = { sessionId: "sess_1" };

/** MCP 的失败是结果信封（isError）而不是抛异常，取回文本便于断言。 */
function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  if (!isUnknownArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = asRecord(part)?.["text"];
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

describe("工坊 MCP 媒体面：提交即回 + poll_task", () => {
  it("注入媒体执行器时，生图/合成走提交即回（submitShotImage/submitCompose），poll_task 有界等待", async () => {
    resetCalls();
    let pollCalls = 0;
    let pollMode: "flip" | "running" = "flip";
    const media = {
      submitShotImage: vi.fn(() =>
        Promise.resolve({ status: "submitted" as const, taskId: "task-1" }),
      ),
      /* 接口要求全量在场：阻塞版（UI 的 tRPC 面用）在 MCP 工具面已不被调到，
       * 存根只为满足 WorkshopMediaExecutor 形状。 */
      renderShotImage: vi.fn(() =>
        Promise.resolve({
          status: "succeeded" as const,
          imageUrl: "http://img/app.png",
          taskId: "task-1",
        }),
      ),
      renderShotVideo: vi.fn((): Promise<RenderShotVideoResult> =>
        Promise.resolve({ status: "submitted", taskId: "task-v1" }),
      ),
      startRun: vi.fn(() =>
        Promise.resolve({
          action: { kind: "idle" as const },
          engineKick: "unavailable" as const,
          projectId: "p1",
          run: normalizeProductionRun(null),
          wrote: true,
        }),
      ),
      submitCompose: vi.fn((): Promise<SubmitTaskResult> =>
        Promise.resolve({ status: "submitted" as const, taskId: "compose:sess_1" }),
      ),
      compose: vi.fn(() =>
        Promise.resolve({ status: "succeeded" as const, planPath: "/tmp/plan.json" }),
      ),
      getVideoStatus: vi.fn(() =>
        Promise.resolve({
          taskId: "task-v1",
          status: "running" as const,
          pending: true,
        }),
      ),
      getTaskStatus: vi.fn(() => {
        pollCalls += 1;
        return Promise.resolve(
          pollMode === "running" || pollCalls === 1
            ? ({ taskId: "task-1", status: "running", progress: 10 } as const)
            : ({
                taskId: "task-1",
                status: "succeeded",
                imageUrl: "/api/generated/a.png",
              } as const),
        );
      }),
      reviewScript: vi.fn(() => Promise.resolve({ verdict: { pass: true }, history: [] })),
      reviseScript: vi.fn(() => Promise.resolve({ markdown: "" })),
      reviewShot: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      reviewShotImageReview: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      reviewCharacter: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      autoselectShot: vi.fn(() =>
        Promise.resolve({ winnerTaskId: "t1", winnerImageUrl: "", candidates: [] }),
      ),
      regenerateShot: vi.fn(() => Promise.resolve({ ok: true })),

      cancelTask: vi.fn(() => Promise.resolve({ cancelled: true })),
    };
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const local = new Client({ name: "media-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), local.connect(clientSide)]);

    const img = await local.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1", workflowId: "wf-1" },
    });
    expect(img.isError, textOf(img)).toBeFalsy();
    expect(media.submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess_1", shotId: "s1", workflowId: "wf-1" }),
    );
    /* 回包带 taskId 与「别在本次调用里等出图」的指引。 */
    const imgText = textOf(img);
    expect(imgText).toContain("task-1");
    expect(imgText).toContain("workshop_poll_task");
    expect(orchestrator.generateImage).not.toHaveBeenCalled();

    const vid = await local.callTool({
      name: "workshop_submit_video",
      arguments: { ...SESSION, shotId: "s1" },
    });
    expect(vid.isError, textOf(vid)).toBeFalsy();
    expect(media.renderShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess_1", shotId: "s1" }),
    );
    expect(orchestrator.submitVideo).not.toHaveBeenCalled();
    const vidText = textOf(vid);
    expect(vidText).toContain("task-v1");
    expect(vidText).toContain("pollWith");
    expect(vidText).toContain("workshop_poll_video");
    expect(vidText).toContain("workshop_poll_task");

    media.renderShotVideo.mockResolvedValueOnce({
      status: "failed",
      error: "缺少视频类工作流（videoWorkflowId）",
    });
    const vidFailed = await local.callTool({
      name: "workshop_submit_video",
      arguments: { ...SESSION, shotId: "s1" },
    });
    expect(vidFailed.isError, textOf(vidFailed)).toBe(true);
    expect(textOf(vidFailed)).toContain("缺少视频类工作流");
    expect(textOf(vidFailed)).not.toContain("pollWith");

    const comp = await local.callTool({
      name: "workshop_compose_final",
      arguments: { ...SESSION, resolution: "4k", fps: 30 },
    });
    expect(comp.isError, textOf(comp)).toBeFalsy();
    expect(media.submitCompose).toHaveBeenCalledWith(
      expect.objectContaining({ fps: 30, resolution: "4k", sessionId: "sess_1" }),
    );
    expect(orchestrator.composeFinal).not.toHaveBeenCalled();
    expect(textOf(comp)).toContain("compose:sess_1");

    /* 提交前预检失败：直接回错误信封，不补「已提交」说明，也不给 taskId。 */
    media.submitCompose.mockResolvedValueOnce({
      error: "没有可合成的镜头：请先完成分镜与视频片段",
      missingShots: [],
      status: "failed",
    });
    const rejected = await local.callTool({
      name: "workshop_compose_final",
      arguments: { ...SESSION, render: true },
    });
    expect(rejected.isError, textOf(rejected)).toBe(true);
    expect(textOf(rejected)).toContain("没有可合成的镜头");
    expect(textOf(rejected)).not.toContain("合成已提交");

    /* poll_task：首轮 running、次轮 succeeded ⇒ 返回成功（不是 pending）。 */
    const done = await local.callTool({
      name: "workshop_poll_task",
      arguments: { ...SESSION, taskId: "task-1", waitSeconds: 5 },
    });
    expect(done.isError, textOf(done)).toBeFalsy();
    expect(media.getTaskStatus).toHaveBeenCalledWith("task-1");
    expect(textOf(done)).toContain("succeeded");
    expect(textOf(done)).not.toContain("仍在进行");

    /* poll_task：一直 running ⇒ 到点回 pending + 进度，**超时不折成失败**。 */
    pollMode = "running";
    const pending = await local.callTool({
      name: "workshop_poll_task",
      arguments: { ...SESSION, taskId: "task-1", waitSeconds: 1 },
    });
    expect(pending.isError, textOf(pending)).toBeFalsy();
    expect(textOf(pending)).toContain("running");
    expect(textOf(pending)).toContain("仍在进行");
  });

  it("没注入媒体执行器时，poll_task 不注册（降级直投面没有统一句柄可等）", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const local = new Client({ name: "no-media-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), local.connect(clientSide)]);
    const listed = await local.listTools();
    const names = listed.tools.map((tool) => tool.name);
    expect(names).toContain("workshop_generate_image");
    expect(names).not.toContain("workshop_poll_task");
    expect(names).not.toContain("workshop_cancel_task");
  });
});

function resetCalls(): void {
  for (const fn of Object.values(orchestrator)) {
    fn.mockClear();
  }
}
