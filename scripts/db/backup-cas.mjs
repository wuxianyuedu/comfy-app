// 共享素材（CAS）增量备份对象库的实现（纯 Node 宿主，`.mjs`）。
//
// 备份目标默认 `<appRoot>/data/backups/objects/sha256/<前两位>/<完整 sha256>`：
// 共享只读对象库，只复制缺失 blob；恢复时校验哈希并把缺失 / 损坏对象补回主存储根。
// 写入一律同目录临时文件 + fsync + 原子 rename；错误返回带原因的 `{ok:false,reason}`。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  STORAGE_MARKER_FILE,
  errorCode,
  initializeStorageRoot,
  resolveGeneratedStorage,
  storageMarkerState,
} from "../launcher-core/storage-root.mjs";

export const BACKUP_OBJECTS_SUBDIR = "objects";
export const BACKUP_CAS_ALGORITHM = "sha256";
export const BACKUP_SNAPSHOTS_SUBDIR = "snapshots";
export const BACKUP_MANIFEST_FILE = "manifest.json";

const HASH_RE = /^[0-9a-f]{64}$/;
const PREFIX_RE = /^[0-9a-f]{2}$/;
const BACKUP_KEY_RE = /^db-backup-(?<key>\d{8}-\d{6}(?:-\d+)?)\.sqlite$/;

/** 备份根目录（相对应用根）。 @param {string} root @returns {string} */
export function backupBaseDir(root) {
  return path.join(root, "data", "backups");
}

/** 共享备份对象库根：`<backupRoot>/objects/sha256`。 @param {string} root @returns {string} */
export function backupObjectsDir(root) {
  return path.join(backupBaseDir(root), BACKUP_OBJECTS_SUBDIR, BACKUP_CAS_ALGORITHM);
}

/** 快照键（从数据库备份文件名中去掉前缀 / 后缀）。 @param {string} dbName @returns {string | null} */
export function snapshotKeyFromBackupName(dbName) {
  return BACKUP_KEY_RE.exec(dbName)?.groups?.["key"] ?? null;
}

/** 应用数据备份目录名。 @param {string} key @returns {string} */
export function appDataNameForKey(key) {
  return `app-data-backup-${key}`;
}

/** 从数据库备份名推导配对的应用数据备份目录名。 @param {string} dbName @returns {string | null} */
export function appDataNameForBackup(dbName) {
  const key = snapshotKeyFromBackupName(dbName);
  return key === null ? null : appDataNameForKey(key);
}

/** 快照元数据目录：`<backupRoot>/snapshots/<key>`。 @param {string} root @param {string} key @returns {string} */
export function backupSnapshotDir(root, key) {
  return path.join(backupBaseDir(root), BACKUP_SNAPSHOTS_SUBDIR, key);
}

/** 快照 manifest 路径。 @param {string} root @param {string} dbName @returns {string | null} */
export function backupManifestPath(root, dbName) {
  const key = snapshotKeyFromBackupName(dbName);
  return key === null ? null : path.join(backupSnapshotDir(root, key), BACKUP_MANIFEST_FILE);
}

/** 可读异常文本。 @param {unknown} error @returns {string} */
export function messageOf(error) {
  if (error && typeof error === "object" && "code" in error && error.code) {
    return `${String(error.code)}${"message" in error ? ` ${String(error.message)}` : ""}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 同步流式计算文件 SHA-256。 @param {string} file @returns {string} */
export function sha256FileSync(file) {
  const hash = createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) {
        break;
      }
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

/** 对文件执行 fsync。 @param {string} file @returns {void} */
export function fsyncFileSync(file) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** 同目录临时文件 + fsync + rename。 @param {string} source @param {string} dest @returns {void} */
export function copyFileAtomicSync(source, dest) {
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  const temp = path.join(dir, `.${path.basename(dest)}.${suffix}.tmp`);
  try {
    fs.copyFileSync(source, temp);
    fsyncFileSync(temp);
    fs.renameSync(temp, dest);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* catch-ignore: 临时文件清理失败不覆盖原错误 */
    }
    throw error;
  }
}

/** 收集单个前缀目录下的合法对象。 @param {string} prefixDir @param {string} prefix @param {{sha256:string,prefix:string,file:string,size:number}[]} out */
function collectPrefixObjects(prefixDir, prefix, out) {
  for (const fileEntry of fs.readdirSync(prefixDir, { withFileTypes: true })) {
    const name = fileEntry.name;
    if (!fileEntry.isFile() || !HASH_RE.test(name) || !name.startsWith(prefix)) {
      continue;
    }
    const file = path.join(prefixDir, name);
    try {
      out.push({ sha256: name, prefix, file, size: fs.statSync(file).size });
    } catch {
      /* catch-ignore: 读取中消失的对象跳过，不进入清单 */
    }
  }
}

/** 列出目录下规范 CAS 对象（`<prefix>/<64hex>`），忽略非 CAS 条目。 @param {string} objectsRoot @returns {{sha256:string,prefix:string,file:string,size:number}[]} */
export function listCasObjects(objectsRoot) {
  if (!fs.existsSync(objectsRoot)) {
    return [];
  }
  /** @type {{sha256:string,prefix:string,file:string,size:number}[]} */
  const out = [];
  for (const prefixEntry of fs.readdirSync(objectsRoot, { withFileTypes: true })) {
    if (!prefixEntry.isDirectory() || !PREFIX_RE.test(prefixEntry.name)) {
      continue;
    }
    collectPrefixObjects(path.join(objectsRoot, prefixEntry.name), prefixEntry.name, out);
  }
  out.sort((a, b) => a.sha256.localeCompare(b.sha256));
  return out;
}

/**
 * 校验当前主存储根「此刻可用」，备份 / 恢复读写 CAS 素材前复核。
 *
 * 显式配置的根（COMFYAPP_GENERATED_ROOT 或 data/storage.json 的 root，典型是外置盘 /
 * NAS 挂载点）必须已存在、是目录且带合法初始化标记（与启动预检同一份判据）：盘没挂 /
 * 目录被删 / 未初始化一律失败，绝不按「0 个素材」成功返回 —— 那会把空快照当成完整备份
 * 交给轮转，把更早的完整备份挤掉。默认根（`<appRoot>/generated`）在本机同盘：缺失或还
 * 没建出 CAS 目录时按「还没有素材」通过，`casDirPresent` 单独标出两种空。
 *
 * 除了 `initializeDefault` 明确要求的「默认根初始化」外，本函数不创建任何目录 ——
 * 失联的挂载点不会被它建出来（那会把对象写进系统盘上的空壳目录）。
 *
 * @param {string} appRoot
 * @param {{ initializeDefault?: boolean, env?: Record<string, string | undefined> }} [options] initializeDefault=true 时按启动预检
 *   的口径初始化默认根（恢复要往默认根写回时用）；显式配置的根一律不创建。
 * @returns {{ ok: true, root: string, source: "env" | "config" | "default",
 *   objectsRoot: string, casDirPresent: boolean }
 *   | { ok: false, reason: string }}
 */
export function resolveCasStorageRoot(appRoot, options = {}) {
  let resolved;
  try {
    resolved = resolveGeneratedStorage(appRoot, options.env ?? process.env);
  } catch (error) {
    return { ok: false, reason: `无法解析当前存储根：${messageOf(error)}` };
  }
  const { root, source } = resolved;
  const objectsRoot = path.join(root, BACKUP_OBJECTS_SUBDIR, BACKUP_CAS_ALGORITHM);
  let stat = null;
  try {
    stat = fs.statSync(root);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      return { ok: false, reason: `无法访问存储根（${root}）：${messageOf(error)}` };
    }
  }
  if (source === "default") {
    if (stat !== null && !stat.isDirectory()) {
      return { ok: false, reason: `默认存储根不是目录：${root}` };
    }
    const marker =
      stat === null ? { ok: false, reason: "missing", detail: null } : storageMarkerState(root);
    if (stat !== null && marker.reason === "invalid") {
      return {
        ok: false,
        reason: `默认存储根初始化标记无效（${root}）：${marker.detail ?? "未知原因"}`,
      };
    }
    const needsInit = options.initializeDefault === true && !marker.ok;
    if (needsInit) {
      try {
        initializeStorageRoot(root, { allowNonEmpty: true });
      } catch (error) {
        return { ok: false, reason: `默认存储根初始化失败（${root}）：${messageOf(error)}` };
      }
    }
    return { ok: true, root, source, objectsRoot, casDirPresent: fs.existsSync(objectsRoot) };
  }
  if (stat === null) {
    return {
      ok: false,
      reason: `存储根不存在或挂载失联（${root}）—— 配置里的共享存储根只有真的在挂载点上才算可用`,
    };
  }
  if (!stat.isDirectory()) {
    return { ok: false, reason: `存储根不是目录：${root}` };
  }
  const marker = storageMarkerState(root);
  if (!marker.ok) {
    return {
      ok: false,
      reason:
        marker.reason === "missing"
          ? `存储根未初始化（缺少 ${STORAGE_MARKER_FILE}）：${root}`
          : `存储根初始化标记无效（${root}）：${marker.detail ?? "未知原因"}`,
    };
  }
  return { ok: true, root, source, objectsRoot, casDirPresent: fs.existsSync(objectsRoot) };
}

/** 校验源对象哈希，失败返回原因。 @param {{sha256:string,file:string}} object @returns {string | null} */
function sourceHashProblem(object) {
  let actual;
  try {
    actual = sha256FileSync(object.file);
  } catch (error) {
    return `读取 CAS 素材失败（${object.file}）：${messageOf(error)}`;
  }
  if (actual !== object.sha256) {
    return `CAS 素材内容与文件名哈希不符（${object.file}）：期望 ${object.sha256}，实际 ${actual}`;
  }
  return null;
}

/**
 * 备份库已有对象的检查结果：存在、大小一致**且内容哈希一致**才复用。
 * 大小 / 哈希不符时返回 `reused: false`（调用方用已校验的源对象原子覆盖修复）；
 * 不是普通文件（例如被占成了目录）时返回失败，绝不把损坏对象计入清单。
 * @param {string} dest
 * @param {number} size
 * @param {string} sha256
 * @returns {{ok:true,reused:boolean} | {ok:false,reason:string}}
 */
function existingBackupObject(dest, size, sha256) {
  if (!fs.existsSync(dest)) {
    return { ok: true, reused: false };
  }
  let stat;
  try {
    stat = fs.statSync(dest);
  } catch (error) {
    return { ok: false, reason: `读取备份库 CAS 对象失败（${dest}）：${messageOf(error)}` };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: `备份库里的 CAS 对象不是文件：${dest}` };
  }
  if (stat.size !== size) {
    /* 大小不符也是损坏对象：不复用，交给调用方用已校验的源对象覆盖修复。 */
    return { ok: true, reused: false };
  }
  let actualHash;
  try {
    actualHash = sha256FileSync(dest);
  } catch (error) {
    return { ok: false, reason: `读取备份库 CAS 对象失败（${dest}）：${messageOf(error)}` };
  }
  if (actualHash !== sha256) {
    /* 同尺寸但内容损坏：不能只凭 size 复用，交给调用方覆盖修复。 */
    return { ok: true, reused: false };
  }
  return { ok: true, reused: true };
}

/**
 * 0 个 CAS 素材时的说明：区分「默认根还没建出对象目录」（info，正常空）与
 * 「已配置的共享存储根里没有对象目录」（warn，可疑：盘可能挂成空壳 / 根指错了）。
 * @param {{ root: string, source: "env" | "config" | "default", objectsRoot: string, casDirPresent: boolean }} storage
 * @returns {{ level: "info" | "warn", text: string }}
 */
function emptyCasNote(storage) {
  if (storage.source === "default") {
    return {
      level: "info",
      text: storage.casDirPresent
        ? `默认存储根里还没有 CAS 素材（${storage.objectsRoot} 是空目录）`
        : "默认存储根还没有 CAS 对象目录（还没有素材入库过）",
    };
  }
  if (!storage.casDirPresent) {
    return {
      level: "warn",
      text:
        `已配置的存储根 ${storage.root} 里没有 CAS 对象目录（${storage.objectsRoot}）：` +
        "盘可能挂成了空目录或 root 指错了位置，这一份备份不含任何素材",
    };
  }
  return {
    level: "info",
    text: `已配置的存储根里还没有 CAS 素材（${storage.objectsRoot} 是空目录）`,
  };
}

/**
 * 把当前 CAS 目录中缺失于备份库的 blob 复制过去；已有对象不覆盖、不改 mtime。
 *
 * 开始前先复核存储根可用（见 `resolveCasStorageRoot`）：失联 / 未初始化直接失败，
 * 不返回「0 个素材」的成功结果。
 * @param {string} root
 * @returns {{ok:true, blobs:{sha256:string,size:number}[], copied:number, skipped:number,
 *            included:boolean, casDirPresent:boolean,
 *            casEmpty:{level:"info"|"warn", text:string}|null}
 *          | {ok:false, reason:string}}
 */
export function backupCasObjects(root) {
  const storage = resolveCasStorageRoot(root);
  if (!storage.ok) {
    return { ok: false, reason: `${storage.reason}，不能备份 CAS 素材` };
  }
  const sourceRoot = storage.objectsRoot;
  const backupRoot = backupObjectsDir(root);
  const blobs = [];
  let copied = 0;
  let skipped = 0;
  for (const object of listCasObjects(sourceRoot)) {
    const problem = sourceHashProblem(object);
    if (problem !== null) {
      return { ok: false, reason: problem };
    }
    const dest = path.join(backupRoot, object.prefix, object.sha256);
    const existing = existingBackupObject(dest, object.size, object.sha256);
    if (!existing.ok) {
      return existing;
    }
    if (existing.reused) {
      skipped += 1;
    } else {
      try {
        copyFileAtomicSync(object.file, dest);
        copied += 1;
      } catch (error) {
        return { ok: false, reason: `复制 CAS 素材到备份库失败（${dest}）：${messageOf(error)}` };
      }
    }
    blobs.push({ sha256: object.sha256, size: object.size });
  }
  return {
    ok: true,
    blobs,
    copied,
    skipped,
    included: true,
    casDirPresent: storage.casDirPresent,
    casEmpty: blobs.length === 0 ? emptyCasNote(storage) : null,
  };
}

/** 校验备份库里的单个 blob 存在、大小与哈希一致。 @param {string} root @param {{sha256:string,size:number}} blob @returns {{ok:true,file:string,size:number} | {ok:false, reason:string}} */
export function verifyBackupCasObject(root, blob) {
  if (!HASH_RE.test(blob.sha256)) {
    return { ok: false, reason: `CAS 对象哈希不合法：${String(blob.sha256)}` };
  }
  const file = path.join(backupObjectsDir(root), blob.sha256.slice(0, 2), blob.sha256);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return {
      ok: false,
      reason: `备份库缺少 CAS 对象 ${blob.sha256}（${file}）：${messageOf(error)}`,
    };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: `备份库 CAS 对象不是文件：${blob.sha256}（${file}）` };
  }
  if (stat.size !== blob.size) {
    return {
      ok: false,
      reason: `备份库 CAS 对象大小不符：${blob.sha256}（期望 ${String(blob.size)}，实际 ${String(stat.size)}，${file}）`,
    };
  }
  let actualHash;
  try {
    actualHash = sha256FileSync(file);
  } catch (error) {
    return { ok: false, reason: `读取备份库 CAS 对象失败（${file}）：${messageOf(error)}` };
  }
  if (actualHash !== blob.sha256) {
    return {
      ok: false,
      reason: `备份库 CAS 对象哈希不符：${blob.sha256}（实际 ${actualHash}，${file}）`,
    };
  }
  return { ok: true, file, size: stat.size };
}

/** 当前主存储根里的对象是否与清单一致。 @param {string} dest @param {{sha256:string,size:number}} blob @returns {boolean} */
function liveCasMatches(dest, blob) {
  if (!fs.existsSync(dest)) {
    return false;
  }
  try {
    return fs.statSync(dest).size === blob.size && sha256FileSync(dest) === blob.sha256;
  } catch {
    return false;
  }
}

/** 轮转时删除一份快照的非 CAS 部分（数据库由调用方删；这里删应用数据与 manifest 目录，不动共享对象库）。 @param {string} root @param {string} dbName @returns {{removed:string[],errors:{name:string,error:unknown}[]}} */
export function removeSnapshotArtifacts(root, dbName) {
  const key = snapshotKeyFromBackupName(dbName);
  if (key === null) {
    return { removed: [], errors: [] };
  }
  const appName = appDataNameForKey(key);
  const candidates = [
    { name: appName, dir: path.join(backupBaseDir(root), appName) },
    { name: `${BACKUP_SNAPSHOTS_SUBDIR}/${key}`, dir: backupSnapshotDir(root, key) },
  ];
  const removed = [];
  const errors = [];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate.dir)) {
      continue;
    }
    try {
      fs.rmSync(candidate.dir, { recursive: true, force: true });
      removed.push(candidate.name);
    } catch (error) {
      errors.push({ name: candidate.name, error });
    }
  }
  return { removed, errors };
}

/**
 * 从备份库把缺失 / 哈希不符的 CAS 对象补回当前主存储根并校验。
 *
 * 只写回「已确认可用」的存储根：显式配置的根失联 / 未初始化直接失败（不创建挂载点
 * 目录）；默认根要写回时按启动预检的口径初始化。
 * @param {string} root
 * @param {{sha256:string,size:number}[]} blobs
 * @returns {{ok:true,restored:number,skipped:number} | {ok:false,reason:string}}
 */
export function restoreBackupCasObjects(root, blobs) {
  /* 清单里一个素材都没有 ⇒ 这次恢复不写共享存储根，也就不该因为盘没挂而拦下数据库恢复。 */
  if (blobs.length === 0) {
    return { ok: true, restored: 0, skipped: 0 };
  }
  const storage = resolveCasStorageRoot(root, { initializeDefault: true });
  if (!storage.ok) {
    return { ok: false, reason: `${storage.reason}，不能恢复 CAS 素材` };
  }
  let restored = 0;
  let skipped = 0;
  for (const blob of blobs) {
    const check = verifyBackupCasObject(root, blob);
    if (!check.ok) {
      return check;
    }
    const dest = path.join(storage.objectsRoot, blob.sha256.slice(0, 2), blob.sha256);
    if (liveCasMatches(dest, blob)) {
      skipped += 1;
      continue;
    }
    try {
      copyFileAtomicSync(check.file, dest);
    } catch (error) {
      return { ok: false, reason: `回填 CAS 对象失败（${blob.sha256}）：${messageOf(error)}` };
    }
    if (!liveCasMatches(dest, blob)) {
      return { ok: false, reason: `回填后的 CAS 对象校验失败：${blob.sha256}（${dest}）` };
    }
    restored += 1;
  }
  return { ok: true, restored, skipped };
}
