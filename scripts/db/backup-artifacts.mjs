// `generated/` 下非 CAS 产物的增量备份 / 恢复 / 缺失巡检（纯 Node 宿主，`.mjs`）。
//
// 备份体系原先只覆盖「数据库 + `data/` 顶层应用数据 + CAS 对象库」，而任务产物
// （`<storageRoot>/<mediaType>/<modelName>/<modeCode>/<taskId>/`）、成片（`films/`）、
// 素材（`materials/`）这些文件不在 CAS 里、库里只存路径 —— 清过产物目录或换机器恢复
// 之后，记录都还在而文件没了。本模块把这一半补上：
//   · 备份：`<storageRoot>` 下除 `objects/`（CAS 对象库，另有 `backup-cas.mjs`）以外的
//     每个文件算 sha256，缺的 blob 复制进共享对象库（与 CAS 同一处，同内容只存一份）；
//   · 清单：`manifest.artifacts` 记「相对路径 → sha256 + 大小」，恢复前逐条校验；
//   · 恢复：按路径写回存储根（已存在且哈希一致则跳过，写后复核哈希）；
//   · 巡检：从库里扫出 `/api/generated/...` 引用，数出盘上缺哪些（备份没覆盖 / 被清理）。
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  BACKUP_OBJECTS_SUBDIR,
  backupObjectsDir,
  copyFileAtomicSync,
  messageOf,
  resolveCasStorageRoot,
  sha256FileSync,
  verifyBackupCasObject,
} from "./backup-cas.mjs";
import { writeArtifactsCheckReport } from "./db-backup-core-parts.mjs";
import { resolveSqlitePath } from "./db-schema-state.mjs";

/** 库里产物地址的路径前缀（与 `src/lib/media/output-layout.ts` 的 `ARTIFACT_URL_PREFIX` 同值）。 */
export const ARTIFACT_URL_PATH_PREFIX = "/api/generated/";

const HASH_RE = /^[0-9a-f]{64}$/;

/** 普通对象（不是 null / 数组）。 @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 从数据库文本里抽产物地址（到引号 / 括号 / 空白为止）。 */
const ARTIFACT_URL_RE = /\/api\/generated\/[^\s"'`<>()[\]{},]+/g;

/** @typedef {{ path:string, sha256:string, size:number }} BackupArtifactItem */

/** 清单里的相对路径是否安全（不含盘符 / 反斜杠 / 上下级段）。 @param {unknown} relative @returns {boolean} */
export function isSafeArtifactRelativePath(relative) {
  if (typeof relative !== "string" || relative === "") {
    return false;
  }
  if (relative.includes("\\") || relative.includes(":") || relative.includes("\u0000")) {
    return false;
  }
  return relative
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** 相对存储根的路径 → 盘上绝对路径；形态非法或越界时返回 null。 @param {string} storageRoot @param {string} relative @returns {string | null} */
export function resolveArtifactDiskPath(storageRoot, relative) {
  if (!isSafeArtifactRelativePath(relative)) {
    return null;
  }
  const abs = path.resolve(storageRoot, ...String(relative).split("/"));
  return abs.startsWith(storageRoot + path.sep) ? abs : null;
}

/** 校验单个产物项（manifest 的 `artifacts` 条目）。 @param {unknown} value @returns {{ok:true,value:BackupArtifactItem} | {ok:false,reason:string}} */
function validateArtifactItem(value) {
  if (!isRecord(value)) {
    return { ok: false, reason: "manifest.artifacts 含非对象条目" };
  }
  const item = value;
  if (!isSafeArtifactRelativePath(item["path"])) {
    return { ok: false, reason: `manifest.artifacts 含非法路径：${String(item["path"])}` };
  }
  if (typeof item["sha256"] !== "string" || !HASH_RE.test(item["sha256"])) {
    return { ok: false, reason: `manifest.artifacts 含非法哈希：${String(item["sha256"])}` };
  }
  if (!Number.isInteger(item["size"]) || Number(item["size"]) < 0) {
    return { ok: false, reason: `manifest.artifacts 含非法大小：${String(item["sha256"])}` };
  }
  return {
    ok: true,
    value: { path: String(item["path"]), sha256: item["sha256"], size: Number(item["size"]) },
  };
}

/** 校验 artifacts 段（去重路径；缺席按空数组，兼容早于产物清单的旧快照）。 @param {unknown} value @returns {{ok:true,value:BackupArtifactItem[]} | {ok:false,reason:string}} */
export function validateArtifactsSection(value) {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, reason: "manifest.artifacts 不是数组" };
  }
  const seen = new Set();
  const artifacts = [];
  for (const entry of value) {
    const checked = validateArtifactItem(entry);
    if (!checked.ok) {
      return checked;
    }
    if (seen.has(checked.value.path)) {
      return { ok: false, reason: `manifest.artifacts 含重复路径：${checked.value.path}` };
    }
    seen.add(checked.value.path);
    artifacts.push(checked.value);
  }
  artifacts.sort((left, right) => left.path.localeCompare(right.path));
  return { ok: true, value: artifacts };
}

/**
 * 存储根下除 CAS 对象库以外的全部文件。
 * @param {string} storageRoot
 * @returns {{ok:true, files:{path:string,file:string,size:number}[]} | {ok:false, reason:string}}
 */
export function listArtifactFiles(storageRoot) {
  /** @type {{path:string,file:string,size:number}[]} */
  const files = [];
  /** @type {{dir:string, rel:string}[]} */
  const stack = [{ dir: storageRoot, rel: "" }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    let entries;
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch (error) {
      return { ok: false, reason: `读取产物目录失败（${current.dir}）：${messageOf(error)}` };
    }
    for (const entry of entries) {
      const rel = current.rel === "" ? entry.name : `${current.rel}/${entry.name}`;
      const abs = path.join(current.dir, entry.name);
      if (entry.isDirectory()) {
        if (rel !== BACKUP_OBJECTS_SUBDIR) {
          stack.push({ dir: abs, rel });
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      let size;
      try {
        size = fs.statSync(abs).size;
      } catch (error) {
        return { ok: false, reason: `读取产物失败（${abs}）：${messageOf(error)}` };
      }
      files.push({ path: rel, file: abs, size });
    }
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { ok: true, files };
}

/**
 * 把一个文件的 blob 放进共享对象库：已在且大小一致则不覆盖（同内容只存一份）。
 * @param {string} file
 * @param {string} dest
 * @param {number} size
 * @param {string} sha256
 * @returns {{ok:true,reused:boolean} | {ok:false, reason:string}}
 */
function ensureBackupObject(file, dest, size, sha256) {
  if (fs.existsSync(dest)) {
    let stat;
    try {
      stat = fs.statSync(dest);
    } catch (error) {
      return { ok: false, reason: `读取备份库产物失败（${dest}）：${messageOf(error)}` };
    }
    if (!stat.isFile()) {
      return { ok: false, reason: `备份库里的产物不是文件：${dest}` };
    }
    if (stat.size === size) {
      let actualHash;
      try {
        actualHash = sha256FileSync(dest);
      } catch (error) {
        return { ok: false, reason: `读取备份库产物失败（${dest}）：${messageOf(error)}` };
      }
      if (actualHash === sha256) {
        return { ok: true, reused: true };
      }
    }
    /* 大小不符 / 同尺寸内容不符都视为损坏对象，落到下面的原子覆盖修复。 */
  }
  try {
    copyFileAtomicSync(file, dest);
  } catch (error) {
    return { ok: false, reason: `复制产物到备份库失败（${dest}）：${messageOf(error)}` };
  }
  return { ok: true, reused: false };
}

/**
 * 把存储根下缺失于备份库的产物 blob 复制过去。
 * @param {string} root
 * @returns {{ok:true, artifacts:{path:string, sha256:string, size:number}[], copied:number, skipped:number}
 *          | {ok:false, reason:string}}
 */
export function backupArtifactFiles(root) {
  /* 与 CAS 同一份存储根校验：配置的根失联 / 未初始化直接失败，不按「0 个产物」成功返回。 */
  const storage = resolveCasStorageRoot(root);
  if (!storage.ok) {
    return { ok: false, reason: `${storage.reason}，不能备份任务产物` };
  }
  const storageRoot = storage.root;
  if (!fs.existsSync(storageRoot)) {
    return { ok: true, artifacts: [], copied: 0, skipped: 0 };
  }
  const listed = listArtifactFiles(storageRoot);
  if (!listed.ok) {
    return listed;
  }
  const backupRoot = backupObjectsDir(root);
  /** @type {{path:string, sha256:string, size:number}[]} */
  const artifacts = [];
  let copied = 0;
  let skipped = 0;
  for (const item of listed.files) {
    let sha256;
    try {
      sha256 = sha256FileSync(item.file);
    } catch (error) {
      return { ok: false, reason: `读取产物失败（${item.file}）：${messageOf(error)}` };
    }
    const dest = path.join(backupRoot, sha256.slice(0, 2), sha256);
    const ensured = ensureBackupObject(item.file, dest, item.size, sha256);
    if (!ensured.ok) {
      return ensured;
    }
    if (ensured.reused) {
      skipped += 1;
    } else {
      copied += 1;
    }
    artifacts.push({ path: item.path, sha256, size: item.size });
  }
  return { ok: true, artifacts, copied, skipped };
}

/** 盘上那份产物是否与清单一致（存在、大小与哈希都对）。 @param {string} file @param {{sha256:string,size:number}} artifact @returns {boolean} */
function liveArtifactMatches(file, artifact) {
  if (!fs.existsSync(file)) {
    return false;
  }
  try {
    return fs.statSync(file).size === artifact.size && sha256FileSync(file) === artifact.sha256;
  } catch {
    return false;
  }
}

/**
 * 按清单把产物写回存储根（缺失或哈希不符才覆盖，写后复核哈希）。
 * @param {string} root
 * @param {{path:string, sha256:string, size:number}[]} artifacts
 * @returns {{ok:true, restored:number, skipped:number} | {ok:false, reason:string}}
 */
export function restoreBackupArtifacts(root, artifacts) {
  /* 清单里没有产物 ⇒ 这次恢复不写存储根，不该因为盘没挂而拦下数据库恢复。 */
  if (artifacts.length === 0) {
    return { ok: true, restored: 0, skipped: 0 };
  }
  /* 只写回已确认可用的存储根（与 CAS 同一份校验），失联的挂载点不会被 mkdir 出来。 */
  const storage = resolveCasStorageRoot(root, { initializeDefault: true });
  if (!storage.ok) {
    return { ok: false, reason: `${storage.reason}，不能恢复任务产物` };
  }
  const storageRoot = storage.root;
  let restored = 0;
  let skipped = 0;
  for (const artifact of artifacts) {
    const dest = resolveArtifactDiskPath(storageRoot, artifact.path);
    if (dest === null) {
      return { ok: false, reason: `清单里的产物路径不合法：${String(artifact.path)}` };
    }
    const check = verifyBackupCasObject(root, artifact);
    if (!check.ok) {
      return check;
    }
    if (liveArtifactMatches(dest, artifact)) {
      skipped += 1;
      continue;
    }
    try {
      copyFileAtomicSync(check.file, dest);
    } catch (error) {
      return { ok: false, reason: `回填产物失败（${artifact.path}）：${messageOf(error)}` };
    }
    if (!liveArtifactMatches(dest, artifact)) {
      return { ok: false, reason: `回填后的产物校验失败：${artifact.path}（${dest}）` };
    }
    restored += 1;
  }
  return { ok: true, restored, skipped };
}

/** 从一段文本里抽出产物地址。 @param {string} text @returns {string[]} */
export function extractArtifactUrls(text) {
  if (!text.includes(ARTIFACT_URL_PATH_PREFIX)) {
    return [];
  }
  return [...text.matchAll(ARTIFACT_URL_RE)].map((match) => match[0]);
}

/** 产物地址 → 相对存储根的段；认不出（解码失败 / 空路径）返回 null。 @param {string} url @returns {string[] | null} */
export function artifactUrlSegments(url) {
  const index = url.indexOf(ARTIFACT_URL_PATH_PREFIX);
  if (index === -1) {
    return null;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(
      url.slice(index + ARTIFACT_URL_PATH_PREFIX.length).replaceAll("\\", "/"),
    );
  } catch {
    return null;
  }
  const segments = decoded.split("/").filter((segment) => segment !== "");
  if (segments.length === 0 || segments.includes(".") || segments.includes("..")) {
    return null;
  }
  return segments;
}

/** 把一行里所有字符串列命中的产物地址收进集合。 @param {Record<string, unknown> | undefined} row @param {Set<string>} urls */
function collectRowArtifactUrls(row, urls) {
  for (const value of Object.values(row ?? {})) {
    if (typeof value !== "string") {
      continue;
    }
    for (const url of extractArtifactUrls(value)) {
      urls.add(url);
    }
  }
}

/**
 * 扫描整库，返回被引用的产物地址集合（全部表全部文本列，只读打开）。
 * @param {string} dbPath
 * @returns {Set<string>}
 */
export function collectReferencedArtifactUrls(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true, open: true });
  const urls = new Set();
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row["name"] ?? ""));
    for (const table of tables) {
      const rows = db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all();
      for (const row of rows) {
        collectRowArtifactUrls(row, urls);
      }
    }
  } finally {
    db.close();
  }
  return urls;
}

/**
 * 库里引用的产物在盘上还缺哪些（备份未覆盖 / 已被清理）。
 * @param {string} root
 * @param {string} dbPath
 * @returns {{ok:true, total:number, missing:string[]} | {ok:false, reason:string}}
 */
export function auditReferencedArtifacts(root, dbPath) {
  const storage = resolveCasStorageRoot(root);
  if (!storage.ok) {
    return { ok: false, reason: `${storage.reason}，不能校验库里引用的产物` };
  }
  const storageRoot = storage.root;
  let urls;
  try {
    urls = collectReferencedArtifactUrls(dbPath);
  } catch (error) {
    return { ok: false, reason: `扫描数据库引用失败（${messageOf(error)}）` };
  }
  /** @type {string[]} */
  const missing = [];
  for (const url of [...urls].sort()) {
    const segments = artifactUrlSegments(url);
    if (segments === null) {
      continue;
    }
    const abs = resolveArtifactDiskPath(storageRoot, segments.join("/"));
    if (abs !== null && fs.existsSync(abs)) {
      continue;
    }
    missing.push(url);
  }
  return { ok: true, total: urls.size, missing };
}

/**
 * 主动体检：库里引用的产物在盘上还在不在（只读，不改恢复结论）。
 * @param {string} [root]
 * @param {{databaseUrl?: string|null, now?: Date}} [options]
 * @returns {{ok:true,status:"ok"|"missing",total:number,missing:string[],at:string}|{ok:false,status:"failed",total:number,missing:string[],reason:string,at:string}}
 */
export function runArtifactsCheck(root = process.cwd(), options = {}) {
  const now = options.now ?? new Date();
  const at = now.toISOString();
  const dbPath = resolveSqlitePath(root, options.databaseUrl ?? process.env["DATABASE_URL"]);
  if (!fs.existsSync(dbPath)) {
    /** @type {{ok:false,status:"failed",total:number,missing:string[],reason:string,at:string}} */
    const result = {
      ok: false,
      status: "failed",
      total: 0,
      missing: [],
      reason: `库文件不存在：${dbPath}`,
      at,
    };
    writeArtifactsCheckReport(root, result, now);
    return result;
  }
  const audit = auditReferencedArtifacts(root, dbPath);
  if (!audit.ok) {
    /** @type {{ok:false,status:"failed",total:number,missing:string[],reason:string,at:string}} */
    const result = { ok: false, status: "failed", total: 0, missing: [], reason: audit.reason, at };
    writeArtifactsCheckReport(root, result, now);
    return result;
  }
  /** @type {{ok:true,status:"ok"|"missing",total:number,missing:string[],at:string}} */
  const result = {
    ok: true,
    status: audit.missing.length === 0 ? "ok" : "missing",
    total: audit.total,
    missing: audit.missing,
    at,
  };
  writeArtifactsCheckReport(root, result, now);
  return result;
}
