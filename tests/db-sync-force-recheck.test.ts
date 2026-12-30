/**
 * drizzle-kit 0.31.11 `--force` 重建表落地只输出 `Warning ...` + SQL 列表、不带
 * `Changes applied` / `No changes detected` 关键词（ISSUE 7599）时，
 * `ensureSchemaCurrent` force 分支必须靠「不写库的 dry-run 复核」判收敛，
 * 而不是把输出关键词当成唯一判据 —— 否则库已改对仍反复报 stale、反复点同步反复备份。
 * 从 `tests/db-schema-current.test.ts` 拆出，守该文件 R5 收缩棘轮。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = process.cwd();
let tmp: string;
let dbFile: string;
let databaseUrl: string;

type PushResult = {
  alreadyCurrent: boolean;
  blockedByTty: boolean;
  converged: boolean;
  error: Error | null;
  finalOutput: string;
  firstOutput: string;
  invocationFailed: boolean;
};

/** force 前那次 dry-run 清单：含一句保不了数据的删列（不是 falsy-0 清表）。 */
const RISKY_DROP_OUTPUT = `[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

ALTER TABLE \`user\` DROP COLUMN \`legacy\`;

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
`;

const NO_CHANGES_OUTPUT = `[✓] Pulling schema from database...

[i] No changes detected
`;

function makeDb(file: string, extraSql = ""): void {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(file)});
       db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
       db.exec("CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT)");
       ${extraSql}
       db.close();`,
    ],
    { stdio: "pipe" },
  );
}

function execSql(file: string, sql: string): void {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(file)});
       db.exec(${JSON.stringify(sql)});
       db.close();`,
    ],
    { stdio: "pipe" },
  );
}

function columnsOf(file: string, table: string): Array<string> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- PRAGMA 返回外部数据，类型收窄后仍保留运行期形状守卫
        if (typeof row !== "object" || row === null || !("name" in row)) {
          throw new Error(`PRAGMA table_info(${table}) 的行缺 name`);
        }
        return String(row["name"]);
      });
  } finally {
    db.close();
  }
}

function readUserVersion(file: string): number {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row: unknown = db.prepare("PRAGMA user_version").get();
    if (typeof row !== "object" || row === null || !("user_version" in row)) {
      throw new Error("PRAGMA user_version 读不到");
    }
    return Number(row.user_version);
  } finally {
    db.close();
  }
}

const mkPush = (converged: boolean, output: string): PushResult => ({
  converged,
  alreadyCurrent: false,
  invocationFailed: false,
  blockedByTty: false,
  error: null,
  firstOutput: output,
  finalOutput: output,
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-sync-recheck-"));
  dbFile = path.join(tmp, "db.sqlite");
  databaseUrl = `file:${dbFile}`;
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("ensureSchemaCurrent force 分支：drizzle-kit 0.31.11 warning-only 输出（ISSUE 7599）", () => {
  it("重建表落地只输出 Warning+SQL 无收敛关键词 → 复核后判 synced", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile, "db.exec('ALTER TABLE user ADD COLUMN legacy text')");
    let dryCalls = 0;
    const push = (_root: string, opts?: Record<string, unknown>): PushResult => {
      if (opts?.["force"] === true) {
        execSql(dbFile, "ALTER TABLE user DROP COLUMN legacy");
        /* 0.31.11 真实形态：执行了重建表，但只输出 Warning + SQL 列表、不带收敛关键词。 */
        return mkPush(false, RISKY_DROP_OUTPUT);
      }
      dryCalls += 1;
      /* 第一次 probe 拿清单（含删列），force 后那次 dry-run 复核应无差异。 */
      return dryCalls === 1 ? mkPush(false, RISKY_DROP_OUTPUT) : mkPush(true, NO_CHANGES_OUTPUT);
    };
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: () => undefined,
      force: true,
      push,
    });
    expect(state.state).toBe("synced");
    expect(dryCalls).toBe(2);
    expect(columnsOf(dbFile, "user")).not.toContain("legacy");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("输出无关键词、且复核仍有差异 → 仍判 stale（不误报成功）", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile, "db.exec('ALTER TABLE user ADD COLUMN legacy text')");
    const push = (_root: string, opts?: Record<string, unknown>): PushResult => {
      if (opts?.["force"] === true) {
        /* 库确实变了（after !== before），但没改对：legacy 还在。 */
        execSql(dbFile, "ALTER TABLE user ADD COLUMN stillWrong text");
        return mkPush(false, RISKY_DROP_OUTPUT);
      }
      return mkPush(false, RISKY_DROP_OUTPUT);
    };
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: () => undefined,
      force: true,
      push,
    });
    expect(state.state).toBe("stale");
    expect(readUserVersion(dbFile), "没收敛就不许登记指纹").toBe(0);
  });
});
