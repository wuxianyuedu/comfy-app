import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";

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

  generateImage: vi.fn(),
  submitVideo: vi.fn(),
  pollVideo: vi.fn(),
  composeFinal: vi.fn(),
  getSession: vi.fn(() => null),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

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

describe("工坊 MCP 评审/重出工具", () => {
  it("注册评审与重出工具，并经媒体执行器调用同一入口", async () => {
    const media = {
      submitShotImage: vi.fn(),
      renderShotImage: vi.fn(),
      renderShotVideo: vi.fn(),
      startRun: vi.fn(() =>
        Promise.resolve({
          action: { kind: "idle" as const },
          engineKick: "unavailable" as const,
          projectId: "p1",
          run: normalizeProductionRun(null),
          wrote: true,
        }),
      ),
      submitCompose: vi.fn(),
      compose: vi.fn(),
      getVideoStatus: vi.fn(),
      getTaskStatus: vi.fn(),
      cancelTask: vi.fn(),
      reviewScript: vi.fn(() => Promise.resolve({ verdict: { pass: true }, history: [] })),
      reviseScript: vi.fn(() => Promise.resolve({ markdown: "# new" })),
      listScriptRevisions: vi.fn(() => Promise.resolve({ versions: [] })),
      restoreScriptRevision: vi.fn(() =>
        Promise.resolve({ undoRevisionId: "rev2", markdown: "# old", restoredId: "rev1" }),
      ),
      reviewShot: vi.fn(() => Promise.resolve({ verdict: { pass: false, issues: ["x"] } })),
      reviewShotImageReview: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      reviewCharacter: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      autoselectShot: vi.fn(() =>
        Promise.resolve({ winnerTaskId: "t2", winnerImageUrl: "http://img", candidates: [] }),
      ),
      regenerateShot: vi.fn(() => Promise.resolve({ ok: true })),
    };

    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const local = new Client({ name: "review-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), local.connect(clientSide)]);

    const listed = await local.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "workshop_review_script",
        "workshop_revise_script",
        "workshop_list_script_revisions",
        "workshop_restore_script_revision",
        "workshop_review_shot",
        "workshop_review_shot_image",
        "workshop_review_character",
        "workshop_autoselect_shot",
        "workshop_regenerate_shot",
      ]),
    );

    const rs = await local.callTool({
      name: "workshop_review_script",
      arguments: { sessionId: "s1" },
    });
    expect(rs.isError, textOf(rs)).toBeFalsy();
    expect(media.reviewScript).toHaveBeenCalledWith({ sessionId: "s1" });

    const rv = await local.callTool({
      name: "workshop_revise_script",
      arguments: { sessionId: "s1" },
    });
    expect(rv.isError, textOf(rv)).toBeFalsy();
    expect(media.reviseScript).toHaveBeenCalledWith({ sessionId: "s1" });

    const lrev = await local.callTool({
      name: "workshop_list_script_revisions",
      arguments: { sessionId: "s1" },
    });
    expect(lrev.isError, textOf(lrev)).toBeFalsy();
    expect(media.listScriptRevisions).toHaveBeenCalledWith({ sessionId: "s1" });

    const rrev = await local.callTool({
      name: "workshop_restore_script_revision",
      arguments: { sessionId: "s1", revisionId: "rev1" },
    });
    expect(rrev.isError, textOf(rrev)).toBeFalsy();
    expect(media.restoreScriptRevision).toHaveBeenCalledWith({
      sessionId: "s1",
      revisionId: "rev1",
    });

    const shot = await local.callTool({
      name: "workshop_review_shot",
      arguments: { sessionId: "s1", shotId: "shot-1" },
    });
    expect(shot.isError, textOf(shot)).toBeFalsy();
    expect(media.reviewShot).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });

    const img = await local.callTool({
      name: "workshop_review_shot_image",
      arguments: { sessionId: "s1", shotId: "shot-1" },
    });
    expect(img.isError, textOf(img)).toBeFalsy();
    expect(media.reviewShotImageReview).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });

    const ch = await local.callTool({
      name: "workshop_review_character",
      arguments: { sessionId: "s1", characterId: "c1" },
    });
    expect(ch.isError, textOf(ch)).toBeFalsy();
    expect(media.reviewCharacter).toHaveBeenCalledWith({ sessionId: "s1", characterId: "c1" });

    const auto = await local.callTool({
      name: "workshop_autoselect_shot",
      arguments: { sessionId: "s1", shotId: "shot-1", taskIds: ["t1", "t2"] },
    });
    expect(auto.isError, textOf(auto)).toBeFalsy();
    expect(media.autoselectShot).toHaveBeenCalledWith({
      sessionId: "s1",
      shotId: "shot-1",
      taskIds: ["t1", "t2"],
    });

    const regen = await local.callTool({
      name: "workshop_regenerate_shot",
      arguments: { sessionId: "s1", shotId: "shot-1", mode: "reprompt", newPrompt: "更亮" },
    });
    expect(regen.isError, textOf(regen)).toBeFalsy();
    expect(media.regenerateShot).toHaveBeenCalledWith({
      sessionId: "s1",
      shotId: "shot-1",
      mode: "reprompt",
      newPrompt: "更亮",
    });
  });
});
