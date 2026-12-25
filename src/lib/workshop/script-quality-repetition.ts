/**
 * 剧本重复度确定性检查（纯函数）：按字符二元组 Jaccard 重合率识别段落与台词的近重复。
 */
import { matchSceneHeading } from "./script-parser";
import { dialogueContentOf, isDialogueLine, normalizeText } from "./script-quality-text";

type RepetitionUnit = {
  excerpt: string;
  kind: "dialogue" | "paragraph";
  normalized: string;
};

export type ScriptRepetitionFinding = {
  issues: Array<string>;
  note: string;
  score: number;
};

function splitParagraphUnits(line: string): Array<string> {
  if (line.length <= 240) {
    return [line];
  }
  const sentences = line
    .split(/(?<=[。！？!?；;])/u)
    .map((piece) => piece.trim())
    .filter(Boolean);
  return sentences.length > 1 ? sentences : [line];
}

function collectRepetitionUnits(script: string): Array<RepetitionUnit> {
  const units: Array<RepetitionUnit> = [];
  for (const rawLine of script.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || matchSceneHeading(line) !== null) {
      continue;
    }
    if (isDialogueLine(line)) {
      const content = dialogueContentOf(line);
      const normalized = normalizeText(content);
      if (normalized.length >= 8) {
        units.push({ excerpt: content.slice(0, 32), kind: "dialogue", normalized });
      }
    } else {
      for (const piece of splitParagraphUnits(line)) {
        const normalized = normalizeText(piece);
        if (normalized.length >= 12) {
          units.push({ excerpt: piece.slice(0, 32), kind: "paragraph", normalized });
        }
      }
    }
    if (units.length >= 500) {
      break;
    }
  }
  return units;
}

function bigrams(value: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < value.length - 1; i += 1) {
    out.add(value.slice(i, i + 2));
  }
  return out;
}

function bigramSimilarity(a: string, b: string): number {
  if (a === b) {
    return 1;
  }
  const ga = bigrams(a);
  const gb = bigrams(b);
  if (ga.size === 0 || gb.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const gram of ga) {
    if (gb.has(gram)) {
      shared += 1;
    }
  }
  return shared / (ga.size + gb.size - shared);
}

type RepetitionPair = {
  excerpt: string;
  first: number;
  kind: RepetitionUnit["kind"];
  second: number;
  similarity: number;
};

function repetitionPairs(units: ReadonlyArray<RepetitionUnit>): Array<RepetitionPair> {
  const pairs: Array<RepetitionPair> = [];
  for (let i = 0; i < units.length; i += 1) {
    const first = units[i];
    if (first === undefined) {
      continue;
    }
    for (let j = i + 1; j < units.length; j += 1) {
      const second = units[j];
      if (second === undefined || second.kind !== first.kind) {
        continue;
      }
      const similarity = bigramSimilarity(first.normalized, second.normalized);
      if (similarity >= 0.45) {
        pairs.push({
          excerpt: first.excerpt,
          first: i,
          kind: first.kind,
          second: j,
          similarity,
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity);
}

/** 对剧本做重复度打分（1~5）：>=0.6 判近重复并低分，轻度相似（0.45~0.6）记 4 分。 */
export function analyzeScriptRepetition(script: string): ScriptRepetitionFinding {
  const units = collectRepetitionUnits(script);
  if (units.length < 2) {
    return { issues: [], note: "未发现重复段落或台词", score: 5 };
  }
  const pairs = repetitionPairs(units);
  const nearPairs = pairs.filter((pair) => pair.similarity >= 0.6);
  const mildPairs = pairs.filter((pair) => pair.similarity < 0.6);
  if (nearPairs.length === 0) {
    const score = mildPairs.length > 0 ? 4 : 5;
    const note =
      mildPairs.length > 0
        ? `有 ${mildPairs.length} 处轻度相似表达（最高 ${Math.round((mildPairs[0]?.similarity ?? 0) * 100)}%），可酌情精简`
        : "未发现重复段落或台词";
    return { issues: [], note, score };
  }
  const totalChars = units.reduce((sum, unit) => sum + unit.normalized.length, 0);
  const repeatedIndexes = new Set<number>();
  for (const pair of nearPairs) {
    repeatedIndexes.add(pair.second);
  }
  const repeatedChars = [...repeatedIndexes].reduce(
    (sum, index) => sum + (units[index]?.normalized.length ?? 0),
    0,
  );
  const repeatedRatio = totalChars === 0 ? 0 : repeatedChars / totalChars;
  const top = nearPairs[0];
  const topPct = Math.round((top?.similarity ?? 0) * 100);
  const ratioPct = Math.round(repeatedRatio * 100);
  const score =
    repeatedRatio >= 0.3 || nearPairs.length >= 3 || (topPct >= 95 && repeatedRatio >= 0.15)
      ? 1
      : 2;
  const examples = nearPairs
    .slice(0, 2)
    .map(
      (pair) =>
        `${pair.kind === "dialogue" ? "台词" : "段落"} ${pair.first + 1} 与 ${pair.second + 1} 相似度 ${Math.round(pair.similarity * 100)}%（「${pair.excerpt}…」）`,
    )
    .join("；");
  const note = `检测到 ${nearPairs.length} 组高度重复内容（重复占比约 ${ratioPct}%）：${examples}`;
  return {
    issues: [`重复度低：${note}，请删除或合并重复内容，补新的动作或信息`],
    note,
    score,
  };
}
