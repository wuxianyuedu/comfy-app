/**
 * `codeFilm` router 的执行者测试（E3 挂载即欠执行者）+ wire 入参判据。
 * 三个 procedure 都真调用一次：非法合同走 BAD_REQUEST 且带字段路径，合法合同
 * 经 JSON wire 往返后仍能编译 / 校验 / 预览 —— 防止客户端拼错合同形状到服务端才炸。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";
import type * as AppRuntimeLogModule from "~/lib/log/app-runtime-log";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/log/app-runtime-log", async (importOriginal) => ({
  ...(await importOriginal<typeof AppRuntimeLogModule>()),
  createAppRuntimeLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
/* P1 的 generate / render 走 LLM 与入队：测试里换成确定性假件，只验 router 接线。 */
vi.mock("~/lib/codefilm/contract-compiler.server", () => ({
  compileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));
vi.mock("~/server/codefilm/orchestrator", () => ({
  runCodeFilm: vi.fn(() => Promise.resolve({ projectId: null, shotsWritten: 1, tasks: [] })),
}));
vi.mock("~/lib/core/repository-task", () => ({
  taskRepository: {
    findByIdsWithImages: vi.fn(() => Promise.resolve([])),
  },
}));
/* P2′ 的季落库是 IO：测试里换成确定性假件，只验 router 接线。 */
vi.mock("~/server/codefilm/season-orchestrator", () => ({
  renderSeason: vi.fn(() =>
    Promise.resolve({ episodesWritten: [1], seasonId: "season-1", shotsWritten: 1 }),
  ),
}));
/* P3-B 的 ffmpeg 真渲染是 IO：测试里换成假件，只验 router 接线。 */
vi.mock("~/server/codefilm/render-video", () => ({
  renderVideo: vi.fn(() =>
    Promise.resolve({ clipUrl: "/api/generated/films/test.mp4", outputPath: "/tmp/test.mp4" }),
  ),
}));
vi.mock("~/server/codefilm/render-three", () => ({
  renderThree: vi.fn(() =>
    Promise.resolve({
      clipUrl: "/api/generated/films/test-three.mp4",
      outputPath: "/tmp/test-three.mp4",
      renderedFrames: 1,
    }),
  ),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { codeFilmRouter } from "~/server/api/routers/code-film";
import { errorEnvelope, makeCtx } from "./helpers/trpc";
import { throughJsonWire } from "./helpers/wire-contract";

const caller = createCallerFactory(codeFilmRouter)(makeCtx());

/** 一份最小合法合同（一镜，帧数自洽）。 */
const CONTRACT = {
  meta: { title: "一镜", fps: 24 },
  layout: [{ id: "hero", kind: "character", position: { x: 0, y: 0 } }],
  shots: [
    {
      id: "s1",
      index: 0,
      description: "抬头",
      duration: 2,
      characterIds: ["hero"],
      actionBeats: [{ t: 0, actorId: "hero", action: "抬头" }],
    },
  ],
  timeline: {
    totalFrames: 48,
    shots: [{ shotId: "s1", startFrame: 0, endFrame: 48 }],
  },
  qaRules: { maxShots: 8, maxFrames: 500 },
};

/** 一份最小合法季合同（一集一镜）。 */
const SEASON = {
  meta: { title: "雨夜", fps: 24 },
  layout: [{ id: "hero", kind: "character", position: { x: 0, y: 0 } }],
  episodes: [
    {
      episodeNumber: 1,
      title: "启程",
      contract: {
        meta: { title: "e1", fps: 24 },
        layout: [],
        shots: [
          {
            id: "e1s1",
            index: 0,
            description: "抬头",
            duration: 1,
            characterIds: ["hero"],
          },
        ],
        timeline: {
          totalFrames: 24,
          shots: [{ shotId: "e1s1", startFrame: 0, endFrame: 24 }],
        },
      },
    },
  ],
  qaRules: { maxShots: 8, maxFrames: 500 },
};

describe("codeFilm router / 执行者", () => {
  it("compile：合法合同经 wire 往返后编译成功并补出默认值", async () => {
    const result = await caller.compile(throughJsonWire(CONTRACT));
    expect(result.contract.renderBackend).toBe("comfy");
    expect(result.contract.shots[0]?.shotType).toBe("medium");
  });

  it("validate：合法合同零问题", async () => {
    const report = await caller.validate(throughJsonWire(CONTRACT));
    expect(report).toEqual({ ok: true, issues: [] });
  });

  it("toShots：给出镜头与运行入参", async () => {
    const result = await caller.toShots({ contract: CONTRACT, fps: 12 });
    expect(result.shots).toHaveLength(1);
    expect(result.runs[0]?.values.frames).toBe(24);
  });

  it("非法合同：compile 抛 BAD_REQUEST 且带字段路径", async () => {
    const bad = { ...CONTRACT, shots: [{ ...CONTRACT.shots[0], shotType: "bad" }] };
    const err = await errorEnvelope(caller.compile(bad));
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.message).toContain("shotType");
  });

  it("toShots：QA 不通过的合同被拒绝而非静默产出", async () => {
    const bad = {
      ...CONTRACT,
      shots: [{ ...CONTRACT.shots[0], characterIds: ["ghost"] }],
    };
    const err = await errorEnvelope(caller.toShots({ contract: bad }));
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.message).toContain("静态 QA");
  });

  it("generate：LLM 编译入口真调用", async () => {
    const result = await caller.generate({ scriptMarkdown: "水豚扫落叶，战舰降临" });
    expect(result.attempts).toBe(1);
  });

  it("render：落库 + 逐镜入队入口真调用", async () => {
    const result = await caller.render({
      contract: CONTRACT,
      videoWorkflowId: "wf-video",
    });
    expect(result.shotsWritten).toBe(1);
  });

  it("status：按 taskId 批量查状态", async () => {
    const rows = await caller.status({ taskIds: ["task-1"] });
    expect(rows).toEqual([{ id: "task-1", status: "NOT_FOUND" }]);
  });

  it("seasonPreview：季合同拆集预览真调用", async () => {
    const result = await caller.seasonPreview(throughJsonWire(SEASON));
    expect(result.episodes).toHaveLength(1);
  });

  it("renderSeason：逐集落库入口真调用", async () => {
    const result = await caller.renderSeason({
      season: SEASON,
      seasonId: "season-1",
    });
    expect(result.shotsWritten).toBe(1);
  });

  it("renderVideo：合同过 QA 后真调用代码渲染入口", async () => {
    const result = await caller.renderVideo({
      contract: CONTRACT,
      renderId: "shot-1",
    });
    expect(result.clipUrl).toContain("test.mp4");
  });

  it("renderVideo(three)：按 COMFYAPP_BLENDER_ENGINE 解析 VRM 资产；缺件报可读 PRECONDITION_FAILED", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "codefilm-vrm-preview-"));
    const engineDir = path.join(root, "engine");
    const vrmDir = path.join(engineDir, "assets", "vrm");
    const asset = path.join(vrmDir, "seed_san.vrm");
    mkdirSync(vrmDir, { recursive: true });
    writeFileSync(asset, "fake-vrm-bytes");
    const previous = process.env["COMFYAPP_BLENDER_ENGINE"];
    process.env["COMFYAPP_BLENDER_ENGINE"] = engineDir;
    try {
      const contract = {
        ...CONTRACT,
        characters: [{ id: "hero", modelRef: "seed_san" }],
      };
      const result = await caller.renderVideo({
        backend: "three",
        contract,
        renderId: "shot-vrm",
      });
      expect(result.clipUrl).toContain("test-three.mp4");

      rmSync(asset);
      const missing = await errorEnvelope(
        caller.renderVideo({ backend: "three", contract, renderId: "shot-vrm-missing" }),
      );
      expect(missing.code).toBe("PRECONDITION_FAILED");
      expect(missing.message).toContain("seed_san");
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_BLENDER_ENGINE"];
      } else {
        process.env["COMFYAPP_BLENDER_ENGINE"] = previous;
      }
      rmSync(root, { force: true, recursive: true });
    }
  });
});
