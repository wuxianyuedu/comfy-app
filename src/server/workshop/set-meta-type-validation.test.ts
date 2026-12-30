import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkshopSessionState } from "./types";

const { state, updateState } = vi.hoisted(() => {
  const initial: WorkshopSessionState = {
    idea: "type 校验",
    meta: {
      title: "type 校验",
      type: "short_video",
      tone: "",
      logline: "",
      scriptMarkdown: "",
    },
    scenes: [],
    characters: [],
    shots: [],
    stage: "script",
    projectId: null,
  };
  return { state: structuredClone(initial), updateState: vi.fn() };
});

vi.mock("./orchestrator-core", () => ({
  load: () => Promise.resolve({ baseline: structuredClone(state), state: structuredClone(state) }),
  rebuildCharacterPrompts: <T>(characters: T) => characters,
  rebuildShotPrompts: <T>(shots: T) => shots,
  sessionMutationMutex: {
    run: <T>(_id: string, fn: () => Promise<T>) => fn(),
  },
}));

vi.mock("./repository", () => ({ updateState }));

describe("setMeta 项目类型校验", () => {
  beforeEach(() => {
    updateState.mockClear();
  });

  it("合法 type 写入会话元信息", async () => {
    const { setMeta } = await import("./orchestrator-visual-bible");
    const meta = await setMeta("s1", { type: "animation" });
    expect(meta.type).toBe("animation");
    expect(updateState).toHaveBeenCalledTimes(1);
  });

  it("词表外 type 报错且不写回状态", async () => {
    const { setMeta } = await import("./orchestrator-visual-bible");
    await expect(setMeta("s1", { type: "movie" })).rejects.toThrow(/项目类型无效/);
    expect(updateState).not.toHaveBeenCalled();
  });
});
