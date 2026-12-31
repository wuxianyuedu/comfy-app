/* sequential-await: 用例逐镜顺序推进状态机并逐条断言 */
/** 代码成片机器面行为测试：合同 → start 返回影片 id → status 走到完成 → get_film 返回成片路径与各镜版本。 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";
import type * as LoggerModule from "~/lib/core/logger";
import type * as AppRuntimeLogModule from "~/lib/log/app-runtime-log";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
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
vi.mock("~/server/workshop/orchestrator", () => ({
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
}));
vi.mock("~/server/codefilm/mcp-compile", () => ({
  mcpCompileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});
vi.mock("~/server/codefilm/render-runner", () => ({
  startShotRender: vi.fn(async (film: { id: string }, shotId: string) => {
    const { codeFilmRenderRepository } = await import("~/lib/core/repository-codefilm");
    return codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "test",
      filmId: film.id,
      shotId,
    });
  }),
  cancelShotRender: vi.fn(async (userId: string, renderId: string) => {
    const { codeFilmRenderRepository } = await import("~/lib/core/repository-codefilm");
    const row = await codeFilmRenderRepository.findByIdForUser(userId, renderId);
    if (row === null) {
      return false;
    }
    return codeFilmRenderRepository.cancelIfActive(renderId);
  }),
}));
vi.mock("~/server/codefilm/compose-codefilm", () => ({
  composeCodeFilm: vi.fn(() => {
    return Promise.resolve({
      durationSec: 2,
      outputUrl: "/api/generated/films/codefilm_machine_test.mp4",
      path: "/tmp/codefilm_machine_test.mp4",
    });
  }),
}));

import { codeFilmRenderRepository } from "~/lib/core/repository-codefilm";
import {
  cancelCodeFilmMachine,
  getCodeFilmMachineResult,
  getCodeFilmStatus,
  startCodeFilmRender,
} from "~/server/codefilm/machine-surface";
import type { CodeFilmExecutor } from "./codefilm-executor";

const USER = "user-a";

const CONTRACT = {
  meta: { fps: 24, title: "机器面测试片" },
  layout: [{ id: "hero", kind: "character", position: { x: 0, y: 0 } }],
  shots: [
    {
      actionBeats: [{ action: "抬头", actorId: "hero", t: 0 }],
      characterIds: ["hero"],
      description: "猫抬头",
      duration: 1,
      id: "s1",
      index: 0,
    },
  ],
  timeline: { shots: [{ endFrame: 24, shotId: "s1", startFrame: 0 }], totalFrames: 24 },
};

const executor: CodeFilmExecutor = {
  startRender: (input) => startCodeFilmRender({ ...input, userId: USER }),
  getStatus: (input) => getCodeFilmStatus({ ...input, userId: USER }),
  cancel: (input) => cancelCodeFilmMachine({ ...input, userId: USER }),
  getFilm: (input) => getCodeFilmMachineResult({ ...input, userId: USER }),
};

async function connect() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ codefilm: executor });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "codefilm-machine-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function jsonOf(result: unknown): Record<string, unknown> {
  if (!isPlainRecord(result) || !isUnknownArray(result["content"])) {
    throw new Error("MCP tool result has no content array");
  }
  const parts = result["content"].filter(isPlainRecord);
  const text = parts.map((part) => (typeof part["text"] === "string" ? part["text"] : "")).join("");
  const parsed: unknown = JSON.parse(text || "{}");
  if (!isPlainRecord(parsed)) {
    throw new Error("MCP tool result is not a JSON object");
  }
  return parsed;
}

function shotsOf(value: unknown): Array<Record<string, unknown>> {
  return isUnknownArray(value) ? value.filter(isPlainRecord) : [];
}

describe("代码成片 MCP 机器面", () => {
  it("合同合法 → start 返回影片 id → status 走到完成 → get_film 返回成片路径与各镜采用版本", async () => {
    const client = await connect();
    const started = jsonOf(
      await client.callTool({
        arguments: { contract: CONTRACT, title: "机器面测试片" },
        name: "codefilm_start_render",
      }),
    );
    expect(started["ok"]).toBe(true);
    const filmId = String(started["filmId"]);
    expect(filmId).not.toBe("");
    const startedShots = shotsOf(started["shots"]);
    expect(startedShots).toHaveLength(1);

    const rows = await codeFilmRenderRepository.listByFilm(filmId);
    for (const row of rows) {
      await codeFilmRenderRepository.markRunning(row.id, new Date());
      await codeFilmRenderRepository.finishIfRunning(row.id, {
        outputUrl: "/api/generated/films/s1.mp4",
        status: "DONE",
      });
    }

    const status = jsonOf(
      await client.callTool({
        arguments: { filmId, wait: true },
        name: "codefilm_get_status",
      }),
    );
    expect(status["ok"]).toBe(true);
    expect(status["outcome"]).toBe("succeeded");
    expect(String(status["finalVideo"])).toContain("codefilm_machine_test.mp4");

    const film = jsonOf(
      await client.callTool({ arguments: { filmId }, name: "codefilm_get_film" }),
    );
    expect(film["ok"]).toBe(true);
    expect(String(film["finalVideo"])).toContain("codefilm_machine_test.mp4");
    expect(String(film["path"])).toContain("codefilm_machine_test.mp4");
    const shots = shotsOf(film["shots"]);
    expect(shots).toHaveLength(1);
    expect(shots[0]?.["shotId"]).toBe("s1");
    expect(shots[0]?.["renderId"]).toBe(startedShots[0]?.["renderId"]);
    expect(shots[0]?.["fallback"]).toBe(true);
  });

  it("等待到上限返回 pending + timedOut（不是失败），真实渲染失败回 ok:false", async () => {
    const started = jsonOf(
      await connect().then((client) =>
        client.callTool({
          arguments: { contract: CONTRACT, title: "超时测试片" },
          name: "codefilm_start_render",
        }),
      ),
    );
    const filmId = String(started["filmId"]);
    const timed = jsonOf(
      await executor.getStatus({ filmId, wait: true, waitSeconds: 1 }).then((value) => ({
        content: [{ text: JSON.stringify(value), type: "text" as const }],
      })),
    );
    expect(timed["ok"]).toBe(true);
    expect(timed["pending"]).toBe(true);
    expect(timed["timedOut"]).toBe(true);
    expect(timed["outcome"]).toBe("pending");

    const rows = await codeFilmRenderRepository.listByFilm(filmId);
    const row = rows[0];
    expect(row).toBeDefined();
    if (row === undefined) {
      return;
    }
    await codeFilmRenderRepository.markRunning(row.id, new Date());
    await codeFilmRenderRepository.finishIfRunning(row.id, {
      error: "Blender 崩了",
      status: "FAILED",
    });
    const failed = await executor.getStatus({ filmId });
    expect(failed.ok).toBe(false);
    expect(failed.outcome).toBe("failed");
    expect(failed.error).toContain("Blender 崩了");
    expect(failed.issues).toEqual([]);
  });
});
