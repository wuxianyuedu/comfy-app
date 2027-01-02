/* sequential-await: 对象归属链要按最具体到上层顺序回溯，后一步依赖前一步解析出的 id */
import "server-only";

import { eq, or } from "drizzle-orm";
import type { RbacResource, RbacScopeType } from "~/lib/auth/rbac";
import { isPlainRecord } from "~/lib/is-record";
import { db } from "~/server/db";
import {
  asset,
  changeRequest,
  episode,
  filmProject,
  filmShot,
  project,
  season,
  series,
  shareLink,
} from "~/server/db/schema";

export type RbacScope = { id: string; type: RbacScopeType };

const SCOPE_RANK: Record<RbacScopeType, number> = {
  asset: 0,
  episode: 0,
  shot: 0,
  project: 1,
  series: 1,
  settings: 2,
  global: 3,
};

const SPECIFIC_NAMESPACES = new Set([
  "project",
  "series",
  "film",
  "run",
  "workshop",
  "asset",
  "characterLibrary",
  "codeFilm",
]);

function firstString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * 对象级目标可能出现在入参顶层，也可能嵌在 `input` / `package` / `data` 里；
 * 深度遍历只为取归属 id，不做任何业务解析（解析仍由路由的 zod 负责）。
 */
function findInputId(value: unknown, keys: ReadonlyArray<string>, depth = 0): string | null {
  if (depth > 3 || !isPlainRecord(value)) {
    return null;
  }
  for (const key of keys) {
    const found = firstString(value[key]);
    if (found) {
      return found;
    }
  }
  for (const child of Object.values(value)) {
    if (isPlainRecord(child)) {
      const found = findInputId(child, keys, depth + 1);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function createScopeCollector() {
  const scopes: Array<RbacScope> = [];
  const seen = new Set<string>();
  let ownerUserId: string | null = null;
  const add = (type: RbacScopeType, id: string): void => {
    if (type !== "global" && type !== "settings" && !id) {
      return;
    }
    const normalized = type === "global" || type === "settings" ? "" : id;
    const key = `${type}:${normalized}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    scopes.push({ id: normalized, type });
  };
  const setOwner = (id: string | null | undefined): void => {
    if (!ownerUserId && id) {
      ownerUserId = id;
    }
  };
  return { add, scopes, setOwner, getOwner: () => ownerUserId };
}

type ScopeCollector = ReturnType<typeof createScopeCollector>;

async function addSeries(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("series", id);
  const rows = await db
    .select({ userId: series.userId })
    .from(series)
    .where(eq(series.id, id))
    .limit(1);
  collector.setOwner(rows[0]?.userId);
}

async function addSeriesFromSeason(collector: ScopeCollector, id: string): Promise<void> {
  if (!id) {
    return;
  }
  const rows = await db
    .select({ seriesId: season.seriesId })
    .from(season)
    .where(eq(season.id, id))
    .limit(1);
  if (rows[0]?.seriesId) {
    await addSeries(collector, rows[0].seriesId);
  }
}

async function addProject(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("project", id);
  const rows = await db
    .select({ userId: project.userId })
    .from(project)
    .where(eq(project.id, id))
    .limit(1);
  collector.setOwner(rows[0]?.userId);
  const linkedEpisode = await db
    .select({ id: episode.id, seasonId: episode.seasonId })
    .from(episode)
    .where(eq(episode.projectId, id))
    .limit(1);
  if (linkedEpisode[0]) {
    collector.add("episode", linkedEpisode[0].id);
    await addSeriesFromSeason(collector, linkedEpisode[0].seasonId);
  }
}

async function addEpisode(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("episode", id);
  const rows = await db
    .select({ projectId: episode.projectId, seasonId: episode.seasonId })
    .from(episode)
    .where(eq(episode.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return;
  }
  await addSeriesFromSeason(collector, row.seasonId);
  if (row.projectId) {
    await addProject(collector, row.projectId);
  }
}

async function addFilm(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("shot", id);
  const rows = await db
    .select({ projectId: filmProject.projectId, userId: filmProject.userId })
    .from(filmProject)
    .where(eq(filmProject.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return;
  }
  collector.setOwner(row.userId);
  await addProject(collector, row.projectId ?? id);
}

async function addShot(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("shot", id);
  const rows = await db
    .select({ filmId: filmShot.filmId, id: filmShot.id })
    .from(filmShot)
    .where(or(eq(filmShot.id, id), eq(filmShot.shotId, id)))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return;
  }
  collector.add("shot", row.id);
  await addFilm(collector, row.filmId);
}

async function addAsset(collector: ScopeCollector, id: string): Promise<void> {
  collector.add("asset", id);
  const rows = await db
    .select({ projectId: asset.projectId, userId: asset.userId })
    .from(asset)
    .where(eq(asset.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return;
  }
  collector.setOwner(row.userId);
  if (row.projectId) {
    await addProject(collector, row.projectId);
  }
}

type ScopeIds = {
  assetId: string | null;
  episodeId: string | null;
  filmId: string | null;
  genericId: string | null;
  objectId: string | null;
  objectType: string | null;
  projectId: string | null;
  seasonId: string | null;
  seriesId: string | null;
  shotId: string | null;
};

function collectScopeIds(input: Record<string, unknown>): ScopeIds {
  const id = (key: string): string | null => findInputId(input, [key]);
  return {
    assetId: id("assetId"),
    episodeId: id("episodeId"),
    filmId: id("filmId"),
    genericId: id("id"),
    objectId: id("objectId"),
    objectType: id("objectType"),
    projectId: id("projectId"),
    seasonId: id("seasonId"),
    seriesId: id("seriesId"),
    shotId: id("shotId"),
  };
}

async function addShareObjectScope(
  collector: ScopeCollector,
  objectType: string,
  objectId: string,
): Promise<void> {
  if (objectType === "review_package") {
    await addProject(collector, objectId);
    return;
  }
  if (objectType === "film") {
    await addFilm(collector, objectId);
    return;
  }
  await addShot(collector, objectId);
}

async function addShareLinkScope(collector: ScopeCollector, id: string): Promise<void> {
  const rows = await db
    .select({
      objectId: shareLink.objectId,
      objectType: shareLink.objectType,
      projectId: shareLink.projectId,
      userId: shareLink.userId,
    })
    .from(shareLink)
    .where(eq(shareLink.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return;
  }
  if (row.projectId) {
    await addProject(collector, row.projectId);
  } else {
    await addShareObjectScope(collector, row.objectType, row.objectId);
  }
  collector.setOwner(row.userId);
}

async function addChangeRequestScope(collector: ScopeCollector, id: string): Promise<void> {
  const rows = await db
    .select({ projectId: changeRequest.projectId })
    .from(changeRequest)
    .where(eq(changeRequest.id, id))
    .limit(1);
  const projectId = rows[0]?.projectId;
  if (projectId) {
    await addProject(collector, projectId);
  }
}

async function addExplicitScopes(collector: ScopeCollector, ids: ScopeIds): Promise<void> {
  const tasks: Array<[string | null, (id: string) => Promise<void>]> = [
    [ids.projectId, (id) => addProject(collector, id)],
    [ids.seriesId, (id) => addSeries(collector, id)],
    [ids.seasonId, (id) => addSeriesFromSeason(collector, id)],
    [ids.episodeId, (id) => addEpisode(collector, id)],
    [ids.filmId, (id) => addFilm(collector, id)],
    [ids.shotId, (id) => addShot(collector, id)],
    [ids.assetId, (id) => addAsset(collector, id)],
  ];
  for (const [id, add] of tasks) {
    if (id) {
      await add(id);
    }
  }
}

async function addGenericSeriesScope(
  collector: ScopeCollector,
  resource: RbacResource,
  id: string,
): Promise<void> {
  if (resource !== "episode") {
    await addSeries(collector, id);
    return;
  }
  const isEpisode = await db
    .select({ id: episode.id })
    .from(episode)
    .where(eq(episode.id, id))
    .limit(1);
  if (isEpisode[0]) {
    await addEpisode(collector, id);
    return;
  }
  await addSeries(collector, id);
}

async function addGenericScope(
  collector: ScopeCollector,
  resource: RbacResource,
  namespace: string,
  id: string,
): Promise<void> {
  if (namespace === "project") {
    await addProject(collector, id);
    return;
  }
  if (namespace === "series") {
    await addGenericSeriesScope(collector, resource, id);
    return;
  }
  if (namespace === "film" || namespace === "codeFilm") {
    await addFilm(collector, id);
    return;
  }
  if (namespace === "asset" || namespace === "characterLibrary") {
    await addAsset(collector, id);
    return;
  }
  await addShot(collector, id);
}

/**
 * 解析本次 procedure 调用的对象链：从入参里的 projectId / seriesId / seasonId /
 * episodeId / filmId / shotId / assetId 等归属 id 回溯到上级对象，并把归属人
 * 作为「导演」候选；返回按「最具体 → 上层 → 全局」排好序的 scope 列表。
 */
function isShareLikeCall(namespace: string, procedure: string, ids: ScopeIds): boolean {
  if (namespace === "share") {
    return true;
  }
  if (namespace !== "") {
    return false;
  }
  if (procedure === "revoke") {
    return true;
  }
  return procedure === "create" && ids.objectType !== null;
}

async function addShareScopes(
  collector: ScopeCollector,
  namespace: string,
  procedure: string,
  ids: ScopeIds,
): Promise<void> {
  if (!isShareLikeCall(namespace, procedure, ids)) {
    return;
  }
  if (procedure === "create") {
    if (ids.objectId !== null && ids.objectType !== null) {
      await addShareObjectScope(collector, ids.objectType, ids.objectId);
    }
    return;
  }
  if (procedure === "revoke" && ids.genericId) {
    await addShareLinkScope(collector, ids.genericId);
  }
}

async function addProcedureSpecificScopes(
  collector: ScopeCollector,
  namespace: string,
  procedure: string,
  ids: ScopeIds,
  resource: RbacResource,
): Promise<void> {
  await addShareScopes(collector, namespace, procedure, ids);
  if (
    namespace === "changeRequest" &&
    (procedure === "approve" || procedure === "reject") &&
    ids.genericId
  ) {
    await addChangeRequestScope(collector, ids.genericId);
  }
  if (ids.genericId && SPECIFIC_NAMESPACES.has(namespace)) {
    await addGenericScope(collector, resource, namespace, ids.genericId);
  }
}

export async function resolveScopes(
  path: string,
  resource: RbacResource,
  input: Record<string, unknown>,
): Promise<{ ownerUserId: string | null; scopes: Array<RbacScope> }> {
  const dot = path.indexOf(".");
  const namespace = dot === -1 ? "" : path.slice(0, dot);
  const procedure = dot === -1 ? path : path.slice(dot + 1);
  const collector = createScopeCollector();

  if (resource === "settings" || namespace === "rbac") {
    collector.add("settings", "");
    collector.add("global", "");
    return { ownerUserId: collector.getOwner(), scopes: collector.scopes };
  }

  const ids = collectScopeIds(input);
  await addExplicitScopes(collector, ids);
  await addProcedureSpecificScopes(collector, namespace, procedure, ids, resource);
  collector.add("global", "");
  collector.scopes.sort((left, right) => SCOPE_RANK[left.type] - SCOPE_RANK[right.type]);
  return { ownerUserId: collector.getOwner(), scopes: collector.scopes };
}
