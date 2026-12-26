/**
 * `asset-store.ts` — 内容寻址资产库（CAS）的唯一入库入口（FR-TM-06）。
 *
 * 对象落点：`<storageRoot>/objects/sha256/<前两位>/<完整 sha256>`；逻辑引用统一为
 * `/api/generated/objects/sha256/<前两位>/<完整 sha256>`。写入走同目录临时文件 +
 * `fsync` + `rename` 发布；命中已有同哈希对象直接幂等复用。删除只删逻辑引用，
 * 共享 blob 不在业务删除路径里清理（物理清理只走显式维护性 GC）。
 * @module media/asset-store — 整文件 SHA-256 CAS 唯一入库出口
 */
import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { sha256FileHex, sha256HexBytes } from "~/lib/media/content-hash";
import {
  artifactDiskPath,
  casArtifactUrl,
  casObjectDiskPath,
  generatedRoot,
  isWithinGeneratedRoot,
} from "~/lib/media/output-paths";
import { logger } from "~/lib/core/logger";

type ExistingState = "match" | "mismatch" | "missing";

function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function inspectExistingCasObject(
  dest: string,
  sha256: string,
  size: number,
): Promise<ExistingState> {
  let actualSize: number;
  try {
    const st = await fs.stat(dest);
    if (!st.isFile()) {
      return "mismatch";
    }
    actualSize = st.size;
  } catch (error) {
    if (isNotFoundError(error)) {
      return "missing";
    }
    throw error;
  }
  if (actualSize !== size) {
    return "mismatch";
  }
  return (await sha256FileHex(dest)) === sha256 ? "match" : "mismatch";
}

/** 已存在的同哈希对象直接复用；损坏/不符的对象不覆盖、明确报错。 */
async function reuseExistingOrFail(dest: string, sha256: string, size: number): Promise<boolean> {
  const state = await inspectExistingCasObject(dest, sha256, size);
  if (state === "missing") {
    return false;
  }
  if (state === "match") {
    return true;
  }
  throw new Error(`CAS 对象已存在但内容校验不符：${sha256}`);
}

async function publishTempCasObject(
  temp: string,
  dest: string,
  sha256: string,
  size: number,
): Promise<void> {
  try {
    await fs.rename(temp, dest);
    return;
  } catch (error) {
    let state: ExistingState = "missing";
    try {
      state = await inspectExistingCasObject(dest, sha256, size);
    } catch (inspectError) {
      logger.warn(
        { error: inspectError instanceof Error ? inspectError.message : String(inspectError) },
        "cas_existing_object_inspect_failed",
      );
    }
    await fs.rm(temp, { force: true }).catch(() => undefined);
    if (state === "match") {
      return;
    }
    if (state === "mismatch") {
      throw new Error(`CAS 对象已存在但内容校验不符：${sha256}`, { cause: error });
    }
    throw error;
  }
}

async function fsyncFile(filePath: string): Promise<void> {
  const handle = await fs.open(filePath, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function casDestination(sha256: string, root: string): string {
  const dest = casObjectDiskPath(sha256, root);
  if (dest === null) {
    throw new Error("CAS 对象哈希不合法（须为 64 位小写十六进制）");
  }
  return dest;
}

async function publishBufferObject(
  buffer: Uint8Array,
  sha256: string,
  root: string,
): Promise<void> {
  const size = buffer.byteLength;
  const dest = casDestination(sha256, root);
  if (await reuseExistingOrFail(dest, sha256, size)) {
    return;
  }
  const dir = path.dirname(dest);
  await fs.mkdir(dir, { recursive: true });
  const temp = path.join(dir, `.tmp-${randomUUID()}`);
  try {
    const handle = await fs.open(temp, "wx");
    try {
      await handle.writeFile(buffer);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await publishTempCasObject(temp, dest, sha256, size);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 把来源产物存入 CAS，返回内容寻址的逻辑地址（`/api/generated/objects/sha256/…`）。
 *
 * 返回 `null` 的三种情况由调用点处置（统一按「入库失败」跳过或回滚）：来源地址
 * 解析不出来（不是产物地址）、解析结果越出产物根、磁盘上没有这个文件。
 * `assetId` 只为兼容既有调用签名保留：CAS 不再按资产 id 分目录，也不双写旧
 * `generated/assets/<assetId>/`。来源地址经 `artifactDiskPath` 解析，可读主根与
 * 只读 `previousRoots` 里的历史产物；写入目标始终是主根 `generatedRoot()` 下的
 * CAS 对象，不回写旧根。
 */
export async function copyIntoAssetStore(
  sourceUrl: string,
  _assetId?: string,
  root: string = generatedRoot(),
): Promise<string | null> {
  const source = artifactDiskPath(sourceUrl);
  if (source === null) {
    logger.warn(`[asset-store] 来源不是产物地址，拒绝入库：${sourceUrl}`);
    return null;
  }
  if (!isWithinGeneratedRoot(source)) {
    logger.warn(`[asset-store] 来源越出产物根，拒绝入库：${sourceUrl}`);
    return null;
  }
  let size: number;
  try {
    const st = await fs.stat(source);
    if (!st.isFile()) {
      logger.warn(`[asset-store] 来源不是文件：${source}`);
      return null;
    }
    size = st.size;
  } catch {
    logger.warn(`[asset-store] 来源文件不存在：${source}`);
    return null;
  }
  const sha256 = await sha256FileHex(source);
  const dest = casDestination(sha256, root);
  if (await reuseExistingOrFail(dest, sha256, size)) {
    return casArtifactUrl(sha256);
  }
  const dir = path.dirname(dest);
  await fs.mkdir(dir, { recursive: true });
  const temp = path.join(dir, `.tmp-${randomUUID()}`);
  try {
    await fs.copyFile(source, temp);
    await fsyncFile(temp);
    await publishTempCasObject(temp, dest, sha256, size);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  return casArtifactUrl(sha256);
}

/**
 * 把远端生图 / 上传 / 项目包导入的字节写入 CAS，返回内容寻址的逻辑地址。
 *
 * `assetId` / `extension` 只为兼容既有调用签名保留（旧调用仍可传）；CAS 对象名只由
 * 内容哈希决定，扩展名不进磁盘路径。传入时仍校验形状，防止旧调用把越界值带进来。
 */
export async function writeBufferIntoAssetStore(
  buffer: Uint8Array,
  assetId?: string,
  extension?: string,
  root: string = generatedRoot(),
): Promise<string> {
  if (assetId !== undefined && !/^[A-Za-z0-9_-]+$/.test(assetId)) {
    throw new Error("资产标识不合法");
  }
  if (extension !== undefined && !/^[a-z0-9]+$/.test(extension)) {
    throw new Error("图片扩展名不合法");
  }
  const sha256 = sha256HexBytes(buffer);
  await publishBufferObject(buffer, sha256, root);
  return casArtifactUrl(sha256);
}

/**
 * 逻辑删除不再清理共享 blob：同一 CAS 对象可能被多个资产 / 角色 / 项目包引用。
 * 物理清理只走显式维护性 GC（确认无其他机器引用或处于单写维护模式）。
 */
export async function removeAssetStoreDir(
  _assetId?: string,
  _root: string = generatedRoot(),
): Promise<void> {
  await Promise.resolve();
}
