import { nextId } from "~/lib/unique-id";
import type { Scene } from "./types";

export type SceneHeadingInfo = {
  /** 原始标题文本（去掉行首 markdown # 与空白） */
  heading: string;
  /** 场景标记：内 / 外 / INT / EXT（已从 tail 中剥出） */
  marker: string;
  /** 标记之后的剩余文本，用于提取地点/时间 */
  tail: string;
};

const SCENE_NO = String.raw`(?:\d{1,3}|[一二三四五六七八九十百千两〇零]+)`;
const MARKER_RE = String.raw`(?<indoor>内\s*景|外\s*景|内|外|INT\.?|EXT\.?)`;
const SEP_RE = String.raw`[\s:：·.\-–—、|｜]+`;

const TIME_WORD_RE =
  /(?<time>清晨|凌晨|拂晓|黎明|早晨|上午|中午|正午|下午|黄昏|傍晚|日落|夜晚|深夜|午夜|夜|白天|月夜|晨|昏|暮|晚|Dawn|Morning|Noon|Afternoon|Dusk|Evening|Night|Day)/i;

const INDOOR_OUTDOOR_PREFIX = /^(?:内景|外景|内|外|INT\.?|EXT\.?)\s*/i;

function normalizeMarker(raw: string | undefined): string {
  if (raw === undefined) return "";
  const upper = raw.toUpperCase().replaceAll(/\s+/g, "").replace(/\.$/, "");
  if (upper === "INT" || upper === "内" || upper === "内景") return "内";
  if (upper === "EXT" || upper === "外" || upper === "外景") return "外";
  return raw.trim();
}

function cleanTail(raw: string): string {
  return raw
    .trim()
    .replace(/^[\s:：·.\-–—、|｜]+/, "")
    .replace(/[\s:：·.\-–—、|｜]+$/, "")
    .trim();
}

const CN_NUM: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseArabicSceneNumber(s: string): number | null {
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseChineseNumeral(s: string): number | null {
  if (s === "十") return 10;
  if (s.includes("十")) {
    const [left, right] = s.split("十");
    const tens = left ? (CN_NUM[left] ?? Number.NaN) : 1;
    const ones = right ? (CN_NUM[right] ?? Number.NaN) : 0;
    const n = tens * 10 + ones;
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  let n = 0;
  let has = false;
  for (const ch of s) {
    const v = CN_NUM[ch];
    if (v === undefined) return null;
    has = true;
    n = n * 10 + v;
  }
  return has && n > 0 ? n : null;
}

function parseChineseSceneNumber(raw: string): number | null {
  const s = raw.trim();
  return parseArabicSceneNumber(s) ?? parseChineseNumeral(s);
}

function parseSceneNo(raw: string | undefined): number | null {
  if (!raw) return null;
  return parseChineseSceneNumber(raw);
}

function extractMarkerAndTail(rawTail: string): { marker: string; tail: string } {
  const trimmed = cleanTail(rawTail);
  const markerMatch = new RegExp(`^${MARKER_RE}${SEP_RE}?`, "i").exec(trimmed);
  if (!markerMatch) {
    return { marker: "", tail: trimmed };
  }
  const marker = normalizeMarker(markerMatch.groups?.indoor);
  const tail = cleanTail(trimmed.slice(markerMatch[0].length));
  return { marker, tail };
}

function isIndoorOutdoorMarker(value: string): boolean {
  return /^(?:内景|外景|内|外|INT\.?|EXT\.?)$/i.test(value.trim());
}

function stripMarkerParen(text: string): { parenTime?: string; text: string } {
  const paren = /^(?<loc>.+?)[（(](?<inner>[^（）()]+)[)）]$/.exec(text);
  if (!paren?.groups) return { text };
  const inner = cleanTail(paren.groups.inner ?? "");
  const loc = cleanTail(paren.groups.loc ?? "");
  if (isIndoorOutdoorMarker(inner)) return { text: loc };
  return { parenTime: inner, text: loc };
}

function parseSeparatedLocationTime(text: string): { location: string; time: string } | null {
  const sep = /^(?<loc>.+?)[\-–—·|｜/](?<time>[^-–—·|｜/]+)$/.exec(text);
  if (sep?.groups) {
    const location = cleanTail(sep.groups.loc ?? "");
    const time = cleanTail(sep.groups.time ?? "");
    if (location && time) return { location, time };
  }
  const space = /^(?<loc>.+?)\s+(?<time>[^\s]+)$/.exec(text);
  if (space?.groups) {
    const location = cleanTail(space.groups.loc ?? "");
    const time = cleanTail(space.groups.time ?? "");
    if (location && TIME_WORD_RE.test(time)) return { location, time };
  }
  return null;
}

function splitLocationAndTime(raw: string): { location: string; time: string } {
  const initial = cleanTail(raw).replace(INDOOR_OUTDOOR_PREFIX, "");
  if (!initial) return { location: "未指定", time: "未指定" };

  const stripped = stripMarkerParen(initial);
  if (stripped.parenTime !== undefined) {
    return {
      location: cleanTail(stripped.text) || "未指定",
      time: stripped.parenTime || "未指定",
    };
  }

  const text = stripped.text;
  const separated = parseSeparatedLocationTime(text);
  if (separated) return separated;

  if (TIME_WORD_RE.test(text) && text.length <= 8) {
    return { location: "未指定", time: text };
  }
  return { location: text || "未指定", time: "未指定" };
}

export function matchSceneHeading(line: string): SceneHeadingInfo | null {
  const raw = line.trim();
  if (!raw) return null;
  // 忽略单行 Markdown 文档标题（如 "# 剧本标题"），避免误判成场景
  if (/^#\s+/.test(raw) && !/^#\s*(?:场景|第.+场|SCENE\b|INT\b|EXT\b)/i.test(raw)) {
    // 仍允许 "# 场景1 ..." 这种写法继续往下匹配
    const maybeScene = raw.replace(/^#+\s*/, "").trim();
    if (!/^(?:场景|第.+场|SCENE\b|INT\b|EXT\b)/i.test(maybeScene)) return null;
  }
  const normalized = raw.replace(/^#+\s*/, "").trim();
  if (!normalized) return null;

  const patterns: Array<RegExp> = [
    // 场景1 / 场景 1 / 场景一 · 地点（时间）
    new RegExp(`^场景\\s*(?<no>${SCENE_NO})\\s*(?<tail>.*)$`, "i"),
    // 第1场 / 第一场 天台（黄昏）
    new RegExp(`^第\\s*(?<no>${SCENE_NO})\\s*场\\s*(?<tail>.*)$`, "i"),
    // SCENE 1 ...
    new RegExp(`^SCENE\\s*(?<no>${SCENE_NO})\\s*(?<tail>.*)$`, "i"),
    // 1-1 外 天台（黄昏） / 1.2 内 咖啡馆 日
    new RegExp(
      `^(?<no>\\d{1,3})(?:[-_.]\\d{1,3})?\\s+(?<tail>(?:${MARKER_RE}\\b.*|场景\\b.*))$`,
      "i",
    ),
    // INT. CAFE - NIGHT / EXT SCHOOL DAY
    new RegExp(`^(?<marker>${MARKER_RE})\\s+(?<tail>.+)$`, "i"),
  ];

  for (const pattern of patterns) {
    const m = pattern.exec(normalized);
    if (!m?.groups) continue;
    const sceneNo = parseSceneNo(m.groups.no);
    const rawTail = (m.groups.tail ?? "").trim();
    const { marker, tail } = extractMarkerAndTail(rawTail);
    return { heading: normalized, marker, tail };
  }

  return null;
}

function extractMetaFromHeading(info: SceneHeadingInfo): { location: string; time: string } {
  const marker = info.marker ? `${info.marker} ` : "";
  return splitLocationAndTime(`${marker}${info.tail}`.trim());
}

export function extractMeta(text: string): { location: string; time: string } {
  const loc =
    /(?:地点|场景|位置)\s*[：:]\s*(?<loc>[^\n,，。；;]+)/.exec(text)?.groups?.loc?.trim() ??
    /(?:在|于)(?<loc2>[^\n,，。；;]{1,12}?(?:教室|街道|医院|办公室|家|公园|咖啡馆|学校|屋顶|海边|车站))/u
      .exec(text)
      ?.groups?.loc2?.trim() ??
    "未指定";
  const time =
    /(?:时间)\s*[：:]\s*(?<time>[^\n,，。；;]+)/.exec(text)?.groups?.time?.trim() ??
    /(?<time2>(?:清晨|早晨|上午|中午|下午|黄昏|傍晚|夜晚|深夜|凌晨|雨夜|雪夜)[^\n,，。；;]{0,6})/u
      .exec(text)
      ?.groups?.time2?.trim() ??
    "未指定";
  return { location: loc, time };
}

function estimateShotCount(text: string): number {
  const len = text.trim().length;
  if (len <= 0) return 1;
  if (len <= 60) return 1;
  if (len <= 160) return 2;
  if (len <= 320) return 3;
  return 4;
}

export function buildSceneFromBlock(
  block: string,
  index: number,
): { scene: Scene; warning?: string } {
  const lines = block
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return {
      scene: {
        id: nextId("scene_"),
        heading: `场景${index + 1}`,
        location: "未指定",
        time: "未指定",
        action: "",
        dialogue: "",
        shotCount: 1,
      },
    };
  }
  const headingLine = lines[0] ?? "";
  const info = matchSceneHeading(headingLine);
  if (!info) {
    const fallback = lines.join(" ").slice(0, 800);
    const meta = extractMeta(fallback);
    return {
      scene: {
        id: nextId("scene_"),
        heading: `场景${index + 1}`,
        location: meta.location,
        time: meta.time,
        action: fallback,
        dialogue: "",
        shotCount: estimateShotCount(fallback),
      },
      warning: `第 ${index + 1} 段未识别为场景标题，已按兜底场景导入`,
    };
  }
  const body = lines.slice(1).join("\n").trim();
  const meta = extractMetaFromHeading(info);
  const action = body || info.tail || info.heading;
  return {
    scene: {
      id: nextId("scene_"),
      heading: info.heading,
      location: meta.location,
      time: meta.time,
      action,
      dialogue: "",
      shotCount: estimateShotCount(action),
    },
  };
}

export function splitSceneBlocks(text: string): Array<string> {
  const normalized = text.replaceAll("\r\n", "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const blocks: Array<string> = [];
  let current: Array<string> = [];
  let seenHeading = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const isHeading = matchSceneHeading(trimmed) !== null;
    if (isHeading) {
      if (current.length > 0) {
        blocks.push(current.join("\n").trim());
        current = [];
      }
      seenHeading = true;
      current.push(line);
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current.join("\n").trim());
  }

  if (seenHeading) {
    return blocks
      .map((b) => b.trim())
      .filter((b) => b.length > 0)
      .filter((b) => {
        const linesInBlock = b
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (linesInBlock.length !== 1) return true;
        const only = linesInBlock[0] ?? "";
        // 忽略文档标题（# xxx）这种单行前言，不当作场景
        if (/^#\s+/.test(only) && matchSceneHeading(only) === null) return false;
        return true;
      });
  }

  // 无标题：按空行分段
  return normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}
