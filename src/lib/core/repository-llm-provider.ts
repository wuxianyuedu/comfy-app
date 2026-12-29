/**
 * `repository-llm-provider.ts` — LLM 供应商仓储（ISSUE #3501）。
 *
 * 从 `./repository-user` 按 `max-classes-per-file`（ISSUE #6444）拆出。
 */
import "server-only";

import { db } from "~/lib/db";
import { firstRowOfExisting, firstRowRequired } from "./repository-row";
import { AppError } from "./errors";
import { isSqliteUniqueViolation } from "~/lib/sqlite/sqlite-error";
import { decryptLlmKey, encryptLlmKey } from "~/lib/llm/secrets";
import { isLlmApiFormat } from "~/lib/llm/provider-types";
import { llmProvider, remoteModel, type LlmProvider } from "~/server/db/schema";
import { eq, isNull } from "drizzle-orm";
import { SETTINGS_DB_WRITE } from "~/lib/retry-policy";

import { llmConfigRepository } from "./repository-llm-config";
import { runWithSqliteBusyRetry } from "~/lib/sqlite/sqlite-busy-retry";

export type LlmProviderInput = {
  /** 缺省 = 新建；更新时省略 = 不动既有（格式已下移到模型级，见 #3517）。 */
  apiFormat?: string | undefined;
  /** 三态：缺键 = 不动既有、`null`/空白 = 清空、非空串 = 加密后写入 */
  apiKey?: string | null | undefined;
  baseUrl: string;
  id?: string | undefined;
  name: string;
};

/* ── LLM 供应商仓储（#3501）──────────────────────────────────────── */

function decryptProviderRow(row: LlmProvider): LlmProvider {
  return { ...row, apiKey: decryptLlmKey(row.apiKey) };
}

export class LlmProviderRepository {
  /** 全部供应商（按创建先后），apiKey 已解密。 */
  async list(): Promise<Array<LlmProvider>> {
    const rows = await db.select().from(llmProvider).orderBy(llmProvider.createdAt);
    return rows.map(decryptProviderRow);
  }

  async findById(id: string): Promise<LlmProvider | null> {
    const rows = await db.select().from(llmProvider).where(eq(llmProvider.id, id)).limit(1);
    return rows[0] ? decryptProviderRow(rows[0]) : null;
  }

  /** 预置供应商补种（ISSUE #5660）：只插入缺行，撞 id / 名字唯一索引时静默不动。
   *  不写 apiKey —— 预置供应商的密钥由用户在设置页配置。 */
  async insertBuiltIn(input: {
    apiFormat: string;
    baseUrl: string;
    id: string;
    name: string;
  }): Promise<boolean> {
    const rows = await db
      .insert(llmProvider)
      .values({
        id: input.id,
        name: input.name,
        baseUrl: input.baseUrl,
        apiFormat: input.apiFormat,
        apiKey: null,
      })
      .onConflictDoNothing()
      .returning({ id: llmProvider.id });
    return rows.length > 0;
  }

  /** 供应商总开关（#5891）：只翻 enabled 一列，不碰密钥 / 地址 / 模型行。 */
  async setEnabled(id: string, enabled: boolean): Promise<LlmProvider> {
    const rows = await db
      .update(llmProvider)
      .set({ enabled, updatedAt: new Date() })
      .where(eq(llmProvider.id, id))
      .returning();
    return decryptProviderRow(firstRowOfExisting(rows, `供应商不存在: ${id}`));
  }

  async save(input: LlmProviderInput): Promise<LlmProvider> {
    const name = input.name.trim();
    if (name === "") {
      throw new Error("供应商名称不能为空");
    }
    const baseUrl = input.baseUrl.trim();
    const apiFormat = isLlmApiFormat(input.apiFormat) ? input.apiFormat : "chat-completions";
    if (input.id !== undefined) {
      const patch: Record<string, unknown> = { name, baseUrl, updatedAt: new Date() };
      /* 省略 apiFormat = 不动既有：格式已下移到模型级（#3517），详情页不再编辑它，
       * 拿默认值覆盖会把历史供应商的协议悄悄改回 chat-completions。 */
      if (input.apiFormat !== undefined) {
        patch["apiFormat"] = apiFormat;
      }
      if (input.apiKey !== undefined) {
        patch["apiKey"] =
          input.apiKey === null || input.apiKey.trim() === ""
            ? null
            : encryptLlmKey(input.apiKey.trim());
      }
      try {
        const rows = await db
          .update(llmProvider)
          .set(patch)
          .where(eq(llmProvider.id, input.id))
          .returning();
        return decryptProviderRow(firstRowOfExisting(rows, `供应商不存在: ${input.id}`));
      } catch (error) {
        /* 改名撞 `llmProvider_name_uniq`（ISSUE #3866）：转成可读的冲突错误，
         * 不把裸 SQLite 约束错误漏给前端。 */
        if (isSqliteUniqueViolation(error)) {
          throw new AppError(`供应商名称已被使用：${name}`, "conflict.provider_name", 409);
        }
        throw error;
      }
    }
    /* 新建（ISSUE #3866）：并发/重名建同名供应商时，后到者原先拿到的是裸 SQLite
     * 约束错误（500）。「重名当场拒绝、失败看得见」的既有语义不变（见
     * repository.test.ts 同名用例），变的只是失败形态：捕获唯一冲突转成可读的
     * 409 冲突错误，不再把驱动原文漏给前端。 */
    try {
      const rows = await db
        .insert(llmProvider)
        .values({
          name,
          baseUrl,
          apiFormat,
          apiKey: encryptLlmKey(input.apiKey?.trim() ? input.apiKey.trim() : null),
        })
        .returning();
      return decryptProviderRow(firstRowRequired(rows, "供应商写入"));
    } catch (error) {
      if (isSqliteUniqueViolation(error)) {
        throw new AppError(`供应商名称已被使用：${name}`, "conflict.provider_name", 409);
      }
      throw error;
    }
  }

  /** 删除供应商及其名下模型（同一事务：留着孤儿模型会让列表出现「无主」条目）。 */
  async delete(id: string): Promise<void> {
    await runWithSqliteBusyRetry(
      () =>
        db.transaction(
          async (tx) => {
            await tx.delete(remoteModel).where(eq(remoteModel.providerId, id));
            await tx.delete(llmProvider).where(eq(llmProvider.id, id));
          },
          { behavior: "immediate" },
        ),
      { policy: SETTINGS_DB_WRITE },
    );
  }

  /**
   * 历史遗留模型（`providerId IS NULL`）迁进「默认供应商」。
   *
   * 为什么读侧做而不是一次性迁移脚本：`remoteModel` 是用户已经配好的数据，
   * 迁移必须幂等、且不能因为某次没跑就把模型从列表里藏起来。每次读供应商列表
   * 前跑一遍，代价是一次 `WHERE providerId IS NULL LIMIT 1`（无孤儿时立刻返回）。
   * 已有供应商时优先挂到最早创建的那一个（不新造第二个「默认」）。
   */
  async ensureLegacyProvider(): Promise<void> {
    const orphans = await db
      .select({ id: remoteModel.id })
      .from(remoteModel)
      .where(isNull(remoteModel.providerId))
      .limit(1);
    if (orphans.length === 0) {
      return;
    }
    await runWithSqliteBusyRetry(
      () =>
        db.transaction(
          async (tx) => {
            const existing = await tx
              .select()
              .from(llmProvider)
              .orderBy(llmProvider.createdAt)
              .limit(1);
            let provider = existing[0];
            if (provider === undefined) {
              const cfg = await llmConfigRepository.findSingleton(tx);
              const rows = await tx
                .insert(llmProvider)
                .values({
                  name: "默认供应商",
                  baseUrl: cfg?.baseUrl ?? "",
                  apiFormat: "chat-completions",
                })
                .returning();
              provider = firstRowRequired(rows, "默认供应商创建");
            }
            await tx
              .update(remoteModel)
              .set({ providerId: provider.id })
              .where(isNull(remoteModel.providerId));
          },
          { behavior: "immediate" },
        ),
      { policy: SETTINGS_DB_WRITE },
    );
  }
}

export const llmProviderRepository = new LlmProviderRepository();
