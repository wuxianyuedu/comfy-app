/**
 * `script-impact.test.ts` —— 剧本改动影响面分析的判据（ISSUE #6263）。
 *
 * 判的是「改了哪里 → 哪些镜受影响 → 该重规划还是只重出图还是不动」。
 * 四档各钉一条正向 + 边界：
 *   · none：错别字 / 标点 / 空白级差异 → 零镜受影响（用例断言 replan/reimage 都空）。
 *   · character：角色外观 / 服装变 → 出场镜只进 reimage，不进 replan。
 *   · scene：某场景正文实质变 → 关联镜进 replan，其余镜不动。
 *   · structural：增删场景 / 元信息变 → 全部镜进 replan。
 * 另钉「已定稿且未受影响的镜绝不被动」这条不牵连口径。
 */

import { describe, expect, it } from "vitest";

import type { Character, Scene, Shot } from "./types";
import { analyzeScriptImpact } from "./script-impact";

function makeCharacter(overrides: Partial<Character> = {}): Character {
  return {
    id: "char_1",
    name: "小满",
    ageGender: "",
    appearance: "短黑发",
    costume: "红色风衣",
    personality: "",
    temperament: "",
    styleTags: [],
    positivePrompt: "",
    negativePrompt: "",
    params: {},
    ...overrides,
  };
}

function makeScene(overrides: Partial<Scene> = {}): Scene {
  return {
    id: "scene_1",
    heading: "1-1 天台(黄昏)",
    location: "天台",
    time: "黄昏",
    action: "小满爬上天台",
    dialogue: "你是谁?",
    shotCount: 2,
    ...overrides,
  };
}

function makeShot(overrides: Partial<Shot> = {}): Shot {
  return {
    id: "shot_1",
    index: 1,
    sceneId: "scene_1",
    sceneHeading: "1-1 天台(黄昏)",
    shotType: "medium",
    description: "小满上天台",
    characterIds: ["char_1"],
    prompt: "",
    negativePrompt: "",
    params: {},
    status: "idle",
    ...overrides,
  };
}

describe("analyzeScriptImpact — 剧本改动 → 受影响镜头", () => {
  it("无改动：新旧一致 ⇒ tier=none，三桶里只有 untouched", () => {
    const scenes = [makeScene()];
    const chars = [makeCharacter()];
    const shots = [makeShot()];
    const r = analyzeScriptImpact({
      newCharacters: chars,
      newScenes: scenes,
      oldCharacters: chars,
      oldScenes: scenes,
      shots,
    });
    expect(r.tier).toBe("none");
    expect(r.replanShotIds).toEqual([]);
    expect(r.reimageShotIds).toEqual([]);
    expect(r.untouchedShotIds).toEqual(["shot_1"]);
  });

  it("none 档：台词只改标点 / 空白（归一后相等）⇒ 不算实质改动，零镜受影响", () => {
    const oldScenes = [makeScene({ dialogue: "你是谁？" })];
    const newScenes = [makeScene({ dialogue: "  你是谁  " })];
    const chars = [makeCharacter()];
    const r = analyzeScriptImpact({
      newCharacters: chars,
      newScenes,
      oldCharacters: chars,
      oldScenes,
      shots: [makeShot()],
    });
    // 「？」与空白被归一化剥掉，正文实质没变。
    expect(r.tier).toBe("none");
    expect(r.replanShotIds).toEqual([]);
    expect(r.untouchedShotIds).toEqual(["shot_1"]);
  });

  it("scene 档：某场景正文实质变了 ⇒ 关联该场景的镜进 replan，其余场景的镜不动", () => {
    const chars = [makeCharacter()];
    const oldScenes = [
      makeScene({ id: "scene_1" }),
      makeScene({ id: "scene_2", heading: "1-2 出租屋(夜晚)" }),
    ];
    const newScenes = [
      makeScene({ id: "scene_1b", heading: "1-1 天台(黄昏)", action: "小满冲上天台，情绪激动" }),
      makeScene({ id: "scene_2", heading: "1-2 出租屋(夜晚)" }),
    ];
    const shots = [
      makeShot({ id: "shot_a", sceneId: "scene_1" }),
      makeShot({ id: "shot_b", sceneId: "scene_2" }),
    ];
    const r = analyzeScriptImpact({
      newCharacters: chars,
      newScenes,
      oldCharacters: chars,
      oldScenes,
      shots,
    });
    expect(r.tier).toBe("scene");
    expect(r.replanShotIds).toEqual(["shot_a"]);
    expect(r.untouchedShotIds).toEqual(["shot_b"]);
    expect(r.changedSceneHeadings).toContain("1-1 天台(黄昏)");
  });

  it("character 档：角色外观 / 服装变了 ⇒ 出场镜只进 reimage，不进 replan（分镜结构不动）", () => {
    const scenes = [makeScene()];
    const oldChars = [makeCharacter({ id: "char_1", costume: "红色风衣" })];
    const newChars = [makeCharacter({ id: "char_1", costume: "蓝色雨衣" })];
    const shots = [makeShot({ id: "shot_a", characterIds: ["char_1"] })];
    const r = analyzeScriptImpact({
      newCharacters: newChars,
      newScenes: scenes,
      oldCharacters: oldChars,
      oldScenes: scenes,
      shots,
    });
    expect(r.tier).toBe("character");
    expect(r.reimageShotIds).toEqual(["shot_a"]);
    expect(r.replanShotIds).toEqual([]);
    expect(r.changedCharacterIds).toEqual(["char_1"]);
  });

  it("character 档：只改性格 / 声音（不进生图）⇒ 不算外观变化", () => {
    const scenes = [makeScene()];
    const oldChars = [makeCharacter({ id: "char_1", personality: "内向" })];
    const newChars = [makeCharacter({ id: "char_1", personality: "外向" })];
    const r = analyzeScriptImpact({
      newCharacters: newChars,
      newScenes: scenes,
      oldCharacters: oldChars,
      oldScenes: scenes,
      shots: [makeShot({ characterIds: ["char_1"] })],
    });
    expect(r.tier).toBe("none");
    expect(r.reimageShotIds).toEqual([]);
  });

  it("structural 档：场景数变了（新增一个场景）⇒ 全部镜进 replan", () => {
    const chars = [makeCharacter()];
    const oldScenes = [makeScene({ id: "scene_1" })];
    const newScenes = [
      makeScene({ id: "scene_1" }),
      makeScene({ id: "scene_2", heading: "1-2 新场景(白天)" }),
    ];
    const shots = [makeShot({ id: "shot_a", sceneId: "scene_1" })];
    const r = analyzeScriptImpact({
      newCharacters: chars,
      newScenes,
      oldCharacters: chars,
      oldScenes,
      shots,
    });
    expect(r.tier).toBe("structural");
    expect(r.replanShotIds).toEqual(["shot_a"]);
  });

  it("structural 档：metaChanged（类型 / 基调变）⇒ 全部镜进 replan，即便场景正文没动", () => {
    const scenes = [makeScene()];
    const chars = [makeCharacter()];
    const r = analyzeScriptImpact({
      metaChanged: true,
      newCharacters: chars,
      newScenes: scenes,
      oldCharacters: chars,
      oldScenes: scenes,
      shots: [makeShot({ id: "shot_a" }), makeShot({ id: "shot_b", sceneId: "scene_x" })],
    });
    expect(r.tier).toBe("structural");
    expect(r.replanShotIds).toEqual(["shot_a", "shot_b"]);
    expect(r.untouchedShotIds).toEqual([]);
  });

  it("不牵连口径：已定稿且未受影响的镜绝不进 replan / reimage（scene 档局部改动）", () => {
    const chars = [makeCharacter()];
    const oldScenes = [
      makeScene({ id: "scene_1" }),
      makeScene({ id: "scene_2", heading: "1-2 出租屋(夜晚)" }),
    ];
    const newScenes = [
      makeScene({ id: "scene_1", action: "小满慢慢走上天台" }),
      makeScene({ id: "scene_2", heading: "1-2 出租屋(夜晚)" }),
    ];
    const shots = [
      makeShot({ id: "shot_a", sceneId: "scene_1" }),
      // 已定稿、在没变的场景里、出场角色也没变 → 必须 untouched。
      makeShot({
        id: "shot_b",
        sceneId: "scene_2",
        approved: true,
        imageUrl: "/api/generated/shot_b.png",
      }),
    ];
    const r = analyzeScriptImpact({
      newCharacters: chars,
      newScenes,
      oldCharacters: chars,
      oldScenes,
      shots,
    });
    expect(r.replanShotIds).toEqual(["shot_a"]);
    expect(r.untouchedShotIds).toEqual(["shot_b"]);
    expect(r.reimageShotIds).toEqual([]);
  });

  it("scene 与 character 同时变 ⇒ 该镜优先 replan（结构级压过外观级），tier=scene", () => {
    const oldScenes = [makeScene({ id: "scene_1" })];
    const newScenes = [makeScene({ id: "scene_1", dialogue: "我们谈谈未来。" })];
    const oldChars = [makeCharacter({ id: "char_1", appearance: "短黑发" })];
    const newChars = [makeCharacter({ id: "char_1", appearance: "长卷发" })];
    const shots = [makeShot({ id: "shot_a", sceneId: "scene_1", characterIds: ["char_1"] })];
    const r = analyzeScriptImpact({
      newCharacters: newChars,
      newScenes,
      oldCharacters: oldChars,
      oldScenes,
      shots,
    });
    expect(r.tier).toBe("scene");
    expect(r.replanShotIds).toEqual(["shot_a"]);
    expect(r.reimageShotIds).toEqual([]);
  });

  it("无 sceneId 的镜（手加 / 匹配不到场景）：场景改动不误伤它，角色改动仍能命中", () => {
    const oldScenes = [makeScene({ id: "scene_1" })];
    const newScenes = [makeScene({ id: "scene_1", action: "改了动作" })];
    const oldChars = [makeCharacter({ id: "char_1", costume: "红" })];
    const newChars = [makeCharacter({ id: "char_1", costume: "蓝" })];
    const shots = [makeShot({ id: "shot_free", sceneId: "", characterIds: ["char_1"] })];
    const r = analyzeScriptImpact({
      newCharacters: newChars,
      newScenes,
      oldCharacters: oldChars,
      oldScenes,
      shots,
    });
    // sceneId 为空 → 不因场景改动进 replan；但 char 外观变 → 进 reimage。
    expect(r.replanShotIds).toEqual([]);
    expect(r.reimageShotIds).toEqual(["shot_free"]);
  });
});
