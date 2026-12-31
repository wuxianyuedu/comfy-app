// ── 剧本 → 角色卡 的确定性解析（#6444 从 script-parse.ts 拆出）──
// 纯函数。类型契约与角色条目解析住这里，场景 / 分镜侧住同族另两份。
import {
  SHOT_TYPES,
  type CameraAngle,
  type CameraMove,
  type ShotPromptHints,
  type ShotType,
} from "./types";
import type { AxisSide, ScreenDirection } from "./shot-axis";
import type { ShotAnchors } from "./segments";

// 数据草稿类型(不改既有 Character / Shot 结构,仅作为提取中间态)
// ─────────────────────────────────────────────────────────────

/** 从剧本提取 / 外部导入的角色卡草稿(写入前重算提示词) */
export type ParsedCharacterDraft = {
  ageGender: string;
  appearance: string;
  /** 英文外貌描述（LLM 提取时同时产出；工具解析 / 导入缺省时回落中文）。 */
  appearanceEn?: string;
  costume: string;
  /** 英文服装描述（LLM 提取时同时产出；工具解析 / 导入缺省时回落中文）。 */
  costumeEn?: string;
  name: string;
  /** 角色卡 JSON 导入时可携带;工具解析产生的草稿为 undefined */
  params?: Record<string, unknown> | undefined;
  personality: string;
  /** 角色卡 JSON 导入时可携带;工具解析产生的草稿为 undefined */
  skillSlug?: string | undefined;
  styleTags: Array<string>;
  temperament: string;
};

/** 分镜条目:写入 Shot 前的中间态(含已校验的景别、运镜与十段提示信息) */
export type ShotEntry = {
  anchors?: ShotAnchors;
  axisSide?: AxisSide | undefined;
  cameraAngle?: CameraAngle | undefined;
  cameraMove?: CameraMove;
  characterNames: Array<string>;
  description: string;
  /** 英文画面描述（拆镜阶段与中文 description 同时产出，给模型用）。 */
  descriptionEn?: string;
  dialogue: string;
  durationSec?: number;
  negativeHints?: Array<string>;
  promptHints?: ShotPromptHints;
  sceneHeading: string;
  screenDirection?: ScreenDirection | undefined;
  shotType: ShotType;
};

/** 「工具」通道从剧本 markdown 解析出的镜头草稿 */
export type ParsedShotDraft = {
  characterNames: Array<string>;
  description: string;
  dialogue: string;
  /** 是否为该场景的第一镜(组件层用于给开场镜默认远景) */
  firstInScene: boolean;
  location: string;
  sceneHeading: string;
  time: string;
};

/**
 * 兼容用的别名：清单本身在 `~/lib/workshop/types` 的 `SHOT_TYPES`（唯一出处）。
 * 这个导出名比类型早存在，去掉会让所有引用点一起改；留一层薄别名比留一份
 * 第二个真相便宜。
 */

export const VALID_SHOT_TYPES: ReadonlyArray<ShotType> = SHOT_TYPES;

export function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// ─────────────────────────────────────────────────────────────
// ① 工具通道:角色卡提取(「人物:/角色:」行)
// ─────────────────────────────────────────────────────────────

/** 人物行:行首(可带 markdown #/列表符)「人物:/角色:」等标记 + 冒号 */
const CHARACTER_LINE_RE =
  /^#{0,6}\s*[*_-]*\s*(?:主要人物|人物|角色|配角|CHARACTERS?|character)\s*[:：]\s*(?<character>.+)$/i;

/** 条目分隔符:顿号 / 分号(逗号常出现在「(女,25岁)」括号内,故不参与分隔) */
const ENTRY_SPLIT_RE = /[、;；]/;

/**
 * 从剧本 markdown 收集角色卡草稿。
 * 规则:逐行匹配「人物:/角色:」行;冒号后内容按「、/;」拆条目;
 * 每条目形如「名字(年龄/性别)——外貌描述」,也支持「名字 描述」;
 * 同名角色去重(后条仅在前条外貌为空时补齐)。
 */
export function parseCharacterEntries(markdown: string): Array<ParsedCharacterDraft> {
  const byName = new Map<string, ParsedCharacterDraft>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = CHARACTER_LINE_RE.exec(line.trim());
    if (!m) {
      continue;
    }
    for (const seg of (m.groups?.["character"] ?? "").split(ENTRY_SPLIT_RE)) {
      const draft = parseCharacterEntry(seg);
      if (!draft) {
        continue;
      }
      const prev = byName.get(draft.name);
      if (!prev) {
        byName.set(draft.name, draft);
      } else if (!prev.appearance && draft.appearance) {
        prev.appearance = draft.appearance;
      }
    }
  }
  return [...byName.values()];
}

/** 解析单个条目「名字(年龄/性别) 描述」→ 草稿;无法得到有效名字时返回 null */
function parseCharacterEntry(raw: string): ParsedCharacterDraft | null {
  const seg = raw
    .trim()
    .replace(/^[-*•·]\s*/, "")
    .replace(/^\d{1,2}[.、)]\s*/, "");
  if (!seg) {
    return null;
  }

  let name;
  let ageGender = "";
  let rest = "";
  const open = seg.search(/[(（]/);
  if (open > 0) {
    name = seg.slice(0, open);
    const closeChar = seg[open] === "(" ? ")" : "）";
    const close = seg.indexOf(closeChar, open + 1);
    if (close > open) {
      ageGender = seg.slice(open + 1, close).trim();
      rest = seg.slice(close + 1);
    }
  } else {
    // 无括号:名字与描述以第一个空格/破折号/冒号等分隔
    const sep = seg.search(/[\s—–:：。]/);
    if (sep > 0) {
      name = seg.slice(0, sep);
      rest = seg.slice(sep + 1);
    } else {
      name = seg;
    }
  }

  name = name
    .trim()
    .replace(/[-—–:：.。]+$/, "")
    .trim();
  if (!name || name.length > 20) {
    return null;
  }
  rest = rest.replace(/^[\s\-—–:：.。、,，]+/, "").trim();
  return {
    name,
    ageGender,
    appearance: rest,
    costume: "",
    personality: "",
    temperament: "",
    styleTags: [],
  };
}

/** 在 text 中出现的已知角色名(保持传入顺序,去重) */
export function matchCharacterNames(text: string, names: Array<string>): Array<string> {
  const out = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name && text.includes(name)) {
      out.add(name);
    }
  }
  return [...out];
}

// ─────────────────────────────────────────────────────────────
// ① 工具通道:分镜拆分(场景标题行 + Δ动作行 + Vx台词行)
// ─────────────────────────────────────────────────────────────
