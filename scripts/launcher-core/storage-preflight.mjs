/**
 * 共享存储根的启动预检（挂载 / 标记 / 可写 + 原子 rename 探针 / 剩余空间）。
 *
 * 解析、标记格式与初始化规则在 `storage-root.mjs`；本模块只做启动前检查，
 * 结果由 `scripts/launcher-core/preflight.mjs` 转成启动桥段认得的形状。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { parseEnvFile } from "../devtools/env-preflight.mjs";
import {
  GENERATED_ROOT_ENV,
  STORAGE_MARKER_FILE,
  STORAGE_MIN_FREE_BYTES,
  STORAGE_WARN_FREE_BYTES,
  errorCode,
  errorMessage,
  initializeStorageRoot,
  resolveGeneratedStorage,
  storageMarkerState,
} from "./storage-root.mjs";

/**
 * 可写探针：写入同目录临时文件并 fsync → rename 到同目录另一临时名 → 读回 →
 * 清理；目录 fsync 仅在 POSIX 尽力而为（Windows 目录句柄 fsync 返回 EPERM 不算失败）。
 * 同时验证目录可写、文件 fsync 与「同目录原子 rename」真的可用。
 * @param {string} root
 * @returns {void}
 */
export function probeStorageRootWritable(root) {
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const source = path.join(root, `.comfyapp-preflight-${stamp}.tmp`);
  const target = path.join(root, `.comfyapp-preflight-${stamp}.renamed`);
  try {
    fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK);
    const fd = fs.openSync(source, "wx");
    try {
      fs.writeSync(fd, "comfyapp-storage-preflight\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(source, target);
    const body = fs.readFileSync(target, "utf8");
    if (!body.includes("comfyapp-storage-preflight")) {
      throw new Error("探针回读内容不一致");
    }
    if (process.platform !== "win32") {
      try {
        const dirFd = fs.openSync(root, "r");
        try {
          fs.fsyncSync(dirFd);
        } finally {
          fs.closeSync(dirFd);
        }
      } catch {
        /* catch-ignore: 目录 fsync 在 POSIX 上尽力而为，失败不阻断启动 */
      }
    }
  } finally {
    for (const file of [source, target]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* catch-ignore: 探针清理失败不掩盖主错误 */
      }
    }
  }
}

/**
 * 读取剩余空间读数（字节 + 失败原因）。读取失败不吞掉原因，由预检显式告警。
 * @param {string} root
 * @returns {{ bytes: number | null, error: string | null }}
 */
export function storageFreeSpaceReport(root) {
  if (typeof fs.statfsSync !== "function") {
    return { bytes: null, error: "当前 Node 运行时没有 statfsSync" };
  }
  try {
    const stat = fs.statfsSync(root);
    const available = Number(stat.bavail ?? stat.bfree);
    const blockSize = Number(stat.bsize);
    if (!Number.isFinite(available) || !Number.isFinite(blockSize)) {
      return { bytes: null, error: "statfs 返回的可用块或块大小不是有效数字" };
    }
    return { bytes: Math.max(0, available * blockSize), error: null };
  } catch (error) {
    return { bytes: null, error: errorMessage(error) };
  }
}

/**
 * 读取剩余空间（字节）；读取失败返回 null（调用方需看 `storageFreeSpaceReport`
 * 的 error，把读数失败显式报出来）。
 * @param {string} root
 * @returns {number | null}
 */
export function storageFreeBytes(root) {
  return storageFreeSpaceReport(root).bytes;
}

/**
 * 拼失败文案（必须带当前根 + `COMFYAPP_GENERATED_ROOT` 手动恢复出口）。
 * @param {string} reason
 * @param {string | null} root
 * @returns {string}
 */
export function storageFailureMessage(reason, root) {
  return [
    `存储根预检失败：${reason}`,
    `当前存储根：${root ?? "(无法解析)"}`,
    `手动恢复出口：设置环境变量 ${GENERATED_ROOT_ENV}=<可写本机目录> 后重新启动，或修复 data/storage.json 中的 root / previousRoots。`,
    "不会静默回退到本机默认根。",
  ].join("\n");
}

/**
 * 解析 `DATABASE_URL`（进程 env 优先，其次 `.env`，缺省 `file:./db.sqlite`），
 * 并返回其绝对路径与原始 URL。
 * @param {string} appRoot
 * @param {Record<string, string | undefined>} env
 * @returns {{ raw: string, file: string, networkPath: boolean }}
 */
function databaseLocationForPreflight(appRoot, env) {
  let raw = typeof env.DATABASE_URL === "string" ? env.DATABASE_URL.trim() : "";
  if (raw === "") {
    try {
      const parsed = parseEnvFile(fs.readFileSync(path.join(appRoot, ".env"), "utf8"));
      raw = (parsed.get("DATABASE_URL") ?? "").trim();
    } catch {
      /* catch-ignore: 缺 .env 时由环境预检单独报错，这里按默认库地址判断 */
    }
  }
  if (raw === "") {
    raw = "file:./db.sqlite";
  }
  let withoutScheme;
  let networkPath;
  if (raw.startsWith("file://")) {
    const rest = raw.slice("file://".length);
    if (rest.startsWith("/")) {
      networkPath = false;
      withoutScheme =
        process.platform === "win32" && /^\/[A-Za-z]:/.test(rest) ? rest.slice(1) : rest;
    } else {
      networkPath = true;
      withoutScheme = rest;
    }
  } else {
    withoutScheme = raw.startsWith("file:") ? raw.slice("file:".length) : raw;
    networkPath = /^(?:\\\\|\/\/)/.test(withoutScheme);
  }
  return {
    raw,
    file: path.resolve(appRoot, withoutScheme === "" ? "./db.sqlite" : withoutScheme),
    networkPath,
  };
}

/**
 * 两个路径是否相交（一个等于另一个或位于其下）。
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function pathsOverlap(a, b) {
  const relA = path.relative(a, b);
  const relB = path.relative(b, a);
  /** @param {string} rel */
  const inside = (rel) => rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  return inside(relA) || inside(relB);
}

/**
 * 存储根与本机 SQLite / `data/` 的隔离检查：共享根不能与 data/ 或
 * DATABASE_URL（SQLite 文件）相交，且 DATABASE_URL 不能是 UNC / 网络共享路径。
 * @param {string} appRoot
 * @param {string} root
 * @param {Record<string, string | undefined>} env
 * @returns {string | null} 违规原因；null 表示通过
 */
export function storageRootIsolationProblem(appRoot, root, env) {
  const dataDir = path.join(path.resolve(appRoot), "data");
  if (pathsOverlap(root, dataDir)) {
    return `存储根不能与 data/ 目录相交（data/ 必须留在本机：${dataDir}）`;
  }
  const database = databaseLocationForPreflight(path.resolve(appRoot), env);
  if (database.networkPath) {
    return `DATABASE_URL 不能是 UNC / 网络共享路径（SQLite 只能留在本机本地盘）：${database.raw}`;
  }
  if (pathsOverlap(root, database.file)) {
    return `存储根不能与 DATABASE_URL（SQLite 文件）路径相交：${database.file}`;
  }
  return null;
}

/**
 * 起服务前的存储根预检。
 *
 * 默认根缺失 / 历史未标记时自动初始化；显式配置的根（env 或 storage.json）
 * 必须已存在且带合法标记，否则阻断启动并给出回退出口。
 * @param {{ appRoot?: string, env?: Record<string, string | undefined> }} [options]
 * @returns {{
 *   ok: true,
 *   root: string,
 *   previousRoots: string[],
 *   source: "env" | "config" | "default",
 *   warnings: string[],
 *   freeBytes: number | null,
 * } | {
 *   ok: false,
 *   message: string,
 *   root: string | null,
 *   source: "env" | "config" | "default" | "unknown",
 * }}
 */
export function runStoragePreflight(options = {}) {
  const appRoot = options.appRoot ?? process.cwd();
  const env = options.env ?? process.env;
  let resolved;
  try {
    resolved = resolveGeneratedStorage(appRoot, env);
  } catch (error) {
    return {
      ok: false,
      message: storageFailureMessage(errorMessage(error), null),
      root: null,
      source: "unknown",
    };
  }
  const { root, previousRoots, source, configError } = resolved;
  /** @type {string[]} */
  const warnings = [];
  if (configError !== null) {
    warnings.push(`存储根配置告警（已按 ${GENERATED_ROOT_ENV} 运行）：${configError}`);
  }
  let stat = null;
  try {
    stat = fs.statSync(root);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      return {
        ok: false,
        message: storageFailureMessage(`无法访问存储根（${errorMessage(error)}）`, root),
        root,
        source,
      };
    }
  }
  if (source === "default") {
    try {
      if (stat !== null && !stat.isDirectory()) {
        throw new Error("默认存储根路径不是目录");
      }
      if (stat === null || !storageMarkerState(root).ok) {
        initializeStorageRoot(root, { allowNonEmpty: true });
      }
    } catch (error) {
      return {
        ok: false,
        message: storageFailureMessage(`默认存储根初始化失败（${errorMessage(error)}）`, root),
        root,
        source,
      };
    }
  } else {
    if (stat === null) {
      return {
        ok: false,
        message: storageFailureMessage("存储根不存在或挂载失联", root),
        root,
        source,
      };
    }
    if (!stat.isDirectory()) {
      return {
        ok: false,
        message: storageFailureMessage("存储根不是目录", root),
        root,
        source,
      };
    }
    const marker = storageMarkerState(root);
    if (!marker.ok) {
      const reason =
        marker.reason === "missing"
          ? `存储根未初始化（缺少 ${STORAGE_MARKER_FILE}）`
          : `存储根初始化标记无效（${marker.detail ?? "未知原因"}）`;
      return { ok: false, message: storageFailureMessage(reason, root), root, source };
    }
  }
  const isolationProblem = storageRootIsolationProblem(resolved.appRoot, root, env);
  if (isolationProblem !== null) {
    return {
      ok: false,
      message: storageFailureMessage(isolationProblem, root),
      root,
      source,
    };
  }
  try {
    probeStorageRootWritable(root);
  } catch (error) {
    return {
      ok: false,
      message: storageFailureMessage(
        `存储根不可写或同目录临时文件 fsync / 原子 rename 不可用（${errorMessage(error)}）`,
        root,
      ),
      root,
      source,
    };
  }
  const space = storageFreeSpaceReport(root);
  const freeBytes = space.bytes;
  if (space.error !== null) {
    warnings.push(`存储根可用空间读数失败：${space.error}（${root}）`);
  } else if (freeBytes !== null && freeBytes < STORAGE_MIN_FREE_BYTES) {
    const mb = Math.floor(freeBytes / (1024 * 1024));
    const needMb = Math.floor(STORAGE_MIN_FREE_BYTES / (1024 * 1024));
    return {
      ok: false,
      message: storageFailureMessage(
        `存储空间不足（可用约 ${String(mb)} MB，至少需要 ${String(needMb)} MB）`,
        root,
      ),
      root,
      source,
    };
  } else if (freeBytes !== null && freeBytes < STORAGE_WARN_FREE_BYTES) {
    const mb = Math.floor(freeBytes / (1024 * 1024));
    warnings.push(`存储根剩余空间偏低：${root} 可用约 ${String(mb)} MB`);
  }
  return { ok: true, root, previousRoots, source, warnings, freeBytes };
}
