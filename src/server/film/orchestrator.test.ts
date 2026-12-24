// Film Studio 编排的**判决面**测试（ISSUE #572：`film/**` 此前 7.5% 覆盖）。模块是「拉生成 → 轮询 → 收口 → 合成」，
// 真会出错且用户只看到一句「失败」的是三类判决：`cancelFilm` 少撤镜头 = 点了取消任务仍在跑并写进历史；
// `composeFilm` 无 ffmpeg/无可用镜头须落 FAILED 并带可行动文案，否则影片停在「合成中」；`createFilm` 的帧数/帧率/尺寸
// 折算写错 = 片子与设置不符而无报错。IO 全经注入点桩掉（仓储/队列/LLM/ffmpeg），不必起真 ComfyUI、不必真调 ffmpeg。

import { readFileSync } from "node:fs";
import type * as NodeFs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

/* ── 仓储与依赖桩 ─────────────────────────────────────────── */
/* 桩一律用 `vi.fn<(…)=>…>()` 显式声明签名：默认的 `vi.fn()` 推断成 `(...args: never[])`，
 * 于是「给 mock 塞入参」「读 mock.calls[0]」两侧都通不过 tsc（零 any 口径下不许断言绕过）。 */
const filmRepo = vi.hoisted(() => ({
  findById: vi.fn<(id: string) => Promise<unknown>>(),
  markComposing: vi.fn((_id: string) => undefined),
  markFailed: vi.fn((_id: string, _detail?: string, _tx?: unknown) => undefined),
  markCancelled: vi.fn((_id: string) => undefined),
  markDone: vi.fn((_id: string, _path: string) => undefined),
  updateProgress: vi.fn((_id: string, _progress: number) => undefined),
  markGenerating: vi.fn((_id: string) => undefined),
  /* 条件抢占（#3836）：startFilm / composeFilm 改为「抢到才继续」，默认抢到。 */
  claimGenerating: vi.fn((_id: string) => Promise.resolve(true)),
  claimComposing: vi.fn((_id: string) => Promise.resolve(true)),
  create: vi.fn<(input: { size: string }) => Promise<{ id: string }>>(),
  appendLog: vi.fn((_id: string, _entry: { level: string; msg: string }) => undefined),
  /** 恢复扫描用的按状态查询（5-A）。默认「库里没有未收尾的影片」。 */
  listByStatus: vi.fn<
    (_statuses: ReadonlyArray<string>) => Promise<Array<{ id: string; status: string }>>
  >(() => Promise.resolve([])),
}));
type ShotRow = { id: string; taskId: string | null };
type CreatedShot = {
  heading?: string | null;
  negative?: string | null;
  order: number;
  params: Record<string, unknown>;
  prompt: string;
  shotId?: string | null;
};

const shotRepo = vi.hoisted(() => ({
  createMany: vi.fn<(filmId: string, shots: Array<CreatedShot>) => Promise<void>>(() =>
    Promise.resolve(undefined),
  ),
  listByFilm: vi.fn<
    (
      _filmId: string,
      _opts?: { onlyWithVideo?: boolean; status?: string },
    ) => Promise<Array<unknown>>
  >(() => Promise.resolve([])),
  listActiveWithTask: vi.fn<() => Promise<Array<ShotRow>>>(() => Promise.resolve([])),
  markAllActiveFailed: vi.fn((_filmId: string) => undefined),
  markFailedShotsIdle: vi.fn((_filmId: string) => undefined),
  markQueued: vi.fn((_shotId: string, _taskId: string) => undefined),
  markFailed: vi.fn((_shotId: string) => undefined),
  patchParams: vi.fn((_shotId: string, _patch: Record<string, unknown>) => undefined),
  updateFromTask: vi.fn((_shotId: string, _patch: unknown) => undefined),
}));
const taskRepo = vi.hoisted(() => ({
  createQueued: vi.fn((_input: unknown) => ({ id: "task-1" })),
  findExecutionProgress: vi.fn((_taskId: string) => null),
  /** 监看一轮**只发一次**批量进度查询（`watchLoop` 无条件调它，空数组由仓储侧
   *  早退）；缺这个键的话循环会在这一行 reject，把「收没收到口」演成「静默死掉」。 */
  findExecutionProgressMany: vi.fn<(_ids: Array<string>) => Promise<Array<unknown>>>(() =>
    Promise.resolve([]),
  ),
}));
const skillRepo = vi.hoisted(() => ({
  findBySlug: vi.fn((_slug: string) => null),
}));
const prodRepo = vi.hoisted(() => ({
  getForUser: vi.fn<(userId: string, id: string) => Promise<unknown>>(),
  upsertForUser: vi.fn<(userId: string, data: Record<string, unknown>) => Promise<unknown>>(() =>
    Promise.resolve(undefined),
  ),
  /* 成片回写改走窄列 patch（#3832）：不再整行覆写。 */
  patchShotsAndProgress: vi.fn<
    (userId: string, id: string, patch: Record<string, unknown>) => Promise<boolean>
  >(() => Promise.resolve(true)),
}));

/* 首帧图合成 / 视频任务创建：startFilm 测试要读它们的**入参**断言
 * 「每次自主出图都带一个新的随机 seed」，因此 hoisted 出来命名持有。 */
const createRunTaskMock = vi.hoisted(() =>
  vi.fn<
    (input: {
      userId: string;
      values: { seed?: number } & Record<string, unknown>;
      workflowId: string;
    }) => Promise<{ taskId: string; taskType: string; workflowName: string }>
  >(() => Promise.resolve({ taskId: "task-1", workflowName: "wf", taskType: "T2V" })),
);
const synthFirstFrameMock = vi.hoisted(() =>
  vi.fn<(opts: { seed?: number } & Record<string, unknown>) => Promise<string>>(() =>
    Promise.resolve("firstframe.png"),
  ),
);

/* 口型通道（ISSUE #6262）：路由判据与任务创建都是外部能力，桩掉后只断言
 * 「这一镜走了哪条通道 / 落了什么读数」。 */
const lipSyncTemplateMock = vi.hoisted(() => vi.fn((): unknown => null));
const shouldUseLipSyncChannelMock = vi.hoisted(() =>
  vi.fn((input: { hasAudio: boolean; hasLipSyncWorkflow: boolean }) => {
    return input.hasAudio && input.hasLipSyncWorkflow;
  }),
);
const lipSyncFallbackNoticeMock = vi.hoisted(() =>
  vi.fn((input: { hasAudio: boolean; hasLipSyncWorkflow: boolean }) => {
    return input.hasAudio && !input.hasLipSyncWorkflow ? "未配置口型工作流" : null;
  }),
);
const createLipSyncTaskMock = vi.hoisted(() =>
  vi.fn<(input: Record<string, unknown>) => Promise<string>>(() => Promise.resolve("lip-task-1")),
);
vi.mock("~/server/workshop/comfyui", () => ({
  lipSyncFallbackNotice: lipSyncFallbackNoticeMock,
  lipSyncWorkflowTemplate: lipSyncTemplateMock,
  shouldUseLipSyncChannel: shouldUseLipSyncChannelMock,
}));
vi.mock("./lip-sync-task", () => ({
  createLipSyncVideoTask: createLipSyncTaskMock,
}));
const prepareAudioMock = vi.hoisted(() =>
  vi.fn((_input: Record<string, unknown>) => Promise.resolve({ audioPath: "", error: "" })),
);
const ensureAudioMock = vi.hoisted(() =>
  vi.fn((_userId: string, _filmId: string, _shotId: string, _params: unknown) =>
    Promise.resolve({ audioPath: "", error: "", taskId: "" }),
  ),
);
vi.mock("./audio-task", () => ({
  ensureShotAudio: ensureAudioMock,
  prepareShotAudio: prepareAudioMock,
  syncShotAudio: vi.fn(() => Promise.resolve()),
}));

vi.mock("~/lib/core/repository", () => ({
  filmRepository: filmRepo,
  filmShotRepository: shotRepo,
  skillRepository: skillRepo,
  taskRepository: taskRepo,
}));
vi.mock("~/lib/core/repository-production", () => ({
  productionRepository: prodRepo,
}));
vi.mock("~/lib/db", () => ({
  db: {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({}),
  },
}));
vi.mock("~/lib/workshop/workflow-run.server", () => ({
  createWorkflowRunTask: createRunTaskMock,
}));
const cancelTaskMock = vi.hoisted(() => vi.fn((_taskId: string) => Promise.resolve(undefined)));
const enqueueMock = vi.hoisted(() => vi.fn((_payload: unknown) => undefined));
vi.mock("~/lib/comfyui/enqueue", () => ({
  enqueue: enqueueMock,
  cancelTask: cancelTaskMock,
}));
vi.mock("~/lib/comfyui/firstframe", () => ({
  synthesizeFirstFrame: synthFirstFrameMock,
}));
const resolveFirstFrameMock = vi.hoisted(() =>
  vi.fn<(value: string) => Promise<string>>((value) => Promise.resolve(value)),
);
vi.mock("./first-frame", () => ({ resolveFilmFirstFrame: resolveFirstFrameMock }));
/* 成片质检的 ffprobe 是外部能力（ISSUE #5214）：用例里给一份合格读数，
 * 不让「本机没装 ffprobe」的 warn 混进「全部镜头成功」的日志断言。 */
/* 观感自检（ISSUE #5276）是额外一次 ffmpeg 调用：测试里给干净读数，保持既有 composeFilm
 * 用例只判自己的那一段（判据本身在 film-audit.test.ts 里逐条验）。 */
vi.mock("./film-audit", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runFilmAudit: vi.fn(() =>
    Promise.resolve({ blackSeconds: 0, frozenLongest: 0, silentSeconds: 0 }),
  ),
}));
vi.mock("./film-quality", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  probeFilm: vi.fn(() =>
    Promise.resolve({
      duration: 3,
      hasAudio: true,
      hasVideo: true,
      height: 720,
      width: 1280,
    }),
  ),
}));
/* 监看循环的 4 秒轮询在测试里不能真睡：几百轮预算的判决面用例（#4595）靠
 * 把 sleep 桩成空转才跑得动。withTimeoutResult 等其余导出保持原实现。 */
vi.mock("~/lib/with-timeout", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleep: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("~/lib/workshop/script-parser", () => ({
  parseIdeaToScenes: vi.fn(() => []),
}));
const llmConfig = vi.hoisted(() => vi.fn(() => ({})));
const llmStructured = vi.hoisted(() =>
  vi.fn<() => Promise<Array<unknown>>>(() => Promise.resolve([])),
);
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: llmConfig,
  completeLLMStructured: llmStructured,
}));

/* 首启建表就绪判据：恢复扫描与回收器同一口径（表还没建就整轮跳过）。
 * 默认给「已就绪」，让不关心这条的用例不必各自设。 */
const schemaReadyMock = vi.hoisted(() => vi.fn(() => true));
vi.mock("~/lib/db-schema-ready", () => ({ isSchemaReady: schemaReadyMock }));

/* 诊断通道桩：真 logger 在模块加载期就建 pino 实例并挂 ERROR 镜像（它会往仓库
 * `log/` 写字 —— 规范里明令用例不许那么干）。本文件的判决不需要它的落盘，
 * 只需要「扫描失败时确实 Warn 了一次」可断言。 */
const loggerMock = vi.hoisted(() => ({
  info: vi.fn((_msg: string) => undefined),
  warn: vi.fn((_msg: string) => undefined),
  error: vi.fn((_msg: string) => undefined),
}));
vi.mock("~/lib/core/logger", () => ({ logger: loggerMock }));

/* ffmpeg：本模块**真的** spawn 子进程。编排判决不需要真 ffmpeg，因此把
 * `child_process.spawn` 桩成「立刻以 code 0 结束」的空进程。 */
vi.mock("child_process", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  spawn: vi.fn(() => ({
    stderr: { on: vi.fn() },
    kill: vi.fn(),
    on: vi.fn((event: string, cb: (code: number) => void) => {
      if (event === "close") {
        queueMicrotask(() => {
          cb(0);
        });
      }
    }),
  })),
}));

/* composeFilm 的落盘面（临时目录 / 字幕与清单文件 / 成片拷贝 / 收尾清理）全部桩掉：
 * 用例不往仓库产物根写任何字节（写日志类用例自带临时目录的同一纪律，§11）。
 * `readFile` 保持原实现 —— 尺寸预置表（size-preset-fs.server）还要真读盘。 */
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      mkdir: vi.fn(() => Promise.resolve()),
      writeFile: vi.fn(() => Promise.resolve()),
      copyFile: vi.fn(() => Promise.resolve()),
      /* 同步抛：真被碰到就当场红，而不是静默成功。 */
      stat: vi.fn(() => {
        throw new Error("stat 桩：本文件的用例不该触到真实文件");
      }),
      rm: vi.fn(() => Promise.resolve()),
    },
  };
});

import {
  cancelFilm,
  createFilm,
  createFilmFromProject,
  resumeStalledFilms,
  startFilm,
} from "./orchestrator";
/* 合成与项目回写已下沉到 compose-film.ts（ISSUE #1257）；断言不变，只是换个入口。 */
import { composeFilm, syncFilmToProject } from "./compose-film";
import { watchFilm } from "./film-watch";
import { NATIVE_SHOT_VIDEO_SIZE } from "~/lib/film/film-size";

beforeEach(() => {
  vi.clearAllMocks();
  shotRepo.listByFilm.mockResolvedValue([]);
  shotRepo.listActiveWithTask.mockResolvedValue([]);
  llmStructured.mockResolvedValue([]);
  filmRepo.listByStatus.mockResolvedValue([]);
  schemaReadyMock.mockReturnValue(true);
  /* 口型桩（ISSUE #6262）：每条用例从「没配工作流、音频前置为空」起步，
   * 由用例自己覆盖；`clearAllMocks` 只清调用记录，不清 mockReturnValue。 */
  lipSyncTemplateMock.mockReturnValue(null);
  lipSyncFallbackNoticeMock.mockImplementation(
    (input: { hasAudio: boolean; hasLipSyncWorkflow: boolean }) =>
      input.hasAudio && !input.hasLipSyncWorkflow ? "未配置口型工作流" : null,
  );
  shouldUseLipSyncChannelMock.mockImplementation(
    (input: { hasAudio: boolean; hasLipSyncWorkflow: boolean }) =>
      input.hasAudio && input.hasLipSyncWorkflow,
  );
  prepareAudioMock.mockResolvedValue({ audioPath: "", error: "" });
  createLipSyncTaskMock.mockResolvedValue("lip-task-1");
});

describe("cancelFilm — 取消要撤到任务层，不能只改界面状态", () => {
  it("影片不存在：什么都不做（幂等）", async () => {
    filmRepo.findById.mockResolvedValue(null);
    await cancelFilm("f-missing");
    expect(shotRepo.markAllActiveFailed).not.toHaveBeenCalled();
    expect(filmRepo.markCancelled).not.toHaveBeenCalled();
  });

  it("有活跃镜头：逐个撤任务 → 全部落失败 → 影片落取消", async () => {
    filmRepo.findById.mockResolvedValue({ id: "f1" });
    shotRepo.listActiveWithTask.mockResolvedValue([
      { id: "s1", taskId: "t1" },
      { id: "s2", taskId: null },
      { id: "s3", taskId: "t3" },
    ]);

    await cancelFilm("f1");

    // 只撤真的带 taskId 的镜头（null 的没有任务可撤）
    expect(cancelTaskMock.mock.calls.map((c) => c[0])).toEqual(["t1", "t3"]);
    /* #3867：两步收进 immediate 事务，仓储收到的第二参是事务执行者。 */
    expect(shotRepo.markAllActiveFailed).toHaveBeenCalledWith("f1", expect.anything());
    expect(filmRepo.markCancelled).toHaveBeenCalledWith("f1", expect.anything());
    expect(filmRepo.appendLog).toHaveBeenCalledWith(
      "f1",
      expect.objectContaining({ level: "warn", msg: "影片已取消" }),
    );
  });

  it("撤某个任务失败不影响其余镜头（取消必须走到收口）", async () => {
    filmRepo.findById.mockResolvedValue({ id: "f1" });
    shotRepo.listActiveWithTask.mockResolvedValue([
      { id: "s1", taskId: "t1" },
      { id: "s2", taskId: "t2" },
    ]);
    cancelTaskMock.mockRejectedValueOnce(new Error("boom"));

    await cancelFilm("f1");

    expect(cancelTaskMock).toHaveBeenCalledTimes(2);
    expect(filmRepo.markCancelled).toHaveBeenCalledWith("f1", expect.anything());
  });
});

describe("watchLoop 超时收口（#4595）— 撤在飞任务、镜头落失败、留重跑出口", () => {
  function seedShot(overrides: Record<string, unknown> = {}) {
    return {
      id: "s1",
      taskId: "t1",
      status: "RUNNING",
      progress: 0,
      order: 0,
      prompt: "镜头",
      negative: null,
      params: {},
      ...overrides,
    };
  }

  it("健康长任务不误判：进度持续移动时跑过旧固定预算仍不判死", async () => {
    /* 旧口径 240 轮（16 分钟）固定总预算：单镜渲染超过 16 分钟即被误判。
     * 这里让进度每轮 +1（健康在跑），跑到 300 轮（> 240）才由用户取消退场
     * —— 看门狗不许响，也不撤任务。 */
    filmRepo.listByStatus.mockImplementation((statuses: ReadonlyArray<string>) =>
      Promise.resolve(statuses.includes("GENERATING") ? [{ id: "f1", status: "GENERATING" }] : []),
    );
    let reads = 0;
    filmRepo.findById.mockImplementation(() => {
      reads += 1;
      return Promise.resolve({ id: "f1", status: reads > 600 ? "CANCELLED" : "GENERATING" });
    });
    shotRepo.listByFilm.mockResolvedValue([seedShot()]);
    let progress = 0;
    taskRepo.findExecutionProgressMany.mockImplementation((ids: Array<string>) => {
      progress = Math.min(98, progress + 1);
      return Promise.resolve(
        ids.map((id) => ({ id, status: "RUNNING", progress, resultImages: null })),
      );
    });

    await resumeStalledFilms();
    await vi.waitFor(
      () => {
        expect(reads).toBeGreaterThanOrEqual(601);
      },
      { timeout: 15_000 },
    );

    expect(filmRepo.markFailed).not.toHaveBeenCalled();
    expect(cancelTaskMock).not.toHaveBeenCalled();
    expect(filmRepo.updateProgress.mock.calls.length).toBe(300);
  });

  it("无响应看门狗：状态与进度零变化连续 900 轮 ⇒ 判超时、撤在飞任务、镜头落失败", async () => {
    /* 6 镜：绝对上限（240 + 6×600 轮）远在无响应档（900 轮）之后，保证这一格
     * 走的是看门狗而不是绝对上限。 */
    filmRepo.listByStatus.mockImplementation((statuses: ReadonlyArray<string>) =>
      Promise.resolve(statuses.includes("GENERATING") ? [{ id: "f1", status: "GENERATING" }] : []),
    );
    filmRepo.findById.mockResolvedValue({ id: "f1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => seedShot({ id: `s${i}`, taskId: `t${i}` })),
    );
    taskRepo.findExecutionProgressMany.mockImplementation((ids: Array<string>) =>
      Promise.resolve(
        ids.map((id) => ({ id, status: "RUNNING", progress: 30, resultImages: null })),
      ),
    );
    shotRepo.listActiveWithTask.mockResolvedValue([{ id: "s0", taskId: "t0" }]);

    await resumeStalledFilms();
    await vi.waitFor(
      () => {
        expect(filmRepo.markFailed).toHaveBeenCalled();
      },
      { timeout: 15_000 },
    );

    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "f1",
      expect.stringContaining("没有任何进展"),
      expect.anything(),
    );
    expect(cancelTaskMock).toHaveBeenCalledWith("t0");
    expect(shotRepo.markAllActiveFailed).toHaveBeenCalledWith("f1", expect.anything());
    expect(shotRepo.patchParams).toHaveBeenCalledWith(
      "s0",
      expect.objectContaining({ videoNonRetryable: false }),
    );
    /* 行日志的出口断言不走 objectContaining 嵌套（判据面里会判成不安全赋值）：
     * 直接把收到的 (level, msg) 摊开比。 */
    const errorLogs = filmRepo.appendLog.mock.calls.filter(([, entry]) => entry.level === "error");
    expect(errorLogs.map(([, entry]) => entry.msg).join("\n")).toContain("只重跑没完成的镜头");
  });

  it("绝对上限耗尽（单镜卡死）：同样撤任务收口，不留下占执行槽的孤儿", async () => {
    filmRepo.listByStatus.mockImplementation((statuses: ReadonlyArray<string>) =>
      Promise.resolve(statuses.includes("GENERATING") ? [{ id: "f1", status: "GENERATING" }] : []),
    );
    filmRepo.findById.mockResolvedValue({ id: "f1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([seedShot()]);
    taskRepo.findExecutionProgressMany.mockResolvedValue([
      { id: "t1", status: "RUNNING", progress: 0, resultImages: null },
    ]);
    shotRepo.listActiveWithTask.mockResolvedValue([{ id: "s1", taskId: "t1" }]);

    await resumeStalledFilms();
    await vi.waitFor(
      () => {
        expect(filmRepo.markFailed).toHaveBeenCalled();
      },
      { timeout: 15_000 },
    );

    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "f1",
      expect.stringContaining("绝对上限"),
      expect.anything(),
    );
    expect(cancelTaskMock).toHaveBeenCalledWith("t1");
  });
});

describe("startFilm 重跑恢复口（#4595）— FAILED 影片只重跑失败镜头", () => {
  it("先把失败镜头重置回 IDLE，再只提交这些镜头（已成功的保留视频不重跑）", async () => {
    filmRepo.findById
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "FAILED" })
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockResolvedValue({ id: "f1", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "s2",
        order: 0,
        prompt: "海边日落",
        negative: null,
        params: { videoWorkflowId: "wf-v", imageWorkflowId: "wf-i" },
      },
    ]);

    await startFilm("f1");

    expect(shotRepo.markFailedShotsIdle).toHaveBeenCalledWith("f1");
    expect(createRunTaskMock).toHaveBeenCalledTimes(1);
    expect(shotRepo.markQueued).toHaveBeenCalledWith("s2", "task-1");
  });

  it("前置条件失败：镜头落失败时把原因与不可重试标记写进 params", async () => {
    filmRepo.findById
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "FAILED" })
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockResolvedValue({ id: "f1", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      { id: "s2", order: 0, prompt: "海边日落", negative: null, params: {} },
    ]);

    await startFilm("f1");

    expect(shotRepo.markFailed).toHaveBeenCalledWith("s2");
    const failurePcalls = shotRepo.patchParams.mock.calls.filter(([shotId]) => shotId === "s2");
    expect(failurePcalls).toHaveLength(1);
    const failurePatch = failurePcalls[0]?.[1] ?? {};
    expect(typeof failurePatch.videoError).toBe("string");
    expect(String(failurePatch.videoError)).toContain("缺少");
    expect(failurePatch.videoNonRetryable).toBe(true);
  });
});

describe("film-watch · skipCompose 部分失败收口与失败原因落盘", () => {
  it("逐镜视频部分失败：影片落 FAILED（不停在 GENERATING），失败镜头原因写进 params", async () => {
    filmRepo.findById.mockResolvedValue({ id: "f1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([
      { id: "s0", order: 0, taskId: "t0", status: "SUCCEEDED", progress: 100, params: {} },
      { id: "s1", order: 1, taskId: "t1", status: "RUNNING", progress: 30, params: {} },
    ]);
    taskRepo.findExecutionProgressMany.mockResolvedValue([
      {
        id: "t1",
        status: "FAILED",
        progress: 30,
        resultImages: null,
        error: "显存不足，无法完成生成",
      },
    ]);

    await watchFilm("f1", { skipCompose: true });

    expect(filmRepo.markFailed).toHaveBeenCalledWith("f1", "1 个镜头生成失败");
    expect(shotRepo.patchParams).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        videoError: "显存不足，无法完成生成",
        videoNonRetryable: false,
      }),
    );
    const errorLogs = filmRepo.appendLog.mock.calls.filter(([, entry]) => entry.level === "error");
    expect(errorLogs.map(([, entry]) => entry.msg).join("\n")).toContain("只补失败镜头");
  });
});

describe("startFilm — 自主成片逐镜生成默认带随机种子（走「种子」对外参数）", () => {
  it("首帧图与视频两跳都各带一个有限数字 seed", async () => {
    /* #3867：startFilm 开头读一次影片，逐镜提交前每镜再重读一次。前两读给
     * GENERATING 放行；之后给 CANCELLED——startFilm 末尾的 `void watchFilm`
     * 起的监看在第一拍就早退，不在测试里跑后台轮询循环。 */
    filmRepo.findById
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockResolvedValue({ id: "f1", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "s1",
        order: 0,
        prompt: "海边日落",
        negative: null,
        // 不给现成首帧 → 走「先合成一张图、再喂视频」这条双跳出图路径。
        params: { videoWorkflowId: "wf-v", imageWorkflowId: "wf-i" },
      },
    ]);

    await startFilm("f1");

    // 跳 1：合成首帧图 —— 带一个新随机 seed。
    expect(synthFirstFrameMock).toHaveBeenCalledTimes(1);
    const imgSeed = synthFirstFrameMock.mock.calls[0]![0].seed;
    expect(typeof imgSeed).toBe("number");
    expect(Number.isFinite(imgSeed)).toBe(true);

    // 跳 2：视频工作流 —— values.seed 同样带一个新随机 seed。
    expect(createRunTaskMock).toHaveBeenCalledTimes(1);
    const videoSeed = createRunTaskMock.mock.calls[0]![0].values.seed;
    expect(typeof videoSeed).toBe("number");
    expect(Number.isFinite(videoSeed)).toBe(true);
  });
});

describe("startFilm — 定稿首帧直用 + 秒制时长（ISSUE #5141 / #5139）", () => {
  it("产物地址先换 input 文件名再下发；时长口拿到秒值而不是帧数", async () => {
    filmRepo.findById
      .mockResolvedValueOnce({ id: "f-ff", userId: "u1", status: "GENERATING" })
      .mockResolvedValueOnce({ id: "f-ff", userId: "u1", status: "GENERATING" })
      .mockResolvedValue({ id: "f-ff", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "s-ff",
        order: 0,
        prompt: "海边日落",
        negative: null,
        params: {
          videoWorkflowId: "wf-v",
          firstFrame: "/api/generated/shot.png",
          frames: 49,
          fps: 16,
          duration: 3.06,
        },
      },
    ]);
    resolveFirstFrameMock.mockResolvedValue("film_ff_uploaded.png");

    await startFilm("f-ff");

    expect(resolveFirstFrameMock).toHaveBeenCalledWith("/api/generated/shot.png");
    expect(synthFirstFrameMock).not.toHaveBeenCalled();
    const values = createRunTaskMock.mock.calls[0]![0].values;
    expect(values.firstFrame).toBe("film_ff_uploaded.png");
    expect(values.frames).toBe(49);
    expect(values.duration).toBe(3.06);
  });
});

describe("startFilm — 口型通道接线（ISSUE #6262）", () => {
  it("有对白音轨 + 配了口型工作流 ⇒ 走口型任务，不再走工作流库视频任务", async () => {
    lipSyncTemplateMock.mockReturnValue({ "1": { inputs: { audio: "{{audio}}" } } });
    shouldUseLipSyncChannelMock.mockReturnValue(true);
    filmRepo.findById
      .mockResolvedValueOnce({
        id: "f-lip",
        projectId: "p-lip",
        userId: "u1",
        status: "GENERATING",
      })
      .mockResolvedValueOnce({
        id: "f-lip",
        projectId: "p-lip",
        userId: "u1",
        status: "GENERATING",
      })
      .mockResolvedValue({ id: "f-lip", projectId: "p-lip", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs-lip",
        order: 0,
        prompt: "对白镜头",
        negative: null,
        shotId: "shot-lip",
        params: {
          firstFrame: "/api/generated/frame.png",
          frames: 49,
          fps: 16,
          ttsParams: { text: "对白" },
          ttsWorkflowId: "wf-tts",
          videoWorkflowId: "wf-v",
        },
      },
    ]);
    resolveFirstFrameMock.mockResolvedValue("frame-uploaded.png");
    prepareAudioMock.mockResolvedValue({
      audioPath: "/api/generated/voice.mp3",
      error: "",
    });

    await startFilm("f-lip");

    expect(prepareAudioMock).toHaveBeenCalledWith(
      expect.objectContaining({ filmId: "f-lip", shotId: "fs-lip", userId: "u1" }),
    );
    expect(createLipSyncTaskMock).toHaveBeenCalledTimes(1);
    expect(createLipSyncTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        audioRef: "/api/generated/voice.mp3",
        imageName: "frame-uploaded.png",
        projectId: "p-lip",
        shotId: "shot-lip",
      }),
    );
    expect(createRunTaskMock).not.toHaveBeenCalled();
    expect(shotRepo.patchParams).toHaveBeenCalledWith(
      "fs-lip",
      expect.objectContaining({ videoVia: "lipSync" }),
    );
  });

  it("有对白但没配口型工作流 ⇒ 回落图生视频，并把可见提示写进 params / 日志", async () => {
    lipSyncTemplateMock.mockReturnValue(null);
    shouldUseLipSyncChannelMock.mockReturnValue(false);
    lipSyncFallbackNoticeMock.mockReturnValue("未配置口型工作流");
    filmRepo.findById
      .mockResolvedValueOnce({ id: "f-i2v", userId: "u1", status: "GENERATING" })
      .mockResolvedValueOnce({ id: "f-i2v", userId: "u1", status: "GENERATING" })
      .mockResolvedValue({ id: "f-i2v", userId: "u1", status: "CANCELLED" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs-i2v",
        order: 0,
        prompt: "对白镜头",
        negative: null,
        params: {
          audioPath: "/api/generated/voice.mp3",
          firstFrame: "/api/generated/frame.png",
          videoWorkflowId: "wf-v",
        },
      },
    ]);
    resolveFirstFrameMock.mockResolvedValue("frame-uploaded.png");

    await startFilm("f-i2v");

    expect(createLipSyncTaskMock).not.toHaveBeenCalled();
    expect(createRunTaskMock).toHaveBeenCalledTimes(1);
    expect(shotRepo.patchParams).toHaveBeenCalledWith(
      "fs-i2v",
      expect.objectContaining({ lipSyncNotice: "未配置口型工作流", videoVia: "i2v" }),
    );
  });
});

describe("composeFilm — 合成前置条件不满足时必须落 FAILED 且文案可行动", () => {
  it("影片不存在 / 已在合成或已完成：直接返回，不重复合成", async () => {
    filmRepo.findById.mockResolvedValue(null);
    await composeFilm("f-missing");
    expect(filmRepo.claimComposing).not.toHaveBeenCalled();
    expect(filmRepo.markFailed).not.toHaveBeenCalled();

    /* 「已在合成或已完成」在新契约下 = 条件抢占抢不到（WHERE 排除 COMPOSING/DONE，
     * 0 行更新）：composeFilm 拿到 false 直接让位，不碰 ffmpeg 也不落 FAILED。 */
    filmRepo.findById.mockResolvedValue({ id: "f1", status: "DONE" });
    filmRepo.claimComposing.mockResolvedValueOnce(false);
    await composeFilm("f1");
    expect(filmRepo.claimComposing).toHaveBeenCalledWith("f1");
    expect(filmRepo.markFailed).not.toHaveBeenCalled();
  });

  it("没有可用镜头：落 FAILED，且不去调 ffmpeg", async () => {
    filmRepo.findById.mockResolvedValue({
      id: "f1",
      status: "GENERATING",
      size: JSON.stringify({ ratio: "16:9 横屏", clarity: "1k", multiple: 64 }),
      fps: 16,
      framesPerShot: 49,
      subtitleOn: false,
      bgmName: null,
    });
    shotRepo.listByFilm.mockResolvedValue([]);

    await composeFilm("f1");

    expect(filmRepo.markFailed).toHaveBeenCalledWith("f1", "没有可用的镜头视频");
  });
});

describe("composeFilm — 部分镜头失败仍合成，但必须知情交付（#4609）", () => {
  /** composeFilm 全流程要读的影片行（画幅折算 / 字幕 / BGM / 回写开关）。
   *  subtitleOn=true：镜头有 heading/prompt，导出本来就有字幕，避免「未开字幕却带字幕」
   *  这条新告警混进「不出现失败 warn」的断言（#5276）。 */
  function filmRow() {
    return {
      id: "f1",
      status: "GENERATING",
      size: JSON.stringify({ ratio: "16:9 横屏", clarity: "1k", multiple: 64 }),
      fps: 16,
      framesPerShot: 49,
      subtitleOn: true,
      bgmName: null,
      projectId: null,
      userId: "u1",
    };
  }
  const okShot = {
    id: "s0",
    order: 0,
    status: "SUCCEEDED",
    taskId: "t-1",
    videoPath: "/generated/films/_fixture/clip0.mp4",
    progress: 100,
    duration: 3,
    heading: "开场",
    prompt: "p",
  };

  it("部分失败：合成前把失败镜头序号与原因写进影片日志 warn", async () => {
    filmRepo.findById.mockResolvedValue(filmRow());
    shotRepo.listByFilm.mockImplementation((_filmId, opts) => {
      if (opts?.status === "FAILED") {
        return Promise.resolve([
          { id: "s1", order: 1, status: "FAILED", taskId: "t-2", videoPath: null, progress: 0 },
          { id: "s3", order: 3, status: "FAILED", taskId: null, videoPath: null, progress: 0 },
        ]);
      }
      return Promise.resolve([okShot]);
    });
    taskRepo.findExecutionProgressMany.mockResolvedValue([
      {
        id: "t-2",
        status: "FAILED",
        progress: 0,
        resultImages: [],
        error: "显存不足，无法完成生成",
      },
    ]);

    await composeFilm("f1");

    const warnMsgs = filmRepo.appendLog.mock.calls
      .filter(([, entry]) => entry.level === "warn")
      .map(([, entry]) => entry.msg);
    expect(warnMsgs.join("｜"), "失败镜头的 warn 日志必须存在").toContain("部分镜头生成失败");
    expect(warnMsgs.join("｜")).toContain("第 2 镜");
    expect(warnMsgs.join("｜")).toContain("显存不足");
    expect(warnMsgs.join("｜")).toContain("第 4 镜");
    expect(warnMsgs.join("｜")).toContain("原因未记录");
    /* 收口仍是 DONE（部分成功照常出片），不因部分失败改判 FAILED。 */
    expect(filmRepo.markDone).toHaveBeenCalledWith("f1", expect.any(String));
    /* 失败原因按 taskId 一轮批量取，无 taskId 的镜头不进查询。 */
    expect(taskRepo.findExecutionProgressMany).toHaveBeenCalledWith(["t-2"]);
  });

  it("全部成功：不出现失败 warn，仍是「所有镜头完成，开始合成影片…」", async () => {
    filmRepo.findById.mockResolvedValue(filmRow());
    shotRepo.listByFilm.mockImplementation((_filmId, opts) =>
      opts?.status === "FAILED" ? Promise.resolve([]) : Promise.resolve([okShot]),
    );

    await composeFilm("f1");

    const levels = filmRepo.appendLog.mock.calls.map(([, entry]) => entry.level);
    expect(levels).not.toContain("warn");
    const msgs = filmRepo.appendLog.mock.calls.map(([, entry]) => entry.msg);
    expect(msgs).toContain("所有镜头完成，开始合成影片…");
    expect(filmRepo.markDone).toHaveBeenCalledWith("f1", expect.any(String));
  });
});

describe("createFilm — 镜头参数与画幅的折算口径", () => {
  it("镜头 params 带工作流库 id 与尺寸表达（不再折算成 WxH 像素串）", async () => {
    filmRepo.create.mockResolvedValue({ id: "f-new" });
    llmStructured.mockResolvedValue([
      { heading: "场景1", action: "海边", dialogue: "", shotCount: 2 },
    ]);

    const r = await createFilm({
      userId: "u1",
      title: "测试片",
      script: "一个关于月球的故事",
      framesPerShot: 33,
      fps: 12,
      videoWorkflowId: "wf-video",
      imageWorkflowId: "wf-image",
    });

    expect(r.id).toBe("f-new");
    expect(r.shots).toBe(2);

    const [filmId, shots] = shotRepo.createMany.mock.calls[0]!;
    expect(filmId).toBe("f-new");
    expect(shots).toHaveLength(2);
    // 镜头侧：帧数 / 帧率 / 工作流库 id 写进 params，size 是尺寸表达
    for (const shot of shots) {
      expect(shot.params.frames).toBe(33);
      expect(shot.params.fps).toBe(12);
      expect(shot.params.videoWorkflowId).toBe("wf-video");
      expect(shot.params.imageWorkflowId).toBe("wf-image");
      expect(shot.params.size).toMatchObject({ ratio: "16:9 横屏" });
    }
    // 镜头顺序连续（order 从 0 起，收口时按它排序/上报进度）
    expect(shots.map((s) => s.order)).toEqual([0, 1]);
    // 影片侧存的是尺寸表达（JSON 文本），不是像素串
    const created = filmRepo.create.mock.calls[0]![0];
    expect(JSON.parse(created.size)).toHaveProperty("clarity");
  });

  it("视觉圣经与禁止清单随逐镜提示词下发（ISSUE #5283）", async () => {
    filmRepo.create.mockResolvedValue({ id: "f-bible" });
    llmStructured.mockResolvedValue([
      { heading: "场景", action: "道场", dialogue: "", shotCount: 1 },
    ]);

    await createFilm({
      userId: "u1",
      title: "视觉圣经",
      script: "剧本",
      visualBible: "冷蓝夜景，道场暖黄顶灯",
      negativeExtra: "不要现代霓虹",
    });

    const [, shots] = shotRepo.createMany.mock.calls[0]!;
    expect(shots[0]!.prompt).toContain("冷蓝夜景，道场暖黄顶灯");
    expect(shots[0]!.negative).toContain("不要现代霓虹");
    /* 不传时不引入额外句子：基线仍只有 FILM_NEGATIVE 与景别词。 */
    await createFilm({ userId: "u1", title: "无圣经", script: "剧本" });
    const [, plain] = shotRepo.createMany.mock.calls[1]!;
    expect(plain[0]!.prompt).not.toContain("冷蓝夜景");
  });

  it("LLM 不可用时回退到工坊分镜解析（离线也要能建片）", async () => {
    filmRepo.create.mockResolvedValue({ id: "f-offline" });
    llmStructured.mockRejectedValue(new Error("no llm"));
    const { parseIdeaToScenes } = await import("~/lib/workshop/script-parser");
    // 回执行按 Scene 的必填字段补齐（分镜解析的产出形状），不再靠断言绕过。
    vi.mocked(parseIdeaToScenes).mockReturnValue([
      {
        id: "s-offline",
        heading: "离线场景",
        action: "动作",
        dialogue: "台词",
        location: "",
        shotCount: 1,
        time: "",
      },
    ]);

    const r = await createFilm({ userId: "u1", title: "离线", script: "剧本" });

    expect(r.shots).toBe(1);
    const [, shots] = shotRepo.createMany.mock.calls[0]!;
    // 回退路径把台词并入画面描述（分镜解析只给 action / dialogue 两段）
    expect(shots[0]!.prompt).toContain("台词");
  });

  it("镜头尺寸沿用成片画幅的尺寸表达（不再折算 WxH / 视频场景表）", async () => {
    filmRepo.create.mockResolvedValue({ id: "f-size" });
    llmStructured.mockResolvedValue([
      { heading: "场景", action: "动作", dialogue: "", shotCount: 1 },
    ]);

    await createFilm({ userId: "u1", title: "画幅", script: "剧本" });

    const [, shots] = shotRepo.createMany.mock.calls[0]!;
    const size = shots[0]!.params.size;
    // 单镜画幅用场景无关档（ISSUE #5138）：同一份表达在图片/视频两侧算出同一组宽高。
    expect(size).toMatchObject({ ratio: "16:9 横屏", clarity: "1M", multiple: 64 });
    // 兜底常量与单镜口径一致
    expect(NATIVE_SHOT_VIDEO_SIZE).toMatchObject({
      ratio: "16:9 横屏",
      clarity: "1M",
      multiple: 64,
    });
  });
});

describe("createFilmFromProject — 从统一项目 Shot[] 直接建片（Phase 5）", () => {
  // 只映射用到的字段即可（id / index / prompt / negativePrompt / sceneHeading）。
  // getForUser 的桩返回 Promise<unknown>，夹具对象原样回传即可，无需压成 never。
  const shot = (over: Record<string, unknown>) => ({
    sceneHeading: "",
    negativePrompt: "",
    ...over,
  });

  it("逐条映射镜头、按镜号排序，不触发 LLM 分镜，且落 projectId 关联", async () => {
    filmRepo.create.mockResolvedValue({ id: "film-p1" });
    prodRepo.getForUser.mockResolvedValue({
      title: "项目片",
      type: "animation",
      scriptMarkdown: "# 剧本",
      shots: [
        shot({
          id: "shot-2",
          index: 2,
          prompt: "第二镜",
          negativePrompt: "n2",
          sceneHeading: "H2",
        }),
        shot({
          id: "shot-1",
          index: 1,
          prompt: "第一镜",
          negativePrompt: "n1",
          sceneHeading: "H1",
          /* 工坊阶段④定稿的分镜图 + 秒制时长（#5141 / #5139） */
          imageUrl: "/api/generated/shot-1.png",
          duration: 3.06,
        }),
      ],
    });

    const r = await createFilmFromProject({
      userId: "u1",
      projectId: "proj_1",
      videoWorkflowId: "wf-video",
      imageWorkflowId: "wf-image",
    });

    expect(r).toEqual({ id: "film-p1", shots: 2 });
    // 不再走 LLM 分镜（镜头是工坊定稿）
    expect(llmStructured).not.toHaveBeenCalled();

    // 成片挂上 projectId，标题 / 类型 / 剧本取自项目
    /* SAFETY: 类型断言已复核 */
    const created = filmRepo.create.mock.calls[0]![0] as Record<string, unknown>;
    expect(created.projectId).toBe("proj_1");
    expect(created.title).toBe("项目片");
    expect(created.type).toBe("animation");
    expect(created.script).toBe("# 剧本");

    const [filmId, shots] = shotRepo.createMany.mock.calls[0]!;
    expect(filmId).toBe("film-p1");
    // 按镜号排序后 order 从 0 起，prompt/negative 原样带入
    expect(shots.map((s) => s.order)).toEqual([0, 1]);
    expect(shots[0]!.prompt).toBe("第一镜");
    expect(shots[0]!.negative).toBe("n1");
    expect(shots[1]!.prompt).toBe("第二镜");
    // 逐镜回填来源 shotId（Phase 5 回写逐镜 clip 的锚点）
    expect(shots[0]!.shotId).toBe("shot-1");
    expect(shots[1]!.shotId).toBe("shot-2");
    // 逐镜 params 与自由建片同一口径
    expect(shots[0]!.params).toMatchObject({
      videoWorkflowId: "wf-video",
      imageWorkflowId: "wf-image",
      /* 定稿分镜图直接接首帧，视频侧不再另合成一张（#5141）。 */
      firstFrame: "/api/generated/shot-1.png",
      /* 时长按秒、帧数按帧，两种单位同落 params（#5139）。 */
      duration: 3.06,
      frames: 49,
      fps: 16,
    });
    /* 没带定稿图的镜头不写 firstFrame，走既有「合成首帧」分支。 */
    expect(shots[1]!.params.firstFrame).toBeUndefined();
    expect(shots[1]!.params.duration).toBeCloseTo(49 / 16, 2);
  });

  it("项目无 production 行或无镜头 → 抛错且不落库", async () => {
    prodRepo.getForUser.mockResolvedValue(null);
    await expect(
      createFilmFromProject({ userId: "u1", projectId: "proj_missing" }),
    ).rejects.toThrow(/还没有镜头/);
    expect(filmRepo.create).not.toHaveBeenCalled();
    expect(shotRepo.createMany).not.toHaveBeenCalled();

    prodRepo.getForUser.mockResolvedValue({ shots: [] });
    await expect(createFilmFromProject({ userId: "u1", projectId: "proj_empty" })).rejects.toThrow(
      /还没有镜头/,
    );
    expect(filmRepo.create).not.toHaveBeenCalled();
  });
});

describe("syncFilmToProject — 成片合成后逐镜 clip + 完成状态回写（Phase 5 §6.3/§7）", () => {
  it("按 shotId 命中镜头写入 clipUrl/clipStatus，并标 rendered；其余字段与未命中镜头原样保留", async () => {
    prodRepo.getForUser.mockResolvedValue({
      id: "proj_1",
      title: "项目片",
      type: "animation",
      tone: "轻快",
      logline: "L",
      scriptMarkdown: "# 剧本",
      scenes: [{ id: "sc1" }],
      characters: [{ id: "c1" }],
      shots: [
        { id: "s1", index: 1, prompt: "p1" },
        { id: "s2", index: 2, prompt: "p2" },
      ],
      progress: { stage: "video", rendered: false },
    });

    await syncFilmToProject("u1", "proj_1", [
      { shotId: "s1", videoPath: "/v/s1.mp4", status: "SUCCEEDED" },
      { shotId: null, videoPath: "/v/orphan.mp4", status: "SUCCEEDED" }, // 自由建片镜头：无来源，跳过
      { shotId: "s2", videoPath: null, status: "FAILED" }, // 无产物，clip 不写
    ]);

    expect(prodRepo.patchShotsAndProgress).toHaveBeenCalledTimes(1);
    const [userId, projectId, patch] = prodRepo.patchShotsAndProgress.mock.calls[0]!;
    expect(userId).toBe("u1");
    expect(projectId).toBe("proj_1");
    expect(patch.progress).toEqual({ stage: "render", rendered: true });
    // s1 命中且带 videoPath → 写 clipUrl + clipStatus done；prompt 等原字段保留
    expect(patch.shots).toEqual([
      {
        id: "s1",
        index: 1,
        prompt: "p1",
        clipUrl: "/v/s1.mp4",
        clipStatus: "done",
      },
      // s2 无 videoPath → 原样，不被 clip 覆盖
      { id: "s2", index: 2, prompt: "p2" },
    ]);
    /* 非镜头字段**不回写**（#3832 的修复语义）：合成期间的剧本 / 角色编辑
     * 不再被读取时刻的旧快照回滚 —— 那些列归各自的写入者。 */
    expect(patch.title).toBeUndefined();
    expect(patch.characters).toBeUndefined();
    expect(patch.scriptMarkdown).toBeUndefined();
  });

  it("脏 progress（缺字段 / 非法 stage）也规范化后再回写", async () => {
    prodRepo.getForUser.mockResolvedValue({
      id: "proj_2",
      title: "T",
      type: "short_video",
      tone: "",
      logline: "",
      scriptMarkdown: "",
      scenes: [],
      characters: [],
      shots: [],
      progress: {},
    });
    await syncFilmToProject("u1", "proj_2", []);
    await syncFilmToProject("u1", "proj_2", []);
    const [, , patch] = prodRepo.patchShotsAndProgress.mock.calls[0]!;
    expect(patch.progress).toEqual({ stage: "render", rendered: true });
    expect(patch.shots).toEqual([]);
  });

  it("无 production 行 → 不写（纯文本自由建片不受影响）", async () => {
    prodRepo.getForUser.mockResolvedValue(null);
    await syncFilmToProject("u1", "proj_missing", []);
    expect(prodRepo.patchShotsAndProgress).not.toHaveBeenCalled();
  });
});

/* ── 重启后的恢复扫描（P3 §5 ADR 5-A）────────────────────────
 * 这一刀的用户可见形态是「影片停在 GENERATING，转圈转到天荒地老」：监看循环活在
 * 进程里，而热重启 / 桌包重启会把它弄丢，镜头任务却还在库里由执行侧推进。
 * 判的是**扫描的接线与判决**，不是轮询循环本身（那条循环的 IO 在上面的用例里）。 */
describe("resumeStalledFilms — 重启后不再卡 GENERATING", () => {
  /** 把 `listByStatus` 桩成「按传入的状态返回对应行」。扫描是分两次查的
   * （GENERATING 一次、COMPOSING 一次），对参数偷懒会让两个判决互相串味。 */
  function rowsByStatus(rows: Array<{ id: string; status: string }>) {
    filmRepo.listByStatus.mockImplementation((statuses) =>
      Promise.resolve(rows.filter((r) => statuses.includes(r.status))),
    );
  }

  it("还在 GENERATING 的影片被接回监看（零镜头那种当场判掉，并留痕是续跑）", async () => {
    rowsByStatus([{ id: "f-gen", status: "GENERATING" }]);
    filmRepo.findById.mockResolvedValue({ id: "f-gen", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([]);

    const result = await resumeStalledFilms();
    expect(result).toEqual({ resumed: ["f-gen"], abandoned: [] });

    /* 零镜头 = 「markGenerating 之后、逐镜提交之前」崩的那一格。它只有扫描会捡起来
     * （原先监看只由 startFilm 起，那时 shots 必然非空），所以必须判掉而不是
     * 拿 `0/0` 的 NaN 进度去合成一条空时间线。 */
    await expect
      .poll(() => filmRepo.markFailed, { message: "markFailed 的调用现场" })
      .toHaveBeenCalledWith("f-gen", "没有可继续的镜头");
    const msgs = filmRepo.appendLog.mock.calls.map((c) => c[1].msg);
    expect(msgs.some((m) => m.includes("进程重启后续跑监看"))).toBe(true);
  });

  it("停在 COMPOSING 的影片判 FAILED 并把「重新合成」的出口接回来，且不自个重跑 ffmpeg", async () => {
    rowsByStatus([{ id: "f-comp", status: "COMPOSING" }]);

    const result = await resumeStalledFilms();

    /* `composeFilm` 一见到 COMPOSING 就早退 ⇒ 不判掉的话，这一格连界面上那个
     * 「重新合成」按钮都点不动（它是唯一出口，却被自己的状态挡住）。 */
    expect(result).toEqual({ resumed: [], abandoned: ["f-comp"] });
    expect(filmRepo.markFailed).toHaveBeenCalledWith("f-comp", expect.stringContaining("合成中断"));
    expect(filmRepo.appendLog).toHaveBeenCalledWith(
      "f-comp",
      expect.objectContaining({ level: "error" }),
    );
    /* 反向判据：扫描不许在开机时静默重跑合成（markComposing 只由 composeFilm 写）。 */
    expect(filmRepo.markComposing).not.toHaveBeenCalled();
  });

  it("同一部影片至多一条循环：旧循环还在飞时，第二次扫描不再起一条", async () => {
    rowsByStatus([{ id: "f-busy", status: "GENERATING" }]);
    /* 把第一条循环钉在「等数据库」上，模拟热重启后旧模块那条还没走完的情形。 */
    let release: (value: unknown) => void = () => undefined;
    filmRepo.findById.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    expect((await resumeStalledFilms()).resumed).toEqual(["f-busy"]);
    expect((await resumeStalledFilms()).resumed).toEqual([]);

    release({ id: "f-busy", status: "CANCELLED" });
  });

  it("「已终态但没有 taskId」的镜头不算等待，否则影片永不收口", async () => {
    rowsByStatus([{ id: "f-term", status: "GENERATING" }]);
    filmRepo.findById.mockResolvedValue({ id: "f-term", status: "GENERATING" });
    /* 两个镜头都已终态、都无 taskId：一个是历史行（成功过），一个是「逐镜提交时 catch 掉了」的
     * （`markFailed` 不落 taskId）。旧顺序先判 `!shot.taskId`，于是都被数成等待 ⇒ `pending` 永不为 0
     * ⇒ 既不合成也不判失败，一路轮询到预算耗尽才落「生成超时」（dev 实测：影片停在 progress 50）。
     * 第二次 `listByFilm` 是合成侧「取可用镜头」，给它空数组 ⇒ `composeFilm` 在建临时目录**之前**早退，
     * 用例不往仓库 `public/` 里写任何东西。 */
    shotRepo.listByFilm
      .mockResolvedValueOnce([
        {
          id: "s0",
          order: 0,
          status: "SUCCEEDED",
          taskId: null,
          videoPath: "/generated/films/_fixture/clip0.mp4",
          progress: 100,
        },
        {
          id: "s1",
          order: 1,
          status: "FAILED",
          taskId: null,
          videoPath: null,
          progress: 0,
        },
      ])
      .mockResolvedValueOnce([]);

    await resumeStalledFilms();

    await expect
      .poll(() => filmRepo.updateProgress, {
        message: "updateProgress 的调用现场",
      })
      .toHaveBeenCalledWith("f-term", 100);
    /* 钉「循环走到了 `pending === 0` 那一支」：确实去调了合成，而合成给出的第一个
     * 判决就是「没有可用的镜头视频」。合成入口现在是条件抢占（#3836），钉抢占调用。 */
    await expect
      .poll(() => filmRepo.claimComposing, {
        message: "claimComposing 的调用现场",
      })
      .toHaveBeenCalledWith("f-term");
    await expect
      .poll(() => filmRepo.markFailed, { message: "markFailed 的调用现场" })
      .toHaveBeenCalledWith("f-term", "没有可用的镜头视频");
  });

  it("表还没建就整轮不查（与回收器同一口径）", async () => {
    schemaReadyMock.mockReturnValue(false);

    const result = await resumeStalledFilms();

    expect(result).toEqual({ resumed: [], abandoned: [] });
    expect(filmRepo.listByStatus).not.toHaveBeenCalled();
    /* 这条扫描是一次性的（回收器每 30s 还会再来一轮，它不会）：跳过之后就得等
     * 下一次重启才有人接片，所以「为什么没接」必须在日志里读得到。 */
    expect(loggerMock.info).toHaveBeenCalledWith(expect.stringContaining("重启恢复扫描跳过"));
  });

  it("扫描自己炸了不许把启动打死，但要 Warn 出来", async () => {
    filmRepo.listByStatus.mockRejectedValue(new Error("no such table"));

    await expect(resumeStalledFilms()).resolves.toEqual({
      resumed: [],
      abandoned: [],
    });
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining("resumeStalledFilms 失败"),
    );
  });

  it("监看读数撞 SQLite 锁：重试穷尽后只留可读日志，不把在飞影片判死（ISSUE #5146）", async () => {
    rowsByStatus([{ id: "f-boom", status: "GENERATING" }]);
    /* 让 watchLoop 的第一跳（findById）连撞锁——重试穷尽后原样抛出。 */
    filmRepo.findById.mockRejectedValue(
      Object.assign(new Error("DB BUSY 模拟"), { code: "SQLITE_BUSY" }),
    );

    const result = await resumeStalledFilms();
    expect(result.resumed).toEqual(["f-boom"]);

    const inflight = (
      globalThis as { filmWatchInFlight_v1?: Map<string, Promise<void>> }
    ).filmWatchInFlight_v1?.get("f-boom");
    expect(inflight).toBeDefined();
    await inflight;

    /* 读失败 ≠ 任务失败：在飞镜头还有任务，判死就没人收产物。 */
    expect(filmRepo.markFailed).not.toHaveBeenCalled();
    const msgs = filmRepo.appendLog.mock.calls.map((c) => c[1].msg);
    expect(msgs.some((m) => m.includes("瞬时锁冲突"))).toBe(true);
    expect(loggerMock.error.mock.calls.map((c) => String(c[0])).join("|")).toContain("SQLITE_BUSY");
    /* 退场后清在飞表：boot 扫描还能接回。 */
    const registry = (globalThis as { filmWatchInFlight_v1?: Map<string, Promise<void>> })
      .filmWatchInFlight_v1;
    expect(registry?.size).toBe(0);
  });
});

/* ── 监看交接与收口的增量（#4220 ⊕ #4216）──────────────────
 * 循环体 rejection 的就地收口已由 #4216（watchFilm 里那道 .catch）收编，本组
 * 只钉它的两处增量：① 收口自身再炸（判失败/行日志也抛）时仍不冒 rejection；
 * ② 交接重读段（watchFilm 里 await previous 之后的 findById）不在 .catch 的
 * 收口面内——那是 watchFilm 起飞后、循环未起前的缝隙，让位退场而不是冒出去。
 * 「不冒 rejection」判据由 vitest 本身承压：冒出来即记败。 */
describe("监看交接与收口的增量（#4220）", () => {
  /* 在飞表的类型由 orchestrator.ts 的 `declare global` 增广进本项目（测试导入它），
   * 直接经 globalThis 读写，不用再过一道断言。 */
  const inFlightMap = (): Map<string, Promise<void>> | undefined => globalThis.filmWatchInFlight_v1;

  beforeEach(() => {
    globalThis.filmWatchInFlight_v1 = new Map();
  });

  /* 与「startFilm — 自主成片逐镜生成」那条用例同一套读序列：开头读一次、
   * 逐镜提交前每镜再读一次，监看（交接/首拍）是第三次。 */
  const oneShotRow = () => [
    {
      id: "s1",
      order: 0,
      prompt: "海边日落",
      negative: null,
      params: { videoWorkflowId: "wf-v", imageWorkflowId: "wf-i" },
    },
  ];

  it("收口自身再炸（判失败/行日志都抛）：rejection 仍不冒出，在飞表照常清空", async () => {
    /* 扫描会连查 GENERATING 与 COMPOSING 两轮；按状态各回各的，别让第二次扫描
     * 拿到同一条行、把「判失败/留痕」的 Once 桩提前消费掉。 */
    filmRepo.listByStatus.mockImplementation((statuses) =>
      Promise.resolve(statuses.includes("GENERATING") ? [{ id: "f-w", status: "GENERATING" }] : []),
    );
    filmRepo.findById.mockRejectedValue(new Error("SQLITE_BUSY: database is locked"));
    filmRepo.markFailed.mockRejectedValueOnce(new Error("db gone"));
    filmRepo.appendLog
      .mockResolvedValueOnce(undefined) /* 续跑留痕那条成功，让循环走进首拍 */
      .mockRejectedValueOnce(new Error("db gone"));

    await resumeStalledFilms();

    /* 收口动作各自再兜一层（.catch 内部的 try/catch）：两层都炸也不把刚处理完的
     * rejection 变回 unhandled。 */
    const inflight = inFlightMap()?.get("f-w");
    expect(inflight).toBeDefined();
    await inflight;
    expect(inFlightMap()?.size).toBe(0);
    expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining("监看循环异常终止"));
  });

  it("交接重读失败：让位退场不冒 rejection，也不误判失败", async () => {
    /* 先占住在飞表 = 「旧循环还在飞」的交接现场（#3867 的语义）。 */
    const seed = new Map<string, Promise<void>>();
    seed.set("f1", Promise.resolve());
    globalThis.filmWatchInFlight_v1 = seed;

    filmRepo.findById
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockResolvedValueOnce({ id: "f1", userId: "u1", status: "GENERATING" })
      .mockRejectedValue(new Error("SQLITE_BUSY: database is locked"));
    shotRepo.listByFilm.mockResolvedValue(oneShotRow());

    await startFilm("f1");

    await expect
      .poll(() => loggerMock.warn.mock.calls.map((c) => String(c[0])).join("|"))
      .toContain("监看交接重读失败");
    /* 让位 ≠ 判失败：影片交给 boot 恢复扫描接回，兜底不许越权改写用户可见状态。 */
    expect(filmRepo.markFailed).not.toHaveBeenCalled();
  });

  it("源码形态：收口走 watchFilm 的 .catch（#4216），交接守卫在场（#4220）", () => {
    /* 监看循环本体在 film-watch.ts（#4595 拆分）：收口与交接守卫的源码形态在那一份里。 */
    const src = readFileSync(path.join(import.meta.dirname, "film-watch.ts"), "utf8");
    expect(src).toContain("监看循环异常终止");
    expect(src).toContain("监看交接重读失败");
  });
});
