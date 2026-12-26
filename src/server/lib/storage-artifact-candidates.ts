/**
 * 存储产物归属解析：把 `/api/generated/...` URL 或 CAS 哈希映射到引用它的归属行
 * （系列 / 集 / 制作数据 / 资产 / 角色 / 镜头 / 任务 / 成片），供授权模块判定。
 */
import "server-only";

import { ARTIFACT_URL_PREFIX, casSha256FromSegments } from "~/lib/media/output-layout";
import type { ArtifactCandidate, ArtifactContext, ArtifactRef } from "./storage-authz-types";

function decodeLenient(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function buildArtifactRef(url: string): ArtifactRef {
  const pathname = (url.split(/[?#]/)[0] ?? "").replaceAll("\\", "/");
  const marker = `${ARTIFACT_URL_PREFIX}/`;
  const markerIndex = pathname.indexOf(marker);
  let relative = pathname.replace(/^\/+/u, "");
  if (markerIndex !== -1) {
    relative = pathname.slice(markerIndex + marker.length);
  }
  const decoded = decodeLenient(relative);
  const segments = (decoded === "" ? relative : decoded).split("/").filter(Boolean);
  const sha256 = casSha256FromSegments(segments);
  const rawNeedles = [url, pathname, relative, decoded];
  if (sha256 !== null) {
    rawNeedles.push(sha256, `sha256/${sha256}`);
  }
  return { needles: [...new Set(rawNeedles.filter((item) => item.length > 0))] };
}

function valueHasNeedle(value: unknown, needles: ReadonlyArray<string>): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return needles.some((needle) => text.includes(needle));
  } catch {
    return false;
  }
}

function anyFieldHasNeedle(values: ReadonlyArray<unknown>, ref: ArtifactRef): boolean {
  return values.some((value) => valueHasNeedle(value, ref.needles));
}

function scopeOfProject(
  ctx: ArtifactContext,
  projectId: string | null,
): { seriesId: string | null } {
  if (projectId === null) {
    return { seriesId: null };
  }
  return { seriesId: ctx.projectSeries.get(projectId) ?? null };
}

function productionOwnerOf(ctx: ArtifactContext, projectId: string): string | null {
  const productionRow = ctx.productions.find((row) => row.id === projectId);
  if (productionRow) {
    return productionRow.userId;
  }
  return ctx.projectById.get(projectId)?.userId ?? null;
}

function collectSeriesCandidates(ctx: ArtifactContext, ref: ArtifactRef): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.seriesList) {
    if (!anyFieldHasNeedle([row.coverUrl], ref)) {
      continue;
    }
    out.push({
      kind: "series",
      ownerUserId: row.userId,
      projectId: null,
      seriesId: row.id,
      sourceId: row.id,
    });
  }
  for (const row of ctx.episodes) {
    if (!anyFieldHasNeedle([row.coverUrl, row.delivery], ref)) {
      continue;
    }
    const seriesId = ctx.seasonSeries.get(row.seasonId) ?? null;
    out.push({
      kind: "episode",
      ownerUserId: seriesId === null ? null : (ctx.seriesOwner.get(seriesId) ?? null),
      projectId: row.projectId,
      seriesId,
      sourceId: row.id,
    });
  }
  return out;
}

function collectProjectFallbackCandidates(
  ctx: ArtifactContext,
  ref: ArtifactRef,
): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.projects) {
    if (!anyFieldHasNeedle([row.nodes, row.edges], ref)) {
      continue;
    }
    out.push({
      kind: "project",
      ownerUserId: row.userId,
      projectId: row.id,
      seriesId: scopeOfProject(ctx, row.id).seriesId,
      sourceId: row.id,
    });
  }
  return out;
}

function collectProductionCandidates(
  ctx: ArtifactContext,
  ref: ArtifactRef,
): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.productions) {
    const fields = [
      row.characters,
      row.output,
      row.progress,
      row.scenes,
      row.scriptReview,
      row.shots,
      row.workflowDefaults,
    ];
    if (!anyFieldHasNeedle(fields, ref)) {
      continue;
    }
    out.push({
      kind: "production",
      ownerUserId: row.userId,
      projectId: row.id,
      seriesId: scopeOfProject(ctx, row.id).seriesId,
      sourceId: row.id,
    });
  }
  return out;
}

function collectAssetCandidates(ctx: ArtifactContext, ref: ArtifactRef): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.assets) {
    if (!valueHasNeedle(row.localPath, ref.needles)) {
      continue;
    }
    out.push({
      kind: "asset",
      ownerUserId: row.userId,
      projectId: row.projectId,
      seriesId: scopeOfProject(ctx, row.projectId).seriesId,
      sourceId: row.id,
    });
  }
  for (const row of ctx.characterProfiles) {
    if (!anyFieldHasNeedle([row.portraitUrl, row.portraits], ref)) {
      continue;
    }
    out.push({
      kind: "characterProfile",
      ownerUserId: row.userId,
      projectId: null,
      seriesId: null,
      sourceId: row.id,
    });
  }
  return out;
}

function collectSeriesEntityCandidates(
  ctx: ArtifactContext,
  ref: ArtifactRef,
): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.characters) {
    if (!anyFieldHasNeedle([row.portraitUrl, row.portraits], ref)) {
      continue;
    }
    out.push({
      kind: "character",
      ownerUserId: ctx.seriesOwner.get(row.seriesId) ?? null,
      projectId: null,
      seriesId: row.seriesId,
      sourceId: row.id,
    });
  }
  for (const row of ctx.shots) {
    const fields = [
      row.imageUrl,
      row.referenceImages,
      row.audioUrl,
      row.previewUrl,
      row.clipUrl,
      row.segments,
      row.anchors,
      row.data,
      row.reworkHistory,
    ];
    if (!anyFieldHasNeedle(fields, ref)) {
      continue;
    }
    out.push({
      kind: "shot",
      ownerUserId: productionOwnerOf(ctx, row.projectId),
      projectId: row.projectId,
      seriesId: scopeOfProject(ctx, row.projectId).seriesId,
      sourceId: row.id,
    });
  }
  return out;
}

function collectFilmAndTaskCandidates(
  ctx: ArtifactContext,
  ref: ArtifactRef,
): Array<ArtifactCandidate> {
  const out: Array<ArtifactCandidate> = [];
  for (const row of ctx.films) {
    if (!valueHasNeedle(row.finalVideo, ref.needles)) {
      continue;
    }
    out.push({
      kind: "filmProject",
      ownerUserId: row.userId,
      projectId: row.projectId,
      seriesId: scopeOfProject(ctx, row.projectId).seriesId,
      sourceId: row.id,
    });
  }
  for (const row of ctx.filmShots) {
    if (!valueHasNeedle(row.videoPath, ref.needles)) {
      continue;
    }
    const film = ctx.filmById.get(row.filmId);
    out.push({
      kind: "filmShot",
      ownerUserId: film?.userId ?? null,
      projectId: film?.projectId ?? null,
      seriesId: scopeOfProject(ctx, film?.projectId ?? null).seriesId,
      sourceId: row.id,
    });
  }
  for (const row of ctx.tasks) {
    if (!anyFieldHasNeedle([row.resultImages], ref)) {
      continue;
    }
    out.push({
      kind: "task",
      ownerUserId: row.userId,
      projectId: row.projectId,
      seriesId: scopeOfProject(ctx, row.projectId).seriesId,
      sourceId: row.id,
    });
  }
  return out;
}

export function collectCandidates(
  ctx: ArtifactContext,
  ref: ArtifactRef,
): Array<ArtifactCandidate> {
  const projectFallback = collectProjectFallbackCandidates(ctx, ref);
  const owned = [
    ...collectSeriesCandidates(ctx, ref),
    ...collectProductionCandidates(ctx, ref),
    ...collectAssetCandidates(ctx, ref),
    ...collectSeriesEntityCandidates(ctx, ref),
    ...collectFilmAndTaskCandidates(ctx, ref),
  ];
  const all = owned.length > 0 ? owned : projectFallback;
  const seen = new Set<string>();
  return all.filter((candidate) => {
    const key = `${candidate.kind}:${candidate.sourceId}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
