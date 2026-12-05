/**
 * 本地模型分区的四组子分区（#5962）：连接 / 服务 / 模型 / 温度。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/studio/logs/RuntimeLogBox", () => ({
  RuntimeLogBox: () => null,
}));

import { TooltipProvider } from "~/components/ui/tooltip";
import { LlmLocalSection } from "./LlmLocalSection";

afterEach(cleanup);

type LlmLocalController = Parameters<typeof LlmLocalSection>[0]["c"];

function controller(): LlmLocalController {
  return {
    commitLlm: vi.fn(() => Promise.resolve({ ok: true })),
    drafts: {
      llm: {
        apiKey: null,
        baseUrl: "http://127.0.0.1:11434",
        extraModels: [],
        localCandidates: [],
        maxTokens: 4096,
        model: "qwen3:14b",
        provider: "local",
        temperature: 0.7,
      },
      settings: {
        autoSyncLocalWorkflow: false,
        closeKeepTray: false,
        comfyCliPython: "",
        comfyuiAutoStart: false,
        comfyuiExtraArgs: "",
        comfyuiPath: "",
        comfyuiPort: 0,
        exitKillComfyui: false,
        exitKillOllama: true,
      },
    },
    ollamaLog: {
      active: false,
      refresh: () => Promise.resolve(),
      segments: [],
      selectSession: () => undefined,
      sessionId: null,
      sessions: [],
      text: "",
      total: 0,
      truncated: false,
      windowed: false,
    },
    ollamaModels: [],
    ollamaStarting: false,
    ollamaStatus: "down",
    ollamaStopping: false,
    patchLlm: vi.fn(),
    saveLlm: vi.fn(() => Promise.resolve()),
    setTaskTemperature: vi.fn(),
    startOllama: vi.fn(() => Promise.resolve()),
    stopOllama: vi.fn(() => Promise.resolve()),
    testConnection: vi.fn(() => Promise.resolve()),
    toggleExtraModel: vi.fn(() => Promise.resolve({ ok: true })),
  };
}

describe("LlmLocalSection 的子分区（#5962）", () => {
  it("连接 / 服务 / 模型 / 温度各有标题与作用范围", () => {
    render(<LlmLocalSection c={controller()} />);
    for (const name of ["连接", "服务", "模型", "温度"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("Base URL")).toBeInTheDocument();
    expect(screen.getByText("Ollama 未运行")).toBeInTheDocument();
    expect(screen.getByText("全局默认温度")).toBeInTheDocument();
  });

  it("候选模型 chip 不写原生 title，键盘聚焦时拿到说明（#6117）", async () => {
    const c = controller();
    c.ollamaModels = [
      { modified_at: "2026-01-01T00:00:00Z", name: "qwen3:14b", size: 1 },
      { modified_at: "2026-01-01T00:00:00Z", name: "llama3:8b", size: 1 },
    ];
    c.ollamaStatus = "up";
    render(
      <TooltipProvider delay={0}>
        <LlmLocalSection c={c} />
      </TooltipProvider>,
    );
    const chip = screen.getByRole("button", { name: /qwen3:14b/ });
    expect(chip).not.toHaveAttribute("title");
    chip.focus();
    expect(await screen.findByText("当前模型（始终可用）")).toBeInTheDocument();
  });
});
