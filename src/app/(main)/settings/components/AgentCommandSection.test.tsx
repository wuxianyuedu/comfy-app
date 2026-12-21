/**
 * 「AI 指挥」分区的视图判据：纯展示、不挂 TRPCProvider 也能渲染（§17.3.1），
 * 三个复制落点都在、失败态改口（§16.2.4.43）。hook 的拼串另有单测。
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AgentCommandSectionView } from "./AgentCommandSection";
import type { AgentCommandController, CopyableField } from "../hooks/use-agent-command";

const field = (text: string, failed = false, copied = false): CopyableField => ({
  text,
  copy: vi.fn(),
  copied,
  failed,
});

const controller: AgentCommandController = {
  mcpUrl: field("http://127.0.0.1:4321/api/mcp"),
  cliPath: field("scripts/platform/agent-film.mjs"),
  exampleCommand: field('node scripts/platform/agent-film.mjs --project <proj_xxx> --idea "x"'),
};

describe("AgentCommandSectionView", () => {
  it("三条入口都渲染，且不挂 TRPCProvider 也能渲染", () => {
    render(<AgentCommandSectionView c={controller} />);
    expect(screen.getByText("http://127.0.0.1:4321/api/mcp")).toBeTruthy();
    expect(screen.getByText("scripts/platform/agent-film.mjs")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^复制/ })).toHaveLength(3);
  });

  it("复制失败时按钮改口，不谎称已复制", () => {
    render(
      <AgentCommandSectionView
        c={{
          ...controller,
          mcpUrl: field("http://127.0.0.1:4321/api/mcp", true),
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "复制MCP 地址（Streamable HTTP）" }).textContent,
    ).toContain("复制失败");
  });
});
