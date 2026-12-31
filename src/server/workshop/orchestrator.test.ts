// ── orchestrator 全流程编排单测（mock 掉 DB / LLM / API 通道）──
// 验证「脚本 → 角色 → 分镜 → 生图 → 生视频」五阶段串联逻辑，以及
// 提示词重算纯函数。覆盖规范 §11 要求的纯函数 + 逻辑测试。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LLMMessage } from "~/lib/llm/types";
import type { WorkshopSessionState } from "./types";
import type { WorkshopLLMConfig } from "./llm";
import { isProjectType, type Character, type Shot } from "~/lib/workshop/types";
import type { CreateSessionInput } from "./repository";
import { completeWorkshopLLM } from "./llm";

const contentText = (message: { content?: unknown } | undefined): string => {
  const content = message?.content;
  return typeof content === "string" ? content : JSON.stringify(content ?? "");
};

const { renderShotImage, submitShotVideo, getShotVideoStatus } = vi.hoisted(() => ({
  renderShotImage: vi.fn(),
  submitShotVideo: vi.fn(),
  getShotVideoStatus: vi.fn(),
}));
vi.mock("~/server/workshop-media/shot-media.server", () => ({
  renderShotImage,
  submitShotVideo,
  getShotVideoStatus,
}));

const { store } = vi.hoisted(() => ({
  store: new Map<string, WorkshopSessionState>(),
}));

vi.mock("./repository", () => {
  const createSession = vi.fn((input: CreateSessionInput = {}) => {
    const id = `sess_${Math.random().toString(36).slice(2)}`;
    const state: WorkshopSessionState = {
      idea: input.idea ?? "",
      meta: {
        title: input.title ?? "未命名工坊项目",
        // input.type 是外来 string，用运行期枚举守卫收进 ProjectType，认不出就回落默认档。
        type: isProjectType(input.type) ? input.type : "short_video",
        tone: input.tone ?? "",
        logline: input.logline ?? "",
        scriptMarkdown: "",
      },
      scenes: [],
      characters: [],
      shots: [],
      stage: "script",
      projectId: null,
    };
    store.set(id, state);
    return { sessionId: id, projectId: "proj_mock" };
  });
  const getSession = vi.fn((id: string) => store.get(id) ?? null);
  const updateState = vi.fn((id: string, state: WorkshopSessionState) => {
    store.set(id, state);
  });
  const listSessions = vi.fn(() => []);
  const deleteSession = vi.fn((id: string) => {
    const had = store.has(id);
    store.delete(id);
    return had;
  });
  return {
    createSession,
    getSession,
    updateState,
    listSessions,
    deleteSession,
  };
});

vi.mock("./llm", () => ({
  getWorkshopLLMConfig: vi.fn((): Promise<WorkshopLLMConfig> =>
    Promise.resolve({
      baseUrl: "http://x",
      model: "m",
      apiKey: null,
      temperature: 0.7,
      maxTokens: 100,
    }),
  ),
  completeWorkshopLLM: vi.fn(
    (_cfg: WorkshopLLMConfig, messages: Array<LLMMessage>): Promise<string> => {
      const sys = typeof messages[0]?.content === "string" ? messages[0].content : "";
      if (sys.includes("编剧")) {
        return Promise.resolve("# 场景1 · 咖啡馆\nΔ 小满走进咖啡馆。\nV1 小满：今天天气真好。");
      }
      if (sys.includes("剧本分析师")) {
        return Promise.resolve(
          JSON.stringify([
            {
              name: "小满",
              ageGender: "女,20岁",
              appearance: "短发",
              costume: "红裙",
              personality: "活泼",
              styleTags: ["厚涂"],
            },
          ]),
        );
      }
      if (sys.includes("分镜师")) {
        return Promise.resolve(
          JSON.stringify([
            {
              sceneHeading: "场景1 · 咖啡馆",
              shotType: "wide",
              description: "全景",
              characterNames: ["小满"],
              dialogue: "",
            },
          ]),
        );
      }
      return Promise.resolve("");
    },
  ),
}));

vi.mock("./final-compose", () => ({
  buildCompositionPlan: vi.fn((title: string, shots: Array<Shot>) => ({
    project: title,
    exportedAt: "",
    totalShots: shots.length,
    totalDurationSec: 0,
    segments: shots.map((s, i) => ({
      order: i + 1,
      shotId: s.id,
      scene: s.sceneHeading,
      shotType: s.shotType,
      prompt: s.prompt,
      imageUrl: s.imageUrl ?? null,
      clipUrl: s.clipUrl ?? null,
      durationSec: 4,
      motion: s.motion ?? "medium",
      transition: s.transition ?? "cut",
      dialogue: s.dialogue ?? "",
    })),
  })),
  writeCompositionPlan: vi.fn(() => "/data/workshop-compositions/x.json"),
}));

import * as orchestrator from "./orchestrator";

describe("workshop orchestrator 全流程", () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    renderShotImage.mockReset();
    submitShotVideo.mockReset();
    getShotVideoStatus.mockReset();
  });

  it("脚本 → 角色 → 分镜 → 生图 → 生视频 串联", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "一个女孩在咖啡馆" });
    await orchestrator.setIdea(id, "一个女孩在咖啡馆");

    const script = await orchestrator.generateScript(id);
    expect(script.script).toContain("场景");
    expect(script.sceneCount).toBeGreaterThan(0);

    const chars = await orchestrator.extractCharacters(id);
    expect(chars.total).toBeGreaterThan(0);
    expect(chars.characters[0]?.positivePrompt.length ?? 0).toBeGreaterThan(0);

    const board = await orchestrator.buildStoryboard(id);
    expect(board.shotCount).toBeGreaterThan(0);
    const shot: Shot = board.shots[0]!;
    expect(shot.prompt.length).toBeGreaterThan(0);
    expect(shot.sceneId).toBeTruthy();

    renderShotImage.mockImplementation((input: { sessionId: string; shotId?: string }) => {
      const state = store.get(input.sessionId);
      const target = state?.shots.find((s) => s.id === input.shotId);
      if (target) {
        target.imageUrl = "http://img/1.png";
      }
      return Promise.resolve({
        status: "succeeded",
        imageUrl: "http://img/1.png",
        seed: 42,
      });
    });
    const img = await orchestrator.generateImage(id, { shotId: shot.id });
    expect(img.url).toBe("http://img/1.png");
    expect(renderShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: id, shotId: shot.id }),
    );

    const after = await orchestrator.getSession(id);
    expect(after?.shots[0]?.imageUrl).toBe("http://img/1.png");

    submitShotVideo.mockImplementation((input: { sessionId: string; shotId: string }) => {
      const state = store.get(input.sessionId);
      const target = state?.shots.find((s) => s.id === input.shotId);
      if (target) {
        target.clipUrl = "film:film123";
        target.clipStatus = "running";
      }
      return Promise.resolve({ status: "submitted", taskId: "film123" });
    });
    const sub = await orchestrator.submitVideo(id, { shotId: shot.id });
    expect(sub.taskId).toBe("film123");

    getShotVideoStatus.mockResolvedValue({
      status: "succeeded",
      taskId: "film123",
      url: "http://vid/1.mp4",
      pending: false,
    });
    const polled = await orchestrator.pollVideo(id, shot.id);
    expect(polled.url).toBe("http://vid/1.mp4");
  });

  it("setMeta 写视觉圣经与负面清单后重算角色与镜头提示词", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "visual-bible-7038" });
    await orchestrator.setIdea(id, "一个女孩在咖啡馆");
    await orchestrator.generateScript(id);
    await orchestrator.extractCharacters(id);
    await orchestrator.buildStoryboard(id);

    await orchestrator.setMeta(id, {
      negativeExtra: "文字水印",
      visualBible: "统一暖色调胶片颗粒",
    });
    const after = await orchestrator.getSession(id);
    expect(after?.meta.visualBible).toBe("统一暖色调胶片颗粒");
    expect(after?.characters[0]?.positivePrompt).toContain("统一暖色调胶片颗粒");
    expect(after?.characters[0]?.negativePrompt).toContain("文字水印");
    expect(after?.shots[0]?.prompt).toContain("统一暖色调胶片颗粒");
    expect(after?.shots[0]?.negativePrompt).toContain("文字水印");
  });

  it("长剧本 6 场按场景分批：角色提取与分镜提取都能拿到第 6 场", async () => {
    const original = vi.mocked(completeWorkshopLLM).getMockImplementation();
    try {
      const sceneTexts = Array.from({ length: 6 }, (_, i) => {
        const n = i + 1;
        return `## 场景${n} · 第${n}场\n独有标记${n}。角色${n}号登场。${"剧情".repeat(2000)}`;
      });
      const scriptMarkdown = sceneTexts.join("\n\n");
      expect(scriptMarkdown.length).toBeGreaterThan(20_000);
      const { sessionId } = await orchestrator.createSession({ idea: "长剧本分批" });
      const state = store.get(sessionId);
      if (state === undefined) {
        throw new Error("测试会话不存在");
      }
      state.meta.type = "animation";
      state.meta.scriptMarkdown = scriptMarkdown;
      const sentUsers: Array<string> = [];
      vi.mocked(completeWorkshopLLM).mockImplementation((_cfg, messages) => {
        const sys = typeof messages[0]?.content === "string" ? messages[0].content : "";
        const user = typeof messages[1]?.content === "string" ? messages[1].content : "";
        sentUsers.push(user);
        const scriptPart = user.split("本批剧本:")[1] ?? user;
        const hits = [...scriptPart.matchAll(/独有标记(?<n>\d)/g)].map(
          (m) => m.groups?.["n"] ?? "1",
        );
        const nums = hits.length > 0 ? hits : ["1"];
        if (sys.includes("剧本分析师")) {
          return Promise.resolve(
            JSON.stringify(
              nums.map((n) => ({
                name: `角色${n}号`,
                ageGender: "女，20岁",
                appearance: "黑色短发",
                costume: "蓝色制服",
                personality: "",
                styleTags: [],
              })),
            ),
          );
        }
        if (sys.includes("分镜师")) {
          return Promise.resolve(
            JSON.stringify(
              nums.map((n) => ({
                sceneHeading: `场景${n} · 第${n}场`,
                shotType: "wide",
                description: `第${n}场镜头`,
                characterNames: [`角色${n}号`],
                dialogue: "",
              })),
            ),
          );
        }
        return Promise.resolve("");
      });
      const chars = await orchestrator.extractCharacters(sessionId);
      expect(chars.total).toBe(6);
      expect(chars.characters.map((c) => c.name)).toContain("角色6号");
      const board = await orchestrator.buildStoryboard(sessionId);
      expect(board.shotCount).toBe(6);
      expect(board.shots.some((s) => s.description.includes("第6场镜头"))).toBe(true);
      expect(sentUsers.some((text) => text.includes("独有标记6"))).toBe(true);
      expect(sentUsers.some((text) => text.includes("前情摘要（上一场）："))).toBe(true);
    } finally {
      if (original === undefined) {
        vi.mocked(completeWorkshopLLM).mockReset();
      } else {
        vi.mocked(completeWorkshopLLM).mockImplementation(original);
      }
    }
  });

  it("rebuildCharacterPrompts 重算定妆照提示词：含立绘约束、不带性格 mood 词", () => {
    const out = orchestrator.rebuildCharacterPrompts([
      {
        id: "c1",
        name: "小满",
        ageGender: "女",
        appearance: "短发",
        costume: "",
        personality: "活泼",
        temperament: "",
        styleTags: [],
        positivePrompt: "",
        negativePrompt: "",
        params: {},
      } satisfies Character,
    ]);
    expect(out[0]?.positivePrompt).not.toContain("活泼");
    expect(out[0]?.negativePrompt.length ?? 0).toBeGreaterThan(0);
  });

  it("generateImage 把统一媒体服务返回的产物与种子写回回包", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "gen-image-thin" });
    await orchestrator.setIdea(id, "x");
    await orchestrator.generateScript(id);
    await orchestrator.extractCharacters(id);
    const board = await orchestrator.buildStoryboard(id);
    const shot = board.shots[0]!;
    renderShotImage.mockResolvedValueOnce({
      status: "succeeded",
      imageUrl: "file://task/1.png",
      taskId: "t1",
      seed: 1234,
      warnings: ["未命中 seed 端口"],
    });
    const r = await orchestrator.generateImage(id, {
      shotId: shot.id,
      seed: 1234,
      prompt: "暖色胶片",
    });
    expect(r).toMatchObject({
      url: "file://task/1.png",
      seed: 1234,
      taskId: "t1",
      prompt: "暖色胶片",
      warnings: ["未命中 seed 端口"],
    });
    expect(renderShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: id, shotId: shot.id, seed: 1234, prompt: "暖色胶片" }),
    );
  });

  it("generateImage 服务返回失败时抛错，不伪造空产物", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "gen-image-fail" });
    renderShotImage.mockResolvedValueOnce({ status: "failed" });
    await expect(orchestrator.generateImage(id, { shotId: "shot_x" })).rejects.toThrow("生图失败");
  });

  it("submitVideo 走成片管线并透传强制重出与提示词覆写", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "submit-video-film" });
    await orchestrator.setIdea(id, "x");
    await orchestrator.generateScript(id);
    await orchestrator.extractCharacters(id);
    const board = await orchestrator.buildStoryboard(id);
    const shot = board.shots[0]!;
    submitShotVideo.mockResolvedValueOnce({
      status: "submitted",
      taskId: "film-9",
      warnings: ["参数未命中端口"],
    });
    const r = await orchestrator.submitVideo(id, {
      shotId: shot.id,
      prompt: "镜头推近",
      negative: "糊",
      frames: 96,
      force: true,
    });
    expect(r).toMatchObject({ taskId: "film-9", warnings: ["参数未命中端口"] });
    expect(submitShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: id,
        shotId: shot.id,
        prompt: "镜头推近",
        negative: "糊",
        frames: 96,
        force: true,
      }),
    );
  });

  it("pollVideo 把成片状态映射为 pending / url / error", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "poll-video-film" });
    getShotVideoStatus.mockResolvedValueOnce({
      status: "running",
      taskId: "film-9",
      pending: true,
    });
    expect(await orchestrator.pollVideo(id, "shot_1")).toMatchObject({
      pending: true,
      status: "running",
      taskId: "film-9",
    });
    getShotVideoStatus.mockResolvedValueOnce({
      status: "failed",
      taskId: "film-9",
      error: "视频任务超时",
    });
    expect(await orchestrator.pollVideo(id, "shot_1")).toMatchObject({
      pending: false,
      status: "failed",
      error: "视频任务超时",
    });
  });

  it("composeFinal 产出合成清单路径（渲染交给应用内成片管线）", async () => {
    // idea 与前几条错开：createSession 的重试去重（#3852）会按参数指纹合并。
    const { sessionId: id } = await orchestrator.createSession({ idea: "compose-z" });
    await orchestrator.setIdea(id, "x");
    await orchestrator.generateScript(id);
    await orchestrator.extractCharacters(id);
    await orchestrator.buildStoryboard(id);
    const r = await orchestrator.composeFinal(id, { render: true });
    expect(r.planPath).toBe("/data/workshop-compositions/x.json");
    expect(r.outputPath).toBeUndefined();
    expect(r.renderNote).toContain("应用内成片管线");
  });
});

/* ── 剧本改动 → 受影响镜头选择性重生成（ISSUE #6263）──────────────────
 * 判的是接线：preview 只读给出影响面、apply 把受影响镜标 stale + 重指向新场景，
 * 且未受影响镜（含已定稿）绝不被牵连。四档语义本体在 script-impact.test.ts 判，
 * 这里只钉「读状态 / 重解析 / 写回」这一段真把结论落对了。 */
describe("剧本改动影响面接线（ISSUE #6263）", () => {
  const OLD_SCRIPT = `# 场景1 · 天台(黄昏)
Δ 小满爬上天台。
V1 小满：你是谁？

# 场景2 · 出租屋(夜晚)
Δ 小满回到屋里。
V2 小满：今天真奇怪。`;

  // 只动场景1 的正文；场景2 逐字不变。
  const NEW_SCRIPT = `# 场景1 · 天台(黄昏)
Δ 小满激动地冲上天台，风吹乱头发。
V1 小满：我们谈谈未来。

# 场景2 · 出租屋(夜晚)
Δ 小满回到屋里。
V2 小满：今天真奇怪。`;

  /** 用 setScript 走确定性解析拿到真实 sceneId，再手工挂两镜（一镜在场景1、一镜已定稿在场景2）。 */
  async function seedTwoScenesTwoShots(id: string) {
    await orchestrator.setScript(id, OLD_SCRIPT);
    const state = store.get(id)!;
    const scene1 = state.scenes.find((s) => s.heading.includes("天台"))!;
    const scene2 = state.scenes.find((s) => s.heading.includes("出租屋"))!;
    state.shots = [
      {
        id: "shot_1",
        index: 1,
        sceneId: scene1.id,
        sceneHeading: scene1.heading,
        shotType: "medium",
        description: "小满上天台",
        characterIds: [],
        prompt: "旧提示词1",
        negativePrompt: "",
        params: {},
        status: "done",
        imageUrl: "/api/generated/shot_1.png",
      },
      {
        id: "shot_2",
        index: 2,
        sceneId: scene2.id,
        sceneHeading: scene2.heading,
        shotType: "wide",
        description: "小满回屋",
        characterIds: [],
        prompt: "旧提示词2",
        negativePrompt: "",
        params: {},
        status: "done",
        imageUrl: "/api/generated/shot_2.png",
        approved: true,
      },
    ];
    store.set(id, state);
  }

  it("preview：改场景1 → 场景1 的镜进 replan、场景2 已定稿镜 untouched；不落任何写", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "impact-preview-6263" });
    await seedTwoScenesTwoShots(id);
    const before = structuredClone(store.get(id)!);

    const impact = await orchestrator.previewScriptImpact(id, NEW_SCRIPT);

    expect(impact.tier).toBe("scene");
    expect(impact.replanShotIds).toEqual(["shot_1"]);
    expect(impact.untouchedShotIds).toEqual(["shot_2"]);
    // 只读：状态一个字都没变。
    expect(store.get(id)).toEqual(before);
  });

  it("apply：受影响镜标 stale + 重指向新场景；未受影响镜（含已定稿）原样、绝不重算", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "impact-apply-6263" });
    await seedTwoScenesTwoShots(id);
    const oldScene1Id = store.get(id)!.scenes.find((s) => s.heading.includes("天台"))!.id;

    const impact = await orchestrator.applyScriptImpact(id, NEW_SCRIPT);
    expect(impact.replanShotIds).toEqual(["shot_1"]);

    const after = store.get(id)!;
    const shot1 = after.shots.find((s) => s.id === "shot_1")!;
    const shot2 = after.shots.find((s) => s.id === "shot_2")!;
    // 受影响镜：标 stale、sceneId 重指向新解析出的场景1（旧 id 已随重解析失效）。
    expect(shot1.status).toBe("stale");
    expect(shot1.sceneId).not.toBe(oldScene1Id);
    expect(shot1.sceneId).toBe(after.scenes.find((s) => s.heading.includes("天台"))!.id);
    // 未受影响镜：状态、产物、批准位、提示词全部原样（绝不被牵连重算）。
    expect(shot2.status).toBe("done");
    expect(shot2.imageUrl).toBe("/api/generated/shot_2.png");
    expect(shot2.approved).toBe(true);
    expect(shot2.prompt).toBe("旧提示词2");
    // 剧本正文确实写回。
    expect(after.meta.scriptMarkdown).toBe(NEW_SCRIPT);
  });

  it("剧本 / 角色 / 分镜提示词都带视觉圣经与已有角色卡，剧本标题统一且回包提示冲突", async () => {
    const original = vi.mocked(completeWorkshopLLM).getMockImplementation();
    try {
      const bible = `赛璐璐二分阴影。人物识别色固定：炼=白底蓝纹道服+旧护具+第四圈胶布；九条=深蓝道服+三道旧磨痕。场景：道场。时段：黄昏。禁止：照片写实、赛博霓虹。`;
      const { sessionId: id } = await orchestrator.createSession({
        idea: "道场对决",
        title: "炼与九条",
      });
      await orchestrator.setIdea(id, "道场对决");
      await orchestrator.setMeta(id, { visualBible: bible, negativeExtra: "文字水印" });
      await orchestrator.setCharacters(id, [
        {
          id: "char_lian",
          name: "炼",
          rev: 0,
          ageGender: "男，18 岁",
          appearance: "黑色短发",
          costume: "白底蓝纹道服+旧护具",
          personality: "倔强",
          temperament: "沉静",
          styleTags: [],
          positivePrompt: "",
          negativePrompt: "",
          params: {},
        },
      ]);
      const sent: Array<Array<LLMMessage>> = [];
      vi.mocked(completeWorkshopLLM).mockImplementation((_cfg, messages) => {
        sent.push(messages);
        const sys = typeof messages[0]?.content === "string" ? messages[0].content : "";
        const user = typeof messages[1]?.content === "string" ? messages[1].content : "";
        if (sys.includes("编剧")) {
          return Promise.resolve(
            `# 漫剧剧本：《雨刃》\n## 场景1 · 道场（黄昏）\nΔ 炼（白衣剑士）单膝跪地。\nΔ 九条（黑衣剑士）立于对面。`,
          );
        }
        if (sys.includes("剧本分析师")) {
          return Promise.resolve(
            JSON.stringify([
              {
                name: "九条",
                ageGender: "男，20 岁",
                appearance: "黑色长发",
                costume: "深蓝道服+三道旧磨痕",
                personality: "冷静",
                temperament: "克制",
                styleTags: [],
              },
            ]),
          );
        }
        if (sys.includes("分镜师")) {
          return Promise.resolve(
            JSON.stringify([
              {
                sceneHeading: "场景1 · 道场（黄昏）",
                shotType: "medium",
                description: "九条（深蓝道服）回头看向炼",
                descriptionEn: "Jiu Tiao in deep blue uniform turns toward Lian",
                characterNames: ["九条"],
                dialogue: "",
                durationSec: 3,
              },
            ]),
          );
        }
        return Promise.resolve(user ? "" : "");
      });

      const generated = await orchestrator.generateScript(id);
      expect(generated.script.startsWith("# 炼与九条\n")).toBe(true);
      expect(generated.script).not.toContain("雨刃");
      expect(generated.visualBibleConflicts).toEqual(
        expect.arrayContaining([expect.stringContaining("九条")]),
      );
      expect(generated.visualBibleConflicts.join("")).toContain("黑衣剑士");
      const scriptMessages = sent.find((messages) => contentText(messages[0]).includes("编剧"));
      expect(contentText(scriptMessages?.[0])).toContain("不得另起标题");
      expect(contentText(scriptMessages?.[1])).toContain("会话标题：炼与九条");
      expect(contentText(scriptMessages?.[1])).toContain("炼=白底蓝纹道服");
      expect(contentText(scriptMessages?.[1])).toContain("已有角色卡");
      expect(contentText(scriptMessages?.[1])).toContain("黑色短发");

      const extracted = await orchestrator.extractCharacters(id, true);
      expect(extracted.visualBibleConflicts).toEqual([]);
      const characterMessages = sent.find((messages) =>
        contentText(messages[0]).includes("剧本分析师"),
      );
      for (const message of characterMessages ?? []) {
        expect(contentText(message)).toContain("九条=深蓝道服+三道旧磨痕");
        expect(contentText(message)).toContain("已有角色卡");
        expect(contentText(message)).toContain("以圣经为准");
      }

      const board = await orchestrator.buildStoryboard(id);
      expect(board.visualBibleConflicts).toEqual([]);
      const storyboardMessages = sent.find((messages) =>
        contentText(messages[0]).includes("分镜师"),
      );
      for (const message of storyboardMessages ?? []) {
        expect(contentText(message)).toContain("九条=深蓝道服+三道旧磨痕");
        expect(contentText(message)).toContain("已有角色卡");
        expect(contentText(message)).toContain("以圣经为准");
      }

      const after = await orchestrator.getSession(id);
      const lian = after?.characters.find((character) => character.name === "炼");
      const jiu = after?.characters.find((character) => character.name === "九条");
      expect(lian?.positivePrompt).toContain("炼=白底蓝纹道服+旧护具+第四圈胶布");
      expect(jiu?.positivePrompt).toContain("九条=深蓝道服+三道旧磨痕");
      expect(after?.shots[0]?.prompt).toContain("九条=深蓝道服+三道旧磨痕");
      expect(after?.shots[0]?.prompt).toContain("赛璐璐二分阴影");
    } finally {
      vi.mocked(completeWorkshopLLM).mockImplementation(original ?? (() => Promise.resolve("")));
    }
  });

  it("apply：纯标点 / 空白改动 → 零镜被标 stale（不牵连，正文照常更新）", async () => {
    const { sessionId: id } = await orchestrator.createSession({ idea: "impact-none-6263" });
    await seedTwoScenesTwoShots(id);
    const punctuationOnly = NEW_SCRIPT.replace("你是谁", "你是谁。").replace(
      "冲上天台",
      "冲上天台 ",
    );
    // 场景2 逐字不变；场景1 相对 OLD 仍是实质改动，这里改用「相对当前(OLD)只动标点」的脚本。
    const typoOnly = OLD_SCRIPT.replace("爬上天台", "爬上天台。");

    const impact = await orchestrator.applyScriptImpact(id, typoOnly);
    expect(impact.tier).toBe("none");
    expect(impact.replanShotIds).toEqual([]);
    expect(impact.reimageShotIds).toEqual([]);
    const after = store.get(id)!;
    expect(after.shots.every((s) => s.status === "done")).toBe(true);
    expect(punctuationOnly).toBeTruthy();
  });
});
