/**
 * `repository-llm-config.ts` — LLM 配置单例仓储（Drizzle 版，AES-256-GCM 落盘）。
 *
 * 从 `./repository-user` 按 `max-classes-per-file`（ISSUE #6444）拆出。`LlmConfigPatch`
 * 与两个加解密小件跟着本类走（只有它用）；跨表保存入口在 `./repository-llm-settings`。
 */
import "server-only";

import { db } from "~/lib/db";
import { firstRowOfExisting, firstRowRequired } from "./repository-row";
import { decryptLlmKey, encryptLlmKey } from "~/lib/llm/secrets";
import type { RawExtraModel } from "~/lib/llm/types";
import { llmConfig, parseNullableJsonColumn, type LlmConfig } from "~/server/db/schema";
import { eq } from "drizzle-orm";
import type { DbExecutor } from "./repository-executor-types";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";

/* ── 逐条解密远端模型条目里的独立 apiKey（与整表 apiKey 字段同密） ─────── */
function decryptRow(row: LlmConfig): LlmConfig {
  const apiKey = decryptLlmKey(row.apiKey);
  const extraModels = Array.isArray(row.extraModels)
    ? row.extraModels.map((item: unknown) => {
        if (typeof item === "object" && item !== null && "apiKey" in item) {
          const rec = { ...item };
          if (typeof rec.apiKey === "string") {
            rec.apiKey = decryptLlmKey(rec.apiKey);
          }
          return rec;
        }
        return item;
      })
    : row.extraModels;
  return { ...row, apiKey, extraModels };
}

type EncryptedLlmInput = {
  apiKey: string | null | undefined;
  extraModels: Array<RawExtraModel> | null | undefined;
};

function buildLlmPatch(
  input: LlmConfigPatch,
  extraModelsJson: Array<unknown> | null,
  taskJson: Record<string, number> | null,
  enc: EncryptedLlmInput,
): Partial<LlmConfig> {
  const patch: Partial<LlmConfig> = {};
  if (input.provider !== undefined) {
    patch.provider = input.provider;
  }
  if (input.baseUrl !== undefined) {
    patch.baseUrl = input.baseUrl;
  }
  if (input.model !== undefined) {
    patch.model = input.model;
  }
  if (input.extraModels !== undefined) {
    patch.extraModels = extraModelsJson;
  }
  if (input.apiKey !== undefined) {
    patch.apiKey = enc.apiKey ?? null;
  }
  if (input.temperature !== undefined) {
    patch.temperature = input.temperature;
  }
  if (input.temperatureByTask !== undefined) {
    patch.temperatureByTask = taskJson;
  }
  if (input.maxTokens !== undefined) {
    patch.maxTokens = input.maxTokens;
  }
  return patch;
}

/** 落库前加密：apiKey 字段 + 每个远端条目的独立 apiKey。 */
function encryptInput(
  apiKey: string | null | undefined,
  extraModels: Array<RawExtraModel> | null | undefined,
): {
  apiKey: string | null | undefined;
  extraModels: Array<RawExtraModel> | null | undefined;
} {
  const encKey = encryptLlmKey(apiKey ?? null);
  const encExtra = extraModels
    ? extraModels.map((item) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型说不可能，DB 的 JSON 列里历史数据可能带 null 条目：typeof null === "object" 会漏过 object 判据，随后 `"apiKey" in null` 当场抛
        if (typeof item === "object" && item !== null && "apiKey" in item) {
          return {
            ...item,
            apiKey: encryptLlmKey(typeof item.apiKey === "string" ? item.apiKey : null),
          };
        }
        return item;
      })
    : extraModels;
  return { apiKey: encKey, extraModels: encExtra };
}

/**
 * 设置页一次保存提交的 `llmConfig` 补丁形状。
 *
 * 单独具名（而不是在两个签名里各写一遍行内对象）：`upsertSingleton` 与
 * `saveLlmSettings` 吃的是**同一份**用户输入，抄两份就会漂 —— 漂的形态是
 * 「路由多传一格，而那一格在保存路径上被静默丢掉」。
 * 每一格都是**三态**：缺键 = 不动，`undefined` 同义；显式给值才覆盖。
 */
export type LlmConfigPatch = {
  apiKey?: string | null | undefined;
  baseUrl?: string | undefined;
  /** 候选模型：旧纯名字字符串 / 新条目对象（远端条目可带独立 baseUrl、apiKey） */
  extraModels?: Array<RawExtraModel> | null | undefined;
  maxTokens?: number;
  model?: string;
  provider?: string;
  temperature?: number;
  temperatureByTask?: unknown;
};

export class LlmConfigRepository {
  /**
   * 读取单例；返回时已解密（内存中为明文，DB 里为密文）。
   * `executor` 只在不传时才落到模块级连接 —— 事务里的读必须与同一事务的写走同一条连接，
   * 否则读到的是提交前的旧行（#2592 期望 2）。
   */
  async findSingleton(executor?: DbExecutor): Promise<LlmConfig | null> {
    const rows = await (executor ?? db)
      .select()
      .from(llmConfig)
      .where(eq(llmConfig.id, "singleton"))
      .limit(1);
    return rows[0] ? decryptRow(rows[0]) : null;
  }

  async upsertSingleton(input: LlmConfigPatch, executor?: DbExecutor): Promise<LlmConfig> {
    const exec = executor ?? db;
    const taskJson =
      input.temperatureByTask === undefined
        ? null
        : parseNullableJsonColumn(
            "llmConfig.temperatureByTask",
            input.temperatureByTask,
            "singleton",
          );
    const enc = encryptInput(input.apiKey, input.extraModels);
    const extraModelsJson = parseNullableJsonColumn(
      "llmConfig.extraModels",
      enc.extraModels ?? null,
      "singleton",
    );
    /* 读—改—写三条语句落在**同一个** executor 上：本方法自己是 read-modify-write，
     * 读若走模块级连接，被 `saveLlmSettings` 传进事务调用时就会读到提交前的旧行，
     * patch 也就按一份已经不存在的状态算出来（#2592 期望 2）。 */
    const existing = await this.findSingleton(exec);
    if (!existing) {
      const rows = await exec
        .insert(llmConfig)
        .values({
          id: "singleton",
          provider: input.provider ?? "local",
          baseUrl: input.baseUrl ?? OLLAMA_DEFAULT_BASE_URL,
          model: input.model ?? "",
          extraModels: extraModelsJson,
          apiKey: enc.apiKey ?? null,
          temperature: input.temperature ?? 0.7,
          temperatureByTask: taskJson,
          maxTokens: input.maxTokens ?? 2048,
        })
        .returning();
      return decryptRow(firstRowRequired(rows, "LLM 配置写入"));
    }
    const patch = buildLlmPatch(input, extraModelsJson, taskJson, enc);
    const rows = await exec
      .update(llmConfig)
      .set(patch)
      .where(eq(llmConfig.id, "singleton"))
      .returning();
    /* 单例行（id = "singleton"）理论上总在；缺席按「资源不存在」抛出，
     * 不把 `undefined` 冒充成 `LlmConfig` 往下游传。 */
    return decryptRow(firstRowOfExisting(rows, "LLM 配置不存在"));
  }
}

export const llmConfigRepository = new LlmConfigRepository();
