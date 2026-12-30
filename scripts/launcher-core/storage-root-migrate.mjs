/* sequential-await: 迁移逐文件复制与校验，顺序执行利于中断恢复与错误定位 */
/**
 * 存储根的一次性迁移：copy → 校验 → 原子切换 `data/storage.json` → 保留旧根只读。
 *
 * 中断安全靠三点：
 *   · 迁移目标先写标记与迁移记录（journal），配置切换永远排在全部文件校验通过之后；
 *   · 文件复制走同目录临时文件 + 原子 rename，不会在目标留下半截文件；
 *   · 重跑时内容相同的文件跳过、有迁移记录时允许修复目标里内容不同的残留文件，
 *     全部重新校验通过后才切换配置；配置已经切过则识别为已完成。
 */
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

import { pathsOverlap, storageRootIsolationProblem } from "./storage-preflight.mjs";
import {
  GENERATED_ROOT_ENV,
  STORAGE_MARKER_FILE,
  atomicWriteFileSync,
  initializeStorageRoot,
  isRecord,
  readStorageConfig,
  resolveGeneratedStorage,
  storageConfigPath,
  storageMarkerState,
} from "./storage-root.mjs";

export const STORAGE_MIGRATION_JOURNAL = ".comfyapp-storage-migration.json";
const STORAGE_MIGRATION_KIND = "comfyapp-storage-migration";
const STORAGE_MIGRATION_VERSION = 1;

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * @param {unknown} error
 * @returns {string | null}
 */
function errorCode(error) {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  const code = /** @type {{ code?: unknown }} */ (error).code;
  return typeof code === "string" ? code : null;
}

/**
 * @param {string} file
 * @returns {Promise<{ size: number, sha256: string }>}
 */
async function fileDigest(file) {
  const stat = await fs.stat(file);
  const hash = createHash("sha256");
  const stream = createReadStream(file);
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array)) {
      throw new Error(`读取文件分块失败（不是字节块）：${file}`);
    }
    hash.update(chunk);
  }
  return { size: stat.size, sha256: hash.digest("hex") };
}

/**
 * @param {string} left
 * @param {string} right
 * @returns {Promise<boolean>}
 */
async function sameFileContent(left, right) {
  const [a, b] = await Promise.all([fileDigest(left), fileDigest(right)]);
  return a.size === b.size && a.sha256 === b.sha256;
}

/**
 * 列出根下文件（相对路径），跳过初始化标记与历史迁移记录。
 * @param {string} root
 * @returns {Promise<string[]>}
 */
async function listRootFiles(root) {
  /** @type {string[]} */
  const files = [];
  /** @param {string} relDir */
  const walk = async (relDir) => {
    const dir = relDir === "" ? root : path.join(root, relDir);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (
        relDir === "" &&
        (entry.name === STORAGE_MARKER_FILE || entry.name === STORAGE_MIGRATION_JOURNAL)
      ) {
        continue;
      }
      const rel = relDir === "" ? entry.name : path.join(relDir, entry.name);
      if (entry.isDirectory()) {
        await walk(rel);
      } else if (entry.isFile()) {
        files.push(rel);
      } else {
        throw new Error(`存储迁移不支持符号链接或特殊文件：${rel}`);
      }
    }
  };
  await walk("");
  return files;
}

/**
 * 把单个文件原子复制到目标（目标目录内临时文件 + rename）。
 * @param {string} source
 * @param {string} destination
 * @returns {Promise<void>}
 */
async function copyFileAtomic(source, destination) {
  const dir = path.dirname(destination);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(destination)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2)}.tmp`,
  );
  try {
    await fs.copyFile(source, tmp);
    await fs.rename(tmp, destination);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 读取迁移记录；不存在返回 null，损坏抛错。
 * @param {string} targetRoot
 * @returns {Promise<{ from: string, to: string } | null>}
 */
async function readMigrationJournal(targetRoot) {
  const file = path.join(targetRoot, STORAGE_MIGRATION_JOURNAL);
  let raw;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return null;
    }
    throw new Error(`无法读取存储迁移记录 ${file}：${errorMessage(error)}`, { cause: error });
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`存储迁移记录不是合法 JSON（${file}）：${errorMessage(error)}`, {
      cause: error,
    });
  }
  if (!isRecord(parsed)) {
    throw new Error(`存储迁移记录格式无效：${file}`);
  }
  if (
    parsed["kind"] !== STORAGE_MIGRATION_KIND ||
    parsed["version"] !== STORAGE_MIGRATION_VERSION ||
    typeof parsed["from"] !== "string" ||
    typeof parsed["to"] !== "string"
  ) {
    throw new Error(`存储迁移记录格式无效：${file}`);
  }
  return { from: parsed["from"], to: parsed["to"] };
}

/**
 * 写迁移记录（原子写）。
 * @param {string} targetRoot
 * @param {string} from
 * @param {string} to
 * @returns {void}
 */
function writeMigrationJournal(targetRoot, from, to) {
  const payload = {
    kind: STORAGE_MIGRATION_KIND,
    version: STORAGE_MIGRATION_VERSION,
    from,
    to,
  };
  atomicWriteFileSync(
    path.join(targetRoot, STORAGE_MIGRATION_JOURNAL),
    `${JSON.stringify(payload, null, 2)}\n`,
  );
}

/**
 * 读取配置原始对象（保留未知字段）；不存在返回空对象。
 * @param {string} appRoot
 * @returns {Promise<Record<string, unknown>>}
 */
async function readRawConfigObject(appRoot) {
  const file = storageConfigPath(appRoot);
  try {
    const raw = await fs.readFile(file, "utf8");
    /** @type {unknown} */
    const parsed = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return {};
    }
    throw new Error(`无法读取存储根配置 ${file}：${errorMessage(error)}`, { cause: error });
  }
}

/**
 * 校验迁移目标：必须已存在且是目录；空目录补标记，非空未标记拒绝。
 * @param {string} targetRoot
 * @returns {Promise<void>}
 */
async function prepareMigrationTarget(targetRoot) {
  let stat;
  try {
    stat = await fs.stat(targetRoot);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw new Error(`迁移目标根不存在：${targetRoot}（请先创建挂载目录，不会自动在本机新建）`, {
        cause: error,
      });
    }
    throw new Error(`无法访问迁移目标根 ${targetRoot}：${errorMessage(error)}`, { cause: error });
  }
  if (!stat.isDirectory()) {
    throw new Error(`迁移目标根不是目录：${targetRoot}`);
  }
  const marker = storageMarkerState(targetRoot);
  if (marker.ok) {
    return;
  }
  if (marker.reason === "invalid") {
    throw new Error(`迁移目标根初始化标记无效：${marker.detail ?? "未知原因"}`);
  }
  initializeStorageRoot(targetRoot, { allowNonEmpty: false });
}

/**
 * 一次性迁移主存储根。
 *
 * @param {{
 *   appRoot?: string,
 *   root: string,
 *   sourceRoot?: string | undefined,
 *   env?: Record<string, string | undefined>,
 * }} options
 * @returns {Promise<{
 *   status: "migrated" | "already-migrated",
 *   root: string,
 *   previousRoots: string[],
 *   copied: number,
 *   skipped: number,
 *   verified: number,
 *   warnings: string[],
 * }>}
 */
export async function migrateStorageRoot(options) {
  const appRoot = path.resolve(options.appRoot ?? process.cwd());
  const env = options.env ?? process.env;
  if (typeof options.root !== "string" || options.root.trim() === "") {
    throw new Error("必须指定迁移目标根（--root）");
  }
  const targetRoot = path.resolve(appRoot, options.root.trim());
  const configInfo = readStorageConfig(appRoot);
  if (configInfo.error !== null) {
    throw new Error(`${configInfo.error}；请先修复配置再迁移`);
  }
  const configuredRoot =
    configInfo.config.root === null
      ? path.resolve(appRoot, "generated")
      : path.resolve(appRoot, configInfo.config.root);
  const configuredPrevious = configInfo.config.previousRoots.map((item) =>
    path.resolve(appRoot, item),
  );
  let sourceRoot;
  if (typeof options.sourceRoot === "string" && options.sourceRoot.trim() !== "") {
    sourceRoot = path.resolve(appRoot, options.sourceRoot.trim());
  } else {
    const envRaw = env[GENERATED_ROOT_ENV];
    if (typeof envRaw === "string" && envRaw.trim() !== "") {
      throw new Error(
        `${GENERATED_ROOT_ENV} 当前覆盖了主存储根，切换 data/storage.json 不会生效；` +
          "请先取消该环境变量，或用 --from 显式指定迁移来源",
      );
    }
    const resolved = resolveGeneratedStorage(appRoot, env);
    sourceRoot = resolved.root;
  }
  if (sourceRoot === targetRoot) {
    if (configuredRoot === targetRoot && configuredPrevious.length > 0) {
      return finishAlreadyMigrated(targetRoot, configuredPrevious);
    }
    throw new Error(`迁移目标根与当前主根相同：${targetRoot}`);
  }
  if (configuredRoot === targetRoot && configuredPrevious.includes(sourceRoot)) {
    return finishAlreadyMigrated(targetRoot, configuredPrevious);
  }
  let sourceStat;
  try {
    sourceStat = await fs.stat(sourceRoot);
  } catch (error) {
    throw new Error(`当前主存储根不存在或不可访问（${sourceRoot}）：${errorMessage(error)}`, {
      cause: error,
    });
  }
  if (!sourceStat.isDirectory()) {
    throw new Error(`当前主存储根不是目录：${sourceRoot}`);
  }
  if (pathsOverlap(sourceRoot, targetRoot)) {
    throw new Error(`迁移目标根不能与当前主根相互包含：${sourceRoot} ↔ ${targetRoot}`);
  }
  const isolationProblem = storageRootIsolationProblem(appRoot, targetRoot, env);
  if (isolationProblem !== null) {
    throw new Error(isolationProblem);
  }
  await prepareMigrationTarget(targetRoot);
  const existingJournal = await readMigrationJournal(targetRoot);
  if (existingJournal !== null) {
    if (existingJournal.from !== sourceRoot || existingJournal.to !== targetRoot) {
      throw new Error(
        `迁移目标根存在其他迁移记录（${existingJournal.from} → ${existingJournal.to}），拒绝混用`,
      );
    }
  }
  const allowRepair = existingJournal !== null;
  const files = await listRootFiles(sourceRoot);
  if (!allowRepair) {
    for (const rel of files) {
      const source = path.join(sourceRoot, rel);
      const destination = path.join(targetRoot, rel);
      let exists = true;
      try {
        await fs.stat(destination);
      } catch (error) {
        if (errorCode(error) === "ENOENT") {
          exists = false;
        } else {
          throw error;
        }
      }
      if (exists && !(await sameFileContent(source, destination))) {
        throw new Error(`迁移目标已有同名但内容不同的文件，拒绝覆盖：${rel}`);
      }
    }
    writeMigrationJournal(targetRoot, sourceRoot, targetRoot);
  }
  let copied = 0;
  let skipped = 0;
  for (const rel of files) {
    const source = path.join(sourceRoot, rel);
    const destination = path.join(targetRoot, rel);
    let exists = true;
    try {
      await fs.stat(destination);
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        exists = false;
      } else {
        throw error;
      }
    }
    if (exists && (await sameFileContent(source, destination))) {
      skipped += 1;
      continue;
    }
    await copyFileAtomic(source, destination);
    copied += 1;
  }
  for (const rel of files) {
    const source = path.join(sourceRoot, rel);
    const destination = path.join(targetRoot, rel);
    let targetDigest;
    try {
      targetDigest = await fileDigest(destination);
    } catch (error) {
      throw new Error(`迁移校验失败：目标缺文件 ${rel}（${errorMessage(error)}）`, {
        cause: error,
      });
    }
    const sourceDigest = await fileDigest(source);
    if (targetDigest.size !== sourceDigest.size || targetDigest.sha256 !== sourceDigest.sha256) {
      throw new Error(`迁移校验失败：${rel} 内容不一致（主根未切换）`);
    }
  }
  /** @type {string[]} */
  const nextPrevious = [];
  for (const prev of configuredPrevious) {
    if (prev !== targetRoot && prev !== sourceRoot && !nextPrevious.includes(prev)) {
      nextPrevious.push(prev);
    }
  }
  nextPrevious.push(sourceRoot);
  const rawConfig = await readRawConfigObject(appRoot);
  const nextConfig = {
    ...rawConfig,
    root: targetRoot,
    previousRoots: nextPrevious,
  };
  atomicWriteFileSync(storageConfigPath(appRoot), `${JSON.stringify(nextConfig, null, 2)}\n`);
  const warnings = [];
  try {
    await fs.rm(path.join(targetRoot, STORAGE_MIGRATION_JOURNAL), { force: true });
  } catch (error) {
    warnings.push(`迁移记录清理失败（不影响主根切换）：${errorMessage(error)}`);
  }
  return {
    status: "migrated",
    root: targetRoot,
    previousRoots: nextPrevious,
    copied,
    skipped,
    verified: files.length,
    warnings,
  };
}

/**
 * 已经切到目标根时的幂等出口：清掉遗留迁移记录并返回同一结论。
 * @param {string} targetRoot
 * @param {string[]} previousRoots
 * @returns {Promise<{
 *   status: "already-migrated",
 *   root: string,
 *   previousRoots: string[],
 *   copied: number,
 *   skipped: number,
 *   verified: number,
 *   warnings: string[],
 * }>}
 */
async function finishAlreadyMigrated(targetRoot, previousRoots) {
  const warnings = [];
  const marker = storageMarkerState(targetRoot);
  if (!marker.ok) {
    throw new Error(`目标根已配置但初始化标记无效：${marker.detail ?? "未知原因"}`);
  }
  try {
    await fs.rm(path.join(targetRoot, STORAGE_MIGRATION_JOURNAL), { force: true });
  } catch (error) {
    warnings.push(`迁移记录清理失败：${errorMessage(error)}`);
  }
  return {
    status: "already-migrated",
    root: targetRoot,
    previousRoots,
    copied: 0,
    skipped: 0,
    verified: 0,
    warnings,
  };
}
