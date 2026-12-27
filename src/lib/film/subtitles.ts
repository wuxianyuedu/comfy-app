/**
 * 成片字幕的纯函数层（前后端共用）：只吃台词 / 时长 / 词时间轴，吐出字幕条目、
 * SRT 文本与字幕样式预设；不碰 IO、DB、时钟。
 *
 * 字幕文本只来自镜头台词（`Shot.dialogue`）。没有台词时返回空轨，绝不再拿场景
 * 标题或生图提示词冒充对白。词时间轴存在时按句对齐到词轴的起止，缺词轴时按
 * 句长比例在镜头时长内分配，避免整镜只有一条字幕。
 */
import { clamp } from "~/lib/clamp";
import { asRecord } from "~/lib/is-record";
/** 一条字幕（秒，相对成片起点）。 */
export type SubtitleCue = {
  end: number;
  start: number;
  text: string;
};
/** 配音回写的词级时间轴（相对镜头起点，秒）。 */
export type SubtitleWordTiming = {
  end: number;
  start: number;
  text: string;
};

/** 字幕样式预设：字段直接映射到 libass `force_style`。 */
export type SubtitleStylePreset = {
  alignment: number;
  backColour: string;
  borderStyle: number;
  fontName: string;
  fontSize: number;
  id: string;
  label: string;
  marginH: number;
  marginV: number;
  outline: number;
  outlineColour: string;
  primaryColour: string;
  shadow: number;
  /** 是否竖排（字体名带 `@`，libass 在支持的字体上走竖排字形）。 */
  vertical: boolean;
};

export type SubtitleTrack = {
  items: Array<SubtitleCue>;
  styleId: string;
};

export const SUBTITLE_STYLE_PRESETS: [SubtitleStylePreset, ...Array<SubtitleStylePreset>] = [
  {
    id: "anime-outline",
    label: "动漫白字描边（默认）",
    fontName: "Noto Sans CJK SC",
    fontSize: 28,
    primaryColour: "&H00FFFFFF",
    outlineColour: "&H00000000",
    backColour: "&H80000000",
    borderStyle: 1,
    outline: 2,
    shadow: 0,
    alignment: 2,
    marginH: 24,
    marginV: 32,
    vertical: false,
  },
  {
    id: "anime-yellow",
    label: "动漫黄字黑边",
    fontName: "Noto Sans CJK SC",
    fontSize: 30,
    primaryColour: "&H0000E5FF",
    outlineColour: "&H00000000",
    backColour: "&H80000000",
    borderStyle: 1,
    outline: 3,
    shadow: 0,
    alignment: 2,
    marginH: 24,
    marginV: 32,
    vertical: false,
  },
  {
    id: "anime-vertical",
    label: "竖排字幕（右侧）",
    fontName: "@Noto Sans CJK SC",
    fontSize: 28,
    primaryColour: "&H00FFFFFF",
    outlineColour: "&H00000000",
    backColour: "&H80000000",
    borderStyle: 1,
    outline: 2,
    shadow: 0,
    alignment: 9,
    marginH: 20,
    marginV: 24,
    vertical: true,
  },
];

export const DEFAULT_SUBTITLE_STYLE_ID = "anime-outline";

export function subtitleStylePreset(id?: string | null): SubtitleStylePreset {
  const matched = SUBTITLE_STYLE_PRESETS.find((preset) => preset.id === id);
  return matched ?? SUBTITLE_STYLE_PRESETS[0];
}

/** 预设 → libass `force_style` 参数串（不含 ffmpeg 转义）。 */
export function buildSubtitleForceStyle(preset: SubtitleStylePreset): string {
  return [
    `FontName=${preset.fontName}`,
    `FontSize=${String(preset.fontSize)}`,
    `PrimaryColour=${preset.primaryColour}`,
    `OutlineColour=${preset.outlineColour}`,
    `BackColour=${preset.backColour}`,
    `BorderStyle=${String(preset.borderStyle)}`,
    `Outline=${String(preset.outline)}`,
    `Shadow=${String(preset.shadow)}`,
    `Alignment=${String(preset.alignment)}`,
    `MarginL=${String(preset.marginH)}`,
    `MarginR=${String(preset.marginH)}`,
    `MarginV=${String(preset.marginV)}`,
  ].join(",");
}

/** 字幕文本的唯一取法：只认镜头台词；空白 / 缺省就是没有字幕。 */
export function subtitleTextOf(shot: { dialogue?: string | null | undefined }): string {
  return typeof shot.dialogue === "string" ? shot.dialogue.trim() : "";
}

/** 台词 → 句子数组（按中英文句末标点与换行切分，保留句末标点）。 */
export function splitDialogueSentences(text: string): Array<string> {
  const normalized = text
    .replaceAll("\r\n", "\n")
    .replaceAll(/[ \t]+/g, " ")
    .trim();
  if (normalized === "") {
    return [];
  }
  const parts = normalized.split(/(?<=[。！？!?；;…])|\n+|(?<=[.!?])\s+/u);
  const sentences: Array<string> = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed !== "") {
      sentences.push(trimmed);
    }
  }
  return sentences;
}

function meaningfulLength(text: string): number {
  const cleaned = text.replaceAll(/[\s，。！？、,.!?;；:：'"“”‘’…—\-()（）]/g, "");
  return [...cleaned].length;
}

function roundSeconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampSeconds(value: number, max: number): number {
  return clamp(value, 0, max);
}

function splitDurationByWeight(
  sentences: ReadonlyArray<string>,
  duration: number,
  from: number,
): Array<SubtitleCue> {
  const weights = sentences.map((sentence) => Math.max(1, meaningfulLength(sentence)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.max(0, duration - from);
  let cursor = from;
  return sentences.map((text, index) => {
    const start = cursor;
    cursor += span * ((weights[index] ?? 1) / total);
    return { end: roundSeconds(cursor), start: roundSeconds(start), text };
  });
}

function validWordTimings(
  words: ReadonlyArray<SubtitleWordTiming> | undefined,
  duration: number,
): Array<SubtitleWordTiming> {
  if (words === undefined) {
    return [];
  }
  const valid: Array<SubtitleWordTiming> = [];
  for (const word of words) {
    if (
      typeof word.text === "string" &&
      word.text !== "" &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end) &&
      word.end > word.start
    ) {
      valid.push({
        text: word.text,
        start: clampSeconds(word.start, duration),
        end: clampSeconds(word.end, duration),
      });
    }
  }
  return valid;
}

/** 按句把词时间轴切成区间并映射到每句的起止；词轴不够覆盖时余下句按比例分配。 */
function alignSentencesByWords(
  sentences: ReadonlyArray<string>,
  words: ReadonlyArray<SubtitleWordTiming>,
  duration: number,
): Array<SubtitleCue> {
  const cues: Array<SubtitleCue> = [];
  const wordLengths = words.map((word) =>
    Math.max(1, meaningfulLength(word.text) || word.text.length),
  );
  let wordIndex = 0;
  for (let sentenceIndex = 0; sentenceIndex < sentences.length; sentenceIndex++) {
    const sentence = sentences[sentenceIndex];
    if (sentence === undefined) {
      continue;
    }
    if (wordIndex >= words.length) {
      const prevEnd = cues.at(-1)?.end ?? 0;
      const rest = splitDurationByWeight(sentences.slice(sentenceIndex), duration, prevEnd).map(
        (cue) => ({ ...cue, end: roundSeconds(Math.min(duration, cue.end)) }),
      );
      cues.push(...rest);
      break;
    }
    const needed = Math.max(1, meaningfulLength(sentence));
    const startWordIndex = wordIndex;
    let consumed = 0;
    while (wordIndex < words.length && consumed < needed) {
      consumed += wordLengths[wordIndex] ?? 1;
      wordIndex += 1;
    }
    const first = words[startWordIndex];
    const last = words[wordIndex - 1];
    if (first === undefined || last === undefined) {
      const prevEnd = cues.at(-1)?.end ?? 0;
      cues.push(...splitDurationByWeight([sentence], duration, prevEnd));
      continue;
    }
    const start = clampSeconds(first.start, duration);
    let end = clampSeconds(last.end, duration);
    if (end <= start) {
      end = clamp(start + Math.max(0.05, duration / Math.max(1, sentences.length)), 0, duration);
    }
    cues.push({ end: roundSeconds(end), start: roundSeconds(start), text: sentence });
  }
  return cues;
}

/** 单镜字幕：一句台词一条，时间轴按词轴对齐或按句长在镜长内分配。 */
export function buildSubtitleCuesForShot(input: {
  dialogue?: string | null | undefined;
  duration: number;
  words?: ReadonlyArray<SubtitleWordTiming> | undefined;
}): Array<SubtitleCue> {
  const duration = Number.isFinite(input.duration) && input.duration > 0 ? input.duration : 0;
  const sentences = splitDialogueSentences(subtitleTextOf({ dialogue: input.dialogue }));
  if (sentences.length === 0 || duration <= 0) {
    return [];
  }
  const words = validWordTimings(input.words, duration);
  if (words.length > 0) {
    return alignSentencesByWords(sentences, words, duration);
  }
  return splitDurationByWeight(sentences, duration, 0);
}

/** 选段裁剪后把相对原镜的词级时间轴平移并裁到选段窗口内（秒）。 */
export function trimSubtitleWordTimings(
  words: ReadonlyArray<SubtitleWordTiming>,
  window: { duration: number; offset: number },
): Array<SubtitleWordTiming> {
  const offset = Number.isFinite(window.offset) && window.offset > 0 ? window.offset : 0;
  const duration = Number.isFinite(window.duration) && window.duration > 0 ? window.duration : 0;
  if (duration <= 0) {
    return [];
  }
  const result: Array<SubtitleWordTiming> = [];
  for (const word of words) {
    const start = word.start - offset;
    const end = word.end - offset;
    if (end <= 0 || start >= duration) {
      continue;
    }
    result.push({
      end: roundSeconds(Math.min(duration, end)),
      start: roundSeconds(Math.max(0, start)),
      text: word.text,
    });
  }
  return result;
}

/** 多镜字幕：按镜序累加全局时间轴，空台词镜不占字幕条但推进时间轴。 */
export function buildFilmSubtitleCues(
  shots: ReadonlyArray<{
    dialogue?: string | null;
    duration: number;
    /** 镜在整片时间线上的起点（含转场重叠 / 黑场间隔）；缺省按前镜结束累加。 */
    start?: number;
    words?: ReadonlyArray<SubtitleWordTiming>;
  }>,
  opts: { wordAligned?: boolean } = {},
): Array<SubtitleCue> {
  let cursor = 0;
  const cues: Array<SubtitleCue> = [];
  for (const shot of shots) {
    const duration = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 0;
    const start = shot.start ?? cursor;
    const local = buildSubtitleCuesForShot({
      dialogue: shot.dialogue,
      duration,
      words: opts.wordAligned === false ? undefined : shot.words,
    });
    for (const cue of local) {
      cues.push({
        end: roundSeconds(start + cue.end),
        start: roundSeconds(start + cue.start),
        text: cue.text,
      });
    }
    cursor = start + duration;
  }
  return cues;
}

/** 秒 → SRT 时间戳 `hh:mm:ss,mmm`。 */
export function formatSubtitleTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, width: number): string => String(value).padStart(width, "0");
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  return (
    `${pad(Math.floor(totalSec / 3600), 2)}:${pad(Math.floor(totalSec / 60) % 60, 2)}:` +
    `${pad(totalSec % 60, 2)},${pad(ms, 3)}`
  );
}

/** 字幕条目 → 整片 SRT 文本（一条一段，空文本跳过、编号连续）。 */
export function serializeSubtitlesToSrt(cues: ReadonlyArray<SubtitleCue>): string {
  const blocks: Array<string> = [];
  let index = 1;
  for (const cue of cues) {
    const text = cue.text.trim();
    if (text === "") {
      continue;
    }
    blocks.push(
      `${String(index)}\n${formatSubtitleTimestamp(cue.start)} --> ${formatSubtitleTimestamp(cue.end)}\n${text}\n`,
    );
    index += 1;
  }
  return blocks.join("\n");
}

function trackItemOf(raw: unknown): SubtitleCue | null {
  const entry = asRecord(raw);
  const text = typeof entry?.["text"] === "string" ? entry["text"].trim() : "";
  const start = entry?.["start"];
  const end = entry?.["end"];
  if (
    text === "" ||
    typeof start !== "number" ||
    !Number.isFinite(start) ||
    typeof end !== "number" ||
    !Number.isFinite(end) ||
    end <= start ||
    start < 0
  ) {
    return null;
  }
  return { end: roundSeconds(end), start: roundSeconds(start), text };
}

function hasOverlap(items: ReadonlyArray<SubtitleCue>): boolean {
  for (let i = 1; i < items.length; i++) {
    const current = items[i];
    const previous = items[i - 1];
    if (current !== undefined && previous !== undefined && current.start < previous.end) {
      return true;
    }
  }
  return false;
}

/** 外部 JSON / 持久化轨 → 受控字幕轨；形状不对返回 null（不猜）。 */
export function normalizeSubtitleTrack(raw: unknown): SubtitleTrack | null {
  const rec = asRecord(raw);
  if (rec === null || !Array.isArray(rec["items"])) {
    return null;
  }
  const items: Array<SubtitleCue> = [];
  for (const item of rec["items"]) {
    const cue = trackItemOf(item);
    if (cue === null) {
      return null;
    }
    items.push(cue);
  }
  items.sort((a, b) => a.start - b.start);
  if (hasOverlap(items)) {
    return null;
  }
  const styleId =
    typeof rec["styleId"] === "string" && rec["styleId"] !== ""
      ? rec["styleId"]
      : DEFAULT_SUBTITLE_STYLE_ID;
  return { items, styleId };
}

/** 校对页编辑项 → 规范化（排序、去空白、拒绝重叠与倒挂时间）。 */
export function normalizeSubtitleItems(
  items: ReadonlyArray<SubtitleCue>,
): { error: string; items: null } | { error: null; items: Array<SubtitleCue> } {
  const normalized: Array<SubtitleCue> = [];
  for (const item of items) {
    const text = item.text.trim();
    if (text === "") {
      return { error: "字幕文本不能为空", items: null };
    }
    if (!Number.isFinite(item.start) || !Number.isFinite(item.end) || item.start < 0) {
      return { error: "字幕起止时间必须是有效秒数", items: null };
    }
    if (item.end <= item.start) {
      return { error: `字幕「${text}」的结束时间必须大于开始时间`, items: null };
    }
    normalized.push({ end: roundSeconds(item.end), start: roundSeconds(item.start), text });
  }
  normalized.sort((a, b) => a.start - b.start);
  for (let i = 1; i < normalized.length; i++) {
    const current = normalized[i];
    const previous = normalized[i - 1];
    if (current !== undefined && previous !== undefined && current.start < previous.end) {
      return { error: `字幕「${current.text}」与前一条时间重叠`, items: null };
    }
  }
  return { error: null, items: normalized };
}
