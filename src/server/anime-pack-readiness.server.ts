// 漫剧推荐包 local_check 的实时环境读数：ComfyUI 节点目录 / 本地模型清单 / 显存 / 磁盘。
import "server-only";

import { statfsSync } from "node:fs";

import { FIELD_TO_FOLDERS } from "~/lib/model-types";
import { localModelFileNames } from "~/lib/models";
import { getSystemStats } from "~/lib/comfyui/client";
import { fetchObjectInfo } from "~/lib/comfyui/raw";
import type { AnimePackReadinessContext } from "~/lib/workshop/anime-workflow-pack";

const BYTES_PER_GB = 1024 ** 3;

function diskFreeGb(): number | null {
  try {
    const info = statfsSync(process.cwd());
    const free = Number(info.bavail) * Number(info.bsize);
    return Number.isFinite(free) && free > 0 ? free / BYTES_PER_GB : null;
  } catch {
    return null;
  }
}

async function modelFileNames(): Promise<Array<string> | null> {
  try {
    const folders = [...new Set(Object.values(FIELD_TO_FOLDERS).flat())];
    const names = await localModelFileNames(folders);
    return names;
  } catch {
    return null;
  }
}

/** 收集一次生活环境上下文（并行）；任一探针失败都降级成 null，不阻断目录返回。 */
export async function collectAnimePackReadinessContext(): Promise<AnimePackReadinessContext> {
  const [objectInfo, models, stats] = await Promise.all([
    fetchObjectInfo(),
    modelFileNames(),
    getSystemStats(),
  ]);
  const vramBytes = stats?.vramTotal ?? stats?.smiVramTotal ?? 0;
  return {
    installedNodes: objectInfo ? Object.keys(objectInfo) : null,
    installedModels: models,
    diskFreeGb: diskFreeGb(),
    vramGb: vramBytes > 0 ? vramBytes / BYTES_PER_GB : null,
  };
}
