import { isRecord } from "~/lib/is-record";
import { compareText } from "~/lib/ordered-set";
/**
 * 项目回收站的**纯形状与纯判定**（无 IO、无 React）。
 *
 * 为什么要有这一域（不把废弃文件扔进系统回收站）：
 *   · 应用受管的废弃文件此前走系统回收站，一次批量删就堆出数万个条目，
 *     清理慢到满载；逐条进 OS 回收站也让清理很重；
 *   · 所以应用自己给一个**项目内**的回收站：按批次聚合（一批一个目录 + 一份清单），
 *     用户主动删的资产可恢复；派生缓存 / 临时产物**不进来**（它们走各自的 TTL / 上限）。
 *
 * 这一层只回答纯逻辑的事：**批次目录叫什么**、**清单是不是这份清单**、
 * **该淘汰哪几批**、**恢复时撞名怎么办**。碰磁盘的部分全在 `./trash-store.server`。
 */

/** 回收站目录名：落在应用根下（隐藏、gitignore、排除在监听 / 扫描 / 备份之外）。 */
export const TRASH_DIR_NAME = ".comfyui-trash";
/** 每批的清单文件名。 */
export const TRASH_MANIFEST_FILE = "manifest.json";
/** 每批里「被删的东西」住的那一层子目录。 */
export const TRASH_FILES_SUBDIR = "files";

/** 默认保留天数（超过即自动清理）。 */
export const TRASH_DEFAULT_RETENTION_DAYS = 7;
/** 默认容量上限（字节）。 */
export const TRASH_DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** 默认文件数上限（0 = 不限制）。 */
export const TRASH_DEFAULT_MAX_FILES = 20_000;

/** 保留期的合法区间（设置页输入与清单过期时刻共用这一份）。 */
export const TRASH_RETENTION_DAYS_MIN = 1;
export const TRASH_RETENTION_DAYS_MAX = 365;
/** 容量上限的合法区间（字节）。 */
export const TRASH_MAX_BYTES_MIN = 64 * 1024 * 1024;
export const TRASH_MAX_BYTES_MAX = 200 * 1024 * 1024 * 1024;

/**
 * 一次删除的**原因**（写进清单，也进批次目录名）。
 *
 * 只有用户资产会进来；派生文件（任务产物 / 预览缓存 / 临时抽帧 / 任务日志）
 * 一律不进 —— 它们没有恢复价值，走各自的上限清理。
 */
export type TrashReason = "material-delete";

/** 原因 → 批次目录名里的短 token（ASCII，目录名可读且跨平台合法）。 */
const REASON_TOKENS: Record<TrashReason, string> = {
  "material-delete": "material",
};

/** 原因 → 用户看的一句话（清单与设置页共用）。 */
const REASON_LABELS: Record<TrashReason, string> = {
  "material-delete": "删除素材",
};

export function trashReasonLabel(reason: TrashReason): string {
  return REASON_LABELS[reason];
}

/** 放宽到「外来字符串」的判据：清单是从磁盘读回来的 JSON，值不可信。 */
export function isTrashReason(value: unknown): value is TrashReason {
  return typeof value === "string" && Object.hasOwn(REASON_TOKENS, value);
}

/** 配额策略（天数 / 字节 / 文件数，三者同时生效）。 */
export type TrashPolicy = {
  maxBytes: number;
  maxFiles: number;
  retentionDays: number;
};

/** 一条被回收的**条目**（一次删除动作里的一个路径；目录只记 1 条但带 fileCount）。 */
export type TrashEntry = {
  deletedAt: string;
  /** 批次内相对路径（`files/<n>/<名字>`），恢复时从这儿搬回原路径。 */
  entryId: string;
  expiresAt: string;
  fileCount: number;
  isDirectory: boolean;
  /** 删除前的绝对路径（恢复目标）。 */
  originalPath: string;
  reason: TrashReason;
  sizeBytes: number;
};

/** 一批（一次删除动作）的清单。 */
export type TrashManifest = {
  batchId: string;
  createdAt: string;
  entries: Array<TrashEntry>;
};

/** 设置页 / 状态接口要的每批摘要。 */
export type TrashBatchSummary = {
  batchId: string;
  createdAt: string;
  entryCount: number;
  /** 这批里最早过期的那一刻（ISO），用来给界面念「还能留到什么时候」。 */
  expiresAt: string;
  fileCount: number;
  reasons: Array<TrashReason>;
  sizeBytes: number;
};

/** 时间戳 → 紧凑本地时刻 `YYYYMMDD-HHmmss`（批次目录名用）。 */
export function compactStamp(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * 批次目录名：`<时刻>-<原因 token>-<随机后缀>`。
 *
 * 随机后缀由调用方给（纯函数不取随机源）：同一秒内连删两次不能撞名。
 */
export function batchDirName(at: Date, reason: TrashReason, suffix: string): string {
  return `${compactStamp(at)}-${REASON_TOKENS[reason]}-${suffix}`;
}

/** 批次 id 的形态：只认 `batchDirName` 造出来的那一形（外来输入一律先过这一关）。 */
export function isValidBatchId(value: unknown): value is string {
  return typeof value === "string" && /^\d{8}-\d{6}-[a-z]+-[a-z0-9]{1,12}$/.test(value);
}

/** 条目 id 的形态（批次内相对路径 `files/<n>/<名字>`；文件名可以带中文与空格）。 */
export function isValidEntryId(value: unknown): value is string {
  return typeof value === "string" && /^files\/\d+\/[^/\\]+$/.test(value);
}

function isIsoish(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !Number.isNaN(Date.parse(value));
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** 一条条目：逐字段形状判据（任何一条不成立就整份清单作废）。 */
function parseTrashEntry(item: unknown): TrashEntry | null {
  if (!isRecord(item)) {
    return null;
  }
  const entryId = item["entryId"];
  const originalPath = item["originalPath"];
  const deletedAt = item["deletedAt"];
  const expiresAt = item["expiresAt"];
  const reason = item["reason"];
  const sizeBytes = item["sizeBytes"];
  const fileCount = item["fileCount"];
  const isDirectory = item["isDirectory"];
  if (
    !isValidEntryId(entryId) ||
    typeof originalPath !== "string" ||
    originalPath === "" ||
    !isIsoish(deletedAt) ||
    !isIsoish(expiresAt) ||
    !isTrashReason(reason) ||
    !isNonNegInt(sizeBytes) ||
    !isNonNegInt(fileCount) ||
    typeof isDirectory !== "boolean"
  ) {
    return null;
  }
  return { deletedAt, entryId, expiresAt, fileCount, isDirectory, originalPath, reason, sizeBytes };
}

/**
 * 外来 JSON → 清单（读不懂返回 null，**不抛**：消费者是已经出故障时的清理流程）。
 *
 * 逐字段判据与 `parse*` 那一族同口径：字符串要非空、数字要非负整数、时间要能
 * 解析成日期；任何一条不成立就整份作废 —— 半份清单会让恢复把文件搬回错地方。
 */
export function parseTrashManifest(value: unknown): TrashManifest | null {
  if (!isRecord(value)) {
    return null;
  }
  const batchId = value["batchId"];
  const createdAt = value["createdAt"];
  const rawEntries = value["entries"];
  if (!isValidBatchId(batchId) || !isIsoish(createdAt) || !Array.isArray(rawEntries)) {
    return null;
  }
  const entries: Array<TrashEntry> = [];
  for (const item of rawEntries) {
    const entry = parseTrashEntry(item);
    if (entry === null) {
      return null;
    }
    entries.push(entry);
  }
  return { batchId, createdAt, entries };
}

/** 一批的摘要（清单 → 界面读数）。 */
export function summarizeBatch(manifest: TrashManifest): TrashBatchSummary {
  const reasons = [...new Set(manifest.entries.map((entry) => entry.reason))];
  const expiresAt = manifest.entries.reduce(
    (earliest, entry) => (entry.expiresAt < earliest ? entry.expiresAt : earliest),
    manifest.entries[0]?.expiresAt ?? manifest.createdAt,
  );
  return {
    batchId: manifest.batchId,
    createdAt: manifest.createdAt,
    entryCount: manifest.entries.length,
    expiresAt,
    fileCount: manifest.entries.reduce((sum, entry) => sum + entry.fileCount, 0),
    reasons,
    sizeBytes: manifest.entries.reduce((sum, entry) => sum + entry.sizeBytes, 0),
  };
}

/** 过期时刻：`deletedAt + retentionDays`（ISO 串）。 */
export function expiryOf(deletedAt: Date, retentionDays: number): string {
  return new Date(deletedAt.getTime() + retentionDays * 86_400_000).toISOString();
}

/** 保留天数夹进合法区间（设置文件里可能是外来值 / 老版本缺键）。 */
export function normalizeRetentionDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TRASH_DEFAULT_RETENTION_DAYS;
  }
  const rounded = Math.round(value);
  if (rounded < TRASH_RETENTION_DAYS_MIN) {
    return TRASH_RETENTION_DAYS_MIN;
  }
  if (rounded > TRASH_RETENTION_DAYS_MAX) {
    return TRASH_RETENTION_DAYS_MAX;
  }
  return rounded;
}

/** 容量上限夹进合法区间。 */
export function normalizeMaxBytes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TRASH_DEFAULT_MAX_BYTES;
  }
  const rounded = Math.round(value);
  if (rounded < TRASH_MAX_BYTES_MIN) {
    return TRASH_MAX_BYTES_MIN;
  }
  if (rounded > TRASH_MAX_BYTES_MAX) {
    return TRASH_MAX_BYTES_MAX;
  }
  return rounded;
}

/** 文件数上限夹进合法区间（0 表示不限制文件数）。 */
export function normalizeMaxFiles(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TRASH_DEFAULT_MAX_FILES;
  }
  return Math.max(0, Math.round(value));
}

/** 把一份「读回来的三格」收敛成策略（缺键 / 坏值一律回落默认）。 */
export function toTrashPolicy(input: {
  maxBytes?: unknown;
  maxFiles?: unknown;
  retentionDays?: unknown;
}): TrashPolicy {
  return {
    maxBytes: normalizeMaxBytes(input.maxBytes),
    maxFiles: normalizeMaxFiles(input.maxFiles),
    retentionDays: normalizeRetentionDays(input.retentionDays),
  };
}

/**
 * 该淘汰哪几批（**过期优先，然后最旧优先**，直到容量与文件数都回到上限内）。
 *
 * 三件同时生效：
 *   ① 过期（`expiresAt <= now`）一律淘汰；
 *   ② 剩下仍超容量上限 → 从最旧的开始淘汰，直到回到上限内；
 *   ③ 仍超文件数上限（`maxFiles > 0`）→ 同上。
 *
 * 返回被淘汰批次的 id（顺序即淘汰顺序）。纯函数：不碰磁盘，调用方按名单删。
 */
export function selectEvictions(
  batches: ReadonlyArray<TrashBatchSummary>,
  policy: TrashPolicy,
  now: Date,
): Array<string> {
  const nowMs = now.getTime();
  const oldestFirst = [...batches].sort((a, b) => compareText(a.createdAt, b.createdAt));
  const evicted: Array<string> = [];
  const evictedSet = new Set<string>();
  for (const batch of oldestFirst) {
    if (Date.parse(batch.expiresAt) <= nowMs) {
      evicted.push(batch.batchId);
      evictedSet.add(batch.batchId);
    }
  }
  let bytes = 0;
  let files = 0;
  for (const batch of oldestFirst) {
    if (!evictedSet.has(batch.batchId)) {
      bytes += batch.sizeBytes;
      files += batch.fileCount;
    }
  }
  for (const batch of oldestFirst) {
    if (evictedSet.has(batch.batchId)) {
      continue;
    }
    const overBytes = bytes > policy.maxBytes;
    const overFiles = policy.maxFiles > 0 && files > policy.maxFiles;
    if (!overBytes && !overFiles) {
      break;
    }
    evicted.push(batch.batchId);
    evictedSet.add(batch.batchId);
    bytes -= batch.sizeBytes;
    files -= batch.fileCount;
  }
  return evicted;
}

/**
 * 恢复时的冲突处理：目标路径已存在 → 并列一个不覆盖的名字。
 *
 * 判据是「**绝不覆盖**用户文件」（与迁移搬根同一条纪律）：`a/b.png` 占着时，
 * 候选依次是 `a/b (恢复 1).png`、`a/b (恢复 2).png`…（保留扩展名，放在同一目录）。
 */
export function conflictName(originalPath: string, attempt: number): string {
  const sep = originalPath.includes("\\") ? "\\" : "/";
  const cut = originalPath.lastIndexOf(sep);
  const dir = cut === -1 ? "" : originalPath.slice(0, cut + 1);
  const name = cut === -1 ? originalPath : originalPath.slice(cut + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  return `${dir}${stem} (恢复 ${attempt})${ext}`;
}

/** 用了多少（界面读数与配额判定用；纯计算）。 */
export function trashUsageOf(batches: ReadonlyArray<TrashBatchSummary>): {
  batchCount: number;
  bytes: number;
  fileCount: number;
} {
  return {
    batchCount: batches.length,
    bytes: batches.reduce((sum, batch) => sum + batch.sizeBytes, 0),
    fileCount: batches.reduce((sum, batch) => sum + batch.fileCount, 0),
  };
}
