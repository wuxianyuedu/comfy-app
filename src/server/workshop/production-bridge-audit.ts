/** 工坊桥写 production 的审计辅助：由 `production-bridge.ts` 调用，纯 Node 宿主可用。 */
import { logger } from "~/lib/core/logger";
import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import type { production } from "~/server/db/schema";
import { auditWith } from "~/server/lib/audit-core";
import { bridgeActorId, currentBridgeActor } from "./bridge-actor";
import type { SessionContent, WorkshopExecutor } from "./production-bridge-types";

function isSceneArray(v: unknown): v is Array<Scene> {
  return Array.isArray(v);
}

function isCharacterArray(v: unknown): v is Array<Character> {
  return Array.isArray(v);
}

function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

export function bridgeContentOf(row: typeof production.$inferSelect): SessionContent {
  return {
    title: row.title,
    type: row.type,
    tone: row.tone,
    logline: row.logline,
    visualBible: row.visualBible,
    negativeExtra: row.negativeExtra,
    output: normalizeFilmOutputSpec(row.output),
    scriptMarkdown: row.scriptMarkdown,
    scenes: isSceneArray(row.scenes) ? row.scenes : [],
    characters: isCharacterArray(row.characters) ? row.characters : [],
    shots: isShotArray(row.shots) ? row.shots : [],
  };
}

const CONTENT_KEYS: Array<keyof SessionContent> = [
  "title",
  "type",
  "tone",
  "logline",
  "visualBible",
  "negativeExtra",
  "output",
  "scriptMarkdown",
  "scenes",
  "characters",
  "shots",
];

export async function auditBridgeSave(params: {
  after: SessionContent;
  before: SessionContent | null;
  exec: WorkshopExecutor;
  patch?: Record<string, unknown>;
  projectId: string;
}): Promise<void> {
  const changedKeys = params.patch ? new Set(Object.keys(params.patch)) : null;
  let before: unknown = params.before;
  let after: unknown = params.after;
  let event: "record_created" | "record_updated" = params.before
    ? "record_updated"
    : "record_created";
  let action = params.before ? "update" : "create";
  if (params.patch) {
    const beforePatch: Record<string, unknown> = {};
    const afterPatch: Record<string, unknown> = {};
    for (const key of CONTENT_KEYS) {
      if (changedKeys?.has(key)) {
        beforePatch[key] = params.before?.[key];
        afterPatch[key] = params.after[key];
      }
    }
    before = beforePatch;
    after = afterPatch;
    event = "record_updated";
    action = "update";
  }
  const actor = currentBridgeActor();
  try {
    await auditWith(params.exec, {
      event,
      userId: null,
      ip: "workshop-bridge",
      meta: {
        project: params.projectId,
        source: "workshop-bridge",
        ...(actor === null ? {} : { agent: actor }),
      },
      details: {
        actorId: bridgeActorId(actor),
        actorType: "ai",
        action,
        objectId: params.projectId,
        objectType: "project_content",
        projectId: params.projectId,
        before,
        after,
        outcome: "applied",
      },
    });
  } catch (error) {
    logger.warn({ err: error, projectId: params.projectId }, "工坊写 production 审计落库失败");
  }
}
