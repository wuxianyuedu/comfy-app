/**
 * `json-column-read.ts` —— SQLite 驱动层的 JSON 列读侧校验。
 *
 * 读侧校验的唯一落点是「驱动把原始行交给 drizzle 之前」这一跳：那一跳同时拿得到
 * 结果列的**来源表 / 来源列**（`表.列`）与**同一行的主键值**，因此能在不改变任何
 * 仓储 / 路由调用点的前提下覆盖全部 `select`（含投影与 join）。校验失败按「数据
 * 损坏」抛出，错误信息带列名与行标识，不回落默认值。
 *
 * 为什么不在 drizzle 的 `fromDriver` 里做：那里只有列值、没有行上下文，拿不到行标识。
 * 为什么不在各仓储里逐处做：读点上百处，漏一处就是又一次「类型当真、运行时不管」。
 */
import { JSON_COLUMN_SCHEMAS, parseJsonColumn, type JsonColumnKey } from "./json-columns";
import type { JsonColumnMeta, JsonColumnRowValidator } from "~/lib/sqlite/sqlite-json-columns";

/** 结果列的来源信息（`node:sqlite` 与 `better-sqlite3` 的 `columns()` 都提供这两格）。 */
export type { JsonColumnMeta } from "~/lib/sqlite/sqlite-json-columns";

/** 一条待校验列的读取计划：值下标、登记键、同一行里该表主键列的下标。 */
export type JsonColumnReadPlanEntry = {
  idIndex: number | null;
  index: number;
  key: JsonColumnKey;
};

export type JsonColumnReadPlan = ReadonlyArray<JsonColumnReadPlanEntry>;

/** 一条读侧校验失败的事实：列名、行标识、可读原因。 */
export type JsonColumnViolation = {
  key: JsonColumnKey;
  message: string;
  rowId: string;
};

/** 读侧校验失败的上报口：由宿主注册，驱动本身不带日志依赖。 */
export type JsonColumnViolationReporter = (violation: JsonColumnViolation) => void;

/* 上报口由宿主注册（Next 主库 / 工坊库 / 执行宿主各一次）：驱动本身不带日志依赖，
 * 纯 Node 脚本与测试宿主默认不注册 → 只抛错、不往仓库 `log/` 写字。 */
let violationReporter: JsonColumnViolationReporter | null = null;

/** 注册读侧校验失败的上报口；传 null 撤销。 */
export function setJsonColumnViolationReporter(reporter: JsonColumnViolationReporter | null): void {
  violationReporter = reporter;
}

function isJsonColumnKey(key: string): key is JsonColumnKey {
  return Object.hasOwn(JSON_COLUMN_SCHEMAS, key);
}

/**
 * 按结果列元数据生成读取计划。只有来源明确为 `表.列` 且该列登记在
 * `JSON_COLUMN_SCHEMAS` 里才纳入；表达式 / 子查询列（来源为 null）一律跳过。
 */
export function planJsonColumnRead(columns: ReadonlyArray<JsonColumnMeta>): JsonColumnReadPlan {
  const entries: Array<JsonColumnReadPlanEntry> = [];
  for (let index = 0; index < columns.length; index += 1) {
    const meta = columns[index];
    const table = meta?.table;
    const column = meta?.column;
    if (!table || !column) {
      continue;
    }
    const key = `${table}.${column}`;
    if (!isJsonColumnKey(key)) {
      continue;
    }
    let idIndex: number | null = null;
    for (let cursor = 0; cursor < columns.length; cursor += 1) {
      const other = columns[cursor];
      if (other?.table === table && other.column === "id") {
        idIndex = cursor;
        break;
      }
    }
    entries.push({ idIndex, index, key });
  }
  return entries;
}

function rowIdentifier(plan: JsonColumnReadPlanEntry, row: ReadonlyArray<unknown>): string {
  if (plan.idIndex === null) {
    return "（该查询未选中主键，按列值定位）";
  }
  const value = row[plan.idIndex];
  if (value === null || value === undefined) {
    return "（主键为空）";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  return "（主键非标量）";
}

/**
 * 校验一行里所有登记过的 JSON 列。非字符串值（未选中 / 已由宿主预解析）跳过，
 * 由 `parseJsonColumn` 负责「文本 → 值 → schema」的全链路校验与错误文案。
 */
export function validateJsonColumnRow(plan: JsonColumnReadPlan, row: ReadonlyArray<unknown>): void {
  for (const entry of plan) {
    const value = row[entry.index];
    if (typeof value !== "string") {
      continue;
    }
    const rowId = rowIdentifier(entry, row);
    try {
      parseJsonColumn(entry.key, value, rowId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      violationReporter?.({ key: entry.key, message, rowId });
      throw error;
    }
  }
}

/** 同一份结果列元数据在一个语句里只算一次计划（`columns()` 每语句调用一次）。 */
const planCache = new WeakMap<ReadonlyArray<JsonColumnMeta>, JsonColumnReadPlan>();

function planFor(columns: ReadonlyArray<JsonColumnMeta>): JsonColumnReadPlan {
  const cached = planCache.get(columns);
  if (cached) {
    return cached;
  }
  const plan = planJsonColumnRead(columns);
  planCache.set(columns, plan);
  return plan;
}

/**
 * 交给驱动注入点（`~/lib/sqlite/sqlite-json-columns`）的校验器：先按列来源算计划，再校验整行。
 * 宿主（Next 主库 / 工坊库 / 测试库）各注册一次，驱动因此不必认识 `JSON_COLUMN_SCHEMAS`。
 */
export function createJsonColumnRowValidator(): JsonColumnRowValidator {
  return (columns, row) => {
    validateJsonColumnRow(planFor(columns), row);
  };
}
