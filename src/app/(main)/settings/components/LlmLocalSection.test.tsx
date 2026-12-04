/**
 * 本地模型分区的四组子分区（#5962）：连接 / 服务 / 模型 / 温度。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/studio/logs/RuntimeLogBox", () => ({
  RuntimeLogBox: () => null,
}));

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
});
