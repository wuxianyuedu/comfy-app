/**
 * 分镜连续性收口（纯函数）：为每镜补齐跨镜五锚并写入尾帧接力来源。
 *
 * 口径：同一场景内相邻镜逐字继承上一镜五锚（模型改字也以首镜为准）；
 * 场景切换时才采用模型给出的新五锚，缺键由场景标题 / 光线 / 角色服装补齐，
 * 保证机器面拆出的每个镜头都带齐五锚。尾帧接力只在同一场景内、同角色且
 * 前镜到本镜是硬切时自动串上一镜（首镜 / 转场边界 / relay=off 留空）。
 */
import { CONTINUITY_ANCHORS, normalizeAnchors, type ShotAnchors } from "./segments";

export type StoryboardContinuityCharacter = {
  costume?: string;
  id?: unknown;
  name?: unknown;
};

export const RELAY_MODES = ["auto", "off"] as const;
export type RelayMode = (typeof RELAY_MODES)[number];

export type StoryboardContinuityShot = {
  anchors?: unknown;
  characterIds?: ReadonlyArray<string>;
  id: string;
  promptHints?: { light?: string };
  sceneHeading?: string;
  sceneId?: string;
  transition?: unknown;
};

export type StoryboardContinuityOptions = {
  characters?: ReadonlyArray<StoryboardContinuityCharacter>;
  relay?: RelayMode;
};

export type StoryboardContinuityPatch = {
  anchors: ShotAnchors;
  continuityFromShotId?: string;
};

const TIME_OF_DAY_RE =
  /(?<time>清晨|早晨|早上|上午|中午|正午|午后|下午|黄昏|傍晚|晚上|夜晚|夜里|深夜|午夜|凌晨|黎明|白天|月夜)/;

function timeOfDayOf(heading: string): string {
  return TIME_OF_DAY_RE.exec(heading)?.groups?.["time"] ?? "按剧本时段";
}

function wardrobeOf(
  shot: StoryboardContinuityShot,
  characters: ReadonlyArray<StoryboardContinuityCharacter>,
): string {
  const selected = new Set(shot.characterIds ?? []);
  const parts: Array<string> = [];
  for (const character of characters) {
    if (typeof character.id !== "string" || !selected.has(character.id)) {
      continue;
    }
    const name = typeof character.name === "string" ? character.name.trim() : "";
    const costume = typeof character.costume === "string" ? character.costume.trim() : "";
    if (name !== "" && costume !== "") {
      parts.push(`${name}：${costume}`);
    } else if (name !== "" || costume !== "") {
      parts.push(name || costume);
    }
  }
  return parts.length > 0 ? parts.join("；") : "按角色定稿服装";
}

function fallbackAnchors(
  shot: StoryboardContinuityShot,
  characters: ReadonlyArray<StoryboardContinuityCharacter>,
): ShotAnchors {
  const heading = typeof shot.sceneHeading === "string" ? shot.sceneHeading.trim() : "";
  const sceneLabel = heading === "" ? "未命名场景" : heading;
  const light = shot.promptHints?.light?.trim() ?? "";
  return {
    ambience: `${sceneLabel}环境音`,
    geography: sceneLabel,
    light: light === "" ? "自然主光" : light,
    timeOfDay: timeOfDayOf(heading),
    wardrobe: wardrobeOf(shot, characters),
  };
}

function completeAnchors(raw: unknown, fallback: ShotAnchors): ShotAnchors {
  const model = normalizeAnchors(raw);
  const result: ShotAnchors = {};
  for (const key of CONTINUITY_ANCHORS) {
    const value = model[key] ?? fallback[key];
    if (typeof value === "string" && value.trim() !== "") {
      result[key] = value;
    }
  }
  return result;
}

function characterKeyOf(shot: StoryboardContinuityShot): string {
  return JSON.stringify([...new Set(shot.characterIds ?? [])].sort());
}

function hasCutBoundary(shot: StoryboardContinuityShot): boolean {
  return (
    shot.transition === undefined ||
    shot.transition === null ||
    shot.transition === "" ||
    shot.transition === "cut"
  );
}

/** 逐镜补齐五锚并串联接力来源；返回新数组，不改输入镜头。 */
export function applyStoryboardContinuity<T extends StoryboardContinuityShot>(
  shots: ReadonlyArray<T>,
  options: StoryboardContinuityOptions = {},
): Array<T & StoryboardContinuityPatch> {
  const characters = options.characters ?? [];
  const relayEnabled = options.relay !== "off";
  const out: Array<T & StoryboardContinuityPatch> = [];
  let previousScene: string | null = null;
  let previousAnchors: ShotAnchors | null = null;
  let previousCharacters = "";
  let previousId = "";
  let previousHasCutBoundary = true;
  for (const shot of shots) {
    const heading = typeof shot.sceneHeading === "string" ? shot.sceneHeading.trim() : "";
    const sceneKey = heading === "" ? (shot.sceneId ?? "") : heading;
    const sameScene = previousScene !== null && sceneKey === previousScene;
    let anchors: ShotAnchors;
    if (sameScene && previousAnchors !== null) {
      anchors = { ...previousAnchors };
    } else {
      anchors = completeAnchors(shot.anchors, fallbackAnchors(shot, characters));
    }
    const patch: StoryboardContinuityPatch = { anchors };
    const sameCharacters = previousCharacters === characterKeyOf(shot);
    if (
      relayEnabled &&
      previousId !== "" &&
      sameScene &&
      sameCharacters &&
      previousHasCutBoundary
    ) {
      patch.continuityFromShotId = previousId;
    }
    out.push({ ...shot, ...patch });
    previousScene = sceneKey;
    previousAnchors = anchors;
    previousCharacters = characterKeyOf(shot);
    previousId = shot.id;
    previousHasCutBoundary = hasCutBoundary(shot);
  }
  return out;
}
