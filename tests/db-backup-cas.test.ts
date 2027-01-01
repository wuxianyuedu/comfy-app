/**
 * CAS 素材增量备份 / 恢复 / 轮转显式清理 / 导入的判据。
 * 覆盖：连续备份只复制缺失 blob、manifest 记录完整、恢复跳过匹配对象并补齐缺失 / 损坏对象、
 * 篡改或缺失备份 blob 时校验失败并报出哈希与文件、轮转延迟清理、失败不留半成品且重跑幂等。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyPendingRestore,
  backupDir,
  cleanupUnreferencedBackupObjects,
  createBackup,
  listBackups,
  readRestoreRequest,
  readRestoreReport,
  requestRestore,
  verifyBackupFile,
} from "../scripts/db/db-backup-core.mjs";
import { importBackupFromDir } from "../scripts/db/app-data-backup.mjs";
import { backupObjectsDir, snapshotKeyFromBackupName } from "../scripts/db/backup-cas.mjs";
import { runStoragePreflight } from "../scripts/launcher-core/storage-preflight.mjs";
import { readStorageConfig, writeStorageMarker } from "../scripts/launcher-core/storage-root.mjs";
import { readBackupManifest } from "../scripts/db/backup-manifest.mjs";

let root: string;
let realCwd: string;
let savedGeneratedRoot: string | undefined;

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function putLiveBlobIn(
  generatedRoot: string,
  content: string,
): { file: string; sha: string; size: number } {
  const sha = sha256(content);
  const file = path.join(generatedRoot, "objects", "sha256", sha.slice(0, 2), sha);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return { sha, file, size: Buffer.byteLength(content) };
}

function putLiveBlob(
  baseRoot: string,
  content: string,
): { file: string; sha: string; size: number } {
  return putLiveBlobIn(path.join(baseRoot, "generated"), content);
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

function snapshotMetaDirs(): Array<string> {
  const dir = path.join(backupDir(root), "snapshots");
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

/** 写一份 data/storage.json。 @param {string} appRoot @param {{ root: string }} payload */
function writeStorageConfig(appRoot: string, payload: { root: string }): void {
  fs.mkdirSync(path.join(appRoot, "data"), { recursive: true });
  fs.writeFileSync(
    path.join(appRoot, "data", "storage.json"),
    `${JSON.stringify(payload)}\n`,
    "utf8",
  );
}

function appDataBackupDirs(): Array<string> {
  return fs.readdirSync(backupDir(root)).filter((name) => name.startsWith("app-data-backup-"));
}

/** 失败结果 → 原因文本（成功时给空串；断言永远无条件跑）。 */
function reasonOf(result: { ok: boolean; reason?: string }): string {
  return result.ok ? "" : (result.reason ?? "");
}

function manifestOf(name: string) {
  const read = readBackupManifest(root, name);
  expect(read.ok, JSON.stringify(read)).toBe(true);
  return read.ok ? read.manifest : null;
}

describe("CAS 增量备份与恢复", () => {
  beforeEach(() => {
    realCwd = process.cwd();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-cas-"));
    process.chdir(root);
    savedGeneratedRoot = process.env["COMFYAPP_GENERATED_ROOT"];
    delete process.env["COMFYAPP_GENERATED_ROOT"];
    fs.mkdirSync(path.join(root, "data"), { recursive: true });
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
  });

  afterEach(() => {
    process.chdir(realCwd);
    if (savedGeneratedRoot === undefined) {
      delete process.env["COMFYAPP_GENERATED_ROOT"];
    } else {
      process.env["COMFYAPP_GENERATED_ROOT"] = savedGeneratedRoot;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("连续两次备份只复制新增 blob，manifest 记录完整且旧对象 mtime 不变", () => {
    const firstBlob = putLiveBlob(root, "original-blob-content");
    seedDb([firstBlob.sha]);
    const first = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 0),
    });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    if (!first.ok) {
      return;
    }
    expect(first.blobs).toMatchObject({ count: 1, copied: 1, skipped: 0 });
    expect(first.manifestFile).toBeTruthy();
    const manifest1 = manifestOf(first.name);
    expect(manifest1).not.toBeNull();
    if (manifest1 === null) {
      return;
    }
    expect(manifest1.createdAt).toBe(new Date(2026, 9, 10, 12, 0, 0).toISOString());
    expect(manifest1.blobs).toEqual([{ sha256: firstBlob.sha, size: firstBlob.size }]);
    expect(manifest1.integrity).toEqual({
      algorithm: "sha256",
      blobCount: 1,
      totalBytes: firstBlob.size,
      artifactCount: 0,
      artifactBytes: 0,
    });
    expect(manifest1.database.file).toBe(first.name);
    expect(manifest1.database.tables).toBeGreaterThan(0);
    expect(manifest1.appData?.dir).toMatch(/^app-data-backup-/);
    expect(first.appData).toMatchObject({ ok: true });

    const sharedFile = backupBlobPath(firstBlob.sha);
    expect(fs.existsSync(sharedFile)).toBe(true);
    const fixed = new Date("2020-01-01T00:00:00.000Z");
    fs.utimesSync(sharedFile, fixed, fixed);
    const mtimeBefore = fs.statSync(sharedFile).mtimeMs;

    const secondBlob = putLiveBlob(root, "second-blob-content");
    seedDb([firstBlob.sha, secondBlob.sha]);
    const second = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 1),
    });
    expect(second.ok, JSON.stringify(second)).toBe(true);
    if (!second.ok) {
      return;
    }
    expect(second.blobs).toMatchObject({ count: 2, copied: 1, skipped: 1 });
    expect(fs.statSync(sharedFile).mtimeMs).toBe(mtimeBefore);
    expect(fs.existsSync(backupBlobPath(secondBlob.sha))).toBe(true);
    const manifest2 = manifestOf(second.name);
    expect(manifest2).not.toBeNull();
    if (manifest2 === null) {
      return;
    }
    expect(manifest2.blobs.map((blob) => blob.sha256).sort()).toEqual(
      [firstBlob.sha, secondBlob.sha].sort(),
    );
  });

  it("恢复跳过哈希一致的现有对象，补齐缺失与损坏对象并恢复 DB / 应用数据", () => {
    const keepBlob = putLiveBlob(root, "keep-matching-blob");
    const missingBlob = putLiveBlob(root, "missing-blob-content");
    const corruptBlob = putLiveBlob(root, "corrupt-blob-content");
    seedDb([keepBlob.sha, missingBlob.sha, corruptBlob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }

    const fixed = new Date("2020-02-02T00:00:00.000Z");
    fs.utimesSync(keepBlob.file, fixed, fixed);
    const keepMtime = fs.statSync(keepBlob.file).mtimeMs;
    fs.rmSync(missingBlob.file);
    fs.writeFileSync(corruptBlob.file, "corrupt-live-content");
    seedDb(["changed-after-backup"]);
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"dark"}');

    const requested = requestRestore(root, made.name);
    expect(requested.ok, JSON.stringify(requested)).toBe(true);
    const pending = readRestoreRequest(root);
    const madeAppData = made.appData;
    const appDataName = madeAppData?.ok === true ? madeAppData.name : null;
    expect(pending?.appDataDir).toBe(appDataName);

    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    expect(fs.statSync(keepBlob.file).mtimeMs).toBe(keepMtime);
    expect(fs.readFileSync(missingBlob.file, "utf8")).toBe("missing-blob-content");
    expect(fs.readFileSync(corruptBlob.file, "utf8")).toBe("corrupt-blob-content");
    expect(readDbValues()).toEqual([keepBlob.sha, missingBlob.sha, corruptBlob.sha]);
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe(
      '{"theme":"light"}',
    );
    expect(readRestoreRequest(root)).toBeNull();
  });

  it("成功时给出真实的应用数据文件数（不恒为 0），并落一份可读的恢复读数", () => {
    const blob = putLiveBlob(root, "app-data-count-blob");
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(requestRestore(root, made.name).ok).toBe(true);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    /* data/ 只有一份 app-settings.json —— 读数得是 1，不是 0 */
    expect(result.appDataFiles).toBe(1);
    const record = readRestoreReport(root);
    expect(record).toMatchObject({ status: "restored", from: made.name, appDataFiles: 1 });
    expect(record?.appDataReason).toBeNull();
  });

  it("应用数据备份目录被清空 ⇒ 换数据库之前就拒，库与 data/ 都不动", () => {
    const blob = putLiveBlob(root, "empty-appdata-blob");
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const appDir = path.join(
      backupDir(root),
      `app-data-backup-${snapshotKeyFromBackupName(made.name) ?? ""}`,
    );
    for (const name of fs.readdirSync(appDir)) {
      fs.rmSync(path.join(appDir, name));
    }
    seedDb(["changed-after-backup"]);
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"v":999}');

    /* 登记那一步就拒（目录在但一个文件都没有） */
    const requested = requestRestore(root, made.name);
    expect(requested.ok, JSON.stringify(requested)).toBe(false);
    expect(reasonOf(requested)).toContain("校验失败");

    /* 手写标记绕过登记那一道：换库那一步同样要拒，且一件事都没做 */
    fs.writeFileSync(
      path.join(backupDir(root), "restore-request.json"),
      JSON.stringify({
        file: made.name,
        appDataDir: `app-data-backup-${snapshotKeyFromBackupName(made.name) ?? ""}`,
      }),
    );
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.reason).toContain("校验失败");
    /* 库没换（还是「备份之后的改动」那一版） */
    expect(readDbValues()).toEqual(["changed-after-backup"]);
    /* data/ 也没动 */
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe('{"v":999}');
    /* 标记留着：下次启动再判 */
    expect(readRestoreRequest(root)).not.toBeNull();
  });

  it("应用数据备份少一份 / 同大小篡改 ⇒ 同样在换库前被拒", () => {
    for (const mode of ["missing", "tampered"] as const) {
      /* 两份应用数据：删掉一份之后目录还剩一份，才测得出「缺文件」而不是「空目录」。 */
      fs.writeFileSync(path.join(root, "data", "llm-secret.key"), "secret-bytes");
      const blob = putLiveBlob(root, `appdata-${mode}-blob`);
      seedDb([blob.sha]);
      const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
      expect(made.ok).toBe(true);
      if (!made.ok) {
        return;
      }
      const appDir = path.join(
        backupDir(root),
        `app-data-backup-${snapshotKeyFromBackupName(made.name) ?? ""}`,
      );
      const target = path.join(appDir, "app-settings.json");
      if (mode === "missing") {
        fs.rmSync(target);
      } else {
        fs.writeFileSync(target, "X".repeat(fs.statSync(target).size));
      }
      seedDb([`after-${mode}`]);
      fs.writeFileSync(
        path.join(backupDir(root), "restore-request.json"),
        JSON.stringify({
          file: made.name,
          appDataDir: `app-data-backup-${snapshotKeyFromBackupName(made.name) ?? ""}`,
        }),
      );
      const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
      expect(result.status, mode).toBe("failed");
      const reason = result.status === "failed" ? result.reason : "";
      expect(reason, mode).toContain(mode === "missing" ? "缺少文件" : "内容哈希不符");
      expect(readDbValues(), mode).toEqual([`after-${mode}`]);
    }
  });

  it("库换好了但应用数据恢复失败 ⇒ failed + databaseRestored（不是 restored），并落盘给设置页读", () => {
    /* 第二份（非设置文件）走普通复制路径 —— 下面的 mock 就拦在它身上。 */
    fs.writeFileSync(path.join(root, "data", "llm-secret.key"), "secret-bytes");
    const blob = putLiveBlob(root, "partial-blob");
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const appDirName = `app-data-backup-${snapshotKeyFromBackupName(made.name) ?? ""}`;
    expect(requestRestore(root, made.name).ok).toBe(true);
    seedDb(["after-backup"]);

    /* 校验通过、换库之后才让复制失败：只拦应用数据套里的那份。 */
    const original = fs.copyFileSync;
    const spam = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (String(src).includes(appDirName)) {
        const error = new Error("EACCES: 拒绝访问");
        (error as NodeJS.ErrnoException).code = "EACCES";
        throw error;
      }
      original(src, dest, mode);
    });
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    spam.mockRestore();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    /* 数据库那一半确实换好了：不能念成「什么都没成」 */
    expect(result.databaseRestored).toBe(true);
    expect(readDbValues()).toEqual([blob.sha]);
    expect(result.appDataReason).toContain("EACCES");
    /* 退路目录名不丢 */
    expect(result.appDataSafety ?? "").toContain("app-data-pre-restore-");
    /* 落盘：设置页读得到（不是只留一行 stderr） */
    const record = readRestoreReport(root);
    expect(record).toMatchObject({ status: "failed", from: made.name, databaseRestored: true });
    expect(record?.appDataReason).toContain("EACCES");
    expect(record?.appDataFiles).toBeNull();
  });

  it("备份 blob 被篡改或缺失时恢复校验失败，报出哈希与文件", () => {
    const liveBlob = putLiveBlob(root, "original-bytes-123");
    seedDb([liveBlob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const sharedFile = backupBlobPath(liveBlob.sha);
    expect(fs.statSync(sharedFile).size).toBe("tampered-bytes-123".length);

    fs.writeFileSync(sharedFile, "tampered-bytes-123");
    const tampered = requestRestore(root, made.name);
    expect(tampered.ok).toBe(false);
    const tamperedReason = tampered.ok ? "" : tampered.reason;
    expect(tamperedReason).toContain(liveBlob.sha);
    expect(tamperedReason).toContain(sharedFile);
    expect(readRestoreRequest(root)).toBeNull();

    const markerOk = requestRestore(root, made.name);
    expect(markerOk.ok).toBe(false);
    fs.writeFileSync(
      path.join(backupDir(root), "restore-request.json"),
      JSON.stringify({ file: made.name }),
    );
    const failedApply = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(failedApply.status).toBe("failed");
    const failedReason = failedApply.status === "failed" ? failedApply.reason : "";
    expect(failedReason).toContain(liveBlob.sha);
    expect(readDbValues()).toEqual([liveBlob.sha]);
    expect(readRestoreRequest(root)).not.toBeNull();

    fs.rmSync(sharedFile);
    const missing = requestRestore(root, made.name);
    expect(missing.ok).toBe(false);
    const missingReason = missing.ok ? "" : missing.reason;
    expect(missingReason).toContain(liveBlob.sha);
    expect(missingReason).toContain(sharedFile);
  });

  it("轮转只删旧快照元数据 / DB / 应用数据，未被引用 blob 等显式清理释放", () => {
    const blobs: Array<{ file: string; sha: string }> = [];
    for (let i = 0; i < 5; i += 1) {
      fs.rmSync(path.join(root, "generated", "objects"), { recursive: true, force: true });
      const blob = putLiveBlob(root, `rotated-blob-${String(i)}`);
      blobs.push(blob);
      seedDb([blob.sha]);
      const result = createBackup(root, {
        databaseUrl: "file:./db.sqlite",
        now: new Date(2026, 9, 10, 12, 0, i),
        keep: 3,
      });
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
    const kept = listBackups(root);
    expect(kept).toHaveLength(3);
    const keptKeys = new Set(kept.map((entry) => snapshotKeyFromBackupName(entry.name) ?? ""));
    expect(snapshotMetaDirs()).toHaveLength(3);
    expect(new Set(snapshotMetaDirs())).toEqual(keptKeys);
    expect(appDataBackupDirs()).toHaveLength(3);
    for (const blob of blobs) {
      expect(fs.existsSync(backupBlobPath(blob.sha))).toBe(true);
    }

    const cleaned = cleanupUnreferencedBackupObjects(root);
    expect(cleaned.ok, JSON.stringify(cleaned)).toBe(true);
    if (!cleaned.ok) {
      return;
    }
    expect(cleaned.removed).toHaveLength(2);
    expect(cleaned.kept).toBe(3);
    for (let i = 0; i < blobs.length; i += 1) {
      expect(fs.existsSync(backupBlobPath(blobs[i]!.sha)), `blob ${String(i)}`).toBe(i >= 2);
    }
  });

  it("备份中途失败不留半成品快照，重跑幂等", () => {
    const oldBlob = putLiveBlob(root, "atomic-old-blob");
    seedDb([oldBlob.sha]);
    const first = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 0),
    });
    expect(first.ok).toBe(true);

    const newBlob = putLiveBlob(root, "atomic-new-blob");
    seedDb([oldBlob.sha, newBlob.sha]);
    const blockedDest = backupBlobPath(newBlob.sha);
    fs.mkdirSync(blockedDest, { recursive: true });
    const failed = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 1),
    });
    expect(failed.ok).toBe(false);
    expect(listBackups(root)).toHaveLength(1);
    expect(snapshotMetaDirs()).toHaveLength(1);
    expect(appDataBackupDirs()).toHaveLength(1);
    const leftovers = fs.readdirSync(backupDir(root)).filter((name) => name.endsWith(".partial"));
    expect(leftovers).toEqual([]);

    fs.rmSync(blockedDest, { recursive: true, force: true });
    const retry = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 1),
    });
    expect(retry.ok, JSON.stringify(retry)).toBe(true);
    if (!retry.ok) {
      return;
    }
    expect(retry.blobs).toMatchObject({ count: 2, copied: 1, skipped: 1 });
    expect(listBackups(root)).toHaveLength(2);
    expect(snapshotMetaDirs()).toHaveLength(2);
    expect(appDataBackupDirs()).toHaveLength(2);
    const manifest = manifestOf(retry.name);
    expect(manifest).not.toBeNull();
    if (manifest === null) {
      return;
    }
    expect(manifest.blobs.map((blob) => blob.sha256).sort()).toEqual(
      [oldBlob.sha, newBlob.sha].sort(),
    );
  });

  it("支持配置的共享存储根：备份缺失 blob，恢复到新机可读", () => {
    const sharedRoot = path.join(root, "shared-generated");
    process.env["COMFYAPP_GENERATED_ROOT"] = sharedRoot;
    const blob = putLiveBlobIn(sharedRoot, "custom-storage-blob");
    writeStorageMarker(sharedRoot);
    const sharedFile = path.join(sharedRoot, "objects", "sha256", blob.sha.slice(0, 2), blob.sha);
    expect(fs.existsSync(sharedFile)).toBe(true);
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.rmSync(sharedRoot, { recursive: true, force: true });
    expect(requestRestore(root, made.name).ok).toBe(true);
    /* 配置的存储根失联（挂载点没了）时恢复拒绝写入 —— 见「存储根失联」那一组。 */
    const blocked = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(blocked.status, JSON.stringify(blocked)).toBe("failed");
    expect(fs.existsSync(sharedRoot)).toBe(false);

    /* 存储根恢复（空目录 + 合法初始化标记）后，再跑一次把对象补回去。 */
    fs.mkdirSync(sharedRoot, { recursive: true });
    writeStorageMarker(sharedRoot);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    expect(fs.readFileSync(sharedFile, "utf8")).toBe("custom-storage-blob");
  });

  it("配置的存储根缺失（未挂载）时备份失败：不返回 0 个素材的成功结果，也不轮转旧备份", () => {
    /* 先把三份「完整备份」铺满保留量，再让存储根失联。 */
    for (let i = 0; i < 3; i += 1) {
      const blob = putLiveBlob(root, `filled-blob-${String(i)}`);
      seedDb([blob.sha]);
      const made = createBackup(root, {
        databaseUrl: "file:./db.sqlite",
        now: new Date(2026, 9, 10, 12, 0, i),
        keep: 3,
      });
      expect(made.ok, JSON.stringify(made)).toBe(true);
    }
    const before = listBackups(root).map((entry) => entry.name);

    /* 外置盘 / NAS 没挂载：data/storage.json 指着一个不存在的路径。 */
    process.env["COMFYAPP_GENERATED_ROOT"] = path.join(root, "not-mounted-drive", "storage");
    seedDb(["another-row"]);
    const failed = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 9, 10, 12, 0, 9),
      keep: 3,
    });
    expect(failed.ok, JSON.stringify(failed)).toBe(false);
    const reason = failed.ok ? "" : failed.reason;
    expect(reason).toContain("存储根不存在或挂载失联");
    /* 旧的完整备份一份都不能被挤掉。 */
    expect(listBackups(root).map((entry) => entry.name)).toEqual(before);
    /* 失联路径没被 mkdirSync 建出来（否则下次会对着空壳目录「成功」）。 */
    expect(fs.existsSync(path.join(root, "not-mounted-drive"))).toBe(false);
  });

  it("配置的存储根缺初始化标记 / 标记无效时备份失败，报出是哪个根", () => {
    const sharedRoot = path.join(root, "shared-generated");
    fs.mkdirSync(sharedRoot, { recursive: true });
    process.env["COMFYAPP_GENERATED_ROOT"] = sharedRoot;
    seedDb(["row"]);
    const missing = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(missing.ok, JSON.stringify(missing)).toBe(false);
    const missingReason = missing.ok ? "" : missing.reason;
    expect(missingReason).toContain("存储根未初始化");
    expect(missingReason).toContain(sharedRoot);

    fs.writeFileSync(path.join(sharedRoot, ".comfyapp-storage.json"), '{"kind":"wrong"}', "utf8");
    const invalid = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(invalid.ok, JSON.stringify(invalid)).toBe(false);
    expect(invalid.ok ? "" : invalid.reason).toContain("存储根初始化标记无效");
  });

  it("默认根真的空（还没素材入库）才是 0 个 blob 的成功，并念出「不含素材」", () => {
    seedDb(["row"]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(made.blobs).toMatchObject({ count: 0, copied: 0, skipped: 0, casIncluded: true });
    expect(made.blobs?.casDirPresent).toBe(false);
    expect(made.blobs?.casEmpty?.level).toBe("info");
    expect(made.blobs?.casEmpty?.text).toContain("CAS");
  });

  it("已配置的根可用但没有 CAS 对象目录：成功但告警（盘可能挂成空壳）", () => {
    const sharedRoot = path.join(root, "shared-generated");
    fs.mkdirSync(sharedRoot, { recursive: true });
    writeStorageMarker(sharedRoot);
    process.env["COMFYAPP_GENERATED_ROOT"] = sharedRoot;
    seedDb(["row"]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(made.blobs).toMatchObject({ count: 0, copied: 0, skipped: 0 });
    const empty = made.blobs?.casEmpty;
    expect(empty?.level).toBe("warn");
    expect(empty?.level === "warn" ? empty.text : "").toContain(sharedRoot);
  });

  it("恢复时存储根失联：拒绝写入、不创建挂载点目录、库与待恢复标记都不动", () => {
    const sharedRoot = path.join(root, "shared-generated");
    process.env["COMFYAPP_GENERATED_ROOT"] = sharedRoot;
    fs.mkdirSync(sharedRoot, { recursive: true });
    writeStorageMarker(sharedRoot);
    const blob = putLiveBlobIn(sharedRoot, "restore-guard-blob");
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    seedDb(["changed-after-backup"]);
    expect(requestRestore(root, made.name).ok).toBe(true);

    /* 盘拔了：挂载点还在（目录存在），但存储根已经认不出来（空目录无标记）。 */
    fs.rmSync(sharedRoot, { recursive: true, force: true });
    fs.mkdirSync(sharedRoot, { recursive: true });
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("failed");
    const reason = result.status === "failed" ? result.reason : "";
    expect(reason).toContain("存储根未初始化");
    /* 没有往挂载点目录里写任何东西，库也没被换掉，标记留着等下次启动。 */
    expect(fs.readdirSync(sharedRoot)).toEqual([]);
    expect(readDbValues()).toEqual(["changed-after-backup"]);
    expect(readRestoreRequest(root)).not.toBeNull();
  });

  it("恢复时配置根整个不存在：绝不创建挂载点目录", () => {
    const sharedRoot = path.join(root, "shared-generated");
    process.env["COMFYAPP_GENERATED_ROOT"] = sharedRoot;
    fs.mkdirSync(sharedRoot, { recursive: true });
    writeStorageMarker(sharedRoot);
    const blob = putLiveBlobIn(sharedRoot, "restore-missing-root-blob");
    seedDb([blob.sha]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.rmSync(sharedRoot, { recursive: true, force: true });
    expect(requestRestore(root, made.name).ok).toBe(true);

    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("failed");
    expect(fs.existsSync(sharedRoot)).toBe(false);
  });

  it("跨机恢复保留目标机的存储根配置，CAS 素材落到目标根且预检通过", () => {
    /* 备份那台机器：共享存储根 + 自己的 data/storage.json（路径在目标机上不存在） */
    const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-cas-oldmachine-"));
    try {
      const oldStorageRoot = path.join(sourceRoot, "old-machine-generated");
      fs.mkdirSync(path.join(sourceRoot, "data"), { recursive: true });
      writeStorageConfig(sourceRoot, { root: "old-machine-generated" });
      const blob = putLiveBlobIn(oldStorageRoot, "cross-machine-blob");
      /* 这台机器的共享存储根是初始化过的（备份要复核根可用，缺标记会被拒）。 */
      writeStorageMarker(oldStorageRoot);
      const sourceDb = new DatabaseSync(path.join(sourceRoot, "db.sqlite"));
      try {
        sourceDb.exec("PRAGMA journal_mode = WAL");
        sourceDb.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
        sourceDb.prepare("INSERT INTO t (v) VALUES (?)").run(blob.sha);
      } finally {
        sourceDb.close();
      }
      const savedRoot = process.env["COMFYAPP_GENERATED_ROOT"];
      delete process.env["COMFYAPP_GENERATED_ROOT"];
      process.chdir(sourceRoot);
      const made = createBackup(sourceRoot, { databaseUrl: "file:./db.sqlite" });
      if (savedRoot !== undefined) {
        process.env["COMFYAPP_GENERATED_ROOT"] = savedRoot;
      }
      expect(made.ok, JSON.stringify(made)).toBe(true);
      if (!made.ok) {
        return;
      }
      process.chdir(root);

      /* 备份那台机器的旧存储根在目标机上不存在（删掉它 = 失联） */
      fs.rmSync(oldStorageRoot, { recursive: true, force: true });

      /* 目标机：自己的存储根（带初始化标记）与自己的 storage.json */
      const targetStorageRoot = path.join(root, "target-generated");
      fs.mkdirSync(targetStorageRoot, { recursive: true });
      fs.writeFileSync(
        path.join(targetStorageRoot, ".comfyapp-storage.json"),
        JSON.stringify({ kind: "comfyapp-storage", version: 1 }),
      );
      const targetConfig = { root: "target-generated" };
      writeStorageConfig(root, targetConfig);

      /* 搬到目标机：备份件导入 → 请求恢复 */
      const imported = importBackupFromDir(root, backupDir(sourceRoot), {
        verify: verifyBackupFile,
      });
      expect(imported.ok, JSON.stringify(imported)).toBe(true);
      expect(requestRestore(root, made.name).ok).toBe(true);
      const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
      expect(result.status, JSON.stringify(result)).toBe("restored");

      /* 存储根配置仍是目标机自己的那份（没被换成 old-machine-generated） */
      expect(readStorageConfig(root).config.root).toBe(targetConfig.root);
      expect(fs.readFileSync(path.join(root, "data", "storage.json"), "utf8")).toContain(
        "target-generated",
      );

      /* CAS 素材落在目标根、按哈希可读 */
      expect(
        fs.readFileSync(
          path.join(targetStorageRoot, "objects", "sha256", blob.sha.slice(0, 2), blob.sha),
          "utf8",
        ),
      ).toBe("cross-machine-blob");
      /* 下次启动的存储根预检过（旧路径在目标机上不存在，也照样起得来） */
      expect(fs.existsSync(oldStorageRoot)).toBe(false);
      const preflight = runStoragePreflight({ appRoot: root, env: {} });
      expect(preflight.ok, preflight.ok ? "" : preflight.message).toBe(true);
    } finally {
      fs.rmSync(sourceRoot, { recursive: true, force: true });
    }
  });

  it("导入目录携带共享对象库与 manifest 后可在新机恢复", () => {
    const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-cas-source-"));
    try {
      fs.mkdirSync(path.join(sourceRoot, "data"), { recursive: true });
      fs.writeFileSync(path.join(sourceRoot, "data", "app-settings.json"), '{"theme":"imported"}');
      const blob = putLiveBlob(sourceRoot, "imported-blob-content");
      const db = new DatabaseSync(path.join(sourceRoot, "db.sqlite"));
      try {
        db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
        db.prepare("INSERT INTO t (v) VALUES (?)").run(blob.sha);
      } finally {
        db.close();
      }
      const made = createBackup(sourceRoot, { databaseUrl: "file:./db.sqlite" });
      expect(made.ok, JSON.stringify(made)).toBe(true);
      if (!made.ok) {
        return;
      }
      const key = snapshotKeyFromBackupName(made.name) ?? "";
      const imported = importBackupFromDir(root, backupDir(sourceRoot), {
        verify: verifyBackupFile,
      });
      expect(imported.ok, JSON.stringify(imported)).toBe(true);
      if (!imported.ok) {
        return;
      }
      expect(imported.imported).toContain(made.name);
      expect(imported.imported).toContain(`objects/sha256/${blob.sha.slice(0, 2)}/${blob.sha}`);
      expect(imported.imported).toContain(`snapshots/${key}/manifest.json`);
      expect(fs.existsSync(path.join(root, "data", "backups", `app-data-backup-${key}`))).toBe(
        true,
      );
      seedDb(["new-machine-before-restore"]);
      expect(requestRestore(root, made.name).ok).toBe(true);
      const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
      expect(result.status, JSON.stringify(result)).toBe("restored");
      expect(readDbValues()).toEqual([blob.sha]);
      expect(
        fs.readFileSync(
          path.join(root, "generated", "objects", "sha256", blob.sha.slice(0, 2), blob.sha),
          "utf8",
        ),
      ).toBe("imported-blob-content");
      expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe(
        '{"theme":"imported"}',
      );
    } finally {
      fs.rmSync(sourceRoot, { recursive: true, force: true });
    }
  });
});
