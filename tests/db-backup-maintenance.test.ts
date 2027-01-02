/**
 * 备份库的轮转清理与已有对象修复判据。
 *
 * 覆盖：轮转后自动回收未引用 CAS 对象并报告释放量、清单损坏 / 缺失时拒绝清理、
 * 同尺寸损坏对象再次备份时原子修复（修复失败不发布新快照）、待恢复标记指向的快照
 * 在普通备份轮转中受到保护。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BACKUP_KEEP,
  backupDir,
  cleanupUnreferencedBackupObjects,
  createBackup,
  listBackups,
  readRestoreRequest,
  requestRestore,
} from "../scripts/db/db-backup-core.mjs";
import { backupObjectsDir, snapshotKeyFromBackupName } from "../scripts/db/backup-cas.mjs";
import { readBackupManifest } from "../scripts/db/backup-manifest.mjs";

let root: string;
let realCwd: string;

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function putLiveBlob(content: string): { file: string; sha: string; size: number } {
  const sha = sha256(content);
  const file = path.join(root, "generated", "objects", "sha256", sha.slice(0, 2), sha);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return { sha, file, size: Buffer.byteLength(content) };
}

function backupBlobPath(sha: string): string {
  return path.join(backupObjectsDir(root), sha.slice(0, 2), sha);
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

function snapshotMetaDirs(): Array<string> {
  const dir = path.join(backupDir(root), "snapshots");
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

function appDataBackupDirs(): Array<string> {
  return fs.readdirSync(backupDir(root)).filter((name) => name.startsWith("app-data-backup-"));
}

beforeEach(() => {
  realCwd = process.cwd();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-maintenance-"));
  process.chdir(root);
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
});

afterEach(() => {
  process.chdir(realCwd);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("轮转后的 CAS 对象清理", () => {
  it("轮转后自动清理未被引用的 CAS 对象，仍被剩余快照引用的保留", () => {
    const blobs: Array<{ file: string; sha: string; size: number }> = [];
    let lastResult: Awaited<ReturnType<typeof createBackup>> | null = null;
    for (let i = 0; i < 5; i += 1) {
      fs.rmSync(path.join(root, "generated", "objects"), { recursive: true, force: true });
      const blob = putLiveBlob(`rotated-blob-${String(i)}`);
      blobs.push(blob);
      seedDb([blob.sha]);
      const result = createBackup(root, {
        databaseUrl: "file:./db.sqlite",
        now: new Date(2026, 9, 10, 12, 0, i),
        keep: 3,
      });
      expect(result.ok, JSON.stringify(result)).toBe(true);
      lastResult = result;
    }
    const kept = listBackups(root);
    expect(kept).toHaveLength(3);
    const keptKeys = new Set(kept.map((entry) => snapshotKeyFromBackupName(entry.name) ?? ""));
    expect(snapshotMetaDirs()).toHaveLength(3);
    expect(new Set(snapshotMetaDirs())).toEqual(keptKeys);
    expect(appDataBackupDirs()).toHaveLength(3);
    for (let i = 0; i < blobs.length; i += 1) {
      expect(fs.existsSync(backupBlobPath(blobs[i]!.sha)), `blob ${String(i)}`).toBe(i >= 2);
    }
    expect(lastResult?.ok).toBe(true);
    if (lastResult?.ok !== true) {
      return;
    }
    const cleanup = lastResult.cleanup;
    expect(cleanup).toMatchObject({ ok: true, kept: 3 });
    if (cleanup?.ok !== true) {
      return;
    }
    expect(cleanup.removed).toHaveLength(1);
    expect(cleanup.freedBytes).toBe(blobs[1]!.size);

    /* 再跑一次是幂等的：没有新的未引用对象可删。 */
    const cleaned = cleanupUnreferencedBackupObjects(root);
    expect(cleaned.ok, JSON.stringify(cleaned)).toBe(true);
    if (!cleaned.ok) {
      return;
    }
    expect(cleaned.removed).toEqual([]);
    expect(cleaned.kept).toBe(3);
  });

  it("清单损坏或缺失时拒绝清理且不误删任何对象", () => {
    const blobs: Array<{ file: string; sha: string }> = [];
    for (let i = 0; i < 3; i += 1) {
      fs.rmSync(path.join(root, "generated", "objects"), { recursive: true, force: true });
      const blob = putLiveBlob(`cleanup-refuse-${String(i)}`);
      blobs.push(blob);
      seedDb([blob.sha]);
      const made = createBackup(root, {
        databaseUrl: "file:./db.sqlite",
        now: new Date(2026, 9, 10, 12, 0, i),
        keep: 3,
      });
      expect(made.ok).toBe(true);
    }
    const firstKey = snapshotMetaDirs()[0] ?? "";
    const manifestFile = path.join(backupDir(root), "snapshots", firstKey, "manifest.json");
    fs.writeFileSync(manifestFile, "{broken json");
    const cleaned = cleanupUnreferencedBackupObjects(root);
    expect(cleaned.ok).toBe(false);
    if (cleaned.ok) {
      return;
    }
    expect(cleaned.reason).toContain("拒绝清理");
    for (const blob of blobs) {
      expect(fs.existsSync(backupBlobPath(blob.sha))).toBe(true);
    }

    /* 清单缺失（文件被删、目录还在）同样拒绝清理。 */
    fs.rmSync(manifestFile);
    const missing = cleanupUnreferencedBackupObjects(root);
    expect(missing.ok).toBe(false);
    if (missing.ok) {
      return;
    }
    expect(missing.reason).toContain("快照清单缺失");
    expect(missing.reason).toContain("拒绝清理");
    for (const blob of blobs) {
      expect(fs.existsSync(backupBlobPath(blob.sha))).toBe(true);
    }
  });
});

describe("备份库已有对象的哈希复验与修复", () => {
  it("同尺寸内容损坏时，再次备份会原子修复为源内容", () => {
    const blob = putLiveBlob("repair-source-content");
    seedDb([blob.sha]);
    const first = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(first.ok).toBe(true);
    const sharedFile = backupBlobPath(blob.sha);
    const original = fs.readFileSync(sharedFile, "utf8");
    const tampered = `${"X".repeat(original.length - 1)}!`;
    expect(tampered).not.toBe(original);
    fs.writeFileSync(sharedFile, tampered);
    expect(fs.statSync(sharedFile).size).toBe(blob.size);

    const repaired = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 1),
    });
    expect(repaired.ok, JSON.stringify(repaired)).toBe(true);
    if (!repaired.ok) {
      return;
    }
    expect(repaired.blobs).toMatchObject({ copied: 1, skipped: 0 });
    expect(fs.readFileSync(sharedFile, "utf8")).toBe("repair-source-content");
    const manifest = readBackupManifest(root, repaired.name);
    expect(manifest.ok, JSON.stringify(manifest)).toBe(true);
  });

  it("修复失败时返回失败，且不发布新快照", () => {
    const blob = putLiveBlob("repair-failure-source");
    seedDb([blob.sha]);
    const first = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(first.ok).toBe(true);
    const sharedFile = backupBlobPath(blob.sha);
    fs.writeFileSync(sharedFile, "X".repeat(blob.size));
    const before = listBackups(root);
    const original = fs.renameSync;
    const rename = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === sharedFile) {
        const error = new Error("EACCES: 拒绝覆盖") as NodeJS.ErrnoException;
        error.code = "EACCES";
        throw error;
      }
      original(from, to);
    });
    const failed = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 2),
    });
    rename.mockRestore();
    expect(failed.ok).toBe(false);
    if (failed.ok) {
      return;
    }
    expect(failed.reason).toContain("复制 CAS 素材到备份库失败");
    expect(listBackups(root).map((entry) => entry.name)).toEqual(before.map((entry) => entry.name));
    expect(snapshotMetaDirs()).toHaveLength(1);
  });
});

describe("待恢复标记的保护", () => {
  it("普通备份轮转也保护待恢复标记指向的快照，不会把它挤掉", () => {
    seedDb(["v0"]);
    const names: Array<string> = [];
    for (let i = 0; i < BACKUP_KEEP; i++) {
      const r = createBackup(root, {
        databaseUrl: "file:./db.sqlite",
        now: new Date(2026, 9, 10, 12, 0, i),
      });
      expect(r.ok).toBe(true);
      if (r.ok) {
        names.push(r.name);
      }
    }
    const oldest = names[0]!;
    expect(requestRestore(root, oldest).ok).toBe(true);
    expect(readRestoreRequest(root)?.file).toBe(oldest);
    const next = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 9),
    });
    expect(next.ok).toBe(true);
    expect(fs.existsSync(path.join(backupDir(root), oldest))).toBe(true);
    expect(listBackups(root)).toHaveLength(BACKUP_KEEP + 1);
  });
});
