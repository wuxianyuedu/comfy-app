/**
 * 远端模型的**代码库预置供应商 / 模型**注册表（ISSUE #5660）。
 *
 * 两类来源：
 *   · 预置（本文件）：随应用交付，按供应商分组；首次读供应商列表时**只补缺**地
 *     种进 `llmProvider` / `remoteModel`，用户只需要在供应商详情里填 API Key；
 *   · 用户配置：设置页手工新建的供应商 / 模型，仍存数据库、可增删改。
 *
 * 稳定 id 前缀是「这一行是不是预置」的唯一判据（不新增数据库列）：
 * `builtin:provider:<slug>` / `builtin:model:<slug>:<model>`。这样预置行被用户
 * 改名 / 改 Base URL / 配密钥后仍然认得出（种子不会覆盖它们）。
 *
 * 新增供应商或模型 = 改这一份数据 + 通过 `builtinProviderProblems()` 的校验；
 * 不要另写一份列表。
 */
import {
  inferModelDefaults,
  isLlmApiFormat,
  type LlmApiFormat,
  type ModelCapability,
  type ModelInputType,
  type ModelOutputType,
  type ReasoningParamMapping,
} from "./provider-types";

const PROVIDER_ID_PREFIX = "builtin:provider:";
const MODEL_ID_PREFIX = "builtin:model:";

export type BuiltinModelSeed = {
  apiFormat?: LlmApiFormat;
  capabilities?: Array<ModelCapability>;
  contextWindow: number | null;
  enabled: boolean;
  id: string;
  inputTypes: Array<ModelInputType>;
  kind: "chat" | "image" | "video";
  maxOutputTokens: number | null;
  name: string;
  outputTypes?: Array<ModelOutputType>;
  reasoningLevels?: Array<string>;
  reasoningParamMapping?: ReasoningParamMapping;
};

export type BuiltinProviderSeed = {
  apiFormat: LlmApiFormat;
  baseUrl: string;
  id: string;
  models: Array<BuiltinModelSeed>;
  name: string;
};

export function builtinProviderId(slug: string): string {
  return `${PROVIDER_ID_PREFIX}${slug}`;
}

export function builtinModelId(providerSlug: string, model: string): string {
  return `${MODEL_ID_PREFIX}${providerSlug}:${model}`;
}

export function isBuiltinProviderId(id: string): boolean {
  return id.startsWith(PROVIDER_ID_PREFIX);
}

export function isBuiltinModelId(id: string): boolean {
  return id.startsWith(MODEL_ID_PREFIX);
}

/** 文本模型：窗口 / 输出 / 输入类型按既有「智能配置」规则推断，预置只覆盖差异。 */
function chatModel(
  providerSlug: string,
  name: string,
  patch: Partial<BuiltinModelSeed> = {},
): BuiltinModelSeed {
  const defaults = inferModelDefaults(name);
  return {
    id: builtinModelId(providerSlug, name),
    name,
    kind: "chat",
    enabled: true,
    contextWindow: defaults.contextWindow,
    maxOutputTokens: defaults.maxOutputTokens,
    inputTypes: defaults.inputTypes,
    capabilities: defaults.capabilities,
    ...patch,
  };
}

/** 图像 / 视频模型：没有文本窗口概念；端点路径由模型用途默认值承担。 */
function mediaModel(
  providerSlug: string,
  name: string,
  kind: "image" | "video",
  patch: Partial<BuiltinModelSeed> = {},
): BuiltinModelSeed {
  return {
    id: builtinModelId(providerSlug, name),
    name,
    kind,
    enabled: true,
    contextWindow: null,
    maxOutputTokens: null,
    inputTypes: ["text", "image"],
    outputTypes: [kind],
    capabilities: [],
    ...patch,
  };
}

/**
 * 预置供应商（按供应商分组；列表顺序即设置页左列顺序）。
 * 只收**已核实过接口域**的供应商：Base URL 不带版本段（版本段由应用拼）。
 * 模型名是预设起点，用户可在设置页改名 / 改窗口；种子只在缺行时插入。
 */
export const BUILTIN_PROVIDERS: ReadonlyArray<BuiltinProviderSeed> = [
  {
    id: builtinProviderId("agnes"),
    name: "Agnes",
    baseUrl: "https://apihub.agnes-ai.com",
    apiFormat: "chat-completions",
    models: [
      chatModel("agnes", "agnes-2.5-flash"),
      chatModel("agnes", "agnes-2.5-pro-alpha"),
      mediaModel("agnes", "agnes-video-2.5-flash", "video"),
    ],
  },
  {
    id: builtinProviderId("openai"),
    name: "OpenAI",
    baseUrl: "https://api.openai.com",
    apiFormat: "chat-completions",
    models: [
      chatModel("openai", "gpt-4.1"),
      chatModel("openai", "gpt-4o"),
      chatModel("openai", "gpt-4o-mini"),
      chatModel("openai", "o3", {
        reasoningLevels: ["low", "medium", "high"],
        reasoningParamMapping: {
          param: "reasoning_effort",
          values: { low: "low", medium: "medium", high: "high" },
        },
      }),
    ],
  },
  {
    id: builtinProviderId("anthropic"),
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    apiFormat: "anthropic-messages",
    models: [
      chatModel("anthropic", "claude-sonnet-4-5"),
      chatModel("anthropic", "claude-haiku-4-5"),
    ],
  },
  {
    id: builtinProviderId("deepseek"),
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    apiFormat: "chat-completions",
    models: [chatModel("deepseek", "deepseek-chat"), chatModel("deepseek", "deepseek-reasoner")],
  },
];

/**
 * 注册表自检（种子入口调用；返回空数组 = 通过）。
 *
 * 判的是「写进库之前就能确定会坏」的形状：id 重复 / 供应商重名（库里有唯一索引）/
 * Base URL 非 http(s) / 模型引用不存在的供应商 / 用途或格式不在白名单。
 * 不判模型名是否真实存在 —— 那是上游的事，用户可改。
 */
export function builtinProviderProblems(
  providers: ReadonlyArray<BuiltinProviderSeed> = BUILTIN_PROVIDERS,
): Array<string> {
  const problems: Array<string> = [];
  const providerIds = new Set<string>();
  const providerNames = new Set<string>();
  const modelIds = new Set<string>();
  const modelNames = new Set<string>();
  for (const provider of providers) {
    if (providerIds.has(provider.id)) {
      problems.push(`供应商 id 重复：${provider.id}`);
    }
    providerIds.add(provider.id);
    const nameKey = provider.name.trim().toLowerCase();
    if (nameKey === "") {
      problems.push(`供应商名不能为空：${provider.id}`);
    }
    if (providerNames.has(nameKey)) {
      problems.push(`供应商名重复（大小写不敏感）：${provider.name}`);
    }
    providerNames.add(nameKey);
    try {
      const url = new URL(provider.baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        problems.push(`供应商 Base URL 必须是 http/https：${provider.id}`);
      }
    } catch {
      problems.push(`供应商 Base URL 不是合法 URL：${provider.id}`);
    }
    if (!isLlmApiFormat(provider.apiFormat)) {
      problems.push(`供应商接口格式不在白名单：${provider.id}`);
    }
    for (const model of provider.models) {
      if (modelIds.has(model.id)) {
        problems.push(`模型 id 重复：${model.id}`);
      }
      modelIds.add(model.id);
      const modelKey = model.name.trim().toLowerCase();
      if (modelKey === "") {
        problems.push(`模型名不能为空：${provider.id}`);
      }
      if (modelNames.has(modelKey)) {
        problems.push(`模型名重复（库内全局唯一，大小写不敏感）：${model.name}`);
      }
      modelNames.add(modelKey);
      if (model.kind !== "chat" && model.kind !== "image" && model.kind !== "video") {
        problems.push(`模型用途不在白名单：${provider.id}/${model.name}`);
      }
      if (model.apiFormat !== undefined && !isLlmApiFormat(model.apiFormat)) {
        problems.push(`模型接口格式不在白名单：${provider.id}/${model.name}`);
      }
    }
  }
  return problems;
}
