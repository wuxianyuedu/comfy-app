/**
 * 唯一索引上线前的存量重复清洗（`scripts/db/db-unique-sweep.mjs`）第 ⑥ 步：
 * 同用户同名工作流模板 —— **只对在线行去重**（#5679）。
 *
 * #5338 起「在线稳定版 + 本地同名双轨」是刻意允许的形态：本地行跟着用户自己
 * 磁盘上的文件走（`sourcePath` 非空），在线行是稳定版。这一步此前不区分来源，
 * 会把同名的**本地磁盘行**连坐删掉 —— 那等于替用户删了磁盘上的工作流记录。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sweepDuplicateRowsForUniqueIndexes } from "../scripts/db/db-unique-sweep.mjs";

let tmp: string;
let dbFile: string;

/** 清洗的输出这里不关心（另有断言逐行读），统一丢给一个空接收器。 */
const noop = (): void => undefined;

function open(): DatabaseSync {
  return new DatabaseSync(dbFile, { open: true });
}

function names(): Array<string> {
  const db = open();
  try {
    return db
      .prepare("SELECT name FROM workflowTemplate ORDER BY rowid")
      .all()
      .map((row) => String(row["name"]));
  } finally {
    db.close();
  }
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-unique-sweep-"));
  dbFile = path.join(tmp, "db.sqlite");
  const db = open();
  db.exec(`CREATE TABLE workflowTemplate (
    id TEXT PRIMARY KEY,
    userId TEXT,
    name TEXT,
    sourcePath TEXT
  )`);
  db.close();
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** 塞一行：sourcePath 为 null / null 字符串 = 在线行，非空 = 本地磁盘行。 */
function seed(id: string, userId: string, name: string, sourcePath: string | null): void {
  const db = open();
  try {
    db.prepare(
      "INSERT INTO workflowTemplate (id, userId, name, sourcePath) VALUES (?, ?, ?, ?)",
    ).run(id, userId, name, sourcePath);
  } finally {
    db.close();
  }
}

describe("db-unique-sweep 第 ⑥ 步：同用户同名工作流模板（#5679）", () => {
  it("在线行同名重复：删后到的，保留最早一行", () => {
    seed("a", "u1", "同名", null);
    seed("b", "u1", "同名", null);

    const summary = sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(summary.deleted).toBe(1);
    expect(names()).toEqual(["同名"]);
  });

  it("本地磁盘行同名重复：一行都不删（#5338 同名双轨）", () => {
    seed("a", "u1", "同名", "D:/w/one.json");
    seed("b", "u1", "同名", "D:/w/two.json");

    const summary = sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(summary.deleted).toBe(0);
    expect(names()).toEqual(["同名", "同名"]);
  });

  it("在线行与本地行同名：两条都留着（在线侧判重只看在线行）", () => {
    seed("a", "u1", "同名", null);
    seed("b", "u1", "同名", "D:/w/two.json");

    const summary = sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(summary.deleted).toBe(0);
    expect(names()).toEqual(["同名", "同名"]);
  });

  it("不同用户同名：互不相干", () => {
    seed("a", "u1", "同名", null);
    seed("b", "u2", "同名", null);

    sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(names()).toEqual(["同名", "同名"]);
  });

  it("幂等：再跑一次是空操作", () => {
    seed("a", "u1", "同名", null);
    seed("b", "u1", "同名", null);
    seed("c", "u1", "本地同名", "D:/w/three.json");
    seed("d", "u1", "本地同名", "D:/w/four.json");

    sweepDuplicateRowsForUniqueIndexes(dbFile, noop);
    const second = sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(second.deleted).toBe(0);
    expect(names()).toEqual(["同名", "本地同名", "本地同名"]);
  });
});

describe("db-unique-sweep 第 ⑧ 步：同作用域角色授权", () => {
  it("同一 (userId, scopeType, scopeId) 重复授权：保留最早一行并删净其余", () => {
    const db = open();
    try {
      db.exec(`CREATE TABLE teamRoleAssignment (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        role TEXT NOT NULL,
        scopeType TEXT NOT NULL,
        scopeId TEXT NOT NULL DEFAULT ''
      )`);
      db.exec(`INSERT INTO teamRoleAssignment (id, userId, role, scopeType, scopeId) VALUES
        ('a', 'u1', 'artist', 'project', 'p1'),
        ('b', 'u1', 'producer', 'project', 'p1'),
        ('c', 'u1', 'observer', 'project', 'p2'),
        ('d', 'u2', 'producer', 'project', 'p1')`);
    } finally {
      db.close();
    }

    const summary = sweepDuplicateRowsForUniqueIndexes(dbFile, noop);

    expect(summary.deleted).toBe(1);
    const after = open();
    try {
      const rows = after
        .prepare("SELECT id FROM teamRoleAssignment ORDER BY rowid")
        .all()
        .map((row) => String(row["id"]));
      expect(rows).toEqual(["a", "c", "d"]);
    } finally {
      after.close();
    }
  });
});
