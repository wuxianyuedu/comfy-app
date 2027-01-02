/**
 * `generated/` 下非 CAS 产物（任务产物 / 成片 / 素材）的备份与恢复判据。
 * 覆盖：清单记「相对路径 → sha256 + size」、同内容只存一份、删掉原目录后恢复能把文件写回、
 * 库里引用的产物缺了要数出来并上报（不是当作恢复成功）、旧快照（无产物段）照旧可校验、
 * 显式清理不会删掉只被产物清单引用的对象。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

import {
  auditReferencedArtifacts,
  backupArtifactFiles,
  resolveArtifactDiskPath,
  runArtifactsCheck,
} from "../scripts/db/backup-artifacts.mjs";
import { backupObjectsDir, snapshotKeyFromBackupName } from "../scripts/db/backup-cas.mjs";
import { readBackupManifest, validateBackupManifest } from "../scripts/db/backup-manifest.mjs";
import {
  applyPendingRestore,
  cleanupUnreferencedBackupObjects,
  createBackup,
  readRestoreReport,
  requestRestore,
  restoreNotice,
} from "../scripts/db/db-backup-core.mjs";
import { readArtifactsCheckReport } from "../scripts/db/db-backup-core-parts.mjs";

let root: string;
let realCwd: string;
let savedGeneratedRoot: string | undefined;

/** 把清单里的一段（JSON 对象）收成可改写的形状；不是对象就直接抛。 */
function asNumberBag(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${what} 不是对象`);
  }
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    copy[key] = entry;
  }
  return copy;
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** 任务产物布局：`generated/<mediaType>/<modelName>/<modeCode>/<taskId>/<file>`。 */
function putArtifact(
  relative: string,
  content: string,
): { file: string; sha: string; url: string } {
  const file = path.join(root, "generated", ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return { file, sha: sha256(content), url: `/api/generated/${relative}` };
}

function seedDb(values: Array<string>): void {
  const db = new DatabaseSync(path.join(root, "db.sqlite"));
  try {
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

describe("非 CAS 产物的备份 / 恢复", () => {
  beforeEach(() => {
    realCwd = process.cwd();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-artifacts-"));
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

  it("删掉产物目录再恢复，任务产物能写回来（清单记路径 + 哈希 + 大小）", () => {
    const artifact = putArtifact("image/flux/dev/task-1/img_0.png", "task-artifact-bytes");
    seedDb([artifact.url]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(made.artifacts).toEqual({ count: 1, copied: 1, skipped: 0 });

    const read = readBackupManifest(root, made.name);
    expect(read.ok, JSON.stringify(read)).toBe(true);
    if (!read.ok || read.manifest === null) {
      return;
    }
    expect(read.manifest.artifacts).toEqual([
      {
        path: "image/flux/dev/task-1/img_0.png",
        sha256: artifact.sha,
        size: artifact.sha.length > 0 ? "task-artifact-bytes".length : 0,
      },
    ]);
    expect(read.manifest.integrity.artifactCount).toBe(1);
    expect(read.manifest.integrity.artifactBytes).toBe("task-artifact-bytes".length);
    /* 产物 blob 落在共享对象库里（与 CAS 同一处）。 */
    expect(
      fs.existsSync(path.join(backupObjectsDir(root), artifact.sha.slice(0, 2), artifact.sha)),
    ).toBe(true);

    fs.rmSync(path.join(root, "generated"), { recursive: true, force: true });
    seedDb(["after-delete"]);
    expect(requestRestore(root, made.name).ok).toBe(true);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    expect(fs.readFileSync(artifact.file, "utf8")).toBe("task-artifact-bytes");
    expect(readDbValues()).toEqual([artifact.url]);
    expect(result.status).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    expect(result.artifactsRestored).toBe(1);
    expect(result.missingArtifacts).toEqual([]);
  });

  it("同内容的多个产物只存一份 blob；第二次备份不再复制", () => {
    const first = putArtifact("image/flux/dev/task-1/img_0.png", "same-bytes");
    const second = putArtifact("image/flux/dev/task-2/img_0.png", "same-bytes");
    seedDb([first.url, second.url]);
    const once = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 10, 1, 10, 0, 0),
    });
    expect(once.ok).toBe(true);
    if (!once.ok) {
      return;
    }
    expect(once.artifacts).toEqual({ count: 2, copied: 1, skipped: 1 });

    const twice = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 10, 1, 10, 0, 1),
    });
    expect(twice.ok).toBe(true);
    if (!twice.ok) {
      return;
    }
    expect(twice.artifacts).toEqual({ count: 2, copied: 0, skipped: 2 });
  });

  it("产物对象同尺寸损坏时，再次备份用源文件原子修复", () => {
    const artifact = putArtifact("image/flux/dev/task-1/img_0.png", "artifact-repair-source");
    seedDb([artifact.url]);
    const first = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(first.ok).toBe(true);
    const blob = path.join(backupObjectsDir(root), artifact.sha.slice(0, 2), artifact.sha);
    const tampered = `${"Y".repeat("artifact-repair-source".length - 1)}!`;
    fs.writeFileSync(blob, tampered);
    expect(fs.statSync(blob).size).toBe("artifact-repair-source".length);

    const repaired = createBackup(root, {
      databaseUrl: "file:./db.sqlite",
      now: new Date(2026, 10, 1, 10, 0, 2),
    });
    expect(repaired.ok, JSON.stringify(repaired)).toBe(true);
    if (!repaired.ok) {
      return;
    }
    expect(repaired.artifacts).toMatchObject({ copied: 1, skipped: 0 });
    expect(fs.readFileSync(blob, "utf8")).toBe("artifact-repair-source");
  });

  it("备份后被改写的产物由恢复覆盖回清单记录的字节", () => {
    const kept = putArtifact("image/flux/dev/task-1/img_0.png", "kept-bytes");
    const film = putArtifact("films/task-2/final.mp4", "film-bytes");
    seedDb([kept.url, film.url]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.writeFileSync(film.file, "overwritten-after-backup");
    expect(requestRestore(root, made.name).ok).toBe(true);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    expect(fs.readFileSync(film.file, "utf8")).toBe("film-bytes");
    expect(result.missingArtifacts).toEqual([]);
    expect(result.artifactsNote ?? "").toBe("");
  });

  it("库里引用的产物没进备份 / 盘上也没有时被数出来并讲清", () => {
    const kept = putArtifact("image/flux/dev/task-1/img_0.png", "kept-bytes");
    seedDb([kept.url]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    /* 备份之后库里又多了一条指向从未入册产物的引用（旧快照 / 用户清过产物目录都是这一形）。 */
    seedDb([kept.url, "/api/generated/image/flux/dev/task-9/img_0.png"]);
    const audit = auditReferencedArtifacts(root, path.join(root, "db.sqlite"));
    expect(audit.ok, JSON.stringify(audit)).toBe(true);
    if (!audit.ok) {
      return;
    }
    expect(audit.total).toBe(2);
    expect(audit.missing).toEqual(["/api/generated/image/flux/dev/task-9/img_0.png"]);

    expect(requestRestore(root, made.name).ok).toBe(true);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    /* 恢复后的库是备份那一刻的库（只有 kept.url），所以旧库里的那条悬空引用不再算缺失。 */
    expect(result.missingArtifacts).toEqual([]);
  });

  it("旧快照（无产物段）仍能校验通过并按原样恢复库", () => {
    const artifact = putArtifact("materials/_shared/ref/a.png", "material-bytes");
    seedDb([artifact.url]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const key = snapshotKeyFromBackupName(made.name) ?? "";
    const manifestFile = path.join(root, "data", "backups", "snapshots", key, "manifest.json");
    const parsed = asNumberBag(JSON.parse(fs.readFileSync(manifestFile, "utf8")), "manifest");
    delete parsed["artifacts"];
    const integrity = asNumberBag(parsed["integrity"], "manifest.integrity");
    delete integrity["artifactCount"];
    delete integrity["artifactBytes"];
    parsed["integrity"] = integrity;
    fs.writeFileSync(manifestFile, `${JSON.stringify(parsed, null, 2)}\n`);

    const checked = validateBackupManifest(root, made.name, { allowMissing: true });
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    if (!checked.ok || checked.manifest === null) {
      return;
    }
    expect(checked.manifest.artifacts).toEqual([]);
    expect(requestRestore(root, made.name).ok).toBe(true);
    const result = applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.status, JSON.stringify(result)).toBe("restored");
  });

  it("显式清理未引用对象时不删只被产物清单引用的 blob", () => {
    const artifact = putArtifact("image/flux/dev/task-1/img_0.png", "artifact-only-blob");
    seedDb([]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const blob = path.join(backupObjectsDir(root), artifact.sha.slice(0, 2), artifact.sha);
    expect(fs.existsSync(blob)).toBe(true);
    const cleaned = cleanupUnreferencedBackupObjects(root);
    expect(cleaned.ok, JSON.stringify(cleaned)).toBe(true);
    if (!cleaned.ok) {
      return;
    }
    expect(fs.existsSync(blob)).toBe(true);
    expect(cleaned.kept).toBe(1);
  });

  it("清单里的产物路径不合法（穿越 / 反斜杠）一律拒绝", () => {
    expect(resolveArtifactDiskPath(root, "../evil.png")).toBeNull();
    expect(resolveArtifactDiskPath(root, String.raw`image\evil.png`)).toBeNull();
    expect(resolveArtifactDiskPath(root, "")).toBeNull();
    expect(resolveArtifactDiskPath(root, "image/flux/dev/t1/img_0.png")).toBe(
      path.join(root, "image", "flux", "dev", "t1", "img_0.png"),
    );
  });

  it("恢复后库里引用的产物有缺时，启动提示升到 warn 并念出缺多少", () => {
    const notice = restoreNotice({
      status: "restored",
      from: "db-backup-20261101-000000.sqlite",
      safetyBackup: null,
      artifactsNote: "库里引用的产物有 2 个在盘上缺失",
      missingArtifacts: ["/api/generated/a.png", "/api/generated/b.png"],
    });
    expect(notice?.level).toBe("warn");
    expect(notice?.lines.join("")).toContain("2 个在盘上缺失");
    const clean = restoreNotice({
      status: "restored",
      from: "db-backup-20261101-000000.sqlite",
      safetyBackup: null,
      missingArtifacts: [],
    });
    expect(clean?.level).toBe("info");
  });

  it("恢复结论落盘成设置页读数（含缺失产物数量），空转启动不写", () => {
    const artifact = putArtifact("image/flux/dev/task-1/img_0.png", "report-bytes");
    seedDb([artifact.url]);
    const made = createBackup(root, { databaseUrl: "file:./db.sqlite" });
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(readRestoreReport(root)).toBeNull();
    expect(requestRestore(root, made.name).ok).toBe(true);
    expect(applyPendingRestore(root, { databaseUrl: "file:./db.sqlite" }).status).toBe("restored");
    const report = readRestoreReport(root);
    expect(report).not.toBeNull();
    if (report === null) {
      return;
    }
    expect(report.status).toBe("restored");
    expect(report.from).toBe(made.name);
    expect(report.missingArtifacts).toEqual([]);
    expect(report.artifactsRestored).toBeGreaterThanOrEqual(0);
  });

  it("存储根不存在时不报错（空白机器上做备份也成立）", () => {
    fs.rmSync(path.join(root, "generated"), { recursive: true, force: true });
    const backed = backupArtifactFiles(root);
    expect(backed.ok, JSON.stringify(backed)).toBe(true);
    if (!backed.ok) {
      return;
    }
    expect(backed.artifacts).toEqual([]);
  });

  it("主动体检：引用 N 个产物、删掉其中一个，报 1 个缺失并点名路径", () => {
    const a = putArtifact("image/flux/dev/task-1/img_0.png", "keep-me");
    const b = putArtifact("image/flux/dev/task-2/img_0.png", "delete-me");
    seedDb([a.url, b.url]);
    fs.rmSync(b.file, { force: true });

    const result = runArtifactsCheck(root, { databaseUrl: "file:./db.sqlite" });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe("missing");
    expect(result.total).toBe(2);
    expect(result.missing).toEqual([b.url]);

    const report = readArtifactsCheckReport(root);
    expect(report).not.toBeNull();
    expect(report?.status).toBe("missing");
    expect(report?.missingCount).toBe(1);
    expect(report?.missing).toEqual([b.url]);
  });
});
