/**
 * 生产驱动（node:sqlite）上的读侧 JSON 列校验端到端用例：
 * 走真实的 `openNodeSqlite` 代理，坏形状在交给 drizzle 之前就被拦下，且错误带列名与行标识。
 */
import { afterEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

import { openNodeSqlite } from "~/lib/sqlite/sqlite-driver";
import { setJsonColumnRowValidator } from "~/lib/sqlite/sqlite-json-columns";
import { createJsonColumnRowValidator } from "~/server/db/json-column-read";

const productionProbe = sqliteTable("production", {
  id: text("id").primaryKey(),
  scenes: text("scenes", { mode: "json" }),
});

function makeDb() {
  const handle = openNodeSqlite(":memory:");
  handle.execute("CREATE TABLE production (id TEXT PRIMARY KEY, scenes TEXT)");
  return { db: drizzle(handle.proxy), handle };
}

function causeMessage(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current instanceof Error; depth += 1) {
    if (current.message.includes("production.scenes")) {
      return current.message;
    }
    current = current.cause;
  }
  return error instanceof Error ? error.message : String(error);
}

afterEach(() => {
  setJsonColumnRowValidator(null);
});

describe("驱动层读侧 JSON 列校验（node:sqlite）", () => {
  it("合法 JSON 列照常读出", async () => {
    setJsonColumnRowValidator(createJsonColumnRowValidator());
    const { db, handle } = makeDb();
    handle.execute(`INSERT INTO production (id, scenes) VALUES ('p-ok', '[]')`);
    const rows = await db.select().from(productionProbe);
    expect(rows).toEqual([{ id: "p-ok", scenes: [] }]);
  });

  it("坏形状在驱动边界抛出，带列名与行标识", async () => {
    setJsonColumnRowValidator(createJsonColumnRowValidator());
    const { db, handle } = makeDb();
    handle.execute(`INSERT INTO production (id, scenes) VALUES ('p-bad', '{"x":1}')`);
    const failure = await db
      .select()
      .from(productionProbe)
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(causeMessage(failure)).toMatch(/production\.scenes.*p-bad/);
  });

  it("未注册校验器时不校验（纯 Node 脚本 / 宿主的默认态）", async () => {
    const { db, handle } = makeDb();
    handle.execute(`INSERT INTO production (id, scenes) VALUES ('p-bad', '{"x":1}')`);
    const rows = await db.select().from(productionProbe);
    expect(rows).toEqual([{ id: "p-bad", scenes: { x: 1 } }]);
  });
});
