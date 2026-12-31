/* sequential-await: 用例按顺序调用起 run / 控制动词并断言每一步 run 状态 */
/**
 * FR-AG-04 自主成片 MCP 起 / 管统一入口：
 * `workshop_start_run` 默认立即回 runId/handle（不阻塞），可带 wait 有界等到停点；
 * `workshop_control_run` 统一 pause / resume / approve / cancel / regenerate_shot，
 * 并验证 MCP 起 run → 状态 running → 暂停 → 批准 → 终态 → 重出单镜的完整链路。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { asRecord, isRecord } from "~/lib/is-record";
import type { WorkshopMediaExecutor } from "./media-executor";
import { waitSecondsBudget } from "./workshop-run-wait";

const harness = vi.hoisted(() => {
  const state = {
    controls: [] as Array<{ opts: unknown; sessionId: string; verb: string }>,
    run: {
      approvalMode: "stage",
      log: [] as Array<unknown>,
      runId: "run_0",
      status: "idle",
    } as Record<string, unknown>,
    startInput: null as Record<string, unknown> | null,
    statusCalls: 0,
    statusQueue: [] as Array<string>,
    unavailable: false,
  };
  const orchestrator = {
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
    startRun: vi.fn((_sessionId: string, input?: Record<string, unknown>) => {
      state.startInput = input ?? null;
      state.run = {
        ...state.run,
        approvalMode:
          typeof input?.["approvalMode"] === "string"
            ? input["approvalMode"]
            : state.run["approvalMode"],
        runId: "run_1",
        status: "running",
      };
      return Promise.resolve({
        action: { kind: "generate_script" },
        engineKick: state.unavailable ? "unavailable" : "kicked",
        projectId: "proj_1",
        run: state.run,
        wrote: true,
      });
    }),
    getRunStatus: vi.fn(() => {
      state.statusCalls += 1;
      const next = state.statusQueue.shift();
      if (next !== undefined) {
        state.run = { ...state.run, status: next };
      }
      return Promise.resolve({ action: { kind: "idle" }, projectId: "proj_1", run: state.run });
    }),
    controlRun: vi.fn((sessionId: string, verb: string, opts?: unknown) => {
      state.controls.push({ opts, sessionId, verb });
      if (verb === "pause") {
        state.run = { ...state.run, status: "paused" };
      } else if (verb === "resume" || verb === "approve") {
        state.run = { ...state.run, status: "running" };
      } else if (verb === "cancel") {
        state.run = { ...state.run, status: "cancelled" };
      }
      return Promise.resolve({
        action: { kind: "idle" },
        engineKick: "kicked",
        projectId: "proj_1",
        run: state.run,
        wrote: true,
      });
    }),
  };
  return { orchestrator, state };
});
vi.mock("~/server/workshop/orchestrator", () => harness.orchestrator);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = asRecord(part)?.["text"];
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

function jsonOf(result: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(textOf(result));
  return isRecord(parsed) ? parsed : {};
}

function mediaStub(): WorkshopMediaExecutor {
  return {
    autoselectShot: vi.fn(),
    cancelTask: vi.fn(),
    compose: vi.fn(),
    getTaskStatus: vi.fn(),
    getVideoStatus: vi.fn(),
    regenerateShot: vi.fn(() => Promise.resolve({ ok: true })),
    renderShotImage: vi.fn(),
    renderShotVideo: vi.fn(),
    reviewCharacter: vi.fn(),
    reviewScript: vi.fn(),
    reviewShot: vi.fn(),
    reviewShotImageReview: vi.fn(),
    reviseScript: vi.fn(),
    startRun: vi.fn(),
    submitCompose: vi.fn(),
    submitShotImage: vi.fn(),
  };
}

async function connect(media?: WorkshopMediaExecutor): Promise<Client> {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer(media === undefined ? {} : { media });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "run-tool-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function resetHarness(): void {
  harness.state.controls = [];
  harness.state.run = { approvalMode: "stage", log: [], runId: "run_0", status: "idle" };
  harness.state.startInput = null;
  harness.state.statusCalls = 0;
  harness.state.statusQueue = [];
  harness.state.unavailable = false;
  harness.orchestrator.startRun.mockClear();
  harness.orchestrator.getRunStatus.mockClear();
  harness.orchestrator.controlRun.mockClear();
}

describe("MCP 自主成片起 / 管工具", () => {
  it("MCP 起 run → 状态 running → 暂停 → 批准 → 取消到终态，输入全字段透传", async () => {
    resetHarness();
    const client = await connect();
    const started = await client.callTool({
      name: "workshop_start_run",
      arguments: {
        sessionId: "sess_1",
        approvalMode: "auto",
        imageWorkflowId: "wf_i",
        videoWorkflowId: "wf_v",
        skillSlug: "anime-cel-tv",
        goal: "测试目标",
      },
    });
    expect(started.isError, textOf(started)).toBeFalsy();
    const startedJson = jsonOf(started);
    expect(startedJson["runId"]).toBe("run_1");
    expect(startedJson["handle"]).toBe("run_1");
    expect(startedJson["outcome"]).toBe("running");
    expect(startedJson["pending"]).toBe(false);
    expect(startedJson["engineKick"]).toBe("kicked");
    expect(harness.state.startInput).toMatchObject({
      approvalMode: "auto",
      goal: "测试目标",
      imageWorkflowId: "wf_i",
      skillSlug: "anime-cel-tv",
      videoWorkflowId: "wf_v",
    });
    /* 默认不阻塞：启动后不拉状态轮询。 */
    expect(harness.state.statusCalls).toBe(0);

    const status = await client.callTool({
      name: "workshop_get_run_status",
      arguments: { sessionId: "sess_1" },
    });
    expect(status.isError, textOf(status)).toBeFalsy();
    expect(asRecord(jsonOf(status)["run"])?.["status"]).toBe("running");

    const paused = await client.callTool({
      name: "workshop_control_run",
      arguments: { sessionId: "sess_1", action: "pause" },
    });
    expect(paused.isError, textOf(paused)).toBeFalsy();
    expect(asRecord(jsonOf(paused)["run"])?.["status"]).toBe("paused");
    expect(harness.orchestrator.controlRun).toHaveBeenLastCalledWith("sess_1", "pause", undefined);

    const approved = await client.callTool({
      name: "workshop_control_run",
      arguments: { sessionId: "sess_1", action: "approve", appendBudget: 20 },
    });
    expect(approved.isError, textOf(approved)).toBeFalsy();
    expect(asRecord(jsonOf(approved)["run"])?.["status"]).toBe("running");
    expect(harness.orchestrator.controlRun).toHaveBeenLastCalledWith("sess_1", "approve", {
      appendBudget: 20,
    });

    const cancelled = await client.callTool({
      name: "workshop_control_run",
      arguments: { sessionId: "sess_1", action: "cancel" },
    });
    expect(cancelled.isError, textOf(cancelled)).toBeFalsy();
    expect(asRecord(jsonOf(cancelled)["run"])?.["status"]).toBe("cancelled");
  });

  it("wait 选项：auto + wait 跑到终态；宿主无法拉起时立即 pending 并可续查状态", async () => {
    resetHarness();
    const client = await connect();
    harness.state.statusQueue = ["done"];
    const waited = await client.callTool({
      name: "workshop_start_run",
      arguments: { sessionId: "sess_1", approvalMode: "auto", wait: true, waitSeconds: 5 },
    });
    expect(waited.isError, textOf(waited)).toBeFalsy();
    const waitedJson = jsonOf(waited);
    expect(waitedJson["pending"]).toBe(false);
    expect(waitedJson["outcome"]).toBe("done");
    expect(waitedJson["runId"]).toBe("run_1");

    resetHarness();
    harness.state.unavailable = true;
    harness.state.statusQueue = ["running"];
    const pending = await client.callTool({
      name: "workshop_start_run",
      arguments: { sessionId: "sess_1", waitSeconds: 5 },
    });
    expect(pending.isError, textOf(pending)).toBeFalsy();
    const pendingJson = jsonOf(pending);
    expect(pendingJson["pending"]).toBe(true);
    expect(pendingJson["outcome"]).toBe("running");
    expect(String(pendingJson["note"])).toContain("workshop_get_run_status");

    resetHarness();
    harness.state.statusQueue = ["awaiting_approval"];
    const continued = await client.callTool({
      name: "workshop_get_run_status",
      arguments: { sessionId: "sess_1", wait: true, waitSeconds: 5 },
    });
    expect(continued.isError, textOf(continued)).toBeFalsy();
    const continuedJson = jsonOf(continued);
    expect(continuedJson["pending"]).toBe(false);
    expect(continuedJson["outcome"]).toBe("awaiting_approval");
  });

  it("waitSeconds 预算：未点名立即返回，点名按上限 60 截断", () => {
    expect(waitSecondsBudget(undefined, undefined)).toBe(0);
    expect(waitSecondsBudget(false, undefined)).toBe(0);
    expect(waitSecondsBudget(true, undefined)).toBe(50);
    expect(waitSecondsBudget(undefined, 5)).toBe(5);
    expect(waitSecondsBudget(true, 200)).toBe(60);
  });

  it("regenerate_shot 经应用媒体执行器转调；缺参数 / 缺媒体给可行动错误", async () => {
    resetHarness();
    const media = mediaStub();
    const regenerateShot = vi.fn(() => Promise.resolve({ ok: true }));
    media.regenerateShot = regenerateShot;
    const client = await connect(media);
    const regen = await client.callTool({
      name: "workshop_control_run",
      arguments: {
        sessionId: "sess_1",
        action: "regenerate_shot",
        shotId: "shot_1",
        mode: "reprompt",
        newPrompt: "更亮",
      },
    });
    expect(regen.isError, textOf(regen)).toBeFalsy();
    expect(regenerateShot).toHaveBeenCalledWith({
      sessionId: "sess_1",
      shotId: "shot_1",
      mode: "reprompt",
      newPrompt: "更亮",
    });

    const missingMode = await client.callTool({
      name: "workshop_control_run",
      arguments: { sessionId: "sess_1", action: "regenerate_shot", shotId: "shot_1" },
    });
    expect(missingMode.isError).toBe(true);
    expect(textOf(missingMode)).toContain("mode");

    const noMediaClient = await connect();
    const noMedia = await noMediaClient.callTool({
      name: "workshop_control_run",
      arguments: {
        sessionId: "sess_1",
        action: "regenerate_shot",
        shotId: "shot_1",
        mode: "gacha",
      },
    });
    expect(noMedia.isError).toBe(true);
    expect(textOf(noMedia)).toContain("媒体执行器");
  });
});
