/**
 * `json-parse.ts` —— 「进程输出 / 文件 / 模型回包」这类外部 JSON 来源的统一解析出口。
 *
 * 与 `~/server/db/json-columns` 的分工：那边管库里的 JSON 列（有列名与行标识），
 * 这边管库外的文本来源（有来源说明）。两者都遵守同一条边界纪律（§5 ⑤）：
 * **边界没按 schema 解析就把类型当真的** —— 解析失败带来源抛出，不回落默认值。
 *
 * 错误文案只带来源与字符数，不回显内容：这些文本里常有模型回包 / 命令行输出，
 * 内容可能夹着密钥（硬规则 17）。
 */
import type { ZodType } from "zod";

import { errorMessage } from "~/lib/error-message";

/** 把 JSON 文本解析成 `unknown`；失败抛带来源的错误。 */
export function parseJsonUnknown(text: string, source: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(
      `${source}：不是合法 JSON（${text.length} 字符）：${errorMessage(error, "解析失败")}`,
      {
        cause: error,
      },
    );
  }
}

/** 尽力解析成 `unknown`；不是合法 JSON 时返回 `undefined`（调用方自行决定容错）。 */
export function tryParseJsonUnknown(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 解析 JSON 文本并按 `schema` 校验；任一步失败都抛带来源的错误。 */
export function parseJsonText<T>(text: string, schema: ZodType<T>, source: string): T {
  const parsed = parseJsonUnknown(text, source);
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`${source}：形状不合法：${result.error.message}`, { cause: result.error });
  }
  return result.data;
}
