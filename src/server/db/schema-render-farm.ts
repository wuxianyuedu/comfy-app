/**
 * FR-TM-07 Render Farm 的两张辅助表：节点注册表与配额配置单行表。
 *
 * 复用宿主契约：任务本身仍住 `task` 表（`claimedBy='host'`），这里只补
 * 「谁在待命（节点 / 心跳 / 能力 / 实测速率）」与「领活配额」两件配置。
 * 不引入第二套调度器或第二套渲染器。
 */
import { sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { dateNotNull } from "./schema-common";
import type { JsonColumnType } from "./json-columns";

/** 配额配置单行表的固定主键（与 generationControl 同形）。 */
export const RENDER_FARM_CONFIG_ID = "default";

/** 宿主节点注册表：以稳定 node id 为主键，心跳做 upsert。 */
export const renderNode = sqliteTable("renderNode", {
  /** 节点稳定标识（宿主 `COMFYAPP_HOST_NODE_ID`；缺省 hostname）。 */
  id: text("id").primaryKey(),
  name: text("name").notNull().default(""),
  /** 最近一次注册的宿主 boot id（跨重启追溯用）。 */
  bootId: text("bootId").notNull().default(""),
  /**
   * 能力声明：`{ gpuCount, vramMb, models[], maxConcurrency }`。
   * JSON 列读侧经 `JSON_COLUMN_SCHEMAS["renderNode.capabilities"]` 收窄。
   */
  capabilities: text("capabilities", { mode: "json" })
    .notNull()
    .default(sql`'{}'`)
    .$type<JsonColumnType<"renderNode.capabilities">>(),
  /** 节点实测速率（GPU 秒 / 次、API 调用 / 次），成本估算按它标定。 */
  rates: text("rates", { mode: "json" })
    .notNull()
    .default(sql`'{}'`)
    .$type<JsonColumnType<"renderNode.rates">>(),
  /** 最近心跳时刻；在线判据 = now - lastSeenAt <= 节点 TTL。 */
  lastSeenAt: dateNotNull("lastSeenAt").notNull(),
  createdAt: dateNotNull("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: dateNotNull("updatedAt")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});

/** 领活配额配置（单行表）：`{ maxActiveTotal, maxActiveByProject, maxActiveByUser, timeWindows }`。 */
export const renderFarmConfig = sqliteTable("renderFarmConfig", {
  id: text("id").primaryKey(),
  quota: text("quota", { mode: "json" })
    .notNull()
    .default(sql`'{}'`)
    .$type<JsonColumnType<"renderFarmConfig.quota">>(),
  updatedAt: dateNotNull("updatedAt")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});
