// 本机应用数据备份目录的**逐文件清单**（名字 / 字节 / sha256）与实物比对（纯 Node 宿主，`.mjs`）。
//
// 为什么要有这一层：应用数据那一半原先只有「目录名存在」这一级守卫 —— 目录被清空、
// 少了一份、同大小改过内容，恢复都照样返回成功，日志写「本机应用数据已随同恢复」。
// 数据库那半早有清单 + 逐 blob 校验（`backup-manifest.mjs` / `backup-cas.mjs`），
// 这一层把应用数据补齐到同一档：备份时记逐文件清单，恢复前拿目录实物逐项比对。
//
// 放在独立模块而不是塞进任一侧：两边都要用它（`app-data-backup.mjs` 写清单与恢复，
// `backup-manifest.mjs` 校验清单），共享一份实现，且不制造互相 import 的环。
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { messageOf, sha256FileSync } from "./backup-cas.mjs";

const HASH_RE = /^[0-9a-f]{64}$/;

/**
 * 机器本地文件（`data/` 顶层）：只属于**当前这台机器**，不能随备份跨机搬。
 *
 * `storage.json` 记的是本机存储根（`root` / `previousRoots` 是本机路径），
 * 恢复成另一台机器的旧路径会让素材根与实物错位，下次启动还会被存储根预检直接阻断
 * （根不存在 / 无初始化标记）。所以：备份不收它、恢复也跳过它（老备份套里躺着的那份
 * 同样跳过），目标机自己的配置原样留着。
 */
export const MACHINE_LOCAL_APP_DATA_FILES = ["storage.json"];

/** 应用设置文件名（`data/app-settings.json`）：备份照收，恢复时机器本地键取目标机当前值。 */
export const APP_SETTINGS_FILE = "app-settings.json";

/**
 * `app-settings.json` 里只属于当前机器的键：指向本机安装路径的设置项。
 *
 * 键名来自 `src/lib/app-settings/index.ts` 的 `AppSettings`（纯 TS 模块，`.mjs` 引不到），
 * 两边同名漂了就靠 `tests/app-data-backup.test.ts` 的那条对账用例拦下。
 */
export const MACHINE_LOCAL_SETTING_KEYS = ["blenderPath", "comfyCliPython", "comfyuiPath"];

/** 读 JSON 对象文件（读不到 / 不是对象 ⇒ null）。 @param {string} file @returns {Record<string, unknown> | null} */
export function readJsonObject(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return /** @type {Record<string, unknown>} */ (parsed);
  } catch {
    /* catch-ignore: 读不到 / 不是合法 JSON ⇒ 当「没有可合并的当前设置」处理，恢复照常进行 */
    return null;
  }
}

/**
 * 把备份里的 `app-settings.json` 正文按「目标机当前的机器本地键优先」合并后写回。
 *
 * 恢复回来的设置里 `comfyuiPath` / `comfyCliPython` / `blenderPath` 指向的是**备份那台机器**
 * 的安装路径：照抄进去，目标机从此找不到 ComfyUI、出图必失败，而界面上看不出原因。
 * 所以：先摘掉备份里的这几个键，再叠上目标机当前文件里的同名键（没有就留空，走默认值）。
 * 备份正文不是合法对象时退回原样拷贝（此时没有可合并的字段，不猜）。
 *
 * @param {string} backupText 备份件正文
 * @param {Record<string, unknown> | null} currentSettings 目标机当前的设置对象
 * @returns {string}
 */
export function mergeLocalSettingKeys(backupText, currentSettings) {
  let backup;
  try {
    backup = JSON.parse(backupText);
  } catch {
    /* catch-ignore: 备份件不是合法 JSON ⇒ 原样拷回，不猜它的形状 */
    return backupText;
  }
  if (typeof backup !== "object" || backup === null || Array.isArray(backup)) {
    return backupText;
  }
  const source = /** @type {Record<string, unknown>} */ (backup);
  const localKeys = new Set(MACHINE_LOCAL_SETTING_KEYS);
  /** @type {Record<string, unknown>} */
  const merged = {};
  for (const [key, value] of Object.entries(source)) {
    if (!localKeys.has(key)) {
      merged[key] = value;
    }
  }
  let changed = MACHINE_LOCAL_SETTING_KEYS.some((key) => source[key] !== undefined);
  for (const key of MACHINE_LOCAL_SETTING_KEYS) {
    const target = currentSettings === null ? undefined : currentSettings[key];
    if (target === undefined) {
      continue;
    }
    merged[key] = target;
    if (target !== source[key]) {
      changed = true;
    }
  }
  /* 没有任何机器本地键要换 ⇒ 原样拷回（不为了重排格式动这份文件）。 */
  return changed ? `${JSON.stringify(merged, null, 2)}\n` : backupText;
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 读一个应用数据目录的逐文件清单：**只收顶层普通文件**（与 `listAppDataFiles` 同口径），
 * 出现目录 / 符号链接等非普通文件项直接判失败 —— 备份套里不该有它们，出现了就是坏件。
 *
 * @param {string} dir 应用数据目录
 * @returns {{ ok: true, entries: { name: string, bytes: number, sha256: string }[] }
 *          | { ok: false, reason: string }}
 */
export function readAppDataEntries(dir) {
  let dirents;
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return { ok: false, reason: `读不到目录（${dir}）：${messageOf(error)}` };
  }
  /** @type {{ name: string, bytes: number, sha256: string }[]} */
  const entries = [];
  for (const dirent of dirents) {
    if (!dirent.isFile()) {
      return { ok: false, reason: `目录里有非普通文件项：${dirent.name}` };
    }
    const file = path.join(dir, dirent.name);
    let bytes;
    let sha256;
    try {
      bytes = fs.statSync(file).size;
      sha256 = sha256FileSync(file);
    } catch (error) {
      return { ok: false, reason: `读取失败（${dirent.name}）：${messageOf(error)}` };
    }
    entries.push({ name: dirent.name, bytes, sha256 });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, entries };
}

/**
 * 校验 manifest.appData.entries 的形状。缺失（旧清单）⇒ `ok: true, value: null`，
 * 由比对那一侧降级成「数量 + 总大小」判据（没有哈希可比，其余照判）。
 *
 * @param {unknown} value
 * @returns {{ ok: true, value: { name: string, bytes: number, sha256: string }[] | null }
 *          | { ok: false, reason: string }}
 */
export function validateAppDataEntries(value) {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (!Array.isArray(value)) {
    return { ok: false, reason: "manifest.appData.entries 不是数组" };
  }
  /** @type {{ name: string, bytes: number, sha256: string }[]} */
  const entries = [];
  const seen = new Set();
  for (const item of value) {
    if (!isRecord(item)) {
      return { ok: false, reason: "manifest.appData.entries 含非对象条目" };
    }
    const name = item["name"];
    if (typeof name !== "string" || name === "" || name !== path.basename(name)) {
      return { ok: false, reason: `manifest.appData.entries 含非法文件名：${String(name)}` };
    }
    if (seen.has(name)) {
      return { ok: false, reason: `manifest.appData.entries 含重复文件名：${name}` };
    }
    const bytes = item["bytes"];
    if (!Number.isInteger(bytes) || Number(bytes) < 0) {
      return { ok: false, reason: `manifest.appData.entries 含非法大小：${name}` };
    }
    const sha256 = item["sha256"];
    if (typeof sha256 !== "string" || !HASH_RE.test(sha256)) {
      return { ok: false, reason: `manifest.appData.entries 含非法哈希：${name}` };
    }
    seen.add(name);
    entries.push({ name, bytes: Number(bytes), sha256 });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, value: entries };
}

/**
 * @typedef {{ dir?: string, files?: number, bytes?: number,
 *   entries?: { name: string, bytes: number, sha256: string }[] | null }} AppDataExpectation
 */

/**
 * 拿目录实物与清单逐项比对。
 *
 * 三档判据（严格度依次降级，取决于清单里有什么）：
 *   · 有 `entries` ⇒ 文件名集合、每份字节数与 sha256 全部逐项相等（最严）；
 *   · 只有 `files` / `bytes`（旧清单）⇒ 数量与总字节数相等（没有哈希可比）；
 *   · 什么都没有 ⇒ 仍然要求目录非空（空目录不是一份备份）。
 *
 * @param {string} dir 备份套目录
 * @param {AppDataExpectation | null} expected 清单里的期望值
 * @returns {{ ok: true, entries: { name: string, bytes: number, sha256: string }[] }
 *          | { ok: false, reason: string }}
 */
export function verifyAppDataBackupDir(dir, expected) {
  const actual = readAppDataEntries(dir);
  if (!actual.ok) {
    return actual;
  }
  const real = actual.entries;
  if (real.length === 0) {
    return { ok: false, reason: "备份目录里一个文件都没有" };
  }
  const wanted = expected?.entries ?? null;
  if (wanted !== null) {
    return compareEntries(real, wanted);
  }
  const wantFiles = expected?.files ?? 0;
  const wantBytes = expected?.bytes ?? 0;
  const totalBytes = real.reduce((sum, entry) => sum + entry.bytes, 0);
  if (wantFiles > 0 && real.length !== wantFiles) {
    return {
      ok: false,
      reason: `文件数不符：清单 ${String(wantFiles)}，实际 ${String(real.length)}`,
    };
  }
  if (wantBytes > 0 && totalBytes !== wantBytes) {
    return {
      ok: false,
      reason: `总大小不符：清单 ${String(wantBytes)}，实际 ${String(totalBytes)}`,
    };
  }
  return { ok: true, entries: real };
}

/**
 * 逐文件清单比对（名字 / 字节 / sha256 全等，且两边集合一致）。
 * @param {{ name: string, bytes: number, sha256: string }[]} actual
 * @param {{ name: string, bytes: number, sha256: string }[]} wanted
 * @returns {{ ok: true, entries: { name: string, bytes: number, sha256: string }[] }
 *          | { ok: false, reason: string }}
 */
function compareEntries(actual, wanted) {
  /** @type {Map<string, { name: string, bytes: number, sha256: string }>} */
  const byName = new Map(actual.map((entry) => [entry.name, entry]));
  const wantedNames = new Set(wanted.map((entry) => entry.name));
  for (const entry of wanted) {
    const got = byName.get(entry.name);
    if (got === undefined) {
      return { ok: false, reason: `缺少文件：${entry.name}` };
    }
    if (got.bytes !== entry.bytes) {
      return {
        ok: false,
        reason: `大小不符：${entry.name}（清单 ${String(entry.bytes)}，实际 ${String(got.bytes)}）`,
      };
    }
    if (got.sha256 !== entry.sha256) {
      return { ok: false, reason: `内容哈希不符：${entry.name}` };
    }
  }
  for (const entry of actual) {
    if (!wantedNames.has(entry.name)) {
      return { ok: false, reason: `多出文件：${entry.name}` };
    }
  }
  if (actual.length !== wanted.length) {
    return {
      ok: false,
      reason: `文件数不符：清单 ${String(wanted.length)}，实际 ${String(actual.length)}`,
    };
  }
  return { ok: true, entries: actual };
}

/** 把已校验的那批文件从备份套拷进 `data/`（跳过机器本地文件、合并设置里的本机键）
/**
 * 把已校验的那批文件从备份套拷进 `data/`，**跳过机器本地文件**（`storage.json`），
 * `app-settings.json` 走「本机当前值优先」的合并。
 *
 * 逐份「同目录临时名 → rename」：中途失败时不会在 `data/` 落下半份文件
 * （回滚由调用方按退路目录做，见 `rollbackAppData`）。
 *
 * @param {string} source 备份套目录
 * @param {{ name: string }[]} entries 清单
 * @param {string} dataDir 目标 `data/`
 * @param {Record<string, unknown> | null} currentSettings 目标机当前的设置对象
 * @returns {{ ok: true, files: number, skipped: string[] }
 *          | { ok: false, reason: string, written: string[] }}
 */
export function applyAppDataEntries(source, entries, dataDir, currentSettings) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (error) {
    return { ok: false, reason: `建不了 data/ 目录：${messageOf(error)}`, written: [] };
  }
  /** @type {string[]} */
  const written = [];
  /** @type {string[]} */
  const skipped = [];
  let files = 0;
  for (const entry of entries) {
    if (MACHINE_LOCAL_APP_DATA_FILES.includes(entry.name)) {
      skipped.push(entry.name);
      continue;
    }
    const target = path.join(dataDir, entry.name);
    const temp = path.join(dataDir, `.${entry.name}.${process.pid}.${Date.now()}.partial`);
    try {
      if (entry.name === APP_SETTINGS_FILE) {
        const backupText = fs.readFileSync(path.join(source, entry.name), "utf8");
        fs.writeFileSync(temp, mergeLocalSettingKeys(backupText, currentSettings), "utf8");
      } else {
        fs.copyFileSync(path.join(source, entry.name), temp);
      }
      fs.renameSync(temp, target);
      written.push(entry.name);
      files += 1;
    } catch (error) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        /* catch-ignore: 临时件清理失败不覆盖原错误 */
      }
      return { ok: false, reason: `复制 ${entry.name} 失败：${messageOf(error)}`, written };
    }
  }
  return { ok: true, files, skipped };
}

/**
 * 恢复失败时把 `data/` 退回恢复前的样子。
 *
 * **只动这次真的写过的那几份**（`written`）：退路里有的一律拷回，退路里没有的
 * （= 备份里新多出来的那份）删掉。按名单收，不按 `readdirSync` 收 —— 那会把
 * `data/backups/` 这类与本次恢复无关的目录一起卷进来。
 *
 * @param {string} safety 退路目录（恢复前 `data/` 顶层文件的副本）
 * @param {string} dataDir 目标 `data/`
 * @param {string[]} written 这次已经落进 `data/` 的文件名
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function rollbackAppData(safety, dataDir, written) {
  try {
    const saved = new Set(fs.readdirSync(safety));
    for (const name of written) {
      if (saved.has(name)) {
        fs.copyFileSync(path.join(safety, name), path.join(dataDir, name));
      } else {
        fs.rmSync(path.join(dataDir, name), { force: true });
      }
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}

/**
 * 拿清单里的 `appData` 段校验备份库里那个目录的实物（`validateBackupManifest` 用）。
 * 目录名以清单为准，实物与清单不一致就返回原因。
 *
 * @param {string} root 应用根
 * @param {{ dir: string, files?: number, bytes?: number,
 *           entries?: { name: string, bytes: number, sha256: string }[] | null } | null} expected 清单里的那一段
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function verifyManifestAppData(root, expected) {
  if (expected === null) {
    return { ok: true };
  }
  const dir = path.join(root, "data", "backups", expected.dir);
  const verified = verifyAppDataBackupDir(dir, expected);
  if (!verified.ok) {
    return { ok: false, reason: `快照的应用数据（${expected.dir}）与清单不符：${verified.reason}` };
  }
  return { ok: true };
}

/** 清单里的应用数据段：`entries` 只留 `name/bytes/sha256` 三格（构造 manifest 用）。
 *  @param {{name:string,files:number,bytes:number,entries:{name:string,bytes:number,sha256:string}[]}|null} appData
 *  @returns {{dir:string,files:number,bytes:number,
 *             entries:{name:string,bytes:number,sha256:string}[]}|null} */
export function appDataOf(appData) {
  if (appData === null) {
    return null;
  }
  const entries = appData.entries.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }));
  return { dir: appData.name, files: appData.files, bytes: appData.bytes, entries };
}

/** 把已校验的 appData 段收成标准形状（`files` / `bytes` 缺省按 0）。
 *  @param {Record<string, unknown>} appData 清单里的那一格
 *  @param {{ name: string, bytes: number, sha256: string }[] | null} entries 已校验的逐文件清单
 *  @returns {{ dir: string, files: number, bytes: number,
 *             entries: { name: string, bytes: number, sha256: string }[] | null }} */
export function appDataSectionOf(appData, entries) {
  /** 整数格（缺省 / 非整数按 0）。 @param {string} key @returns {number} */
  const int = (key) => (Number.isInteger(appData[key]) ? Number(appData[key]) : 0);
  return { dir: String(appData["dir"]), files: int("files"), bytes: int("bytes"), entries };
}
