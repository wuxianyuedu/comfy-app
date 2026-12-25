/**
 * 取项目绑定集的目标片长（秒），供剧本篇幅与节奏确定性检查使用；未绑定集返回 null。
 */
import { eq } from "drizzle-orm";
import { db } from "~/server/db";
import { episode } from "~/server/db/schema";

export async function targetDurationSecOfProject(projectId: string): Promise<number | null> {
  const rows = await db
    .select({ targetDurationSec: episode.targetDurationSec })
    .from(episode)
    .where(eq(episode.projectId, projectId))
    .limit(1);
  return rows[0]?.targetDurationSec ?? null;
}
