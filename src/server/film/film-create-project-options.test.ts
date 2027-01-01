// createFilmFromProject 的成片参数：风格锚 / 视觉圣经 / 负面 / 画幅 / 帧率落进成片与镜头。
import { beforeEach, describe, expect, it, vi } from "vitest";

type CreatedShot = { negative?: unknown; params?: Record<string, unknown>; prompt?: unknown };

const filmRepo = vi.hoisted(() => ({
  create: vi.fn((_input: Record<string, unknown>, _tx?: unknown) => Promise.resolve({ id: "f1" })),
  appendLog: vi.fn(() => undefined),
}));
const shotRepo = vi.hoisted(() => ({
  createMany: vi.fn((_filmId: string, _shots: Array<CreatedShot>, _tx?: unknown) =>
    Promise.resolve(undefined),
  ),
}));
const skillRepo = vi.hoisted(() => ({
  findBySlug: vi.fn(
    (_slug: string): { negativePrompt?: string; promptTemplate: string } | null => null,
  ),
}));
const workflowRepo = vi.hoisted(() => ({
  listByUser: vi.fn(() => Promise.resolve([])),
}));
vi.mock("~/lib/core/repository", () => ({
  filmRepository: filmRepo,
  filmShotRepository: shotRepo,
  skillRepository: skillRepo,
  workflowTemplateRepository: workflowRepo,
}));
const prodRepo = vi.hoisted(() => ({
  getForUser: vi.fn(),
}));
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory49(prodRepo),
);
vi.mock("~/lib/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory27(),
);
const logger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);

import { createFilmFromProject } from "~/server/film/film-create";

const PROD_ROW = {
  title: "项目片",
  type: "animation",
  scriptMarkdown: "# 剧本",
  visualBible: "",
  negativeExtra: "",
  characters: [],
  shots: [
    {
      id: "s1",
      index: 0,
      prompt: "镜头提示",
      negativePrompt: "原有负面",
      characterIds: [],
      params: {},
      status: "idle",
      rev: 0,
    },
  ],
};

function createdShotArgs(): Array<CreatedShot> {
  return shotRepo.createMany.mock.calls[0]?.[1] ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  prodRepo.getForUser.mockResolvedValue(PROD_ROW);
  skillRepo.findBySlug.mockReturnValue(null);
  filmRepo.create.mockResolvedValue({ id: "f1" });
});

describe("createFilmFromProject · 成片参数", () => {
  it("风格锚 / 视觉圣经 / 负面 / 画幅 / 帧率写进影片与逐镜提示词", async () => {
    skillRepo.findBySlug.mockReturnValue({
      promptTemplate: "anime style",
      negativePrompt: "no photo",
    });
    await createFilmFromProject({
      userId: "u1",
      projectId: "p1",
      styleSlug: "anime",
      visualBible: "冷蓝夜景",
      negativeExtra: "no neon",
      size: { ratio: "9:16", clarity: "2k" },
      fps: 24,
      videoWorkflowId: "vid",
      imageWorkflowId: "img",
    });
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput["styleSlug"]).toBe("anime");
    expect(filmInput["fps"]).toBe(24);
    expect(filmInput["framesPerShot"]).toBe(49);
    expect(JSON.parse(String(filmInput["size"]))).toMatchObject({
      ratio: "9:16 竖屏",
      clarity: "2k",
    });

    const shots = createdShotArgs();
    expect(shots).toHaveLength(1);
    expect(String(shots[0]!.prompt)).toContain("镜头提示");
    expect(String(shots[0]!.prompt)).toContain("anime style");
    expect(String(shots[0]!.prompt)).toContain("冷蓝夜景");
    expect(String(shots[0]!.negative)).toContain("原有负面");
    expect(String(shots[0]!.negative)).toContain("no photo");
    expect(String(shots[0]!.negative)).toContain("no neon");
    expect(shots[0]!.params).toMatchObject({
      fps: 16,
      size: { ratio: "9:16 竖屏", clarity: "1M", multiple: 64 },
      characterIds: [],
    });
  });

  it("缺省成片规格为 16:9 / 1080p / 24 fps，逐镜仍按 16 fps 生成", async () => {
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput["fps"]).toBe(24);
    expect(filmInput["framesPerShot"]).toBe(49);
    expect(JSON.parse(String(filmInput["size"]))).toEqual({
      ratio: "16:9 横屏",
      clarity: "2.0736M",
      multiple: 8,
    });
    const shot = createdShotArgs()[0];
    expect(shot?.params).toMatchObject({
      fps: 16,
      frames: 49,
      duration: 49 / 16,
      size: { ratio: "16:9 横屏", clarity: "1M", multiple: 64 },
    });
  });

  it("项目 output 决定建片规格：9:16 竖屏逐镜按竖屏生成，显式 size / fps 可覆盖", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      output: { ratio: "9:16 竖屏", clarity: "1080p", fps: 30 },
    });
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput["fps"]).toBe(30);
    expect(JSON.parse(String(filmInput["size"]))).toMatchObject({
      ratio: "9:16 竖屏",
      clarity: "2.0736M",
      multiple: 8,
    });
    expect(createdShotArgs()[0]?.params).toMatchObject({
      fps: 16,
      size: { ratio: "9:16 竖屏", clarity: "1M", multiple: 64 },
    });

    filmRepo.create.mockClear();
    shotRepo.createMany.mockClear();
    await createFilmFromProject({
      userId: "u1",
      projectId: "p1",
      size: { ratio: "16:9", clarity: "2k" },
      fps: 25,
    });
    const overridden = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(overridden["fps"]).toBe(25);
    expect(JSON.parse(String(overridden["size"]))).toMatchObject({
      ratio: "16:9 横屏",
      clarity: "2k",
      multiple: 64,
    });
    expect(createdShotArgs()[0]?.params).toMatchObject({
      fps: 16,
      size: { ratio: "16:9 横屏", clarity: "1M", multiple: 64 },
    });
  });

  it("不传时沿用项目视觉圣经 / 负面，且不查风格锚", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      visualBible: "项目圣经",
      negativeExtra: "项目负面",
    });
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    expect(skillRepo.findBySlug).not.toHaveBeenCalled();
    const shots = createdShotArgs();
    expect(String(shots[0]!.prompt)).toContain("项目圣经");
    expect(String(shots[0]!.negative)).toContain("项目负面");
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput["styleSlug"]).toBeNull();
  });

  it("把镜头的 transition 与 continuityFromShotId 带进镜头参数（合成转场可读取）", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      shots: [
        {
          ...PROD_ROW.shots[0]!,
          id: "s1",
          index: 0,
          transition: "dissolve",
          clipUrl: "/api/generated/prev.mp4",
        },
        {
          ...PROD_ROW.shots[0]!,
          id: "s2",
          index: 1,
          continuityFromShotId: "s1",
          transition: "fade",
        },
      ],
    });
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    const shots = createdShotArgs();
    expect(shots[0]!.params).toMatchObject({ transition: "dissolve" });
    expect(shots[1]!.params).toMatchObject({
      continuityFromShotId: "s1",
      transition: "fade",
    });
    expect(shots[1]!.params).not.toHaveProperty("tailFrameFrom");
  });
});

describe("createFilmFromProject · 配音与 BGM 默认", () => {
  it("项目默认 TTS 与角色 voiceId 落进逐镜配音载荷；未指定 BGM 时默认程序化配乐", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      workflowDefaults: { ttsWorkflowId: "wf-tts" },
      characters: [{ id: "c1", name: "小明", voiceId: "v-role", voice: { speed: 1.1 } }],
      shots: [
        {
          ...PROD_ROW.shots[0]!,
          id: "s1",
          index: 0,
          dialogue: "你好。",
          characterIds: ["c1"],
        },
      ],
    });
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput).toMatchObject({
      bgmName: "preset:dusk",
      bgmVolume: 0.35,
      bgmFadeIn: 0,
      bgmFadeOut: 0,
      bgmLoop: true,
    });
    const shot = createdShotArgs()[0];
    expect(shot?.params).toMatchObject({
      ttsWorkflowId: "wf-tts",
      voice: { speed: 1.1, timbre: "v-role" },
      ttsParams: { speed: 1.1, text: "你好。", timbre: "v-role" },
      characterIds: ["c1"],
    });
  });

  it("显式 bgmName=null 不套默认配乐；bgm 音量 / 淡入淡出 / 循环归一后落库", async () => {
    await createFilmFromProject({
      userId: "u1",
      projectId: "p1",
      bgmName: null,
      bgmVolume: 5,
      bgmFadeIn: -2,
      bgmFadeOut: 45,
      bgmLoop: false,
    });
    const filmInput = filmRepo.create.mock.calls[0]?.[0] ?? {};
    expect(filmInput).toMatchObject({
      bgmName: null,
      bgmVolume: 2,
      bgmFadeIn: 0,
      bgmFadeOut: 30,
      bgmLoop: false,
    });
  });

  it("显式 ttsWorkflowId 优先于项目默认", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      workflowDefaults: { ttsWorkflowId: "wf-project" },
    });
    await createFilmFromProject({
      userId: "u1",
      projectId: "p1",
      ttsWorkflowId: "wf-explicit",
    });
    const shot = createdShotArgs()[0];
    expect(shot?.params?.["ttsWorkflowId"]).toBe("wf-explicit");
  });

  it("口型工作流取显式值优先于项目默认，并随影片落库；逐镜 lipSync 开关进镜头 params", async () => {
    prodRepo.getForUser.mockResolvedValue({
      ...PROD_ROW,
      workflowDefaults: { lipSyncWorkflowId: "wf-lip-project" },
      shots: [
        { ...PROD_ROW.shots[0]!, id: "s1", index: 0, lipSync: "off" },
        { ...PROD_ROW.shots[0]!, id: "s2", index: 1 },
      ],
    });
    await createFilmFromProject({ userId: "u1", projectId: "p1" });
    expect(filmRepo.create.mock.calls[0]?.[0]).toMatchObject({
      lipSyncWorkflowId: "wf-lip-project",
    });
    expect(createdShotArgs()[0]?.params).toMatchObject({ lipSync: "off" });
    expect(createdShotArgs()[1]?.params).not.toHaveProperty("lipSync");

    filmRepo.create.mockClear();
    shotRepo.createMany.mockClear();
    await createFilmFromProject({
      userId: "u1",
      projectId: "p1",
      lipSyncWorkflowId: "wf-lip-explicit",
    });
    expect(filmRepo.create.mock.calls[0]?.[0]).toMatchObject({
      lipSyncWorkflowId: "wf-lip-explicit",
    });
  });
});
