// ── 剧本 → 角色卡 / 分镜 的确定性解析 + 三通道(工具/本地/API)提取支持 ──
// #6444 拆件：角色侧住 script-parse-characters、场景/分镜侧住 script-parse-shots；
// 本文件留提取解析、合并与 matchSceneByHeading，并按原路径转出前两份的公开符号。
import { extractJsonArray } from "~/lib/llm/parse";
import type { Character, Scene, Shot, StyleRef } from "./types";
import { asStr } from "./script-parse-characters";
import type { ParsedCharacterDraft, ShotEntry } from "./script-parse-characters";
import { inspectExtractedCharacter, type CharacterCardIssue } from "./character-extract-prompt";
import {
  buildCharacterNegative,
  buildCharacterPrompt,
  buildShotNegative,
  buildShotPrompt,
  mergeParams,
  type PromptMeta,
} from "./prompt-builder";
import { workshopUid } from "./script-parser";
import { isRecord } from "~/lib/is-record";
import { normalizeAnchors } from "./segments";
import { parseStoryboardShots } from "./storyboard-prompt";

export { normalizeGeneratedScriptTitle } from "./script-parser";

export function parseExtractedCharactersWithIssues(text: string): {
  drafts: Array<ParsedCharacterDraft>;
  issues: Array<CharacterCardIssue>;
} {
  const arr = extractJsonArray(text);
  const out: Array<ParsedCharacterDraft> = [];
  const issues: Array<CharacterCardIssue> = [];
  for (const item of arr) {
    const inspected = inspectExtractedCharacter(item);
    if (inspected.character === null) {
      issues.push({ name: inspected.name || "(未命名)", issues: inspected.issues });
      continue;
    }
    out.push(inspected.character);
  }
  return { drafts: out, issues };
}

export function parseExtractedCharacters(text: string): Array<ParsedCharacterDraft> {
  return parseExtractedCharactersWithIssues(text).drafts;
}

/**
 * 解析「本地/API」通道(或分镜脚本 JSON 文件)返回的镜头数组。
 * 走统一分镜 schema;缺 sceneHeading 与 description 的条目跳过
 * (避免把角色卡等无关 JSON 误拆成空镜头)。
 */
export function parseExtractedShots(text: string): Array<ShotEntry> {
  return parseStoryboardShots(text)
    .filter((item) => item.sceneHeading !== "" || item.description !== "")
    .map((item) => ({
      anchors: item.anchors,
      sceneHeading: item.sceneHeading,
      shotType: item.shotType,
      ...(item.cameraAngle === undefined ? {} : { cameraAngle: item.cameraAngle }),
      cameraMove: item.cameraMove,
      ...(item.screenDirection === undefined ? {} : { screenDirection: item.screenDirection }),
      ...(item.axisSide === undefined ? {} : { axisSide: item.axisSide }),
      description: item.description,
      descriptionEn: item.descriptionEn,
      characterNames: item.characterNames.filter((name) => name.trim() !== ""),
      dialogue: item.dialogue,
      durationSec: item.durationSec,
      promptHints: item.promptHints,
      negativeHints: item.negativeHints,
    }));
}

// ─────────────────────────────────────────────────────────────
// 外部导入:角色卡 JSON(按既有 Character 字段归一化)
// ─────────────────────────────────────────────────────────────

/**
 * 导入角色卡 JSON:支持数组、单对象、{ "characters": [...] } 包装。
 * 缺 name 的条目跳过;全部无效时抛错。字段与既有 Character 结构对齐。
 */
export function parseImportedCharacterCards(raw: string): Array<ParsedCharacterDraft> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("文件不是有效的 JSON");
  }
  let items: Array<unknown>;
  if (Array.isArray(data)) {
    items = data;
  } else if (isRecord(data) && Array.isArray(data["characters"])) {
    items = data["characters"];
  } else if (isRecord(data)) {
    items = [data];
  } else {
    throw new Error("角色卡 JSON 结构无法识别");
  }
  const out: Array<ParsedCharacterDraft> = [];
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    const name = asStr(item["name"]).trim();
    if (!name) {
      continue;
    }
    const rawTags: unknown = item["styleTags"];
    const styleTags = Array.isArray(rawTags)
      ? rawTags.filter((t): t is string => typeof t === "string")
      : [];
    const skillSlug = asStr(item["skillSlug"]).trim();
    out.push({
      name,
      ageGender: asStr(item["ageGender"]),
      appearance: asStr(item["appearance"]),
      appearanceEn: asStr(item["appearanceEn"]),
      costume: asStr(item["costume"]),
      costumeEn: asStr(item["costumeEn"]),
      personality: asStr(item["personality"]),
      temperament: asStr(item["temperament"]),
      styleTags,
      skillSlug: skillSlug || undefined,
      params: isRecord(item["params"]) ? item["params"] : undefined,
    });
  }
  if (out.length === 0) {
    throw new Error("角色卡 JSON 中没有带 name 字段的有效角色");
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 提取结果 → 既有数据结构(不改变下游消费契约)
// ─────────────────────────────────────────────────────────────

/** 草稿并入角色列表:重名跳过;提示词按既有 buildCharacterPrompt 链路重算 */
export function mergeCharacterDrafts(
  existing: Array<Character>,
  drafts: Array<ParsedCharacterDraft>,
  styles: Array<StyleRef>,
  meta?: PromptMeta,
): { added: number; list: Array<Character>; skipped: number } {
  const seen = new Set(existing.map((c) => c.name.trim()).filter(Boolean));
  const list = [...existing];
  let added = 0;
  let skipped = 0;
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (!name) {
      continue;
    }
    if (seen.has(name)) {
      skipped += 1;
      continue;
    }
    seen.add(name);
    const character: Character = {
      id: workshopUid("char"),
      name,
      rev: 0,
      ageGender: draft.ageGender,
      appearance: draft.appearance,
      ...(draft.appearanceEn === undefined ? {} : { appearanceEn: draft.appearanceEn }),
      costume: draft.costume,
      ...(draft.costumeEn === undefined ? {} : { costumeEn: draft.costumeEn }),
      personality: draft.personality,
      temperament: draft.temperament,
      styleTags: [...draft.styleTags],
      skillSlug: draft.skillSlug,
      positivePrompt: "",
      negativePrompt: "",
      params: {},
    };
    const style = styles.find((st) => st.slug === character.skillSlug) ?? styles[0];
    character.positivePrompt = buildCharacterPrompt(character, style, meta);
    character.negativePrompt = buildCharacterNegative(character, style, meta);
    if (style?.defaultParams) {
      character.params = { ...style.defaultParams };
    }
    if (draft.params) {
      character.params = { ...character.params, ...draft.params };
    }
    list.push(character);
    added += 1;
  }
  return { list, added, skipped };
}

/** 按标题匹配既有场景:先精确匹配,再做双向包含匹配 */
export function matchSceneByHeading(heading: string, scenes: Array<Scene>): Scene | undefined {
  const h = heading.trim();
  if (!h) {
    return undefined;
  }
  return (
    scenes.find((sc) => sc.heading === h) ??
    scenes.find((sc) => sc.heading !== "" && (sc.heading.includes(h) || h.includes(sc.heading)))
  );
}

/**
 * 出场角色名 → 角色卡：按角色卡顺序取，名字去空白后精确匹配；空名与匹配不到的名字不进结果。
 *
 * 界面通道与自主 run 的分镜执行器共用这一处（自主链路此前把 characterIds 写死为空，
 * 生图侧按 id 取参考图 ⇒ 定妆照/三视图/表演参考恒为零）。
 */
export function matchedCharacters<T extends { id?: unknown; name?: unknown }>(
  names: ReadonlyArray<string>,
  characters: ReadonlyArray<T>,
): Array<T> {
  const wanted = new Set(names.map((n) => n.trim()).filter((n) => n !== ""));
  if (wanted.size === 0) {
    return [];
  }
  return characters.filter(
    (c) => typeof c.name === "string" && c.name !== "" && wanted.has(c.name),
  );
}

/** 条目 → Shot(复用既有 prompt 重算链路;场景按标题匹配,匹配不到则留空 sceneId) */
export function buildShotsFromEntries(
  entries: Array<ShotEntry>,
  startIndex: number,
  scenes: Array<Scene>,
  characters: Array<Character>,
  meta?: PromptMeta,
): Array<Shot> {
  const shots: Array<Shot> = [];
  entries.forEach((entry, i) => {
    const scene = matchSceneByHeading(entry.sceneHeading, scenes);
    const linked = matchedCharacters(entry.characterNames, characters);
    const heading = entry.sceneHeading.trim() || (scene?.heading ?? "") || "未命名场景";
    const anchors = normalizeAnchors(entry.anchors);
    const shot: Shot = {
      id: workshopUid("shot"),
      index: startIndex + i + 1,
      sceneId: scene?.id ?? "",
      sceneHeading: heading,
      shotType: entry.shotType,
      ...(entry.cameraAngle === undefined ? {} : { cameraAngle: entry.cameraAngle }),
      cameraMove: entry.cameraMove ?? "static",
      ...(entry.screenDirection === undefined ? {} : { screenDirection: entry.screenDirection }),
      ...(entry.axisSide === undefined ? {} : { axisSide: entry.axisSide }),
      description: entry.description,
      ...(entry.descriptionEn === undefined ? {} : { descriptionEn: entry.descriptionEn }),
      promptHints: entry.promptHints,
      negativeHints: entry.negativeHints,
      characterIds: linked.map((c) => c.id),
      ...(Object.keys(anchors).length > 0 ? { anchors } : {}),
      prompt: "",
      negativePrompt: "",
      params: {},
      status: "idle",
      dialogue: entry.dialogue || undefined,
      duration: entry.durationSec,
    };
    const prompt = buildShotPrompt(shot, scene, linked, undefined, meta);
    const negativePrompt = buildShotNegative(linked, undefined, meta);
    const params = mergeParams(undefined, undefined);
    shots.push({
      ...shot,
      prompt,
      negativePrompt,
      params: { ...shot.params, ...params },
    });
  });
  return shots;
}

/* #6444 拆件：同族两份原样再导出，`~/lib/workshop/script-parse` 的导入面零改动。 */
export * from "./script-parse-characters";
export * from "./script-parse-shots";
