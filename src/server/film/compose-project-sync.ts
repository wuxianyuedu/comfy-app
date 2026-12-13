/**
 * `compose-project-sync.ts` —— 成片合成完成后的**回写**：把逐镜视频与完成状态写回
 * 来源统一项目（Phase 5 / §6.3 + §7）。
 *
 * 从 `compose-film.ts` 拆出（同一次拆文件：那份已顶到 600 行量级）。它只被
 * `composeFilm` 调，回写留在编排侧反而要反向 import 成环，所以与合成同侧、但单独一份。
 */
import "server-only";

import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionProgress } from "~/lib/production/progress";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import type { Shot } from "~/lib/workshop/types";
import type { ShotStatus } from "~/lib/film/film-status";

// ── 回写：成片合成完成 → 统一项目逐镜 clip + 完成状态（Phase 5 / §6.3 + §7）──
/** 合成成片里一个镜头的结果（用于把逐镜视频回写进统一项目的对应 Shot）。 */
export type FilmShotClip = {
  /** 有对白但没配口型工作流时的可见回落提示（ISSUE #6262）。 */
  lipSyncNotice?: string;
  /** 关联的统一镜头 id（production.shots[].id）；自由建片的镜头为 null（跳过）。 */
  shotId: string | null;
  status: ShotStatus;
  videoPath: string | null;
  /** 片段生成通道（ISSUE #6262）：lipSync = 口型通道，i2v = 图生视频回落。 */
  videoVia?: "lipSync" | "i2v";
};

// production.shots 是 JSON 列（unknown）：只判「是数组」这层，元素形状由写入端
// 保证、读侧 draft-integrity 判（认不出就丢等于静默删数据）。
function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

/** 把「从项目建的片」合成完成后的结果，回写进来源统一项目：
 *   1) 逐镜视频 —— 按 `shotId` 命中 `production.shots` 里的对应 Shot，写入 clipUrl / clipStatus；
 *   2) 完成状态 —— `progress` 读-改-写：`rendered=true`、阶段推进到 `render`，其余字段原样保留。
 *  一次读-改-写完成（progress 与 shots 是同一行的两列，分两次写会互相覆盖，故合并）。
 *  仅对 `filmProject.projectId` 非空（走统一项目建片）生效。 */
export async function syncFilmToProject(
  userId: string,
  projectId: string,
  filmShots: Array<FilmShotClip>,
): Promise<void> {
  /* 整段读-改-写收进 per-project 内容写锁（ISSUE #3864）：与 run 引擎 / 评审器 /
   * 人工裁决的并发修改不再互覆（无慢 IO 在锁内，纯读列-合并-写列）。 */
  await withProductionContentLock(projectId, async () => {
    const row = await productionRepository.getForUser(userId, projectId);
    if (!row) {
      return;
    }
    const progress = normalizeProductionProgress(row.progress);
    const rawShots = isShotArray(row.shots) ? row.shots : [];

    // 按 shotId 索引成片结果（只取有 videoPath 的镜头回写 clip）。
    const clipByShotId = new Map<string, FilmShotClip>();
    for (const shotClip of filmShots) {
      if (shotClip.shotId !== null && shotClip.videoPath !== null) {
        clipByShotId.set(shotClip.shotId, shotClip);
      }
    }

    const nextShots: Array<Shot> = rawShots.map((shot) => {
      const clip = clipByShotId.get(shot.id);
      if (!clip) {
        return shot;
      }
      return {
        ...shot,
        clipUrl: clip.videoPath ?? undefined,
        clipStatus: "done",
        ...(clip.videoVia === undefined ? {} : { videoVia: clip.videoVia }),
        ...(clip.lipSyncNotice === undefined || clip.lipSyncNotice === ""
          ? {}
          : { lipSyncNotice: clip.lipSyncNotice }),
      };
    });

    /* 只回写自己拥有的两列（ISSUE #3832）：原先把整行读出的旧快照**全部内容列**
     * 原样写回 —— 合成期间工坊自动保存 / run 引擎 / 评审器对剧本、角色、镜头的
     * 任何修改都会被这份旧值回滚。字段所有权：shots/progress 归成片链路。 */
    await productionRepository.patchShotsAndProgress(userId, projectId, {
      shots: nextShots,
      progress: { ...progress, stage: "render", rendered: true },
    });
  });
}
