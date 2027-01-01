/**
 * 待恢复标记 / 启动恢复结果与「应用数据精确配对」的可见契约。
 * 从 `tests/db-backup.test.ts` 拆出以守住 R5 推荐规模（§12.6）：
 * 同秒 base / -2 / -3 多份备份不串台、取消登记可见、启动恢复结果可读回界面、标记原子写。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  applyPendingRestore,
  applyPendingRestoreAtBoot,
  backupDir,
  clearRestoreRequest,
  createBackup,
  listBackups,
  listBackupsWithAppData,
  readLastRestoreResult,
  readRestoreRequest,
  readRestoreRequestState,
  requestRestore,
} from "../scripts/db/db-backup-core.mjs";

let root: string;
let dbFile: string;
let databaseUrl: string;

/** 造一份有表有数据的真库（测恢复结果时读得到内容）。 */
function seedDb(rows = ["a", "b"]): void {
  const db = new DatabaseSync(dbFile);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    for (const v of rows) {
      db.exec(`INSERT INTO t (v) VALUES ('${v}')`);
    }
  } finally {
    try {
      db.close();
    } catch {
      /* catch-ignore: 测试清理夹具的失败可忽略，不影响断言 */
    }
  }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-"));
  dbFile = path.join(root, "db.sqlite");
  databaseUrl = `file:${dbFile}`;
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("待恢复标记与启动恢复结果", () => {
  it("标记文件本身坏掉时显式报告「标记损坏」，且不炸启动", () => {
    seedDb();
    fs.mkdirSync(backupDir(root), { recursive: true });
    fs.writeFileSync(path.join(backupDir(root), "restore-request.json"), "{not json");
    expect(readRestoreRequest(root)).toBeNull();
    expect(readRestoreRequestState(root).corrupt).toContain("不是合法 JSON");
    expect(applyPendingRestore(root, { databaseUrl }).status).toBe("nothing-to-do");
    /* 损坏标记也能清除，给用户一个可见出口。 */
    expect(clearRestoreRequest(root).ok).toBe(true);
    expect(readRestoreRequestState(root)).toEqual({ request: null, corrupt: null });
  });

  it("取消登记后下次启动不会恢复", () => {
    seedDb(["最新数据"]);
    const made = createBackup(root, { databaseUrl });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(requestRestore(root, made.name).ok).toBe(true);
    expect(readRestoreRequest(root)?.file).toBe(made.name);
    expect(clearRestoreRequest(root).ok).toBe(true);
    expect(readRestoreRequest(root)).toBeNull();
    expect(applyPendingRestore(root, { databaseUrl }).status).toBe("nothing-to-do");

    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      expect(
        db
          .prepare("SELECT v FROM t")
          .all()
          .map((r) => r["v"]),
      ).toEqual(["最新数据"]);
    } finally {
      db.close();
    }
  });

  it("启动恢复失败时把原因持久化到 restore-result.json，可读回界面", () => {
    seedDb();
    fs.mkdirSync(backupDir(root), { recursive: true });
    fs.writeFileSync(
      path.join(backupDir(root), "restore-request.json"),
      JSON.stringify({ file: "db-backup-20261010-120000.sqlite" }),
    );
    const result = applyPendingRestoreAtBoot(root, { write: () => undefined });
    expect(result.status).toBe("failed");
    const last = readLastRestoreResult(root);
    expect(last?.status).toBe("failed");
    expect(last?.from).toBe("db-backup-20261010-120000.sqlite");
    expect(last?.reason).toContain("读不通");
    /* 失败时标记保留，界面与实际「下次还会重试」一致。 */
    expect(readRestoreRequest(root)?.file).toBe("db-backup-20261010-120000.sqlite");
  });

  it("待恢复标记原子写：不留临时文件，损坏的旧标记可被完整覆盖", () => {
    seedDb();
    const made = createBackup(root, { databaseUrl });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const marker = path.join(backupDir(root), "restore-request.json");
    fs.writeFileSync(marker, "{broken");
    expect(requestRestore(root, made.name).ok).toBe(true);
    expect(readRestoreRequestState(root).corrupt).toBeNull();
    expect(readRestoreRequest(root)?.file).toBe(made.name);
    expect(fs.readdirSync(backupDir(root)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});

describe("应用数据配对按快照键精确对应", () => {
  /** 造一份真库快照 + 一套应用数据目录（不写 manifest，走名字精确匹配分支）。 */
  function seedPair(dbName: string, appDataName: string | null, content: string): void {
    const dir = backupDir(root);
    fs.mkdirSync(dir, { recursive: true });
    const seeded = new DatabaseSync(path.join(dir, dbName));
    try {
      seeded.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
      seeded.exec(`INSERT INTO t (v) VALUES ('${content}')`);
    } finally {
      seeded.close();
    }
    if (appDataName !== null) {
      const appDir = path.join(dir, appDataName);
      fs.mkdirSync(appDir, { recursive: true });
      fs.writeFileSync(path.join(appDir, "marker.txt"), content);
    }
  }

  it("同秒 base / -2 / -3 多份各自配到自己的应用数据，列表按 ordinal 倒序", () => {
    seedPair("db-backup-20261010-120000.sqlite", "app-data-backup-20261010-120000", "base");
    seedPair("db-backup-20261010-120000-2.sqlite", "app-data-backup-20261010-120000-2", "two");
    seedPair("db-backup-20261010-120000-3.sqlite", null, "three");

    const listed = listBackupsWithAppData(root);
    expect(listed.map((b) => b.name)).toEqual([
      "db-backup-20261010-120000-3.sqlite",
      "db-backup-20261010-120000-2.sqlite",
      "db-backup-20261010-120000.sqlite",
    ]);
    expect(listed.map((b) => b.pairedAppDataDir)).toEqual([
      null,
      "app-data-backup-20261010-120000-2",
      "app-data-backup-20261010-120000",
    ]);
    expect(listed.every((b) => b.hasAppData === (b.pairedAppDataDir !== null))).toBe(true);
    expect(listBackups(root).map((b) => b.name)).toEqual(listed.map((b) => b.name));
  });

  it("有 manifest 时以 manifest.appData.dir 为准，且目录不存在视为没有配对", () => {
    seedPair("db-backup-20261010-120000-2.sqlite", "app-data-backup-20261010-120000-2", "two");
    const key = "20261010-120000-2";
    const snapDir = path.join(backupDir(root), "snapshots", key);
    fs.mkdirSync(snapDir, { recursive: true });
    fs.writeFileSync(
      path.join(snapDir, "manifest.json"),
      JSON.stringify({
        version: 1,
        createdAt: new Date().toISOString(),
        database: { file: "db-backup-20261010-120000-2.sqlite", size: 1, tables: 1 },
        appData: { dir: "app-data-backup-20261010-120000-2", files: 1, bytes: 3 },
        blobs: [],
        integrity: { algorithm: "sha256", blobCount: 0, totalBytes: 0 },
      }),
    );
    expect(listBackupsWithAppData(root)[0]?.pairedAppDataDir).toBe(
      "app-data-backup-20261010-120000-2",
    );

    fs.rmSync(path.join(backupDir(root), "app-data-backup-20261010-120000-2"), {
      recursive: true,
      force: true,
    });
    expect(listBackupsWithAppData(root)[0]?.hasAppData).toBe(false);
  });

  it("-2 的 DB 恢复不会带上 base 的应用数据", () => {
    seedPair("db-backup-20261010-120000.sqlite", "app-data-backup-20261010-120000", "base");
    seedPair("db-backup-20261010-120000-2.sqlite", "app-data-backup-20261010-120000-2", "two");
    const listed = listBackupsWithAppData(root);
    const two = listed.find((b) => b.name === "db-backup-20261010-120000-2.sqlite");
    expect(two?.pairedAppDataDir).toBe("app-data-backup-20261010-120000-2");

    const req = requestRestore(root, two!.name, { appDataDir: two!.pairedAppDataDir });
    expect(req.ok).toBe(true);
    expect(readRestoreRequest(root)?.appDataDir).toBe("app-data-backup-20261010-120000-2");
  });
});
