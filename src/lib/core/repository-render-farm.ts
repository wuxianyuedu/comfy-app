/**
 * FR-TM-07 Render Farm 仓储工厂（纯 Node 宿主可加载，§18.4 第三类）：
 *   · `renderNode` 注册 / 心跳 upsert 与列表读出；
 *   · `renderFarmConfig` 单行配额配置读写。
 *
 * Next 侧经 `repository-render-farm-server.ts` 取单例，executor host 在
 * `host-runtime.ts` 用同一份工厂接到自己的 db 连接上——不是两份 SQL。
 */
import { eq } from "drizzle-orm";

import { RENDER_FARM_CONFIG_ID, renderFarmConfig, renderNode } from "~/server/db/schema";
import { parseJsonColumn } from "~/server/db/json-columns";
import {
  normalizeFarmQuotaPolicy,
  normalizeRenderNodeCapabilities,
  normalizeRenderNodeRates,
  type FarmQuotaPolicy,
  type RenderNodeHeartbeatInput,
  type RenderNodeRecord,
} from "~/lib/production/render-farm";

import type { TaskRepoDb } from "./repository-task-impl-types";

function toNodeRecord(row: {
  bootId: string;
  capabilities: unknown;
  id: string;
  lastSeenAt: Date;
  name: string;
  rates: unknown;
}): RenderNodeRecord {
  return {
    bootId: row.bootId,
    capabilities: normalizeRenderNodeCapabilities(row.capabilities),
    id: row.id,
    lastSeenAt: row.lastSeenAt,
    name: row.name,
    rates: normalizeRenderNodeRates(row.rates),
  };
}

export function createRenderFarmRepo(db: TaskRepoDb) {
  return {
    /** 心跳 upsert：同 nodeId 覆盖能力 / 速率 / lastSeenAt，不增行。 */
    async recordRenderNodeHeartbeat(input: RenderNodeHeartbeatInput): Promise<RenderNodeRecord> {
      const seenAt = input.seenAt ?? new Date();
      const nodeId = input.nodeId.trim();
      if (nodeId === "") {
        throw new Error("节点 id 不能为空");
      }
      const capabilities = normalizeRenderNodeCapabilities(input.capabilities);
      const rates = normalizeRenderNodeRates(input.rates);
      const trimmedName = input.name?.trim() ?? "";
      const name = trimmedName === "" ? nodeId : trimmedName;
      const bootId = input.bootId ?? "";
      const values = {
        bootId,
        capabilities: parseJsonColumn("renderNode.capabilities", capabilities, nodeId),
        id: nodeId,
        lastSeenAt: seenAt,
        name,
        rates: parseJsonColumn("renderNode.rates", rates, nodeId),
        updatedAt: seenAt,
      };
      await db
        .insert(renderNode)
        .values(values)
        .onConflictDoUpdate({
          target: renderNode.id,
          set: {
            bootId,
            capabilities: values.capabilities,
            lastSeenAt: seenAt,
            name,
            rates: values.rates,
            updatedAt: seenAt,
          },
        });
      return toNodeRecord({ ...values, lastSeenAt: seenAt });
    },

    /** 列出全部节点（含已离线历史节点；调用方按 lastSeenAt 判在线）。 */
    async listRenderNodes(): Promise<Array<RenderNodeRecord>> {
      const rows = await db.select().from(renderNode);
      return rows.map((row) => toNodeRecord(row));
    },

    /** 读配额配置（无行 / 脏行 → 空策略）。 */
    async getRenderFarmQuotaPolicy(): Promise<FarmQuotaPolicy> {
      const rows = await db
        .select({ quota: renderFarmConfig.quota })
        .from(renderFarmConfig)
        .where(eq(renderFarmConfig.id, RENDER_FARM_CONFIG_ID))
        .limit(1);
      return normalizeFarmQuotaPolicy(rows[0]?.quota);
    },

    /** 覆盖写配额配置（单行 upsert），返回归一后的策略。 */
    async setRenderFarmQuotaPolicy(policy: unknown): Promise<FarmQuotaPolicy> {
      const normalized = normalizeFarmQuotaPolicy(policy);
      const now = new Date();
      const quota = parseJsonColumn("renderFarmConfig.quota", normalized, RENDER_FARM_CONFIG_ID);
      await db
        .insert(renderFarmConfig)
        .values({ id: RENDER_FARM_CONFIG_ID, quota, updatedAt: now })
        .onConflictDoUpdate({
          target: renderFarmConfig.id,
          set: { quota, updatedAt: now },
        });
      return normalized;
    },
  };
}

export type RenderFarmRepo = ReturnType<typeof createRenderFarmRepo>;
