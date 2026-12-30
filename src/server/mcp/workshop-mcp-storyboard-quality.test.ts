/* sequential-await: 用例按顺序调用工具并读桩记录 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asRecord } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type {
  RenderShotImageInput,
  SubmitTaskResult,
  WorkshopMediaExecutor,
} from "./media-executor";

type MockShot = {
  approved?: boolean;
  axisSide?: string;
  characterIds?: Array<string>;
  duration?: number;
  id: string;
  imageUrl?: string;
  index?: number;
  sceneId?: string;
  screenDirection?: string;
  segments?: unknown;
  shotType?: string;
  status?: string;
};

const mock = vi.hoisted(() => ({
  session: {
    characters: [{ id: "c1" }],
    scenes: [{ id: "sc1" }],
    shots: [] as Array<MockShot>,
  },
  orchestrator: {
    buildStoryboard: vi.fn(() => Promise.resolve({ shotCount: 0, shots: [] as Array<MockShot> })),
    generateImage: vi.fn(() => Promise.resolve({ url: "/api/generated/fallback.png" })),
    getSession: vi.fn(() => Promise.resolve(mock.session)),
    setStoryboard: vi.fn((_id: string, shots: Array<MockShot>) => {
      mock.session.shots = shots;
      return Promise.resolve(shots);
    }),
  },
}));

vi.mock("~/server/workshop/orchestrator", () => mock.orchestrator);
vi.mock("~/server/agent/review-script-target", () => ({
  targetDurationSecOfProject: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("~/server/codefilm/mcp-compile", () => ({
  mcpCompileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  return Array.isArray(content)
    ? content
        .map((part) => {
          const text = asRecord(part)?.["text"];
          return typeof text === "string" ? text : "";
        })
        .join("\n")
    : "";
}

function jsonOf(result: unknown): Record<string, unknown> {
  return asRecord(JSON.parse(textOf(result))) ?? {};
}

function mediaExecutor(
  submitShotImage: (input: RenderShotImageInput) => Promise<SubmitTaskResult>,
): WorkshopMediaExecutor {
  return {
    autoselectShot: () => Promise.resolve({}),
    cancelTask: () => Promise.resolve({ cancelled: true }),
    compose: () => Promise.resolve({ status: "succeeded" }),
    getTaskStatus: () => Promise.resolve({ status: "failed", taskId: "t0" }),
    getVideoStatus: () => Promise.resolve({ status: "failed", taskId: "t0" }),
    regenerateShot: () => Promise.resolve({}),
    renderShotImage: () => Promise.resolve({ status: "failed" }),
    renderShotVideo: () => Promise.resolve({ status: "failed" }),
    reviewCharacter: () => Promise.resolve({}),
    reviewScript: () => Promise.resolve({}),
    reviewShot: () => Promise.resolve({}),
    reviewShotImageReview: () => Promise.resolve({}),
    reviseScript: () => Promise.resolve({}),
    startRun: () =>
      Promise.resolve({
        action: { kind: "idle" },
        engineKick: "unavailable",
        projectId: "p1",
        run: normalizeProductionRun(null),
        wrote: true,
      }),
    submitCompose: () => Promise.resolve({ status: "submitted" as const, taskId: "c1" }),
    submitShotImage,
  };
}

async function connect(media?: WorkshopMediaExecutor) {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({
    schemaGuard: () => undefined,
    ...(media ? { media } : {}),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "storyboard-quality-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

beforeEach(() => {
  mock.orchestrator.buildStoryboard.mockClear();
  mock.orchestrator.generateImage.mockClear();
  mock.orchestrator.getSession.mockClear();
  mock.orchestrator.setStoryboard.mockClear();
  mock.session.shots = [];
});

describe("工坊 MCP 分镜质量闸", () => {
  it("set_storyboard 回包带 quality：重复 id / 重复 index / 悬空角色与场景进 blocking，字段联动进 warnings", async () => {
    const client = await connect();
    const shots: Array<MockShot> = [
      { characterIds: ["c1"], duration: 3, id: "s1", index: 1, sceneId: "sc1" },
      {
        characterIds: ["ghost-char"],
        duration: 3,
        id: "s1",
        index: 1,
        sceneId: "ghost-scene",
        segments: [{ end: 1, start: 2 }],
      },
    ];
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: { sessionId: "sess_1", shots },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    const quality = asRecord(data["quality"]) ?? {};
    const blocking = Array.isArray(quality["blocking"]) ? quality["blocking"].join("；") : "";
    const warnings = Array.isArray(quality["warnings"]) ? quality["warnings"].join("；") : "";
    expect(blocking).toContain("镜头 id 重复：s1");
    expect(blocking).toContain("镜号重复：1");
    expect(blocking).toContain("不存在的角色 ghost-char");
    expect(blocking).toContain("不存在的场景 ghost-scene");
    expect(warnings).toContain("segments 有 1 段被跳过");
    expect(Array.isArray(data["shots"])).toBe(true);
  });

  it("set_storyboard 回包把越轴判据列为 blocking，说明轴线字段已进入同一质量闸", async () => {
    const client = await connect();
    const shots: Array<MockShot> = [
      {
        axisSide: "left",
        characterIds: ["c1"],
        duration: 3,
        id: "s1",
        index: 1,
        sceneId: "sc1",
        screenDirection: "toward-right",
        shotType: "wide",
      },
      {
        axisSide: "right",
        characterIds: ["c1"],
        duration: 3,
        id: "s2",
        index: 2,
        sceneId: "sc1",
        screenDirection: "toward-left",
        shotType: "close",
      },
    ];
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: { sessionId: "sess_1", shots },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    const quality = asRecord(data["quality"]) ?? {};
    const blocking = Array.isArray(quality["blocking"]) ? quality["blocking"].join("；") : "";
    expect(blocking).toContain("画面方向相反");
    expect(blocking).toContain("涉嫌越轴");
  });

  it("build_storyboard 回包同样带 quality，与 run 路径共用无角色阻断判据", async () => {
    mock.orchestrator.buildStoryboard.mockResolvedValueOnce({
      shotCount: 1,
      shots: [{ duration: 3, id: "s1", index: 1, sceneId: "sc1" }],
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_build_storyboard",
      arguments: { sessionId: "sess_1" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const data = jsonOf(result);
    const quality = asRecord(data["quality"]) ?? {};
    const blocking = Array.isArray(quality["blocking"]) ? quality["blocking"].join("；") : "";
    expect(blocking).toContain("全部镜头都没有关联角色");
  });

  it("generate_image 拒绝被人工驳回的镜头并列出原因，不提交执行器", async () => {
    mock.session.shots = [
      { approved: false, characterIds: ["c1"], duration: 3, id: "s1", index: 1, sceneId: "sc1" },
    ];
    const submitShotImage = vi.fn(() =>
      Promise.resolve({ status: "submitted" as const, taskId: "t1" }),
    );
    const client = await connect(mediaExecutor(submitShotImage));
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("已被人工驳回");
    expect(textOf(result)).toContain("s1");
    expect(submitShotImage).not.toHaveBeenCalled();
    expect(mock.orchestrator.generateImage).not.toHaveBeenCalled();
  });

  it("generate_image 拒绝 blocking 镜头并列出质量原因，不提交执行器", async () => {
    mock.session.shots = [
      {
        characterIds: ["ghost-char"],
        duration: 0,
        id: "s1",
        index: 1,
        sceneId: "ghost-scene",
      },
    ];
    const submitShotImage = vi.fn(() =>
      Promise.resolve({ status: "submitted" as const, taskId: "t1" }),
    );
    const client = await connect(mediaExecutor(submitShotImage));
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("不存在的角色 ghost-char");
    expect(textOf(result)).toContain("不存在的场景 ghost-scene");
    expect(submitShotImage).not.toHaveBeenCalled();
  });

  it("批量生图逐镜过闸：被驳回镜头进 failed，其余正常提交", async () => {
    mock.session.shots = [
      { approved: false, characterIds: ["c1"], duration: 3, id: "s1", index: 1, sceneId: "sc1" },
      { characterIds: ["c1"], duration: 3, id: "s2", index: 2, sceneId: "sc1" },
    ];
    const submitShotImage = vi.fn((input: { shotId?: string | undefined }) =>
      Promise.resolve({ status: "submitted" as const, taskId: `t-${input.shotId ?? "x"}` }),
    );
    const client = await connect(mediaExecutor(submitShotImage));
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotIds: ["s1", "s2"] },
    });
    expect(result.isError, textOf(result)).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("EXECUTION_FAILED");
    expect(String(data["error"])).toContain("已被人工驳回");
    expect(submitShotImage).toHaveBeenCalledTimes(1);
    expect(submitShotImage).toHaveBeenCalledWith(expect.objectContaining({ shotId: "s2" }));
    expect(Array.isArray(data["ok"]) ? data["ok"] : []).toEqual([
      expect.objectContaining({ shotId: "s2" }),
    ]);
    const failed = Array.isArray(data["failed"]) ? JSON.stringify(data["failed"]) : "";
    expect(failed).toContain("s1");
    expect(failed).toContain("已被人工驳回");
  });
});
