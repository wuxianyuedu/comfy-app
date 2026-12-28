import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildSchemaStatusCall,
  formatSchemaBlockJson,
  SCHEMA_BLOCK_EXIT_CODE,
  schemaPreflightBlock,
} from "../scripts/platform/schema-preflight-lib.mjs";

const STALE = {
  ok: true,
  canPush: true,
  phase: "stale",
  detail: "含「会丢数据」的语句 8 条（删列 / 重建表）",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("发起成片前 schema 预检（纯逻辑）", () => {
  it("只读 GET /api/schema；stale 说明写失败原因、立即同步出口与读数", () => {
    expect(buildSchemaStatusCall({ url: "http://127.0.0.1:4321" })).toEqual({
      method: "GET",
      url: "http://127.0.0.1:4321/api/schema",
    });
    const blocked = schemaPreflightBlock(STALE);
    expect(blocked).toContain("schema stale");
    expect(blocked).toContain("立即同步");
    expect(blocked).toContain("GET /api/schema 读数：");
    expect(blocked).toContain(STALE.detail);
    expect(formatSchemaBlockJson(STALE)).toContain('"outcome":"schema_stale"');
    expect(formatSchemaBlockJson(STALE)).toContain('"ok":false');
    expect(formatSchemaBlockJson(STALE)).toContain('"code":"SCHEMA_STALE"');
    expect(formatSchemaBlockJson({ phase: "missing" })).toContain('"code":"SCHEMA_NOT_READY"');
  });

  it("ready / synced / unknown 不拦；missing / syncing 拦", () => {
    for (const phase of ["ready", "synced", "unknown"]) {
      expect(schemaPreflightBlock({ phase })).toBeNull();
    }
    expect(schemaPreflightBlock({ phase: "missing" })).toContain("schema missing");
    expect(schemaPreflightBlock({ phase: "syncing" })).toContain("schema syncing");
    expect(schemaPreflightBlock(null)).toBeNull();
  });
});

function captureStdio(): { stderr: Array<string>; stdout: Array<string> } {
  const stdout: Array<string> = [];
  const stderr: Array<string> = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  return { stdout, stderr };
}

describe("CLI 发起前遇 stale 立即退出（退码 13）", () => {
  it("agent:film 只发一次 GET /api/schema，不进入 create_session / run.start", async () => {
    const fetchMock = vi.fn((url: string | URL) => {
      expect(String(url)).toMatch(/\/api\/schema$/);
      return Promise.resolve(new Response(JSON.stringify(STALE), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { stdout, stderr } = captureStdio();
    const { main } = await import("../scripts/platform/agent-film.mjs");
    const code = await main([
      "--project",
      "proj_1",
      "--idea",
      "测试",
      "--url",
      "http://127.0.0.1:4321",
      "--json",
    ]);
    expect(code).toBe(SCHEMA_BLOCK_EXIT_CODE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stdout.join("")).toContain('"outcome":"schema_stale"');
    expect(stderr.join("")).toContain("立即同步");
    expect(stderr.join("")).toContain("GET /api/schema 读数：");
  });

  it("agent:film --new 也在建项目前被拦下（不留孤儿项目）", async () => {
    const fetchMock = vi.fn((_url: string | URL) =>
      Promise.resolve(new Response(JSON.stringify(STALE), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    captureStdio();
    const { main } = await import("../scripts/platform/agent-film.mjs");
    const code = await main(["--new", "新项目创意", "--url", "http://127.0.0.1:4321"]);
    expect(code).toBe(SCHEMA_BLOCK_EXIT_CODE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/schema$/);
  });

  it("agent:codefilm start 预检 stale 时退出 13，不发 startRender", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codefilm-schema-"));
    const contract = path.join(dir, "contract.json");
    fs.writeFileSync(contract, "{}", "utf8");
    try {
      const fetchMock = vi.fn((url: string | URL) => {
        expect(String(url)).toMatch(/\/api\/schema$/);
        return Promise.resolve(new Response(JSON.stringify(STALE), { status: 200 }));
      });
      vi.stubGlobal("fetch", fetchMock);
      const { stdout, stderr } = captureStdio();
      const { main } = await import("../scripts/platform/agent-codefilm.mjs");
      const code = await main([
        "start",
        "--contract-file",
        contract,
        "--url",
        "http://127.0.0.1:4321",
        "--json",
      ]);
      expect(code).toBe(SCHEMA_BLOCK_EXIT_CODE);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(stdout.join("")).toContain('"outcome":"schema_stale"');
      expect(stderr.join("")).toContain("立即同步");
    } finally {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });
});
