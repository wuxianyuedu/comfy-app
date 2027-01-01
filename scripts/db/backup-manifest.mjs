// 快照 manifest 的读写、校验、显式 CAS 清理与跨目录导入（纯 Node 宿主，`.mjs`）。
//
// 每份快照在 `<backupRoot>/snapshots/<快照键>/manifest.json` 记录快照时间、
// 数据库 / 应用数据引用、每个 blob 的 sha256 / size 与完整性摘要。恢复前逐项校验；
// 轮转只删快照元数据，未引用的 CAS 对象须由显式清理释放。
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  BACKUP_CAS_ALGORITHM,
  BACKUP_MANIFEST_FILE,
  BACKUP_OBJECTS_SUBDIR,
  BACKUP_SNAPSHOTS_SUBDIR,
  backupBaseDir,
  backupManifestPath,
  backupObjectsDir,
  backupSnapshotDir,
  copyFileAtomicSync,
  listCasObjects,
  messageOf,
  sha256FileSync,
  verifyBackupCasObject,
} from "./backup-cas.mjs";
import {
  appDataOf,
  appDataSectionOf,
  validateAppDataEntries,
  verifyManifestAppData,
} from "./app-data-entries.mjs";

const HASH_RE = /^[0-9a-f]{64}$/;
const APP_DATA_KEY_RE = /^app-data-backup-(?<key>\d{8}-\d{6}(?:-\d+)?)$/;
/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
 * @typedef {{ version:number, createdAt:string, database:{file:string,size:number,tables:number},
 *   appData:{dir:string,files:number,bytes:number,
 *            entries:{name:string,bytes:number,sha256:string}[]|null}|null, blobs:{sha256:string,size:number}[],
 *   integrity:{algorithm:string,blobCount:number,totalBytes:number} }} BackupManifest
 */
/** 对文件执行 fsync。 @param {string} file @returns {void} */
function fsyncFileSync(file) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
/** 构造快照 manifest 对象。
 *  @param {{dbName:string, dbSize:number, dbTables:number, appData:{name:string,files:number,bytes:number,entries:{name:string,bytes:number,sha256:string}[]}|null, blobs:{sha256:string,size:number}[], now:Date}} input
 *  @returns {BackupManifest} */
export function buildBackupManifest(input) {
  const blobs = input.blobs.map((blob) => ({ sha256: blob.sha256, size: blob.size }));
  return {
    version: 1,
    createdAt: input.now.toISOString(),
    database: { file: input.dbName, size: input.dbSize, tables: input.dbTables },
    appData: appDataOf(input.appData),
    blobs,
    integrity: {
      algorithm: "sha256",
      blobCount: blobs.length,
      totalBytes: blobs.reduce((sum, blob) => sum + blob.size, 0),
    },
  };
}
/** 校验 database 段。 @param {unknown} value @param {string} dbName @returns {{ok:true,value:{file:string,size:number,tables:number}} | {ok:false,reason:string}} */
function validateDatabaseSection(value, dbName) {
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest.database 缺失" };
  }
  const database = value;
  if (database["file"] !== dbName) {
    return {
      ok: false,
      reason: `manifest.database.file 与恢复目标不一致：${String(database["file"])}`,
    };
  }
  // oxfmt-ignore
  if (typeof database["size"] !== "number" || !Number.isFinite(database["size"]) || database["size"] < 0) {
    return { ok: false, reason: "manifest.database.size 不合法" };
  }
  if (!Number.isInteger(database["tables"]) || Number(database["tables"]) < 0) {
    return { ok: false, reason: "manifest.database.tables 不合法" };
  }
  return {
    ok: true,
    value: { file: dbName, size: database["size"], tables: Number(database["tables"]) },
  };
}
/** 校验 appData 段（含逐文件清单，形状不对即拒）。 @param {unknown} value
 *  @returns {{ok:true,value:{dir:string,files:number,bytes:number,
 *   entries:{name:string,bytes:number,sha256:string}[]|null}|null} | {ok:false,reason:string}} */
function validateAppDataSection(value) {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest.appData 不合法" };
  }
  const appData = value;
  if (typeof appData["dir"] !== "string" || !APP_DATA_KEY_RE.test(appData["dir"])) {
    return { ok: false, reason: `manifest.appData.dir 不合法：${String(appData["dir"])}` };
  }
  const entries = validateAppDataEntries(appData["entries"]);
  if (!entries.ok) {
    return { ok: false, reason: entries.reason };
  }
  return { ok: true, value: appDataSectionOf(appData, entries.value) };
}
/** 校验单个 blob 项。 @param {unknown} value @returns {{ok:true,value:{sha256:string,size:number}} | {ok:false,reason:string}} */
function validateBlobItem(value) {
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest.blobs 含非对象条目" };
  }
  const blob = value;
  if (typeof blob["sha256"] !== "string" || !HASH_RE.test(blob["sha256"])) {
    return { ok: false, reason: `manifest.blobs 含非法哈希：${String(blob["sha256"])}` };
  }
  if (!Number.isInteger(blob["size"]) || Number(blob["size"]) < 0) {
    return { ok: false, reason: `manifest.blobs 含非法大小：${blob["sha256"]}` };
  }
  return { ok: true, value: { sha256: blob["sha256"], size: Number(blob["size"]) } };
}
/** 校验 blobs 段（去重）。 @param {unknown} value @returns {{ok:true,value:{sha256:string,size:number}[]} | {ok:false,reason:string}} */
function validateBlobsSection(value) {
  if (!Array.isArray(value)) {
    return { ok: false, reason: "manifest.blobs 不是数组" };
  }
  const seen = new Set();
  const blobs = [];
  for (const item of value) {
    const checked = validateBlobItem(item);
    if (!checked.ok) {
      return checked;
    }
    if (seen.has(checked.value.sha256)) {
      return { ok: false, reason: `manifest.blobs 含重复哈希：${checked.value.sha256}` };
    }
    seen.add(checked.value.sha256);
    blobs.push(checked.value);
  }
  return { ok: true, value: blobs };
}
/** 校验完整性摘要与 blobs 一致。 @param {unknown} value @param {{sha256:string,size:number}[]} blobs
 *  @returns {{ok:true,value:{algorithm:string,blobCount:number,totalBytes:number}} | {ok:false,reason:string}} */
function validateIntegritySection(value, blobs) {
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest.integrity 缺失" };
  }
  const integrity = value;
  const totalBytes = blobs.reduce((sum, blob) => sum + blob.size, 0);
  if (integrity["algorithm"] !== "sha256") {
    return {
      ok: false,
      reason: `manifest.integrity.algorithm 不受支持：${String(integrity["algorithm"])}`,
    };
  }
  // oxfmt-ignore
  if (!Number.isInteger(integrity["blobCount"]) || Number(integrity["blobCount"]) !== blobs.length) {
    return { ok: false, reason: "manifest.integrity.blobCount 与 blobs 数量不符" };
  }
  // oxfmt-ignore
  if (!Number.isInteger(integrity["totalBytes"]) || Number(integrity["totalBytes"]) !== totalBytes) {
    return { ok: false, reason: "manifest.integrity.totalBytes 与 blobs 总大小不符" };
  }
  return { ok: true, value: { algorithm: "sha256", blobCount: blobs.length, totalBytes } };
}
/** 校验 manifest 形状（不访问 blob 文件）。 @param {unknown} value @param {string} dbName @returns {{ok:true,manifest:BackupManifest} | {ok:false,reason:string}} */
function validateManifestShape(value, dbName) {
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest 不是 JSON 对象" };
  }
  const record = value;
  if (record["version"] !== 1) {
    return { ok: false, reason: `manifest 版本不受支持：${String(record["version"])}` };
  }
  if (typeof record["createdAt"] !== "string" || Number.isNaN(Date.parse(record["createdAt"]))) {
    return { ok: false, reason: "manifest.createdAt 不是合法时间" };
  }
  const database = validateDatabaseSection(record["database"], dbName);
  if (!database.ok) {
    return database;
  }
  const appData = validateAppDataSection(record["appData"]);
  if (!appData.ok) {
    return appData;
  }
  const blobs = validateBlobsSection(record["blobs"]);
  if (!blobs.ok) {
    return blobs;
  }
  const integrity = validateIntegritySection(record["integrity"], blobs.value);
  if (!integrity.ok) {
    return integrity;
  }
  return {
    ok: true,
    manifest: {
      version: 1,
      createdAt: record["createdAt"],
      database: database.value,
      appData: appData.value,
      blobs: blobs.value,
      integrity: integrity.value,
    },
  };
}
/**
 * 读取并校验一份快照的 manifest（可允许旧备份没有 manifest）。
 * @param {string} root
 * @param {string} dbName
 * @param {{allowMissing?: boolean}} [options]
 * @returns {{ok:true,manifest:BackupManifest|null} | {ok:false,reason:string}}
 */
export function readBackupManifest(root, dbName, options = {}) {
  const file = backupManifestPath(root, dbName);
  if (file === null) {
    return { ok: false, reason: `不是一份可识别的数据库备份名：${dbName}` };
  }
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      if (options.allowMissing === false) {
        return { ok: false, reason: `缺少快照清单 ${file}` };
      }
      return { ok: true, manifest: null };
    }
    return { ok: false, reason: `读取快照清单失败（${file}）：${messageOf(error)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, reason: `快照清单不是合法 JSON（${file}）：${messageOf(error)}` };
  }
  const shape = validateManifestShape(parsed, dbName);
  if (!shape.ok) {
    return { ok: false, reason: `快照清单格式无效（${file}）：${shape.reason}` };
  }
  return { ok: true, manifest: shape.manifest };
}
/**
 * 校验 manifest 并校验备份库里每一样实物：每个 blob 的存在 / 大小 / 哈希，以及
 * `manifest.appData.dir` 那个目录的逐文件清单（名字 / 字节 / sha256）—— 应用数据那半
 * 以前只判「目录在不在」，空目录 / 缺文件 / 同大小改过内容都照样放行。
 *
 * @param {string} root @param {string} dbName @param {{allowMissing?:boolean}} [options]
 * @returns {{ok:true,manifest:BackupManifest|null,blobs:{sha256:string,size:number}[]} | {ok:false,reason:string}} */
export function validateBackupManifest(root, dbName, options = {}) {
  const read = readBackupManifest(root, dbName, options);
  if (!read.ok) {
    return read;
  }
  if (read.manifest === null) {
    return { ok: true, manifest: null, blobs: [] };
  }
  for (const blob of read.manifest.blobs) {
    const check = verifyBackupCasObject(root, blob);
    if (!check.ok) {
      return check;
    }
  }
  const appData = verifyManifestAppData(root, read.manifest.appData);
  if (!appData.ok) {
    return appData;
  }
  return { ok: true, manifest: read.manifest, blobs: read.manifest.blobs };
}
/** 把 manifest 写进临时快照目录（不创建最终快照目录）。 @param {string} root @param {string} key @param {unknown} manifest @returns {{ok:true,tempDir:string} | {ok:false,reason:string}} */
export function stageBackupManifest(root, key, manifest) {
  const backupBase = backupBaseDir(root);
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  const tempDir = path.join(backupBase, `.snapshot-${key}.${suffix}.partial`);
  try {
    fs.mkdirSync(tempDir, { recursive: true });
    const file = path.join(tempDir, BACKUP_MANIFEST_FILE);
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    fsyncFileSync(file);
    return { ok: true, tempDir };
  } catch (error) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* catch-ignore: 临时目录清理失败不覆盖原错误 */
    }
    return { ok: false, reason: `写快照清单失败：${messageOf(error)}` };
  }
}
/** 把临时 manifest 目录原子切换为最终快照元数据目录。 @param {string} root @param {string} key @param {string} tempDir @returns {{ok:true,dir:string} | {ok:false,reason:string}} */
export function commitStagedBackupManifest(root, key, tempDir) {
  const target = backupSnapshotDir(root, key);
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      return { ok: false, reason: `快照元数据已存在：${target}` };
    }
    fs.renameSync(tempDir, target);
    return { ok: true, dir: target };
  } catch (error) {
    return { ok: false, reason: `发布快照清单失败：${messageOf(error)}` };
  }
}
/** 丢弃临时 manifest 目录。 @param {string} tempDir @returns {void} */
export function discardStagedBackupManifest(tempDir) {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* catch-ignore: 临时目录清理失败不覆盖原错误 */
  }
}
/** 读取一份快照清单并把引用哈希收进集合。 @param {string} snapshotsDir @param {string} key @param {Set<string>} referenced @returns {{ok:false,reason:string}|null} */
function collectManifestReferences(snapshotsDir, key, referenced) {
  const manifestFile = path.join(snapshotsDir, key, BACKUP_MANIFEST_FILE);
  let raw;
  try {
    raw = fs.readFileSync(manifestFile, "utf8");
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, reason: `快照清单损坏（${manifestFile}）：${messageOf(error)}，拒绝清理` };
  }
  const shape = validateManifestShape(parsed, `db-backup-${key}.sqlite`);
  if (!shape.ok) {
    return { ok: false, reason: `快照清单无效（${manifestFile}）：${shape.reason}，拒绝清理` };
  }
  for (const blob of shape.manifest.blobs) {
    referenced.add(blob.sha256);
  }
  return null;
}
/** 删除未被引用的对象。 @param {string} root @param {Set<string>} referenced @returns {{ok:true,removed:string[],kept:number} | {ok:false,reason:string}} */
function removeUnreferencedObjects(root, referenced) {
  const objectsRoot = backupObjectsDir(root);
  const removed = [];
  let kept = 0;
  for (const object of listCasObjects(objectsRoot)) {
    if (referenced.has(object.sha256)) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(object.file, { force: true });
      removed.push(
        `${BACKUP_OBJECTS_SUBDIR}/${BACKUP_CAS_ALGORITHM}/${object.prefix}/${object.sha256}`,
      );
    } catch (error) {
      return {
        ok: false,
        reason: `清理未引用 CAS 对象失败（${object.file}）：${messageOf(error)}`,
      };
    }
  }
  return { ok: true, removed, kept };
}
/** 显式清理备份库中未被任何快照 manifest 引用的 CAS 对象。 @param {string} root @returns {{ok:true,removed:string[],kept:number} | {ok:false,reason:string}} */
export function cleanupUnreferencedBackupObjects(root) {
  const snapshotsDir = path.join(backupBaseDir(root), BACKUP_SNAPSHOTS_SUBDIR);
  const referenced = new Set();
  if (fs.existsSync(snapshotsDir)) {
    for (const entry of fs.readdirSync(snapshotsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const problem = collectManifestReferences(snapshotsDir, entry.name, referenced);
      if (problem !== null) {
        return problem;
      }
    }
  }
  return removeUnreferencedObjects(root, referenced);
}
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
      skipped.push(`${relative}（备份库已有同名）`);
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
      JSON.parse(fs.readFileSync(manifestFile, "utf8"));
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
