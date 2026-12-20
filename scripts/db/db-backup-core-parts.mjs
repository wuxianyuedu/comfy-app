/**
 * @typedef {{ startedAt: number | null, ordinal: number }} ParsedBackupName
 */

/**
 * @typedef {{ name: string, file: string, size: number, at: number | null }} BackupEntry
 */

/**
 * @typedef {{ ok: true, file: string, name: string, size: number, pruned: string[] }
 *         | { ok: false, reason: string }} BackupResult
 */

/**
 * @typedef {{ status: "nothing-to-do" }
 *         | { status: "restored", from: string, safetyBackup: string | null, appDataNote?: string }
 *         | { status: "failed", reason: string, from: string | null }} RestoreResult
 */

/**
 * 把恢复结果翻成给用户看的行（启动链三个入口共用一句话，别各写一份）。
 *
 * @param {RestoreResult} result
 * @returns {{ level: "info" | "warn", lines: string[] } | null}
 */
export function restoreNotice(result) {
  switch (result.status) {
    case "nothing-to-do": {
      return null;
    }
    case "restored": {
      return {
        level: "info",
        lines: [
          `数据库已从备份恢复（${result.from}）。${
            result.safetyBackup
              ? `恢复前的那一份已另存为 ${result.safetyBackup}，需要回退时可在设置页选它。`
              : ""
          }${result.appDataNote ? ` ${result.appDataNote}` : ""}`,
        ],
      };
    }
    default: {
      return {
        level: "warn",
        lines: [
          `数据库恢复没能完成：${result.reason}。`,
          result.from
            ? `待恢复的那份（${result.from}）与标记都保留着 —— 下次启动会再试一次。`
            : "启动会继续使用当前数据库。",
        ],
      };
    }
  }
}
