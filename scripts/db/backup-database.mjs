// 数据库备份快照的完整性校验、清单实物比对与跨目录导入（纯 Node 宿主，`.mjs`）。
//
// 为什么单独一份：`verifyBackupFile` 既要给 `createBackup` 验 VACUUM 产物，又要给
// 恢复链验待恢复的那份；清单的 `database` 段也要拿它的实测结果（大小 / 表数 / sha256）
// 与实物逐项比对。放在这里让 `backup-manifest.mjs` 与 `restore-pipeline.mjs` 共用同一份，
// 同时守住两边各自的 `max-lines` 400 行预算。
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  BACKUP_CAS_ALGORITHM,
  BACKUP_MANIFEST_FILE,
  BACKUP_OBJECTS_SUBDIR,
  BACKUP_SNAPSHOTS_SUBDIR,
  backupBaseDir,
  backupObjectsDir,
  backupSnapshotDir,
  copyFileAtomicSync,
  listCasObjects,
  messageOf,
  sha256FileSync,
} from "./backup-cas.mjs";

/**
 * 验一份备份文件：只读打开 + `integrity_check` + 数表数 + 文件 sha256。
 *
 * `integrity_check` 正常时回一行 `ok`；有损坏时回一行问题描述。**0 张表的「备份」
 * 是空壳**，不是快照（`VACUUM INTO` 不会产出这种件）。
 *
 * @param {string} file
 * @returns {{ ok: true, size: number, tables: number, sha256: string } | { ok: false, reason: string }}
 */
export function verifyBackupFile(file) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch (error) {
    return { ok: false, reason: `读不到文件（${messageOf(error)}）` };
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true, open: true });
  } catch (error) {
    return { ok: false, reason: `打不开（${messageOf(error)}）` };
  }
  try {
    const row = db.prepare("PRAGMA integrity_check").get();
    const verdict = String(row?.["integrity_check"] ?? "");
    if (verdict !== "ok") {
      return { ok: false, reason: `integrity_check 回「${verdict}」` };
    }
    const count = db
      .prepare(
        "SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .get();
    const tables = Number(count?.["c"] ?? 0);
    if (tables === 0) {
      return { ok: false, reason: "产物里一张表都没有（空壳，不是快照）" };
    }
    let sha256;
    try {
      sha256 = sha256FileSync(file);
    } catch (error) {
      return { ok: false, reason: `读取文件哈希失败（${messageOf(error)}）` };
    }
    return { ok: true, size, tables, sha256 };
  } catch (error) {
    return { ok: false, reason: `查询失败（${messageOf(error)}）` };
  } finally {
    db.close();
  }
}

/**
 * 把清单的 `database` 段与备份库里的数据库文件实物逐项比对（大小 / 表数 / sha256）。
 * 调用方已经做过 `verifyBackupFile` 时把实测结果传进来；直接调用本函数时按文件
 * 实际大小与哈希兜底（表数只有传了实测结果才比）。
 * @param {string} root
 * @param {string} dbName
 * @param {{file:string,size:number,tables:number,sha256:string|null}} expected
 * @param {{size:number,tables:number,sha256:string} | undefined} actual
 * @returns {{ok:true} | {ok:false,reason:string}}
 */
export function verifyDatabaseAgainstManifest(root, dbName, expected, actual) {
  const file = path.join(backupBaseDir(root), dbName);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return { ok: false, reason: `快照数据库文件不存在（${file}）：${messageOf(error)}` };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: `快照数据库不是文件：${file}` };
  }
  const size = actual === undefined ? stat.size : actual.size;
  if (size !== expected.size) {
    return {
      ok: false,
      reason: `快照数据库大小与清单不符（${dbName}）：清单 ${String(expected.size)}，实际 ${String(size)}`,
    };
  }
  if (actual !== undefined && actual.tables !== expected.tables) {
    return {
      ok: false,
      reason: `快照数据库表数与清单不符（${dbName}）：清单 ${String(expected.tables)}，实际 ${String(actual.tables)}`,
    };
  }
  if (expected.sha256 === null) {
    return { ok: true };
  }
  let sha256 = actual === undefined ? "" : actual.sha256;
  if (actual === undefined) {
    try {
      sha256 = sha256FileSync(file);
    } catch (error) {
      return { ok: false, reason: `读取快照数据库哈希失败（${file}）：${messageOf(error)}` };
    }
  }
  if (sha256 !== expected.sha256) {
    return {
      ok: false,
      reason: `快照数据库内容哈希与清单不符（${dbName}）：清单 ${expected.sha256}，实际 ${sha256}`,
    };
  }
  return { ok: true };
}
// 从用户指定目录导入共享对象库与快照清单（纯 Node 宿主，`.mjs`）。
//
/** 导入共享对象库。 @param {string} root @param {string} fromDir @param {string[]} imported @param {string[]} skipped */
function importObjectsFromDir(root, fromDir, imported, skipped) {
  const sourceObjects = path.join(fromDir, BACKUP_OBJECTS_SUBDIR, BACKUP_CAS_ALGORITHM);
  for (const object of listCasObjects(sourceObjects)) {
    const relative = `${BACKUP_OBJECTS_SUBDIR}/${BACKUP_CAS_ALGORITHM}/${object.prefix}/${object.sha256}`;
    let actual;
    try {
      actual = sha256FileSync(object.file);
    } catch (error) {
      skipped.push(`${relative}（读取失败：${messageOf(error)}）`);
      continue;
    }
    if (actual !== object.sha256) {
      skipped.push(`${relative}（哈希不符：实际 ${actual}）`);
      continue;
    }
    const dest = path.join(backupObjectsDir(root), object.prefix, object.sha256);
    if (fs.existsSync(dest)) {
      try {
        const existing = sha256FileSync(dest);
        if (existing === object.sha256) {
          skipped.push(`${relative}（备份库已有同名且哈希一致）`);
        } else {
          skipped.push(`${relative}（已存在但哈希冲突：实际 ${existing}）`);
        }
      } catch (error) {
        skipped.push(`${relative}（已存在但无法校验：${messageOf(error)}）`);
      }
      continue;
    }
    try {
      copyFileAtomicSync(object.file, dest);
      imported.push(relative);
    } catch (error) {
      skipped.push(`${relative}（复制失败：${messageOf(error)}）`);
    }
  }
}

/** 导入快照清单目录。 @param {string} root @param {string} fromDir @param {string[]} imported @param {string[]} skipped */
function importManifestsFromDir(root, fromDir, imported, skipped) {
  const sourceSnapshots = path.join(fromDir, BACKUP_SNAPSHOTS_SUBDIR);
  if (!fs.existsSync(sourceSnapshots)) {
    return;
  }
  for (const entry of fs.readdirSync(sourceSnapshots, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifestFile = path.join(sourceSnapshots, entry.name, BACKUP_MANIFEST_FILE);
    if (!fs.existsSync(manifestFile)) {
      continue;
    }
    const relative = `${BACKUP_SNAPSHOTS_SUBDIR}/${entry.name}/${BACKUP_MANIFEST_FILE}`;
    const target = path.join(backupSnapshotDir(root, entry.name), BACKUP_MANIFEST_FILE);
    if (fs.existsSync(target)) {
      skipped.push(`${relative}（备份库已有同名）`);
      continue;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        skipped.push(`${relative}（清单不合法：不是 JSON 对象）`);
        continue;
      }
      if (raw.version !== 1 || typeof raw.createdAt !== "string") {
        skipped.push(`${relative}（清单不合法：缺少 version/createdAt）`);
        continue;
      }
      const db = /** @type {{database?: unknown}} */ (raw).database;
      if (
        !db ||
        typeof db !== "object" ||
        typeof (/** @type {{file?: unknown}} */ (db).file) !== "string"
      ) {
        skipped.push(`${relative}（清单不合法：database.file 缺失或无效）`);
        continue;
      }
    } catch (error) {
      skipped.push(`${relative}（不是合法 JSON：${messageOf(error)}）`);
      continue;
    }
    try {
      copyFileAtomicSync(manifestFile, target);
      imported.push(relative);
    } catch (error) {
      skipped.push(`${relative}（复制失败：${messageOf(error)}）`);
    }
  }
}

/** 从导入目录复制缺失 CAS 对象与快照清单到本机备份目标。 @param {string} root @param {string} fromDir @returns {{imported:string[],skipped:string[]}} */
export function importBackupCasFromDir(root, fromDir) {
  const imported = /** @type {string[]} */ ([]);
  const skipped = /** @type {string[]} */ ([]);
  importObjectsFromDir(root, fromDir, imported, skipped);
  importManifestsFromDir(root, fromDir, imported, skipped);
  return { imported, skipped };
}
