/**
 * `script-impact.ts` —— 剧本改动 → 受影响镜头的选择性影响面分析（ISSUE #6263）。
 *
 * 北极星「成片 > 一致性 > 单张惊艳度」，而迭代是日常：改一句台词不该把整集所有镜头
 * 重新规划 / 重新生图 / 重新生视频。`orchestrator.buildStoryboard(force=true)` 现状是
 * **全量重拆**（`buildExtractShotsMessages` 吃整篇 scriptMarkdown），改一个字也重出整张
 * 镜头表、覆盖已定稿的镜。本模块把「改了哪里 → 哪些镜受影响」算成一份可判的结论，
 * 供选择性重规划 / 选择性重生成消费。
 *
 * 竞品参照：FrameWork 的 `ChangeDetectionAgent`（diff % + 语义显著性 → 决定重生成范围）。
 * 本仓按自己的 Scene/Shot/Character 模型分四档（对齐 issue 期望）：
 *   · none        —— 仅空白 / 标点 / 错别字级差异（归一后相等）⇒ 不动任何镜。
 *   · character   —— 某角色外观 / 服装变了 ⇒ 该角色出场镜**只需重出图**，分镜结构不动。
 *   · scene       —— 某场景正文 / 标题 / 地点 / 时间 / 台词实质变了 ⇒ 关联该场景的镜**重规划**。
 *   · structural  —— 增删场景 / 改类型基调 ⇒ 全量重规划（保守兜底，这一档保持现状）。
 *
 * 纯函数口径（规范 17 §17 第①层）：只吃数据、吐结论，不碰 IO / DB / 时钟 / LLM。
 * 「显著性」阈值宁可保守多判几镜受影响（多花一次生成），不可漏判（漏了是一致性破绽）。
 */

import { matchSceneByHeading } from "./script-parse";
import type { Character, Scene, Shot } from "./types";

export type ScriptImpactTier = "character" | "none" | "scene" | "structural";

export type ScriptImpactInput = {
  /** 类型 / 基调 / logline 等元信息是否变化（变了 ⇒ 结构性，全量重规划）。 */
  metaChanged?: boolean;
  newCharacters: Array<Character>;
  newScenes: Array<Scene>;
  oldCharacters: Array<Character>;
  oldScenes: Array<Scene>;
  /** 当前镜头表（每个镜带 sceneId 与 characterIds，用于把「变了什么」映射到「哪些镜」）。 */
  shots: Array<Shot>;
};

export type ScriptImpact = {
  /** 外观 / 服装变了的角色 id（供界面点名「哪个角色换了样子」）。 */
  changedCharacterIds: Array<string>;
  /** 变了实质内容的场景标题（供界面 / 日志说清「改了哪里」）。 */
  changedSceneHeadings: Array<string>;
  /** 只需重出图（角色外观变、分镜结构不动）的镜 id。 */
  reimageShotIds: Array<string>;
  /** 需重规划（所在场景实质变 / 新增场景）的镜 id。 */
  replanShotIds: Array<string>;
  /** 整体结论档：界面据此决定「仅重规划这些 / 全量重规划 / 无需重规划」。 */
  tier: ScriptImpactTier;
  /** 完全不受影响的镜 id（含已定稿且未受影响者）。 */
  untouchedShotIds: Array<string>;
};

/**
 * 归一化剧本正文：去空白、去标点与符号、转小写。
 * 用途是把「错别字 / 标点 / 排版」级差异压成相等 —— 只有真词变了才算实质改动。
 * 不做语义等价（那要 LLM，本层不碰）；判的是「字面实质有没有变」。
 */
function normalizeScriptText(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/\s+/g, "")
    .replaceAll(/[\p{P}\p{S}]/gu, "");
}

/** 一场景的实质内容指纹：标题 + 地点 + 时间 + 动作 + 台词，全部归一后拼接。 */
function sceneFingerprint(scene: Scene): string {
  return [scene.heading, scene.location, scene.time, scene.action, scene.dialogue]
    .map(normalizeScriptText)
    .join("|");
}

/** 一角色的外观锚点指纹：外貌 + 服装（性格 / 声音不进生图，不算外观变化）。 */
function appearanceFingerprint(character: Character): string {
  return [character.appearance, character.costume].map(normalizeScriptText).join("|");
}

/**
 * 找出「实质变了的旧场景」：对每个旧场景按标题匹配到新场景，匹配不到（被删 / 改名到认不出）
 * 或内容指纹变了，都算变了。返回变了场景的**旧 id**（镜头挂在旧 sceneId 上）。
 */
function changedSceneIds(
  oldScenes: Array<Scene>,
  newScenes: Array<Scene>,
): { headings: Array<string>; ids: Array<string> } {
  const ids: Array<string> = [];
  const headings: Array<string> = [];
  for (const oldScene of oldScenes) {
    const matched = matchSceneByHeading(oldScene.heading, newScenes);
    if (matched === undefined || sceneFingerprint(oldScene) !== sceneFingerprint(matched)) {
      ids.push(oldScene.id);
      headings.push(oldScene.heading);
    }
  }
  return { headings, ids };
}

/** 找出「外观 / 服装变了的角色 id」：按 id 对齐新旧角色，指纹不同即变（新增角色也算外观变）。 */
function changedCharacterIds(
  oldCharacters: Array<Character>,
  newCharacters: Array<Character>,
): Array<string> {
  const oldById = new Map(oldCharacters.map((c) => [c.id, c]));
  const changed: Array<string> = [];
  for (const next of newCharacters) {
    const prev = oldById.get(next.id);
    if (prev === undefined || appearanceFingerprint(prev) !== appearanceFingerprint(next)) {
      changed.push(next.id);
    }
  }
  return changed;
}

/**
 * 剧本改动的影响面分析（纯函数）。
 *
 * 分档判定顺序即保守顺序：先看结构（增删场景 / 元信息变）→ 再看场景实质 → 再看角色外观 →
 * 都没有才落 none。镜头归类：结构档下全部镜一律重规划；否则所在场景实质变 → 重规划，
 * 否则出场角色外观变 → 只重出图，否则不动。
 */
export function analyzeScriptImpact(input: ScriptImpactInput): ScriptImpact {
  const { metaChanged = false, newCharacters, newScenes, oldCharacters, oldScenes, shots } = input;

  const changedScenes = changedSceneIds(oldScenes, newScenes);
  const changedChars = changedCharacterIds(oldCharacters, newCharacters);

  // 结构档：场景数变了（增删），或某旧场景在 newScenes 里彻底认不出（改名到断链），或元信息变。
  const sceneCountChanged = newScenes.length !== oldScenes.length;
  const structural = metaChanged || sceneCountChanged;

  const changedSceneIdSet = new Set(changedScenes.ids);
  const changedCharIdSet = new Set(changedChars);

  const replanShotIds: Array<string> = [];
  const reimageShotIds: Array<string> = [];
  const untouchedShotIds: Array<string> = [];

  for (const shot of shots) {
    if (structural) {
      replanShotIds.push(shot.id);
      continue;
    }
    const sceneChanged = shot.sceneId !== "" && changedSceneIdSet.has(shot.sceneId);
    const charChanged = shot.characterIds.some((id) => changedCharIdSet.has(id));
    if (sceneChanged) {
      replanShotIds.push(shot.id);
    } else if (charChanged) {
      reimageShotIds.push(shot.id);
    } else {
      untouchedShotIds.push(shot.id);
    }
  }

  // 整体档：结构 > 场景 > 角色 > 无。scene 档即便只有一镜受影响也算 scene。
  let tier: ScriptImpactTier = structural ? "structural" : "none";
  if (!structural && replanShotIds.length > 0) {
    tier = "scene";
  } else if (!structural && tier === "none" && reimageShotIds.length > 0) {
    tier = "character";
  }

  return {
    changedSceneHeadings: changedScenes.headings,
    changedCharacterIds: changedChars,
    reimageShotIds,
    replanShotIds,
    tier,
    untouchedShotIds,
  };
}
