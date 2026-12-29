/**
 * 共享存储根（产物根）的解析、初始化标记与启动预检 —— 纯 Node 地基。
 *
 * 这一份同时被两处加载：
 *   · Next / 执行器宿主经 `src/lib/media/output-paths.ts` 使用 `resolveGeneratedStorage()`
 *     得到主根与只读 `previousRoots`；
 *   · 启动编排器经 `scripts/launcher-core/preflight.mjs` 使用
 *     `storage-preflight.mjs` 的 `runStoragePreflight()` 在起服务之前检查挂载、标记、
 *     可写、原子 rename 与剩余空间。
 *
 * 解析优先级只在这里定义一次：
 *   `COMFYAPP_GENERATED_ROOT` > `<appRoot>/data/storage.json`（`root` / `previousRoots`）
 *   > `<appRoot>/generated`。相对路径一律按 `appRoot` 解析。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

export const GENERATED_ROOT_ENV = "COMFYAPP_GENERATED_ROOT";
export const STORAGE_MARKER_FILE = ".comfyapp-storage.json";
export const STORAGE_MARKER_KIND = "comfyapp-storage";
export const STORAGE_MARKER_VERSION = 1;
export const STORAGE_CONFIG_SEGMENTS = ["data", "storage.json"];

/** 低于该值直接阻止启动（避免产物写到一半把盘撑满）。 */
export const STORAGE_MIN_FREE_BYTES = 512 * 1024 * 1024;
/** 低于该值只告警，仍允许启动。 */
export const STORAGE_WARN_FREE_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * 把任意错误收成一行可读文本。
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * 读取可失败操作的 errno code（不是对象或没有 code 返回 null）。
 * @param {unknown} error
 * @returns {string | null}
 */
export function errorCode(error) {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  const code = /** @type {{ code?: unknown }} */ (error).code;
  return typeof code === "string" ? code : null;
}

/**
 * 是否普通对象（不是 null / 数组）。
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 存储根配置文件路径。
 * @param {string} [appRoot]
 * @returns {string}
 */
export function storageConfigPath(appRoot = process.cwd()) {
  return path.join(path.resolve(appRoot), ...STORAGE_CONFIG_SEGMENTS);
}

/**
 * 初始化标记文件路径。
 * @param {string} root
 * @returns {string}
 */
export function storageMarkerPath(root) {
  return path.join(root, STORAGE_MARKER_FILE);
}

/**
 * 读取 `<appRoot>/data/storage.json`。
 *
 * 缺文件是正常形态（返回 `exists: false`、无 error）；存在但读不了 / 不是合法 JSON /
 * 字段形状不对则把原因放在 `error`，由调用方决定是阻断还是按 env 覆盖继续。
 * @param {string} [appRoot]
 * @returns {{
 *   file: string,
 *   exists: boolean,
 *   config: { root: string | null, previousRoots: string[] },
 *   error: string | null,
 * }}
 */
export function readStorageConfig(appRoot = process.cwd()) {
  const file = storageConfigPath(appRoot);
  const empty = { root: null, previousRoots: [] };
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { file, exists: false, config: empty, error: null };
    }
    return {
      file,
      exists: false,
      config: empty,
      error: `无法读取存储根配置 ${file}：${errorMessage(error)}`,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      file,
      exists: true,
      config: empty,
      error: `存储根配置不是合法 JSON（${file}）：${errorMessage(error)}`,
    };
  }
  if (!isRecord(parsed)) {
    return {
      file,
      exists: true,
      config: empty,
      error: `存储根配置必须是 JSON 对象（${file}）`,
    };
  }
  let root = null;
  if (parsed["root"] !== undefined && parsed["root"] !== null) {
    if (typeof parsed["root"] !== "string") {
      return {
        file,
        exists: true,
        config: empty,
        error: `存储根配置 root 必须是字符串（${file}）`,
      };
    }
    const trimmed = parsed["root"].trim();
    if (trimmed !== "") {
      root = trimmed;
    }
  }
  /** @type {string[]} */
  const previousRoots = [];
  if (parsed["previousRoots"] !== undefined && parsed["previousRoots"] !== null) {
    if (
      !Array.isArray(parsed["previousRoots"]) ||
      parsed["previousRoots"].some((item) => typeof item !== "string")
    ) {
      return {
        file,
        exists: true,
        config: empty,
        error: `存储根配置 previousRoots 必须是字符串数组（${file}）`,
      };
    }
    for (const item of parsed["previousRoots"]) {
      const trimmed = item.trim();
      if (trimmed !== "" && !previousRoots.includes(trimmed)) {
        previousRoots.push(trimmed);
      }
    }
  }
  return { file, exists: true, config: { root, previousRoots }, error: null };
}

/**
 * 解析有效存储根与只读回退根。
 *
 * env 覆盖存在时即使 `data/storage.json` 坏了也以 env 为准（手动恢复出口），
 * 但把配置错误放在 `configError` 里供预检告警；env 不存在而配置坏了则抛错，
 * 绝不静默回退默认根。
 * @param {string} [appRoot]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{
 *   root: string,
 *   previousRoots: string[],
 *   source: "env" | "config" | "default",
 *   appRoot: string,
 *   configFile: string,
 *   configError: string | null,
 * }}
 */
export function resolveGeneratedStorage(appRoot = process.cwd(), env = process.env) {
  const appRootAbs = path.resolve(appRoot);
  const envRaw = env[GENERATED_ROOT_ENV];
  const override = typeof envRaw === "string" ? envRaw.trim() : "";
  const configInfo = readStorageConfig(appRootAbs);
  if (override === "" && configInfo.error !== null) {
    const error = new Error(
      `${configInfo.error}。存储根无法解析，不会静默回退本机默认根；` +
        `修复配置或设置 ${GENERATED_ROOT_ENV}=<可用目录> 手动恢复`,
    );
    /** @type {Error & { code?: string }} */ (error).code = "STORAGE_CONFIG_INVALID";
    throw error;
  }
  let root;
  /** @type {"env" | "config" | "default"} */
  let source;
  if (override === "") {
    if (configInfo.config.root === null) {
      root = path.resolve(appRootAbs, "generated");
      source = "default";
    } else {
      root = path.resolve(appRootAbs, configInfo.config.root);
      source = "config";
    }
  } else {
    root = path.resolve(appRootAbs, override);
    source = "env";
  }
  /** @type {string[]} */
  const previousRoots = [];
  for (const item of configInfo.config.previousRoots) {
    const abs = path.resolve(appRootAbs, item);
    if (abs !== root && !previousRoots.includes(abs)) {
      previousRoots.push(abs);
    }
  }
  return {
    root,
    previousRoots,
    source,
    appRoot: appRootAbs,
    configFile: configInfo.file,
    configError: configInfo.error,
  };
}

/**
 * 同目录临时文件 + 原子 rename 写入。失败时清理临时文件并抛回原错误。
 * @param {string} file
 * @param {string | Uint8Array} data
 * @param {BufferEncoding} [encoding]
 * @returns {void}
 */
export function atomicWriteFileSync(file, data, encoding = "utf8") {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(file);
  const tmp = path.join(
    dir,
    `.${base}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    if (typeof data === "string") {
      fs.writeFileSync(tmp, data, { encoding, flag: "wx" });
    } else {
      fs.writeFileSync(tmp, data, { flag: "wx" });
    }
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* catch-ignore: 临时文件清理失败不覆盖原错误 */
    }
    throw error;
  }
}

/**
 * 同目录临时文件 + 原子 rename 的异步写入（服务端大文件 / 产物写入用）。
 * 失败时清理临时文件并抛回原错误。
 * @param {string} file
 * @param {string | Uint8Array} data
 * @param {BufferEncoding} [encoding]
 * @returns {Promise<void>}
 */
export async function atomicWriteFile(file, data, encoding = "utf8") {
  const dir = path.dirname(file);
  await fs.promises.mkdir(dir, { recursive: true });
  const base = path.basename(file);
  const tmp = path.join(
    dir,
    `.${base}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    if (typeof data === "string") {
      await fs.promises.writeFile(tmp, data, { encoding, flag: "wx" });
    } else {
      await fs.promises.writeFile(tmp, data, { flag: "wx" });
    }
    await fs.promises.rename(tmp, file);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 同目录临时文件 + 原子 rename 的异步复制。
 * @param {string} source
 * @param {string} destination
 * @returns {Promise<void>}
 */
export async function atomicCopyFile(source, destination) {
  const dir = path.dirname(destination);
  await fs.promises.mkdir(dir, { recursive: true });
  const base = path.basename(destination);
  const tmp = path.join(
    dir,
    `.${base}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    await fs.promises.copyFile(source, tmp);
    await fs.promises.rename(tmp, destination);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 读取初始化标记状态。
 * @param {string} root
 * @returns {{ ok: boolean, reason: "ok" | "missing" | "invalid", detail: string | null }}
 */
export function storageMarkerState(root) {
  const marker = storageMarkerPath(root);
  let raw;
  try {
    raw = fs.readFileSync(marker, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { ok: false, reason: "missing", detail: `缺少 ${STORAGE_MARKER_FILE}` };
    }
    return { ok: false, reason: "invalid", detail: `标记不可读：${errorMessage(error)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, reason: "invalid", detail: `标记不是合法 JSON：${errorMessage(error)}` };
  }
  if (
    !isRecord(parsed) ||
    parsed["kind"] !== STORAGE_MARKER_KIND ||
    parsed["version"] !== STORAGE_MARKER_VERSION
  ) {
    return {
      ok: false,
      reason: "invalid",
      detail: `标记 kind/version 与当前版本不符（期望 ${STORAGE_MARKER_KIND} v${String(STORAGE_MARKER_VERSION)}）`,
    };
  }
  return { ok: true, reason: "ok", detail: null };
}

/**
 * 写初始化标记（原子写）。
 * @param {string} root
 * @returns {void}
 */
export function writeStorageMarker(root) {
  const payload = { kind: STORAGE_MARKER_KIND, version: STORAGE_MARKER_VERSION };
  atomicWriteFileSync(storageMarkerPath(root), `${JSON.stringify(payload, null, 2)}\n`);
}

/**
 * 初始化存储根：空目录 / 不存在可创建并写标记；非空未标记目录默认拒绝。
 *
 * 仅默认根（应用自己的 `<appRoot>/generated`，历史数据可能已存在）由预检传
 * `allowNonEmpty: true` 补标记；显式配置或迁移目标必须为空或已有合法标记。
 * @param {string} root
 * @param {{ allowNonEmpty?: boolean }} [options]
 * @returns {{ root: string, created: boolean, initialized: boolean }}
 */
export function initializeStorageRoot(root, options = {}) {
  const abs = path.resolve(root);
  let stat = null;
  try {
    stat = fs.statSync(abs);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw new Error(`无法访问存储根 ${abs}：${errorMessage(error)}`, { cause: error });
    }
  }
  if (stat === null) {
    fs.mkdirSync(abs, { recursive: true });
    writeStorageMarker(abs);
    return { root: abs, created: true, initialized: true };
  }
  if (!stat.isDirectory()) {
    throw new Error(`存储根不是目录：${abs}`);
  }
  const marker = storageMarkerState(abs);
  if (marker.ok) {
    return { root: abs, created: false, initialized: true };
  }
  if (marker.reason === "invalid") {
    throw new Error(`存储根初始化标记无效（${abs}）：${marker.detail ?? "未知原因"}`);
  }
  const entries = fs.readdirSync(abs);
  if (entries.length > 0 && options.allowNonEmpty !== true) {
    throw new Error(
      `存储根未初始化：${abs} 是非空目录且缺少 ${STORAGE_MARKER_FILE}，拒绝直接写入任意非空未标记目录；` +
        "请选择空目录或用迁移流程把现有产物迁入并初始化",
    );
  }
  writeStorageMarker(abs);
  return { root: abs, created: false, initialized: true };
}
