/**
 * 存储授权上下文的数据库加载与归属索引：一次性读出归属表并建立
 * project → episode → series 与 owner 映射，供批量产物校验复用。
 */
import "server-only";

import { db } from "~/server/db";
import {
  asset,
  character,
  characterProfile,
  episode,
  filmProject,
  filmShot,
  production,
  project,
  season,
  series,
  shot,
  task,
} from "~/server/db/schema";
import { listUserAssignments, type AssignmentRow } from "~/server/lib/rbac-enforce";
import type { ArtifactContext, ArtifactContextData } from "./storage-authz-types";

export async function loadArtifactContext(
  userId: string,
): Promise<{ assignments: Array<AssignmentRow> | null; data: ArtifactContextData }> {
  const [
    assignments,
    assetRows,
    characterRows,
    characterProfileRows,
    episodeRows,
    filmRows,
    filmShotRows,
    productionRows,
    projectRows,
    seasonRows,
    seriesRows,
    shotRows,
    taskRows,
  ] = await Promise.all([
    listUserAssignments(userId),
    db
      .select({
        id: asset.id,
        localPath: asset.localPath,
        projectId: asset.projectId,
        userId: asset.userId,
      })
      .from(asset),
    db
      .select({
        id: character.id,
        portraitUrl: character.portraitUrl,
        portraits: character.portraits,
        seriesId: character.seriesId,
      })
      .from(character),
    db
      .select({
        id: characterProfile.id,
        portraitUrl: characterProfile.portraitUrl,
        portraits: characterProfile.portraits,
        userId: characterProfile.userId,
      })
      .from(characterProfile),
    db
      .select({
        coverUrl: episode.coverUrl,
        delivery: episode.delivery,
        id: episode.id,
        projectId: episode.projectId,
        seasonId: episode.seasonId,
      })
      .from(episode),
    db
      .select({
        finalVideo: filmProject.finalVideo,
        id: filmProject.id,
        projectId: filmProject.projectId,
        userId: filmProject.userId,
      })
      .from(filmProject),
    db
      .select({ filmId: filmShot.filmId, id: filmShot.id, videoPath: filmShot.videoPath })
      .from(filmShot),
    db
      .select({
        characters: production.characters,
        id: production.id,
        output: production.output,
        progress: production.progress,
        scenes: production.scenes,
        scriptReview: production.scriptReview,
        shots: production.shots,
        userId: production.userId,
        workflowDefaults: production.workflowDefaults,
      })
      .from(production),
    db
      .select({
        edges: project.edges,
        id: project.id,
        nodes: project.nodes,
        userId: project.userId,
      })
      .from(project),
    db.select({ id: season.id, seriesId: season.seriesId }).from(season),
    db.select({ coverUrl: series.coverUrl, id: series.id, userId: series.userId }).from(series),
    db
      .select({
        anchors: shot.anchors,
        audioUrl: shot.audioUrl,
        clipUrl: shot.clipUrl,
        data: shot.data,
        id: shot.id,
        imageUrl: shot.imageUrl,
        previewUrl: shot.previewUrl,
        projectId: shot.projectId,
        referenceImages: shot.referenceImages,
        reworkHistory: shot.reworkHistory,
        segments: shot.segments,
      })
      .from(shot),
    db
      .select({
        id: task.id,
        projectId: task.projectId,
        resultImages: task.resultImages,
        userId: task.userId,
      })
      .from(task),
  ]);
  return {
    assignments,
    data: {
      assets: assetRows,
      characters: characterRows,
      characterProfiles: characterProfileRows,
      episodes: episodeRows,
      films: filmRows,
      filmShots: filmShotRows,
      productions: productionRows,
      projects: projectRows,
      seasons: seasonRows,
      seriesList: seriesRows,
      shots: shotRows,
      tasks: taskRows,
    },
  };
}

export function indexArtifactContext(input: {
  assignments: Array<AssignmentRow> | null;
  data: ArtifactContextData;
}): ArtifactContext {
  const data = input.data;
  const seasonById = new Map(data.seasons.map((row) => [row.id, row.seriesId]));
  const seriesOwner = new Map(data.seriesList.map((row) => [row.id, row.userId]));
  const projectSeries = new Map<string, string>();
  const episodeByProject = new Map<string, string>();
  for (const row of data.episodes) {
    if (row.projectId === null) {
      continue;
    }
    if (!episodeByProject.has(row.projectId)) {
      episodeByProject.set(row.projectId, row.id);
    }
    const seriesId = seasonById.get(row.seasonId);
    if (seriesId !== undefined && !projectSeries.has(row.projectId)) {
      projectSeries.set(row.projectId, seriesId);
    }
  }
  return {
    ...data,
    assignments: input.assignments,
    episodeByProject,
    filmById: new Map(
      data.films.map((row) => [row.id, { projectId: row.projectId, userId: row.userId }]),
    ),
    projectById: new Map(data.projects.map((row) => [row.id, { id: row.id, userId: row.userId }])),
    projectSeries,
    seasonSeries: seasonById,
    seriesOwner,
  };
}
