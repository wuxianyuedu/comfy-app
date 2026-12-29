/**
 * 混合危险批次的安全子集：dry-run 计划里同时有不丢数据的
 * `CREATE TABLE` 与重建表时，先把安全建表落库，剩余危险变更仍交人工。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

const MIXED_PLAN = `Reading config file
Warning  You are about to execute current statements:
CREATE TABLE \`scene\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`title\` text
);
CREATE TABLE \`__new_task\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`status\` text NOT NULL
);
INSERT INTO \`__new_task\`(\`id\`, \`status\`) SELECT \`id\`, \`status\` FROM \`task\`;
DROP TABLE \`task\`;
ALTER TABLE \`__new_task\` RENAME TO \`task\`;
Error: Interactive prompts require a TTY terminal.`;

describe("ensureSchemaCurrent —— 混合危险批次的安全子集", () => {
  it("先安全建出缺失的 scene 表，保留 task 数据，剩余重建仍判 stale", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schema-safe-subset-"));
    const dbFile = path.join(tmp, "db.sqlite");
    try {
      const db = new DatabaseSync(dbFile);
      try {
        db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
        db.exec("INSERT INTO task (id, status) VALUES ('t1', 'DONE')");
      } finally {
        db.close();
      }
      const applyChanges = vi.fn();
      const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
      const state = ensureSchemaCurrent(process.cwd(), {
        databaseUrl: `file:${dbFile}`,
        forward: () => undefined,
        push: (_root, opts) => {
          if (opts?.force !== true) {
            return {
              alreadyCurrent: false,
              blockedByTty: true,
              converged: false,
              error: null,
              finalOutput: MIXED_PLAN,
              firstOutput: MIXED_PLAN,
              invocationFailed: false,
            };
          }
          applyChanges();
          return {
            alreadyCurrent: false,
            blockedByTty: false,
            converged: true,
            error: null,
            finalOutput: "[i] No changes detected\n",
            firstOutput: "[✓] Changes applied\n",
            invocationFailed: false,
          };
        },
      });
      expect(state.state).toBe("stale");
      expect(state.detail).toContain("已先应用不丢数据的建表：scene");
      expect(state.detail).toContain("task（重建表");
      expect(applyChanges, "剩余危险变更仍交人工，不跑 --force").not.toHaveBeenCalled();
      const check = new DatabaseSync(dbFile, { readOnly: true });
      try {
        expect(check.prepare("SELECT COUNT(*) AS n FROM task").get()).toMatchObject({ n: 1 });
        const tables = check
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all()
          .map((row) => String(row["name"]));
        expect(tables).toContain("scene");
        expect(tables.some((name) => name.startsWith("__new_"))).toBe(false);
      } finally {
        check.close();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
