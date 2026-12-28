// ── 剧本 → 场景行 / 分镜草稿 + LLM 提取通道（#6444 从 script-parse.ts 拆出）──
// 纯函数。依赖角色侧（script-parse-characters）的 asStr 与类型契约。
import type { LLMMessage } from "~/lib/llm/types";
import { extractLocationTime, matchSceneHeading } from "./script-scene-parse";
import { matchCharacterNames } from "./script-parse-characters";
import {
  buildStoryboardScriptMessages,
  buildStoryboardSystemPrompt,
  DEFAULT_SHOT_DURATION_SEC,
  type StoryboardPromptOptions,
} from "./storyboard-prompt";
import type { ParsedShotDraft, ShotEntry } from "./script-parse-characters";

/* 场景标题识别与切块已收口到 `script-scene-parse`，这里按原路径转出。 */
export { matchSceneHeading, type SceneHeadingInfo } from "./script-scene-parse";

const ACTION_LINE_RE = /^\*{0,2}[Δ△▲]\s*(?<action>.+?)\*{0,2}$/;
/** 台词行:「V1 小满:台词」「V12:旁白」——V 后必须跟数字,避免误伤英文单词 */
const DIALOGUE_LINE_RE = /^\*{0,2}[Vv]\s*(?:\d{1,3})\s*[:：.]?\s*(?<dialogText>.+?)\*{0,2}$/;

/**
 * 从剧本 markdown 拆分镜头草稿:
 *  - 场景标题行开启一个场景块;块内每条 Δ/△/▲ 动作行 → 一镜;
 *  - Vx 台词行归属最近的一条 Δ(无 Δ 时归入块首镜);场景标题行前无内容。
 *  - 全文无场景标题但存在 Δ/V 行时,整篇视为一个「未命名场景」块(便于导入纯镜头清单)。
 *  - 只有标题没有 Δ/V 的块跳过;完全没有可解析内容时返回 []。
 */

export function parseShotDrafts(
  markdown: string,
  knownCharacterNames: Array<string> = [],
): Array<ParsedShotDraft> {
  type Block = {
    heading: string;
    items: Array<{ description: string; dialogue: Array<string> }>;
    leadingDialogue: Array<string>;
    location: string;
    time: string;
  };
  const blocks: Array<Block> = [];
  let cur: Block | null = null;

  const lines = markdown.split(/\r?\n/);
  const hasHeading = lines.some((line) => matchSceneHeading(line) !== null);
  if (!hasHeading) {
    cur = {
      heading: "未命名场景",
      location: "",
      time: "",
      items: [],
      leadingDialogue: [],
    };
    blocks.push(cur);
  }

  for (const line of lines) {
    const s = line.trim();
    const h = matchSceneHeading(s);
    if (h) {
      const lt = extractLocationTime(h.marker, h.tail);
      cur = {
        heading: h.heading,
        location: lt.location,
        time: lt.time,
        items: [],
        leadingDialogue: [],
      };
      blocks.push(cur);
      continue;
    }
    if (!cur) {
      continue;
    }
    const am = ACTION_LINE_RE.exec(s);
    if (am) {
      cur.items.push({ description: (am.groups?.action ?? "").trim(), dialogue: [] });
      continue;
    }
    const dm = DIALOGUE_LINE_RE.exec(s);
    if (dm) {
      const text = (dm.groups?.dialogText ?? "").trim();
      if (!text) {
        continue;
      }
      const last = cur.items.at(-1);
      if (last) {
        last.dialogue.push(text);
      } else {
        cur.leadingDialogue.push(text);
      }
    }
  }

  const drafts: Array<ParsedShotDraft> = [];
  for (const b of blocks) {
    if (b.items.length === 0 && b.leadingDialogue.length === 0) {
      continue;
    }
    const items = b.items.length > 0 ? b.items : [{ description: "", dialogue: b.leadingDialogue }];
    items.forEach((item, i) => {
      const own = i === 0 ? [...b.leadingDialogue, ...item.dialogue] : item.dialogue;
      const dialogue = own.join("\n");
      drafts.push({
        sceneHeading: b.heading,
        location: b.location,
        time: b.time,
        description: item.description,
        dialogue,
        characterNames: matchCharacterNames(
          `${item.description}\n${dialogue}`,
          knownCharacterNames,
        ),
        firstInScene: i === 0,
      });
    });
  }
  return drafts;
}

/** 工具解析草稿 → 写入用条目(场景首镜默认远景,其余中景,与既有模板拆分一致) */
export function draftToShotEntry(draft: ParsedShotDraft): ShotEntry {
  return {
    sceneHeading: draft.sceneHeading,
    shotType: draft.firstInScene ? "wide" : "medium",
    cameraMove: "static",
    description: draft.description,
    characterNames: draft.characterNames,
    dialogue: draft.dialogue,
    durationSec: DEFAULT_SHOT_DURATION_SEC,
    promptHints: { light: "", exposure: "", texture: "" },
    negativeHints: [],
  };
}

// ─────────────────────────────────────────────────────────────
// ②③ 本地模型 / 配置API 通道:prompt 构建 + JSON 回复解析
// 角色提取提示词与 schema 的单一出处在 `character-extract-prompt`，
// 这里按原路径转出，既有导入面零改动。
// ─────────────────────────────────────────────────────────────

export {
  buildExtractCharactersMessages,
  CHARACTER_EXTRACT_SYSTEM,
  EXTRACT_CHARACTERS_SYSTEM,
} from "./character-extract-prompt";

export const EXTRACT_SHOTS_SYSTEM = buildStoryboardSystemPrompt();

export function buildExtractShotsMessages(
  script: string,
  characterNames: Array<string> = [],
  options: StoryboardPromptOptions = {},
): Array<LLMMessage> {
  return buildStoryboardScriptMessages(script, characterNames, options);
}

/**
 * 解析「本地/API」通道返回的角色卡 JSON(容忍代码围栏与前后杂文)。
 * 无有效元素时返回 [];JSON 无法解析时抛错,由组件层降级提示。
 */
