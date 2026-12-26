/**
 * `production-entities.ts` — 场景 / 镜头独立表的双写与读面（FR-SR-03）。
 *
 * 双写期：`production.scenes` / `production.shots` 仍是权威 JSON，写路径同时把
 * 数组拆进 `scene` / `shot` 表（同事务执行者优先）；读面提供 `readProductionEntities`
 * 从实体表还原，表内尚无行时回落旧 JSON（未回填 / 未双写的项目行为不变）。
 * 刻意不引 `server-only`：工坊 MCP 纯 Node 桥与 Next 仓储共用同一份实现。
 */
/* sequential-await: 逐条 upsert 需按数组顺序落库，且与清理行同事务串行，不可并发打乱写入顺序 */
import { and, asc, eq, notInArray } from "drizzle-orm";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";

import * as schema from "~/server/db/schema";
import {
  sceneConflictSet,
  sceneEntityRows,
  sceneObjectFromRow,
  shotConflictSet,
  shotEntityRows,
  shotObjectFromRow,
} from "./production-entities-map";

const { episode, production, scene, shot } = schema;

/** 支持 `db` / `workshopDb` 以及二者事务回调里的 `tx`（按四条 DML 方法结构化取）。 */
export type ProductionEntityDb = Pick<
  SqliteRemoteDatabase<typeof schema>,
  "delete" | "insert" | "select" | "update"
>;

export type ProductionEntitySyncInput = {
  /** 清掉 JSON 里已不存在的旧行；默认 true（所有写入口都是全量快照）。 */
  prune?: boolean;
  /** 全量场景数组；undefined = 本次不碰场景表。 */
  scenes?: unknown;
  /** 全量镜头数组；undefined = 本次不碰镜头表。 */
  shots?: unknown;
};

export type ProductionEntitySyncSummary = {
  episodeId: string | null;
  sceneCount: number;
  shotCount: number;
};

export type ProductionEntitiesRead = {
  scenes: Array<unknown>;
  sceneSource: "entity" | "legacy";
  shots: Array<unknown>;
  shotSource: "entity" | "legacy";
};

async function resolveEpisodeId(
  exec: ProductionEntityDb,
  projectId: string,
): Promise<string | null> {
  const rows = await exec
    .select({ id: episode.id })
    .from(episode)
    .where(eq(episode.projectId, projectId))
    .limit(1);
  return rows[0]?.id ?? null;
}

async function countRows(
  exec: ProductionEntityDb,
  projectId: string,
): Promise<ProductionEntitySyncSummary> {
  const sceneRows = await exec
    .select({ id: scene.id })
    .from(scene)
    .where(eq(scene.projectId, projectId));
  const sceneCount = sceneRows.length;
  const shotRows = await exec
    .select({ id: shot.id })
    .from(shot)
    .where(eq(shot.projectId, projectId));
  return {
    episodeId: await resolveEpisodeId(exec, projectId),
    sceneCount,
    shotCount: shotRows.length,
  };
}

async function pruneByIds(
  exec: ProductionEntityDb,
  table: typeof scene | typeof shot,
  projectId: string,
  ids: Array<string>,
): Promise<void> {
  const projectColumn = table.projectId;
  if (ids.length === 0) {
    await exec.delete(table).where(eq(projectColumn, projectId));
    return;
  }
  await exec.delete(table).where(and(eq(projectColumn, projectId), notInArray(table.id, ids)));
}

async function syncScenes(
  exec: ProductionEntityDb,
  projectId: string,
  episodeId: string | null,
  value: unknown,
  prune: boolean,
): Promise<void> {
  const rows = sceneEntityRows(projectId, episodeId, value);
  for (const row of rows) {
    await exec
      .insert(scene)
      .values(row)
      .onConflictDoUpdate({ target: scene.id, set: sceneConflictSet(row) });
  }
  if (prune) {
    await pruneByIds(
      exec,
      scene,
      projectId,
      rows.map((row) => row.id),
    );
  }
}

async function syncShots(
  exec: ProductionEntityDb,
  projectId: string,
  episodeId: string | null,
  value: unknown,
  prune: boolean,
): Promise<void> {
  const sceneRows = await exec
    .select({ id: scene.id })
    .from(scene)
    .where(eq(scene.projectId, projectId));
  const validSceneIds = new Set(sceneRows.map((row) => row.id));
  const rows = shotEntityRows(projectId, episodeId, value, validSceneIds);
  for (const row of rows) {
    await exec
      .insert(shot)
      .values(row)
      .onConflictDoUpdate({ target: shot.id, set: shotConflictSet(row) });
  }
  if (prune) {
    await pruneByIds(
      exec,
      shot,
      projectId,
      rows.map((row) => row.id),
    );
  }
}

/**
 * 把项目的内容快照同步进实体表。调用方负责先把 JSON 写进 `production`（同事务
 * 传入 `tx` 时两条写在同一事务里）。只处理本次传入的列，未传的那张表保持不动。
 */
export async function syncProductionEntities(
  exec: ProductionEntityDb,
  projectId: string,
  input: ProductionEntitySyncInput,
): Promise<ProductionEntitySyncSummary> {
  const episodeId = await resolveEpisodeId(exec, projectId);
  const prune = input.prune ?? true;
  if (input.scenes !== undefined) {
    await syncScenes(exec, projectId, episodeId, input.scenes, prune);
  }
  if (input.shots !== undefined) {
    await syncShots(exec, projectId, episodeId, input.shots, prune);
  }
  return countRows(exec, projectId);
}

/** 读取项目的新读面；实体表为空时回落 `production` 旧 JSON（未回填项目行为不变）。 */
export async function readProductionEntities(
  exec: ProductionEntityDb,
  projectId: string,
  legacy?: { scenes: unknown; shots: unknown },
): Promise<ProductionEntitiesRead | null> {
  let legacyScenes: Array<unknown>;
  let legacyShots: Array<unknown>;
  if (legacy === undefined) {
    const rows = await exec
      .select({ scenes: production.scenes, shots: production.shots })
      .from(production)
      .where(eq(production.id, projectId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return null;
    }
    legacyScenes = Array.isArray(row.scenes) ? row.scenes : [];
    legacyShots = Array.isArray(row.shots) ? row.shots : [];
  } else {
    legacyScenes = Array.isArray(legacy.scenes) ? legacy.scenes : [];
    legacyShots = Array.isArray(legacy.shots) ? legacy.shots : [];
  }
  const sceneRows = await exec
    .select()
    .from(scene)
    .where(eq(scene.projectId, projectId))
    .orderBy(asc(scene.sortIndex), asc(scene.id));
  const sceneCount = sceneRows.length;
  const shotRows = await exec
    .select()
    .from(shot)
    .where(eq(shot.projectId, projectId))
    .orderBy(asc(shot.sortIndex), asc(shot.id));
  const shotCount = shotRows.length;
  return {
    scenes: sceneCount > 0 ? sceneRows.map(sceneObjectFromRow) : legacyScenes,
    shots: shotCount > 0 ? shotRows.map(shotObjectFromRow) : legacyShots,
    sceneSource: sceneCount > 0 ? "entity" : "legacy",
    shotSource: shotCount > 0 ? "entity" : "legacy",
  };
}

/** 回填时逐项目读取实体表行（按数组顺序），供数量 / 字段校验。 */
export async function readEntityRowsForProject(
  exec: ProductionEntityDb,
  projectId: string,
): Promise<{ scenes: Array<schema.SceneEntity>; shots: Array<schema.ShotEntity> }> {
  const sceneRows = await exec
    .select()
    .from(scene)
    .where(eq(scene.projectId, projectId))
    .orderBy(asc(scene.sortIndex), asc(scene.id));
  return {
    scenes: sceneRows,
    shots: await exec
      .select()
      .from(shot)
      .where(eq(shot.projectId, projectId))
      .orderBy(asc(shot.sortIndex), asc(shot.id)),
  };
}
