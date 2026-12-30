/**
 * 从 LLM 的回复里抽出一个 JSON 值 —— 回复可能被 Markdown 代码围栏包着，
 * 也可能前后夹着散文、连续输出多段 JSON，或者被 maxTokens 截断。
 *
 * 抽取口径：字符串感知的括号深度扫描，取第一个完整且能被 JSON.parse 的
 * 值；后续完整值作为分段结果返回（数组抽取按段合并）。扫描到文件末尾仍
 * 未闭合时识别为截断，给出可行动的错误文案，而不是笼统的「不是合法 JSON」。
 */
import { errorMessage } from "~/lib/error-message";
import { parseJsonUnknown } from "~/lib/core/json-parse";

type ScanResult =
  | { end: number; kind: "complete" }
  | { kind: "incomplete" }
  | { end: number; kind: "invalid" };

function scanJsonCandidate(text: string, start: number): ScanResult {
  const stack: Array<string> = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "}" : "]");
      continue;
    }
    if (ch === "}" || ch === "]") {
      const expected = stack.pop();
      if (expected !== ch) {
        return { kind: "invalid", end: i + 1 };
      }
      if (stack.length === 0) {
        return { kind: "complete", end: i + 1 };
      }
    }
  }
  return { kind: "incomplete" };
}

function nextJsonStart(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{" || ch === "[") {
      return i;
    }
  }
  return -1;
}

function truncatedError(charCount: number): Error {
  return new Error(`LLM 回包在 ${charCount} 字符处被截断，请提高 maxTokens 或缩短输入`);
}

export type ExtractedJson = {
  notice: string;
  segments: Array<unknown>;
  value: unknown;
};

/** 抽取所有完整的顶层 JSON 值（字符串内的括号不参与配对）。 */
export function extractJsonResult(text: string): ExtractedJson {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const trimmed = (text ?? "").trim();
  if (!trimmed) {
    throw new Error("LLM 返回为空");
  }

  const segments: Array<unknown> = [];
  let sawIncomplete = false;
  let sawStart = false;
  let lastParseError: unknown;
  let cursor = 0;

  while (cursor < trimmed.length) {
    const start = nextJsonStart(trimmed, cursor);
    if (start < 0) {
      break;
    }
    sawStart = true;
    const scan = scanJsonCandidate(trimmed, start);
    if (scan.kind === "incomplete") {
      sawIncomplete = true;
      break;
    }
    if (scan.kind === "invalid") {
      cursor = Math.max(scan.end, start + 1);
      continue;
    }
    const candidate = trimmed.slice(start, scan.end);
    try {
      segments.push(JSON.parse(candidate) as unknown);
    } catch (error) {
      /* catch-ignore: 该候选不是合法 JSON，记下原因后继续扫描后续候选 */
      lastParseError = error;
    }
    cursor = Math.max(scan.end, start + 1);
  }

  if (segments.length === 0) {
    if (sawIncomplete) {
      throw truncatedError(trimmed.length);
    }
    if (sawStart) {
      throw new Error(
        `LLM 回包：不是合法 JSON（${trimmed.length} 字符）：${errorMessage(lastParseError, "解析失败")}`,
        { cause: lastParseError },
      );
    }
    return { notice: "", segments: [], value: parseJsonUnknown(trimmed, "LLM 回包") };
  }

  const notice = segments.length > 1 ? `LLM 回包包含 ${segments.length} 段 JSON，已取第一段` : "";
  return { notice, segments, value: segments[0] };
}

export function extractJson(text: string): unknown {
  return extractJsonResult(text).value;
}

/** 抽取全部完整 JSON 值；用于需要按段合并的数组抽取。 */
export function extractJsonSegments(text: string): Array<unknown> {
  return extractJsonResult(text).segments;
}

export type ExtractedJsonArray = {
  items: Array<unknown>;
  notice: string;
};

/** 与 extractJson 相同，但一定返回数组（多段数组按顺序合并）。 */
export function extractJsonArrayWithNotice(text: string): ExtractedJsonArray {
  const { notice, segments } = extractJsonResult(text);
  const arrays = segments.filter((segment): segment is Array<unknown> => Array.isArray(segment));
  if (arrays.length === 0) {
    throw new Error("LLM 未返回数组");
  }
  const merged = arrays.flat();
  const mergeNotice =
    segments.length > 1 && arrays.length > 1
      ? `LLM 回包包含 ${segments.length} 段 JSON，已合并数组`
      : notice;
  return { items: merged, notice: mergeNotice };
}

export function extractJsonArray(text: string): Array<unknown> {
  return extractJsonArrayWithNotice(text).items;
}
