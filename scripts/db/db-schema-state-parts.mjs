import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { independentMissingTableCreates } from "./db-push-core.mjs";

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
