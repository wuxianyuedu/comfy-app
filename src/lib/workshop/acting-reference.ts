/**
 * 角色表演参考的纯判据（ISSUE #5296）：把「定妆照 → 会动会说话的角色参照」这一步的
 * 提示词形状与产出条件收在一处。仅拼字符串与判条件，不碰 IO/DB/时钟。
 * 借鉴 Higgsfield 角色视频元素：身份靠定妆照，表演靠短参照，不让一张图同时承担两者。
 */
import { asRecord } from "~/lib/is-record";
import { compileCharacterModelPrompt } from "./prompt-compiler";
import type { Character } from "./types";

/** 表演参考的固定约束：不运镜、不换装、中性背景，只展示身份与克制的表演变化。 */
export const ACTING_CONSTRAINTS = [
  "preserve exact face, hair, eyes, build and outfit",
  "subtle head turn, blink, quiet breath and restrained jaw movement",
  "clear three-quarter face view, face clearly readable",
  "neutral studio background, stable light, no camera orbit",
  "no outfit changes, no music, no on-screen text",
];

/** 生成表演参考用的提示词：角色身份/气质描述 + 固定表演约束。 */
export function performancePromptOf(character: Character): string {
  const identity = compileCharacterModelPrompt({ character, dialect: "video" });
  return [identity, ...ACTING_CONSTRAINTS].filter((part) => part !== "").join(", ");
}

/** 已有表演参考视频但缺代表帧（旧数据 / 抽帧失败的修复条件）。 */
export function needsPerformanceFrame(character: {
  performanceFrameUrl?: unknown;
  performanceUrl?: unknown;
}): boolean {
  const video = character.performanceUrl;
  const frame = character.performanceFrameUrl;
  return typeof video === "string" && video !== "" && !(typeof frame === "string" && frame !== "");
}

/** 有定妆照、还没有表演参考的角色才需要生成；脏值当没有。 */
export function needsPerformance(character: {
  performanceUrl?: unknown;
  portraitUrl?: unknown;
}): boolean {
  const portrait = character.portraitUrl;
  const performance = character.performanceUrl;
  return (
    typeof portrait === "string" &&
    portrait !== "" &&
    !(typeof performance === "string" && performance !== "")
  );
}

/**
 * 按角色 id 收某个资产字段的地址（去重、只认字符串；外来 characters 逐字段收窄）。
 * 表演参考 / 三视图 / 定妆照共用这一条收窄规则，字段不同、口径一致。
 */
function refsOfField(
  characters: unknown,
  characterIds: ReadonlyArray<string> | undefined,
  field: "performanceFrameUrl" | "performanceUrl" | "threeViewUrl" | "portraitUrl",
): Array<string> {
  if (!Array.isArray(characters) || !Array.isArray(characterIds)) {
    return [];
  }
  const urls = new Set<string>();
  const out: Array<string> = [];
  for (const id of characterIds) {
    for (const item of characters) {
      const rec = asRecord(item);
      if (rec === null || rec["id"] !== id) {
        continue;
      }
      const url = rec[field];
      if (typeof url === "string" && url !== "" && !urls.has(url)) {
        urls.add(url);
        out.push(url);
      }
    }
  }
  return out;
}

/** 按角色 id 收本镜可用的表演参考视频地址（视频生成阶段用整段）。 */
export function performanceRefsOf(
  characters: unknown,
  characterIds?: ReadonlyArray<string>,
): Array<string> {
  return refsOfField(characters, characterIds, "performanceUrl");
}

/** 按角色 id 收本镜可用的表演参考代表帧地址（图生图阶段用，绝不返回视频地址）。 */
export function performanceFrameRefsOf(
  characters: unknown,
  characterIds?: ReadonlyArray<string>,
): Array<string> {
  return refsOfField(characters, characterIds, "performanceFrameUrl");
}

/** 按角色 id 收本镜可用的定妆照地址（角色一致性身份锚点）：按角色卡出场顺序去重。 */
export function portraitRefsOf(
  characters: unknown,
  characterIds?: ReadonlyArray<string>,
): Array<string> {
  return refsOfField(characters, characterIds, "portraitUrl");
}

/* ── 角色三视图（ISSUE #6264）：正/侧/背角度锚点，比单张正面定妆照更能扛大角度变化 ── */

/** 三视图的固定约束：一张图里排正/侧/背全身，比例与设计细节跨视图一致。 */
export const THREE_VIEW_CONSTRAINTS = [
  "character turnaround sheet",
  "front view, side view and back view arranged in one image",
  "identical proportions, hairstyle, outfit and colors across all three views",
  "neutral studio background, even lighting, full body visible",
  "no text, labels or annotations",
];

/** 生成三视图用的提示词：角色身份描述 + 三视图约束。 */
export function threeViewPromptOf(character: Character): string {
  const identity = compileCharacterModelPrompt({ character, dialect: "natural" });
  return [identity, ...THREE_VIEW_CONSTRAINTS].filter((part) => part !== "").join(", ");
}

/** 有定妆照、还没有三视图的角色才需要生成；脏值当没有（口径同 needsPerformance）。 */
export function needsThreeView(character: {
  portraitUrl?: unknown;
  threeViewUrl?: unknown;
}): boolean {
  const portrait = character.portraitUrl;
  const threeView = character.threeViewUrl;
  return (
    typeof portrait === "string" &&
    portrait !== "" &&
    !(typeof threeView === "string" && threeView !== "")
  );
}

/** 按角色 id 收本镜可用的三视图地址。 */
export function threeViewRefsOf(
  characters: unknown,
  characterIds?: ReadonlyArray<string>,
): Array<string> {
  return refsOfField(characters, characterIds, "threeViewUrl");
}
