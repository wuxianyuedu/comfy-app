/**
 * doctor-migrations.mjs —— 「`drizzle/` 有几份迁移 ⇄ 库里记了几条」的只读读数（ISSUE #5448）。
 *
 * 为什么自成一个文件、而不是从 `scripts/db/db-migrate.mjs` 里把那个函数导出来：
 * 那个入口**模块加载即执行**（它是一份 CLI，不是库），`import` 一次就等于跑了一遍
 * `db:migrate`（本轮实测：目录里没有 `node_modules` 时它当场退 1 并打印 drizzle-kit
 * 的报错）。所以这里**不 import 它**，而是照它那两条口径各读一次：
 *
 *   · 迁移文件目录 —— 与 `drizzle.config.ts` 的 `out` 同源（`drizzle/`，另有测试指路用的
 *     `COMFY_DB_MIGRATIONS_DIR` 覆盖口），排序即应用序；
 *   · 账本表 —— `__drizzle_migrations`，取 `count(*)`。
 *
 * 两处都**只读**（`readOnly: true`）：doctor 是读数入口，一个字节都不往库里写。
 *
 * 为什么值得单列这一项：`db:inspect` 回答「库对不对」，`probeSchemaFresh` 回答
 * 「库是不是这一版 schema 建的」，而「drizzle/ 里那 18 份 `.sql` 到底应用了几份」是
 * **第三个问题** —— 它只在 `db:migrate` 自己的输出里出现过，而那条命令会写库。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { resolveSqlitePath } from "../db/db-schema-state.mjs";

/** drizzle 的迁移账本表名（与 `scripts/db/db-migrate.mjs` 的 `LEDGER_TABLE` 同名，
 *  那一份是写侧唯一实现；这里是只读侧，两边共用一个名字正是「表叫什么」这件事的一次定义）。 */
export const LEDGER_TABLE = "__drizzle_migrations";

/**
 * `drizzle/` 下的迁移文件（`*.sql`，按文件名排序 = 应用序）。
 *
 * `COMFY_DB_MIGRATIONS_DIR` 是**测试指路用**的覆盖口（ISSUE #4616 的既有形态），
 * 相对路径按项目根解析；生产链路不设它，行为与 `drizzle.config.ts` 的 `out` 一致。
 *
 * @param {string} root 项目根（绝对路径）
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]}
 */
export function migrationFiles(root, env = process.env) {
  const override = env.COMFY_DB_MIGRATIONS_DIR;
  const dir = override ? path.resolve(root, override) : path.join(root, "drizzle");
  try {
    /* 排序口径是应用序（文件名序）。`toSorted` 那条建议在这里做不到：它要求
     * ES2023 的 lib，而本仓 tsconfig 的 `lib` 到 ES2022 —— 所以先展开一份、
     * 就地排序（不改 `readdirSync` 的结果），并把「为什么不是 `toSorted`」写成
     * 行内豁免，而不是在调用点重写一个排序。 */
    const names = fs.readdirSync(dir).filter((f) => f.endsWith(".sql"));
    // oxlint-disable-next-line unicorn/no-array-sort -- toSorted 需要 ES2023 lib，本仓 lib 到 ES2022
    return [...names].sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * 账本里的已应用条数。读不到 → `null`（**不是 0**）。
 *
 * 三态必须分开，它们的含义各不同：
 *   · `null` —— 读不到（库文件不存在 / 账本表还没建 / 驱动故障）；
 *   · `0`    —— 账本表在，一条都没跑过；
 *   · `n`    —— 跑了 n 条。
 * 折成 0 会让「库还没建」被印成「迁移跑过、只是 0 条」，正好差一次 `db:migrate`。
 *
 * @param {string} root 项目根（绝对路径）
 * @param {string} [databaseUrl] 形如 `file:./db.sqlite`
 * @returns {number | null}
 */
export function appliedMigrations(root, databaseUrl) {
  const file = resolveSqlitePath(root, databaseUrl);
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    const db = new DatabaseSync(file, { readOnly: true, open: true });
    try {
      const exists = db
        .prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(LEDGER_TABLE);
      if (!exists || Number(exists.c ?? 0) === 0) {
        return null;
      }
      const counted = db.prepare(`SELECT count(*) AS c FROM ${LEDGER_TABLE}`).get();
      return counted ? Number(counted.c ?? 0) : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
