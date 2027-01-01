// 备份清单与应用数据精确配对的**唯一实现**（纯 Node 宿主，`.mjs`）。
//
// 从 `db-backup-core.mjs` 拆出只为守住 `max-lines` 400 行硬闸：这一份只管
// 「列出认得出的备份 + 按快照键算出每份配套的应用数据目录」，与写入 / 换文件
// 那条主线各自变化。对外仍由 `db-backup-core.mjs` 转出口，既有 import 路径不变。
import fs from "node:fs";
import path from "node:path";

import { appDataNameForBackup } from "./backup-cas.mjs";
import { readBackupManifest } from "./backup-manifest.mjs";
import { backupDir, parseBackupFileName } from "./db-backup-core-parts.mjs";

/**
 * @typedef {{ name: string, file: string, size: number, at: number | null }} BackupEntry
 */

/**
 * 列出现有备份（新→旧），只含认得出的名字。
 *
 * @param {string} root 应用根
 * @returns {BackupEntry[]}
 */
export function listBackups(root) {
  const dir = backupDir(root);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  /** @type {(BackupEntry & { ordinal: number })[]} */
  const entries = [];
  for (const name of names) {
    const parsed = parseBackupFileName(name);
    if (parsed === null) {
      continue;
    }
    const file = path.join(dir, name);
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      continue; // 恰好被轮转删掉 / 读不到：不算可选备份
    }
    entries.push({ name, file, size, at: parsed.startedAt, ordinal: parsed.ordinal });
  }
  /* 与 `selectBackupsToPrune` 同一套排序：时刻新→前、同秒 ordinal 大→前、
   * 再同按名字倒序 —— 同秒 `-2` / `-3` 多份备份的顺序才有确定性。 */
  entries.sort((a, b) => {
    const at = a.at ?? 0;
    const bt = b.at ?? 0;
    if (at !== bt) {
      return bt - at;
    }
    if (a.ordinal !== b.ordinal) {
      return b.ordinal - a.ordinal;
    }
    return b.name.localeCompare(a.name);
  });
  return entries.map(({ ordinal: _ordinal, ...entry }) => entry);
}

/**
 * 逐份算出「哪一套本机应用数据与它配套」—— 配对的**唯一权威口径**。
 *
 * 视图层不再按 `YYYYMMDD-HHmmss` 子串去猜 `app-data-backup-<stamp>`（同秒
 * base 与 `-2` / `-3` 会互相串台）：这里按快照键精确算，顺序是
 *   1. 有 manifest 时读 `manifest.appData.dir`（快照发布时写死的那一套）；
 *   2. 没有 manifest（老备份 / 外部导入）时用 `appDataNameForBackup(dbName)`
 *      把同秒序号 `-n` 一起带上的精确名字；
 *   3. 校验该目录真实存在且是目录，否则视为「没有配套应用数据」。
 *
 * @param {string} root 应用根
 * @returns {(BackupEntry & { hasAppData: boolean, pairedAppDataDir: string | null })[]}
 */
export function listBackupsWithAppData(root) {
  const dir = backupDir(root);
  return listBackups(root).map((entry) => {
    const manifest = readBackupManifest(root, entry.name, { allowMissing: true });
    if (!manifest.ok) {
      /* 清单坏了不猜配对：恢复时 `requestRestore` 也会因清单校验失败拒绝这份，
       * 此时把它标成「含应用数据」只会误导。 */
      return { ...entry, hasAppData: false, pairedAppDataDir: null };
    }
    const candidate = manifest.manifest?.appData?.dir ?? appDataNameForBackup(entry.name);
    if (candidate === null) {
      return { ...entry, hasAppData: false, pairedAppDataDir: null };
    }
    try {
      return fs.statSync(path.join(dir, candidate)).isDirectory()
        ? { ...entry, hasAppData: true, pairedAppDataDir: candidate }
        : { ...entry, hasAppData: false, pairedAppDataDir: null };
    } catch {
      return { ...entry, hasAppData: false, pairedAppDataDir: null };
    }
  });
}
