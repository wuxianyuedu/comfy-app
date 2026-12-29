import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeWorkshopLLM, appendGenerationLogs } = vi.hoisted(() => ({
  completeWorkshopLLM: vi.fn(),
  appendGenerationLogs: vi.fn(() => Promise.resolve(2)),
}));

vi.mock("./llm", () => ({
  completeWorkshopLLM,
  getWorkshopLLMConfig: vi.fn(() =>
    Promise.resolve({
      apiKey: null,
      baseUrl: "http://127.0.0.1:11434/v1",
      maxTokens: 128,
      model: "qwen3:14b",
      temperature: 0.7,
    }),
  ),
}));
vi.mock("~/lib/workshop/generation-log.server", () => ({
  appendGenerationLogs,
  workshopGenerationLogPointer: vi.fn(() => "log/current/workshop/generation-2026-12-29.log"),
}));

import { parseExtractedShots } from "~/lib/workshop/script-parse";
import { runWorkshopScriptBatches } from "./orchestrator-script-batches";

describe("runWorkshopScriptBatches 失败日志", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("回包截断时把原始回包写入提取日志，并在错误里给出日志指针", async () => {
    const raw = '[{"description":"镜头一"},{"description":"镜头';
    completeWorkshopLLM.mockResolvedValueOnce(raw);
    await expect(
      runWorkshopScriptBatches({
        buildMessages: () => [],
        context: { sessionId: "sess_1" },
        parse: parseExtractedShots,
        script: "# 场景1 · 咖啡馆\nΔ 小满走进咖啡馆。\nV1 小满：今天天气真好。",
        stage: "storyboard",
      }),
    ).rejects.toThrow(
      /回包在 \d+ 字符处被截断.*原始回包已写入提取日志：log\/current\/workshop\/generation-2026-12-29\.log/,
    );
    expect(appendGenerationLogs).toHaveBeenCalledWith(
      "storyboard",
      expect.arrayContaining([
        expect.objectContaining({ detail: raw, kind: "output" }),
        expect.objectContaining({ kind: "error" }),
      ]),
    );
    expect(completeWorkshopLLM).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      undefined,
      { responseFormatJson: true },
    );
  });
});
