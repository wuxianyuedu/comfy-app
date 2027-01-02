/**
 * 快照清单的 database 段实物校验与缺清单判定。
 *
 * 覆盖：新清单记录数据库 sha256；同名备份被替换成另一份合法库（大小 / 表数 / 哈希任一
 * 不符）在登记与启动恢复两道都被拒；清单文件被删 / 损坏不再静默降级；真正的旧备份
 * （无清单、无 CAS 素材）保留兼容通道但带出可见警告。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  applyPendingRestore,
  backupDir,
  createBackup,
  readRestoreReport,
  readRestoreRequest,
  requestRestore,
  restoreNotice,
  verifyBackupFile,
} from "../scripts/db/db-backup-core.mjs";
import { readBackupManifest, validateBackupManifest } from "../scripts/db/backup-manifest.mjs";
import { snapshotKeyFromBackupName } from "../scripts/db/backup-cas.mjs";

let root: string;
let realCwd: string;

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function seedDb(values: Array<string>): void {
  const db = new DatabaseSync(path.join(root, "db.sqlite"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)");
    db.exec("DELETE FROM t");
    const insert = db.prepare("INSERT INTO t (v) VALUES (?)");
    for (const value of values) {
      insert.run(value);
    }
  } finally {
    db.close();
  }
}

function readDbValues(): Array<string> {
  const db = new DatabaseSync(path.join(root, "db.sqlite"), { readOnly: true, open: true });
  try {
    return db
      .prepare("SELECT v FROM t ORDER BY id")
      .all()
      .map((row) => String(row["v"]));
  } finally {
    db.close();
  }
}

/** 在指定路径造一份「另一份合法 SQLite」（表数 / 大小都可控）。 */
function writeOtherSqlite(file: string, tables: number, payload: string): void {
  const db = new DatabaseSync(file);
  try {
    for (let i = 0; i < tables; i += 1) {
      db.exec(`CREATE TABLE other_${String(i)} (id INTEGER PRIMARY KEY, v TEXT)`);
      db.prepare(`INSERT INTO other_${String(i)} (v) VALUES (?)`).run(payload);
    }
  } finally {
    db.close();
  }
}

beforeEach(() => {
  realCwd = process.cwd();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-manifest-"));
  process.chdir(root);
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
  seedDb(["original-row"]);
});

afterEach(() => {
  process.chdir(realCwd);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("清单的 database 段与数据库文件实物比对", () => {
  it("新清单记录数据库 sha256，实测大小 / 表数 / 哈希一致才通过", () => {
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    const manifest = readBackupManifest(root, made.name);
    expect(manifest.ok, JSON.stringify(manifest)).toBe(true);
    if (!manifest.ok || manifest.manifest === null) {
      return;
    }
    const verify = verifyBackupFile(made.file);
    expect(verify.ok).toBe(true);
    if (!verify.ok) {
      return;
    }
    expect(manifest.manifest.database.sha256).toBe(verify.sha256);
    expect(manifest.manifest.database.size).toBe(verify.size);
    expect(manifest.manifest.database.tables).toBe(verify.tables);

    const ok = validateBackupManifest(root, made.name, { dbVerify: verify });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    for (const bad of [
      { ...verify, size: verify.size + 1 },
      { ...verify, tables: verify.tables + 1 },
      { ...verify, sha256: "0".repeat(64) },
    ]) {
      const checked = validateBackupManifest(root, made.name, { dbVerify: bad });
      expect(checked.ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("同名备份被替换成另一份合法 SQLite：登记与启动恢复都拒，当前库不动", () => {
    seedDb(["before-backup"]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(requestRestore(root, made.name).ok).toBe(true);
    seedDb(["after-backup"]);

    /* 替换同名备份：另一份能过 integrity_check、但大小 / 表数 / 哈希都不同的库 */
    writeOtherSqlite(made.file, 2, "replacement-payload-much-longer");
    const verify = verifyBackupFile(made.file);
    expect(verify.ok, JSON.stringify(verify)).toBe(true);
    expect(verify.ok ? verify.tables : 0).not.toBe(1);

    const requested = requestRestore(root, made.name);
    expect(requested.ok).toBe(false);
    expect(requested.ok ? "" : requested.reason).toContain("不符");

    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.reason).toContain("不符");
    expect(readDbValues()).toEqual(["after-backup"]);
    expect(readRestoreRequest(root)).not.toBeNull();
  });

  it("同尺寸同表数但内容被改写：哈希不符同样拒绝", () => {
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const manifest = readBackupManifest(root, made.name);
    expect(manifest.ok && manifest.manifest !== null).toBe(true);
    if (!manifest.ok || manifest.manifest === null) {
      return;
    }
    const before = verifyBackupFile(made.file);
    expect(before.ok).toBe(true);
    if (!before.ok) {
      return;
    }
    const db = new DatabaseSync(made.file);
    try {
      db.exec("UPDATE t SET v = 'original-roX' WHERE id = 1");
    } finally {
      db.close();
    }
    const after = verifyBackupFile(made.file);
    expect(after.ok, JSON.stringify(after)).toBe(true);
    if (!after.ok) {
      return;
    }
    expect(after.size).toBe(before.size);
    expect(after.tables).toBe(before.tables);
    expect(after.sha256).not.toBe(before.sha256);
    expect(manifest.manifest.database.sha256).toBe(before.sha256);

    const requested = requestRestore(root, made.name);
    expect(requested.ok).toBe(false);
    expect(requested.ok ? "" : requested.reason).toContain("哈希与清单不符");
  });
});

describe("缺清单 / 清单损坏不再静默降级", () => {
  it("快照元数据目录还在但 manifest.json 被删 / 损坏 ⇒ 拒绝", () => {
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const key = snapshotKeyFromBackupName(made.name) ?? "";
    const manifestFile = path.join(backupDir(root), "snapshots", key, "manifest.json");

    fs.writeFileSync(manifestFile, "{broken");
    const corrupt = requestRestore(root, made.name);
    expect(corrupt.ok).toBe(false);
    expect(corrupt.ok ? "" : corrupt.reason).toContain("不是合法 JSON");

    fs.rmSync(manifestFile);
    const missing = requestRestore(root, made.name);
    expect(missing.ok).toBe(false);
    const missingReason = missing.ok ? "" : missing.reason;
    expect(missingReason).toContain("快照清单缺失");
    expect(missingReason).toContain("元数据目录仍在");
    expect(readRestoreRequest(root)).toBeNull();
  });

  it("清单目录整个丢失但备份库已有 CAS 素材 ⇒ 拒绝，不静默跳过校验", () => {
    const content = "cas-object-for-manifest-loss";
    const hash = sha256(content);
    const live = path.join(root, "generated", "objects", "sha256", hash.slice(0, 2), hash);
    fs.mkdirSync(path.dirname(live), { recursive: true });
    fs.writeFileSync(live, content);
    seedDb([hash]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.rmSync(path.join(backupDir(root), "snapshots"), { recursive: true, force: true });
    const requested = requestRestore(root, made.name);
    expect(requested.ok).toBe(false);
    const reason = requested.ok ? "" : requested.reason;
    expect(reason).toContain("快照清单缺失");
    expect(reason).toContain("CAS 素材对象");
  });

  it("真正的旧备份（无清单、无 CAS 素材）保留兼容但带可见警告", () => {
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.rmSync(path.join(backupDir(root), "snapshots"), { recursive: true, force: true });
    seedDb(["changed-after-backup"]);

    const requested = requestRestore(root, made.name);
    expect(requested.ok, JSON.stringify(requested)).toBe(true);
    if (!requested.ok) {
      return;
    }
    expect(requested.warning).toContain("没有快照清单");
    expect(requested.warning).toContain("无法校验 / 恢复 CAS 素材");

    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    expect(result.manifestWarning).toContain("没有快照清单");
    expect(readDbValues()).toEqual(["original-row"]);
    const report = readRestoreReport(root);
    expect(report?.manifestWarning).toContain("没有快照清单");
    const notice = restoreNotice(result);
    expect(notice?.level).toBe("warn");
    expect(notice?.lines.join("")).toContain("没有快照清单");
  });
});
