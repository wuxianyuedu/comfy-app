/**
 * 应用内工坊音频执行器：音色目录、逐镜 TTS 合成与音频上传。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  audioSettings: { readAudioSettings: vi.fn() },
  orchestratorAudio: { setShotAudio: vi.fn() },
  taskRepo: { findExecutionProgress: vi.fn() },
  templateRepo: { listByUser: vi.fn() },
  workflowRun: {
    createWorkflowRunTask:
      vi.fn<
        (input: {
          projectId: string;
          userId: string;
          values: Record<string, unknown>;
          workflowId: string;
        }) => Promise<{ taskId: string }>
      >(),
  },
  workshopRepo: { getSession: vi.fn(), listSessions: vi.fn() },
}));

vi.mock("~/lib/core/repository", () => ({
  taskRepository: deps.taskRepo,
  workflowTemplateRepository: deps.templateRepo,
}));
vi.mock("~/lib/workshop/workflow-run.server", () => deps.workflowRun);
vi.mock("~/server/workshop/audio-settings", () => deps.audioSettings);
vi.mock("~/server/workshop/orchestrator-audio", () => deps.orchestratorAudio);
vi.mock("~/server/workshop/repository", () => deps.workshopRepo);

import { createAudioMediaMethods } from "./workshop-audio-executor";

const owner = vi.fn(() => Promise.resolve({ projectId: "proj_1", userId: "u1" }));

function sessionWithShot() {
  return {
    characters: [{ id: "c1", voice: { dialect: "粤语" }, voiceId: "v-char" }],
    id: "sess_1",
    projectId: "proj_1",
    shots: [
      {
        characterIds: ["c1"],
        description: "抬头",
        dialogue: "你好世界",
        id: "s1",
      },
    ],
  };
}

let tempDir = "";
let previousGeneratedRoot: string | undefined;

beforeEach(async () => {
  vi.clearAllMocks();
  previousGeneratedRoot = process.env["COMFYAPP_GENERATED_ROOT"];
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "workshop-audio-executor-"));
  process.env["COMFYAPP_GENERATED_ROOT"] = tempDir;
  owner.mockResolvedValue({ projectId: "proj_1", userId: "u1" });
  deps.workshopRepo.getSession.mockResolvedValue(sessionWithShot());
  deps.workshopRepo.listSessions.mockResolvedValue([]);
  deps.audioSettings.readAudioSettings.mockResolvedValue({
    bgm: null,
    subtitles: { language: "zh-CN", on: true, wordLevel: false },
  });
  deps.orchestratorAudio.setShotAudio.mockResolvedValue({ id: "s1" });
  deps.templateRepo.listByUser.mockResolvedValue([]);
});

afterEach(async () => {
  if (previousGeneratedRoot === undefined) {
    delete process.env["COMFYAPP_GENERATED_ROOT"];
  } else {
    process.env["COMFYAPP_GENERATED_ROOT"] = previousGeneratedRoot;
  }
  await fs.rm(tempDir, { force: true, recursive: true });
});

describe("工坊音频执行器：listVoices", () => {
  it("只保留启用且名称/类型命中 TTS 的工作流，并列出可用 BGM 曲目", async () => {
    const bgmDir = path.join(tempDir, "films", "bgm");
    await fs.mkdir(path.join(bgmDir, "sub.mp3"), { recursive: true });
    await Promise.all([
      fs.writeFile(path.join(bgmDir, "b.mp3"), "b"),
      fs.writeFile(path.join(bgmDir, "a.wav"), "a"),
      fs.writeFile(path.join(bgmDir, "note.txt"), "x"),
    ]);
    deps.templateRepo.listByUser.mockResolvedValue([
      { enabled: true, id: "wf-1", name: "配音工作流", taskType: "TTS" },
      { enabled: false, id: "wf-2", name: "停用配音", taskType: "TTS" },
      { enabled: true, id: "wf-3", name: "文生图", taskType: "image" },
    ]);
    const media = createAudioMediaMethods(owner);
    const catalog = await media.listVoices({ sessionId: "sess_1" });
    expect(catalog.ttsWorkflows).toEqual([{ id: "wf-1", name: "配音工作流", taskType: "TTS" }]);
    expect(catalog.bgmTracks).toEqual(["a.wav", "b.mp3"]);
  });

  it("会话归属解析失败时回落到会话列表找 userId", async () => {
    const brokenOwner = vi.fn(() => Promise.reject(new Error("no project")));
    deps.workshopRepo.listSessions.mockResolvedValue([{ id: "sess_1", userId: "u2" }]);
    deps.templateRepo.listByUser.mockResolvedValue([
      { enabled: true, id: "wf-2", name: "Speech", taskType: "audio" },
    ]);
    const media = createAudioMediaMethods(brokenOwner);
    const catalog = await media.listVoices({ sessionId: "sess_1" });
    expect(deps.templateRepo.listByUser).toHaveBeenCalledWith("u2");
    expect(catalog.ttsWorkflows.map((wf) => wf.id)).toEqual(["wf-2"]);
  });

  it("汇总 TTS 工作流 IO 里的音色枚举成 voiceCatalog，同 id 合并来源工作流", async () => {
    deps.templateRepo.listByUser.mockResolvedValue([
      {
        enabled: true,
        id: "wf-1",
        name: "配音工作流",
        taskType: "TTS",
        workflowIO: {
          voice: {
            defaultValue: "女声A",
            direction: "input",
            kind: "widget",
            name: "voice",
            nodeId: "1",
            options: ["女声A", "男声B"],
          },
        },
      },
      {
        enabled: true,
        id: "wf-2",
        name: "Speech",
        taskType: "audio",
        workflowIO: {
          timbre: {
            direction: "input",
            kind: "widget",
            name: "timbre",
            nodeId: "2",
            options: ["女声A", "少年音"],
          },
        },
      },
    ]);
    const media = createAudioMediaMethods(owner);
    const catalog = await media.listVoices({ sessionId: "sess_1" });
    expect(catalog.voiceCatalog).toEqual([
      { id: "女声A", name: "女声A", workflowIds: ["wf-1", "wf-2"] },
      { id: "男声B", name: "男声B", workflowIds: ["wf-1"] },
      { id: "少年音", name: "少年音", workflowIds: ["wf-2"] },
    ]);
  });

  it("工作流目录读取失败时如实抛错，不再回落空数组", async () => {
    deps.templateRepo.listByUser.mockRejectedValueOnce(new Error("db locked"));
    const media = createAudioMediaMethods(owner);
    await expect(media.listVoices({ sessionId: "sess_1" })).rejects.toThrow("db locked");
  });
});

describe("工坊音频执行器：synthesizeShotAudio", () => {
  it("合成成功时下发声音参数、回写镜头声音并把音频写回镜头", async () => {
    deps.audioSettings.readAudioSettings.mockResolvedValue({
      bgm: null,
      subtitles: { language: "zh-CN", on: true, wordLevel: false },
      ttsWorkflowId: "wf-saved",
    });
    deps.workflowRun.createWorkflowRunTask.mockResolvedValue({ taskId: "task-tts" });
    deps.taskRepo.findExecutionProgress.mockResolvedValue({
      error: null,
      progress: 100,
      resultImages: [{ localPath: "/api/generated/audio/a.mp3", mediaType: "audio" }],
      status: "SUCCEEDED",
    });
    const media = createAudioMediaMethods(owner);
    const res = await media.synthesizeShotAudio({
      sessionId: "sess_1",
      shotId: "s1",
      speed: 1.2,
      voiceId: "v-input",
    });
    expect(res).toEqual({
      audioUrl: "/api/generated/audio/a.mp3",
      shotId: "s1",
      status: "succeeded",
      taskId: "task-tts",
    });
    expect(deps.orchestratorAudio.setShotAudio).toHaveBeenCalledWith("sess_1", {
      language: "zh-CN",
      shotId: "s1",
      speed: 1.2,
      text: "你好世界",
      voiceId: "v-input",
    });
    const runInput = deps.workflowRun.createWorkflowRunTask.mock.calls[0]?.[0];
    expect(runInput?.workflowId).toBe("wf-saved");
    expect(runInput?.values).toMatchObject({
      dialect: "粤语",
      language: "zh-CN",
      speed: 1.2,
      text: "你好世界",
      timbre: "v-input",
    });
    await vi.waitFor(() => {
      expect(deps.orchestratorAudio.setShotAudio).toHaveBeenCalledWith("sess_1", {
        audioUrl: "/api/generated/audio/a.mp3",
        shotId: "s1",
      });
    });
  });

  it("缺会话 / 缺镜头 / 缺台词都返回可读失败原因", async () => {
    const media = createAudioMediaMethods(owner);
    deps.workshopRepo.getSession.mockResolvedValueOnce(null);
    expect(await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s1" })).toMatchObject({
      error: "工坊会话不存在：sess_1",
      status: "failed",
    });
    expect(await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s9" })).toMatchObject({
      error: "镜头不存在：s9",
      status: "failed",
    });
    deps.workshopRepo.getSession.mockResolvedValue({
      ...sessionWithShot(),
      shots: [{ ...sessionWithShot().shots[0], dialogue: "  " }],
    });
    const noDialogue = await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s1" });
    expect(noDialogue.status).toBe("failed");
    expect(noDialogue.error).toContain("没有台词");
  });

  it("找不到 TTS 工作流、任务失败或成功但无音频产物时返回失败", async () => {
    const media = createAudioMediaMethods(owner);
    const noWorkflow = await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s1" });
    expect(noWorkflow.status).toBe("failed");
    expect(noWorkflow.error).toContain("未找到可用的 TTS 工作流");

    deps.templateRepo.listByUser.mockResolvedValue([
      { enabled: true, id: "wf-1", name: "配音", taskType: "TTS" },
    ]);
    deps.workflowRun.createWorkflowRunTask.mockResolvedValue({ taskId: "task-tts" });
    deps.taskRepo.findExecutionProgress.mockResolvedValue({
      error: "显存不足",
      progress: 0,
      resultImages: [],
      status: "FAILED",
    });
    expect(await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s1" })).toMatchObject({
      error: "显存不足",
      status: "failed",
      taskId: "task-tts",
    });

    deps.taskRepo.findExecutionProgress.mockResolvedValue({
      error: null,
      progress: 100,
      resultImages: [],
      status: "SUCCEEDED",
    });
    expect(await media.synthesizeShotAudio({ sessionId: "sess_1", shotId: "s1" })).toMatchObject({
      error: "TTS 任务成功但没有音频产物",
      status: "failed",
    });
  });
});

describe("工坊音频执行器：uploadShotAudio", () => {
  it("dataUrl 上传成功时落盘到产物根并回写镜头音频", async () => {
    const media = createAudioMediaMethods(owner);
    const bytes = Buffer.from("fake-mp3");
    const res = await media.uploadShotAudio({
      dataUrl: `data:audio/mpeg;base64,${bytes.toString("base64")}`,
      sessionId: "sess_1",
      shotId: "s1",
    });
    expect(res.status).toBe("succeeded");
    expect(res.audioUrl).toMatch(/^\/api\/generated\/audio\/workshop\/sess_1\/s1-\d+\.mp3$/);
    const diskPath = path.join(
      tempDir,
      "audio",
      "workshop",
      "sess_1",
      path.basename(res.audioUrl ?? ""),
    );
    expect(await fs.readFile(diskPath, "utf8")).toBe("fake-mp3");
    expect(deps.orchestratorAudio.setShotAudio).toHaveBeenCalledWith("sess_1", {
      audioUrl: res.audioUrl,
      shotId: "s1",
    });
  });

  it("拒收不支持的 dataUrl / MIME、空内容与不存在的会话镜头", async () => {
    const media = createAudioMediaMethods(owner);
    expect(
      await media.uploadShotAudio({ dataUrl: "not-a-data-url", sessionId: "sess_1", shotId: "s1" }),
    ).toMatchObject({ error: "dataUrl 需为 audio/*;base64 形式", status: "failed" });
    const badMime = await media.uploadShotAudio({
      dataUrl: "data:audio/x-unknown;base64,AA==",
      sessionId: "sess_1",
      shotId: "s1",
    });
    expect(badMime.status).toBe("failed");
    expect(badMime.error).toContain("不支持的音频 MIME");
    expect(
      await media.uploadShotAudio({
        dataUrl: "data:audio/mpeg;base64,",
        sessionId: "sess_1",
        shotId: "s1",
      }),
    ).toMatchObject({ error: "dataUrl 需为 audio/*;base64 形式", status: "failed" });
    expect(await media.uploadShotAudio({ sessionId: "sess_1", shotId: "s1" })).toMatchObject({
      error: "需要 dataUrl 或 path 之一",
      status: "failed",
    });
    const badExt = await media.uploadShotAudio({
      path: String.raw`C:\tmp\x.txt`,
      sessionId: "sess_1",
      shotId: "s1",
    });
    expect(badExt.status).toBe("failed");
    expect(badExt.error).toContain("仅支持 MP3");

    deps.workshopRepo.getSession.mockResolvedValueOnce(null);
    expect(
      await media.uploadShotAudio({
        dataUrl: "data:audio/mpeg;base64,AA==",
        sessionId: "sess_1",
        shotId: "s1",
      }),
    ).toMatchObject({ error: "工坊会话不存在：sess_1", status: "failed" });
    expect(
      await media.uploadShotAudio({
        dataUrl: "data:audio/mpeg;base64,AA==",
        sessionId: "sess_1",
        shotId: "s9",
      }),
    ).toMatchObject({ error: "镜头不存在：s9", status: "failed" });
  });

  it("path 上传校验扩展名 / 文件存在与空文件", async () => {
    const media = createAudioMediaMethods(owner);
    const missing = path.join(tempDir, "missing.mp3");
    const missingRes = await media.uploadShotAudio({
      path: missing,
      sessionId: "sess_1",
      shotId: "s1",
    });
    expect(missingRes.status).toBe("failed");
    expect(missingRes.error).toContain("音频文件不存在");
    const empty = path.join(tempDir, "empty.wav");
    await fs.writeFile(empty, "");
    expect(
      await media.uploadShotAudio({ path: empty, sessionId: "sess_1", shotId: "s1" }),
    ).toMatchObject({ error: "音频内容为空", status: "failed" });
    const good = path.join(tempDir, "good.mp3");
    await fs.writeFile(good, "voice");
    const res = await media.uploadShotAudio({ path: good, sessionId: "sess_1", shotId: "s1" });
    expect(res.status).toBe("succeeded");
  });
});
