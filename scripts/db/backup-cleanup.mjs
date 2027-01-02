// 备份库「显式清理未引用对象」的实现（纯 Node 宿主，`.mjs`）。
//
// 与 `backup-manifest.mjs` 的分工：那一份管清单的读写与校验，这一份只管
// 「按全部快照清单算引用面，删掉没人引用的对象」。拆开是因为前者的行数顶到了
// lint 的 `max-lines` 上限（400）—— 两边职责本来就不同（读写 vs 回收）。
import fs from "node:fs";
import path from "node:path";

import {
  BACKUP_OBJECTS_SUBDIR,
  BACKUP_CAS_ALGORITHM,
  BACKUP_MANIFEST_FILE,
  BACKUP_SNAPSHOTS_SUBDIR,
  backupBaseDir,
  backupObjectsDir,
  listCasObjects,
  messageOf,
} from "./backup-cas.mjs";
import { validateManifestShape } from "./backup-manifest.mjs";

/** 读取一份快照清单并把引用哈希收进集合。 @param {string} snapshotsDir @param {string} key @param {Set<string>} referenced @returns {{ok:false,reason:string}|null} */
export function collectManifestReferences(snapshotsDir, key, referenced) {
  const manifestFile = path.join(snapshotsDir, key, BACKUP_MANIFEST_FILE);
  let raw;
  try {
    raw = fs.readFileSync(manifestFile, "utf8");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") {
      return { ok: false, reason: `快照清单缺失（${manifestFile}），拒绝清理` };
    }
    return {
      ok: false,
      reason: `读取快照清单失败（${manifestFile}）：${messageOf(error)}，拒绝清理`,
    };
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
  /* 产物清单里的 blob 与 CAS blob 同住共享对象库：不把它们算作引用，显式清理会把
   * 只被产物清单引用的对象删掉，那份快照就再也恢复不出产物。 */
  for (const artifact of shape.manifest.artifacts) {
    referenced.add(artifact.sha256);
  }
  return null;
}
/** 删除未被引用的对象。 @param {string} root @param {Set<string>} referenced @returns {{ok:true,removed:string[],kept:number,freedBytes:number} | {ok:false,reason:string}} */
function removeUnreferencedObjects(root, referenced) {
  const objectsRoot = backupObjectsDir(root);
  const removed = [];
  let kept = 0;
  let freedBytes = 0;
  for (const object of listCasObjects(objectsRoot)) {
    if (referenced.has(object.sha256)) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(object.file, { force: true });
      freedBytes += object.size;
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
  return { ok: true, removed, kept, freedBytes };
}
/**
 * 扫全部快照清单，收集被引用的对象哈希（blobs + artifacts）。
 * 清单缺失/损坏按失败返回（保守：拿不准的宁可漏删也不错删）。
 * @param {string} root
 * @returns {{ok:true, referenced:Set<string>} | {ok:false, reason:string}}
 */
export function collectBackupManifestHashes(root) {
  const snapshotsDir = path.join(backupBaseDir(root), BACKUP_SNAPSHOTS_SUBDIR);
  const referenced = new Set();
  if (!fs.existsSync(snapshotsDir)) {
    return { ok: true, referenced };
  }
  for (const entry of fs.readdirSync(snapshotsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const problem = collectManifestReferences(snapshotsDir, entry.name, referenced);
    if (problem !== null) {
      return problem;
    }
  }
  return { ok: true, referenced };
}

/** 显式清理备份库中未被任何快照 manifest 引用的 CAS 对象。 @param {string} root @returns {{ok:true,removed:string[],kept:number,freedBytes:number} | {ok:false,reason:string}} */
export function cleanupUnreferencedBackupObjects(root) {
  const refs = collectBackupManifestHashes(root);
  if (!refs.ok) {
    return refs;
  }
  return removeUnreferencedObjects(root, refs.referenced);
}
