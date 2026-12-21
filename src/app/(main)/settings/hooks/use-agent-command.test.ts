/**
 * 「AI 指挥」hook 的拼串判据：MCP 地址用当前 origin + /api/mcp，CLI 路径与示例命令
 * 指向随包的那份脚本。用 renderHook 钉住「SSR 阶段走相对路径、水合后取真值」这层。
 */
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mcpUrlFromOrigin, useAgentCommand } from "./use-agent-command";

describe("useAgentCommand", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("拼出当前应用的 MCP 地址 / 随包 CLI 路径 / 示例命令", () => {
    vi.stubGlobal("window", { location: { origin: "http://127.0.0.1:4321" } });
    const { result } = renderHook(() => useAgentCommand());
    expect(result.current.mcpUrl.text).toBe("http://127.0.0.1:4321/api/mcp");
    expect(result.current.cliPath.text).toBe("scripts/platform/agent-film.mjs");
    expect(result.current.exampleCommand.text).toContain("node scripts/platform/agent-film.mjs");
    expect(result.current.exampleCommand.text).toContain("--project");
  });

  it("无 origin（SSR 快照）时回落相对路径", () => {
    expect(mcpUrlFromOrigin("")).toBe("/api/mcp");
    expect(mcpUrlFromOrigin("http://127.0.0.1:4321")).toBe("http://127.0.0.1:4321/api/mcp");
  });
});
