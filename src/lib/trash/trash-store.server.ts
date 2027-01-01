/* sequential-await: 删除链逐条搬 / 逐批读清单要顺序落盘与稳定排序 */
/**
 * 项目回收站的**磁盘实现**（批次目录 + 清单 + 恢复 + 配额清理）。
 *
 * 为什么收成这一处：删除动作散在路由里各自 `fs.rm` / `fs.unlink` 时，
 * 既看不见「删了多少、删了什么」，也没法恢复；用户在系统回收站里堆出数万条
 * 之后清理直接满载。所以应用自己的删除链只走这一个出口：
 *
 *   · `moveToTrash()`   —— 用户资产删除：按**批**移进 `.comfyui-trash/<批次>/`，
 *     整批一份 `manifest.json`（原路径 / 时间 / 大小 / 文件数 / 原因 / 过期时刻）；
 *     同卷优先 `rename`，跨卷（EXDEV）回退「复制 → 删源」。
 *   · `restoreTrashEntry()` —— 单条恢复回原路径；撞名**不覆盖**（并列「(恢复 N)」）。
 *   · `purgeTrashBatch()` / `purgeAllTrash()` —— 彻底删除（整批整树）。
 *   · `autoCleanTrash()` —— 按设置里的天数 / 容量 / 文件数上限淘汰最旧批次。
 *
 * 派生文件（任务产物 / 预览缓存 / 临时渲染 / 任务日志）**不进这里**：它们没有恢复
 * 价值，走各自的上限清理（`task.delete` / `project.delete` 里仍是直删）。
 *
 * 失败路径一律记日志（`logger.warn`）并把失败条目回给调用方 —— 不静默吞掉，
 * 界面侧有「占用与最近一次清理结果」的读数出口（`trashStatus()`）。
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { logger } from "~/lib/core/logger";
import { errorMessage, errorText } from "~/lib/error-message";
import { compareText } from "~/lib/ordered-set";

import {
  TRASH_DIR_NAME,
  TRASH_FILES_SUBDIR,
  TRASH_MANIFEST_FILE,
  batchDirName,
  conflictName,
  expiryOf,
  isValidBatchId,
  isValidEntryId,
  parseTrashManifest,
  summarizeBatch,
  toTrashPolicy,
  type TrashBatchSummary,
  type TrashEntry,
  type TrashManifest,
  type TrashPolicy,
  type TrashReason,
} from "./trash-spec";

const fsp = fs.promises;

/** 失败路径的日志出口（硬规则 4）：动作前缀与详情都走 `~/lib/error-message` 那一份。 */
function warnTrash(action: string, error: unknown, detail?: string): void {
  const head = detail === undefined ? "" : `${detail} — `;
  logger.warn(`[trash] ${head}${errorText(error, action)}`);
}

/**
 * 回收站根目录：默认 `<cwd>/.comfyui-trash`；`COMFYAPP_TRASH_ROOT` 可整体换根
 * （与 `COMFYAPP_GENERATED_ROOT` 同形 —— 用例靠它把回收站落到临时目录，
 * 一次也不碰真实工作树）。
 */
export function trashRoot(cwd: string = process.cwd()): string {
  const override = process.env["COMFYAPP_TRASH_ROOT"]?.trim() ?? "";
  if (override !== "") {
    return path.resolve(cwd, override);
  }
  return path.join(cwd, TRASH_DIR_NAME);
}

/** 批次目录（id 先过形态判据：外部输入不许拼出根外路径）。 */
export function trashBatchDir(batchId: string, cwd: string = process.cwd()): string | null {
  if (!isValidBatchId(batchId)) {
    return null;
  }
  return path.join(trashRoot(cwd), batchId);
}

/** 条目在批次目录里的磁盘路径（entryId 先过形态判据）。 */
function entryDiskPath(batchDir: string, entryId: string): string | null {
  if (!isValidEntryId(entryId)) {
    return null;
  }
  return path.join(batchDir, ...entryId.split("/"));
}

/** 策略读自 app 设置（缺键 / 坏值由 `toTrashPolicy` 回落默认）。 */
export function currentTrashPolicy(): TrashPolicy {
  const settings = getSettingsSync();
  return toTrashPolicy({
    maxBytes: settings.trashMaxBytes,
    maxFiles: settings.trashMaxFiles,
    retentionDays: settings.trashRetentionDays,
  });
}

function isCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && String(error.code) === code
  );
}

function randomSuffix(): string {
  return randomBytes(3).toString("hex");
}

/** 一条路径的体量读数（目录递归累加；读不动的条目按 0 计并记 warn）。 */
async function measure(target: string): Promise<{
  exists: boolean;
  fileCount: number;
  isDirectory: boolean;
  sizeBytes: number;
}> {
  let stat: fs.Stats;
  try {
    stat = await fsp.lstat(target);
  } catch (error) {
    warnTrash("读取待回收条目失败（按 0 计）", error, target);
    return { exists: false, fileCount: 0, isDirectory: false, sizeBytes: 0 };
  }
  if (!stat.isDirectory()) {
    return { exists: true, fileCount: 1, isDirectory: false, sizeBytes: stat.size };
  }
  let sizeBytes = 0;
  let fileCount = 0;
  const stack: Array<string> = [target];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) {
      break;
    }
    let names: Array<fs.Dirent>;
    try {
      names = await fsp.readdir(dir, { withFileTypes: true });
    } catch (error) {
      warnTrash("遍历目录失败（跳过）", error, dir);
      continue;
    }
    for (const entry of names) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      fileCount += 1;
      try {
        const info = await fsp.lstat(abs);
        sizeBytes += info.size;
      } catch (error) {
        warnTrash("统计文件大小失败（按 0 计）", error, abs);
      }
    }
  }
  return { exists: true, fileCount, isDirectory: true, sizeBytes };
}

/** 把一条路径搬进批次目录：同卷 `rename`，跨卷回退「复制 → 删源」。 */
async function moveIntoBatch(source: string, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(source, dest);
    return;
  } catch (error) {
    if (!isCode(error, "EXDEV")) {
      throw error;
    }
  }
  const stat = await fsp.lstat(source);
  if (stat.isDirectory()) {
    await fsp.cp(source, dest, { recursive: true });
  } else {
    await fsp.copyFile(source, dest);
  }
  await fsp.rm(source, { recursive: true, force: true });
}

/** 一次删除的回执：成功进了哪一批、哪几条没搬成（带原因）。 */
export type MoveToTrashResult = {
  batchId: string | null;
  entryCount: number;
  failures: Array<{ message: string; path: string }>;
};

/**
 * 把一批用户资产移进回收站（一次删除动作 = 一批）。
 *
 * 部分失败不抛：搬不成的条目逐条记 `failures` 并记 warn 日志，调用方据此报给
 * 用户（硬规则 4：失败路径要有日志 + 用户可见出口）。**一条都没搬成就不留空批次**。
 */
export async function moveToTrash(input: {
  now?: Date;
  paths: Array<string>;
  policy?: TrashPolicy;
  reason: TrashReason;
}): Promise<MoveToTrashResult> {
  const now = input.now ?? new Date();
  const policy = input.policy ?? currentTrashPolicy();
  const root = trashRoot();
  const failures: Array<{ message: string; path: string }> = [];
  if (input.paths.length === 0) {
    return { batchId: null, entryCount: 0, failures };
  }
  const batchId = batchDirName(now, input.reason, randomSuffix());
  const batchDir = path.join(root, batchId);
  const entries: Array<TrashEntry> = [];
  let index = 0;
  for (const source of input.paths) {
    const base = path.basename(source);
    if (base === "" || base === "." || base === "..") {
      failures.push({ message: "路径没有可用的末段名字", path: source });
      continue;
    }
    const entryId = `${TRASH_FILES_SUBDIR}/${String(index)}/${base}`;
    const dest = path.join(batchDir, ...entryId.split("/"));
    try {
      /* 先量再搬（`measure` 里的 lstat 顺手判了「在不在」）：源已经不在了就记一条
       * 失败并继续，**不建批次目录** —— 否则一次空删除会在盘上留下一个只有目录壳
       * 的回收站根（`mkdir` 就在 `moveIntoBatch` 里）。 */
      const measured = await measure(source);
      if (!measured.exists) {
        failures.push({ message: "源路径已不存在", path: source });
        continue;
      }
      await moveIntoBatch(source, dest);
      entries.push({
        deletedAt: now.toISOString(),
        entryId,
        expiresAt: expiryOf(now, policy.retentionDays),
        fileCount: measured.fileCount,
        isDirectory: measured.isDirectory,
        originalPath: path.resolve(source),
        reason: input.reason,
        sizeBytes: measured.sizeBytes,
      });
      index += 1;
    } catch (error) {
      const message = errorMessage(error, String(error));
      logger.warn(`[trash] ${source} — ${errorText(error, "移入回收站失败", String(error))}`);
      failures.push({ message, path: source });
      if (isCode(error, "ENOENT")) {
        continue;
      }
    }
  }
  if (entries.length === 0) {
    await fsp.rm(batchDir, { recursive: true, force: true }).catch((error: unknown) => {
      warnTrash("清掉空批次失败", error, batchDir);
    });
    return { batchId: null, entryCount: 0, failures };
  }
  const manifest: TrashManifest = { batchId, createdAt: now.toISOString(), entries };
  try {
    await fsp.writeFile(
      path.join(batchDir, TRASH_MANIFEST_FILE),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
  } catch (error) {
    const message = errorMessage(error, String(error));
    logger.warn(
      `[trash] ${batchDir} — ${errorText(error, "清单落盘失败（批次不可恢复）", message)}`,
    );
    failures.push({ message: `清单落盘失败：${message}`, path: batchDir });
  }
  return { batchId, entryCount: entries.length, failures };
}

/** 读一批的清单（目录名与清单里的 batchId 必须一致；读不懂回 null）。 */
export async function readTrashManifest(batchId: string): Promise<TrashManifest | null> {
  const dir = trashBatchDir(batchId);
  if (dir === null) {
    return null;
  }
  let raw: string;
  try {
    raw = await fsp.readFile(path.join(dir, TRASH_MANIFEST_FILE), "utf8");
  } catch (error) {
    warnTrash("读清单失败", error, dir);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    warnTrash("清单不是合法 JSON", error, dir);
    return null;
  }
  const manifest = parseTrashManifest(parsed);
  if (manifest === null || manifest.batchId !== batchId) {
    logger.warn(`[trash] 清单形状不符或批次号对不上，按不可恢复处理：${dir}`);
    return null;
  }
  return manifest;
}

/** 列出全部批次（按创建时刻倒序；无清单 / 读不懂的目录不列出但记 warn）。 */
export async function listTrashBatches(): Promise<Array<TrashBatchSummary>> {
  const root = trashRoot();
  let names: Array<string>;
  try {
    const entries = await fsp.readdir(root, { withFileTypes: true });
    names = [];
    for (const entry of entries) {
      if (entry.isDirectory()) {
        names.push(entry.name);
      }
    }
  } catch (error) {
    if (isCode(error, "ENOENT")) {
      return [];
    }
    warnTrash("列回收站目录失败", error, root);
    return [];
  }
  const summaries: Array<TrashBatchSummary> = [];
  for (const name of names) {
    const manifest = await readTrashManifest(name);
    if (manifest !== null) {
      summaries.push(summarizeBatch(manifest));
    }
  }
  return summaries.sort((a, b) => compareText(b.createdAt, a.createdAt));
}

/** 清掉一整批（彻底删除，不可恢复）。 */
export async function purgeTrashBatch(batchId: string): Promise<boolean> {
  const dir = trashBatchDir(batchId);
  if (dir === null) {
    return false;
  }
  try {
    await fsp.rm(dir, { recursive: true, force: true });
    return true;
  } catch (error) {
    warnTrash("清空批次失败", error, dir);
    return false;
  }
}

/** 清空整个回收站。 */
export async function purgeAllTrash(): Promise<{ removedBatches: number }> {
  const batches = await listTrashBatches();
  let removedBatches = 0;
  for (const batch of batches) {
    if (await purgeTrashBatch(batch.batchId)) {
      removedBatches += 1;
    }
  }
  return { removedBatches };
}

/**
 * 恢复一条：搬回它原来的路径。撞名**不覆盖**（并列「(恢复 N)」），返回实际落点。
 *
 * 找不到批次 / 条目 / 磁盘上那份已经不在了 ⇒ 抛错，由路由转成可读文案。
 */
export async function restoreTrashEntry(
  batchId: string,
  entryId: string,
): Promise<{ conflict: boolean; restoredTo: string }> {
  const manifest = await readTrashManifest(batchId);
  const dir = trashBatchDir(batchId);
  if (manifest === null || dir === null) {
    throw new Error("这一批的清单读不到，无法恢复");
  }
  const entry = manifest.entries.find((one) => one.entryId === entryId);
  if (entry === undefined) {
    throw new Error("这批里没有这一条");
  }
  const source = entryDiskPath(dir, entryId);
  if (source === null) {
    throw new Error("条目路径不合法");
  }
  let restoredTo = entry.originalPath;
  let conflict = false;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fsp.lstat(restoredTo);
    } catch (error) {
      if (!isCode(error, "ENOENT")) {
        throw error;
      }
      break;
    }
    if (attempt > 99) {
      throw new Error("目标路径一直撞名（超过 99 次），放弃恢复");
    }
    restoredTo = conflictName(entry.originalPath, attempt);
    conflict = true;
  }
  await fsp.mkdir(path.dirname(restoredTo), { recursive: true });
  await moveIntoBatch(source, restoredTo);
  /* 恢复成功后把这批清单里的那一条摘掉；整批空了就把批次目录一起收掉。 */
  const remaining = manifest.entries.filter((one) => one.entryId !== entryId);
  if (remaining.length === 0) {
    await fsp.rm(dir, { recursive: true, force: true }).catch((error: unknown) => {
      warnTrash("收掉已空批次失败", error, dir);
    });
  } else {
    const next: TrashManifest = { ...manifest, entries: remaining };
    await fsp
      .writeFile(path.join(dir, TRASH_MANIFEST_FILE), JSON.stringify(next, null, 2), "utf8")
      .catch((error: unknown) => {
        warnTrash("恢复后回写清单失败", error, dir);
      });
  }
  return { conflict, restoredTo };
}
