import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { asRecord } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type { WorkshopMediaExecutor } from "./media-executor";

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

  getRunStatus: vi.fn(() => ({
    action: { kind: "await_approval", stage: "storyboard" },
    projectId: "p1",
    run: { status: "awaiting_approval" },
  })),
  startRun: vi.fn(() => ({
    action: { kind: "idle" },
    engineKick: "unavailable",
    projectId: "p1",
    run: { status: "running" },
    wrote: true,
  })),
  getSession: vi.fn((): unknown => ({
    characters: [{ id: "c1" }],
    shots: [
      { characterIds: ["c1"], duration: 3, id: "s1", imageUrl: "", status: "idle" },
      { characterIds: ["c1"], duration: 3, id: "s2", imageUrl: "http://img/2.png", status: "idle" },
      {
        characterIds: ["c1"],
        duration: 3,
        id: "s3",
        imageUrl: "http://img/3.png",
        status: "stale",
      },
      {
        characterIds: ["c1"],
        duration: 3,
        id: "boom",
        imageUrl: "http://img/boom.png",
        status: "stale",
      },
    ],
  })),
  generateImage: vi.fn(() => ({ url: "http://img/fallback.png" })),
  submitVideo: vi.fn((): Record<string, unknown> => ({ remoteTaskId: "remote-1" })),
  pollVideo: vi.fn(() => ({ pending: false, url: "http://v/1.mp4" })),
  composeFinal: vi.fn(() => ({ status: "succeeded" })),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  if (!Array.isArray(content)) {
    return "";
  }
  const first = asRecord(content[0]);
  return typeof first?.["text"] === "string" ? first["text"] : "";
}

function jsonOf(result: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(textOf(result));
  return asRecord(parsed) ?? {};
}

async function connect(media?: WorkshopMediaExecutor) {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer(media ? { media } : {});
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "batch-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function makeMedia() {
  return {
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
    compose: vi.fn(() => Promise.resolve({ status: "succeeded" as const })),
    getTaskStatus: vi.fn((taskId: string) => {
      if (taskId === "t-fail") {
        return Promise.resolve({ error: "炸了", status: "failed" as const, taskId });
      }
      return Promise.resolve({ status: "succeeded" as const, taskId });
    }),
    getVideoStatus: vi.fn(({ shotId }: { sessionId: string; shotId: string }) =>
      Promise.resolve(
        shotId === "s1"
          ? { pending: true, status: "running" as const, taskId: "v1" }
          : { pending: false, status: "succeeded" as const, taskId: "v2", url: "http://v/2.mp4" },
      ),
    ),
    renderShotImage: vi.fn(() => Promise.resolve({ status: "failed" as const })),
    renderShotVideo: vi.fn(() => Promise.resolve({ status: "submitted" as const, taskId: "v1" })),
    startRun: vi.fn(() =>
      Promise.resolve({
        action: { kind: "await_approval" as const, stage: "storyboard" as const },
        engineKick: "kicked" as const,
        projectId: "p1",
        run: normalizeProductionRun({ status: "running" }),
        wrote: true,
      }),
    ),
    submitCompose: vi.fn(() => Promise.resolve({ status: "submitted" as const, taskId: "c1" })),
    submitShotImage: vi.fn((input: { shotId?: string | undefined }) =>
      Promise.resolve(
        input.shotId === "boom"
          ? { error: "提交炸了", status: "failed" as const }
          : { status: "submitted" as const, taskId: `t-${input.shotId ?? "x"}` },
      ),
    ),
  };
}

describe("工坊 MCP 批量与跑到下一停点复合工具", () => {
  beforeEach(() => {
    orchestrator.getSession.mockClear();
    orchestrator.getRunStatus.mockClear();
    orchestrator.startRun.mockClear();
  });

  it("generate_image 支持 only:missing 过滤并逐镜提交", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", only: "missing" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    expect(media.submitShotImage).toHaveBeenCalledTimes(1);
    expect(media.submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ force: false, sessionId: "sess_1", shotId: "s1" }),
    );
    const ok = Array.isArray(data["ok"]) ? data["ok"] : [];
    expect(ok[0]).toMatchObject({ shotId: "s1", taskId: "t-s1" });
    expect(data["failed"]).toEqual([]);
  });

  it("generate_image 批量按 shotIds + only:stale 过滤、保留缺失与失败明细", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: {
        sessionId: "sess_1",
        only: "stale",
        shotIds: ["s3", "nope", "s1", "boom"],
      },
    });
    expect(result.isError, textOf(result)).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("NOT_FOUND");
    expect(data["error"]).toBe("镜头不存在");
    expect(media.submitShotImage).toHaveBeenCalledTimes(2);
    expect(media.submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ force: true, shotId: "s3" }),
    );
    expect(media.submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ force: true, shotId: "boom" }),
    );
    expect(data["ok"]).toEqual([expect.objectContaining({ shotId: "s3" })]);
    expect(data["failed"]).toEqual([
      { error: "镜头不存在", shotId: "nope" },
      { error: "提交炸了", shotId: "boom" },
    ]);
  });

  it("submit_video 批量按 stale 选出镜头并透传 force", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_submit_video",
      arguments: { sessionId: "sess_1", only: "stale" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(media.renderShotVideo).toHaveBeenCalledTimes(2);
    expect(media.renderShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({ force: true, sessionId: "sess_1", shotId: "s3" }),
    );
    expect(media.renderShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({ force: true, sessionId: "sess_1", shotId: "boom" }),
    );
    const data = jsonOf(result);
    const ok = Array.isArray(data["ok"]) ? data["ok"] : [];
    expect(ok).toHaveLength(2);
    expect(ok[0]).toMatchObject({
      shotId: "s3",
      taskId: "v1",
      pollWith: "workshop_poll_video",
    });
    expect(data["failed"]).toEqual([]);
    expect(String(data["note"])).toContain("workshop_poll_video");
  });

  it("submit_video 批量把可选参数透传给 media executor（含 videoSize）", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_submit_video",
      arguments: {
        sessionId: "sess_1",
        shotIds: ["s1"],
        channel: "comfyui",
        duration: 5,
        seed: 42,
        ratio: "16:9",
        clarity: "1080p",
        continuityFromShotId: "s0",
        useLipSync: true,
        frames: 81,
        fps: 16,
      },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const raw: unknown = vi.mocked(media.renderShotVideo).mock.lastCall;
    const call = asRecord(Array.isArray(raw) ? raw[0] : undefined) ?? {};
    expect(call).toMatchObject({
      sessionId: "sess_1",
      shotId: "s1",
      channel: "comfyui",
      duration: 5,
      seed: 42,
      continuityFromShotId: "s0",
      useLipSync: true,
      frames: 81,
      fps: 16,
    });
    const size = asRecord(call["size"]);
    expect(typeof size?.["ratio"] === "string" ? size["ratio"] : "").toContain("16:9");
  });

  it("submit_video 无媒体执行器时 status:failed 归入 failed 并保留原始错误", async () => {
    orchestrator.submitVideo.mockReturnValueOnce({
      status: "failed",
      error: "缺少视频类工作流（videoWorkflowId）",
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_submit_video",
      arguments: { sessionId: "sess_1", shotIds: ["s1"] },
    });
    expect(result.isError, textOf(result)).toBe(true);
    const data = jsonOf(result);
    expect(data["error"]).toBe("缺少视频类工作流（videoWorkflowId）");
    expect(data["failed"]).toEqual([
      { shotId: "s1", error: "缺少视频类工作流（videoWorkflowId）" },
    ]);
    expect(data["ok"]).toEqual([]);
  });

  it("poll_task 批量逐项汇总 ok / failed", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_poll_task",
      arguments: { taskIds: ["t-ok", "t-fail"], waitSeconds: 1 },
    });
    expect(result.isError, textOf(result)).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("EXECUTION_FAILED");
    expect(data["error"]).toBe("炸了");
    expect(data["ok"]).toEqual([{ status: "succeeded", taskId: "t-ok" }]);
    expect(data["failed"]).toEqual([{ error: "炸了", taskId: "t-fail" }]);
    expect(data["pending"]).toEqual([]);
  });

  it("poll_video 批量逐项汇总 ok / pending", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_poll_video",
      arguments: { sessionId: "sess_1", shotIds: ["s1", "s2"] },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    expect(data["ok"]).toEqual([expect.objectContaining({ shotId: "s2" })]);
    expect(data["pending"]).toEqual([
      expect.objectContaining({ shotId: "s1", pending: true, nextPollSeconds: 5 }),
    ]);
    expect(data["failed"]).toEqual([]);
    expect(String(data["note"])).toContain("workshop_poll_video");
  });

  it("poll_video 单个支持 waitSeconds 有界等待，超时回 pending 与建议间隔而不是失败", async () => {
    const media = makeMedia();
    let s2Calls = 0;
    media.getVideoStatus.mockImplementation(({ shotId }: { sessionId: string; shotId: string }) => {
      if (shotId === "s1") {
        return Promise.resolve({
          pending: true,
          progress: 40,
          status: "running" as const,
          taskId: "v1",
        });
      }
      s2Calls += 1;
      return Promise.resolve(
        s2Calls === 1
          ? { pending: true, progress: 20, status: "running" as const, taskId: "v2" }
          : {
              pending: false,
              status: "succeeded" as const,
              taskId: "v2",
              url: "http://v/2.mp4",
            },
      );
    });
    const client = await connect(media);
    const done = await client.callTool({
      name: "workshop_poll_video",
      arguments: { sessionId: "sess_1", shotId: "s2", waitSeconds: 2 },
    });
    expect(done.isError, textOf(done)).toBeFalsy();
    expect(jsonOf(done)).toMatchObject({
      status: "succeeded",
      taskId: "v2",
      url: "http://v/2.mp4",
    });

    const pending = await client.callTool({
      name: "workshop_poll_video",
      arguments: { sessionId: "sess_1", shotId: "s1", waitSeconds: 0 },
    });
    expect(pending.isError, textOf(pending)).toBeFalsy();
    expect(jsonOf(pending)).toMatchObject({
      pending: true,
      progress: 40,
      status: "running",
      nextPollSeconds: 5,
    });
    expect(textOf(pending)).toContain("仍在进行");
    expect(textOf(pending)).toContain("workshop_poll_video");
  });

  it("poll_video 批量支持 waitSeconds 有界等待到全部终态", async () => {
    const media = makeMedia();
    const calls = new Map<string, number>();
    media.getVideoStatus.mockImplementation(({ shotId }: { sessionId: string; shotId: string }) => {
      const count = (calls.get(shotId) ?? 0) + 1;
      calls.set(shotId, count);
      if (shotId === "s1" && count === 1) {
        return Promise.resolve({
          pending: true,
          progress: 10,
          status: "running" as const,
          taskId: "v1",
        });
      }
      return Promise.resolve({
        pending: false,
        status: "succeeded" as const,
        taskId: `v-${shotId}`,
        url: `http://v/${shotId}.mp4`,
      });
    });
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_poll_video",
      arguments: { sessionId: "sess_1", shotIds: ["s1", "s2"], waitSeconds: 1 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    expect(data["ok"]).toHaveLength(2);
    expect(data["pending"]).toEqual([]);
    expect(calls.get("s1")).toBe(2);
    expect(calls.get("s2")).toBe(1);
  });

  it("run_to_next_stop 经应用执行器 startRun 并回传停点状态", async () => {
    const media = makeMedia();
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_run_to_next_stop",
      arguments: {
        sessionId: "sess_1",
        approvalMode: "auto",
        skillSlug: "anime-cel-tv",
        waitSeconds: 5,
      },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(media.startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalMode: "auto",
        sessionId: "sess_1",
        skillSlug: "anime-cel-tv",
      }),
    );
    expect(orchestrator.getRunStatus).toHaveBeenCalledWith("sess_1");
    const data = jsonOf(result);
    expect(data["outcome"]).toBe("awaiting_approval");
    expect(data["pending"]).toBe(false);
    expect(data["engineKick"]).toBe("kicked");
    expect(data["reusedExistingRun"]).toBe(false);
  });

  it("run 运行中再次调用 run_to_next_stop 不重启 run、保留 runId 与审批裁决，pending 指向状态续等", async () => {
    const media = makeMedia();
    const existing = normalizeProductionRun({
      status: "running",
      runId: "run-existing",
      clipDecisions: { s1: { decision: "approved", reason: "" } },
      draftApproved: true,
      composeApproved: true,
    });
    orchestrator.getRunStatus
      .mockReturnValueOnce({
        action: { kind: "await_approval", stage: "storyboard" },
        projectId: "p1",
        run: existing,
      })
      .mockReturnValueOnce({
        action: { kind: "await_approval", stage: "storyboard" },
        projectId: "p1",
        run: existing,
      });
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_run_to_next_stop",
      arguments: { sessionId: "sess_1", waitSeconds: 1 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(media.startRun).not.toHaveBeenCalled();
    expect(orchestrator.startRun).not.toHaveBeenCalled();
    const data = jsonOf(result);
    expect(data["pending"]).toBe(true);
    expect(data["reusedExistingRun"]).toBe(true);
    expect(data["run"]).toMatchObject({
      status: "running",
      runId: "run-existing",
      draftApproved: true,
      composeApproved: true,
      clipDecisions: { s1: { decision: "approved", reason: "" } },
    });
    expect(data["note"]).toContain("workshop_get_run_status(wait=true");
    expect(data["note"]).not.toContain("再次调用 workshop_run_to_next_stop");
  });

  it("get_session 默认投影为镜头摘要并支持分页", async () => {
    orchestrator.getSession.mockReturnValueOnce({
      characters: [],
      idea: "猫",
      meta: { logline: "", scriptMarkdown: "# 长剧本", title: "片", tone: "", type: "short_video" },
      projectId: "p1",
      scenes: [],
      shots: [
        { id: "s1", imageUrl: "http://i/1.png", status: "done" },
        { id: "s2", clipUrl: "http://v/2.mp4", status: "done" },
      ],
      stage: "storyboard",
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_get_session",
      arguments: { sessionId: "sess_1", include: ["shots"], shotLimit: 1, shotOffset: 0 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    const shots = Array.isArray(data["shots"]) ? data["shots"] : [];
    expect(shots).toHaveLength(1);
    expect(shots[0]).toMatchObject({ hasImage: true, id: "s1" });
    expect(data["hasMore"]).toBe(true);
    expect(textOf(result)).not.toContain("# 长剧本");
  });
});
