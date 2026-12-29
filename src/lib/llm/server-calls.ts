/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── LLM 服务端：调用层（#6444 从 server.ts 拆出）──
// completeLLM / streamLLM / completeLLMStructured / completeLLMTools 等。
// 依赖配置层（server-config）的 getLLMConfig / describeFetchFailure 等。
import { safeFetch } from "~/lib/network/outbound-url.server";
import "server-only";
import type { ZodType } from "zod";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import { extractStreamDelta, extractText, extractToolCalls, buildChatRequest } from "./api-format";
import { parseExtraBodyObject } from "./extra-body";
import type { LlmApiFormat } from "./provider-types";
import { pickVisionModelName } from "./vision-model";
import type { LLMConfig, LLMMessage, LLMRequestOptions, LLMTool } from "./types";
import { ERR_NO_EFFECTIVE_MODEL, llmFailureMessage } from "./config-health";
import { extractJson } from "./parse";
import { describeFetchFailure, getLLMConfig } from "./server-config";
import { errorText } from "~/lib/error-message";

export async function getVisionLLMConfig(override?: LLMRequestOptions): Promise<LLMConfig | null> {
  const cfg = await getLLMConfig(override);
  const visionModel = pickVisionModelName(cfg, override);
  if (visionModel === null) {
    return null;
  }
  if (visionModel === cfg.model) {
    return cfg;
  }
  const entry = cfg.extraModels?.find(
    (e) => e.name === visionModel && Boolean(e.baseUrl ?? e.apiKey),
  );
  return {
    ...cfg,
    model: visionModel,
    ...(entry
      ? {
          baseUrl: entry.baseUrl ?? cfg.baseUrl,
          apiKey: entry.apiKey ?? cfg.apiKey,
          ...(entry.apiFormat !== null && entry.apiFormat !== undefined
            ? { apiFormat: entry.apiFormat }
            : {}),
        }
      : {}),
  };
}

/** 生效的接口格式：缺省按 OpenAI 兼容（历史行为）。 */
function formatOf(cfg: LLMConfig): LlmApiFormat {
  return cfg.apiFormat ?? "chat-completions";
}

/** 非流式上游等待预算：一次「问完等答」最多等多久。
 *  与工坊侧 `src/server/workshop/llm.ts` 的 180s 同量级（同是 LLM 上游，口径不分裂）。 */
export const LLM_UPSTREAM_TIMEOUT_MS = 180_000;
/** 流式上游总预算：长回答留足余量；「连上了但挂住不吐字」也会到点终止——
 *  没有这一格，一次挂起的上游就把 run 循环的当前步永久占住（可终止性审计 #3889 / #4003）。 */
export const LLM_STREAM_TIMEOUT_MS = 600_000;
/** SSE 行缓冲上限（#4340）：流式解析把「最后一段不完整行」留在缓冲里等下一块，
 *  上游是任意 OpenAI 兼容端点——baseUrl 配错（指到网页端点）、返回 HTML / 二进制、
 *  或不守协议地发超长无换行帧时，这段缓冲此前唯一的刹车是 600s 流超时，可冲高到
 *  数百 MB。正常 SSE 帧（含 data: 行）远小于 1MB，超限即判「不是 SSE 流」。 */
export const MAX_SSE_LINE_BUFFER_CHARS = 1024 * 1024;

/**
 * 合成上游请求的 `AbortSignal`：外部取消（调用方 / 客户端断开）与墙钟预算**谁先到都算数**。
 * 单独抽出来是为了可测——预算到点必中止、外部先取消立即中止，两条都能用假 fetch 钉住。
 */
export function composeUpstreamSignal(
  external: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const budget = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([external, budget]) : budget;
}

type ChatCallOptions = {
  responseFormatJson?: boolean | undefined;
  /** 外部取消信号（如 HTTP 路由的 `req.signal`）：客户端断开时连上游一起停。 */
  signal?: AbortSignal | undefined;
  stream: boolean;
  tools?: Array<LLMTool> | undefined;
};

/** 统一的上游对话请求（三种格式的 url / headers / body 由 `./api-format` 组装）：
 *  网络层失败给出可读原因，HTTP 非 2xx 带状态码与响应片段。 */
async function upstreamChat(
  cfg: LLMConfig,
  messages: Array<LLMMessage>,
  options: ChatCallOptions,
): Promise<Response> {
  const extraBodyJson = parseExtraBodyObject(cfg.extraBody);
  const request = buildChatRequest({
    format: formatOf(cfg),
    baseUrl: cfg.baseUrl,
    /* 本地 Ollama 从不需要鉴权头（历史行为）：全局 provider=local 时即便配了
     * `apiKey` 也不往外发 —— 那是给远端用的密钥，不该落到本机回环请求上。 */
    apiKey: cfg.provider === "local" ? null : cfg.apiKey,
    model: cfg.model,
    messages,
    temperature: cfg.temperature,
    maxTokens: cfg.maxTokens,
    stream: options.stream,
    tools: options.tools,
    responseFormatJson: options.responseFormatJson,
    local: cfg.provider === "local",
    ...(extraBodyJson === null ? {} : { extraBody: extraBodyJson }),
  });
  let res: Response;
  try {
    res = await safeFetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      /* 等待必有预算（§8.11）：外部取消与墙钟预算谁先到都中止——
       * 信号同时罩住连接期与流式读取期（undici 对 body 读取同样响应 abort）。 */
      signal: composeUpstreamSignal(
        options.signal,
        options.stream ? LLM_STREAM_TIMEOUT_MS : LLM_UPSTREAM_TIMEOUT_MS,
      ),
      scenario: "llm-upstream",
    });
  } catch (error) {
    throw new Error(describeFetchFailure(error, cfg), { cause: error });
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // 401/403 大概率是 Key 无效 / 未授权 —— 给个更明确的提示，而不是只给状态码。
    const hint =
      res.status === 401 || res.status === 403
        ? llmFailureMessage({ cfg, status: res.status })
        : "";
    const snippet = detail.trim()
      ? `：${clampText(detail, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`
      : "";
    throw new Error(`LLM 请求失败 (${res.status})${hint}${snippet}`);
  }
  return res;
}

/** 模型未配置（空）时给调用方的统一出口文案 —— 不再兜底默认模型，
 *  避免用空的 model 打到后端拿一个「model not found」的含糊错误。 */
const ERR_MODEL_UNCONFIGURED = ERR_NO_EFFECTIVE_MODEL;
/** 上游不是 SSE 流的统一出口文案（#4340）：指到可动作作（查 baseUrl / 上游健康），
 *  不报一句含糊的「解析失败」。 */
const ERR_UPSTREAM_NOT_SSE =
  "上游输出不是 SSE 流（不完整行超过 1MB 且不含换行）：请检查模型 baseUrl 是否指向 OpenAI 兼容的 chat/completions 端点，或上游服务是否返回了网页 / 二进制内容";

function assertModelConfigured(cfg: LLMConfig): void {
  if (!cfg.model.trim()) {
    throw new Error(ERR_MODEL_UNCONFIGURED);
  }
}

/* 一次性（非流式）补全。 */
export async function completeLLM(
  cfg: LLMConfig,
  messages: Array<LLMMessage>,
  signal?: AbortSignal,
  options: { responseFormatJson?: boolean } = {},
): Promise<string> {
  assertModelConfigured(cfg);
  const res = await upstreamChat(cfg, messages, {
    responseFormatJson: options.responseFormatJson,
    signal,
    stream: false,
  });
  const json: unknown = await res.json();
  return extractText(formatOf(cfg), json);
}

/* 流式补全。每收到一个增量就调用一次 `onToken`，最终以「拼接好的完整文本」resolve。
 * SSE 分片形状按格式分派（chat-completions 的 `choices[0].delta.content`、
 * Anthropic 的 `content_block_delta`、Responses 的 `response.output_text.delta`）。
 */
/** 解析一行 SSE 的 data 分片：返回追加后的累计文本（不变则原样返回）；格式不对的保活分片静默忽略。 */
function feedSseToken({
  data,
  format,
  full,
  onToken,
}: {
  data: string;
  format: LlmApiFormat;
  full: string;
  onToken: (token: string) => void;
}): string {
  const next = full;
  try {
    const token = extractStreamDelta(format, JSON.parse(data));
    if (token) {
      onToken(token);
      return next + token;
    }
    return next;
  } catch {
    // 忽略格式不对的保活分片
    return next;
  }
}

export async function streamLLM(
  cfg: LLMConfig,
  messages: Array<LLMMessage>,
  onToken: (token: string) => void,
  signal?: AbortSignal,
  options: { responseFormatJson?: boolean } = {},
): Promise<string> {
  assertModelConfigured(cfg);
  const format = formatOf(cfg);
  const res = await upstreamChat(cfg, messages, {
    responseFormatJson: options.responseFormatJson,
    signal,
    stream: true,
  });
  if (!res.body) {
    throw new Error("LLM 服务未返回数据流，请重试");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      /* 行缓冲上限（#4340）：只留「不完整行」的设计假设它必然短小；畸形上游
       * （baseUrl 配错 / 返回 HTML / 超长无换行帧）会把它撑到无界。超限立即
       * 抛明确错误——finally 里的 reader.cancel 会停掉上游连接。 */
      if (buffer.length > MAX_SSE_LINE_BUFFER_CHARS) {
        throw new Error(ERR_UPSTREAM_NOT_SSE);
      }

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) {
          continue;
        }
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") {
          continue;
        }
        full = feedSseToken({ format, data, full, onToken });
      }
    }
  } finally {
    /* onToken（写 SSE）抛错——典型是客户端中途断开、enqueue 同步失败——时，
     * 上游 body 也要停：不 cancel 会滞留一条上游连接（ISSUE #4218）。
     * cancel 做兜底：测试桩/旧环境可能没有这个方法。 */
    try {
      void Promise.resolve(reader.cancel()).catch(() => undefined);
    } catch {
      /* catch-ignore: cancel 不可用时不影响既有的收尾 */
    }
  }

  return full;
}

/**
 * 结构化（JSON）补全：强制 JSON 输出并用 Zod schema 校验，
 * 端到端类型安全，避免手写 JSON.parse + 类型断言导致解析失败。
 */
export async function completeLLMStructured<T>(
  cfg: LLMConfig,
  messages: Array<LLMMessage>,
  schema: ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  assertModelConfigured(cfg);
  const res = await upstreamChat(cfg, messages, {
    stream: false,
    responseFormatJson: true,
    signal,
  });

  const json: unknown = await res.json();
  const content = extractText(formatOf(cfg), json) || "{}";
  let parsed: unknown;
  try {
    parsed = extractJson(content);
  } catch (error) {
    throw new Error(errorText(error, "LLM 返回非 JSON，无法解析结构化结果", "解析失败"), {
      cause: error,
    });
  }
  return schema.parse(parsed);
}

/**
 * Tools 协议补全：调用带 tools 的 /chat/completions 并返回完整的
 * assistant message（可能含 tool_calls 或纯文本 content）。
 * 兼容 OpenAI / Ollama / LM Studio / vLLM —— 它们都实现 OpenAI 的
 * `tools` 参数与 tool_calls 回包结构。
 *
 * 供应商选了 `anthropic-messages` / `responses` 时**大声拒绝**：这两条协议的
 * 工具定义与回包形状各不相同，仓里当前没有使用方，发一个半套的 tools 只会
 * 让上游静默忽略、再以「模型不听话」的形态暴露。
 */
export type CompleteToolsResult = {
  content: string;
  toolCalls: Array<{
    function: { arguments: string; name: string };
    id: string;
    type: "function";
  }>;
};

export async function completeLLMTools(
  cfg: LLMConfig,
  messages: Array<LLMMessage>,
  tools: Array<LLMTool>,
  signal?: AbortSignal,
): Promise<CompleteToolsResult> {
  assertModelConfigured(cfg);
  const format = formatOf(cfg);
  if (format !== "chat-completions") {
    throw new Error(
      `当前供应商的接口格式（${format}）暂不支持工具调用：请在供应商设置里改用 Chat Completions 格式`,
    );
  }
  const res = await upstreamChat(cfg, messages, { stream: false, tools, signal });
  const json: unknown = await res.json();
  return { content: extractText(format, json), toolCalls: extractToolCalls(format, json) };
}
