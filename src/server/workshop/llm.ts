// ── Workshop MCP 本地 LLM 调用 ─────────────────────────────────
// 不依赖 ~/lib/llm/server（后者 import "server-only" 会在纯 Node 抛错）。
// 从环境变量读取默认值，并可被 `llmConfig` 表里的用户设置覆盖（与界面
// 设置 UI 共享同一张表，复用 workshopDb 读取，不触碰 `~/env`）。
import { decryptLlmKey } from "~/lib/llm/secrets";
import { errorText } from "~/lib/error-message";
import { logger } from "~/lib/core/logger";
import { isLoopbackBaseUrl, type LLMMessage } from "~/lib/llm/types";
import { ERR_NO_EFFECTIVE_MODEL, llmFailureMessage } from "~/lib/llm/config-health";
import { llmConfig } from "~/server/db/schema";
import { workshopDb } from "./db";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import { asRecord, isUnknownArray } from "~/lib/is-record";
/* 本文件会被纯 Node 宿主加载（见文件头）：出网判据走不带 server-only 的核心。 */
import { safeFetch } from "~/lib/network/outbound-url-core";

export type WorkshopLLMConfig = {
  apiKey: string | null;
  baseUrl: string;
  maxTokens: number;
  model: string;
  /** 模型是否支持对应采样参数；缺省按支持处理，保持既有调用行为。 */
  supportsMaxTokens?: boolean;
  supportsTemperature?: boolean;
  supportsTopP?: boolean;
  temperature: number;
  /** Top-P 采样；未设置时不覆盖服务端默认。 */
  topP?: number;
};

function envDefaults(): WorkshopLLMConfig {
  return {
    baseUrl: process.env["LLM_BASE_URL"] ?? OLLAMA_DEFAULT_BASE_URL,
    model: process.env["LLM_MODEL"] ?? "",
    apiKey: process.env["LLM_API_KEY"] ?? null,
    temperature: Number(process.env["LLM_TEMPERATURE"] ?? 0.7),
    maxTokens: Number(process.env["LLM_MAX_TOKENS"] ?? 2048),
  };
}

/** 解析有效 LLM 配置：env 默认 → llmConfig 表单行覆盖。任何失败回退 env。 */
export async function getWorkshopLLMConfig(): Promise<WorkshopLLMConfig> {
  const cfg = envDefaults();
  try {
    const rows = await workshopDb.select().from(llmConfig).limit(1);
    const row = rows[0];
    if (row) {
      if (row.baseUrl) {
        cfg.baseUrl = row.baseUrl;
      }
      if (row.model) {
        cfg.model = row.model;
      }
      if (row.apiKey !== null && row.apiKey !== "") {
        cfg.apiKey = decryptLlmKey(row.apiKey);
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (row.temperature !== null && row.temperature !== undefined) {
        cfg.temperature = row.temperature;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (row.maxTokens !== null && row.maxTokens !== undefined) {
        cfg.maxTokens = row.maxTokens;
      }
    }
  } catch (error) {
    // 表不存在 / 连接异常 → 使用 env 默认。回落保留，故障留读数（硬规则 4）：
    // 此前静默吞掉，用户在设置页配好的模型无声失效且排障时无任何 DB 故障读数。
    logger.warn(errorText(error, "[workshop-llm] 配置行读取失败，本次请求按 env 默认配置执行"));
  }
  return cfg;
}

function headersFor(cfg: WorkshopLLMConfig): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey !== null && cfg.apiKey !== "") {
    h["Authorization"] = `Bearer ${cfg.apiKey}`;
  }
  return h;
}

/** 一次性（非流式）补全。 */
export type WorkshopLLMUsage = {
  cachedTokens?: number;
  completionTokens?: number;
  promptTokens?: number;
  totalTokens?: number;
};

export type WorkshopLLMCompletion = {
  /** 上游 finish_reason（length 表示 maxTokens 用尽被截断）。 */
  finishReason: string | null;
  /** 首 Token 延迟：非流式请求拿不到，如实给 null（不伪造）。 */
  firstTokenMs: number | null;
  reply: string;
  totalMs: number;
  usage: WorkshopLLMUsage | null;
};

export type WorkshopLLMOptions = {
  /** 结构化输出优先走 JSON 模式 / 约束解码（本地 Ollama 同时带 format: json）。 */
  responseFormatJson?: boolean;
};

function optionalCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 读取上游 usage（OpenAI / Ollama 兼容字段）；缺字段就不给，不补零。 */
function readUpstreamUsage(
  root: Record<string, unknown> | null | undefined,
): WorkshopLLMUsage | null {
  const usage = asRecord(root?.["usage"]);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (usage === undefined || usage === null) {
    return null;
  }
  const details = asRecord(usage["prompt_tokens_details"]);
  const cached =
    optionalCount(details?.["cached_tokens"]) ?? optionalCount(usage["cache_read_input_tokens"]);
  const completionTokens = optionalCount(usage["completion_tokens"]);
  const promptTokens = optionalCount(usage["prompt_tokens"]);
  const totalTokens = optionalCount(usage["total_tokens"]);
  const result: WorkshopLLMUsage = {
    ...(completionTokens === undefined ? {} : { completionTokens }),
    ...(promptTokens === undefined ? {} : { promptTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(cached === undefined ? {} : { cachedTokens: cached }),
  };
  return Object.keys(result).length === 0 ? null : result;
}

function jsonModeFields(
  cfg: WorkshopLLMConfig,
  options: WorkshopLLMOptions,
): Record<string, unknown> {
  if (options.responseFormatJson !== true) {
    return {};
  }
  return {
    response_format: { type: "json_object" },
    ...(isLoopbackBaseUrl(cfg.baseUrl) ? { format: "json" } : {}),
  };
}

function buildWorkshopRequestBody(
  cfg: WorkshopLLMConfig,
  messages: Array<LLMMessage>,
  options: WorkshopLLMOptions,
): Record<string, unknown> {
  return {
    model: cfg.model,
    messages,
    ...(cfg.supportsTemperature === false ? {} : { temperature: cfg.temperature }),
    ...(cfg.topP === undefined || cfg.supportsTopP === false ? {} : { top_p: cfg.topP }),
    ...(cfg.supportsMaxTokens === false ? {} : { max_tokens: cfg.maxTokens }),
    ...jsonModeFields(cfg, options),
    stream: false,
  };
}

export async function completeWorkshopLLMWithUsage(
  cfg: WorkshopLLMConfig,
  messages: Array<LLMMessage>,
  signal?: AbortSignal,
  options: WorkshopLLMOptions = {},
): Promise<WorkshopLLMCompletion> {
  const started = Date.now();
  if (!cfg.model.trim()) {
    throw new Error(ERR_NO_EFFECTIVE_MODEL);
  }
  let res: Response;
  try {
    res = await safeFetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headersFor(cfg),
      body: JSON.stringify(buildWorkshopRequestBody(cfg, messages, options)),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(180_000)])
        : AbortSignal.timeout(180_000),
      scenario: "llm-upstream",
    });
  } catch (error) {
    const healthCfg = {
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      provider: isLoopbackBaseUrl(cfg.baseUrl) ? ("local" as const) : ("remote" as const),
    };
    throw new Error(llmFailureMessage({ cfg: healthCfg, error }), { cause: error });
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const hint =
      res.status === 401 || res.status === 403
        ? llmFailureMessage({
            cfg: {
              apiKey: cfg.apiKey,
              baseUrl: cfg.baseUrl,
              model: cfg.model,
              provider: isLoopbackBaseUrl(cfg.baseUrl) ? ("local" as const) : ("remote" as const),
            },
            status: res.status,
          })
        : "";
    throw new Error(
      `LLM 请求失败 (${res.status})${hint}${detail.trim() ? `：${clampText(detail, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}` : ""}`,
    );
  }
  // LLM 响应体是外来 JSON：逐层按宽松对象/数组读，content 非字符串回落 ""。
  const raw: unknown = await res.json();
  const root = asRecord(raw);
  const rawChoices = root?.["choices"];
  const choices = isUnknownArray(rawChoices) ? rawChoices : [];
  const choice = asRecord(choices[0]);
  const message = asRecord(choice?.["message"]);
  const content = message?.["content"];
  const finishReason =
    typeof choice?.["finish_reason"] === "string" ? choice["finish_reason"] : null;
  return {
    finishReason,
    firstTokenMs: null,
    reply: typeof content === "string" ? content : "",
    totalMs: Date.now() - started,
    usage: readUpstreamUsage(root),
  };
}

/** 既有出口：只要回复文本的调用方（工坊 / MCP / 电影链路）不变。 */
export async function completeWorkshopLLM(
  cfg: WorkshopLLMConfig,
  messages: Array<LLMMessage>,
  signal?: AbortSignal,
  options: WorkshopLLMOptions = {},
): Promise<string> {
  const result = await completeWorkshopLLMWithUsage(cfg, messages, signal, options);
  return result.reply;
}
