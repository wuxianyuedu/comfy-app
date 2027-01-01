// 恢复流程的守卫与读数（纯 Node 宿主，`.mjs`）：待恢复标记、备份件 integrity_check、
// 应用数据的两阶段校验与覆盖、上一次恢复的落盘读数。
//
// 为什么合成一份而不是各占一个文件：这些都在 `applyPendingRestore` / `requestRestore`
// 那条链上（那份实现住在 `db-backup-core.mjs`），而 `db-backup-core.mjs` 已贴到
// `max-lines` 400 行的边上、打包清单也贴着 R5 推荐规模 —— 一起搬出来只占用一条登记，
// 也不制造 import 环（三块都只依赖 `db-backup-core-parts.mjs` / `backup-cas.mjs` /
// `backup-manifest.mjs`，反向无依赖）。
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { restoreAppDataBackup } from "./app-data-backup.mjs";
import { verifyAppDataBackupDir } from "./app-data-entries.mjs";
import { messageOf, parseBackupFileName } from "./db-backup-core-parts.mjs";
import { validateBackupManifest } from "./backup-manifest.mjs";

/** 待恢复标记的文件名（落在备份目录里，与备份同一处可见）。 */
export const RESTORE_MARKER = "restore-request.json";

/** 上一次恢复结果的文件名（设置页读它：「只有一半成了」这件事要持久可见）。 */
const RESTORE_RESULT_FILE = "restore-result.json";

/** 备份目录：`<应用根>/data/backups/`（与 `db-backup-core.mjs` 的 `backupDir` 同一落点）。
 *  @param {string} root 应用根 @returns {string} */
function backupDirOf(root) {
  return path.join(root, "data", "backups");
}

/** 待恢复标记的绝对路径。
 *  @param {string} root 应用根 @returns {string} */
export function restoreMarkerPath(root) {
  return path.join(backupDirOf(root), RESTORE_MARKER);
}

/** 上一次恢复结果的路径。
 *  @param {string} root 应用根 @returns {string} */
export function restoreResultPath(root) {
  return path.join(backupDirOf(root), RESTORE_RESULT_FILE);
}

/**
 * 验一份备份文件：只读打开 + `integrity_check` + 数表数。
 *
 * `integrity_check` 正常时回一行 `ok`；有损坏时回一行问题描述。**0 张表的「备份」
 * 是空壳**，不是快照（`VACUUM INTO` 不会产出这种件）。
 *
 * @param {string} file
 * @returns {{ ok: true, size: number, tables: number } | { ok: false, reason: string }}
 */
export function verifyBackupFile(file) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch (error) {
    return { ok: false, reason: `读不到文件（${messageOf(error)}）` };
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true, open: true });
  } catch (error) {
    return { ok: false, reason: `打不开（${messageOf(error)}）` };
  }
  try {
    const row = db.prepare("PRAGMA integrity_check").get();
    const verdict = String(row?.["integrity_check"] ?? "");
    if (verdict !== "ok") {
      return { ok: false, reason: `integrity_check 回「${verdict}」` };
    }
    const count = db
      .prepare(
        "SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .get();
    const tables = Number(count?.["c"] ?? 0);
    if (tables === 0) {
      return { ok: false, reason: "产物里一张表都没有（空壳，不是快照）" };
    }
    return { ok: true, size, tables };
  } catch (error) {
    return { ok: false, reason: `查询失败（${messageOf(error)}）` };
  } finally {
    db.close();
  }
}

/**
 * 同套应用数据目录名的三分支判定：只有清单有就取清单、两边都有要一致。
 * @param {string | null | undefined} requested 调用方给的那一格
 * @param {string | null} fromManifest 清单里的那一格
 * @returns {{ ok: true, dir: string | null } | { ok: false, reason: string }}
 */
function resolveAppDataDir(requested, fromManifest) {
  const appDataDir =
    typeof requested === "string" && requested.startsWith("app-data-backup-") ? requested : null;
  if (fromManifest === null) {
    return { ok: true, dir: appDataDir };
  }
  if (appDataDir === null) {
    return { ok: true, dir: fromManifest };
  }
  if (appDataDir !== fromManifest) {
    return {
      ok: false,
      reason: `指定的应用数据备份（${appDataDir}）与快照清单（${fromManifest}）不一致`,
    };
  }
  return { ok: true, dir: appDataDir };
}

/**
 * 写待恢复标记。**不检查应用在不在跑** —— 换文件不在这里发生。
 *
 * 守卫（与 `/api/schema/push` 同款「失败方向是不执行」）：
 *   · 目标必须**是**这个目录里认得出的备份名（不接受任意路径 —— 那等于把
 *     「恢复」变成「用任意文件覆盖数据库」）；
 *   · 目标必须存在且**能读通**（`integrity_check`）；
 *   · 同套的应用数据备份（有的话）目录实物要与清单一致 —— 空目录 / 缺文件
 *     当场拒，别等到换库那一步才发现。
 *
 * @param {string} root 应用根
 * @param {unknown} name 备份文件名（**不是路径**）
 * @param {{ now?: Date, appDataDir?: string | null }} [options]
 * @returns {{ ok: true, marker: string } | { ok: false, reason: string }}
 */
export function requestRestore(root, name, options = {}) {
  if (typeof name !== "string" || parseBackupFileName(name) === null) {
    return { ok: false, reason: `不是一份备份的名字：${String(name)}` };
  }
  const file = path.join(backupDirOf(root), name);
  if (!fs.existsSync(file)) {
    return { ok: false, reason: `找不到这份备份：${name}` };
  }
  const verify = verifyBackupFile(file);
  if (!verify.ok) {
    return { ok: false, reason: `这份备份读不通（${verify.reason}），不能用它覆盖数据库` };
  }
  const manifestCheck = validateBackupManifest(root, name, { allowMissing: true });
  if (!manifestCheck.ok) {
    return { ok: false, reason: `这份备份的清单或素材校验失败：${manifestCheck.reason}` };
  }
  /* 应用数据那一份可选：给了就当场确认目录在、内容与清单一致（真正覆盖在启动链上）。 */
  const picked = resolveAppDataDir(
    options.appDataDir,
    manifestCheck.manifest?.appData?.dir ?? null,
  );
  if (!picked.ok) {
    return picked;
  }
  const appDataDir = picked.dir;
  if (appDataDir !== null) {
    if (!fs.existsSync(path.join(backupDirOf(root), appDataDir))) {
      return { ok: false, reason: `找不到同套的本机应用数据备份：${appDataDir}` };
    }
    /* 目录在 ≠ 内容在：空目录 / 缺文件 / 内容被改过的备份套当场拒（与 blob 同一档）。 */
    const appDataCheck = verifyAppDataBeforeSwap(
      root,
      appDataDir,
      manifestCheck.manifest?.appData ?? null,
    );
    if (!appDataCheck.ok) {
      return { ok: false, reason: appDataCheck.reason };
    }
  }
  const marker = restoreMarkerPath(root);
  try {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(
      marker,
      `${JSON.stringify({
        file: name,
        at: (options.now ?? new Date()).toISOString(),
        ...(appDataDir === null ? {} : { appDataDir }),
      })}\n`,
      "utf8",
    );
    return { ok: true, marker };
  } catch (error) {
    return { ok: false, reason: `写不了待恢复标记：${messageOf(error)}` };
  }
}

/** 有没有待恢复的请求（读取侧只回答「哪一份」，不碰数据库）。
 *  @param {string} root 应用根
 *  @returns {{ file: string, at: string | null, appDataDir: string | null } | null} */
export function readRestoreRequest(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(restoreMarkerPath(root), "utf8"));
    const name = parsed && typeof parsed.file === "string" ? parsed.file : null;
    if (name === null || parseBackupFileName(name) === null) {
      return null;
    }
    return {
      file: name,
      at: typeof parsed.at === "string" ? parsed.at : null,
      /* 同套的本机应用数据备份目录；旧标记没有这一格 ⇒ null（只恢复数据库）。 */
      appDataDir:
        typeof parsed.appDataDir === "string" && parsed.appDataDir.startsWith("app-data-backup-")
          ? parsed.appDataDir
          : null,
    };
  } catch {
    return null;
  }
}

/**
 * 换数据库**之前**校验同套的应用数据备份（目录实物 vs 清单）。
 * 这一步失败 ⇒ 整个恢复拒掉，数据库与 `data/` 都不动。
 *
 * @param {string} root 应用根
 * @param {string | null} appDataDir 标记里那一格（null = 这份恢复不带应用数据）
 * @param {import("./app-data-entries.mjs").AppDataExpectation | null} expected 清单里的期望值
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function verifyAppDataBeforeSwap(root, appDataDir, expected) {
  if (appDataDir === null) {
    return { ok: true };
  }
  const checked = verifyAppDataBackupDir(path.join(backupDirOf(root), appDataDir), expected);
  if (!checked.ok) {
    return {
      ok: false,
      reason: `同套的本机应用数据备份（${appDataDir}）校验失败：${checked.reason}`,
    };
  }
  return { ok: true };
}

/**
 * 数据库换好**之后**把应用数据覆盖回去，并把这一半的读数收成一句话。
 *
 * 这里失败**不能**回滚数据库（用户可能已经在新库上写入了东西），也**不能**冒充
 * 「整件事成功」—— 结论由调用方按 `reason` 是否为空落成 `restored` / `partial`。
 *
 * @param {string} root 应用根
 * @param {{ appDataDir: string | null, expected: import("./app-data-entries.mjs").AppDataExpectation | null,
 *           now: Date | undefined }} input
 * @returns {{ note: string, files: number | null, reason: string, safety: string | null }}
 */
export function applyAppDataAfterSwap(root, input) {
  const dirName = input.appDataDir;
  if (dirName === null) {
    return { note: "", files: null, reason: "", safety: null };
  }
  const restored = restoreAppDataBackup(root, dirName, {
    now: input.now,
    expected: input.expected,
  });
  if (restored.ok) {
    /* 文案取 `app-data-backup.mjs` 的 `note`（它已把「机器本地文件保留本机当前配置」
     * 这一句算进去）；件数只在这里补一句读数。 */
    return {
      note: `${restored.note.replace(/。$/, "")}（${String(restored.files)} 份文件）。`,
      files: restored.files,
      reason: "",
      safety: restored.safety,
    };
  }
  return {
    note:
      `本机应用数据没能恢复：${restored.reason}` +
      `（恢复前的 data/ 已存进 ${restored.safety ?? "退路目录"}）。`,
    files: null,
    reason: restored.reason,
    safety: restored.safety,
  };
}

/**
 * @typedef {{ status: "restored" | "partial", at: string, from: string,
 *   safetyBackup: string | null, appDataDir: string | null, appDataFiles: number | null,
 *   appDataReason: string | null, appDataSafety: string | null }} RestoreRecord
 */

/**
 * 读上一次恢复的结果（没有 / 读不通 / 形状不对 ⇒ null）。
 * @param {string} root 应用根
 * @returns {RestoreRecord | null}
 */
export function readRestoreResult(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(restoreResultPath(root), "utf8"));
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const status = parsed["status"];
    if (status !== "restored" && status !== "partial") {
      return null;
    }
    if (typeof parsed["from"] !== "string" || typeof parsed["at"] !== "string") {
      return null;
    }
    /** 取字符串格（缺省 / 非字符串 ⇒ null）。 @param {string} key @returns {string | null} */
    const text = (key) => (typeof parsed[key] === "string" ? parsed[key] : null);
    return {
      status,
      at: parsed["at"],
      from: parsed["from"],
      safetyBackup: text("safetyBackup"),
      appDataDir: text("appDataDir"),
      appDataFiles: Number.isInteger(parsed["appDataFiles"])
        ? Number(parsed["appDataFiles"])
        : null,
      appDataReason: text("appDataReason"),
      appDataSafety: text("appDataSafety"),
    };
  } catch {
    return null;
  }
}

/**
 * 写一次恢复结果。写不下去只是读数缺失 —— 恢复本身已经发生，不因读不出来推翻它。
 * @param {string} root 应用根
 * @param {RestoreRecord} record 这次恢复的读数
 * @returns {void}
 */
export function writeRestoreResult(root, record) {
  try {
    const file = restoreResultPath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    /* catch-ignore: 退路读数写不下去不改变恢复结论（结论已由返回值给出） */
  }
}
