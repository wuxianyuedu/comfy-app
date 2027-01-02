import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "~/lib/db";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { parseJsonColumn, production } from "~/server/db/schema";
import { syncProductionEntities } from "./production-entities";

export type ProductionRunMutation<TMeta> = {
  current: ProductionRun;
  meta: TMeta | undefined;
  next: ProductionRun;
  ownerUserId: string;
  wrote: boolean;
} | null;

export type ProductionContentPatch = {
  characters?: unknown;
  scenes?: unknown;
  scriptMarkdown?: string;
  scriptReview?: unknown;
  shots?: unknown;
};

/** 控制路由的原子读-改-写：`userId=null` 表示已通过对象级 RBAC 的项目级写入口。 */
export async function mutateProductionRun<TMeta>(
  id: string,
  userId: string | null,
  mutate: (current: ProductionRun) => { meta: TMeta; next: ProductionRun } | null,
): Promise<ProductionRunMutation<TMeta>> {
  const condition =
    userId === null
      ? eq(production.id, id)
      : and(eq(production.id, id), eq(production.userId, userId));
  return db.transaction(
    async (tx) => {
      const rows = await tx.select().from(production).where(condition).limit(1);
      const row = rows[0];
      if (!row) {
        return null;
      }
      const current = normalizeProductionRun(row.run);
      const decided = mutate(current);
      if (decided === null) {
        return {
          current,
          meta: undefined,
          next: current,
          ownerUserId: row.userId,
          wrote: false,
        };
      }
      await tx
        .update(production)
        .set({ run: parseJsonColumn("production.run", decided.next, id), updatedAt: new Date() })
        .where(condition);
      return {
        current,
        meta: decided.meta,
        next: decided.next,
        ownerUserId: row.userId,
        wrote: true,
      };
    },
    { behavior: "immediate" },
  );
}

/** 只更新内容列（剧本 / 角色 / 镜头）；`userId=null` 按项目行写，保留项目 owner 归属。 */
export async function applyProductionContentPatch(
  id: string,
  userId: string | null,
  patch: ProductionContentPatch,
): Promise<boolean> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.scriptMarkdown !== undefined) {
    set["scriptMarkdown"] = patch.scriptMarkdown;
  }
  if (patch.characters !== undefined) {
    set["characters"] = parseJsonColumn("production.characters", patch.characters, id);
  }
  const parsedScenes =
    patch.scenes === undefined ? undefined : parseJsonColumn("production.scenes", patch.scenes, id);
  if (parsedScenes !== undefined) {
    set["scenes"] = parsedScenes;
  }
  const parsedShots =
    patch.shots === undefined ? undefined : parseJsonColumn("production.shots", patch.shots, id);
  if (parsedShots !== undefined) {
    set["shots"] = parsedShots;
  }
  if (patch.scriptReview !== undefined) {
    set["scriptReview"] = parseJsonColumn("production.scriptReview", patch.scriptReview, id);
  }
  const condition =
    userId === null
      ? eq(production.id, id)
      : and(eq(production.id, id), eq(production.userId, userId));
  const rows = await db
    .update(production)
    .set(set)
    .where(condition)
    .returning({ id: production.id });
  if (rows.length > 0 && (parsedScenes !== undefined || parsedShots !== undefined)) {
    await syncProductionEntities(db, id, {
      ...(parsedScenes === undefined ? {} : { scenes: parsedScenes }),
      ...(parsedShots === undefined ? {} : { shots: parsedShots }),
    });
  }
  return rows.length > 0;
}
