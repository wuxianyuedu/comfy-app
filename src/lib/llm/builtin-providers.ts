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
 * 数据住在 **`builtin-providers.json`**（ISSUE #5880）：开发检出里，设置页
 * 「远程模型 → 供应商详情」头部那颗「保存为预置」把**界面上这一条**写回它，
 * 随后由人随代码提交（与模型适配器的官方预制 #5401 同一套手法）。这份 `.ts`
 * 只留形状、解析器与自检 —— 三种读者（开发检出现读 / 桌包静态快照 / 写回生成）
 * 都过 `parseBuiltinProvidersDoc` 同一把尺。
 *
 * 新增供应商或模型 = 改那份 JSON（或界面上保存）+ 通过 `builtinProviderProblems()`
 * 的校验；不要另写一份列表。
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
import bundledBuiltinProviders from "./builtin-providers.json";
import { isRecord } from "~/lib/is-record";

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
 * 入库基线里的**一条**供应商（`builtin-providers.json` 的形状，ISSUE #5880）。
 *
 * 只收**差异字段**：窗口 / 输出上限 / 输入类型 / 能力仍按模型名推断
 * （`inferModelDefaults`，上游规则一变不用跟着改一整份文件），这里写的是
 * 「推断不出来、或预置要压过推断」的那几格。
 *
 * 文件由开发检出上的「保存为预置」写入（`saveBuiltinProviderPreset`），
 * 随后由人随代码提交 —— 与模型适配器的官方预制（#5401）同一套手法。
 */
export type BuiltinProviderDocModel = Partial<Omit<BuiltinModelSeed, "id" | "name">> & {
  name: string;
};

export type BuiltinProviderDocEntry = Omit<BuiltinProviderSeed, "id" | "models"> & {
  models: Array<BuiltinProviderDocModel>;
  /** 稳定 id 的 slug 段（`builtin:provider:<slug>`）。 */
  slug: string;
};

export type BuiltinProvidersDoc = {
  providers: Array<BuiltinProviderDocEntry>;
  version: number;
};

/** 供应商这一层允许出现在基线文件里的差异字段（其余一律丢弃）。 */
const PROVIDER_PATCH_KEYS: ReadonlyArray<string> = ["apiFormat", "baseUrl", "name"];
/** 模型这一层同理：`id` 由 slug + 名字派生，绝不从文件里读（否则改名后 id 会漂）。 */
/** 模型这一层允许落盘的差异字段（`kind` 单独处理，见 `builtinProvidersToDoc`）。 */
const MODEL_PATCH_KEYS: ReadonlyArray<Exclude<keyof BuiltinModelSeed, "id">> = [
  "apiFormat",
  "capabilities",
  "contextWindow",
  "enabled",
  "inputTypes",
  "kind",
  "maxOutputTokens",
  "outputTypes",
  "reasoningLevels",
  "reasoningParamMapping",
];

/** 从 `raw` 里挑出 `keys` 列出的格子（其余一律丢弃）。
 *
 *  刻意不写成「挑完就是一个 `Partial<T>`」：那需要一次整对象断言，
 *  而基线文件的内容本来就没被运行时校验过。调用方按名逐格取用。 */
function pickKeys(
  source: Record<string, unknown>,
  keys: ReadonlyArray<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  return out;
}

/** 「这一格没配」：`undefined` / `null` / 空数组，都不该落进基线文件。 */
function isEmptyField(value: unknown): boolean {
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

/** 按名把一格从源写进目标（`out` 与 `source` 同类，不做整对象断言）。 */
function assignField<T>(out: T, source: T, key: Exclude<keyof T, "id">): void {
  out[key] = source[key];
}

function parseDocModel(raw: unknown, providerSlug: string): BuiltinModelSeed | null {
  if (!isRecord(raw)) {
    return null;
  }
  const name = typeof raw["name"] === "string" ? raw["name"].trim() : "";
  if (name === "") {
    return null;
  }
  const patch = patchModelFields(pickKeys(raw, MODEL_PATCH_KEYS));
  const kind =
    patch.kind === "image" || patch.kind === "video" || patch.kind === "chat" ? patch.kind : "chat";
  /* 用途决定基线形态：媒体模型没有文本窗口概念，文本模型靠 `inferModelDefaults`
   * 推断窗口 / 输入类型。差异字段最后盖上去，与改代码前的手写产物逐字同形。 */
  const base =
    kind === "chat" ? chatModel(providerSlug, name) : mediaModel(providerSlug, name, kind);
  return { ...base, ...patch, id: base.id, name, kind };
}

/** 基线文件里模型那一层的差异字段：按名取、按名收窄（未声明的键丢弃）。 */
function patchModelFields(raw: Record<string, unknown>): Partial<BuiltinModelSeed> {
  const patch: Partial<BuiltinModelSeed> = {};
  for (const key of MODEL_PATCH_KEYS) {
    const value = raw[key];
    /* 空数组 = 「这一格没配」：留着它会把推断出来的窗口 / 输入类型盖成空。 */
    if (!isEmptyField(value)) {
      /* 逐键写回：`key` 与值的合法性由 `builtinProviderProblems()` 在写库前把关，
       * 这里只做形状搬运，不做第二套校验器。 */
      Reflect.set(patch, key, value);
    }
  }
  return patch;
}

function parseDocProvider(raw: unknown): BuiltinProviderSeed | null {
  if (!isRecord(raw)) {
    return null;
  }
  const slug = typeof raw["slug"] === "string" ? raw["slug"].trim() : "";
  const name = typeof raw["name"] === "string" ? raw["name"].trim() : "";
  const baseUrl = typeof raw["baseUrl"] === "string" ? raw["baseUrl"].trim() : "";
  const patch = pickKeys(raw, PROVIDER_PATCH_KEYS);
  if (slug === "" || name === "" || baseUrl === "") {
    return null;
  }
  const models = (Array.isArray(raw["models"]) ? raw["models"] : [])
    .map((model) => parseDocModel(model, slug))
    .filter((model): model is BuiltinModelSeed => model !== null);
  if (models.length === 0) {
    return null;
  }
  return {
    id: builtinProviderId(slug),
    name,
    baseUrl,
    apiFormat:
      typeof patch["apiFormat"] === "string" && isLlmApiFormat(patch["apiFormat"])
        ? patch["apiFormat"]
        : "chat-completions",
    models,
  };
}

/**
 * 把基线文件的形状归一成注册表（坏条目丢弃，不抛）。
 *
 * 归一化是**唯一**的解析口：静态 import 的那份快照、开发检出现读的那份、
 * 以及「保存为预置」写回前的那一次，都过这一把尺 —— 三处各写一遍就会在某一处
 * 漂移，而漂移的表现是「界面上保存的东西重启后少了半截」。
 */
export function parseBuiltinProvidersDoc(raw: unknown): Array<BuiltinProviderSeed> {
  if (!isRecord(raw) || !Array.isArray(raw["providers"])) {
    return [];
  }
  return raw["providers"]
    .map((provider) => parseDocProvider(provider))
    .filter((provider): provider is BuiltinProviderSeed => provider !== null);
}

/** 按名取模型的一格（反向归一化用；不在词表里的键返回 `undefined`）。 */
function modelField(model: BuiltinModelSeed, key: Exclude<keyof BuiltinModelSeed, "id">): unknown {
  return model[key];
}

/**
 * 反向：注册表 → 基线文件的形状（「保存为预置」写回前用）。
 * 只写差异字段：与按名字推断出来的那一份**逐字相同**的格子不落盘 ——
 * 否则上游推断规则一改，基线里那些陈旧副本就把它盖掉。
 */
export function builtinProvidersToDoc(
  providers: ReadonlyArray<BuiltinProviderSeed>,
): BuiltinProvidersDoc {
  return {
    version: 1,
    providers: providers.map((provider) => ({
      slug: provider.id.startsWith(PROVIDER_ID_PREFIX)
        ? provider.id.slice(PROVIDER_ID_PREFIX.length)
        : provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      apiFormat: provider.apiFormat,
      models: provider.models.map((model) => {
        const inferred =
          model.kind === "chat"
            ? chatModel("seed", model.name)
            : mediaModel("seed", model.name, model.kind);
        /* `kind` 一律显式落盘：它决定基线形态（媒体模型没有文本窗口），
         * 与按名字推断出来的那一份天然不同，不能当「差异格」跳过。 */
        const entry: BuiltinProviderDocModel = { name: model.name, kind: model.kind };
        for (const key of MODEL_PATCH_KEYS) {
          if (key === "kind") {
            continue;
          }
          /* 逐键按名取值：值与推断出来的那一份逐字相同就不落盘。
           * **空数组 / `null` 一律当「没配」**（`isEmptyField`）：界面上那一屏下发的是
           * 解析后的形状（没配 = `[]`），把它原样写进基线会让每条模型都长出一串
           * `"outputTypes": []` —— 那不是差异，是把「没配」写成了「配成空」。 */
          const value = modelField(model, key);
          if (isEmptyField(value)) {
            continue;
          }
          if (JSON.stringify(value) === JSON.stringify(modelField(inferred, key))) {
            continue;
          }
          assignField(entry, model, key);
        }
        return entry;
      }),
    })),
  };
}

/**
 * 预置供应商（按供应商分组；列表顺序即设置页左列顺序）。
 * 只收**已核实过接口域**的供应商：Base URL 不带版本段（版本段由应用拼）。
 * 模型名是预设起点，用户可在设置页改名 / 改窗口；种子只在缺行时插入。
 *
 * 数据在 `builtin-providers.json`（ISSUE #5880）：开发检出里现读磁盘上的那一份
 * （见 `builtin-providers-presets.server.ts`），桌包 / 浏览器侧读这里静态打进包的
 * 快照。两者同源、同一把归一化的尺（`parseBuiltinProvidersDoc`）。
 */
export const BUILTIN_PROVIDERS: ReadonlyArray<BuiltinProviderSeed> =
  parseBuiltinProvidersDoc(bundledBuiltinProviders);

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
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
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
