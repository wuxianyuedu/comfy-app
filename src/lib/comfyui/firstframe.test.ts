/**
 * `firstframe.ts` 的「等首帧出图」改读 DB（P3 §5 ADR §14 D1 摘掉的第一个进程内依赖）。
 *
 * 钉住的是**跨宿主可见性**这一条：这一跳跑的是本机 ComfyUI，但执行它的可能是
 * `scripts/executor-host.mjs`，进程内 EventEmitter 在两个进程之间不可能相通。
 * 旧写法（订阅 `done` / `error` 帧）在 `COMFY_EXECUTOR=host` 下的现场是
 * 「文生视频」的第一头就挂满 5 分钟超时然后整条失败——而日志里一句解释都没有。
 *
 * 现在唯一的依据是库里那一行：终态 + `resultImages` + `error`，与
 * `/api/tasks/[id]/stream` 的轮询同源。
 */
import path from "node:path";
import type * as NodeFs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ProgressRow = {
  error: string | null;
  progress: number;
  resultImages: unknown;
  status: string;
} | null;

/* 每轮轮询读到的行：用例按序喂值，`findExecutionProgress` 每次调用消费一条；
 * 队列空时回一条 RUNNING，让「继续等」这条分支也可断言。桩件收在 hoisted 句柄
 * 上，断言直接对着句柄写——从模块对象上取方法会踩 `unbound-method` 判据。 */
const mocks = vi.hoisted(() => {
  const rows: Array<unknown> = [];
  const defaultProgress = () => {
    const row = rows.shift();
    return row === undefined
      ? { status: "RUNNING", progress: 0, resultImages: null, error: null }
      : row;
  };
  return {
    rows,
    defaultProgress,
    progress: vi.fn(defaultProgress),
    createTask: vi.fn<(input: unknown) => Promise<{ taskId: string; warnings?: Array<string> }>>(
      () => Promise.resolve({ taskId: "ff-task" }),
    ),
    /* #5378：入队时把按工作流解析的超时写进 params，首帧等候读回它。 */
    findById: vi.fn(() => ({ params: {} })),
    upload: vi.fn(() => ({ name: "ff_ff-task.png" })),
    readFile: vi.fn(() => Buffer.from("png-bytes")),
    /* #4222：等待失败路径的补偿取消。桩件收在句柄上，断言「失败必撤、成功不撤」。 */
    cancelTask: vi.fn((_taskId: string) => Promise.resolve(undefined)),
  };
});

vi.mock("~/lib/core/repository-task", () => ({
  taskRepository: { findExecutionProgress: mocks.progress, findById: mocks.findById },
}));
vi.mock("~/lib/workshop/workflow-run.server", () => ({
  createWorkflowRunTask: mocks.createTask,
}));
vi.mock("~/lib/comfyui/enqueue", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory60(mocks),
);
vi.mock("./client", () => ({ uploadImage: mocks.upload }));
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return { ...actual, promises: { readFile: mocks.readFile } };
});

import { isRecord } from "~/lib/is-record";
import { generatedRoot } from "~/lib/media/output-paths";

const mod = await import("./firstframe");

const opts = {
  userId: "u1",
  workflowId: "wf1",
  prompt: "一只猫",
};

const succeeded = (localPath: string | null): ProgressRow => ({
  status: "SUCCEEDED",
  progress: 100,
  resultImages:
    localPath === null
      ? [{ localPath: "/api/generated/ff-task/vid_0.mp4", mediaType: "video" }]
      : [{ localPath, mediaType: "image" }],
  error: null,
});

beforeEach(() => {
  mocks.rows.length = 0;
  mocks.progress.mockReset();
  mocks.progress.mockImplementation(mocks.defaultProgress);
  mocks.findById.mockClear();
  mocks.upload.mockClear();
  mocks.readFile.mockClear();
  mocks.cancelTask.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("synthesizeFirstFrame 等的是库里那一行", () => {
  it("SUCCEEDED 带图：读本地文件、上传进 ComfyUI 的 input 目录", async () => {
    mocks.rows.push(succeeded("/api/generated/ff-task/img_0.png"));

    await expect(mod.synthesizeFirstFrame(opts)).resolves.toEqual({
      imageUrl: "/api/generated/ff-task/img_0.png",
      inputImageName: "ff_ff-task.png",
      taskId: "ff-task",
    });

    expect(mocks.readFile).toHaveBeenCalledWith(
      // 精确到整条绝对路径：这一句就是在断言「地址 → 磁盘」走的是共用解析
      // （`artifactDiskPath`），而不是某个调用点自己拼的形状。根从唯一出处取，
      // 不在测试里重抄一遍落点（搬根那天它会假红）。
      path.join(generatedRoot(), "ff-task", "img_0.png"),
    );
    expect(mocks.upload).toHaveBeenCalled();
  });

  it("地址不在产物根内 → 明确失败，不去读盘也不上传", async () => {
    // 本批新加的守卫：库里那一行被写进一个非产物地址（或越界形状）时，
    // 表现必须是一句指明「哪一条」的错误，而不是 readFile 的 ENOENT 栈噪声。
    mocks.rows.push(succeeded("/api/other/ff-task/img_0.png"));

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("首帧的产物地址不合法");
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("终态里只有视频：判「无图像输出」，不把视频当首帧上传", async () => {
    mocks.rows.push(succeeded(null));

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("首帧无图像输出");
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("上传回执没有文件名：判「首帧上传失败」，不把空名当成功", async () => {
    mocks.rows.push(succeeded("/api/generated/ff-task/img_0.png"));
    mocks.upload.mockResolvedValueOnce({ name: "" });

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("首帧上传失败");
  });

  it("FAILED：把库里那句失败原因原样抛出去，且先补偿取消已入队的任务（#4222）", async () => {
    mocks.rows.push({
      status: "FAILED",
      progress: 0,
      resultImages: null,
      error: "CUDA out of memory",
    });

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("CUDA out of memory");
    expect(mocks.cancelTask).toHaveBeenCalledWith("ff-task");
  });

  it("CANCELLED 且库里没有原因：退化成带状态的说明，不许抛 undefined", async () => {
    mocks.rows.push({
      status: "CANCELLED",
      progress: 0,
      resultImages: null,
      error: null,
    });

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("首帧生成失败（CANCELLED）");
  });

  it("总时长超过旧固定墙钟但持续有进度：等候方不放弃、不撤单，拿到产物", async () => {
    vi.useFakeTimers();
    mocks.progress.mockImplementation(() => {
      const call = mocks.progress.mock.calls.length;
      if (call >= 361) {
        return succeeded("/api/generated/ff-task/img_0.png");
      }
      const elapsed = (call - 1) * 2000;
      return {
        status: "RUNNING",
        progress: Math.floor(elapsed / 30_000) + 1,
        resultImages: null,
        error: null,
      };
    });

    const pending = mod.synthesizeFirstFrame(opts);
    await vi.advanceTimersByTimeAsync(730_000);
    await expect(pending).resolves.toEqual({
      imageUrl: "/api/generated/ff-task/img_0.png",
      inputImageName: "ff_ff-task.png",
      taskId: "ff-task",
    });
    expect(mocks.cancelTask).not.toHaveBeenCalled();
  });

  it("连续 11 分钟没有进度：等候方判超时并补偿撤单", async () => {
    vi.useFakeTimers();
    mocks.progress.mockResolvedValue({
      status: "RUNNING",
      progress: 0,
      resultImages: null,
      error: null,
    });

    const pending = mod.synthesizeFirstFrame(opts).then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(660_000);
    const error = await pending;
    expect(String(error)).toMatch(/首帧生成超时/);
    expect(mocks.cancelTask).toHaveBeenCalledWith("ff-task");
  });

  it("持续有进度但超过绝对上限：同样判超时并撤单", async () => {
    vi.useFakeTimers();
    mocks.progress.mockImplementation(() => {
      const call = mocks.progress.mock.calls.length;
      return {
        status: "RUNNING",
        progress: Math.floor((call * 2000) / 30_000) + 1,
        resultImages: null,
        error: null,
      };
    });

    const pending = mod.synthesizeFirstFrame(opts).then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(1_520_000);
    const error = await pending;
    expect(String(error)).toMatch(/绝对上限/);
    expect(mocks.cancelTask).toHaveBeenCalledWith("ff-task");
  });

  it("RUNNING → SUCCEEDED：一轮没到终态就再问一次（不是订阅一次就等）", async () => {
    vi.useFakeTimers();
    mocks.rows.push(
      { status: "RUNNING", progress: 30, resultImages: null, error: null },
      succeeded("/api/generated/ff-task/img_0.png"),
    );

    const pending = mod.synthesizeFirstFrame(opts);
    await vi.advanceTimersByTimeAsync(2000);

    await expect(pending).resolves.toEqual({
      imageUrl: "/api/generated/ff-task/img_0.png",
      inputImageName: "ff_ff-task.png",
      taskId: "ff-task",
    });
    expect(mocks.progress).toHaveBeenCalledTimes(2);
  });

  it("任务行消失：立刻说明原因，不把它拖成一次超时，且补偿取消（#4222）", async () => {
    mocks.rows.push(null);

    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("首帧任务已不存在");
    expect(mocks.cancelTask).toHaveBeenCalledWith("ff-task");
  });

  it("成功路径不触发补偿取消", async () => {
    mocks.rows.push(succeeded("/api/generated/ff-task/img_0.png"));

    await expect(mod.synthesizeFirstFrame(opts)).resolves.toEqual({
      imageUrl: "/api/generated/ff-task/img_0.png",
      inputImageName: "ff_ff-task.png",
      taskId: "ff-task",
    });
    expect(mocks.cancelTask).not.toHaveBeenCalled();
  });

  it("补偿取消自身失败也不掩盖原始错误（#4222）：撤不掉就让位，原错误照抛", async () => {
    mocks.rows.push({
      status: "FAILED",
      progress: 0,
      resultImages: null,
      error: "CUDA out of memory",
    });
    mocks.cancelTask.mockRejectedValueOnce(new Error("cancel raced a terminal write"));

    /* 原错误（CUDA out of memory）必须到达调用方，补偿的失败只被吞掉。 */
    await expect(mod.synthesizeFirstFrame(opts)).rejects.toThrow("CUDA out of memory");
    expect(mocks.cancelTask).toHaveBeenCalledWith("ff-task");
  });
});

describe("synthesizeFirstFrame · 角色 LoRA", () => {
  it("loras 随封装 values 下发，封装 warnings 原样回传", async () => {
    mocks.rows.push(succeeded("/api/generated/ff-task/img_0.png"));
    mocks.createTask.mockResolvedValueOnce({
      taskId: "ff-task",
      warnings: ["工作流只提供 1 个角色 LoRA 槽位，已按出场顺序应用前 1 个，忽略 1 个：lora-b"],
    });
    const loras = [
      { name: "lora-a", strength: 0.9 },
      { name: "lora-b", strength: 0.6 },
    ];
    const res = await mod.synthesizeFirstFrame({ ...opts, loras });
    const input = mocks.createTask.mock.calls[0]?.[0];
    if (!isRecord(input) || !isRecord(input["values"])) {
      throw new TypeError("createWorkflowRunTask 入参缺 values");
    }
    expect(input["values"]["loras"]).toEqual(loras);
    expect(res.warnings).toEqual([
      "工作流只提供 1 个角色 LoRA 槽位，已按出场顺序应用前 1 个，忽略 1 个：lora-b",
    ]);
  });
});
