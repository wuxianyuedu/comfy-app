// ── 视觉圣经 → 系列级风格资产（纯 Node，MCP / HTTP 双宿主可用）──────
// 会话写视觉圣经 / 负面尾巴时，若项目已挂到某集，则把同一份内容落到
// seriesAsset(kind="style")，让同一系列的其它集可直接复用。
import { createId } from "@paralleldrive/cuid2";
import { and, eq } from "drizzle-orm";

import { parseProjectType } from "~/lib/workshop/project-type";
import type { ProjectMeta } from "~/lib/workshop/types";
import { parseJsonColumn } from "~/server/db/json-columns";
import { episode, episodeAsset, season, seriesAsset } from "~/server/db/schema";
import { workshopDb } from "./db";
import {
  load,
  rebuildCharacterPrompts,
  rebuildShotPrompts,
  sessionMutationMutex,
} from "./orchestrator-core";
import { persistState, withWriteOutcome, type WriteOptions } from "./orchestrator-persist";
import * as repo from "./repository";
import type { WorkshopSessionState } from "./types";

export const VISUAL_BIBLE_ASSET_NAME = "视觉圣经";

export type MetaPatch = {
  [K in "title" | "tone" | "logline" | "visualBible" | "negativeExtra"]?:
    | ProjectMeta[K]
    | undefined;
} & { type?: string | undefined };

type NormalizedMetaPatch = {
  [K in "title" | "type" | "tone" | "logline" | "visualBible" | "negativeExtra"]?:
    | ProjectMeta[K]
    | undefined;
};

function normalizeMetaPatch(patch: MetaPatch): NormalizedMetaPatch {
  const { type, ...rest } = patch;
  return type === undefined ? rest : { ...rest, type: parseProjectType(type) };
}

/** 把元信息补丁并进会话状态；写视觉圣经 / 负面清单时重算角色与镜头提示词。 */
export function applyMetaPatch(state: WorkshopSessionState, patch: NormalizedMetaPatch): boolean {
  state.meta = {
    ...state.meta,
    ...(patch.title === undefined ? {} : { title: patch.title }),
    ...(patch.type === undefined ? {} : { type: patch.type }),
    ...(patch.tone === undefined ? {} : { tone: patch.tone }),
    ...(patch.logline === undefined ? {} : { logline: patch.logline }),
    ...(patch.visualBible === undefined ? {} : { visualBible: patch.visualBible }),
    ...(patch.negativeExtra === undefined ? {} : { negativeExtra: patch.negativeExtra }),
  };
  const promptMetaChanged = patch.visualBible !== undefined || patch.negativeExtra !== undefined;
  if (!promptMetaChanged) {
    return false;
  }
  state.characters = rebuildCharacterPrompts(state.characters, state.meta);
  state.shots = rebuildShotPrompts(state.shots, state.scenes, state.characters, state.meta);
  return true;
}

export async function bindEpisodeIfGiven(
  episodeId: string | undefined,
  projectId: string,
): Promise<void> {
  if (episodeId === undefined || episodeId === "") {
    return;
  }
  await repo.bindEpisodeToProject({ episodeId, projectId });
}

async function setMetaImpl(id: string, patch: NormalizedMetaPatch, options?: WriteOptions) {
  const { state, baseline } = await load(id);
  const changed = applyMetaPatch(state, patch);
  await persistState(id, state, baseline, options);
  if (changed && state.projectId) {
    await syncVisualBibleSeriesAsset(state.projectId, state.meta);
  }
  return withWriteOutcome(state, state.meta);
}

export async function setMeta(id: string, patch: MetaPatch, options?: WriteOptions) {
  const normalized = normalizeMetaPatch(patch);
  return sessionMutationMutex.run(id, () => setMetaImpl(id, normalized, options));
}

export async function syncVisualBibleSeriesAsset(
  projectId: string,
  meta: Pick<ProjectMeta, "visualBible" | "negativeExtra">,
): Promise<void> {
  const visualBible = (meta.visualBible ?? "").trim();
  const negativeExtra = (meta.negativeExtra ?? "").trim();
  if (visualBible === "" && negativeExtra === "") {
    return;
  }
  const rows = await workshopDb
    .select({ episodeId: episode.id, seriesId: season.seriesId })
    .from(episode)
    .innerJoin(season, eq(episode.seasonId, season.id))
    .where(eq(episode.projectId, projectId))
    .limit(1);
  const episodeRow = rows[0];
  if (!episodeRow) {
    return;
  }
  const data = parseJsonColumn(
    "seriesAsset.data",
    { visualBible, negativeExtra },
    episodeRow.seriesId,
  );
  const existing = await workshopDb
    .select({ id: seriesAsset.id, version: seriesAsset.version })
    .from(seriesAsset)
    .where(
      and(
        eq(seriesAsset.seriesId, episodeRow.seriesId),
        eq(seriesAsset.kind, "style"),
        eq(seriesAsset.name, VISUAL_BIBLE_ASSET_NAME),
      ),
    )
    .limit(1);
  let assetId: string;
  if (existing[0]) {
    assetId = existing[0].id;
    await workshopDb
      .update(seriesAsset)
      .set({ data, version: existing[0].version + 1, updatedAt: new Date() })
      .where(eq(seriesAsset.id, assetId));
  } else {
    assetId = createId();
    await workshopDb.insert(seriesAsset).values({
      id: assetId,
      seriesId: episodeRow.seriesId,
      kind: "style",
      name: VISUAL_BIBLE_ASSET_NAME,
      data,
    });
  }
  await workshopDb
    .insert(episodeAsset)
    .values({ id: createId(), episodeId: episodeRow.episodeId, assetId })
    .onConflictDoNothing();
}
