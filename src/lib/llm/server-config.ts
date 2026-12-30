// ── LLM 服务端：配置层与连接层（#6444 从 server.ts 拆出）──
// 类型守卫、环境默认值、远端条目解析、配置读取、掩码与失败描述。
// LLM 调用层（completeLLM / streamLLM 等）住 server-calls.ts。
import { errorMessage, errorText } from "~/lib/error-message";
import { logger } from "~/lib/core/logger";

import "server-only";
import {
  llmConfigRepository,
  llmProviderRepository,
  remoteModelRepository,
} from "~/lib/core/repository";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";
import { asRecord } from "~/lib/is-record";
import type { LlmProvider, RemoteModel } from "~/server/db/schema";
import {
  parseCapabilities,
  parseInputTypes,
  parseOutputTypes,
  parseReasoningLevels,
  parseReasoningParamMapping,
  resolveApiFormat,
} from "./provider-types";
import {
  resolveTaskTemperature,
  splitExtraModels,
  foldRemoteToLocal,
  isLoopbackBaseUrl,
  REMOTE_MODEL_KINDS,
  TASK_TYPES,
} from "./types";
import type {
  LLMConfig,
  LLMRequestOptions,
  LLMProviderType,
  RemoteModelEntry,
  RemoteModelKind,
  TaskType,
} from "./types";

const PROVIDER_TYPES: ReadonlyArray<LLMProviderType> = ["local", "remote"];

function isLLMProviderType(v: unknown): v is LLMProviderType {
  return typeof v === "string" && (PROVIDER_TYPES as ReadonlyArray<unknown>).includes(v);
}

function isRemoteModelKind(v: unknown): v is RemoteModelKind {
  return typeof v === "string" && (REMOTE_MODEL_KINDS as ReadonlyArray<unknown>).includes(v);
}

/** 只把「键都在任务白名单、值都是数字」的字典收窄成按任务温度覆盖表（空字典也合法）。 */
function isTaskTemperatureRecord(v: Record<string, unknown>): v is Record<TaskType, number> {
  return Object.entries(v).every(
    ([key, value]) => Object.hasOwn(TASK_TYPES, key) && typeof value === "number",
  );
}

/** 环境变量里的 provider 只认白名单：空串 / 非法值一律回落 local。 */
function providerFromEnv(v: string | undefined): LLMProviderType {
  return isLLMProviderType(v) ? v : "local";
}

const ENV_DEFAULTS: LLMConfig = {
  provider: providerFromEnv(process.env["LLM_PROVIDER"]),
  baseUrl: process.env["LLM_BASE_URL"] ?? OLLAMA_DEFAULT_BASE_URL,
  model: process.env["LLM_MODEL"] ?? "",
  extraModels: null,
  apiKey: process.env["LLM_API_KEY"] ?? null,
  temperature: Number(process.env["LLM_TEMPERATURE"] ?? 0.7),
  maxTokens: Number(process.env["LLM_MAX_TOKENS"] ?? 2048),
};

/** 一行远端模型 + 其供应商 → 运行期条目（连接参数优先取模型自己的，
 *  缺省回落到供应商；`apiFormat` 模型自己的优先，其次供应商默认，#3517）。 */
function entryFromRemoteRow(
  r: RemoteModel,
  providers: ReadonlyArray<LlmProvider>,
): RemoteModelEntry {
  const provider = r.providerId === null ? undefined : providers.find((p) => p.id === r.providerId);
  return {
    name: r.name,
    baseUrl: r.baseUrl ?? provider?.baseUrl ?? null,
    apiKey: r.apiKey ?? provider?.apiKey ?? null,
    // 用途只认白名单；库里的非法值归一成 null（历史上写坏一列不该让整条消失）。
    kind: isRemoteModelKind(r.kind) ? r.kind : null,
    providerId: r.providerId,
    apiFormat: resolveApiFormat(r.apiFormat, provider?.apiFormat),
    enabled: r.enabled,
    /* 额外请求体字段（#3626）：raw JSON 对象文本原样带（读侧 parseExtraBodyObject 收窄）。 */
    extraBody: r.extraBody ?? null,
    contextWindow: r.contextWindow,
    maxOutputTokens: r.maxOutputTokens,
    inputTypes: parseInputTypes(r.inputTypes),
    outputTypes: parseOutputTypes(r.outputTypes),
    capabilities: parseCapabilities(r.capabilities),
    reasoningLevels: parseReasoningLevels(r.reasoningLevels),
    reasoningParamMapping: parseReasoningParamMapping(r.reasoningParamMapping),
    smartConfig: r.smartConfig,
  };
}

/** 按名取一个远端模型条目的连接参数（apiKey 已在仓库读侧解密；找不到回 null）。
 *  测试页的对话测试（ISSUE #4080）用它按名拼 chat 请求，不重读整份候选。 */

export async function resolveRemoteModelConnection(name: string): Promise<{
  apiKey: string | null;
  baseUrl: string | null;
  capabilities: ReadonlyArray<string>;
  name: string;
} | null> {
  const [remoteRows, providerRows] = await Promise.all([
    remoteModelRepository.list(),
    llmProviderRepository.list(),
  ]);
  const hit = remoteRows.find((r) => r.name === name);
  if (!hit) {
    return null;
  }
  const entry = entryFromRemoteRow(hit, providerRows);
  return {
    apiKey: entry.apiKey ?? null,
    baseUrl: entry.baseUrl ?? null,
    capabilities: entry.capabilities ?? [],
    name: entry.name,
  };
}

/* 按层叠加出最终生效的 LLM 配置：
 *   1. process.env（作为默认值）
 *   2. 数据库里的单例行（用户在设置界面里的覆盖）
 *   3. 单次请求的覆盖（很少用；浏览器从不发送 apiKey）
 *
 * 温度解析优先级：override.taskType 的用户覆盖 → override.temperature →
 * 该任务类型的推荐默认（TASK_TYPES.defaultTemperature）→ DB.temperature（全局）
 *
 * 模型解析：override.model 命中 extraModels 里带独立 baseUrl / apiKey 的远端
 * 条目时，本次请求改走该条目的连接参数（未配置的继续用全局值）。
 */
function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function buildExtraModels(
  split: ReturnType<typeof splitExtraModels>,
  remoteEntries: ReadonlyArray<RemoteModelEntry>,
): Array<RemoteModelEntry> {
  return [
    ...split.localNames.map((n) => ({
      name: n,
      baseUrl: null,
      apiKey: null,
      /* SAFETY: 类型断言已复核 */
      kind: null as RemoteModelKind | null,
    })),
    ...remoteEntries,
    ...split.remoteEntries,
  ];
}

async function applyDbConfig(cfg: LLMConfig): Promise<void> {
  const row = await llmConfigRepository.findSingleton();
  if (!row) {
    return;
  }
  // DB 行按宽松对象视图读：json 列（extraModels / temperatureByTask）形状不保证，
  // 其余列由下方的白名单收窄。
  const rowRecord = asRecord(row);
  // 只接受白名单内的 provider；非法值保留 env 默认，下游按「非 remote 即本地」处理。
  if (isLLMProviderType(row.provider)) {
    cfg.provider = row.provider;
  }
  if (row.baseUrl) {
    cfg.baseUrl = row.baseUrl;
  }
  if (row.model) {
    cfg.model = row.model;
  }
  // 两类候选分开存：`llmConfig.extraModels` 是本地 ollama 候选（纯名字，无
  // apiKey），远端独立模型在 `remoteModel` 表。读取时合并两者，保证下游
  //（运行时按名找 baseUrl/apiKey、设置页候选清单、工坊分组）行为不变。
  const split = splitExtraModels(rowRecord?.["extraModels"]);
  const remoteRows = await remoteModelRepository.list();
  const providerRows = await llmProviderRepository.list();
  const remoteEntries = remoteRows.map((r) => entryFromRemoteRow(r, providerRows));
  // 合并两来源：本地候选名 + 远端表条目。`split.remoteEntries` 在列里不该再
  // 出现（写入侧只落字符串），仍一并合并是因为**读侧不假设写入侧守规矩**——
  // 列里真混进对象时把它当远端条目读出来，总好过把整份候选清单判成畸形丢掉。
  cfg.extraModels = buildExtraModels(split, remoteEntries);
  const apiKey = nonEmptyString(row.apiKey);
  if (apiKey !== undefined) {
    cfg.apiKey = apiKey;
  }
  /* temperature / maxTokens 是必填 number，直接赋值。 */
  cfg.temperature = row.temperature;
  // temperatureByTask 是 json 列，读出来是 unknown —— 形状由 resolveTaskTemperature 消费，
  // 只收「键在任务白名单、值是数字」的项，非法键丢弃。
  const taskTemperatures = asRecord(rowRecord?.["temperatureByTask"]);
  if (taskTemperatures !== null && isTaskTemperatureRecord(taskTemperatures)) {
    cfg.temperatureByTask = taskTemperatures;
  }
  cfg.maxTokens = row.maxTokens;
}

function applyOverrideEntry(cfg: LLMConfig, entry: RemoteModelEntry): void {
  const baseUrl = nonEmptyString(entry.baseUrl);
  if (baseUrl !== undefined) {
    cfg.baseUrl = baseUrl;
  }
  const apiKey = nonEmptyString(entry.apiKey);
  if (apiKey !== undefined) {
    cfg.apiKey = apiKey;
  }
  if (entry.apiFormat !== null && entry.apiFormat !== undefined) {
    cfg.apiFormat = entry.apiFormat;
  }
  const extraBody = typeof entry.extraBody === "string" ? entry.extraBody.trim() : "";
  if (extraBody !== "") {
    /* 额外请求体字段：空白 / 非字符串 → 未配置，不发送。 */
    cfg.extraBody = extraBody;
  }
}

function applyOverride(cfg: LLMConfig, override: LLMRequestOptions): void {
  if (override.provider) {
    cfg.provider = override.provider;
  }
  const baseUrl = nonEmptyString(override.baseUrl);
  if (baseUrl !== undefined) {
    cfg.baseUrl = baseUrl;
  }
  const model = nonEmptyString(override.model);
  if (model !== undefined) {
    cfg.model = model;
    // 工坊 / 设置页按名字切换模型：命中带独立连接参数的候选条目时改走该条目
    const entry = cfg.extraModels?.find((e) => e.name === model && Boolean(e.baseUrl ?? e.apiKey));
    if (entry) {
      applyOverrideEntry(cfg, entry);
    }
  }
  cfg.temperature = resolveTaskTemperature({
    taskType: override.taskType,
    explicitTemperature: override.temperature,
    overrides: cfg.temperatureByTask ?? null,
    fallback: cfg.temperature,
  });
  /* 同上：maxTokens 是 number。 */
  if (override.maxTokens !== undefined) {
    cfg.maxTokens = override.maxTokens;
  }
}

export async function getLLMConfig(override?: LLMRequestOptions): Promise<LLMConfig> {
  const cfg: LLMConfig = { ...ENV_DEFAULTS };

  try {
    await applyDbConfig(cfg);
  } catch (error) {
    // 数据库不可用 —— 回落到环境变量里的默认值。回落语义保留，但**故障必须可见**
    // （#4419 / 硬规则 4）：此前静默吞掉，用户配置好的远程模型/密钥无声失效，
    // 报的是「尚未配置生效模型」这种与真实原因完全无关的错，日志里找不到 DB 故障。
    logger.warn(errorText(error, "[llm] 配置行读取失败，本次请求按 env 默认配置执行"));
  }

  if (override) {
    applyOverride(cfg, override);
  }

  return cfg;
}

/** 客户端可读写形状（configGet 出口）：
 *  extraModels 保持类型区分 —— 本地 ollama 候选为字符串、远端独立模型为条目对象，
 *  这样设置页保存时 configSave 能按「字符串 vs 对象」把它们各自写回正确的地方，
 *  不把本地候选误判成远端模型。
 */
export async function getConfigForClient() {
  const cfg = await getLLMConfig();
  /* 重新从 DB 组装：本地候选(字符串) + 远端表条目(对象)，避免 getLLMConfig 的
   * 内部对象化丢失「本地/远端」的类型区分。
   *
   * 两条来源**各自独立读取**（ISSUE #5440）：远端候选住在 `remoteModel` 表里，与
   * `llmConfig` 那张单例行毫无关系。此前整段包在 `if (row)` 里，于是 `findSingleton()`
   * 按字面量 `id = 'singleton'` 取不到行（历史 / 手写 / 迁移写出的是别的 id）时，
   * `extraModels` 恒为 `[]` 且一声不响 —— 「模型适配」页的候选清单整页空态，而服务端
   * 其余读数（`workshopAdaptersSummary` / `providersGet`）全绿。一行配置行的 id 写偏，
   * 不该顺手把另一张表的数据一起吞掉。 */
  const [row, remoteRows, providerRows] = await Promise.all([
    llmConfigRepository.findSingleton(),
    remoteModelRepository.list(),
    llmProviderRepository.list(),
  ]);
  const split = splitExtraModels(asRecord(row)?.["extraModels"]);
  /* 停用模型 / 停用供应商下的模型都不下发（#5891）：两道闸都开才进候选。
   * 历史遗留（providerId 为空）的行照旧下发 —— 它们不属于任何供应商，迁移在
   * 供应商列表那一侧做；找不到对应供应商行的孤儿行也照旧，不因一条坏关联
   * 把整个候选清单吞掉。 */
  const enabledProviders = new Set(providerRows.filter((p) => p.enabled).map((p) => p.id));
  const tableEntries: Array<RemoteModelEntry> = remoteRows
    .filter((r) => r.enabled && (r.providerId === null || enabledProviders.has(r.providerId)))
    .map((r) => entryFromRemoteRow(r, providerRows));
  // 读取层兜底归并：`remoteModel` 表里若存着指向本机回环、且不带 apiKey 的条目，
  // 那是「本地 ollama 被错存成了远端」，折回本地候选字符串下发 —— 工坊下拉与设置页
  // 因此不会再把它挂「远端」小标。配置行缺席时回环判定退化为「无全局 baseUrl」。
  const folded = foldRemoteToLocal(
    [...tableEntries, ...split.remoteEntries],
    split.localNames,
    row?.baseUrl,
  );
  const extra: Array<string | RemoteModelEntry> = [...folded.localNames, ...folded.remoteEntries];
  const cfgSafe: LLMConfig = { ...cfg };
  delete cfgSafe.apiKey;
  const extraSafe = extra.map((e) =>
    /* e 经 typeof 收窄为 object，类型已是 RemoteModelEntry（非空）。 */
    typeof e === "object" ? maskRemoteEntryForClient(e) : e,
  );
  return {
    ...cfgSafe,
    hasApiKey: Boolean(cfg.apiKey),
    apiKey: undefined,
    extraModels: extraSafe,
  };
}

/** 下发给客户端的远端条目：明文密钥一律剥掉（台账 A4），但**留下「这条存过密钥」**。
 *
 * 那半个信息不是锦上添花：客户端拿不到密钥，就分不清「这条从来没配过」与
 * 「这条配过、这次用户没重填」，而设置页保存是「整份清单覆盖」（`replaceAll`）——
 * 于是「没带」被读成「清空」，密钥隔一次保存就没（台账 A11）。
 * 有了 `hasApiKey`，回写时未重填的条目就**省略** `apiKey` 键，而不是填 `null`。
 *
 * #3501 起远端模型的窗口 / 能力 / 推理参数由供应商页（`providersGet`）维护，
 * 这里只保留工坊下拉需要的身份与连接信息（外加 `providerId` 供分组），
 * 不再把内部配置整包发给浏览器。 */
function maskRemoteEntryForClient(e: RemoteModelEntry): RemoteModelEntry {
  const { apiKey, ...rest } = e;
  return {
    name: rest.name,
    baseUrl: rest.baseUrl ?? null,
    kind: rest.kind ?? null,
    providerId: rest.providerId ?? null,
    hasApiKey: Boolean(apiKey) || rest.hasApiKey === true,
  };
}

/** 把 Node fetch 的网络层 TypeError（如 `fetch failed`）翻译成可操作的人话。
 *  历史 bug：Ollama 未启动 / 远端不可达时，用户只看到一句 `fetch failed`，
 *  既不知道是连不上本地 Ollama 还是远端 Key 无效，也没提示怎么处理。 */
export function describeFetchFailure(e: unknown, cfg: LLMConfig): string {
  /* 预算到点 / 外部取消（AbortSignal.timeout 抛 TimeoutError，调用方 abort 抛 AbortError）：
   * 这不是网络故障，文案要点明「等了多久被中止」，别落进下面的 DNS / 拒连分类。 */
  if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) {
    return e.name === "TimeoutError"
      ? `LLM 上游等待超时（${cfg.baseUrl.replace(/\/$/, "")}）：一次生成在预算内没有等到响应，已中止本次调用。请检查模型服务是否卡死，或稍后重试。`
      : `LLM 请求已中止（${cfg.baseUrl.replace(/\/$/, "")}）：调用方取消了本次生成。`;
  }
  /* 非 TypeError（未预期的抛值形态）：与全库同一个取值出口，
   * 免得 `String(e)` 那一路把非 Error 抛值渲染成 `[object Object]`。 */
  if (!(e instanceof TypeError)) {
    return errorMessage(e, "网络请求失败");
  }
  // 运行期取 `cause`（Node 的 fetch TypeError 会挂它），按 unknown 处理。
  const cause: unknown = Reflect.get(e, "cause");
  const causeMsg =
    cause instanceof Error
      ? String(cause.message)
      : cause === null || cause === undefined
        ? ""
        : typeof cause === "string"
          ? cause
          : JSON.stringify(cause);
  const base = cfg.baseUrl.replace(/\/$/, "");
  const local = cfg.provider === "local" || isLoopbackBaseUrl(base);
  // 常见 Node undici 底层错误码
  if (/ECONNREFUSED|ECONNRESET/.test(causeMsg)) {
    return local
      ? `连不上本地服务（${base}）：连接被拒绝。请确认本地 ${cfg.model ? "Ollama/LM Studio" : "模型服务"} 已启动，或检查 Base URL 端口是否正确。`
      : `连不上远端服务（${base}）：连接被拒绝。请检查网络、Base URL 是否正确，或服务是否在运行。`;
  }
  if (/ENOTFOUND|getaddrinfo|DNS|EAI_AGAIN/.test(causeMsg)) {
    return `域名解析失败（${base}）：地址不存在或网络未连通，请检查 Base URL 与网络。`;
  }
  if (/ETIMEDOUT|timeout|timed out/i.test(causeMsg)) {
    return `连接超时（${base}）：服务无响应。本地请确认 Ollama 已启动；远端请检查网络与接口可达性。`;
  }
  if (local) {
    return `调用本地模型失败（${base}）：${causeMsg || "无法连接"}。请确认本地 Ollama/LM Studio 已启动且已拉取模型 ${cfg.model || ""}。`;
  }
  return `调用远端模型失败（${base}）：${causeMsg || errorMessage(e, "未知错误")}。请检查 Base URL / API Key / 网络。`;
}

/**
 * 取「视觉评审」生效配置（P8-2）：模型名走 `pickVisionModelName`（显式指定 → 候选里
 * 显式声明支持图片输入的模型），并按名字回查远端条目的连接参数（baseUrl / apiKey / 格式）。
 * 没有任何能确认看图能力的模型时返回 null（调用方报可行动错误，不回落文本主模型）。
 */
