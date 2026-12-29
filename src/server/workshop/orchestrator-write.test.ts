// 工坊写面（整幅覆盖 / 单条 patch）回归：服务端状态回填、写入前校验与局部更新。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { characterInputSchema, shotInputSchema } from "~/lib/workshop/write-input";
import type { WorkshopSessionState } from "./types";

const { store } = vi.hoisted(() => ({
  store: new Map<string, WorkshopSessionState>(),
}));

vi.mock("./repository", () => ({
  getSession: vi.fn((id: string) => store.get(id) ?? null),
  updateState: vi.fn((id: string, state: WorkshopSessionState) => {
    store.set(id, state);
  }),
}));

import * as write from "./orchestrator-write";

function seeded() {
  const id = "sess_write";
  const char = characterInputSchema.parse({ id: "char_1", name: "小满" });
  const baseShot = shotInputSchema.parse({
    id: "shot_1",
    index: 1,
    sceneId: "scene_1",
    description: "旧描述",
  });
  const state: WorkshopSessionState = {
    characters: [
      {
        ...char,
        portraits: [{ createdAt: 1, source: "local", url: "/p.png" }],
        portraitUrl: "/p.png",
        performanceUrl: "/perf.mp4",
        threeViewUrl: "/three.png",
        review: { annotations: [], verdict: "approved" },
        rev: 4,
      },
    ],
    idea: "写面测试",
    meta: {
      logline: "",
      scriptMarkdown: "",
      title: "写面测试",
      tone: "",
      type: "short_video",
    },
    projectId: null,
    scenes: [
      {
        action: "",
        dialogue: "",
        heading: "场景1 · 咖啡馆",
        id: "scene_1",
        location: "咖啡馆",
        shotCount: 1,
        time: "清晨",
      },
    ],
    shots: [
      {
        ...baseShot,
        status: "done",
        imageUrl: "/api/generated/shot_1.png",
        clipUrl: "/api/generated/shot_1.mp4",
        clipStatus: "done",
        approved: true,
        review: { annotations: [], verdict: "approved" },
        videoQC: { hasAudio: false, hasClip: true },
        reworkHistory: [{ kind: "local-redraw", parentTaskId: "p0" }],
        clipTaskId: "ct_old",
      },
    ],
    stage: "storyboard",
  };
  store.set(id, state);
  return { id, sceneId: "scene_1" };
}

describe("工坊写面服务端状态保留与 patch / 校验", () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
  });

  it("setCharacters 同 id 覆盖保留定妆照/表演/三视图/评审/rev，重复 id 拒收", async () => {
    const { id } = seeded();
    const saved = await write.setCharacters(id, [
      characterInputSchema.parse({ id: "char_1", name: "小满改", appearance: "黑发" }),
    ]);
    expect(saved[0]?.portraitUrl).toBe("/p.png");
    expect(saved[0]?.portraits).toEqual([{ createdAt: 1, source: "local", url: "/p.png" }]);
    expect(saved[0]?.performanceUrl).toBe("/perf.mp4");
    expect(saved[0]?.threeViewUrl).toBe("/three.png");
    expect(saved[0]?.review).toEqual({ annotations: [], verdict: "approved" });
    expect(saved[0]?.rev).toBe(4);
    expect(saved[0]?.appearance).toBe("黑发");

    await expect(
      write.setCharacters(id, [
        characterInputSchema.parse({ id: "char_1", name: "甲" }),
        characterInputSchema.parse({ id: "char_1", name: "乙" }),
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("setStoryboard 同 id 覆盖保留图片/片段/评审/审批/重试账/任务号；新镜头 idle", async () => {
    const { id, sceneId } = seeded();
    const saved = await write.setStoryboard(id, [
      {
        ...shotInputSchema.parse({
          id: "shot_1",
          index: 1,
          sceneId,
          description: "新描述",
        }),
        status: "idle",
        imageUrl: "",
        approved: false,
      },
      shotInputSchema.parse({ id: "shot_2", index: 2, sceneId, description: "第二镜" }),
    ]);
    expect(saved).toHaveLength(2);
    const first = saved.find((shot) => shot.id === "shot_1")!;
    expect(first.status).toBe("done");
    expect(first.imageUrl).toBe("/api/generated/shot_1.png");
    expect(first.clipUrl).toBe("/api/generated/shot_1.mp4");
    expect(first.approved).toBe(true);
    expect(first.review).toEqual({ annotations: [], verdict: "approved" });
    expect(first.videoQC).toEqual({ hasAudio: false, hasClip: true });
    expect(first.reworkHistory).toEqual([{ kind: "local-redraw", parentTaskId: "p0" }]);
    expect(first.clipTaskId).toBe("ct_old");
    expect(first.description).toBe("新描述");
    const second = saved.find((shot) => shot.id === "shot_2")!;
    expect(second.status).toBe("idle");
    expect(second.imageUrl).toBeUndefined();
  });

  it("setStoryboard 写入前拒绝重复 id / 重复 index / 悬空角色或场景", async () => {
    const { id, sceneId } = seeded();
    const before = structuredClone(store.get(id)!);
    await expect(
      write.setStoryboard(id, [
        shotInputSchema.parse({ id: "s_dup", index: 1, sceneId }),
        shotInputSchema.parse({ id: "s_dup", index: 2, sceneId }),
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      write.setStoryboard(id, [
        shotInputSchema.parse({ id: "s_a", index: 7, sceneId }),
        shotInputSchema.parse({ id: "s_b", index: 7, sceneId }),
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      write.setStoryboard(id, [
        shotInputSchema.parse({ id: "s_c", index: 1, sceneId, characterIds: ["ghost"] }),
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      write.setStoryboard(id, [
        shotInputSchema.parse({ id: "s_d", index: 1, sceneId: "scene_ghost" }),
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(store.get(id)).toEqual(before);
  });

  it("patchShot 只改显式创作字段，保留图片/评审/审批/重试账；改描述重算提示词", async () => {
    const { id } = seeded();
    const current = store.get(id)!.shots[0]!;
    store.get(id)!.shots[0] = { ...current, prompt: "手改提示词", promptOverridden: true };

    const patched = await write.patchShot(id, "shot_1", { description: "只改描述" });
    expect(patched.description).toBe("只改描述");
    expect(patched.imageUrl).toBe("/api/generated/shot_1.png");
    expect(patched.clipUrl).toBe("/api/generated/shot_1.mp4");
    expect(patched.approved).toBe(true);
    expect(patched.review).toEqual({ annotations: [], verdict: "approved" });
    expect(patched.reworkHistory).toEqual([{ kind: "local-redraw", parentTaskId: "p0" }]);
    expect(patched.clipTaskId).toBe("ct_old");
    expect(patched.promptOverridden).toBe(false);
    expect(patched.prompt).not.toBe("手改提示词");

    const override = await write.patchShot(id, "shot_1", { prompt: "新的人工提示词" });
    expect(override.prompt).toBe("新的人工提示词");
    expect(override.promptOverridden).toBe(true);
    await expect(write.patchShot(id, "ghost", { description: "x" })).rejects.toThrow(/镜头不存在/);
  });

  it("patchCharacter 只改显式字段并保留定妆照/评审/rev；不存在时报错", async () => {
    const { id } = seeded();
    const patched = await write.patchCharacter(id, "char_1", { costume: "风衣" });
    expect(patched.costume).toBe("风衣");
    expect(patched.portraitUrl).toBe("/p.png");
    expect(patched.review).toEqual({ annotations: [], verdict: "approved" });
    expect(patched.rev).toBe(4);
    await expect(write.patchCharacter(id, "char_ghost", { costume: "x" })).rejects.toThrow(
      /角色不存在/,
    );
  });
});
