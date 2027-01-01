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

import { messageOf, sha256FileSync } from "./backup-cas.mjs";

const HASH_RE = /^[0-9a-f]{64}$/;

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
