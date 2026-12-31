/**
 * tests/harness/test-db-state.ts — 内存测试库实例生命周期与 sqlite-proxy 宿主。
 *
 * 建表常量与类型在 `test-db-schema.ts`，seed 工厂在 `test-db-seed.ts`，公开出口在 `test-db.ts`。
 */
import Database from "better-sqlite3";
import { drizzle, type RemoteCallback } from "drizzle-orm/sqlite-proxy";
import * as schema from "~/server/db/schema";
import {
  runJsonColumnRowValidator,
  setJsonColumnRowValidator,
} from "~/lib/sqlite/sqlite-json-columns";
import { createJsonColumnRowValidator } from "~/server/db/json-column-read";
import { isRecord, isUnknownArray } from "~/lib/is-record";
import {
  CREATE_SQL,
  TABLES,
  jsonColumns,
  type Row,
  type TestDb,
  type TestTables,
} from "./test-db-schema";

let currentSqlite: Database.Database | null = null;
let currentDb: TestDb | null = null;

/** 判定 text 列是否应还原成 Date：schema.ts 的日期列统一 text + ISO 字符串。 */
function isDateColumn(col: string): boolean {
  return col.endsWith("At") && col !== "sourceMtime" && col !== "sortIndex";
}

function parseRow(_table: string, row: Record<string, unknown>): Row {
  const out: Row = { ...row };
  for (const [k, v] of Object.entries(out)) {
    if (v !== null && v !== undefined && jsonColumns.has(k) && typeof v === "string") {
      try {
        out[k] = JSON.parse(v);
      } catch {
        /* catch-ignore: 测试夹具恢复环境时保留原值失败可忽略 */
      }
    } else if (
      // 日期列（finishedAt 等）经 repository 写回后是 ISO 字符串，旧记忆里是
      // Date 实例：统一还原成 Date，保持 `$tables.X` 断言语义稳定。
      typeof v === "string" &&
      isDateColumn(k) &&
      /^\d{4}-\d{2}-\d{2}T/.test(v)
    ) {
      out[k] = new Date(v);
    }
  }
  return out;
}

function serializeValue(col: string, v: unknown): unknown {
  if (v === null || v === undefined) {
    return v;
  }
  // better-sqlite3 只接受 number/string/bigint/buffer/null 绑定值：boolean 必须
  // 先转 0/1（schema.ts 的 boolean 列是 integer({ mode: "boolean" })，存 0/1）。
  if (typeof v === "boolean") {
    return v ? 1 : 0;
  }
  if (v instanceof Date) {
    return v.toISOString();
  }
  if (jsonColumns.has(col)) {
    return JSON.stringify(v);
  }
  // better-sqlite3（v13 / Node 24 编译）拒绝绑定 boolean，需按 schema 的
  // INTEGER 列语义归一为 1/0（旧版 better-sqlite3 曾隐式强转 true→1）。
  if (typeof v === "boolean") {
    return v ? 1 : 0;
  }
  return v;
}

function allRows(table: string): Array<Row> {
  if (!currentSqlite) {
    throw new Error("test db 未初始化");
  }
  /* 行按 unknown 收窄（B5 清账）：better-sqlite3 的 .all() 返回 any[]。 */
  const rows: unknown = currentSqlite.prepare(`SELECT * FROM "${table}"`).all();
  return (isUnknownArray(rows) ? rows : []).map((r) => parseRow(table, isRecord(r) ? r : {}));
}

export function insertInto(table: string, obj: Record<string, unknown>): void {
  if (!currentSqlite) {
    throw new Error("test db 未初始化");
  }
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  const cols = entries.map(([k]) => k);
  const vals = entries.map(([k, v]) => serializeValue(k, v));
  const placeholders = cols.map(() => "?").join(",");
  const sql = `INSERT INTO "${table}" (${cols.join(",")}) VALUES (${placeholders})`;
  currentSqlite.prepare(sql).run(...vals);
}

export function getRow(table: string, id: string): Row {
  if (!currentSqlite) {
    throw new Error("test db 未初始化");
  }
  const raw: unknown = currentSqlite.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id);
  if (!isRecord(raw)) {
    throw new Error(`row not found: ${table} ${id}`);
  }
  return parseRow(table, raw);
}

/**
 * 语句级注入点：`sqlite-proxy` 宿主回调是本仓唯一所有 SQL 都经过、能改行为的地方；
 * 钩子由 `$reset()` 清空，作用域就是一条用例。 */
type StatementHook = {
  hits: number;
  left: number;
  makeError: () => Error;
  match: (sql: string, method: string) => boolean;
};
const statementHooks: Array<StatementHook> = [];
/** 本条用例经过宿主的 SQL 顺序（`$reset()` 清空）——「读有没有落在事务内」只有靠它判。 */
const sqlTrace: Array<string> = [];

/**
 * 让接下来匹配这条谓词的语句抛错（默认只拦一次，之后原样放行）。默认非锁族错误：测回滚而非重试；
 * 测撞锁自己造 `SQLITE_BUSY`。`hits()` 返回实际拦下次数。 */
export function armStatementFailure(
  match: (sql: string, method: string) => boolean,
  makeError: () => Error = () => new Error("测试注入：这条语句被用例挡住"),
  times = 1,
): { hits: () => number } {
  const hook: StatementHook = { match, makeError, left: times, hits: 0 };
  statementHooks.push(hook);
  return { hits: () => hook.hits };
}

/** drizzle 的 `sqlite-proxy` 宿主：把 better-sqlite3 的同步语句包成代理层要的异步形状。`method` 四种返回形状照
 * `sqlite-proxy/session.cjs` 的实现取（不是照类型）：`get` ⇒ `{ rows: 单行 | undefined }`（写成数组会让 `.get()` 恒拿 undefined）、
 * `all` / `values` ⇒ 行数组，`run` ⇒ `{ rows: [], changes, lastInsertRowid }`（与生产 `~/lib/sqlite/sqlite-driver` 的宿主形状对齐——draft-repository 的 deleteDraft 读 `result.changes` 判删没删到行）。
 * ⚠️ 行必须是 `raw()` 的位置数组：`mapResultRow` 按列序取 `row[columnIndex]`（`utils.cjs:62`），返回对象会让每列读成 undefined，
 * 先炸 `SyntaxError: "undefined" is not valid JSON`（看似数据坏、实为宿主形状错）；且 `raw()` 只能对会返数据的语句调，`run` 那支若也调会当场抛。 */
function sqliteProxyHost(client: Database.Database) {
  return (
    sql: string,
    params: Array<unknown>,
    method: "run" | "all" | "values" | "get",
  ): Promise<{ rows: unknown }> => {
    sqlTrace.push(sql);
    for (const hook of statementHooks) {
      if (hook.left > 0 && hook.match(sql, method)) {
        hook.left -= 1;
        hook.hits += 1;
        throw hook.makeError();
      }
    }
    const stmt = client.prepare(sql);
    switch (method) {
      case "get": {
        const row = stmt.raw().get(...params);
        if (Array.isArray(row)) {
          runJsonColumnRowValidator(stmt.columns(), row);
        }
        return Promise.resolve({ rows: row });
      }
      case "run": {
        /* run 结果带上 changes/lastInsertRowid（与生产 `~/lib/sqlite/sqlite-driver` 的
         * 宿主形状对齐）：draft-repository 的 deleteDraft 按 `result.changes`
         * 判「删没删到行」，宿主不给这个键时该判据恒假。 */
        const info = stmt.run(...params);
        return Promise.resolve({
          rows: [],
          changes: Number(info.changes),
          lastInsertRowid: Number(info.lastInsertRowid),
        });
      }
      case "values":
      case "all":
      default: {
        const rows = stmt.raw().all(...params);
        if (rows.length > 0) {
          const columns = stmt.columns();
          for (const row of rows) {
            if (Array.isArray(row)) {
              runJsonColumnRowValidator(columns, row);
            }
          }
        }
        return Promise.resolve({ rows });
      }
    }
  };
}
/** @deprecated 新用例从 `tests/harness` 取 `createTestDb()`（带 reset / dispose / seed 工厂，对照表见 docs/guides/TESTING.md §统一测试脚手架）。 */
export function createTestDb(): TestDb {
  /* 与生产同一条注入路径：读侧 JSON 列校验器由数据层创建、驱动层调用。 */
  setJsonColumnRowValidator(createJsonColumnRowValidator());
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = OFF"); // 内存库独立插入，放宽外键
  sqlite.exec(CREATE_SQL);
  currentSqlite = sqlite;
  /* 这一处双断言是**库的类型在说谎**，不是我们的宿主在将就：`AsyncRemoteCallback` 声明返回
   * `Promise<{ rows: any[] }>`，而 `mapGetResult` 把 `clientResult.rows` 整个当**一行**用（`const row = rows`）——
   * `get` 那一支返回的是单行对象。按声明写会把 `.get()` 恒读成 undefined（宿主形状错、报错却指不到宿主，正是
   * 宿主形状错这一族）。断言的目标类型取 `RemoteCallback`，让「哪里不对」只出现在这一行。
   * 库的类型说谎是**既定事实**，就地行级豁免并保留上面的因果（B5 清账：文件级豁免收到行级）。 */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
  const db = drizzle(sqliteProxyHost(sqlite) as unknown as RemoteCallback, { schema });

  const workflowTemplatesWithTags = (): Array<Row> => {
    const rows = allRows("workflowTemplate");
    /* 关联行按 unknown 收窄（B5 清账）：四列全是串才算数。 */
    const tagRowsUnknown: unknown = sqlite
      .prepare(
        `SELECT wm.workflowModelTag AS tagId, wm.workflowTemplate AS wtId, t.name AS name, t.userId AS userId
         FROM workflowModelTag_workflowTemplate wm
         JOIN workflowModelTag t ON wm.workflowModelTag = t.id`,
      )
      .all();
    const tagRows = (isUnknownArray(tagRowsUnknown) ? tagRowsUnknown : []).filter(
      (r): r is { name: string; tagId: string; userId: string; wtId: string } =>
        isRecord(r) &&
        typeof r["name"] === "string" &&
        typeof r["tagId"] === "string" &&
        typeof r["userId"] === "string" &&
        typeof r["wtId"] === "string",
    );
    const byWt = new Map<string, Array<{ id: string; name: string; userId: string }>>();
    for (const r of tagRows) {
      const arr = byWt.get(r.wtId) ?? [];
      arr.push({ id: r.tagId, name: r.name, userId: r.userId });
      byWt.set(r.wtId, arr);
    }
    return rows.map((row) => ({
      ...row,
      modelTags: byWt.get(typeof row["id"] === "string" ? row["id"] : "") ?? [],
    }));
  };

  const tables: TestTables = {
    get users() {
      return allRows("user");
    },
    get projects() {
      return allRows("project");
    },
    get workflowTemplates() {
      return workflowTemplatesWithTags();
    },
    get workflowModelTags() {
      return allRows("workflowModelTag");
    },
    get tasks() {
      return allRows("task");
    },
    get taskImages() {
      return allRows("taskImage");
    },
    get taskLogs() {
      return allRows("taskLog");
    },
    get llmConfig() {
      return allRows("llmConfig");
    },
    get llmProviders() {
      return allRows("llmProvider");
    },
    get posts() {
      return allRows("post");
    },
    get models() {
      return allRows("model");
    },
    get remoteModels() {
      return allRows("remoteModel");
    },
  };

  const reset = (): void => {
    for (const t of TABLES) {
      sqlite.prepare(`DELETE FROM "${t}"`).run();
    }
    /* 钩子与 trace 就地清空（不是重新赋值）：`$sqlTrace` 是把这份数组**引用**挂在实例上的，
     * 换掉引用会让先前取到的读取者看到一份永久的旧账。 */
    statementHooks.length = 0;
    sqlTrace.length = 0;
  };

  // 把 $reset / $dispose / $tables 挂到 drizzle 实例上，供测试与 vi.mock 共用同一对象
  const dispose = (): void => {
    sqlite.close();
    if (currentSqlite === sqlite) {
      currentSqlite = null;
      currentDb = null;
    }
  };
  const api: TestDb = Object.assign(db, {
    $dispose: dispose,
    $reset: reset,
    $tables: tables,
    $sqlTrace: sqlTrace,
  });

  currentDb = api;
  return api;
}

/** 取当前测试文件已创建的内存 db（须先触发 ~/server/db 的 mock 工厂）。 @deprecated 新用例从 `tests/harness` 取 `getTestDb()` / `createCaller()`；这条路径只服务已走旧建库形态的存量用例。 */
export function getTestDb(): TestDb {
  if (!currentDb) {
    throw new Error('test db 未初始化：请先 vi.mock("~/server/db") 并导入被测 router');
  }
  return currentDb;
}
