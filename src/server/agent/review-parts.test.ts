// 评审文本的镜号展示：经 shotLabel 统一，历史 0 号数据不再打印「镜号 0」。
import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLM: vi.fn(),
  completeLLMStructured: vi.fn(),
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
}));

import { completeLLMStructured } from "~/lib/llm/server";
import { isRecord } from "~/lib/is-record";
import { revisePrompt, shotReviewText, type ReviewContextRow } from "./review-parts";

function userPromptText(messages: unknown): string {
  if (!Array.isArray(messages)) {
    throw new TypeError("messages 不是数组");
  }
  const second: unknown = messages[1];
  if (!isRecord(second) || typeof second["content"] !== "string") {
    throw new TypeError("第二条消息没有文本 content");
  }
  return second["content"];
}

describe("shotReviewText 镜号", () => {
  it("1 起镜号原样打印；0 号旧数据兜底为 1，不出现镜号 0", () => {
    expect(shotReviewText({ index: 1, description: "日景", prompt: "海边" })).toContain("镜号 1");
    const withAngle = shotReviewText({
      index: 2,
      shotType: "close",
      cameraAngle: "low_angle",
      description: "仰视",
    });
    expect(withAngle).toContain("景别：close");
    expect(withAngle).toContain("机位角度：low_angle");
    const legacy = shotReviewText({ index: 0, description: "日景", prompt: "海边" });
    expect(legacy).not.toContain("镜号 0");
    expect(legacy).toContain("镜号 1");
  });
});

describe("revisePrompt 合并视觉与文本评审", () => {
  it("视觉缺陷排在最前，文本缺陷补在后，建议合并去重", async () => {
    vi.mocked(completeLLMStructured).mockReset();
    vi.mocked(completeLLMStructured).mockResolvedValueOnce({ prompt: "改进后的提示词" });
    const row: ReviewContextRow = {
      title: "T",
      type: "short_video",
      tone: "冷峻",
      logline: "",
      scriptMarkdown: "# 剧本",
      scenes: [],
    };
    const rec = {
      id: "a",
      index: 1,
      prompt: "原提示词",
      description: "画面",
      review: {
        pass: false,
        issues: ["文本问题", "重复"],
        suggestion: "文本建议",
      },
      imageReview: {
        pass: false,
        issues: ["手崩", "重复"],
        suggestion: "修手",
      },
    };
    const out = await revisePrompt(row, rec);
    expect(out).toBe("改进后的提示词");
    expect(completeLLMStructured).toHaveBeenCalledTimes(1);
    const messages = vi.mocked(completeLLMStructured).mock.calls[0]?.[1];
    const text = userPromptText(messages);
    expect(text).toContain("- 手崩");
    expect(text).toContain("- 文本问题");
    expect(text.indexOf("- 手崩")).toBeLessThan(text.indexOf("- 文本问题"));
    expect(text.match(/- 重复/g)).toHaveLength(1);
    expect(text).toContain("修手；文本建议");
  });

  it("只有文本评审时照旧可用（图片评审缺省不丢文本意见）", async () => {
    vi.mocked(completeLLMStructured).mockReset();
    vi.mocked(completeLLMStructured).mockResolvedValueOnce({ prompt: "文本改写版" });
    const row: ReviewContextRow = {
      title: "T",
      type: "short_video",
      tone: "",
      logline: "",
      scriptMarkdown: "",
      scenes: [],
    };
    const out = await revisePrompt(row, {
      id: "a",
      prompt: "原提示词",
      review: { pass: false, issues: ["过于含混"], suggestion: "补动作" },
    });
    expect(out).toBe("文本改写版");
    const messages = vi.mocked(completeLLMStructured).mock.calls[0]?.[1];
    const user = userPromptText(messages);
    expect(user).toContain("- 过于含混");
    expect(user).toContain("补动作");
  });
});
