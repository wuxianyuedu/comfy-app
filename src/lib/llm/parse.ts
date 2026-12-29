/**
 * 从 LLM 的回复里抽出一个 JSON 值 —— 回复可能被 Markdown 代码围栏包着，
 * 也可能前后夹着散文。兜底做法是扫描第一个 `[` 或 `{`，
 * 以及与之配对的最后一个 `]` 或 `}`。
 */
import { parseJsonUnknown } from "~/lib/core/json-parse";

export function extractJson(text: string): unknown {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  let trimmed = (text ?? "").trim();

  if (!trimmed) {
    throw new Error("LLM 返回为空");
  }

  // 去掉 ```json ... ``` 这类代码围栏

  const fence = /```(?:json)?\s*(?<body>[\s\S]*?)```/i.exec(trimmed);

  if (fence) {
    trimmed = fence.groups?.["body"]?.trim() ?? "";
  }

  const start = trimmed.search(/[[{]/);

  const end = Math.max(trimmed.lastIndexOf("]"), trimmed.lastIndexOf("}"));

  if (start >= 0 && end > start) {
    trimmed = trimmed.slice(start, end + 1);
  }

  return parseJsonUnknown(trimmed, "LLM 回包");
}

/* 与 extractJson 相同，但一定返回数组（否则抛错）。 */
export function extractJsonArray(text: string): Array<unknown> {
  const value = extractJson(text);

  if (!Array.isArray(value)) {
    throw new Error("LLM 未返回数组");
  }

  return value;
}
