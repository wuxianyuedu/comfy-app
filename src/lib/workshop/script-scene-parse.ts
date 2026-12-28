// ── 剧本正文 → 场景数组（场景标题识别 / 地点与时段提取 / 解析告警）──
// 从 script-parser.ts 拆出（守住单文件行数预算）：这里只做「短剧本正文 → Scene[]」这一件事，
// 长剧本的分批规划（splitScriptScenes / planScriptExtraction）留在大模块。纯函数，无 IO。
import { nextId } from "~/lib/unique-id";
import type { ProjectMeta, Scene } from "./types";

/** 场景 / 分镜 id 走全库唯一出口（规范 16 §16.2.4.36）。 */
export function uid(prefix = "id"): string {
  return nextId(`${prefix}_`);
}

export type SceneHeadingInfo = {
  /** 原始标题文本(去掉行首 markdown # 与空白),用作 Shot.sceneHeading */
  heading: string;
  /** 场景标记:内 / 外 / 内景 / 外景 / INT / EXT(已从 tail 中剥出) */
  marker: string;
  /** 标记之后的剩余文本,用于提取地点/时间 */
  tail: string;
};

/** 场景序号词：阿拉伯数字或中文数字（「场景一」「第十二场」）。 */
const SCENE_INDEX = String.raw`(?:\d{1,3}|[零〇一二三四五六七八九十百两]+)`;

/**
 * 场景标题行识别,支持三类（`#` / `-` / `*` 前缀先剥掉）:
 *  A.「1-1 场景 外 地点(时间)」/「1-1 外 天台(黄昏)」——需含「场/场景/SCENE」或内/外标记
 *  B.「场景2 · 天台对峙」/「场景一：道场·夜（内景）」/「SCENE 12 - cafe」——需含序号（阿拉伯 / 中文）或分隔符
 *  C.「第3场 天台对峙」/「第十二场 …」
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
  const a = new RegExp(
    `^\\d{1,3}\\s*[-–—.、]\\s*\\d{1,3}\\s*(?:(?<scene>场\\s*景|场|SCENE)\\s*)?(?<indoor>(?:内|外|INT\\.?|EXT\\.?)(?=\\s|[:：,.、。]|$))?\\s*(?<rest>.*)$`,
    "i",
  ).exec(s);
  if (a && (a.groups?.scene !== undefined || a.groups?.indoor !== undefined)) {
    return {
      heading: s,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
      marker: normalizeMarker(a.groups?.indoor),
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
      tail: (a.groups?.rest ?? "").trim(),
    };
  }
  // B:「场景N」/「场景一」/「场景·」(带序号或分隔符才认,防误伤普通句子)
  const b = new RegExp(
    `^(?:场\\s*景|场|SCENE)\\s*(?:${SCENE_INDEX}|[:：·.\\-–—、])\\s*(?<rest>.*)$`,
    "i",
  ).exec(s);
  if (b) {
    return { heading: s, marker: "", tail: (b.groups?.rest ?? "").trim() };
  }
  // C:「第N场/幕」(N 可以是阿拉伯数字或中文数字)
  const c = new RegExp(`^第\\s*${SCENE_INDEX}\\s*[场幕]\\s*(?<rest>.*)$`).exec(s);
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
/** 单字时段词：只在自成一段（「道场·夜」「道场（夜）」）时认，避免「雨夜对峙」被拆坏。 */
const SINGLE_TIME_WORDS = new Set(["日", "夜", "晨", "昏", "晚", "午", "早"]);
/** 内外景标记（含「内景 / 外景」整词写法与 INT / EXT）。 */
const MARKER_RE = /^(?:内景|外景|内|外|int|ext)\.?$/i;
/** 无标题兜底时的地点提示词（最后兜底，不作正式口径——地点以标题 / 正文「地点：」为准）。 */
const LOCATION_HINT_RE =
  /(?<place>咖啡馆|办公室|街道|房间|实验室|森林|海边|城市|学校|医院|城堡|太空|车内|山顶|车站|道场)/;

const LEAD_MARKER_RE = /^(?:内景|外景)\s+(?<rest>.+)$/;
const TRAILING_PAREN_RE = /[(（](?<inner>[^()（）]*)[)）]\s*$/;
const SEGMENT_SPLIT_RE = /\s*[·•/|｜\-–—,，、]\s*/;

function trimSeparators(text: string): string {
  return text.replace(/^[·•:：\-–—./、\s]+/, "");
}

function trimEdgePunct(text: string): string {
  return text
    .trim()
    .replace(/^[.。、,，:：\-–—\s]+/, "")
    .replace(/[.。、,，:：\-–—\s]+$/, "");
}

/** 尾段括号的三种结果：没括号 / 内景·外景标记 / 时段（「道场（夜）」「旧城区天台(黄昏)」）。 */
type TrailingParen =
  | { kind: "none" }
  | { kind: "marker"; marker: string; rest: string }
  | { kind: "time"; rest: string; time: string };

/** 尾段括号：内容为内景 / 外景 → 标记；其它非空内容 → 时段；空括号当没括号。 */
function splitTrailingParen(tail: string): TrailingParen {
  const paren = TRAILING_PAREN_RE.exec(tail);
  if (!paren) {
    return { kind: "none" };
  }
  const inner = (paren.groups?.inner ?? "").trim();
  const rest = tail
    .slice(0, paren.index)
    .trim()
    .replace(/[.。、,，:：\-–—\s]+$/, "");
  if (MARKER_RE.test(inner)) {
    return { kind: "marker", marker: normalizeMarker(inner), rest };
  }
  if (inner !== "") {
    return { kind: "time", rest, time: inner };
  }
  return { kind: "none" };
}

/** 整段是不是一个纯时段词：单字时段（「夜」）或去掉时段词后只剩空白（「深夜」）。 */
function isPureTimeSegment(seg: string): boolean {
  if (SINGLE_TIME_WORDS.has(seg)) {
    return true;
  }
  return TIME_WORDS_RE.test(seg) && seg.replace(TIME_WORDS_RE, "").trim() === "";
}

/** 分隔段：`道场·夜` / `道场 / 深夜` / `内景·道场` —— 纯标记段记 marker、纯时段段记 time，其余拼回地点。 */
function splitSegments(
  markerRaw: string,
  tail: string,
): { changed: boolean; marker: string; rest: string; time: string } {
  const segments = tail.split(SEGMENT_SPLIT_RE).filter((seg) => seg !== "");
  if (segments.length <= 1) {
    return { changed: false, marker: markerRaw, rest: tail, time: "" };
  }
  let marker = markerRaw;
  let time = "";
  const rest: Array<string> = [];
  for (const seg of segments) {
    if (MARKER_RE.test(seg)) {
      marker = normalizeMarker(seg);
      continue;
    }
    if (time === "" && isPureTimeSegment(seg)) {
      time = seg;
      continue;
    }
    rest.push(seg);
  }
  return { changed: rest.length !== segments.length, marker, rest: rest.join("·"), time };
}

/** 整段里扫多字时段词（「黄昏的咖啡馆」）：命中给 { time, rest }，否则 null。 */
function scanTimeInText(tail: string): { rest: string; time: string } | null {
  const t = TIME_WORDS_RE.exec(tail);
  const word = t?.groups?.time;
  if (!t || word === undefined) {
    return null;
  }
  const rest = trimEdgePunct(tail.slice(0, t.index) + tail.slice(t.index + word.length));
  return { rest, time: word };
}

/** 场景标题 → 标记 / 地点 / 时段。地点是开放词表：标题尾段里的非时段文本就是地点
 *  （不再拿封闭词表去套）；括号里的内景 / 外景按标记算，其它括号内容按时段算。 */
export function extractLocationTime(
  markerRaw: string,
  tailRaw: string,
): { location: string; marker: string; time: string } {
  let marker = normalizeMarker(markerRaw);
  let tail = trimSeparators(tailRaw.trim());
  let time = "";
  const finish = (loc: string) => ({
    marker,
    location: normalizeLocationName(marker, loc),
    time,
  });
  if (tail === "") {
    return finish("");
  }
  // 标题里紧跟序号的内外景整词（「1-1 场景 内景 道场」）
  const lead = LEAD_MARKER_RE.exec(tail);
  if (lead?.groups?.rest !== undefined) {
    marker = normalizeMarker(tail.slice(0, 2));
    tail = lead.groups.rest.trim();
  }
  const paren = splitTrailingParen(tail);
  if (paren.kind === "marker") {
    marker = paren.marker;
    tail = paren.rest;
    if (tail === "") {
      return finish("");
    }
  } else if (paren.kind === "time") {
    time = paren.time;
    return finish(paren.rest);
  }
  const segments = splitSegments(marker, tail);
  if (segments.changed) {
    marker = segments.marker;
    time = segments.time;
    return finish(segments.rest);
  }
  const scanned = scanTimeInText(tail);
  if (scanned !== null) {
    time = scanned.time;
    return finish(scanned.rest);
  }
  return finish(tail);
}

function normalizeLocationName(marker: string, loc: string): string {
  const l = loc.trim();
  if (marker === "") {
    return l;
  }
  return l === "" ? marker : `${marker}·${l}`;
}

/** 从场景正文里读「**地点**：X」「时间：Y」字段（Markdown 加粗可省，到 `/` `|` `·` 括号或换行截断）。 */
export function extractBodyField(body: string, label: "地点" | "时间"): string {
  const re = new RegExp(
    `(?:^|[\\s/｜|·;；,，])\\*{0,2}${label}\\*{0,2}\\s*[:：]\\s*(?<value>[^/｜|·\\n（(]+)`,
  );
  const raw = re.exec(body)?.groups?.value ?? "";
  return raw
    .replaceAll(/\*+/g, "")
    .trim()
    .replace(/[。.;；]+$/, "");
}

export type ParsedScriptScenes = {
  scenes: Array<Scene>;
  warnings: Array<string>;
};

/** 剧本正文 → 场景数组 + 解析告警。
 *  标题识别与 `matchSceneHeading` 同源（Markdown # 前缀、中文数字、内外景标记都在）；
 *  地点 / 时段优先取正文「地点：…」「时间：…」字段，其次从标题尾段取（`场景N · 地点（时间）`
 *  / `道场·夜` / `道场（夜）`）；都没有才落「未指定」并记一条 warning。
 *  全文一个场景标题也没有时，回落到「按空行切段」并记一条 warning（旧行为，保留给粘贴的粗稿）。 */
export function parseScriptToScenes(
  raw: string,
  meta: Pick<ProjectMeta, "title" | "type" | "tone" | "logline">,
): ParsedScriptScenes {
  const text = raw.trim();
  if (text === "") {
    return { scenes: [], warnings: [] };
  }

  // 单句短想法 → 三幕模板（没有场景标题、也没有空行分段、也不到一行段落的长度）
  const lines = text.split(/\r?\n/);
  const hasHeading = lines.some((line) => matchSceneHeading(line) !== null);
  if (!hasHeading && !/\n\s*\n/.test(text) && text.length < 120) {
    return { scenes: expandIdea(text, meta), warnings: [] };
  }

  type Block = { body: string; heading: string; info: SceneHeadingInfo | null };
  const blocks: Array<Block> = [];
  const warnings: Array<string> = [];

  if (hasHeading) {
    let current: { bodyLines: Array<string>; info: SceneHeadingInfo } | null = null;
    const flush = () => {
      if (current !== null) {
        blocks.push({
          body: current.bodyLines.join("\n").trim(),
          heading: current.info.heading,
          info: current.info,
        });
      }
    };
    for (const line of lines) {
      const info = matchSceneHeading(line);
      if (info !== null) {
        flush();
        current = { bodyLines: [], info };
      } else if (current !== null) {
        current.bodyLines.push(line);
      }
      // 第一个场景标题之前的内容（剧本标题 / 人物表 / 分隔线）不属于任何场景，跳过。
    }
    flush();
  } else {
    // 没有任何场景标题：按空行切段（旧行为），并用告警说明标题没被认出来。
    const paragraphs = text
      .split(/\n\s*\n+/)
      .map((block) => block.trim())
      .filter((block) => block !== "");
    for (const [i, block] of paragraphs.entries()) {
      const blockLines = block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
      const first = blockLines[0] ?? "";
      const rest = blockLines.slice(1).join("\n").trim();
      blocks.push({
        body: rest === "" ? first : rest,
        heading: `场景${i + 1} · ${first.slice(0, 12)}`,
        info: null,
      });
    }
    warnings.push(
      `未识别到场景标题（期望「## 场景N · 地点（时间）」「第N场 …」「N-N 场景 内/外 地点（时间）」），已按空行切成 ${blocks.length} 段`,
    );
  }

  const scenes = blocks.map((block) => {
    const headingMeta =
      block.info === null
        ? { location: "", marker: "", time: "" }
        : extractLocationTime(block.info.marker, block.info.tail);
    const bodyLoc = extractBodyField(block.body, "地点");
    const bodyTime = extractBodyField(block.body, "时间");
    const scannedTime = TIME_WORDS_RE.exec(block.body)?.groups?.time ?? "";
    const hint = LOCATION_HINT_RE.exec(block.body)?.groups?.place ?? "";
    const location = bodyLoc || headingMeta.location || hint || "未指定";
    const time = bodyTime || headingMeta.time || scannedTime || "未指定";
    if (block.info !== null) {
      const missing = [location === "未指定" ? "地点" : "", time === "未指定" ? "时段" : ""].filter(
        (part) => part !== "",
      );
      if (missing.length > 0) {
        warnings.push(
          `场景「${block.heading}」未解析出${missing.join("与")}（在标题写「地点（时间）」或正文写「地点：…」「时间：…」）`,
        );
      }
    }
    const action = block.body === "" ? block.heading : block.body;
    return {
      id: uid("scene"),
      heading: block.heading,
      location,
      time,
      action,
      dialogue: "",
      shotCount: estimateShots(action),
    };
  });
  return { scenes, warnings };
}

/** 兼容入口：只要场景数组（告警丢弃）。需要告警的调用方用 `parseScriptToScenes`。 */
export function parseIdeaToScenes(
  raw: string,
  meta: Pick<ProjectMeta, "title" | "type" | "tone" | "logline">,
): Array<Scene> {
  return parseScriptToScenes(raw, meta).scenes;
}

/* 依据项目基调，把一句 logline 扩写成 3 个节拍的场景。 */
function expandIdea(
  idea: string,
  meta: Pick<ProjectMeta, "title" | "type" | "tone" | "logline">,
): Array<Scene> {
  const tone = meta.tone || "温暖治愈";
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  const type = meta.type || "short_video";
  const base = idea.replace(/[。.！!？?\s]+$/, "");

  const template: ReadonlyArray<Omit<Scene, "id">> = [
    {
      heading: "场景1 · 开端",
      location: "室内",
      time: "白天",
      action: `镜头缓缓推进，${base}。环境氛围${tone}，用光影交代人物处境。`,
      dialogue: ``,
      shotCount: 2,
    },
    {
      heading: "场景2 · 发展",
      location: "室外",
      time: "黄昏",
      action: `冲突浮现，${base}的转折点在${tone}的基调中展开，人物做出关键选择。`,
      dialogue: ``,
      shotCount: 3,
    },
    {
      heading: "场景3 · 高潮/结尾",
      location: "室内",
      time: "夜晚",
      action: `情绪到达顶点，${base}迎来收束，留下余韵。`,
      dialogue: ``,
      shotCount: 2,
    },
  ];

  void type;
  // 逐字段展开而不是 `{ id, ...t }` 一把梭：Scene 未来加字段时，这里少给一个
  // tsc 会立刻报缺属性——把「新字段是否需要在预制模板里给个默认」这道问题
  // 留在编译器手里，而不是等运行时用到才发现是 undefined。
  return template.map((t) => ({
    id: uid("scene"),
    heading: t.heading,
    location: t.location,
    time: t.time,
    action: t.action,
    dialogue: t.dialogue,
    shotCount: t.shotCount,
  }));
}

function estimateShots(text: string): number {
  const len = text.length;
  if (len < 40) {
    return 1;
  }
  if (len < 100) {
    return 2;
  }
  if (len < 200) {
    return 3;
  }
  return 4;
}
