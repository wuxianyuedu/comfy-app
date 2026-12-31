// @affected-source docs/workshop-mcp.md
/**
 * 工坊 MCP 工具清单对账：文档表 ⇄ 实际注册集合 ⇄ SERVER_INSTRUCTIONS。
 * 新增工具但漏改文档表 / instructions 提到未注册工具名，本用例红；
 * 外发给 AI 的工具名 / 描述 / instructions 里出现 tracker 引用同样判红。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { refsInLine } from "../../../scripts/gates/check-issue-refs.mjs";
import type { WorkshopMediaExecutor } from "./media-executor";

vi.mock("~/server/workshop/orchestrator", () => ({
  readProjectWorkflowDefaultsByProjectId: vi.fn(() => ({
    imageWorkflowId: "",
    videoWorkflowId: "",
    lipSyncWorkflowId: "",
    ttsWorkflowId: "",
  })),
  getProjectOwnerByProjectId: vi.fn(() => ({ id: "proj_1", name: "P", userId: "u1" })),
  upsertProjectWorkflowDefaultsByProjectId: vi.fn(() => undefined),
}));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

/** 必需的媒体执行器占位出口：本用例只取 tools/list，不调用任何工具。 */
function mediaStub(): WorkshopMediaExecutor {
  return {
    autoselectShot: vi.fn(),
    cancelTask: vi.fn(),
    compose: vi.fn(),
    getQueue: vi.fn(),
    getTaskStatus: vi.fn(),
    getVideoStatus: vi.fn(),
    regenerateShot: vi.fn(),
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

/** 实际注册集合：经真实 MCP 服务端走 tools/list（不是数源码）。 */
async function registeredTools() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ media: mediaStub() });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tool-inventory-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const listed = await client.listTools();
    return listed.tools;
  } finally {
    await client.close();
    await server.close();
  }
}

/** 文档工具表里逐行列出的工具名（只扫「工具清单」小节，避免把正文示例当口径）。 */
function documentedToolNames(): Array<string> {
  const markdown = readFileSync(join(process.cwd(), "docs/workshop-mcp.md"), "utf8");
  const start = markdown.indexOf("## 工具清单");
  const end = markdown.indexOf("\n## ", start + 1);
  const section = markdown.slice(start, end === -1 ? undefined : end);
  return [...section.matchAll(/^\|\s*`(?<name>(?:workshop|codefilm)_[a-z_]+)`\s*\|/gm)]
    .map((match) => match.groups?.["name"] ?? "")
    .sort();
}

const READ_ONLY_TOOL_NAMES = [
  "workshop_list_sessions",
  "workshop_get_session",
  "workshop_get_activity",
  "workshop_get_queue",
  "workshop_get_task_status",
  "workshop_poll_task",
  "workshop_get_image",
  "workshop_list_voices",
  "workshop_list_workflows",
  "workshop_list_skills",
  "workshop_check_consistency",
  "workshop_preview_script_impact",
  "workshop_estimate_run",
  "workshop_get_run_status",
  "workshop_list_series",
  "workshop_list_episodes",
  "workshop_list_series_assets",
  "workshop_list_assets",
  "codefilm_validate_contract",
  "codefilm_preview_shots",
  "codefilm_get_status",
  "codefilm_get_film",
] as const;

const DESTRUCTIVE_TOOL_NAMES = [
  "workshop_delete_session",
  "workshop_delete_project",
  "workshop_set_characters",
  "workshop_set_storyboard",
  "workshop_set_script",
  "workshop_generate_script",
  "workshop_extract_characters",
  "workshop_build_storyboard",
  "workshop_apply_script_impact",
  "workshop_restore_script_revision",
  "workshop_regenerate_shot",
  "workshop_generate_image",
  "workshop_submit_video",
  "workshop_start_run",
  "workshop_control_run",
  "workshop_run_pause",
  "workshop_run_resume",
  "workshop_run_approve",
  "workshop_run_cancel",
  "workshop_run_to_next_stop",
  "workshop_cancel_task",
  "workshop_set_comfy_workflow",
  "workshop_compose_final",
  "workshop_unlink_series_asset",
  "codefilm_start_render",
  "codefilm_cancel",
] as const;

const CONSEQUENCE_KEYWORDS =
  /不可恢复|覆盖|删除|取消|中止|清空|解除|重出|替换|消耗|影响|作废|不再推进/;

describe("工坊 MCP 工具清单对账", () => {
  it("每个工具都带完整 annotations（readOnlyHint / destructiveHint / idempotentHint 均为 boolean）", async () => {
    const tools = await registeredTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      const annotations = tool.annotations as
        | { destructiveHint?: unknown; idempotentHint?: unknown; readOnlyHint?: unknown }
        | undefined;
      expect(annotations, `${tool.name} 缺 annotations`).toBeDefined();
      expect(typeof annotations?.readOnlyHint, `${tool.name}.readOnlyHint 非 boolean`).toBe(
        "boolean",
      );
      expect(typeof annotations?.destructiveHint, `${tool.name}.destructiveHint 非 boolean`).toBe(
        "boolean",
      );
      expect(typeof annotations?.idempotentHint, `${tool.name}.idempotentHint 非 boolean`).toBe(
        "boolean",
      );
    }
    const readOnlyAnomalies = tools
      .filter((tool) => tool.annotations?.readOnlyHint === true)
      .filter(
        (tool) =>
          tool.annotations?.destructiveHint !== false || tool.annotations.idempotentHint !== true,
      )
      .map((tool) => tool.name);
    expect(readOnlyAnomalies, "只读工具不应标 destructive 且应标 idempotent").toEqual([]);
  });

  it("只读集合与破坏性集合精确对账，且互斥", async () => {
    const tools = await registeredTools();
    const readOnly = tools
      .filter((tool) => tool.annotations?.readOnlyHint === true)
      .map((tool) => tool.name)
      .sort();
    const destructive = tools
      .filter((tool) => tool.annotations?.destructiveHint === true)
      .map((tool) => tool.name)
      .sort();

    expect(readOnly).toEqual([...READ_ONLY_TOOL_NAMES].sort());
    expect(destructive).toEqual([...DESTRUCTIVE_TOOL_NAMES].sort());
    const overlap = readOnly.filter((name) => destructive.includes(name));
    expect(overlap, "只读与破坏性不应重叠").toEqual([]);
  });

  it("破坏性工具的描述写明后果与绑定项目范围", async () => {
    const tools = await registeredTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of DESTRUCTIVE_TOOL_NAMES) {
      const description = byName.get(name)?.description ?? "";
      expect(description, `${name} 描述为空`).not.toBe("");
      expect(description, `${name} 描述未写明对绑定项目的影响`).toContain("项目");
      expect(CONSEQUENCE_KEYWORDS.test(description), `${name} 描述缺少破坏性后果说明`).toBe(true);
    }
  });
  it("文档工具表与 instructions 覆盖集合 == 实际注册工具集合，且外发文本无 tracker 引用", async () => {
    const { SERVER_INSTRUCTIONS } = await import("./workshop-mcp-parts");
    const tools = await registeredTools();
    expect(tools.length, "tools/list 回了空清单").toBeGreaterThan(0);
    const registered = tools.map((tool) => tool.name).sort();

    const documented = documentedToolNames();
    expect(documented.length, "文档工具表一行都没扫到 —— 表格形态变了？").toBeGreaterThan(0);
    expect(new Set(documented).size, "文档工具表有重名行").toBe(documented.length);
    expect(documented).toEqual(registered);

    const mentioned = [
      ...new Set(
        [...SERVER_INSTRUCTIONS.matchAll(/\b(?:workshop|codefilm)_[a-z_]+\b/g)].map(
          (match) => match[0],
        ),
      ),
    ].sort();
    expect(mentioned).toEqual(registered);

    const refOffenders = tools.flatMap((tool) => {
      const text = `${tool.name}\n${tool.description ?? ""}\n${JSON.stringify(tool.inputSchema)}`;
      return refsInLine(text).map((hit) => `${tool.name}: ${hit}`);
    });
    expect(refOffenders).toEqual([]);
    expect(refsInLine(SERVER_INSTRUCTIONS)).toEqual([]);
  });
});
