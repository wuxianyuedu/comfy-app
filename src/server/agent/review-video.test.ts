// 视频镜头多模态评审：抽首/25%/中/75%/末五帧对照定妆照，角色漂移写 videoQC 并进返修队列。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig, getVisionLLMConfig, frames } = vi.hoisted(
  () => ({
    completeLLM: vi.fn(),
    completeLLMStructured:
      vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(),
    getLLMConfig: vi.fn(() => ({})),
    getVisionLLMConfig: vi.fn<() => Promise<{ model: string } | null>>(() =>
      Promise.resolve({ model: "vision" }),
    ),
    frames: {
      first: vi.fn<(url: string, seconds: number) => Promise<string | null>>(() =>
        Promise.resolve("/first.jpg"),
      ),
      last: vi.fn<(url: string) => Promise<string | null>>(() => Promise.resolve("/last.jpg")),
    },
  }),
);
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory66(
    getLLMConfig,
    completeLLMStructured,
    completeLLM,
    getVisionLLMConfig,
  ),
);
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/server/film/tail-frame", () => ({
  extractMidFrameUrl: frames.first,
  extractTailFrameUrl: frames.last,
}));
import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { reworkQueue } from "~/lib/workshop/video-qc";
import { reviewShotVideo } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_video_review";

async function seed(shots: Array<unknown>, characters: Array<unknown>) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "animation",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters,
    shots,
    progress: { stage: "script", rendered: false },
  });
}

async function shotRows(): Promise<Array<Record<string, unknown>>> {
  const row = await productionRepository.getForUser(USER, PROJ);
  const list = row?.shots;
  if (!Array.isArray(list) || !list.every((item) => isRecord(item))) {
    return [];
  }
  return list;
}

const CHARACTERS = [{ id: "c1", name: "小满", portraitUrl: "/portrait.png" }];
const SHOT = {
  id: "s1",
  index: 1,
  prompt: "小满站在天台",
  shotType: "中景",
  characterIds: ["c1"],
  clipUrl: "/api/generated/clip.mp4",
  duration: 4,
  rev: 0,
};

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  completeLLMStructured.mockReset();
  completeLLMStructured.mockResolvedValue({ pass: true, issues: [], suggestion: "" });
  getVisionLLMConfig.mockReset();
  getVisionLLMConfig.mockResolvedValue({ model: "vision" });
  frames.first.mockReset();
  frames.first.mockImplementation((_url: string, seconds: number) =>
    Promise.resolve(seconds === 0 ? "/first.jpg" : "/mid.jpg"),
  );
  frames.last.mockReset();
  frames.last.mockResolvedValue("/last.jpg");
});

describe("reviewShotVideo", () => {
  it("抽首 / 25% / 中 / 75% / 末五帧 + 定妆照做多模态评审，角色漂移落 IDENTITY_DRIFT 返修队列", async () => {
    await seed([SHOT], CHARACTERS);
    completeLLMStructured.mockResolvedValueOnce({
      pass: false,
      issues: ["角色漂移：发色与定妆照不一致"],
      suggestion: "按定妆照重出",
      scores: { characterConsistency: { score: 1, note: "走形" } },
    });

    const verdict = await reviewShotVideo(USER, PROJ, "s1");

    expect(frames.first).toHaveBeenCalledWith("/api/generated/clip.mp4", 0);
    expect(frames.first).toHaveBeenCalledWith("/api/generated/clip.mp4", 1);
    expect(frames.first).toHaveBeenCalledWith("/api/generated/clip.mp4", 2);
    expect(frames.first).toHaveBeenCalledWith("/api/generated/clip.mp4", 3);
    expect(frames.last).toHaveBeenCalledWith("/api/generated/clip.mp4");
    expect(getVisionLLMConfig).toHaveBeenCalledWith({ taskType: "review" });
    expect(verdict.pass).toBe(false);
    expect(verdict.rubricVersion).toBe("shotImage-anime-v1");

    const messages = completeLLMStructured.mock.calls[0]?.[1];
    expect(Array.isArray(messages)).toBe(true);
    const userMsg: unknown = Array.isArray(messages) ? messages[1] : null;
    if (!isRecord(userMsg)) {
      throw new TypeError("第二条消息不是对象");
    }
    const content = userMsg["content"];
    if (!Array.isArray(content)) {
      throw new TypeError("消息 content 不是数组");
    }
    const urls = content
      .filter((part) => isRecord(part) && part["type"] === "image_url")
      .map((part) => {
        const image =
          isRecord(part) && isRecord(part["image_url"]) ? part["image_url"]["url"] : null;
        return typeof image === "string" ? image : "";
      });
    expect(urls).toEqual([
      "/first.jpg",
      "/mid.jpg",
      "/mid.jpg",
      "/mid.jpg",
      "/last.jpg",
      "/portrait.png",
    ]);

    const [shot] = await shotRows();
    expect(shot?.["videoReview"]).toEqual(verdict);
    const qc = isRecord(shot?.["videoQC"]) ? shot["videoQC"] : null;
    expect(qc?.["characterDrift"]).toBe(true);
    expect(qc?.["reviewPass"]).toBe(false);
    expect(qc?.["hasClip"]).toBe(true);
    expect(qc?.["expectedSec"]).toBe(4);
    expect(Number(qc?.["identityScore"])).toBeLessThan(0.85);

    const queue = reworkQueue([{ id: "s1", reading: shot?.["videoQC"] }]);
    expect(queue.failed[0]?.codes).toContain("IDENTITY_DRIFT");
  });

  it("评审通过：无角色漂移，读数写明已量到", async () => {
    await seed([SHOT], CHARACTERS);
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: {
        characterConsistency: { score: 5, note: "一致" },
        faceIntegrity: { score: 5, note: "完整" },
        hands: { score: 5, note: "自然" },
      },
    });

    const verdict = await reviewShotVideo(USER, PROJ, "s1");
    expect(verdict.pass).toBe(true);
    const [shot] = await shotRows();
    const qc = isRecord(shot?.["videoQC"]) ? shot["videoQC"] : null;
    expect(qc?.["characterDrift"]).toBe(false);
    expect(qc?.["identityScore"]).toBe(1);
    expect(reworkQueue([{ id: "s1", reading: shot?.["videoQC"] }]).failed).toEqual([]);
  });

  it("没有视频片段 / 抽帧全失败 / 镜头不存在都给可行动错误", async () => {
    await seed([{ ...SHOT, clipUrl: "" }], CHARACTERS);
    await expect(reviewShotVideo(USER, PROJ, "s1")).rejects.toThrow(/还没有生成视频/);

    await seed([SHOT], CHARACTERS);
    frames.first.mockResolvedValue(null);
    frames.last.mockResolvedValue(null);
    await expect(reviewShotVideo(USER, PROJ, "s1")).rejects.toThrow(/视频抽帧失败/);

    await expect(reviewShotVideo(USER, PROJ, "missing")).rejects.toThrow(/找不到要评审的镜头/);
  });
});
