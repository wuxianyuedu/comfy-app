import { clamp } from "~/lib/clamp";
import { nextId } from "~/lib/unique-id";
import type { Scene, SceneHeadingInfo } from "./types";

const SCENE_NO = String.raw`(?:\d{1,3}|[一二三四五六七八九十百千两〇零]+)`;
const MARKER_RE = String.raw`(?<indoor>内\s*景|外\s*景|内|外|INT\.?|EXT\.?)`;
const SEP_RE = String.raw`[\s:：·.\-–—、|｜]+`;

const TIME_WORD_RE =
  /(?<time>清晨|凌晨|拂晓|黎明|早晨|上午|中午|正午|下午|黄昏|傍晚|日落|夜晚|深夜|午夜|夜|白天|月夜|晨|昏|暮|晚|Dawn|Morning|Noon|Afternoon|Dusk|Evening|Night|Day)/i;

const INDOOR_OUTDOOR_PREFIX = /^(?:内景|外景|内|外|INT\.?|EXT\.?)\s*/i;

function normalizeMarker(raw: string | undefined): string {
  if (raw === undefined) {
    return "";
  }
  const upper = raw.toUpperCase().replaceAll(/\s+/g, "").replace(/\.$/, "");
  if (upper === "INT" || upper === "内" || upper === "内景") {
    return "内景";
  }
  if (upper === "EXT" || upper === "外" || upper === "外景") {
    return "外景";
  }
  return raw.trim();
}

function cleanMetaToken(value: string): string {
  return value
    .trim()
    .replace(/^[\s:：·.\-–—、|｜()（）【】]+/, "")
    .replace(/[\s:：·.\-–—、|｜()（）【】]+$/, "")
    .trim();
}

function extractTimeFromText(text: string): string {
  return TIME_WORD_RE.exec(text)?.groups?.time ?? "";
}

function isMarkerToken(value: string): boolean {
  return (
    INDOOR_OUTDOOR_PREFIX.test(value) &&
    cleanMetaToken(value.replace(INDOOR_OUTDOOR_PREFIX, "")) === ""
  );
}

function stripMarkerPrefix(value: string): string {
  return cleanMetaToken(value.replace(INDOOR_OUTDOOR_PREFIX, ""));
}

function extractMetaFromParen(tail: string): { location: string; time: string } | null {
  const paren = /^(?<loc>.+?)[（(](?<inner>[^（）()]+)[)）]\s*$/.exec(tail);
  if (!paren?.groups) {
    return null;
  }
  const innerRaw = cleanMetaToken(paren.groups.inner ?? "");
  const locRaw = cleanMetaToken(paren.groups.loc ?? "");
  const innerTime = extractTimeFromText(innerRaw);
  let time = innerTime || (isMarkerToken(innerRaw) ? "" : innerRaw);
  let location = locRaw;
  if (!time) {
    const locTime = extractTimeFromText(locRaw);
    if (locTime) {
      time = locTime;
      const base = locRaw.replace(/[·•|｜\-–—\s]+$/, "");
      const idx = base.lastIndexOf(locTime);
      location = cleanMetaToken(
        idx === -1 ? base : base.slice(0, idx) + base.slice(idx + locTime.length),
      );
    }
  }
  return { location, time };
}

function fallbackLocationFromTail(tail: string): string {
  return cleanMetaToken(
    tail
      .replaceAll(/[（(][^（）()]+[)）]/g, "")
      .replace(TIME_WORD_RE, "")
      .replace(INDOOR_OUTDOOR_PREFIX, ""),
  );
}

function extractMetaFromSep(tail: string): { location: string; time: string } | null {
  const sep = /^(?<loc>.+?)[·•|｜\-–—](?<right>[^·•|｜\-–—]+)$/.exec(tail);
  if (!sep?.groups) {
    return null;
  }
  const right = cleanMetaToken(sep.groups.right ?? "");
  const rightTime = extractTimeFromText(right);
  if (!rightTime && !isMarkerToken(right)) {
    return null;
  }
  return { location: cleanMetaToken(sep.groups.loc ?? ""), time: rightTime };
}

export function extractMetaFromHeading(info: SceneHeadingInfo): { location: string; time: string } {
  const tail = info.tail.trim();
  const paren = extractMetaFromParen(tail);
  const sep = paren ? null : extractMetaFromSep(tail);
  let time = paren?.time ?? sep?.time ?? "";
  let location = paren?.location ?? sep?.location ?? tail;
  location = stripMarkerPrefix(location) || fallbackLocationFromTail(tail);
  time = cleanMetaToken(
    time || extractTimeFromText(tail) || extractTimeFromText(info.heading) || "",
  );
  return { location: location || "未指定", time: time || "未指定" };
}

export function matchSceneHeading(line: string): SceneHeadingInfo | null {
  const s = line.replace(/^[#\s]+/, "").trim();
  if (!s) {
    return null;
  }
  if (/^场景\s*(?:设定|清单|列表|表)\s*$/i.test(s)) {
    return null;
  }

  const a = new RegExp(
    String.raw`^\d{1,3}\s*[-–—.、]\s*\d{1,3}\s*(?:(?<scene>场\s*景|场|SCENE)\s*)?(?:${MARKER_RE}(?=\s|[:：,.、。()（）]|$))?\s*(?<rest>.*)$`,
    "i",
  ).exec(s);
  if (a && (a.groups?.scene !== undefined || a.groups?.indoor !== undefined)) {
    return {
      heading: s,
      marker: normalizeMarker(a.groups?.indoor),
      tail: (a.groups?.rest ?? "").trim(),
    };
  }
  const b = new RegExp(
    String.raw`^(?:场\s*景|场|SCENE)\s*(?:${SCENE_NO})?(?:${SEP_RE})?(?:${MARKER_RE}(?=\s|[:：,.、。()（）]|$))?\s*(?<rest>.*)$`,
    "i",
  ).exec(s);
  if (b) {
    return {
      heading: s,
      marker: normalizeMarker(b.groups?.indoor),
      tail: (b.groups?.rest ?? "").trim(),
    };
  }
  const c = new RegExp(
    String.raw`^第\s*${SCENE_NO}\s*(?:场\s*景|场|幕)\s*(?:${SEP_RE})?(?:${MARKER_RE}(?=\s|[:：,.、。()（）]|$))?\s*(?<rest>.*)$`,
    "i",
  ).exec(s);
  if (c) {
    return {
      heading: s,
      marker: normalizeMarker(c.groups?.indoor),
      tail: (c.groups?.rest ?? "").trim(),
    };
  }
  const d = new RegExp(
    String.raw`^(?:${SCENE_NO}\s*[-–—.、]\s*)?(?:${MARKER_RE})\s+(?<rest>.+)$`,
    "i",
  ).exec(s);
  if (d) {
    return {
      heading: s,
      marker: normalizeMarker(d.groups?.indoor),
      tail: (d.groups?.rest ?? "").trim(),
    };
  }
  return null;
}

const SCENE_HEADING_RE =
  /^(?:#{1,6}\s*)?(?:(?:\d{1,3}\s*[-–—.、]\s*\d{1,3})|(?:第?\s*(?:\d{1,3}|[一二三四五六七八九十百千两〇零]+)\s*(?:场景|场|幕))|(?:场景|场|SCENE)\s*(?:(?:\d{1,3}|[一二三四五六七八九十百千两〇零]+)|[：:·.\-–—、|｜\s])|(?:INT\.?|EXT\.?)\b)/i;

export function splitSceneBlocks(text: string): Array<string> {
  const lines = text.replaceAll(/\r\n?/g, "\n").split("\n");
  const blocks: Array<Array<string>> = [];
  let current: Array<string> = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const isHeading = SCENE_HEADING_RE.test(trimmed) && matchSceneHeading(trimmed) !== null;
    if (isHeading && current.length > 0) {
      blocks.push(current);
      current = [line];
      continue;
    }
    if (isHeading && current.length === 0) {
      current.push(line);
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current);
  }
  const result: Array<string> = [];
  for (const b of blocks) {
    const joined = b.join("\n").trim();
    if (joined.length > 0) {
      result.push(joined);
    }
  }
  return result;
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
        description: "",
        characters: [],
        shots: [],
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
        description: fallback,
        characters: [],
        shots: [],
      },
      warning: `第 ${index + 1} 段未识别为场景标题，已按兜底场景导入`,
    };
  }
  const body = lines.slice(1).join("\n").trim();
  const meta = extractMetaFromHeading(info);
  return {
    scene: {
      id: nextId("scene_"),
      heading: info.heading,
      location: meta.location,
      time: meta.time,
      description: body,
      characters: [],
      shots: [],
    },
  };
}
