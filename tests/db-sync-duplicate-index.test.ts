/**
 * drizzle-kit 0.31.11 重建表计划把同名索引列两遍，第二批 `CREATE INDEX` 撞
 * `already exists` 中断整批、库永远收敛不了（「确认了也过不去」）。判据：
 * 计划层按索引名去重；force 同步遇到这种计划按归一后的 DDL 单事务落地并复核收敛，
 * 带着「加列 + 外键 + 索引」的旧库必须收敛到 ready 并登记指纹。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { normalizeCreateIndexes } from "../scripts/db/db-push-core.mjs";

type PushResult = {
  alreadyCurrent: boolean;
  blockedByTty: boolean;
  converged: boolean;
  error: Error | null;
  finalOutput: string;
  firstOutput: string;
  invocationFailed: boolean;
};

const root = process.cwd();
let tmp: string;
let dbFile: string;
let databaseUrl: string;

/** 重建 `seriesAsset` 并补外键的计划：drizzle 把三条索引各列两遍。 */
const DUPLICATE_INDEX_PLAN = `[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

PRAGMA foreign_keys=OFF;
CREATE TABLE \`__new_seriesAsset\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`seriesId\` text NOT NULL,
\t\`shotId\` text NOT NULL,
\t\`kind\` text NOT NULL,
\t\`name\` text NOT NULL,
\tFOREIGN KEY (\`shotId\`) REFERENCES \`shot\`(\`id\`) ON UPDATE no action ON DELETE no action
);
INSERT INTO \`__new_seriesAsset\`(\`id\`, \`seriesId\`, \`shotId\`, \`kind\`, \`name\`) SELECT \`id\`, \`seriesId\`, \`shotId\`, \`kind\`, \`name\` FROM \`seriesAsset\`;
DROP TABLE \`seriesAsset\`;
ALTER TABLE \`__new_seriesAsset\` RENAME TO \`seriesAsset\`;
PRAGMA foreign_keys=ON;
CREATE INDEX \`series_asset_series_idx\` ON \`seriesAsset\` (\`seriesId\`);
CREATE INDEX \`series_asset_shot_idx\` ON \`seriesAsset\` (\`shotId\`);
CREATE UNIQUE INDEX \`series_asset_series_kind_name_uniq\` ON \`seriesAsset\` (\`seriesId\`,\`kind\`,\`name\`);
CREATE INDEX \`series_asset_series_idx\` ON \`seriesAsset\` (\`seriesId\`);
CREATE INDEX \`series_asset_shot_idx\` ON \`seriesAsset\` (\`shotId\`);
CREATE UNIQUE INDEX \`series_asset_series_kind_name_uniq\` ON \`seriesAsset\` (\`seriesId\`,\`kind\`,\`name\`);

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
`;

const NO_CHANGES_OUTPUT = `[✓] Pulling schema from database...

[i] No changes detected
`;

function makeOldDb(file: string): void {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(file)});
       db.exec("PRAGMA foreign_keys=ON");
       db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
       db.exec("CREATE TABLE shot (id TEXT PRIMARY KEY)");
       db.exec("CREATE TABLE seriesAsset (id TEXT PRIMARY KEY, seriesId TEXT NOT NULL, shotId TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL)");
       db.exec("INSERT INTO shot (id) VALUES ('s1')");
       db.exec("INSERT INTO seriesAsset (id, seriesId, shotId, kind, name) VALUES ('a1', 'ser1', 's1', 'shot', 'name1')");
       db.close();`,
    ],
    { stdio: "pipe" },
  );
}

function readForeignKeys(file: string, table: string): Array<string> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare(`PRAGMA foreign_key_list(${table})`)
      .all()
      .map((row) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- PRAGMA 返回外部数据，类型收窄后仍保留运行期形状守卫
        if (typeof row !== "object" || row === null || !("table" in row)) {
          throw new Error(`PRAGMA foreign_key_list(${table}) 的行缺 table`);
        }
        return String(row["table"]);
      });
  } finally {
    db.close();
  }
}

function readIndexNames(file: string, table: string): Array<string> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name NOT LIKE 'sqlite_%'",
      )
      .all(table)
      .map((row) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- sqlite_master 返回外部数据，类型收窄后仍保留运行期形状守卫
        if (typeof row !== "object" || row === null || !("name" in row)) {
          throw new Error("sqlite_master 的行缺 name");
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

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-sync-dupe-idx-"));
  dbFile = path.join(tmp, "db.sqlite");
  databaseUrl = `file:${dbFile}`;
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("normalizeCreateIndexes：同名索引去重", () => {
  it("保留第一次出现的 CREATE (UNIQUE) INDEX，重复的收进 duplicates", () => {
    const plan = [
      "CREATE INDEX `a_idx` ON `t` (`a`);",
      "CREATE UNIQUE INDEX `u_idx` ON `t` (`u`);",
      "CREATE INDEX `a_idx` ON `t` (`a`);",
      "CREATE UNIQUE INDEX `u_idx` ON `t` (`u`);",
      "CREATE INDEX `b_idx` ON `t` (`b`);",
    ];
    const result = normalizeCreateIndexes(plan);
    expect(result.statements).toEqual([
      "CREATE INDEX `a_idx` ON `t` (`a`);",
      "CREATE UNIQUE INDEX `u_idx` ON `t` (`u`);",
      "CREATE INDEX `b_idx` ON `t` (`b`);",
    ]);
    expect(result.duplicates).toEqual([
      "CREATE INDEX `a_idx` ON `t` (`a`);",
      "CREATE UNIQUE INDEX `u_idx` ON `t` (`u`);",
    ]);
  });

  it("没有重复时原样返回、duplicates 为空", () => {
    const plan = ["CREATE TABLE `t` (`a` text);", "CREATE INDEX `i` ON `t` (`a`);"];
    const result = normalizeCreateIndexes(plan);
    expect(result.statements).toEqual(plan);
    expect(result.duplicates).toEqual([]);
  });
});

describe("ensureSchemaCurrent force：重复索引的重建表计划必须收敛", () => {
  it("带「加列 + 外键 + 索引」的旧库经归一计划落地后 ≥ ready 且登记指纹", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeOldDb(dbFile);
    let dryCalls = 0;
    let forceCalled = false;
    const forwardLines: Array<string> = [];
    const push = (_root: string, opts?: Record<string, unknown>): PushResult => {
      if (opts?.["force"] === true) {
        forceCalled = true;
        throw new Error("重复索引计划不该交给 drizzle-kit --force 直接跑");
      }
      dryCalls += 1;
      const output = dryCalls === 1 ? DUPLICATE_INDEX_PLAN : NO_CHANGES_OUTPUT;
      return {
        alreadyCurrent: false,
        blockedByTty: dryCalls === 1,
        converged: dryCalls !== 1,
        error: null,
        finalOutput: output,
        firstOutput: output,
        invocationFailed: false,
      };
    };
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      force: true,
      forward: (chunk) => forwardLines.push(chunk),
      push,
    });
    expect(forceCalled, "去重计划由同步层单事务落地，不再起 drizzle --force").toBe(false);
    expect(state.state).toBe("synced");
    expect(forwardLines.join("")).toContain("跳过重复");
    expect(forwardLines.join("")).toContain("series_asset_series_idx");
    expect(readForeignKeys(dbFile, "seriesAsset")).toContain("shot");
    expect(readIndexNames(dbFile, "seriesAsset").sort()).toEqual([
      "series_asset_series_idx",
      "series_asset_series_kind_name_uniq",
      "series_asset_shot_idx",
    ]);
    const check = new DatabaseSync(dbFile, { readOnly: true });
    try {
      expect(check.prepare("SELECT COUNT(*) AS n FROM seriesAsset").get()).toMatchObject({ n: 1 });
      expect(
        check.prepare("SELECT COUNT(*) AS n FROM seriesAsset WHERE shotId = 's1'").get(),
      ).toMatchObject({ n: 1 });
    } finally {
      check.close();
    }
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });
});
