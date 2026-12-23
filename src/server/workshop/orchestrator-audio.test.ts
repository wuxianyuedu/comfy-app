/**
 * 工坊编排器音频写回：镜头声音绑定 / 音频地址 / 台词的互斥写回。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  core: {
    load: vi.fn(),
    sessionMutationMutex: { run: vi.fn() },
  },
  repo: { updateState: vi.fn() },
}));

vi.mock("./orchestrator-core", () => deps.core);
vi.mock("./repository", () => deps.repo);

import { setShotAudio } from "./orchestrator-audio";

beforeEach(() => {
  vi.clearAllMocks();
  deps.core.sessionMutationMutex.run.mockImplementation(
    async (_sessionId: string, fn: () => Promise<unknown>) => fn(),
  );
  deps.core.load.mockResolvedValue({
    baseline: { updatedAt: 1 },
    state: {
      shots: [
        {
          audioUrl: "/api/generated/old.mp3",
          dialogue: "旧台词",
          id: "s1",
          voice: { dialect: "粤语", timbre: "old" },
        },
      ],
    },
  });
  deps.repo.updateState.mockResolvedValue(undefined);
});

describe("setShotAudio", () => {
  it("合并台词 / 音色 / 语速 / 语言 / 音频地址并带基线写回", async () => {
    const shot = await setShotAudio("sess_1", {
      audioUrl: "/api/generated/new.mp3",
      language: "en-US",
      shotId: "s1",
      speed: 1.1,
      text: "新台词",
      voiceId: "v-new",
    });
    expect(shot).toMatchObject({
      audioUrl: "/api/generated/new.mp3",
      dialogue: "新台词",
      voice: { dialect: "粤语", language: "en-US", speed: 1.1, timbre: "v-new" },
    });
    expect(deps.repo.updateState).toHaveBeenCalledWith(
      "sess_1",
      expect.objectContaining({ shots: [expect.objectContaining({ id: "s1" })] }),
      { updatedAt: 1 },
    );
  });

  it("clearAudio 删除音频地址；非法声音字段不改已有绑定", async () => {
    const shot = await setShotAudio("sess_1", {
      clearAudio: true,
      language: "",
      shotId: "s1",
      speed: -1,
      voiceId: "",
    });
    expect(shot.audioUrl).toBeUndefined();
    expect(shot.voice).toEqual({ dialect: "粤语", timbre: "old" });

    await setShotAudio("sess_1", { clearAudio: false, shotId: "s1" });
    expect(deps.repo.updateState).toHaveBeenCalledTimes(2);
  });

  it("镜头不存在时抛错且不写库", async () => {
    await expect(setShotAudio("sess_1", { shotId: "s9", text: "x" })).rejects.toThrow(
      "镜头不存在：s9",
    );
    expect(deps.repo.updateState).not.toHaveBeenCalled();
  });
});
