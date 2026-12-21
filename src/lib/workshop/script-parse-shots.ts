// ── 剧本 → 场景行 / 分镜草稿 + LLM 提取通道（#6444 从 script-parse.ts 拆出）──
// 纯函数。依赖角色侧（script-parse-characters）的 asStr 与类型契约。
import type { LLMMessage } from "~/lib/llm/types";
import { matchCharacterNames, VALID_SHOT_TYPES } from "./script-parse-characters";
import type { ParsedShotDraft, ShotEntry } from "./script-parse-characters";

export type SceneHeadingInfo = {
  /** 原始标题文本(去掉行首 markdown # 与空白),用作 Shot.sceneHeading */
  heading: string;
  /** 场景标记:内 / 外 / INT / EXT(已从 tail 中剥出) */
  marker: string;
  /** 标记之后的剩余文本,用于提取地点/时间 */
  tail: string;
};

/**
 * 场景标题行识别,支持三类:
 *  A.「1-1 场景 外 地点(时间)」/「1-1 外 天台(黄昏)」——需含「场/场景/SCENE」或内/外标记
 *  B.「场景2 · 天台对峙」/「SCENE 12 - cafe」——需含序号或分隔符
 *  C.「第3场 天台对峙」
 * 其余普通文本行返回 null(避免「场面混乱」「12-30 两人对视」误判)。
 */
export function matchSceneHeading(line: string): SceneHeadingInfo | null {
  const s = line
    .trim()
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*•]\s*/, "");
  if (!s) {
    return null;
  }

  // A:「编号-编号」+ (场景关键词 | 内/外标记) + 尾部
  const a =
    /^\d{1,3}\s*[-–—.、]\s*\d{1,3}\s*(?:(?<scene>场\s*景|场|SCENE)\s*)?(?<indoor>(?:内|外|INT\.?|EXT\.?)(?=\s|[:：,.、。]|$))?\s*(?<rest>.*)$/i.exec(
      s,
    );
  if (a && (a.groups?.scene !== undefined || a.groups?.indoor !== undefined)) {
    return {
      heading: s,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
      marker: normalizeMarker(a.groups?.indoor),
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
      tail: (a.groups?.rest ?? "").trim(),
    };
  }
  // B:「场景N」或「场景·」(必须带序号或分隔符,防误伤普通句子)
  const b = /^(?:场\s*景|场|SCENE)\s*(?:\d{1,3}|[:：·.\-–—、])\s*(?<rest>.*)$/i.exec(s);
  if (b) {
    return { heading: s, marker: "", tail: (b.groups?.rest ?? "").trim() };
  }
  // C:「第N场/幕」
  const c = /^第\s*\d{1,3}\s*[场幕]\s*(?<rest>.*)$/.exec(s);
  if (c) {
    return { heading: s, marker: "", tail: (c.groups?.rest ?? "").trim() };
  }
  return null;
}

function normalizeMarker(raw: string | undefined): string {
  const m = (raw ?? "").replace(/\.$/, "").trim();
  return /^[IE]XT?$/i.test(m) ? m.toUpperCase() : m;
}

const TIME_WORDS_RE =
  /(?<time>清晨|早晨|早上|上午|中午|正午|午后|下午|黄昏|傍晚|晚上|夜晚|夜里|深夜|午夜|凌晨|黎明|白天|月夜)/;

/** 从场景标题尾部提取地点/时间:优先「地点(时间)」括号,其次时间词扫描 */
function extractLocationTime(marker: string, tailRaw: string): { location: string; time: string } {
  const tail = tailRaw.trim();
  if (!tail) {
    return { location: normalizeLocation(marker, ""), time: "" };
  }

  const paren = /[(（](?<time>[^()（）]*)[)）]\s*$/.exec(tail);
  if (paren) {
    const maybeTime = (paren.groups?.time ?? "").trim();
    const loc = tail
      .slice(0, paren.index)
      .trim()
      .replace(/[.。、,，:：\-–—\s]+$/, "");
    if (maybeTime) {
      return { location: normalizeLocation(marker, loc), time: maybeTime };
    }
  }
  const t = TIME_WORDS_RE.exec(tail);
  const time = t?.groups?.time;
  if (t && time !== undefined) {
    const loc = (tail.slice(0, t.index) + tail.slice(t.index + time.length))
      .trim()
      .replace(/^[.。、,，:：\-–—\s]+/, "")
      .replace(/[.。、,，:：\-–—\s]+$/, "");
    return { location: normalizeLocation(marker, loc), time };
  }
  return { location: normalizeLocation(marker, tail), time: "" };
}

function normalizeLocation(marker: string, loc: string): string {
  const l = loc.trim();
  if (!marker) {
    return l;
  }
  return l ? `${marker}·${l}` : marker;
}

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
    description: draft.description,
    characterNames: draft.characterNames,
    dialogue: draft.dialogue,
  };
}

// ─────────────────────────────────────────────────────────────
// ②③ 本地模型 / 配置API 通道:prompt 构建 + JSON 回复解析
// ─────────────────────────────────────────────────────────────

/** 传入 LLM 的剧本上限(字符),防止超长剧本撑爆上下文 */
const SCRIPT_SLICE_LIMIT = 8000;

export const EXTRACT_CHARACTERS_SYSTEM = `你是剧本分析师。用户给出一段漫剧剧本 Markdown,请从中提取所有角色卡。
只输出严格 JSON 数组,不要任何额外文字或代码围栏。每个元素:
{ "name": "角色名", "ageGender": "年龄/性别(未知填空字符串)", "appearance": "外貌特征(发型/五官/身材,具象)", "costume": "服装(含颜色与材质)", "personality": "性格/气质关键词(逗号分隔)", "styleTags": ["画面风格标签,可空数组"] }
只提取剧本中实际出现或被描述的角色,顺序按出场先后,全程使用中文。`;

export function buildExtractCharactersMessages(script: string): Array<LLMMessage> {
  return [
    { role: "system", content: EXTRACT_CHARACTERS_SYSTEM },
    {
      role: "user",
      content: `剧本全文:\n${script.slice(0, SCRIPT_SLICE_LIMIT)}`,
    },
  ];
}

export const EXTRACT_SHOTS_SYSTEM = `你是分镜师。用户给出一段漫剧剧本 Markdown,请按剧本顺序把它拆解为镜头序列。
只输出严格 JSON 数组,不要任何额外文字或代码围栏。每个元素:
{ "sceneHeading": "所属场景标题(沿用剧本中的场景标题)", "shotType": "景别,取值之一:${VALID_SHOT_TYPES.join(" / ")}", "description": "该镜头画面描述(具象,含角色动作)", "characterNames": ["出场角色名,可空数组"], "dialogue": "该镜头的台词/旁白(可空字符串)" }
景别要有变化,全程使用中文。`;

export function buildExtractShotsMessages(
  script: string,
  characterNames: Array<string> = [],
): Array<LLMMessage> {
  const names = characterNames.filter((n) => n.trim()).join("、");
  return [
    { role: "system", content: EXTRACT_SHOTS_SYSTEM },
    {
      role: "user",
      content: `已有角色名单(优先使用这些名字):${names || "(无)"}\n\n剧本全文:\n${script.slice(0, SCRIPT_SLICE_LIMIT)}`,
    },
  ];
}

/**
 * 解析「本地/API」通道返回的角色卡 JSON(容忍代码围栏与前后杂文)。
 * 无有效元素时返回 [];JSON 无法解析时抛错,由组件层降级提示。
 */
