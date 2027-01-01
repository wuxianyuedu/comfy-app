import fs from "node:fs";

/** 保留份数（建议默认②：最近 3 份）。
 *
 *  迁移不常有，3 份足够覆盖「连着两次迁移都出事」，又不会让 `data/` 长成第二个库。 */
export const BACKUP_KEEP = 3;

/**
 * @typedef {{ startedAt: number | null, ordinal: number }} ParsedBackupName
 */

/**
 * @typedef {{ name: string, file: string, size: number, at: number | null }} BackupEntry
 */

/**
 * @typedef {{ ok: true, file: string, name: string, size: number, pruned: string[],
 *   appData?: {ok:true,name:string,dir:string,files:number,bytes:number,pruned:string[]}
 *             | {ok:false,reason:string} | {ok:false,nothing:true},
 *   blobs?: {count:number,copied:number,skipped:number, casIncluded?: boolean,
 *            casDirPresent?: boolean, casEmpty?: {level:"info"|"warn", text:string} | null} }
 *   | { ok: false, reason: string }} BackupResult
 */

/**
 * 一份备份的 CAS 素材读数行（0 个 / 正常分别怎么说）。
 *
 * 0 个素材时按「空的原因」分档：默认根还没素材入库是正常的（info，但仍把读数讲出来）；
 * 已配置的共享存储根里找不到对象目录是可疑的（warn：盘可能挂成空壳或 root 指错）。
 * @param {BackupResult} result
 * @returns {{ level: "info" | "warn", line: string } | null}
 */
function casReadout(result) {
  if (!result.ok || result.blobs === undefined || result.blobs.casIncluded === false) {
    return null;
  }
  const { count, copied, skipped, casEmpty } = result.blobs;
  if (count === 0) {
    const empty = casEmpty ?? null;
    const level = empty?.level ?? "warn";
    const text = empty?.text ?? "存储根里没有 CAS 素材";
    return {
      level,
      line: `${level === "warn" ? "⚠ " : ""}这一份备份不含 CAS 素材（0 个）：${text}`,
    };
  }
  return {
    level: "info",
    line: `已备份共享素材：${String(count)} 个 CAS 素材（复用 ${String(skipped)} / 复制 ${String(copied)}）`,
  };
}

/**
 * 把恢复结果翻成给用户看的行（启动链三个入口共用一句话，别各写一份）。
 *
 * @param {{ status: "nothing-to-do" }
 *         | { status: "restored", from: string, safetyBackup: string | null, appDataNote?: string }
 *         | { status: "failed", reason: string, from: string | null }} result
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

/** 备份文件名前缀：`db-backup-<YYYYMMDD>-<HHmmss>[-<n>].sqlite`。 */
const BACKUP_PREFIX = "db-backup-";

/** 名字里的时刻段（紧凑日期 + 时分秒，与 `runtime-log-file.ts` 同口径，无冒号）。 */
const STAMP_RE =
  /^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})-(?<hour>\d{2})(?<minute>\d{2})(?<second>\d{2})$/;

/** 名字形态：`db-backup-<时刻>[-<第几次>].sqlite`。 */
const BACKUP_FILE_RE =
  /^db-backup-(?<stampText>\d{4}\d{2}\d{2}-\d{2}\d{2}\d{2})(?:-(?<ordinal>\d+))?\.sqlite$/;

/** 时刻段（`YYYYMMDD-HHmmss`，无冒号，可直接进文件名）。 @param {Date} at @returns {string} */
function stamp(at) {
  /** @param {number} n @returns {string} */
  const p = (n) => String(n).padStart(2, "0");
  return (
    `${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}` +
    `-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`
  );
}

/**
 * 一份备份的文件名；`ordinal` 给同一秒内多次备份分叉（`-2` / `-3`）。
 * @param {Date} at
 * @param {number} [ordinal]
 * @returns {string}
 */
export function backupFileName(at, ordinal = 1) {
  const suffix = ordinal > 1 ? `-${ordinal}` : "";
  return `${BACKUP_PREFIX}${stamp(at)}${suffix}.sqlite`;
}

/**
 * 解析一份备份的文件名；不是这个形态时返回 null。
 * @param {string} name
 * @returns {ParsedBackupName | null}
 */
export function parseBackupFileName(name) {
  const m = BACKUP_FILE_RE.exec(name);
  if (!m) {
    return null;
  }
  const stampText = m.groups?.["stampText"] ?? "";
  const ordinalText = m.groups?.["ordinal"];
  const sm = STAMP_RE.exec(stampText);
  if (!sm) {
    return null;
  }
  const { year, month, day, hour, minute, second } = sm.groups ?? {};
  const startedAt = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  ).getTime();
  const ordinal = ordinalText ? Number(ordinalText) : 1;
  return {
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
    ordinal: Number.isFinite(ordinal) && ordinal > 0 ? ordinal : 1,
  };
}

/** 失败的清理：删不掉也不改变结论（结论已经由返回值给出）。
 *  @param {string} file
 *  @returns {void} */
export function cleanup(file) {
  try {
    if (file && fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  } catch {
    /* catch-ignore: 临时文件清理失败不改变结论 */
  }
}

/** 异常 → 一句话（`errno` 码优先，它是唯一能在 Windows 上分辨原因的东西）。
 *  @param {unknown} error
 *  @returns {string} */
export function messageOf(error) {
  if (error && typeof error === "object" && "code" in error && error.code) {
    return `${String(error.code)}${"message" in error ? ` ${String(error.message)}` : ""}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * 把备份结果翻成给用户看的行。
 *
 * @param {BackupResult} result
 * @param {{ why?: string }} [context] `why` = 「为什么这次要做备份」（同步 / 恢复前）
 * @returns {{ level: "info" | "warn", lines: string[] } | null}
 */
export function backupNotice(result, context = {}) {
  const why = context.why ? `${context.why}前` : "";
  if (result.ok) {
    const cas = casReadout(result);
    return {
      level: cas?.level === "warn" ? "warn" : "info",
      lines: [
        `${why}已自动备份数据库：${result.name}${
          result.pruned.length > 0
            ? `（按最近 ${BACKUP_KEEP} 份轮转，删掉 ${result.pruned.length} 份更早的）`
            : ""
        }`,
        ...(cas === null ? [] : [cas.line]),
      ],
    };
  }
  return {
    level: "warn",
    lines: [
      `${why}的自动备份**没能完成**：${result.reason}。`,
      "这次同步照常继续 —— 但请知悉：万一这次变更丢了数据，目前没有这一份可以回退。",
    ],
  };
}
