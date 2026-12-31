import { describe, expect, it } from "vitest";

import { characterSchema, shotSchema, type Scene } from "~/lib/workshop/types";
import type { WorkshopSessionState } from "~/server/workshop/types";
import { projectWorkshopSession } from "./workshop-session-projection";

const shot = (id: string, index: number, extra: Record<string, unknown> = {}) =>
  shotSchema.parse({ id, index, ...extra });

const state: WorkshopSessionState = {
  characters: [characterSchema.parse({ id: "c1", name: "小满" })],
  idea: "一只猫",
  meta: {
    logline: "梗概",
    scriptMarkdown: "# 剧本",
    title: "测试片",
    tone: "温暖",
    type: "short_video",
  },
  projectId: "proj_1",
  scenes: [
    {
      action: "走进来",
      dialogue: "",
      heading: "咖啡馆",
      id: "sc1",
      location: "咖啡馆",
      shotCount: 1,
      time: "清晨",
    } satisfies Scene,
  ],
  shots: [
    shot("s1", 1, { imageUrl: "http://img/1.png", review: { verdict: "approved" } }),
    shot("s2", 2, { clipUrl: "http://v/2.mp4", clipStatus: "done" }),
    shot("s3", 3, { status: "stale" }),
  ],
  stage: "storyboard",
};

describe("projectWorkshopSession", () => {
  it("默认只回镜头摘要，不携带剧本/角色/场景全文", () => {
    const projected = projectWorkshopSession(state, {
      include: ["shots"],
      shotDetail: "summary",
      shotLimit: 50,
      shotOffset: 0,
    });
    expect(projected.shots).toHaveLength(3);
    expect(projected.shots?.[0]).toEqual({
      actionBeat: null,
      approved: false,
      cameraAngle: null,
      cameraFocalLength: null,
      cameraMove: null,
      characterIds: [],
      clipStatus: null,
      description: "",
      dialogue: "",
      dialogueTiming: null,
      duration: null,
      hasAudio: false,
      hasClip: false,
      hasImage: true,
      id: "s1",
      index: 1,
      lipSync: null,
      motion: null,
      notes: null,
      promptOverridden: false,
      reviewVerdict: "approved",
      sceneHeading: null,
      sceneId: null,
      shotType: "medium",
      soundMood: null,
      status: "idle",
      transition: null,
    });
    expect(projected.shots?.[1]).toMatchObject({ hasClip: true, hasImage: false });
    expect(projected).not.toHaveProperty("characters");
    expect(projected).not.toHaveProperty("scenes");
    expect(projected.meta).not.toHaveProperty("scriptMarkdown");
    expect(projected.counts).toEqual({ characters: 1, scenes: 1, scriptLength: 4, shots: 3 });
  });

  it("include 按需给出剧本/角色/场景，镜头支持分页与完整详情", () => {
    const page = projectWorkshopSession(state, {
      include: ["script", "characters", "scenes", "shots"],
      shotDetail: "full",
      shotLimit: 2,
      shotOffset: 1,
    });
    expect(page.meta.scriptMarkdown).toBe("# 剧本");
    expect(page.characters).toHaveLength(1);
    expect(page.scenes).toHaveLength(1);
    expect(page.shots).toHaveLength(2);
    expect(page.shots?.[0]).toMatchObject({ id: "s2" });
    expect(page.shotTotal).toBe(3);
    expect(page.shotOffset).toBe(1);
    expect(page.shotLimit).toBe(2);
    expect(page.hasMore).toBe(false);
    expect(page.shotDetail).toBe("full");
  });

  it("分页摘要保留镜头自身镜号（不按页内偏移从 0 重编）", () => {
    const page = projectWorkshopSession(state, {
      include: ["shots"],
      shotDetail: "summary",
      shotLimit: 2,
      shotOffset: 1,
    });
    expect(page.shots?.map((item) => ("index" in item ? item.index : null))).toEqual([2, 3]);
  });

  it("空 include 只回基础字段与计数", () => {
    const projected = projectWorkshopSession(state, {
      include: [],
      shotDetail: "summary",
      shotLimit: 10,
      shotOffset: 0,
    });
    expect(projected).not.toHaveProperty("shots");
    expect(projected).not.toHaveProperty("characters");
    expect(projected.meta.scriptLength).toBe(4);
  });
});
