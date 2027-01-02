import fs from "node:fs";
import path from "node:path";
import process from "node:process";

/** 上一次恢复的结果落盘文件（`data/backups/last-restore.json`）：设置页据此说出
 *  「上次恢复把什么缺了」—— 换文件发生在启动链（那时还没有界面），读数只能落盘。 */
export const RESTORE_REPORT_FILE = "last-restore.json";
/** 产物完整性体检的落盘读数（主动入口写入，设置页读取）。 */
export const ARTIFACTS_CHECK_REPORT_FILE = "last-artifacts-check.json";

/** 保留份数（建议默认②：最近 3 份）。
 *
 *  迁移不常有，3 份足够覆盖「连着两次迁移都出事」，又不会让 `data/` 长成第二个库。 */
export const BACKUP_KEEP = 3;

/** 备份落点（相对应用根）：`<应用根>/data/backups/`。
 *
 *  为什么是 `data/`：它**已经就是**本机私有状态的既定落点（`data/app-settings.json`、
 *  `data/llm-secret.key`、`data/runtime-secret.json` 都在这层），`.gitignore` 收
 *  `/data/`，`standalone-private-inputs.mjs` 的 `PRIVATE_INPUTS` 还会把它从分发
 *  产物里剥掉。
 *
 *  **为什么不放「项目根旁边」**：生产里 `process.cwd()` 就是**安装目录**
 *  （NSIS per-user 装到 `%LOCALAPPDATA%\<产品名>`），而下一次安装 / 更新会覆盖
 *  安装清单里的文件 —— 备份放那儿会被一次升级带走。 */
export const BACKUP_DIR = path.join("data", "backups");

/** 一次备份落点的绝对目录。
 *  @param {string} root 应用根
 *  @returns {string} */
export function backupDir(root) {
  return path.join(root, BACKUP_DIR);
}

/**
 * @typedef {{ startedAt: number | null, ordinal: number }} ParsedBackupName
 */

/**
 * @typedef {{ name: string, file: string, size: number, at: number | null }} BackupEntry
 */

/**
 * @typedef {{ ok: true, file: string, name: string, size: number, pruned: string[],
 *   appData?: {ok:true,name:string,dir:string,files:number,bytes:number,pruned:string[],warnings?:string[]}
 *             | {ok:false,reason:string} | {ok:false,nothing:true},
 *   blobs?: {count:number,copied:number,skipped:number,casIncluded?:boolean,casDirPresent?:boolean,
 *            casEmpty?:{level:"info"|"warn",text:string}|null},
 *   artifacts?: {count:number,copied:number,skipped:number},
 *   cleanup?: {ok:true,removed:string[],kept:number,freedBytes:number} | {ok:false,reason:string} }
 *   | { ok: false, reason: string }} BackupResult
 */

/**
 * 上一次恢复结果的落盘路径。
 * @param {string} root 应用根
 * @returns {string}
 */
export function restoreReportPath(root) {
  return path.join(backupDir(root), RESTORE_REPORT_FILE);
}

/**
 * 把恢复结果落成一份可被设置页读到的读数（只留判断用得上的那几格，不落绝对路径）。
 * 写失败不覆盖恢复结论：这里是「说明」而不是「动作」，启动日志那一行同样在场。
 *
 * 同一份读数里两件事都要带上：`partial`（库换了、本机应用数据没换）与
 * 「恢复后库里引用的产物缺了几个」—— 它们都只发生一次（在启动链），设置页只能读这里。
 *
 * @param {string} root 应用根
 * @param {{ status: string, from?: string | null, safetyBackup?: string | null,
 *           reason?: string, appDataNote?: string, artifactsNote?: string,
 *           artifactsRestored?: number, missingArtifacts?: string[],
 *           appDataDir?: string | null, appDataFiles?: number | null,
 *           appDataReason?: string | null, appDataSafety?: string | null,
 *           databaseRestored?: boolean, manifestWarning?: string }} result
 * @param {Date} [now]
 * @returns {void}
 */
export function writeRestoreReport(root, result, now = new Date()) {
  const file = restoreReportPath(root);
  const report = {
    status: result.status,
    at: now.toISOString(),
    from: result.from ?? null,
    safetyBackup: result.safetyBackup ?? null,
    reason: result.reason ?? null,
    appDataNote: result.appDataNote ?? "",
    databaseRestored: result.databaseRestored === true,
    appDataDir: result.appDataDir ?? null,
    appDataFiles: result.appDataFiles ?? null,
    appDataReason: result.appDataReason ?? null,
    appDataSafety: result.appDataSafety ?? null,
    manifestWarning: result.manifestWarning ?? "",
    artifactsNote: result.artifactsNote ?? "",
    artifactsRestored: result.artifactsRestored ?? 0,
    missingArtifacts: result.missingArtifacts ?? [],
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch (error) {
    /* 落盘失败不改变恢复结论（硬规则 4：失败路径仍要留下原因），这里把它念到 stderr。 */
    process.stderr.write(`[db-backup] 恢复读数没能落盘（${file}）：${messageOf(error)}\n`);
  }
}

/**
 * 读上一次恢复的读数；没有 / 读不通一律 null。
 * @param {string} root 应用根
 * @returns {{ status: string, at: string | null, from: string | null, safetyBackup: string | null,
 *   reason: string | null, appDataNote: string, databaseRestored: boolean,
 *   appDataDir: string | null, appDataFiles: number | null,
 *   appDataReason: string | null, appDataSafety: string | null,
 *   manifestWarning: string,
 *   artifactsNote: string, artifactsRestored: number, missingArtifacts: string[] } | null}
 */
export function readRestoreReport(root) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(restoreReportPath(root), "utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = /** @type {Record<string, unknown>} */ (parsed);
  /** @param {unknown} value @returns {string | null} */
  const textOrNull = (value) => (typeof value === "string" && value !== "" ? value : null);
  const missing = Array.isArray(record["missingArtifacts"])
    ? record["missingArtifacts"].filter((item) => typeof item === "string")
    : [];
  // oxfmt-ignore
  const artifactsRestored = Number.isInteger(record["artifactsRestored"])
    ? Number(record["artifactsRestored"])
    : 0;
  return {
    status: typeof record["status"] === "string" ? record["status"] : "unknown",
    at: textOrNull(record["at"]),
    from: textOrNull(record["from"]),
    safetyBackup: textOrNull(record["safetyBackup"]),
    reason: textOrNull(record["reason"]),
    appDataNote: typeof record["appDataNote"] === "string" ? record["appDataNote"] : "",
    databaseRestored: record["databaseRestored"] === true,
    appDataDir: textOrNull(record["appDataDir"]),
    // oxfmt-ignore
    appDataFiles: Number.isInteger(record["appDataFiles"]) ? Number(record["appDataFiles"]) : null,
    appDataReason: textOrNull(record["appDataReason"]),
    appDataSafety: textOrNull(record["appDataSafety"]),
    manifestWarning: typeof record["manifestWarning"] === "string" ? record["manifestWarning"] : "",
    artifactsNote: typeof record["artifactsNote"] === "string" ? record["artifactsNote"] : "",
    artifactsRestored,
    missingArtifacts: missing,
  };
}

/** 产物体检读数落盘路径。 @param {string} root @returns {string} */
export function artifactsCheckReportPath(root) {
  return path.join(backupDir(root), ARTIFACTS_CHECK_REPORT_FILE);
}

/**
 * 落盘产物完整性体检读数（只读扫描的结果）。
 * @param {string} root
 * @param {{status:"ok"|"missing"|"failed", total:number, missing:string[], reason?:string|null}} result
 * @param {Date} [now]
 * @returns {void}
 */
export function writeArtifactsCheckReport(root, result, now = new Date()) {
  const file = artifactsCheckReportPath(root);
  const report = {
    status: result.status,
    at: now.toISOString(),
    total: result.total,
    missingCount: result.missing.length,
    missing: result.missing,
    reason: result.reason ?? null,
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch (error) {
    process.stderr.write(`[db-backup] 产物体检读数没能落盘（${file}）：${messageOf(error)}\n`);
  }
}

/**
 * 读最近一次产物体检读数；没有 / 读不通一律 null。
 * @param {string} root
 * @returns {{status:string, at:string|null, total:number, missingCount:number, missing:string[], reason:string|null} | null}
 */
export function readArtifactsCheckReport(root) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(artifactsCheckReportPath(root), "utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = /** @type {Record<string, unknown>} */ (parsed);
  const missing = Array.isArray(record["missing"])
    ? record["missing"].filter((x) => typeof x === "string")
    : [];
  const total = Number.isInteger(record["total"]) ? Number(record["total"]) : 0;
  const missingCount = Number.isInteger(record["missingCount"])
    ? Number(record["missingCount"])
    : missing.length;
  const at = typeof record["at"] === "string" && record["at"] !== "" ? record["at"] : null;
  const reason =
    typeof record["reason"] === "string" && record["reason"] !== "" ? record["reason"] : null;
  return {
    status: typeof record["status"] === "string" ? record["status"] : "unknown",
    at,
    total,
    missingCount,
    missing,
    reason,
  };
}

/**
 * 把恢复结果翻成给用户看的行（启动链三个入口共用一句话，别各写一份）。
 *
 * @param {{ status: "nothing-to-do" }
 *         | { status: "restored", from: string, safetyBackup: string | null, appDataNote?: string,
 *             appDataFiles?: number | null, manifestWarning?: string,
 *             artifactsNote?: string, artifactsRestored?: number, missingArtifacts?: string[] }
 *         | { status: "failed", reason: string, from: string | null, databaseRestored?: boolean }} result
 * @returns {{ level: "info" | "warn", lines: string[] } | null}
 */
export function restoreNotice(result) {
  switch (result.status) {
    case "nothing-to-do": {
      return null;
    }
    case "restored": {
      const missing = result.missingArtifacts ?? [];
      const manifestWarning = result.manifestWarning ?? "";
      /* 库里引用的产物有缺时，这一句的档位从 info 升到 warn：恢复出来的是「记录都在、
       * 图没了」的半个应用，不该在日志里长得像一次干净的恢复。 */
      return {
        level: missing.length > 0 || manifestWarning !== "" ? "warn" : "info",
        lines: [
          `数据库已从备份恢复（${result.from}）。${
            result.safetyBackup
              ? `恢复前的那一份已另存为 ${result.safetyBackup}，需要回退时可在设置页选它。`
              : ""
          }${result.appDataNote ? ` ${result.appDataNote}` : ""}`,
          ...(manifestWarning === "" ? [] : [manifestWarning]),
          ...(result.artifactsNote ? [result.artifactsNote] : []),
        ],
      };
    }
    default: {
      return {
        level: "warn",
        lines: [
          result.databaseRestored
            ? `数据库已换好，但恢复没能完全完成：${result.reason}。`
            : `数据库恢复没能完成：${result.reason}。`,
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
 * 轮转后对象清理的读数行：释放了多少、或为什么被拒。
 * @param {BackupResult} result
 * @returns {{ level: "info" | "warn", line: string } | null}
 */
function cleanupReadout(result) {
  if (!result.ok) {
    return null;
  }
  const cleanupResult = result.cleanup;
  if (cleanupResult === undefined) {
    return null;
  }
  if (!cleanupResult.ok) {
    return { level: "warn", line: `⚠ 备份对象清理被拒：${cleanupResult.reason}` };
  }
  if (cleanupResult.removed.length === 0) {
    return null;
  }
  return {
    level: "info",
    line: `已清理未被引用的备份对象：${String(cleanupResult.removed.length)} 个（释放 ${String(cleanupResult.freedBytes)} 字节）`,
  };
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
    const cleanupReading = cleanupReadout(result);
    return {
      level: cas?.level === "warn" || cleanupReading?.level === "warn" ? "warn" : "info",
      lines: [
        `${why}已自动备份数据库：${result.name}${
          result.pruned.length > 0
            ? `（按最近 ${BACKUP_KEEP} 份轮转，删掉 ${result.pruned.length} 份更早的）`
            : ""
        }`,
        ...(cas === null ? [] : [cas.line]),
        ...(cleanupReading === null ? [] : [cleanupReading.line]),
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
 * 按保留份数挑出「该删的那批」（纯函数，不碰磁盘）。
 *
 * 排序三级：时刻新→前；同秒按 ordinal 大→前；再同则按名字倒序（保证确定性）。
 * 只收认得出的备份名 —— 别的文件一律不动（用户丢进来的东西不许被程序删）。
 *
 * @param {string[]} names 目录里的文件名
 * @param {number} [keep]
 * @param {readonly string[]} [protect] **绝不删**的名字（恢复换文件时用：
 *   那份正在被恢复的备份不能被紧接着做退路备份的轮转删掉 —— 否则
 *   「先备份、再复制」这个顺序会在中间把源文件弄丢）
 * @returns {string[]} 该删的文件名（新→旧之外的那批）
 */
export function selectBackupsToPrune(names, keep = BACKUP_KEEP, protect = []) {
  /** @type {{ name: string, parsed: ParsedBackupName }[]} */
  const known = [];
  for (const name of names) {
    const parsed = parseBackupFileName(name);
    if (parsed !== null) {
      known.push({ name, parsed });
    }
  }
  known.sort((a, b) => {
    const at = a.parsed.startedAt ?? 0;
    const bt = b.parsed.startedAt ?? 0;
    if (at !== bt) {
      return bt - at;
    }
    if (a.parsed.ordinal !== b.parsed.ordinal) {
      return b.parsed.ordinal - a.parsed.ordinal;
    }
    return b.name.localeCompare(a.name);
  });
  /** 被保护的名字**不占保留份数**：它不是「最近 N 份」里的一份，是必须留着的。 */
  const protectedSet = new Set(protect);
  const candidates = known.filter((e) => !protectedSet.has(e.name));
  return candidates.slice(Math.max(0, keep)).map((e) => e.name);
}
