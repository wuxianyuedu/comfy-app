/**
 * 恢复链上**本机应用数据**那半的判据：换库前逐文件清单校验、换库后恢复失败不冒充成功。
 *
 * 与 `db-backup-cas.test.ts`（CAS 素材那半）分文件：那边已贴到 R5 行数棘轮上限，
 * 这一族判的是应用数据的清单校验与失败档读数，与 CAS 增量无关。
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
  createBackup,
  readRestoreReport,
  readRestoreRequest,
  requestRestore,
} from "../scripts/db/db-backup-core.mjs";
import { snapshotKeyFromBackupName } from "../scripts/db/backup-cas.mjs";

let root: string;

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** 往「当前存储根」的 generated/objects/sha256/ 放一个真素材文件。 */
function putLiveBlob(content: string): { file: string; sha: string; size: number } {
  const sha = sha256(content);
  const file = path.join(root, "generated", "objects", "sha256", sha.slice(0, 2), sha);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return { file, sha, size: Buffer.byteLength(content) };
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

/** 失败结果 → 原因文本（成功时给空串；断言永远无条件跑）。 */
function reasonOf(result: { ok: boolean; reason?: string }): string {
  return result.ok ? "" : (result.reason ?? "");
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-appdata-"));
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("恢复换库前后的应用数据校验", () => {
  it("成功时给出真实的应用数据文件数（不恒为 0），并落一份可读的恢复读数", () => {
    const blob = putLiveBlob("app-data-count-blob");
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
    const blob = putLiveBlob("empty-appdata-blob");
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
      const blob = putLiveBlob(`appdata-${mode}-blob`);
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
    const blob = putLiveBlob("partial-blob");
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
});
