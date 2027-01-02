/* 数据库备份 / 恢复的**服务端取用口**（D6，ISSUE #1611）。
 *
 * ── 为什么这里是「薄封装」而不是第二份实现 ────────────────────────────────
 *
 * 备份必须发生在**会丢结构的同步之前**，而那一刻运行的是 `scripts/db/db-sync.mjs`
 * —— 一个由启动编排用裸 `node` spawn、只认 `.mjs` 的纯 Node 宿主（见
 * `db-schema-state.mjs` 文件头）。所以**真正的实现只有一份**，在
 * `scripts/db/db-backup-core.mjs`；本模块只做两件事：
 *
 *   1. 给它一层带类型的取用面（`.mjs` 不在 tsconfig 的扫描面里，接口靠这份
 *      声明收口 —— 与 `src/app/api/schema/push/route.ts` 取 `db-schema-state.mjs`
 *      同一形态）；
 *   2. 把「应用根」这个锚点收在这里，调用点不各自拼路径。
 *
 * 本模块**不重新实现**任何判据：命名、轮转选择、`integrity_check` 验证、标记
 * 读写、换文件全都只在那一个 `.mjs` 里。谁想改口径就改那里、连两侧一起生效
 * （§12.12 / §12.18）。
 *
 * ── §18.4 三选一：第一类（全部出口只能服务端用）──────────────────────────
 *
 * 它的每一个出口都要碰 `node:fs` / `node:sqlite`，而消费方只有 REST route 与
 * 启动链 —— 浏览器图无论如何都不该引它。声明形式的判定与登记见
 * `tests/lib-node-only-declarations.test.ts`。
 */
import "server-only";

import {
  BACKUP_KEEP,
  backupDir,
  cleanupUnreferencedBackupObjects,
  clearRestoreRequest as clearRestoreRequestCore,
  createBackup,
  listBackups,
  listBackupsWithAppData,
  pruneBackups,
  readLastRestoreResult as readLastRestoreResultCore,
  readRestoreReport,
  readRestoreRequest,
  readRestoreRequestState as readRestoreRequestStateCore,
  requestRestore,
  verifyBackupFile,
} from "../../../scripts/db/db-backup-core.mjs";
import { runArtifactsCheck } from "../../../scripts/db/backup-artifacts.mjs";
import { readArtifactsCheckReport } from "../../../scripts/db/db-backup-core-parts.mjs";
import {
  createAppDataBackup as createAppDataBackupCore,
  importBackupFromDir as importBackupFromDirCore,
  listAppDataBackups as listAppDataBackupSetsCore,
} from "../../../scripts/db/app-data-backup.mjs";

export { BACKUP_KEEP, backupDir, createBackup, listBackups, pruneBackups };
export { cleanupUnreferencedBackupObjects };
export {
  readArtifactsCheckReport,
  readRestoreReport,
  readRestoreRequest,
  requestRestore,
  runArtifactsCheck,
  verifyBackupFile,
};

/** 待恢复标记（写入后到下次启动之间一直有效）。 */
export type PendingRestore = {
  appDataDir: string | null;
  at: string | null;
  file: string;
};

/** 待恢复标记的读取状态：显式区分「没有标记」与「标记损坏」。 */
export type RestoreRequestState = {
  corrupt: string | null;
  request: PendingRestore | null;
};

/** 最近一次启动恢复的结果。 */
export type LastRestoreResult = {
  appDataNote?: string;
  at: string | null;
  from: string | null;
  reason?: string;
  safetyBackup?: string | null;
  status: "restored" | "failed";
};

/** 读待恢复标记并显式报告损坏（与只读 `readRestoreRequest` 同源）。 */
export function readRestoreRequestState(root: string): RestoreRequestState {
  return readRestoreRequestStateCore(root);
}

/** 取消待恢复登记：删掉标记，下次启动不再恢复。 */
export function clearRestoreRequest(root: string): { ok: true } | { ok: false; reason: string } {
  return clearRestoreRequestCore(root);
}

/** 读最近一次启动恢复的结果（给设置页显示失败原因）。 */
export function readLastRestoreResult(root: string): LastRestoreResult | null {
  return readLastRestoreResultCore(root);
}

/** 一份可选备份在**界面上**的形状（不含绝对路径 —— 视图层不需要、也不该有）。
 *  `hasAppData` / `pairedAppDataDir` 由服务端按快照键精确算出，视图层不再按
 *  时刻子串猜配对。 */
export type BackupEntry = {
  /** 文件名里的时刻（毫秒）；形态认不出时 null。 */
  at: number | null;
  /** 是否有与之精确配套的本机应用数据备份。 */
  hasAppData: boolean;
  name: string;
  /** 配套的应用数据备份目录名（无则 null），恢复时原样传给 `backupRestore`。 */
  pairedAppDataDir: string | null;
  size: number;
};

/** 备份目录里认得出的那批，新→旧（同秒按 ordinal 倒序）。用户自己丢进来的文件不在其中。 */
export function listBackupEntries(root: string): Array<BackupEntry> {
  return listBackupsWithAppData(root).map(
    (entry: {
      at: number | null;
      hasAppData: boolean;
      name: string;
      pairedAppDataDir: string | null;
      size: number;
    }) => ({
      name: entry.name,
      size: entry.size,
      at: entry.at,
      hasAppData: entry.hasAppData,
      pairedAppDataDir: entry.pairedAppDataDir,
    }),
  );
}

/** 一套本机应用数据备份（目录名 + 文件数 + 字节；时刻与数据库快照同刻配对）。 */
export type AppDataBackupSet = {
  at: number | null;
  bytes: number;
  files: number;
  name: string;
};

/** 列出本机应用数据的备份套（新→旧；与数据库备份按同刻配对）。
 *  @param {string} root 应用根 */
export function listAppDataBackupSets(root: string): Array<AppDataBackupSet> {
  return listAppDataBackupSetsCore(root);
}

/** 做一份本机应用数据备份（与数据库备份同一 `now`，两份合成一套完整备份）。
 *  @param {string} root 应用根 */
export function createAppDataBackup(root: string): ReturnType<typeof createAppDataBackupCore> {
  return createAppDataBackupCore(root);
}

/** 从用户指定的目录导入备份件（数据库快照过 integrity_check；应用数据整目录拷回）。
 *  @param {string} root 应用根
 *  @param {string} dir 用户指定的目录 */
export function importBackupFromDirectory(
  root: string,
  dir: string,
): ReturnType<typeof importBackupFromDirCore> {
  return importBackupFromDirCore(root, dir, { verify: verifyBackupFile });
}
