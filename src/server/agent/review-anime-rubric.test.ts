// 视觉评审：动漫默认量表、硬阈值、角色资产量表与缺多模态模型时的可行动错误。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLMStructured, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLMStructured:
    vi.fn<
      (
        cfg: unknown,
        msgs: Array<{ content: unknown; role: string }>,
        schema: unknown,
      ) => Promise<unknown>
    >(),
  getVisionLLMConfig: vi.fn<() => Promise<{ model: string } | null>>(() =>
    Promise.resolve({ model: "vision" }),
  ),
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLMStructured,
  getVisionLLMConfig,
  getLLMConfig: vi.fn(() => Promise.resolve({})),
}));
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory69(),
);

import { isRecord } from "~/lib/is-record";
import {
  VISION_MODEL_UNAVAILABLE_MESSAGE,
  scoreCharacterAssetImage,
  scoreShotImage,
} from "./review-parts";

const PASS_SCORES = {
  faceIntegrity: { score: 4, note: "五官完整" },
  lineQuality: { score: 4, note: "线条稳定" },
  characterConsistency: { score: 4, note: "与定妆照一致" },
  hands: { score: 4, note: "五指正常" },
  perspectiveBackground: { score: 4, note: "透视成立" },
  celShading: { score: 4, note: "二分阴影干净" },
};

const SHOT = { id: "s1", prompt: "小满回头", shotType: "close", imageUrl: "/x.png" };
const PORTRAIT_CHAR = {
  id: "c1",
  name: "小满",
  ageGender: "少女",
  appearance: "黑色短发、红色围巾",
  costume: "校服",
  portraitUrl: "/portrait.png",
};

function imageUrlsOf(messages: Array<{ content: unknown; role: string }>): Array<string> {
  const user = messages[1];
  if (user === undefined || !Array.isArray(user.content)) {
    return [];
  }
  const urls: Array<string> = [];
  for (const part of user.content) {
    if (!isRecord(part) || part["type"] !== "image_url" || !isRecord(part["image_url"])) {
      continue;
    }
    if (typeof part["image_url"]["url"] === "string") {
      urls.push(part["image_url"]["url"]);
    }
  }
  return urls;
}

beforeEach(() => {
  completeLLMStructured.mockReset();
  getVisionLLMConfig.mockReset();
  getVisionLLMConfig.mockResolvedValue({ model: "vision" });
});

describe("scoreShotImage · 动漫量表与硬阈值", () => {
  it("type=animation 默认用 shotImage-anime-v1，提示词带六维与硬性判据", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: PASS_SCORES,
    });
    const verdict = await scoreShotImage({ type: "animation", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-anime-v1");
    expect(verdict.pass).toBe(true);
    const content = completeLLMStructured.mock.calls[0]?.[1][0]?.content;
    const system = typeof content === "string" ? content : "";
    expect(system).toContain("脸部完整度");
    expect(system).toContain("线条质量");
    expect(system).toContain("赛璐璐着色");
    expect(system).toContain("硬性判据");
  });

  it("模型说通过但硬维度低于阈值 → 判不过", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: { ...PASS_SCORES, characterConsistency: { score: 2, note: "走形" } },
    });
    const verdict = await scoreShotImage({ type: "animation", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-anime-v1");
    expect(verdict.pass).toBe(false);
  });

  it("非动漫项目沿用 shotImage-v1，不启用动漫硬阈值", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
    });
    const verdict = await scoreShotImage({ type: "short_video", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-v1");
    expect(verdict.pass).toBe(true);
  });
});

describe("多模态模型缺失", () => {
  it("没有可用视觉模型 → 抛可行动错误且不调模型", async () => {
    getVisionLLMConfig.mockResolvedValueOnce(null);
    await expect(
      scoreShotImage({ type: "short_video", characters: [] }, SHOT, "/x.png"),
    ).rejects.toThrow(VISION_MODEL_UNAVAILABLE_MESSAGE);
    expect(VISION_MODEL_UNAVAILABLE_MESSAGE).toContain("设置 → 模型适配");
    expect(completeLLMStructured).not.toHaveBeenCalled();
  });

  it("角色资产视觉评审同样返回可行动错误", async () => {
    getVisionLLMConfig.mockResolvedValueOnce(null);
    await expect(
      scoreCharacterAssetImage({ type: "short_video" }, PORTRAIT_CHAR, "portrait"),
    ).rejects.toThrow(VISION_MODEL_UNAVAILABLE_MESSAGE);
    expect(completeLLMStructured).not.toHaveBeenCalled();
  });
});

describe("scoreCharacterAssetImage · 定妆照 / 三视图", () => {
  it("非动漫项目定妆照用 characterPortrait-v1，提示词含角色卡描述与四项维度", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
    });
    const verdict = await scoreCharacterAssetImage(
      { type: "short_video" },
      PORTRAIT_CHAR,
      "portrait",
    );
    expect(verdict.rubricVersion).toBe("characterPortrait-v1");
    expect(verdict.pass).toBe(true);
    const messages = completeLLMStructured.mock.calls[0]?.[1] ?? [];
    const system = messages[0]?.content;
    expect(typeof system === "string" ? system : "").toContain("单人主体");
    expect(typeof system === "string" ? system : "").toContain("全身立绘构图");
    const userContent = messages[1]?.content;
    const textPart = Array.isArray(userContent) && isRecord(userContent[0]) ? userContent[0] : null;
    const text = textPart !== null && typeof textPart["text"] === "string" ? textPart["text"] : "";
    expect(text).toContain("角色名：小满");
    expect(text).toContain("黑色短发、红色围巾");
    expect(imageUrlsOf(messages)).toEqual(["/portrait.png"]);
  });

  it("动漫项目定妆照改走 characterPortrait-anime-v1：提示词含脸部完整度 / 线条 / 赛璐璐", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: { faceIntegrity: { score: 4 }, descriptionMatch: { score: 4 } },
    });
    const verdict = await scoreCharacterAssetImage(
      { type: "animation" },
      PORTRAIT_CHAR,
      "portrait",
    );
    expect(verdict.rubricVersion).toBe("characterPortrait-anime-v1");
    const messages = completeLLMStructured.mock.calls[0]?.[1] ?? [];
    const system = messages[0]?.content;
    expect(typeof system === "string" ? system : "").toContain("脸部完整度");
    expect(typeof system === "string" ? system : "").toContain("线条质量");
    expect(typeof system === "string" ? system : "").toContain("赛璐璐着色");
  });

  it("三视图用 characterThreeView-v1，并附定妆照作参照图", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
    });
    const rec = { ...PORTRAIT_CHAR, threeViewUrl: "/three-view.png" };
    const verdict = await scoreCharacterAssetImage({ type: "short_video" }, rec, "threeView");
    expect(verdict.rubricVersion).toBe("characterThreeView-v1");
    const messages = completeLLMStructured.mock.calls[0]?.[1] ?? [];
    const system = messages[0]?.content;
    expect(typeof system === "string" ? system : "").toContain("三视图比例");
    expect(typeof system === "string" ? system : "").toContain("颜色一致");
    expect(imageUrlsOf(messages)).toEqual(["/three-view.png", "/portrait.png"]);
  });

  it("资产没图 → 抛可行动错误，不调模型", async () => {
    await expect(
      scoreCharacterAssetImage({ type: "short_video" }, { id: "c1", name: "小满" }, "portrait"),
    ).rejects.toThrow(/还没有定妆照/);
    await expect(
      scoreCharacterAssetImage(
        { type: "short_video" },
        { id: "c1", name: "小满", portraitUrl: "/p.png" },
        "threeView",
      ),
    ).rejects.toThrow(/还没有三视图/);
    expect(completeLLMStructured).not.toHaveBeenCalled();
  });
});
