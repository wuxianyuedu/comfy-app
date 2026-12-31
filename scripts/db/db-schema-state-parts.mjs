import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
  describeSpawnFailure,
  independentMissingTableCreates,
  normalizeCreateIndexes,
} from "./db-push-core.mjs";

/**
 * 执行「跳过清表」的等价 ADD：SQLite 支持带常量默认值的
 * NOT NULL 列直接 ADD，存量行回填默认值。失败由调用方转成 stale，**不**退 force。
 * @param {string} dbFile
 * @param {Array<{ table: string, alter: string }>} suggestions
 */
export function applyPreservingAlters(dbFile, suggestions) {
  const db = new DatabaseSync(dbFile);
  try {
    for (const item of suggestions) {
      db.exec(item.alter);
    }
  } finally {
    db.close();
  }
}

/** drizzle 计划里的 `PRAGMA foreign_keys = OFF/ON;`（由本执行器统一处理）。 */
const PRAGMA_FOREIGN_KEYS = /^PRAGMA\s+foreign_keys\b/i;

/**
 * 按归一后的计划整批落地（单个事务，全有或全无）。
 *
 * 用于 drizzle-kit 自身执行会因重复 `CREATE INDEX` 中断的那类重建表计划：
 * 计划内容就是 drizzle 自己打印的 DDL，调用方已完成同名索引去重。外键开关
 * 由连接统一设置（事务内的 `PRAGMA foreign_keys` 是空操作，照原样执行等于
 * 没关外键，重建父表时会被子表引用挡住）。
 *
 * @param {string} dbFile
 * @param {string[]} statements 归一后的待执行语句
 */
export function applyNormalizedPlan(dbFile, statements) {
  const db = new DatabaseSync(dbFile);
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const statement of statements) {
        if (PRAGMA_FOREIGN_KEYS.test(statement.trim())) {
          continue;
        }
        db.exec(statement);
      }
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* 回滚失败时让原始错误继续上抛 */
      }
      throw error;
    }
  } finally {
    db.close();
  }
}

/**
 * 计划里有同名 `CREATE INDEX` 重复时（drizzle-kit 0.31.11 重建表计划），按去重
 * 后的同一份 DDL 单事务落地；没有重复时返回 null，交原链路继续。
 *
 * @param {{ dbFile: string, pending: string[], forward: (chunk: string) => void }} options
 * @returns {{ applied: true } | { applied: false, detail: string } | null}
 */
export function applyDuplicateIndexPlan({ dbFile, pending, forward }) {
  const normalized = normalizeCreateIndexes(pending);
  if (normalized.duplicates.length === 0) {
    return null;
  }
  forward(
    `\n检测到 drizzle-kit 重复生成同名索引语句 ${normalized.duplicates.length} 条（重建表计划把索引列了两遍），已去重并按归一计划执行：\n`,
  );
  for (const duplicate of normalized.duplicates) {
    forward(`  跳过重复（已存在即跳过，安全）：${duplicate}\n`);
  }
  try {
    applyNormalizedPlan(dbFile, normalized.statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { applied: false, detail: `归一后的同步计划执行失败：${message}` };
  }
  return { applied: true };
}

/**
 * 在会丢数据的混合批次里，只应用「缺失表的安全 CREATE TABLE」子集。
 * @param {string} dbFile
 * @param {string[]} pending
 * @returns {string[]} 实际建出的表名
 */
export function applyIndependentMissingTableCreates(dbFile, pending) {
  const db = new DatabaseSync(dbFile);
  try {
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const existing = rows.map((row) => String(row["name"]));
    const creates = independentMissingTableCreates(pending, existing);
    if (creates.length === 0) {
      return [];
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of creates) {
        db.exec(item.statement);
      }
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* 回滚失败时让原始错误继续上抛 */
      }
      throw error;
    }
    return creates.map((item) => item.table);
  } finally {
    db.close();
  }
}

/**
 * 在会丢数据的混合批次里，先落地「缺失表的安全 CREATE TABLE」子集，返回给人看的
 * 后缀读数（没有可建 / 失败都只念不抛，不影响 stale 判定）。
 *
 * @param {string} dbFile
 * @param {string[]} pending
 * @param {(chunk: string) => void} forward
 * @returns {string}
 */
export function applyIndependentMissingTablesSafely(dbFile, pending, forward) {
  if (!fs.existsSync(dbFile)) {
    return "";
  }
  try {
    const appliedTables = applyIndependentMissingTableCreates(dbFile, pending);
    if (appliedTables.length === 0) {
      return "";
    }
    forward(`\n已先应用不丢数据的建表：${appliedTables.join("、")}；剩余变更仍需人工确认。\n`);
    return `。已先应用不丢数据的建表：${appliedTables.join("、")}，剩余变更仍需人工确认`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    forward(`\n尝试先应用不丢数据的建表失败（未改动其他结构）：${message}\n`);
    return `。尝试先应用不丢数据的建表失败（未改动其他结构）：${message}`;
  }
}

/**
 * 自动同步没成功的原因（给人看的一句话）。
 * @param {{ invocationFailed: boolean, blockedByTty: boolean,
 *           error: NodeJS.ErrnoException | string | null }} result
 * @returns {string}
 */
export function schemaStaleReason(result) {
  if (result.invocationFailed) {
    return `起 pnpm 失败（${describeSpawnFailure(result.error)}）`;
  }
  if (result.blockedByTty) {
    return "这次的变更里有「会丢数据」的语句（删列 / 重建表），drizzle-kit 要求人工确认";
  }
  return "drizzle-kit 没能把库改到与 schema 一致";
}

/**
 * 一张表的行数读数；表不存在 / 读不到时 null（跳过这一张，best-effort 不是判据）。
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} table
 * @returns {string | null}
 */
function countTableRows(db, table) {
  try {
    const row = db.prepare(`SELECT count(*) AS c FROM \`${table}\``).get();
    return row ? `${table} 当前 ${Number(row["c"] ?? 0)} 行` : null;
  } catch {
    /* 表不存在 / 读不到 —— 跳过这一张 */
    return null;
  }
}

/** 被 `delete from <表>` 波及的表当前行数（清表行数读数）。
 *  best-effort：库读不到 / 表不存在一律跳过（读数不是判据，不改退码）。
 * @param {string} dbFile
 * @param {string[]} statements
 * @returns {string[]} 形如「task 当前 34 行」的读数行 */
export function rowCountsForClearedTables(dbFile, statements) {
  const tables = [];
  for (const statement of statements) {
    const m = /^delete from `?(?<table>[^`;]+)`?;?$/i.exec(statement.trim());
    const table = m?.groups?.["table"];
    if (table !== undefined) {
      tables.push(table);
    }
  }
  if (tables.length === 0 || !fs.existsSync(dbFile)) {
    return [];
  }
  try {
    const db = new DatabaseSync(dbFile, { readOnly: true, open: true });
    try {
      const out = [];
      for (const table of tables) {
        const line = countTableRows(db, table);
        if (line !== null) {
          out.push(line);
        }
      }
      return out;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/**
 * 把 `ensureSchemaCurrent` 的结果翻成给用户看的行。
 *
 * 收在这里而不是三个入口各写一份：dev / start / 启动器要讲的是同一件事，
 * 分散写必然分叉（这个仓库吃过太多次两处口径不一致的亏）。
 *
 * @param {{ state: string, detail?: string }} result
 * @returns {{ level: "info" | "warn", lines: string[] } | null} null = 无需打印
 */
export function schemaNotice(result) {
  switch (result.state) {
    case "ready": {
      return null;
    }
    case "synced": {
      return {
        level: "info",
        lines: ["数据库 schema 已自动同步到当前版本（这次改动不涉及丢数据）。"],
      };
    }
    case "missing": {
      return {
        level: "warn",
        lines: [
          "数据库表还没建，且自动建表没能完成（库文件缺失 / 不可写 / 起不了 drizzle）——真实业务页面会 500。",
          "先执行：pnpm db:push（见 docs/standards/launch-and-build.md §9.1）",
        ],
      };
    }
    case "stale": {
      return {
        level: "warn",
        lines: [
          `数据库结构与当前 schema 不一致，自动同步没能完成：${result.detail ?? "原因未知"}。`,
          "先执行：pnpm db:push（它带 --force，会自动执行「会丢数据」的语句，",
          "请先确认这次 schema 变更确实可以丢弃那些数据）",
        ],
      };
    }
    default: {
      return {
        level: "warn",
        lines: [
          `schema 自检没能完成：${result.detail ?? "原因未知"}。`,
          "必要时手动跑一次：pnpm db:push",
        ],
      };
    }
  }
}
