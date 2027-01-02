// 一次增量快照的发布（数据库 + 应用数据 + manifest + CAS 共享对象库 + generated/ 产物）。
//
// `db-backup-core.mjs` 负责 VACUUM INTO / SQLite 校验 / 命名与轮转；本模块只做
// 「把已经校验过的数据库产物、应用数据、清单和缺失的 CAS / 产物 blob 发布为一个完整快照」。
// 所有中间产物先写临时名；发布阶段任一步失败都回滚已改名的最终件，避免留下半个快照。
import fs from "node:fs";
import path from "node:path";

import {
  discardStagedAppDataBackup,
  stageAppDataBackup,
  commitStagedAppDataBackup,
} from "./app-data-backup.mjs";
import {
  BACKUP_SNAPSHOTS_SUBDIR,
  backupBaseDir,
  backupCasObjects,
  backupManifestPath,
  appDataNameForKey,
  messageOf,
  snapshotKeyFromBackupName,
} from "./backup-cas.mjs";
import { backupArtifactFiles } from "./backup-artifacts.mjs";
import {
  buildBackupManifest,
  commitStagedBackupManifest,
  discardStagedBackupManifest,
  stageBackupManifest,
} from "./backup-manifest.mjs";

/** 候选快照目标是否已被 DB / 应用数据 / 清单任一部分占用。 @param {string} root @param {string} dbName @returns {boolean} */
export function backupTargetTaken(root, dbName) {
  const key = snapshotKeyFromBackupName(dbName);
  if (key === null) {
    return true;
  }
  const base = backupBaseDir(root);
  return (
    fs.existsSync(path.join(base, dbName)) ||
    fs.existsSync(path.join(base, appDataNameForKey(key))) ||
    fs.existsSync(path.join(base, BACKUP_SNAPSHOTS_SUBDIR, key))
  );
}

/** 清理单个临时文件（失败不覆盖原结论）。 @param {string} file @returns {void} */
function cleanupFile(file) {
  try {
    if (file !== "" && fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
    }
  } catch {
    /* catch-ignore: 临时文件清理失败不覆盖原错误 */
  }
}

/** 清理目录（失败不覆盖原结论）。 @param {string} dir @returns {void} */
function cleanupDirectory(dir) {
  try {
    if (dir !== "" && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    /* catch-ignore: 回滚清理失败不覆盖原错误 */
  }
}

/**
 * 发布一份完整快照。
 * @param {string} root 应用根
 * @param {{ targetFile:string, tmpFile:string, dbVerify:{size:number,tables:number,sha256:string}, now:Date, includeCas?:boolean }} input
 * @returns {{ ok:true, appData:{ok:true,name:string,dir:string,files:number,bytes:number,
 *                entries:{name:string,bytes:number,sha256:string}[],pruned:string[],warnings:string[]}
 *              | {ok:false,reason:string} | {ok:false,nothing:true},
 *              blobs:{count:number,copied:number,skipped:number,casIncluded:boolean,casDirPresent:boolean,casEmpty:{level:"info"|"warn", text:string}|null},
 *              artifacts:{count:number,copied:number,skipped:number},
 *              manifest:unknown, manifestPath:string|null }
 *          | { ok:false, reason:string }}
 */
export function publishBackupSnapshot(root, input) {
  const key = snapshotKeyFromBackupName(path.basename(input.targetFile));
  if (key === null) {
    cleanupFile(input.tmpFile);
    return { ok: false, reason: `无法从备份名推导快照键：${path.basename(input.targetFile)}` };
  }
  /** @type {{ok:true, blobs:{sha256:string,size:number}[], copied:number, skipped:number, casDirPresent?:boolean, casEmpty?:{level:"info"|"warn", text:string}|null, included:boolean} | {ok:false, reason:string}} */
  let cas = {
    ok: true,
    blobs: [],
    copied: 0,
    skipped: 0,
    casDirPresent: false,
    casEmpty: null,
    included: false,
  };
  /** @type {{path:string, sha256:string, size:number}[]} */
  let artifacts = [];
  let artifactCopied = 0;
  let artifactSkipped = 0;
  if (input.includeCas !== false) {
    cas = backupCasObjects(root);
    if (!cas.ok) {
      cleanupFile(input.tmpFile);
      return { ok: false, reason: cas.reason };
    }
    /* `generated/` 下非 CAS 的产物（任务产物 / 成片 / 素材）跟 CAS 走同一个对象库：
     * 按内容哈希存，同内容只一份，manifest 里另记「相对路径 → sha256」。 */
    const backed = backupArtifactFiles(root);
    if (!backed.ok) {
      cleanupFile(input.tmpFile);
      return { ok: false, reason: backed.reason };
    }
    artifacts = backed.artifacts;
    artifactCopied = backed.copied;
    artifactSkipped = backed.skipped;
  }
  const stagedApp = stageAppDataBackup(root, {
    name: appDataNameForKey(key),
    now: input.now,
  });
  if (!stagedApp.ok && !("nothing" in stagedApp)) {
    cleanupFile(input.tmpFile);
    return { ok: false, reason: `应用数据备份失败：${stagedApp.reason}` };
  }
  const appDataInput = stagedApp.ok
    ? {
        name: stagedApp.name,
        files: stagedApp.files,
        bytes: stagedApp.bytes,
        entries: stagedApp.entries,
      }
    : null;
  const manifest = buildBackupManifest({
    dbName: path.basename(input.targetFile),
    dbSize: input.dbVerify.size,
    dbTables: input.dbVerify.tables,
    dbSha256: input.dbVerify.sha256,
    appData: appDataInput,
    blobs: cas.blobs,
    artifacts,
    now: input.now,
  });
  const stagedManifest = stageBackupManifest(root, key, manifest);
  if (!stagedManifest.ok) {
    if (stagedApp.ok) {
      discardStagedAppDataBackup(stagedApp.tempDir);
    }
    cleanupFile(input.tmpFile);
    return { ok: false, reason: stagedManifest.reason };
  }
  let dbPublished = false;
  let appPublished = false;
  let manifestPublished = false;
  try {
    if (fs.existsSync(input.targetFile)) {
      throw new Error(
        `目标备份已存在（${path.basename(input.targetFile)}），为避免覆盖已发布快照已中止`,
      );
    }
    fs.renameSync(input.tmpFile, input.targetFile);
    dbPublished = true;
    if (stagedApp.ok) {
      const committedApp = commitStagedAppDataBackup(stagedApp.tempDir, stagedApp.targetDir);
      if (!committedApp.ok) {
        throw new Error(committedApp.reason);
      }
      appPublished = true;
    }
    const committedManifest = commitStagedBackupManifest(root, key, stagedManifest.tempDir);
    if (!committedManifest.ok) {
      throw new Error(committedManifest.reason);
    }
    manifestPublished = true;
  } catch (error) {
    if (manifestPublished) {
      cleanupDirectory(path.join(root, "data", "backups", "snapshots", key));
    }
    if (appPublished && stagedApp.ok) {
      cleanupDirectory(stagedApp.targetDir);
    }
    if (dbPublished) {
      cleanupFile(input.targetFile);
    }
    if (stagedApp.ok) {
      discardStagedAppDataBackup(stagedApp.tempDir);
    }
    discardStagedBackupManifest(stagedManifest.tempDir);
    cleanupFile(input.tmpFile);
    return { ok: false, reason: `发布快照失败：${messageOf(error)}` };
  }
  /** @type {{ok:true,name:string,dir:string,files:number,bytes:number,
   *            entries:{name:string,bytes:number,sha256:string}[],pruned:string[],warnings:string[]}
   *          | {ok:false,reason:string} | {ok:false,nothing:true}} */
  const appData = stagedApp.ok
    ? {
        ok: true,
        name: stagedApp.name,
        dir: stagedApp.targetDir,
        files: stagedApp.files,
        bytes: stagedApp.bytes,
        entries: stagedApp.entries,
        pruned: [],
        warnings: stagedApp.warnings,
      }
    : { ok: false, nothing: true };
  return {
    ok: true,
    appData,
    blobs: {
      count: cas.blobs.length,
      copied: cas.copied,
      skipped: cas.skipped,
      /* CAS 这一半的读数：这一份有没有去读共享存储根（退路备份跳过它）、根下有没有对象目录、
       * 0 个素材时按什么档说明（默认根空 = info；已配置的根缺对象目录 = warn）。挂在 `blobs`
       * 上是因为 `db-backup-core.mjs` 在 R5 收缩棘轮的「不得增长」里，透传由 `blobs` 那一句完成。 */
      casIncluded: cas.included,
      casDirPresent: cas.casDirPresent ?? false,
      casEmpty: cas.casEmpty ?? null,
    },
    artifacts: {
      count: artifacts.length,
      copied: artifactCopied,
      skipped: artifactSkipped,
    },
    manifest,
    manifestPath: backupManifestPath(root, path.basename(input.targetFile)),
  };
}
