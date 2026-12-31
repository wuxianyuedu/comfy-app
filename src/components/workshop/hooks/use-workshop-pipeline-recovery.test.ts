//
// 工坊「失联任务恢复 + 30 分钟安全阀」回归测试。恢复逻辑先查 task 表真值
//（fetchTaskSnapshot）再决定「直接回写产物」还是「重订阅 SSE」—— SSE 对
//「订阅前已终态」的任务只回放日志与一条 state 帧（成功终态不带产物、不发 done
// 帧），无脑重订阅会把已成功的任务判成「连接中断」。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useWorkshopPipeline } from "~/components/workshop/hooks/use-workshop-pipeline";
import { createProject } from "~/lib/project-canvas/canvas-store";
import {
  buildLibraryWorkflowInput,
  cancelLocalTask,
  startLocalGenerate,
  type LibraryWorkflowBuildResult,
} from "~/lib/workshop/generation-client";
import type { Shot } from "~/lib/workshop/types";

vi.mock("~/lib/workshop/character-portrait-client", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory41(),
);
vi.mock("~/components/workshop/hooks/use-episode-target-duration", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory73(),
);
/* 生成链路整体部分 mock：保留真实导出（常量 / 类型），只换掉网络行为。
 * 组件自 #4597 起消费 observeTaskUntilSettled（内部持真 watchTask，mock 边界
 * 必须钉在组件实际消费的出口上，否则真 EventSource 会在 happy-dom 里炸）。 */
const observeTaskMock = vi.hoisted(() =>
  vi.fn<
    (opts: {
      onIdleTimeout: (snapshot: unknown) => void;
      onOutput?: (o: { kind: "image" | "video" | "other"; url: string }) => void;
      onSettled: (r: { message?: string; ok: boolean }) => void;
      taskId: string;
    }) => () => void
  >(),
);
const fetchTaskSnapshotMock = vi.hoisted(() => vi.fn());
vi.mock("~/lib/workshop/generation-client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    observeTaskUntilSettled: observeTaskMock,
    fetchTaskSnapshot: fetchTaskSnapshotMock,
    startLocalGenerate: vi.fn(),
    cancelLocalTask: vi.fn(),
    buildLibraryWorkflowInput: vi.fn(),
    fetchApiChannels: vi.fn(() => Promise.resolve(null)),
    fetchWorkshopWorkflows: vi.fn(() => Promise.resolve([])),
  };
});

function makeShot(patch: Partial<Shot> = {}): Shot {
  return {
    id: "shot-1",
    index: 1,
    sceneId: "scene-1",
    sceneHeading: "场景1 · 清晨",
    shotType: "medium",
    description: "",
    characterIds: [],
    prompt: "a cat, cinematic",
    negativePrompt: "",
    params: {},
    status: "idle",
    ...patch,
  };
}

/** 预置一份带镜头的本地草稿（模拟「刷新前正在进行」的落盘现场）。 */
function seedDraft(projectId: string, shots: Array<Shot>, characters: Array<unknown> = []) {
  localStorage.setItem(
    `comfyapp.workshop.draft.${projectId}.v1`,
    JSON.stringify({
      v: 1,
      meta: { title: "恢复测试", type: "short_video", tone: "", logline: "" },
      scriptMarkdown: "",
      scenes: [],
      characters,
      shots,
      workflowId: "wf-1",
      videoWorkflowId: "",
    }),
  );
}

/** 一次封装结果的桩（buildLibraryWorkflowInput 的返回形状）。 */
function buildResult(patch: Partial<LibraryWorkflowBuildResult> = {}): LibraryWorkflowBuildResult {
  return {
    input: { workflow: "wf-1", prompt: "a cat" },
    unmatched: [],
    mode: null,
    modes: [],
    usesFirstFrame: false,
    usesLastFrame: false,
    ...patch,
  };
}

beforeEach(() => {
  localStorage.clear();
  observeTaskMock.mockReset();
  fetchTaskSnapshotMock.mockReset();
  vi.mocked(cancelLocalTask).mockReset();
  globalThis.fetch = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ skills: [], models: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});
describe("useWorkshopPipeline 刷新后失联任务恢复", () => {
  it("任务已成功：产物真值直接回写 imageUrl，不重订阅 SSE", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-ok" })]);
    fetchTaskSnapshotMock.mockResolvedValue({
      status: "SUCCEEDED",
      outputs: [{ url: "/api/generated/task-ok/1.png", kind: "image" }],
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      /* flush 恢复的异步回写 */
    });

    expect(result.current.shots[0]).toMatchObject({
      status: "done",
      imageUrl: "/api/generated/task-ok/1.png",
    });
    /* 成功终态的 SSE 重订阅拿不到产物（done 帧只随 live 流下发），不该走它。 */
    expect(observeTaskMock).not.toHaveBeenCalled();
  });

  it("任务已成功但没有图片产物：按失败收尾并提示（不假装完成）", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-empty" })]);
    fetchTaskSnapshotMock.mockResolvedValue({
      status: "SUCCEEDED",
      outputs: [],
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.shots[0]!.status).toBe("failed");
    expect(result.current.notice).toContain("没有产出文件");
  });

  it("任务已失败 / 已取消：按失败收尾并给出原因", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-bad" })]);
    fetchTaskSnapshotMock.mockResolvedValue({
      status: "FAILED",
      error: "显存不足",
      outputs: [],
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.shots[0]!.status).toBe("failed");
    expect(result.current.notice).toContain("显存不足");
  });

  it("任务查无真值（记录被删 / 查询失败）：如实按失败收尾", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-gone" })]);
    fetchTaskSnapshotMock.mockResolvedValue(null);

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.shots[0]!.status).toBe("failed");
  });

  it("任务仍在跑：重订阅 SSE，落定后回写终态", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-live" })]);
    fetchTaskSnapshotMock.mockResolvedValue({ status: "RUNNING", outputs: [] });
    let settle!: (r: { message?: string; ok: boolean }) => void;
    observeTaskMock.mockImplementation((opts) => {
      settle = opts.onSettled;
      return () => undefined;
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(observeTaskMock).toHaveBeenCalledTimes(1);
    const opts = observeTaskMock.mock.calls[0]![0];
    expect(opts.taskId).toBe("task-live");
    expect(typeof opts.onSettled).toBe("function");
    act(() => {
      settle({ ok: true });
    });
    expect(result.current.shots[0]!.status).toBe("done");
  });

  it("恢复是异步的：期间用户重新发起（taskId 已换），旧恢复不覆盖新任务的状态", () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running", taskId: "task-old" })]);
    let resolveSnapshot!: (v: unknown) => void;
    fetchTaskSnapshotMock.mockReturnValue(
      new Promise((resolve) => {
        resolveSnapshot = resolve;
      }),
    );

    const { result } = renderHook(() => useWorkshopPipeline());
    /* 用户在恢复查询在途时重新发起了生成：taskId 换成了新的。 */
    act(() => {
      result.current.setShots((prev) =>
        prev.map((item) => (item.id === "shot-1" ? { ...item, taskId: "task-new" } : item)),
      );
    });
    /* 然后恢复结果才到达 —— 归属核对（taskId 已换）必须拦下这次回写。 */
    act(() => {
      resolveSnapshot({
        status: "SUCCEEDED",
        outputs: [{ url: "/api/generated/old.png", kind: "image" }],
      });
    });

    expect(result.current.shots[0]!.imageUrl).toBeUndefined();
    expect(result.current.shots[0]!.status).toBe("running");
  });

  it("刷新恢复（视频）：片段任务已成功 → clipUrl 真值回写，不重订阅 SSE", async () => {
    const project = createProject();
    seedDraft(project.id, [
      makeShot({
        status: "done",
        imageUrl: "/api/generated/shot.png",
        clipStatus: "running",
        clipTaskId: "clip-ok",
      }),
    ]);
    fetchTaskSnapshotMock.mockResolvedValue({
      status: "SUCCEEDED",
      outputs: [{ url: "/api/generated/clip-ok/1.mp4", kind: "video" }],
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.shots[0]).toMatchObject({
      clipStatus: "done",
      clipUrl: "/api/generated/clip-ok/1.mp4",
    });
    expect(observeTaskMock).not.toHaveBeenCalled();
  });

  it("刷新恢复（视频）：成功任务的产物里没有视频（只有图）→ 按失败收尾", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ clipStatus: "running", clipTaskId: "clip-noout" })]);
    fetchTaskSnapshotMock.mockResolvedValue({
      status: "SUCCEEDED",
      outputs: [{ url: "/api/generated/x.png", kind: "image" }],
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.shots[0]!.clipStatus).toBe("failed");
    expect(result.current.shots[0]!.clipUrl).toBeUndefined();
    expect(result.current.notice).toContain("没有产出文件");
  });

  it("刷新恢复（视频）：片段任务仍在跑 → 重订阅 SSE，落定回写 clipStatus", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ clipStatus: "running", clipTaskId: "clip-live" })]);
    fetchTaskSnapshotMock.mockResolvedValue({ status: "RUNNING", outputs: [] });
    observeTaskMock.mockImplementation((opts) => {
      opts.onSettled({ ok: true });
      return () => undefined;
    });

    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    expect(observeTaskMock).toHaveBeenCalledTimes(1);
    expect(observeTaskMock.mock.calls[0]![0].taskId).toBe("clip-live");
    expect(result.current.shots[0]!.clipStatus).toBe("done");
  });

  it("刷新恢复（视频）：恢复期间重新发起片段（clipTaskId 已换），旧恢复不覆盖", () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ clipStatus: "running", clipTaskId: "clip-old" })]);
    let resolveSnapshot!: (v: unknown) => void;
    fetchTaskSnapshotMock.mockReturnValue(
      new Promise((resolve) => {
        resolveSnapshot = resolve;
      }),
    );

    const { result } = renderHook(() => useWorkshopPipeline());
    act(() => {
      result.current.setShots((prev) =>
        prev.map((item) => (item.id === "shot-1" ? { ...item, clipTaskId: "clip-new" } : item)),
      );
    });
    act(() => {
      resolveSnapshot({
        status: "SUCCEEDED",
        outputs: [{ url: "/api/generated/old.mp4", kind: "video" }],
      });
    });

    expect(result.current.shots[0]!.clipUrl).toBeUndefined();
    expect(result.current.shots[0]!.clipStatus).toBe("running");
  });
});

describe("useWorkshopPipeline generateShot 的可靠性出口", () => {
  it("unmatched 口在发起前上提示条（不静默丢输入）", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "idle" })]);
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    vi.mocked(buildLibraryWorkflowInput).mockResolvedValue(buildResult({ unmatched: ["seed"] }));
    vi.mocked(startLocalGenerate).mockResolvedValue("task-1");
    observeTaskMock.mockImplementation((opts) => {
      opts.onSettled({ ok: true });
      return () => undefined;
    });
    await act(async () => {
      await result.current.generateShot(result.current.shots[0]!);
    });
    expect(result.current.notice).toContain("种子");
    expect(result.current.shots[0]!.status).toBe("done");
  });

  it("按出场顺序把全部角色 LoRA 传给工作流封装，并提示槽位截断 warnings", async () => {
    const project = createProject();
    seedDraft(
      project.id,
      [makeShot({ characterIds: ["c1", "c2"], status: "idle" })],
      [
        { id: "c2", name: "小红", loraName: "lora-b", loraStrength: 0.4 },
        { id: "c1", name: "小明", loraName: "lora-a", loraStrength: 0.8 },
      ],
    );
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(buildLibraryWorkflowInput).mockResolvedValue(
      buildResult({ warnings: ["工作流只提供 1 个角色 LoRA 槽位"] }),
    );
    vi.mocked(startLocalGenerate).mockResolvedValue("task-lora");
    observeTaskMock.mockImplementation((opts) => {
      opts.onSettled({ ok: true });
      return () => undefined;
    });
    await act(async () => {
      await result.current.generateShot(result.current.shots[0]!);
    });
    expect(vi.mocked(buildLibraryWorkflowInput)).toHaveBeenCalledWith(
      "wf-1",
      expect.objectContaining({
        loras: [
          { name: "lora-a", strength: 0.8 },
          { name: "lora-b", strength: 0.4 },
        ],
      }),
    );
    expect(result.current.notice).toContain("只提供 1 个角色 LoRA 槽位");
  });
  it("SSE 30 分钟无响应：按失败收尾并退订（批量循环永不卡死在沉默的流上）", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "idle" })]);
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    vi.mocked(buildLibraryWorkflowInput).mockResolvedValue(buildResult());
    vi.mocked(startLocalGenerate).mockResolvedValue("task-hang");
    /* 捕获观察入口：看门狗触发（onIdleTimeout）由测试手动打一拍——定时器语义
     * 归 observeTaskUntilSettled 本体（有它自己的判据），这里钉组件的收尾回写。 */
    let captured!: { onIdleTimeout: (snapshot: unknown) => void };
    observeTaskMock.mockImplementation((opts) => {
      captured = opts;
      return () => undefined;
    });

    await act(async () => {
      const pending = result.current.generateShot(result.current.shots[0]!);
      /* 提交链路有多个 await：等到观察入口真的挂上，再打看门狗那一拍。 */
      await expect.poll(() => observeTaskMock.mock.calls.length).toBeGreaterThan(0);
      captured.onIdleTimeout(null);
      await pending;
    });

    expect(result.current.shots[0]!.status).toBe("failed");
    expect(result.current.notice).toContain("超时");
  });
});

describe("useWorkshopPipeline cancelShotTask", () => {
  it("生图任务进行中：调 task.cancel，观察循环收到 CANCELLED 后按「已取消」收尾", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "idle" })]);
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    /* 真实时序：先发起生成（观察循环挂上、taskId 写回镜头），再取消。 */
    vi.mocked(buildLibraryWorkflowInput).mockResolvedValue(buildResult());
    vi.mocked(startLocalGenerate).mockResolvedValue("task-cancel");
    observeTaskMock.mockImplementation(() => () => undefined);
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.generateShot(result.current.shots[0]!);
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.shots[0]!.taskId).toBe("task-cancel");

    await act(async () => {
      await result.current.cancelShotTask(result.current.shots[0]!, "image");
    });
    expect(vi.mocked(cancelLocalTask)).toHaveBeenCalledWith("task-cancel");
    expect(result.current.notice).toContain("已发送取消请求");

    /* SSE 收到 CANCELLED 终态：不是故障，文案不报「生成失败」。 */
    await act(async () => {
      observeTaskMock.mock.calls[0]![0].onSettled({
        ok: false,
        message: "任务 CANCELLED",
      });
      await pending;
    });
    expect(result.current.shots[0]!.status).toBe("failed");
    expect(result.current.notice).toContain("已取消");
    expect(result.current.notice).not.toContain("生成失败");
  });

  it("视频任务进行中：按 clipTaskId 取消", async () => {
    const project = createProject();
    seedDraft(project.id, [
      /* 恢复逻辑会把 running 的片段收尾（快照 mock 未配置 → failed），
       * 但 cancelShotTask 只读任务 id：failed 的镜头带着 clipTaskId 仍可验「按
       * clipTaskId 取消」这条取参口径。 */
      makeShot({ clipStatus: "failed", clipTaskId: "clip-cancel" }),
    ]);
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.cancelShotTask(result.current.shots[0]!, "video");
    });
    expect(vi.mocked(cancelLocalTask)).toHaveBeenCalledWith("clip-cancel");
  });

  it("没有可取消的任务 id（API 通道 / 已结束）：提示不支持，不发 cancel", async () => {
    const project = createProject();
    seedDraft(project.id, [makeShot({ status: "running" })]);
    const { result } = renderHook(() => useWorkshopPipeline());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.cancelShotTask(result.current.shots[0]!, "image");
    });
    expect(vi.mocked(cancelLocalTask)).not.toHaveBeenCalled();
    expect(result.current.notice).toContain("无法取消");
  });
});
