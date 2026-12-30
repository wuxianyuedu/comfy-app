/**
 * MCP 工具错误出口（单一信封）。
 *
 * 三族工具此前失败形状各不相同：抛错族只有 SDK 的裸文本且丢掉 cause；
 * 媒体族把 `{ status: "failed" }` 当成功载荷；codefilm 族回 `{ ok: false }`
 * 但不置 `isError`。这里在 `registerTool` 外层统一收口：
 *   - 抛错 / 返回失败载荷都补齐稳定 `code`、保留原有 JSON 字段、置 `isError: true`；
 *   - 沿 `cause` 取最底层消息并抹掉 SQL / 绑定参数（见 `rootErrorMessage`）；
 *   - 每次失败 `logger.error` 落一行（只带工具名 / code / 可读消息，不落参数）。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { logger } from "~/lib/core/logger";
import { rootErrorMessage, sanitizeErrorMessage } from "~/lib/error-message";
import { asRecord, isPlainRecord, isUnknownArray } from "~/lib/is-record";
import { withBridgeActorTag } from "~/server/workshop/bridge-actor";

export const MCP_TOOL_ERROR_CODES = [
  "DB_SCHEMA_STALE",
  "DB_QUERY_FAILED",
  "LLM_NOT_CONFIGURED",
  "NOT_FOUND",
  "VALIDATION",
  "EXECUTOR_UNAVAILABLE",
  "CONFLICT",
  "EXECUTION_FAILED",
] as const;

export type McpToolErrorCode = (typeof MCP_TOOL_ERROR_CODES)[number];

function isMcpToolErrorCode(value: unknown): value is McpToolErrorCode {
  return (MCP_TOOL_ERROR_CODES as ReadonlyArray<unknown>).includes(value);
}

const DB_SCHEMA_RE =
  /(?:库结构陈旧|库结构未就绪|数据库结构正在同步|schema\s*(?:stale|missing|not ready|syncing)|no such table|no such column|has no column named|table .* doesn't exist)/i;
const LLM_CONFIG_RE =
  /(?:尚未配置生效模型|模型未配置|未配置[^。；\n]{0,24}模型|多模态[^。；\n]{0,16}未配置|llm[^。；\n]{0,16}未配置|no effective model)/i;
const UNAVAILABLE_RE =
  /(?:未接入|未实现|执行器不支持|当前媒体执行器不支持|需要应用内?媒体执行器|media executor)/i;
const NOT_FOUND_RE = /(?:不存在|not\s*found|does not exist|ENOENT|no such file)/i;
const VALIDATION_RE =
  /(?:需要|不能|只能|不合法|无效|必须|缺少|必填|禁止|invalid|required|validation|不在词表|空值)/i;
const CONFLICT_RE = /(?:conflict|冲突|already exists|已存在)/i;
const DB_QUERY_RE =
  /(?:failed query|drizzle|sqlite|constraint failed|foreign key|unique constraint)/i;

const SQL_WRAPPER_MARKER = "failed query:";
const SQL_STATEMENT_RE =
  /\b(?:insert\s+into|update\s+\S+\s+set|delete\s+from|select\s+[\s\S]*?\s+from|create\s+table|alter\s+table|drop\s+table)\b/i;

function messageOf(error: unknown): string {
  if (typeof error === "string") {
    return error;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

/** 收集错误链上的 name / code / message，用于分类（顶层 SQL 包装 + 底层原因都看）。 */
function errorSignals(error: unknown): string {
  const seen = new Set<unknown>();
  const parts: Array<string> = [];
  let current: unknown = error;
  let depth = 0;
  while (current !== undefined && current !== null && depth < 12 && !seen.has(current)) {
    seen.add(current);
    parts.push(messageOf(current));
    if (typeof current === "object") {
      const record = asRecord(current);
      if (record) {
        if (typeof record["name"] === "string") {
          parts.push(record["name"]);
        }
        if (typeof record["code"] === "string") {
          parts.push(record["code"]);
        }
        current = record["cause"];
      }
    } else {
      current = undefined;
    }
    depth += 1;
  }
  return parts.filter((part) => part.length > 0).join(" | ");
}

function classifyText(text: string): McpToolErrorCode {
  if (DB_SCHEMA_RE.test(text)) {
    return "DB_SCHEMA_STALE";
  }
  if (LLM_CONFIG_RE.test(text)) {
    return "LLM_NOT_CONFIGURED";
  }
  if (UNAVAILABLE_RE.test(text)) {
    return "EXECUTOR_UNAVAILABLE";
  }
  if (NOT_FOUND_RE.test(text)) {
    return "NOT_FOUND";
  }
  if (VALIDATION_RE.test(text)) {
    return "VALIDATION";
  }
  if (CONFLICT_RE.test(text)) {
    return "CONFLICT";
  }
  if (DB_QUERY_RE.test(text)) {
    return "DB_QUERY_FAILED";
  }
  return "EXECUTION_FAILED";
}

/** 抛错分类：显式已知 code 优先，其次按错误链信号分类。 */
export function classifyToolError(
  error: unknown,
  message = rootErrorMessage(error, "工具执行失败"),
): McpToolErrorCode {
  if (typeof error === "object" && error !== null) {
    const own = asRecord(error);
    if (own && isMcpToolErrorCode(own["code"])) {
      return own["code"];
    }
    if (own?.["name"] === "ZodError") {
      return "VALIDATION";
    }
  }
  return classifyText(`${message} | ${errorSignals(error)}`);
}

function logToolError(
  tool: string,
  code: McpToolErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): void {
  logger.error(
    {
      tool,
      code,
      error: message,
      ...extra,
    },
    "MCP 工具执行失败",
  );
}

type ToolContent = Array<unknown>;

function jsonTextPart(envelope: Record<string, unknown>): Record<string, unknown> {
  return { type: "text", text: JSON.stringify(envelope, null, 2) };
}

function failureResult(
  tool: string,
  base: {
    content?: ToolContent | undefined;
    payload?: Record<string, unknown> | undefined;
    textIndex?: number | undefined;
  },
  code: McpToolErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  const actorMessage = withBridgeActorTag(message);
  logToolError(tool, code, actorMessage, extra);
  const payload = base.payload ?? {};
  const existingCode =
    typeof payload["code"] === "string" && payload["code"].length > 0 ? payload["code"] : code;
  const envelope: Record<string, unknown> = {
    ok: false,
    issues: [],
    ...payload,
    code: existingCode,
    error: actorMessage,
  };
  const content = base.content ?? [];
  if (base.textIndex === undefined) {
    return { content: [jsonTextPart(envelope)], isError: true };
  }
  const next = [...content];
  next[base.textIndex] = jsonTextPart(envelope);
  return { content: next, isError: true };
}

export function thrownToolErrorResult(tool: string, error: unknown): Record<string, unknown> {
  const message = rootErrorMessage(error, "工具执行失败");
  const code = classifyToolError(error, message);
  const own = typeof error === "object" && error !== null ? asRecord(error) : null;
  const logPointer =
    typeof own?.["logPointer"] === "string" && own["logPointer"].length > 0
      ? own["logPointer"]
      : undefined;
  return failureResult(
    tool,
    logPointer === undefined ? {} : { payload: { extractionLog: logPointer } },
    code,
    message,
  );
}

function parseJsonObject(
  content: ToolContent,
): { payload: Record<string, unknown>; textIndex: number } | null {
  for (let index = 0; index < content.length; index += 1) {
    const part = asRecord(content[index]);
    if (part?.["type"] !== "text" || typeof part["text"] !== "string") {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(part["text"]);
      if (isPlainRecord(parsed)) {
        return { payload: parsed, textIndex: index };
      }
    } catch {
      /* catch-ignore: JSON.parse 失败只表示该文本块不是 JSON，继续查找下一个文本块 */
    }
  }
  return null;
}

function joinedText(content: ToolContent): string {
  const parts: Array<string> = [];
  for (const part of content) {
    const record = asRecord(part);
    if (record && typeof record["text"] === "string" && record["text"].length > 0) {
      parts.push(record["text"]);
    }
  }
  return parts.join("\n");
}

type FailureShape = {
  code: McpToolErrorCode;
  extra?: Record<string, unknown>;
  message: string;
};

function firstBatchError(failed: Array<unknown>): string | undefined {
  for (const item of failed) {
    const record = asRecord(item);
    if (record && typeof record["error"] === "string" && record["error"].length > 0) {
      return record["error"];
    }
  }
  return undefined;
}

const SUCCESS_STATUSES: ReadonlySet<string> = new Set([
  "succeeded",
  "submitted",
  "pending",
  "running",
]);

function isSuccessPayload(payload: Record<string, unknown>): boolean {
  if (payload["ok"] === true) {
    return true;
  }
  const status = payload["status"];
  return typeof status === "string" && SUCCESS_STATUSES.has(status);
}

function isExplicitFailurePayload(
  payload: Record<string, unknown>,
  batchFailure: boolean,
): boolean {
  return (
    payload["isError"] === true ||
    payload["ok"] === false ||
    payload["status"] === "failed" ||
    payload["cancelled"] === false ||
    batchFailure
  );
}

function payloadFailure(payload: Record<string, unknown>): FailureShape | null {
  const failed = isUnknownArray(payload["failed"]) ? payload["failed"] : [];
  const batchFailure = failed.length > 0;
  const explicit = isExplicitFailurePayload(payload, batchFailure);
  const rawError = typeof payload["error"] === "string" ? payload["error"].trim() : "";
  if (!explicit && (rawError.length === 0 || isSuccessPayload(payload))) {
    return null;
  }
  if (batchFailure) {
    const first = firstBatchError(failed);
    const message = sanitizeErrorMessage(first ?? "批量执行存在失败项", "批量执行存在失败项");
    return {
      code: classifyText(message),
      extra: { failed: failed.length },
      message,
    };
  }
  const fallback = payload["cancelled"] === false ? "取消失败" : "工具执行失败";
  const message = sanitizeErrorMessage(rawError.length > 0 ? rawError : fallback, fallback);
  return { code: classifyText(message), message };
}

/** 归一单个工具返回值：保留成功结果原样，失败载荷统一补 code / error 与 isError。 */
export function normalizeToolResult(tool: string, result: unknown): unknown {
  const record = asRecord(result);
  if (!record || !isUnknownArray(record["content"])) {
    return result;
  }
  const content = record["content"];
  const parsed = parseJsonObject(content);
  if (!parsed) {
    if (record["isError"] !== true) {
      return result;
    }
    const raw = joinedText(content);
    const message = sanitizeErrorMessage(raw.length > 0 ? raw : "工具执行失败", "工具执行失败");
    return failureResult(tool, { content, textIndex: undefined }, classifyText(message), message);
  }
  const failure = payloadFailure(parsed.payload);
  if (failure === null && record["isError"] !== true) {
    return result;
  }
  const isStructuredFailure = failure !== null;
  const fallbackRaw =
    typeof parsed.payload["error"] === "string" ? parsed.payload["error"] : joinedText(content);
  const message =
    failure?.message ??
    sanitizeErrorMessage(fallbackRaw.length > 0 ? fallbackRaw : "工具执行失败", "工具执行失败");
  const code = failure?.code ?? classifyText(message);
  return failureResult(
    tool,
    {
      content,
      payload: isStructuredFailure ? parsed.payload : {},
      textIndex: parsed.textIndex,
    },
    code,
    message,
    failure?.extra,
  );
}

function sdkToolName(message: string): string {
  const match = /(?:for tool|Tool)\s+(?<tool>[A-Za-z0-9_-]+)/.exec(message);
  return match?.groups?.["tool"] ?? "mcp";
}

function sanitizeSdkMessage(message: string): string {
  const marker = message.toLowerCase().indexOf(SQL_WRAPPER_MARKER);
  if (marker === -1 && !SQL_STATEMENT_RE.test(message)) {
    return message;
  }
  return sanitizeErrorMessage(message, "工具调用失败");
}

function installSdkErrorFallback(server: McpServer): void {
  Object.defineProperty(server, "createToolError", {
    configurable: true,
    value: (rawMessage: string) => {
      const tool = sdkToolName(rawMessage);
      const message = sanitizeSdkMessage(rawMessage);
      return failureResult(tool, {}, classifyText(rawMessage), message);
    },
  });
}

/** 在 server 上安装统一错误出口（buildWorkshopMcpServer 创建后立即调用）。 */
export function installMcpToolErrorEnvelope(server: McpServer): void {
  const original = server.registerTool.bind(server);
  const patched = (name: unknown, config: unknown, cb: unknown) => {
    const tool = typeof name === "string" ? name : "mcp";
    const wrapped = async (args: unknown, extra: unknown) => {
      try {
        if (typeof cb !== "function") {
          throw new TypeError("MCP 工具注册缺少回调函数");
        }
        const result: unknown = await Reflect.apply(cb, undefined, [args, extra]);
        return normalizeToolResult(tool, result);
      } catch (error) {
        return thrownToolErrorResult(tool, error);
      }
    };
    const outcome: unknown = Reflect.apply(original, server, [name, config, wrapped]);
    return outcome;
  };
  Object.defineProperty(server, "registerTool", {
    configurable: true,
    value: patched,
    writable: true,
  });
  installSdkErrorFallback(server);
}
