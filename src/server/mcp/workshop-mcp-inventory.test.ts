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

vi.mock("~/server/workshop/orchestrator", () => ({}));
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

describe("工坊 MCP 工具清单对账", () => {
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
