/**
 * `character-store.ts` — 角色库立绘的 CAS 落盘入口（FR-TM-06）。
 *
 * 立绘与资产库、参考素材库、项目包导入共用 `asset-store.ts` 这一条 CAS 入库入口，
 * 不再按角色 id 分目录双写旧 `generated/character-library/<characterId>/`。
 * @module character/character-store — 角色立绘委托 CAS 唯一入库出口
 */
import "server-only";

import { promises as fs } from "node:fs";

import { copyIntoAssetStore } from "~/lib/media/asset-store";
import { artifactDiskPath, generatedRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";

/**
 * 把来源任务产物存入 CAS，返回内容寻址的逻辑地址。
 * 返回 `null` 的三种情况由调用点处置（该角色按「生成失败 / 产物缺失」回写）：
 * 来源地址解析不出来、解析结果越出产物根、磁盘上没有这个文件。
 */
export async function copyIntoCharacterStore(
  sourceUrl: string,
  characterId?: string,
  root: string = generatedRoot(),
): Promise<string | null> {
  return await copyIntoAssetStore(sourceUrl, characterId, root);
}

/**
 * 逻辑删除不再清理共享 blob：同一 CAS 对象可能被多个角色 / 资产 / 项目引用，
 * 物理清理只走显式维护性 GC（确认无其他机器引用或处于单写维护模式）。
 */
export async function removeCharacterStoreDir(
  _characterId?: string,
  _root: string = generatedRoot(),
): Promise<void> {
  await Promise.resolve();
}

/**
 * 逻辑删除单张立绘同样不删共享 blob：库行 / 候选列表移除引用即可。
 * 保留此出口让调用方语义不变，物理清理由显式维护性 GC 负责。
 */
export async function removeCharacterPortrait(
  _url?: string,
  _characterId?: string,
  _root: string = generatedRoot(),
): Promise<void> {
  await Promise.resolve();
}

/** 读一份产物地址的字节（质量打分要拿原始 PNG 解析）；失败返回 null。 */
export async function readArtifactBytes(url: string): Promise<Uint8Array | null> {
  const source = artifactDiskPath(url);
  if (source === null || !isWithinGeneratedRoot(source)) {
    return null;
  }
  try {
    return new Uint8Array(await fs.readFile(source));
  } catch {
    return null;
  }
}
