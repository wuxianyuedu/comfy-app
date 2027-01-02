// 本机应用数据（`data/` 顶层文件）的**备份 / 恢复 / 导入**实现（ISSUE #3732）。
//
// #3732 之前，设置页的备份只覆盖数据库（`VACUUM INTO` 的单文件快照）；
// 本机应用数据（`data/` 下的应用设置、模式契约本机覆盖、侧栏行为、密钥文件等）
// 不在备份范围内——换机器 / 回滚时它们就丢了。本模块把这一块补上：
//
//   · **备份**：把 `data/` 顶层文件（排除 `backups/` 与机器本地文件）拷进
//     `data/backups/app-data-backup-<时刻>/`，与同刻的数据库快照配成一套；
//   · **恢复**：沿用「两步制」——点按钮只写标记，真正覆盖发生在下次启动
//     （应用没在跑）。覆盖前把当前的 `data/` 文件先存一份退路；
//   · **导入**：从用户指定的目录把备份件拷回 `data/backups/`（认 `db-backup-*.sqlite`
//     与 `app-data-backup-*`，其余文件不动），导入后照常出现在清单里。
//
// 与数据库备份（`db-backup-core.mjs`）的分工：数据库那份的唯一实现仍在
// `db-backup-core.mjs`；本模块只管 `data/` 文件这一半。恢复的编排（标记 → 换库 →
// 换应用数据）由 `db-backup-core.mjs` 的 `applyPendingRestore` 串起来；本模块的
// 导入校验由调用方注入 `verify`（`db-backup-core.mjs` 的 `verifyBackupFile`）——
// 单向依赖，不互相 import。
//
// 三态退码与既有脚本同口径：0 成功 / 1 失败 / 2 没判（前提不全）。
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  APP_SETTINGS_FILE,
  MACHINE_LOCAL_APP_DATA_FILES,
  applyAppDataEntries,
  readAppDataEntries,
  readJsonObject,
  rollbackAppData,
  verifyAppDataBackupDir,
} from "./app-data-entries.mjs";
import { MACHINE_LOCAL_SETTING_KEYS } from "./app-data-merge-settings.mjs";
import { importBackupCasFromDir } from "./backup-database.mjs";
import { parseBackupFileName } from "./db-backup-core-parts.mjs";

export { MACHINE_LOCAL_APP_DATA_FILES, MACHINE_LOCAL_SETTING_KEYS };

/** 应用数据目录（相对应用根）。与 `db-backup-core.mjs` 的 `BACKUP_DIR` 同一层。 */
export const APP_DATA_DIR = "data";

/** 本机应用数据备份的目录名前缀：`app-data-backup-<YYYYMMDD>-<HHmmss>[-<n>]`。 */
export const APP_DATA_BACKUP_PREFIX = "app-data-backup-";

/** 名字形态：`app-data-backup-<时刻>[-<第几次>]`（目录）。 */
const APP_DATA_DIR_RE =
  /^app-data-backup-(?<stampText>\d{4}\d{2}\d{2}-\d{2}\d{2}\d{2})(?:-(?<ordinal>\d+))?$/;

/** 恢复前退路目录的前缀：`app-data-pre-restore-<时刻>`。 */
const PRE_RESTORE_PREFIX = "app-data-pre-restore-";

/** 备份目录的绝对路径（与 `db-backup-core.mjs` 的 `backupDir` 同一落点）。
 *  @param {string} root 应用根
 *  @returns {string} */
export function backupsDir(root) {
  return path.join(root, "data", "backups");
}

/**
 * 要备份的本机应用数据文件清单（`data/` 顶层文件；`backups/` 与机器本地文件排除）。
 *
 * 刻意**只收顶层文件**、不递归子目录：`data/` 下目前没有需要整目录搬运的子树，
 * 而递归会把将来的缓存 / 日志目录也卷进备份。真出现那种子树时再在这里显式加。
 *
 * `MACHINE_LOCAL_APP_DATA_FILES`（存储根配置）不进清单：那是本机路径，跨机恢复回去
 * 就指向别人机器的根。
 *
 * @param {string} root 应用根
 * @returns {{ file: string, name: string }[]} 绝对路径 + 相对名
 */
export function listAppDataFiles(root) {
  const dir = path.join(root, APP_DATA_DIR);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  /** @type {{ file: string, name: string }[]} */
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || MACHINE_LOCAL_APP_DATA_FILES.includes(entry.name)) {
      continue;
    }
    files.push({ file: path.join(dir, entry.name), name: entry.name });
  }
  return files;
}

/** 时刻段（`YYYYMMDD-HHmmss`），与数据库备份的命名同口径。
 *  @param {Date} now @returns {string} */
function stampOf(now) {
  /** 两位补零。 @param {number} n 数字 @returns {string} */
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

/** 临时目录后缀：同目录临时名，失败可由后续重跑忽略。 @param {string} backups @param {string} name @returns {string} */
function tempDirForName(backups, name) {
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  return path.join(backups, `.${name}.${suffix}.partial`);
}

/**
 * 把应用数据拷进临时目录（尚未发布为备份套）。调用方负责 commit 或 discard。
 * @param {string} root 应用根
 * @param {{ name?: string, now?: Date }} [options]
 * @returns {{ ok: true, name: string, targetDir: string, tempDir: string, files: number, bytes: number,
 *              entries: { name: string, bytes: number, sha256: string }[], warnings: string[] }
 *          | { ok: false, nothing: true }
 *          | { ok: false, reason: string }}
 */
export function stageAppDataBackup(root, options = {}) {
  const now = options.now ?? new Date();
  const files = listAppDataFiles(root);
  if (files.length === 0) {
    return { ok: false, nothing: true };
  }
  const backups = backupsDir(root);
  let name = options.name;
  let tempDir = "";
  try {
    fs.mkdirSync(backups, { recursive: true });
    if (name === undefined) {
      let ordinal = 1;
      for (;;) {
        name = `${APP_DATA_BACKUP_PREFIX}${stampOf(now)}${ordinal > 1 ? `-${ordinal}` : ""}`;
        if (!fs.existsSync(path.join(backups, name))) {
          break;
        }
        ordinal += 1;
      }
    } else if (!APP_DATA_DIR_RE.test(name)) {
      return { ok: false, reason: `应用数据备份名不合法：${name}` };
    }
    const targetDir = path.join(backups, name);
    if (fs.existsSync(targetDir)) {
      return { ok: false, reason: `应用数据备份已存在：${name}` };
    }
    tempDir = tempDirForName(backups, name);
    fs.mkdirSync(tempDir, { recursive: true });
    /** @type {string[]} */
    const warnings = [];
    let bytes = 0;
    for (const file of files) {
      /* 归档前对可解析的 JSON 做一次可读性校验：写坏的 app-settings.json
       * 不该被静默打进备份套 —— 如实带出告警，让人知道这份备份里哪一格坏了。 */
      if (file.name.endsWith(".json")) {
        try {
          JSON.parse(fs.readFileSync(file.file, "utf8"));
        } catch (error) {
          warnings.push(`${file.name} 不是合法 JSON（${messageOf(error)}）`);
        }
      }
      const target = path.join(tempDir, file.name);
      fs.copyFileSync(file.file, target);
      bytes += fs.statSync(target).size;
    }
    /* 逐文件清单（名字 / 字节 / sha256）当场量：恢复前要拿它逐项比对目录实物，
     * 否则「目录在但文件没了 / 被改了」判不出来。 */
    const entries = readAppDataEntries(tempDir);
    if (!entries.ok) {
      throw new Error(`量应用数据清单失败：${entries.reason}`);
    }
    return {
      ok: true,
      name,
      targetDir,
      tempDir,
      files: files.length,
      bytes,
      entries: entries.entries,
      warnings,
    };
  } catch (error) {
    if (tempDir !== "") {
      discardStagedAppDataBackup(tempDir);
    }
    return { ok: false, reason: `备份目录不可写：${messageOf(error)}` };
  }
}

/** 把临时应用数据目录原子 rename 为最终备份套。 @param {string} tempDir @param {string} targetDir @returns {{ok:true} | {ok:false,reason:string}} */
export function commitStagedAppDataBackup(tempDir, targetDir) {
  try {
    if (fs.existsSync(targetDir)) {
      return { ok: false, reason: `应用数据备份已存在：${path.basename(targetDir)}` };
    }
    fs.renameSync(tempDir, targetDir);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: `发布应用数据备份失败：${messageOf(error)}` };
  }
}

/** 丢弃临时应用数据目录。 @param {string} tempDir @returns {void} */
export function discardStagedAppDataBackup(tempDir) {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* catch-ignore: 临时目录清理失败不覆盖原错误 */
  }
}

/**
 * 把本机应用数据拷进 `data/backups/app-data-backup-<时刻>/`。
 *
 * 与数据库备份**同一刻**调用（同一个 `now`），两份合成一套完整备份。
 * `data/` 里一样文件都没有时返回 `ok: false, nothing: true` —— 不是失败，
 * 是「没有可备的应用数据」（全新安装的合法状态）。
 *
 * @param {string} root 应用根
 * @param {{ now?: Date, keep?: number, name?: string, prune?: boolean }} [options]
 * @returns {{ ok: true, name: string, dir: string, files: number, bytes: number,
 *              entries: { name: string, bytes: number, sha256: string }[], pruned: string[], warnings: string[] }
 *          | { ok: false, nothing: true }
 *          | { ok: false, reason: string }}
 */
export function createAppDataBackup(root, options = {}) {
  const keep = options.keep ?? 3;
  const staged = stageAppDataBackup(root, options);
  if (!staged.ok) {
    return staged;
  }
  const committed = commitStagedAppDataBackup(staged.tempDir, staged.targetDir);
  if (!committed.ok) {
    discardStagedAppDataBackup(staged.tempDir);
    return { ok: false, reason: committed.reason };
  }
  const pruned = options.prune === false ? [] : pruneAppDataBackups(root, keep);
  return {
    ok: true,
    name: staged.name,
    dir: staged.targetDir,
    files: staged.files,
    bytes: staged.bytes,
    entries: staged.entries,
    pruned,
    warnings: staged.warnings,
  };
}

/**
 * 列出本机应用数据的备份套（新→旧）。
 *
 * @param {string} root 应用根
 * @returns {{ name: string, dir: string, at: number | null, files: number, bytes: number }[]}
 */
export function listAppDataBackups(root) {
  const dir = backupsDir(root);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  /** @type {{ name: string, dir: string, at: number | null, files: number, bytes: number }[]} */
  const sets = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !APP_DATA_DIR_RE.test(entry.name)) {
      continue;
    }
    const setDir = path.join(dir, entry.name);
    let files = 0;
    let bytes = 0;
    try {
      for (const item of fs.readdirSync(setDir)) {
        try {
          bytes += fs.statSync(path.join(setDir, item)).size;
          files += 1;
        } catch {
          /* 恰好被删掉的一份不计 */
        }
      }
    } catch {
      continue;
    }
    const stamp = APP_DATA_DIR_RE.exec(entry.name)?.[1] ?? null;
    const at = stamp
      ? new Date(
          Number(stamp.slice(0, 4)),
          Number(stamp.slice(4, 6)) - 1,
          Number(stamp.slice(6, 8)),
          Number(stamp.slice(9, 11)),
          Number(stamp.slice(11, 13)),
          Number(stamp.slice(13, 15)),
        ).getTime()
      : null;
    sets.push({ name: entry.name, dir: setDir, at, files, bytes });
  }
  sets.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return sets;
}

/**
 * 轮转本机应用数据的备份套：删掉最老的、超出保留套数的那批（与数据库备份
 * 同一节奏）。**只删认得出的名字** —— 用户自己丢进 `data/backups/` 的目录不动。
 *
 * @param {string} root 应用根
 * @param {number} keep 保留套数
 * @param {readonly string[]} protect 绝不删的名字（正在被恢复 / 被当作退路的）
 * @returns {string[]} 真的删掉的名字
 */
export function pruneAppDataBackups(root, keep, protect = []) {
  const dir = backupsDir(root);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const sets = entries
    .filter((e) => e.isDirectory() && APP_DATA_DIR_RE.test(e.name))
    .map((e) => e.name)
    .filter((name) => !protect.includes(name));
  sets.sort((a, b) => b.localeCompare(a));
  const removed = [];
  for (const name of sets.slice(Math.max(0, keep))) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      removed.push(name);
    } catch {
      /* 删不掉（被占用）不算失败：只是多留一套，不反过来影响新备份。 */
    }
  }
  return removed;
}

/**
 * 恢复本机应用数据：把 `app-data-backup-*` 里的文件拷回 `data/`。
 *
 * 三条纪律（与数据库恢复同一档）：
 *   · **先校验、后动手**：目录实物与清单（`expected`，逐文件名字 / 字节 / sha256）逐项
 *     比对，不一致直接拒 —— 空目录 / 缺文件 / 同大小改过内容都不许算成功；
 *   · 覆盖前先把当前 `data/` 顶层文件存一份退路（`app-data-pre-restore-<时刻>/`）；
 *   · 复制中途失败**回滚已改的 data/**（不留半恢复），且把已建好的退路目录名如实返回
 *     （人得知道去哪儿取回旧数据）。
 *
 * **机器本地文件不覆盖**：`MACHINE_LOCAL_APP_DATA_FILES`（存储根配置）即使躺在老备份套里
 * 也跳过，目标机自己的配置原样留着（否则恢复后指到别人的根，下次启动被预检阻断）；
 * `app-settings.json` 里的机器本地键按目标机当前值合并（见 `mergeLocalSettingKeys`）。
 *
 * @param {string} root 应用根
 * @param {string} dirName 备份套名（`app-data-backup-…`，必须是 listAppDataBackups 里那批之一）
 * @param {{ now?: Date | undefined, expected?: import("./app-data-entries.mjs").AppDataExpectation | null | undefined }} [options]
 *   `expected` = 快照清单里 `appData` 那一段（给了就按逐文件清单比，没给只按目录非空判）。
 * @returns {{ ok: true, files: number, safety: string, skipped: string[], note: string }
 *          | { ok: false, reason: string, safety: string | null }}
 */
export function restoreAppDataBackup(root, dirName, options = {}) {
  const now = options.now ?? new Date();
  const source = path.join(backupsDir(root), dirName);
  if (!APP_DATA_DIR_RE.test(dirName) || !fs.existsSync(source)) {
    return { ok: false, reason: `找不到这份本机应用数据备份：${dirName}`, safety: null };
  }
  /* 换文件之前先校验目录实物：这一步在碰 `data/` 之前做，失败就一点现场都不动。 */
  const verified = verifyAppDataBackupDir(source, options.expected ?? null);
  if (!verified.ok) {
    return {
      ok: false,
      reason: `这份本机应用数据备份（${dirName}）校验失败：${verified.reason}`,
      safety: null,
    };
  }
  const dataDir = path.join(root, APP_DATA_DIR);
  const safety = path.join(backupsDir(root), `${PRE_RESTORE_PREFIX}${stampOf(now)}`);
  const safetyName = path.basename(safety);
  try {
    fs.mkdirSync(safety, { recursive: true });
    for (const file of listAppDataFiles(root)) {
      fs.copyFileSync(file.file, path.join(safety, file.name));
    }
  } catch (error) {
    return { ok: false, reason: `留退路失败：${messageOf(error)}`, safety: null };
  }
  /* 机器本地文件不覆盖：老备份套里躺着 `storage.json` 也跳过（目标机自己的配置原样留着）；
   * `app-settings.json` 里的本机安装路径按目标机当前值合并（见 `mergeLocalSettingKeys`）。 */
  const currentSettings = readJsonObject(path.join(dataDir, APP_SETTINGS_FILE));
  const applied = applyAppDataEntries(source, verified.entries, dataDir, currentSettings);
  if (!applied.ok) {
    const back = rollbackAppData(safety, dataDir, applied.written);
    return {
      ok: false,
      reason:
        `恢复失败：${applied.reason}（已把 data/ 回滚到恢复前；` +
        `退路目录 ${safetyName}${back.ok ? "" : `，回滚也失败：${back.reason}`}）`,
      safety: safetyName,
    };
  }
  const keptNote =
    applied.skipped.length > 0
      ? `（${applied.skipped.join("、")} 保留本机当前配置，未被备份覆盖）`
      : "";
  return {
    ok: true,
    files: applied.files,
    safety: safetyName,
    skipped: applied.skipped,
    note: `本机应用数据已随同恢复（${dirName}）${keptNote}。`,
  };
}

/**
 * 从**用户指定的目录**导入备份件（另一台机器 / 移动盘上的备份）。
 *
 * 认两类：`db-backup-*.sqlite`（逐份过调用方注入的 `verify`，坏的跳过并记原因）
 * 与 `app-data-backup-*` 目录。同名（冲突）时不覆盖 —— 换成带来源标记的新名字。
 *
 * @param {string} root 应用根
 * @param {string} fromDir 用户指定的目录
 * @param {{ verify: (file: string) => { ok: true } | { ok: false, reason: string } }} options
 *   `verify` 由调用方注入（`db-backup-core.mjs` 的 `verifyBackupFile`，integrity_check）。
 * @returns {{ ok: true, imported: string[], skipped: string[] }
 *          | { ok: false, reason: string, imported: string[], skipped: string[] }}
 */

/**
 * @param {string} source
 * @param {import("node:fs").Dirent} entry
 * @param {string} target
 * @param {(file: string) => { ok: boolean, reason?: string }} verify
 */
function importDbEntry(source, entry, target, verify) {
  const file = path.join(source, entry.name);
  const verdict = verify(file);
  if (!verdict.ok) {
    return { ok: false, reason: verdict.reason ?? "校验失败", skipped: true };
  }
  const tmp = `${target}.importing-${process.pid}-${Date.now()}`;
  try {
    fs.copyFileSync(file, tmp);
    const copiedVerdict = verify(tmp);
    if (!copiedVerdict.ok) {
      fs.rmSync(tmp, { force: true });
      return { ok: false, reason: `落盘后校验失败：${copiedVerdict.reason}` };
    }
    fs.renameSync(tmp, target);
    return { ok: true };
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    return { ok: false, reason: messageOf(error) };
  }
}

/**
 * @param {string} source
 * @param {import("node:fs").Dirent} entry
 * @param {string} target
 */
function importDirEntry(source, entry, target) {
  const tmpDir = `${target}.importing-${process.pid}-${Date.now()}`;
  try {
    fs.cpSync(path.join(source, entry.name), tmpDir, { recursive: true });
    fs.renameSync(tmpDir, target);
    return { ok: true };
  } catch (error) {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    return { ok: false, reason: messageOf(error) };
  }
}
/**
 * 从**用户指定的目录**导入备份件（另一台机器 / 移动盘上的备份）。
 *
 * 认两类：`db-backup-*.sqlite`（逐份过调用方注入的 `verify`，坏的跳过并记原因）
 * 与 `app-data-backup-*` 目录。同名（冲突）时不覆盖。
 *
 * @param {string} root 应用根
 * @param {string} fromDir 用户指定的目录
 * @param {{ verify: (file: string) => { ok: true } | { ok: false, reason: string } }} options
 * @returns {{ ok: true, imported: string[], skipped: string[] }
 *          | { ok: false, reason: string, imported: string[], skipped: string[] }}
 */
export function importBackupFromDir(root, fromDir, options) {
  const verify = options.verify;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const source = String(fromDir ?? "").trim();
  let entries;
  try {
    entries = fs.readdirSync(source, { withFileTypes: true });
  } catch (error) {
    return { ok: false, reason: `读不到这个目录：${messageOf(error)}`, imported: [], skipped: [] };
  }
  const backups = backupsDir(root);
  /** @type {string[]} */
  const imported = [];
  /** @type {string[]} */
  const skipped = [];
  const rollback = () => {
    for (const name of imported) {
      try {
        fs.rmSync(path.join(backups, name), { recursive: true, force: true });
      } catch {
        /* 回滚失败不覆盖原错误 */
      }
    }
  };
  try {
    fs.mkdirSync(backups, { recursive: true });
    for (const entry of entries) {
      const target = path.join(backups, entry.name);
      if (fs.existsSync(target)) {
        skipped.push(`${entry.name}（data/backups 里已有同名）`);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".sqlite")) {
        if (!parseBackupFileName(entry.name)) {
          skipped.push(`${entry.name}（不是认得出的备份名，需要 db-backup-*.sqlite）`);
          continue;
        }
        const res = importDbEntry(source, entry, target, verify);
        if (!res.ok) {
          if (res.skipped) {
            skipped.push(`${entry.name}（${res.reason}）`);
            continue;
          }
          rollback();
          return {
            ok: false,
            reason: `导入 ${entry.name} 失败：${res.reason}`,
            imported: [],
            skipped,
          };
        }
        imported.push(entry.name);
        continue;
      }
      if (entry.isDirectory() && APP_DATA_DIR_RE.test(entry.name)) {
        const res = importDirEntry(source, entry, target);
        if (!res.ok) {
          rollback();
          return {
            ok: false,
            reason: `导入 ${entry.name} 失败：${res.reason}`,
            imported: [],
            skipped,
          };
        }
        imported.push(entry.name);
        continue;
      }
      skipped.push(`${entry.name}（不是认得出的备份件）`);
    }
    const cas = importBackupCasFromDir(root, source);
    imported.push(...cas.imported);
    skipped.push(...cas.skipped);
  } catch (error) {
    rollback();
    return { ok: false, reason: `导入失败：${messageOf(error)}`, imported: [], skipped };
  }
  if (imported.length === 0 && skipped.length === 0) {
    return {
      ok: false,
      reason: "这个目录里没有认得出的备份件（要 db-backup-*.sqlite 或 app-data-backup-*）",
      imported: [],
      skipped: [],
    };
  }
  return { ok: true, imported, skipped };
}

/** 异常 → 一句话（与 `db-backup-core.mjs` 的 `messageOf` 同口径，不另立一份）。
 *  @param {unknown} error
 *  @returns {string} */
function messageOf(error) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const message = error instanceof Error ? error.message : String(error);
  return code === "" ? message : `${code} ${message}`;
}
