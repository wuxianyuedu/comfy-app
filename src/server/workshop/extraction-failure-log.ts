// ── 工坊模型提取失败：把原始回包写进提取日志（generation-log 一族）──
// 失败时调用方拿到的不能只有一句「不是合法 JSON」：原始回包落盘，回包/错误
// 带上日志指针；MCP 错误信封会把 logPointer 透出为 extractionLog。
import { errorMessage } from "~/lib/error-message";
import {
  appendGenerationLogs,
  workshopGenerationLogPointer,
} from "~/lib/workshop/generation-log.server";
import type { GenerationLogStage } from "~/lib/workshop/generation-log";

export class ExtractionFailureError extends Error {
  readonly logPointer: string;

  constructor(message: string, logPointer: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ExtractionFailureError";
    this.logPointer = logPointer;
  }
}

export type ExtractionFailureContext = {
  projectId?: string | undefined;
  sessionId?: string | undefined;
};

/** 追加「原始回包 + 错误」两条提取日志，返回日志指针（落盘失败也返回指针）。 */
export async function logExtractionFailure(input: {
  context?: ExtractionFailureContext | undefined;
  error: unknown;
  rawText: string;
  stage: GenerationLogStage;
}): Promise<string> {
  const pointer = workshopGenerationLogPointer();
  const scope = [
    input.context?.sessionId ? `session=${input.context.sessionId}` : "",
    input.context?.projectId ? `project=${input.context.projectId}` : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
  const prefix = scope === "" ? "" : `${scope} `;
  const message = errorMessage(input.error, "提取失败");
  await appendGenerationLogs(input.stage, [
    {
      detail: input.rawText,
      kind: "output",
      summary: `${prefix}模型原始回包（${input.rawText.length} 字符）`,
      ts: Date.now(),
    },
    {
      kind: "error",
      summary: `${prefix}${message}`,
      ts: Date.now(),
    },
  ]);
  return pointer;
}
