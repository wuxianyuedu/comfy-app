/**
 * codefilm / workshop MCP 参数 schema 暴露（防回退）：contract 不再是空壳，业务参数带描述与取值范围。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";

import { asRecord, isUnknownArray } from "~/lib/is-record";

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
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

async function listTools() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "schema-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const listed = await client.listTools();
    return listed.tools;
  } finally {
    await client.close();
    await server.close();
  }
}

function toolByName(tools: Array<{ inputSchema?: unknown; name: string }>, name: string) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    throw new Error(`未找到工具：${name}`);
  }
  return tool;
}

function propSchema(tool: { inputSchema?: unknown }, prop: string): Record<string, unknown> {
  const schema = asRecord(tool.inputSchema);
  const properties = asRecord(schema?.["properties"]);
  const p = asRecord(properties?.[prop]);
  if (!p) {
    throw new Error(`缺少参数 schema：${prop}`);
  }
  return p;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasShape(schema: Record<string, unknown>): boolean {
  const props = asRecord(schema["properties"]);
  if (props && ["meta", "layout", "shots", "timeline"].every((k) => k in props)) {
    return true;
  }
  const ref = schema["$ref"];
  const defs = asRecord(schema["$defs"]) ?? asRecord(schema["definitions"]);
  if (typeof ref === "string" && !!defs && Object.keys(defs).length > 0) {
    return true;
  }
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const arr = schema[key];
    if (!isUnknownArray(arr)) {
      continue;
    }
    if (arr.some((item) => isRecord(item) && hasShape(item))) {
      return true;
    }
  }
  return false;
}

function pushNumberValues(values: Set<number>, node: unknown): void {
  const r = asRecord(node);
  if (typeof r?.["const"] === "number") {
    values.add(r["const"]);
  }
  if (!isUnknownArray(r?.["enum"])) {
    return;
  }
  for (const v of r["enum"]) {
    if (typeof v === "number") {
      values.add(v);
    }
  }
}

function collectNumberValues(schema: Record<string, unknown>): Array<number> {
  const values = new Set<number>();
  pushNumberValues(values, schema);
  for (const key of ["anyOf", "oneOf"] as const) {
    const arr = schema[key];
    if (!isUnknownArray(arr)) {
      continue;
    }
    for (const item of arr) {
      pushNumberValues(values, item);
    }
  }
  return [...values].sort((a, b) => a - b);
}

describe("MCP contract/参数 schema 暴露", () => {
  it("codefilm 三个 contract 入参暴露真实合同形状（不再是空壳）", async () => {
    const tools = await listTools();
    for (const name of [
      "codefilm_validate_contract",
      "codefilm_preview_shots",
      "codefilm_start_render",
    ]) {
      const contract = propSchema(toolByName(tools, name), "contract");
      expect(hasShape(contract), `${name}.contract 应暴露合同形状`).toBe(true);
      expect(typeof contract["description"]).toBe("string");
    }
  });

  it("补齐业务参数描述", async () => {
    const tools = await listTools();
    const meta = toolByName(tools, "workshop_set_meta");
    for (const key of ["title", "type", "tone", "logline"] as const) {
      expect(typeof propSchema(meta, key)["description"], `set_meta.${key}`).toBe("string");
    }
    const submit = toolByName(tools, "workshop_submit_video");
    for (const key of ["negative", "frames", "fps"] as const) {
      expect(typeof propSchema(submit, key)["description"], `submit_video.${key}`).toBe("string");
    }
    const preview = toolByName(tools, "codefilm_preview_shots");
    expect(typeof propSchema(preview, "fps")["description"]).toBe("string");
  });

  it("multiple 参数对齐为 8/16/32/64 枚举（不放开负数/0）", async () => {
    const tools = await listTools();
    const submit = toolByName(tools, "workshop_generate_image");
    const multiple = propSchema(submit, "multiple");
    expect(collectNumberValues(multiple)).toEqual([8, 16, 32, 64]);
  });
});
