/* sequential-await: 场景批次必须按顺序串行调用模型，后续批次依赖前一批前情摘要并顺序合并结果 */
import type { Scene, ProjectMeta, ProjectType } from "./types";
import {
  buildSceneFromBlock,
  extractMeta,
  matchSceneHeading,
  splitSceneBlocks,
} from "./script-parser-heading";
import { DEFAULT_FILM_OUTPUT_SPEC } from "~/lib/film/film-output";
import { nextId } from "~/lib/unique-id";
import { clampText } from "~/lib/text-clamp";

/* 场景 / 分镜 id 走全库唯一出口（规范 16 §16.2.4.36）—— 收口前这里是
 * 「时间戳 + 模块级计数器」，与另几处（日志 / 消息中心 / 画布节点）各写一份。 */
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
export type ParseIdeaResult = {
  parseWarnings: Array<string>;
  scenes: Array<Scene>;
};

export function parseIdeaToScenesDetailed(
  idea: string,
  meta: Pick<ProjectMeta, "title" | "type" | "tone" | "logline">,
): ParseIdeaResult {
  const text = idea.trim();
  if (!text) {
    return {
      scenes: expandIdea(meta.logline || meta.title || "一个关于成长与选择的故事", meta),
      parseWarnings: [],
    };
  }
  const blocks = splitSceneBlocks(text);
  const parsed: Array<ReturnType<typeof buildSceneFromBlock>> = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const item = buildSceneFromBlock(blocks[index] ?? "", index);
    if (item.scene.description.trim().length > 0 || item.scene.heading.trim().length > 0) {
      parsed.push(item);
    }
  }
  const headingCount = blocks.filter((block) => {
    const first =
      block
        .split(/\n+/)
        .map((l) => l.trim())
        .find(Boolean) ?? "";
    return matchSceneHeading(first) !== null;
  }).length;
  if (headingCount > 0 && parsed.length > 0) {
    const scenes = parsed.map((item) => item.scene);
    const parseWarnings = parsed.flatMap((item) => (item.warning ? [item.warning] : []));
    if (headingCount !== blocks.length) {
      parseWarnings.push(
        `检测到 ${blocks.length} 段内容，其中 ${headingCount} 段可识别为场景标题；未识别段已按兜底场景导入`,
      );
    }
    return { scenes, parseWarnings };
  }
  if (text.length < 24 && !/[。！？!?\n]/.test(text)) {
    return { scenes: expandIdea(text, meta), parseWarnings: [] };
  }
  const metaLine = extractMeta(text);
  const parts = text
    .split(/\n{2,}|(?<=[。！？!?])\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 6);
  const chunks = parts.length > 0 ? parts : [text];
  const scenes = chunks.slice(0, 6).map((chunk, i) => ({
    id: nextId("scene_"),
    heading: `场景${i + 1}`,
    location: metaLine.location,
    time: metaLine.time,
    description: chunk,
    characters: [],
    shots: [],
  }));
  const parseWarnings =
    blocks.length > 0
      ? [
          "未识别到可解析的场景标题（支持“## 场景N · 地点（时间）/场景1/第1场/1-1/INT./EXT.”），已按段落兜底拆分",
        ]
      : [];
  return { scenes, parseWarnings };
}

export function parseIdeaToScenes(
  idea: string,
  meta: Pick<ProjectMeta, "title" | "type" | "tone" | "logline">,
): Array<Scene> {
  return parseIdeaToScenesDetailed(idea, meta).scenes;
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
    id: nextId("scene_"),
    heading: t.heading,
    location: t.location,
    time: t.time,
    action: t.action,
    dialogue: t.dialogue,
    shotCount: t.shotCount,
  }));
}

export function emptyProject(type: ProjectType = "short_video"): ProjectMeta {
  return {
    title: "未命名项目",
    type,
    tone: "",
    logline: "",
    output: { ...DEFAULT_FILM_OUTPUT_SPEC },
  };
}

/* ── 长剧本按场景分批 ───────────────────────────────────────
 * 模型输入不再按字符硬切：先按场景标题把剧本切块，再按字符预算把完整场景
 * 装进同一批（不拆场景）；单场就超预算时只送该场前 N 字，并停止后续场景 + 给出可见提示。 */

export const SCRIPT_EXTRACTION_MAX_CHARS = 8000;

export type ScriptSceneChunk = {
  heading: string;
  /** 1-based 场次序号（按场景标题出现顺序）。 */
  order: number;
  text: string;
};

export type ScriptExtractionBatch = {
  /** 本批包含的场景序号，例如 [1, 2] 或 [6]。 */
  label: string;
  previousSummary: string;
  sceneOrders: Array<number>;
  text: string;
};

export type ScriptExtractionPlan = {
  batches: Array<ScriptExtractionBatch>;
  /** 未处理场景的序号（超长截断后一律为空或后缀场景）。 */
  notice: string;
  processedScenes: number;
  totalScenes: number;
  truncatedScene: number | null;
  unprocessedScenes: Array<number>;
};

/** 按场景标题把剧本切成场景块；无标题的整篇视为「未命名场景」。 */
export function splitScriptScenes(script: string): Array<ScriptSceneChunk> {
  if (script.trim() === "") {
    return [];
  }
  const lines = script.split(/\r?\n/);
  const blocks: Array<{ heading: string; lines: Array<string> }> = [];
  const preamble: Array<string> = [];
  let current: { heading: string; lines: Array<string> } | null = null;
  for (const line of lines) {
    const heading = matchSceneHeading(line);
    if (heading !== null) {
      if (current !== null) {
        blocks.push(current);
      }
      current = { heading: heading.heading, lines: [line] };
    } else if (current === null) {
      preamble.push(line);
    } else {
      current.lines.push(line);
    }
  }
  if (current !== null) {
    blocks.push(current);
  }
  if (blocks.length === 0) {
    return [{ heading: "未命名场景", order: 1, text: script.trim() }];
  }
  const preambleText = preamble.join("\n").trim();
  return blocks.map((block, index) => ({
    heading: block.heading,
    order: index + 1,
    text:
      index === 0 && preambleText !== ""
        ? `${preambleText}\n\n${block.lines.join("\n")}`.trim()
        : block.lines.join("\n").trim(),
  }));
}

/** 上一场景的两句话梗概（确定性摘要，不再额外调一次模型）。 */
function summarizeSceneContext(scene: ScriptSceneChunk): string {
  const lines = scene.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const hasHeadingLine = lines[0]?.replace(/^#{1,6}\s*/, "").trim() === scene.heading;
  const body = (hasHeadingLine ? lines.slice(1) : lines).join(" ");
  if (body === "") {
    return scene.heading;
  }
  const sentences = body
    .split(/(?<=[。！？!?])/)
    .map((part) => part.trim())
    .filter(Boolean);
  const picked = sentences.slice(0, 2).join("") || body;
  const clipped = clampText(picked, { maxLength: 200 });
  return `${scene.heading}：${clipped}`;
}

function sceneRangeLabel(orders: ReadonlyArray<number>): string {
  const first = orders[0] ?? 0;
  const last = orders.at(-1) ?? first;
  return first === last ? `第 ${first} 场` : `第 ${first}-${last} 场`;
}

function buildScriptExtractionNotice(input: {
  budget: number;
  processedScenes: number;
  totalScenes: number;
  truncatedScene: number | null;
  unprocessedScenes: Array<number>;
}): string {
  if (input.truncatedScene === null) {
    return "";
  }
  const { budget, processedScenes, totalScenes, truncatedScene, unprocessedScenes } = input;
  const prefix = `剧本超长：第 ${truncatedScene} 场单场超过单次上限 ${budget} 字，仅处理该场前 ${budget} 字`;
  const processed = `只处理了前 ${processedScenes} 个场景（共 ${totalScenes} 场）`;
  if (unprocessedScenes.length === 0) {
    return `${prefix}；${processed}`;
  }
  return `${prefix}；第 ${truncatedScene} 场之后未处理（未处理第 ${unprocessedScenes.join("、")} 场，${processed}）`;
}

type DraftBatch = {
  previousSummary: string;
  sceneOrders: Array<number>;
  texts: Array<string>;
};

/** 把剧本按场景装批：全程不拆场景；单场超预算则截断该场并停止后续场景。 */
export function planScriptExtraction(
  script: string,
  maxChars: number = SCRIPT_EXTRACTION_MAX_CHARS,
): ScriptExtractionPlan {
  const scenes = splitScriptScenes(script);
  const budget = maxChars > 0 ? maxChars : SCRIPT_EXTRACTION_MAX_CHARS;
  const drafts: Array<DraftBatch> = [];
  let current: DraftBatch | null = null;
  let currentChars = 0;
  let truncatedScene: number | null = null;
  let unprocessedScenes: Array<number> = [];
  const flush = () => {
    if (current !== null) {
      drafts.push(current);
      current = null;
      currentChars = 0;
    }
  };
  for (const [i, scene] of scenes.entries()) {
    const previous = scenes[i - 1];
    const previousSummary = previous === undefined ? "" : summarizeSceneContext(previous);
    if (scene.text.length > budget) {
      flush();
      drafts.push({
        previousSummary,
        sceneOrders: [scene.order],
        texts: [scene.text.slice(0, budget)],
      });
      truncatedScene = scene.order;
      unprocessedScenes = scenes.slice(i + 1).map((item) => item.order);
      break;
    }
    const separator = current === null ? 0 : 2;
    if (current !== null && currentChars + separator + scene.text.length > budget) {
      flush();
    }
    if (current === null) {
      current = { previousSummary, sceneOrders: [], texts: [] };
      currentChars = 0;
    }
    current.sceneOrders.push(scene.order);
    current.texts.push(scene.text);
    currentChars += (current.texts.length > 1 ? 2 : 0) + scene.text.length;
  }
  flush();
  const batches = drafts.map((draft) => ({
    label: sceneRangeLabel(draft.sceneOrders),
    previousSummary: draft.previousSummary,
    sceneOrders: draft.sceneOrders,
    text: draft.texts.join("\n\n"),
  }));
  const processedScenes = batches.reduce((sum, batch) => sum + batch.sceneOrders.length, 0);
  return {
    batches,
    notice: buildScriptExtractionNotice({
      budget,
      processedScenes,
      totalScenes: scenes.length,
      truncatedScene,
      unprocessedScenes,
    }),
    processedScenes,
    totalScenes: scenes.length,
    truncatedScene,
    unprocessedScenes,
  };
}

export type ScriptBatchRunMeta = {
  batchCount: number;
  batchNumber: number;
  label: string;
};

/** 顺序跑每一批并拼接结果；返回批次计划（含截断提示）。 */
export async function runScriptExtraction<T>(
  script: string,
  runBatch: (batch: ScriptExtractionBatch, meta: ScriptBatchRunMeta) => Promise<Array<T>>,
  maxChars: number = SCRIPT_EXTRACTION_MAX_CHARS,
): Promise<{ items: Array<T>; plan: ScriptExtractionPlan }> {
  const plan = planScriptExtraction(script, maxChars);
  const items: Array<T> = [];
  for (let i = 0; i < plan.batches.length; i++) {
    const batch = plan.batches[i];
    if (batch === undefined) {
      continue;
    }
    const part = await runBatch(batch, {
      batchCount: plan.batches.length,
      batchNumber: i + 1,
      label: batch.label,
    });
    items.push(...part);
  }
  return { items, plan };
}

function normalizeHeadingKey(text: string): string {
  return text.replaceAll(/\s+/g, "").toLowerCase();
}

/** 按镜头记录的 sceneHeading 找对应剧本场景块（供评审按当前场景取上下文）。 */
export function findScriptSceneByHeading(script: string, heading: string): ScriptSceneChunk | null {
  const target = normalizeHeadingKey(heading);
  if (target === "") {
    return null;
  }
  const scenes = splitScriptScenes(script);
  return (
    scenes.find((scene) => normalizeHeadingKey(scene.heading) === target) ??
    scenes.find((scene) => {
      const key = normalizeHeadingKey(scene.heading);
      return key.includes(target) || target.includes(key);
    }) ??
    null
  );
}

export { nextId as workshopUid };
