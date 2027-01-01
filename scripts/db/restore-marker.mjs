// 待恢复标记与启动恢复结果的**唯一实现**（纯 Node 宿主，`.mjs`）。
//
// 从 `db-backup-core.mjs` 拆出只为守住 `max-lines` 400 行硬闸：这一份只管
// `restore-request.json` / `restore-result.json` 两个状态文件的原子读写，
// 与「VACUUM INTO / 校验 / 轮转 / 换文件」那条主线各自变化。对外仍由
// `db-backup-core.mjs` 转出口，既有调用点的 import 路径不变。
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { BACKUP_DIR } from "./db-backup-core-parts.mjs";
import { messageOf, parseBackupFileName } from "./db-backup-core-parts.mjs";

/** 待恢复标记的文件名（落在备份目录里，与备份同一处可见）。 */
export const RESTORE_MARKER = "restore-request.json";

/** 最近一次启动恢复的结果文件（启动链持久化，设置页据此显示失败原因）。 */
export const RESTORE_RESULT_FILE = "restore-result.json";

/** 待恢复标记的绝对路径。 @param {string} root 应用根 @returns {string} */
export function restoreMarkerPath(root) {
  return path.join(root, BACKUP_DIR, RESTORE_MARKER);
}

/** 启动恢复结果文件的绝对路径。 @param {string} root 应用根 @returns {string} */
export function restoreResultPath(root) {
  return path.join(root, BACKUP_DIR, RESTORE_RESULT_FILE);
}

/** 同目录临时文件 + fsync + 原子 rename 写一份 JSON（标记与恢复结果共用）。
 *  写中途失败时目标仍是上一份完整内容，绝不留半截 JSON。
 *  @param {string} file 目标文件
 *  @param {unknown} value 要写的内容
 *  @returns {void} */
export function writeJsonAtomicSync(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  const temp = path.join(dir, `.${path.basename(file)}.${suffix}.tmp`);
  try {
    const fd = fs.openSync(temp, "wx");
    try {
      fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* catch-ignore: 临时文件清理失败不覆盖原错误 */
    }
    throw error;
  }
}

/** @typedef {{ file: string, at: string | null, appDataDir: string | null }} RestoreRequest */
/** @typedef {{ request: RestoreRequest | null, corrupt: string | null }} RestoreRequestState */

/** 读待恢复标记，并**显式区分**「没有标记 / 标记损坏」。
 *
 *  旧实现把 JSON 损坏 / 半写 / 读失败一律吞成 `null`，用户登记后若写入中断会
 *  无声丢请求，设置页也无从解释。这里把可读的损坏原因交出去（`corrupt`），
 *  由 `backupList` 透给视图显示「清除损坏标记」的出口。
 *
 *  @param {string} root 应用根
 *  @returns {RestoreRequestState} */
export function readRestoreRequestState(root) {
  let raw;
  try {
    raw = fs.readFileSync(restoreMarkerPath(root), "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { request: null, corrupt: null };
    }
    return { request: null, corrupt: `读不到待恢复标记：${messageOf(error)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { request: null, corrupt: `待恢复标记不是合法 JSON：${messageOf(error)}` };
  }
  const name =
    parsed !== null && typeof parsed === "object" && typeof parsed["file"] === "string"
      ? parsed["file"]
      : null;
  if (name === null || parseBackupFileName(name) === null) {
    return { request: null, corrupt: "待恢复标记里没有合法的备份名" };
  }
  return {
    request: {
      file: name,
      at: typeof parsed["at"] === "string" ? parsed["at"] : null,
      /* 同套的本机应用数据备份目录；旧标记没有这一格 ⇒ null（只恢复数据库）。 */
      appDataDir:
        typeof parsed["appDataDir"] === "string" &&
        parsed["appDataDir"].startsWith("app-data-backup-")
          ? parsed["appDataDir"]
          : null,
    },
    corrupt: null,
  };
}

/** 有没有待恢复的请求（只回答「哪一份」，不碰数据库；损坏时 null）。
 *  @param {string} root 应用根
 *  @returns {RestoreRequest | null} */
export function readRestoreRequest(root) {
  return readRestoreRequestState(root).request;
}

/** 取消待恢复登记：删掉标记文件（不存在也算成功）。
 *  @param {string} root 应用根
 *  @returns {{ ok: true } | { ok: false, reason: string }} */
export function clearRestoreRequest(root) {
  try {
    fs.unlinkSync(restoreMarkerPath(root));
    return { ok: true };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { ok: true };
    }
    return { ok: false, reason: `清除待恢复标记失败：${messageOf(error)}` };
  }
}

/** 最近一次启动恢复的结果（给设置页显示失败原因 / 成功回执）。
 *  @param {string} root 应用根
 *  @returns {{ at: string | null, status: "restored" | "failed", from: string | null,
 *              reason?: string, safetyBackup?: string | null, appDataNote?: string } | null} */
export function readLastRestoreResult(root) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(restoreResultPath(root), "utf8"));
  } catch {
    /* catch-ignore: 结果文件不存在或损坏时按「还没有恢复结果」处理，不阻断界面 */
    return null;
  }
  if (parsed === null || typeof parsed !== "object") {
    return null;
  }
  const status = parsed["status"];
  if (status !== "restored" && status !== "failed") {
    return null;
  }
  return {
    at: typeof parsed["at"] === "string" ? parsed["at"] : null,
    status,
    from: typeof parsed["from"] === "string" ? parsed["from"] : null,
    ...(typeof parsed["reason"] === "string" ? { reason: parsed["reason"] } : {}),
    ...(typeof parsed["safetyBackup"] === "string" ? { safetyBackup: parsed["safetyBackup"] } : {}),
    ...(typeof parsed["appDataNote"] === "string" ? { appDataNote: parsed["appDataNote"] } : {}),
  };
}

/** 把启动恢复结果原子持久化到 `data/backups/restore-result.json`。
 *  @param {string} root 应用根
 *  @param {object} result 本次 `applyPendingRestore` 的结果
 *  @returns {void} */
export function persistRestoreResult(root, result) {
  writeJsonAtomicSync(restoreResultPath(root), {
    at: new Date().toISOString(),
    ...result,
  });
}
