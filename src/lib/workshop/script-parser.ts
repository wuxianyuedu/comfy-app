/* sequential-await: 场景批次必须按顺序串行调用模型，后续批次依赖前一批前情摘要并顺序合并结果 */
import type { ProjectMeta, ProjectType } from "./types";
import { DEFAULT_FILM_OUTPUT_SPEC } from "~/lib/film/film-output";
import { clampText } from "~/lib/text-clamp";
import { matchSceneHeading } from "./script-scene-parse";

/* 场景标题识别、地点 / 时段提取与「剧本正文 → 场景数组」拆到 `script-scene-parse`；
 * 这里按原路径转出，既有导入面零改动。 */
export {
  matchSceneHeading,
  parseIdeaToScenes,
  parseScriptToScenes,
  type ParsedScriptScenes,
  type SceneHeadingInfo,
  uid as workshopUid,
} from "./script-scene-parse";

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
