import { promises as fs } from "node:fs";
import path from "node:path";

/** 已下载产物里回滚只需要的一个字段（与 TaskImage 落库字段脱钩）。 */
export type DownloadedArtifact = { localPath: string };

/** 回滚单个文件失败的记录（由调用方写任务日志）。 */
export type RollbackFailure = { error: unknown; file: string };

/**
 * 收口未落库时回滚本次已下载的产物文件，避免任务行已不存在 / 已由别处收口后
 * 仍把孤儿文件留在产物目录里。单个文件失败不中断其余文件的清理，失败项原样返回。
 */
export async function rollbackSavedArtifacts(
  dir: string,
  saved: ReadonlyArray<DownloadedArtifact>,
): Promise<RollbackFailure[]> {
  const failures: RollbackFailure[] = [];
  for (const item of saved) {
    const file = path.join(dir, path.basename(item.localPath));
    try {
      await fs.rm(file, { force: true });
    } catch (error) {
      /* catch-ignore: 回滚该文件失败已登记返回给调用方写日志，其余产物继续清理 */
      failures.push({ error, file });
    }
  }
  return failures;
}
