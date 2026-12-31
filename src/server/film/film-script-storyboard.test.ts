import { beforeEach, describe, expect, it, vi } from "vitest";

const llmConfig = vi.hoisted(() => vi.fn(() => ({})));
const llmStructured = vi.hoisted(() =>
  vi.fn<(cfg: unknown, messages: Array<{ content: string }>, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
);
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: llmConfig,
  completeLLMStructured: llmStructured,
}));
const loggerMock = vi.hoisted(() => ({
  info: vi.fn((_msg: string) => undefined),
  warn: vi.fn((_msg: string) => undefined),
  error: vi.fn((_msg: string) => undefined),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory45(loggerMock),
);

type PersistedShot = {
  negative?: string | null;
  order: number;
  params: Record<string, unknown>;
  prompt: string;
};
const filmRepo = vi.hoisted(() => ({
  appendLog: vi.fn((_id: string, _entry: { level: string; msg: string }) => undefined),
  create: vi.fn<(input: Record<string, unknown>) => Promise<{ id: string }>>(() =>
    Promise.resolve({ id: "film-1" }),
  ),
}));
const shotRepo = vi.hoisted(() => ({
  createMany: vi.fn<(filmId: string, shots: Array<PersistedShot>) => Promise<void>>(() =>
    Promise.resolve(),
  ),
}));
const prodRepo = vi.hoisted(() => ({
  getForUser: vi.fn(() => Promise.resolve(null)),
  upsertForUser: vi.fn<(userId: string, data: Record<string, unknown>) => Promise<unknown>>(() =>
    Promise.resolve(undefined),
  ),
}));
vi.mock("~/lib/core/repository", () => ({
  filmRepository: filmRepo,
  filmShotRepository: shotRepo,
  skillRepository: { findBySlug: vi.fn(() => null) },
  workflowTemplateRepository: { listByUser: vi.fn(() => Promise.resolve([])) },
}));
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory49(prodRepo),
);
vi.mock("~/lib/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory27(),
);

import { parseIdeaToScenes } from "~/lib/workshop/script-parser";
import { createFilm } from "./film-create";
import { planScriptStoryboard } from "./film-script-storyboard";

const SCRIPT = `场景1 · 咖啡馆
小明：你终于来了。
小美：我等了很久。
两人对视，窗外下起雨。`;

const DRAFTS = [
  {
    sceneHeading: "场景1 · 咖啡馆",
    shotType: "wide",
    cameraMove: "push_in",
    description: "小明推门进入咖啡馆，雨伞滴着水",
    characterNames: ["小明"],
    dialogue: "你终于来了。",
    durationSec: 3,
  },
  {
    sceneHeading: "场景1 · 咖啡馆",
    shotType: "close",
    cameraMove: "static",
    description: "小美放下咖啡杯，抬眼看向小明",
    characterNames: ["小美"],
    dialogue: "我等了很久。",
    durationSec: 4,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

function expectFiveAnchors(raw: unknown): void {
  if (raw === null || typeof raw !== "object") {
    throw new TypeError("anchors 缺失");
  }
  const values = Object.values(raw);
  expect(values).toHaveLength(5);
  expect(values.every((value) => typeof value === "string" && value !== "")).toBe(true);
}

describe("planScriptStoryboard — 与工坊分镜链同一套提示词与解析", () => {
  it("逐镜保留台词 / 角色 / 不同描述，提示词走统一分镜模板", async () => {
    llmStructured.mockResolvedValue(DRAFTS);

    const plan = await planScriptStoryboard(SCRIPT, { title: "咖啡馆重逢", type: "short_video" });

    expect(plan.fallbackReason).toBeNull();
    expect(plan.shots).toHaveLength(2);
    expect(plan.shots.map((shot) => shot.dialogue)).toEqual(["你终于来了。", "我等了很久。"]);
    expect(plan.shots[0]!.description).not.toBe(plan.shots[1]!.description);
    expect(plan.shots[0]!.characterIds).not.toEqual([]);
    expect(plan.shots[0]!.prompt).toContain("主体位置");
    for (const shot of plan.shots) {
      expectFiveAnchors(shot.anchors);
    }
    expect(plan.shots[0]!.continuityFromShotId).toBeUndefined();
    expect(plan.shots[1]!.continuityFromShotId).toBeUndefined();
    const messages = llmStructured.mock.calls[0]?.[1] ?? [];
    expect(messages[0]?.content).toContain("你是分镜师");
    expect(messages[1]?.content).toContain("小明");
    expect(messages[1]?.content).toContain("你终于来了。");
  });

  it("模型失败时回落离线解析：记 warn、不产生模板台词", async () => {
    llmStructured.mockRejectedValue(new Error("no llm"));

    const plan = await planScriptStoryboard(SCRIPT, { title: "离线", type: "short_video" });

    expect(plan.fallbackReason).toContain("no llm");
    expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining("回落离线解析"));
    expect(plan.shots.length).toBeGreaterThan(0);
    for (const shot of plan.shots) {
      expect(shot.dialogue ?? "").toBe("");
      expect(shot.prompt).not.toContain("故事，从这一刻开始。");
      expect(shot.prompt).not.toContain("你确定要这么做吗？");
      expect(shot.prompt).not.toContain("有些故事，注定被记住。");
    }
  });

  it("离线短想法扩写不带写死模板台词", () => {
    const scenes = parseIdeaToScenes("一只猫在屋顶等主人回家", {
      title: "屋顶",
      type: "short_video",
      tone: "",
      logline: "",
    });
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) {
      expect(scene.dialogue).toBe("");
    }
  });
});

describe("createFilm — 从剧本建片与工坊分镜链同构", () => {
  it("含两句台词的剧本落成镜头后台词 / 角色 / 视觉圣经与画幅都保留", async () => {
    llmStructured.mockResolvedValue(DRAFTS);
    const result = await createFilm({
      userId: "u1",
      title: "咖啡馆重逢",
      script: SCRIPT,
      visualBible: "冷蓝雨夜",
      negativeExtra: "不要霓虹",
      framesPerShot: 33,
      fps: 12,
    });

    expect(result).toEqual({ id: "film-1", shots: 2 });
    const production = prodRepo.upsertForUser.mock.calls[0]?.[1];
    expect(JSON.stringify(production?.["shots"])).toMatch(/"characterIds":\["char_/);
    expect(String(production?.["scriptMarkdown"])).toContain("你终于来了。");

    const [, shots] = shotRepo.createMany.mock.calls[0]!;
    expect(shots.map((shot) => shot.params["dialogue"])).toEqual(["你终于来了。", "我等了很久。"]);
    expect(shots[0]?.params["characterIds"]).toEqual(expect.arrayContaining([expect.any(String)]));
    expectFiveAnchors(shots[0]?.params["anchors"]);
    expect(shots[0]?.prompt).toContain("冷蓝雨夜");
    expect(shots[0]?.negative).toContain("不要霓虹");
    expect(shots[0]?.params["size"]).toMatchObject({ ratio: "16:9 横屏" });
  });

  it("模型失败时回落离线解析并在影片日志留下 warn 读数", async () => {
    llmStructured.mockRejectedValue(new Error("no llm"));
    const result = await createFilm({ userId: "u1", title: "离线", script: SCRIPT });

    expect(result.shots).toBeGreaterThan(0);
    const [, shots] = shotRepo.createMany.mock.calls[0]!;
    expect(shots[0]?.prompt).not.toContain("故事，从这一刻开始。");
    expect(
      filmRepo.appendLog.mock.calls.some(
        ([, entry]) => entry.level === "warn" && entry.msg.includes("回落离线解析"),
      ),
    ).toBe(true);
  });
});
