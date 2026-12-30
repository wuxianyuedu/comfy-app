/**
 * `production-entities-backfill.ts` — 存量项目 JSON → `scene` / `shot` 实体表回填
 * （FR-SR-03）。逐项目拆分 `production.scenes` / `production.shots` 后回读实体行，
 * 校验数量与字段逐项一致；任一不一致记入报告并由 CLI 以非零退出。
 */
/* sequential-await: 逐项目串行回填并校验，事务与表行写入顺序不可并发打乱 */
import { eq } from "drizzle-orm";

import { isPlainRecord } from "~/lib/is-record";
import { jsonEquals } from "~/lib/production/json-equals";
import * as schema from "~/server/db/schema";
import {
  readEntityRowsForProject,
  syncProductionEntities,
  type ProductionEntityDb,
} from "./production-entities";
import { sceneObjectFromRow, shotObjectFromRow } from "./production-entities-map";

const { production } = schema;

export type BackfillMismatch = {
  actual: unknown;
  expected: unknown;
  field: string;
  id: string;
  index: number;
  kind: "shot" | "scene";
};

export type BackfillProjectReport = {
  expectedScenes: number;
  expectedShots: number;
  mismatches: Array<BackfillMismatch>;
  ok: boolean;
  projectId: string;
  sceneCount: number;
  shotCount: number;
};

export type BackfillReport = {
  ok: boolean;
  projectCount: number;
  projects: Array<BackfillProjectReport>;
  sceneCount: number;
  shotCount: number;
};

type RawItem = Record<string, unknown>;

function stringField(item: RawItem, key: string, fallback = ""): string {
  const value = item[key];
  return typeof value === "string" ? value : fallback;
}

function intField(item: RawItem, key: string): number {
  const value = item[key];
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0;
}

function boolField(item: RawItem, key: string): boolean | null {
  const value = item[key];
  return typeof value === "boolean" ? value : null;
}

function stringListField(
  item: RawItem,
  key: string,
  fallback: Array<string> | null,
): Array<string> | null {
  const value = item[key];
  if (!Array.isArray(value)) {
    return fallback;
  }
  return value.filter((entry): entry is string => typeof entry === "string");
}

type MismatchBase = {
  id: string;
  index: number;
  kind: "shot" | "scene";
};

function check(
  mismatches: Array<BackfillMismatch>,
  base: MismatchBase,
  field: string,
  expected: unknown,
  actual: unknown,
): void {
  if (!jsonEquals(expected, actual)) {
    mismatches.push({ ...base, field, expected, actual });
  }
}

function validateScene(
  mismatches: Array<BackfillMismatch>,
  index: number,
  raw: unknown,
  row: schema.SceneEntity,
): void {
  const item = isPlainRecord(raw) ? raw : {};
  const id = stringField(item, "id");
  const base: MismatchBase = { id, index, kind: "scene" };
  check(mismatches, base, "data", raw, sceneObjectFromRow(row));
  check(mismatches, base, "heading", stringField(item, "heading"), row.heading);
  check(mismatches, base, "location", stringField(item, "location"), row.location);
  check(mismatches, base, "time", stringField(item, "time"), row.time);
  check(mismatches, base, "action", stringField(item, "action"), row.action);
  check(mismatches, base, "dialogue", stringField(item, "dialogue"), row.dialogue);
  check(mismatches, base, "shotCount", intField(item, "shotCount"), row.shotCount);
  check(mismatches, base, "sortIndex", index, row.sortIndex);
}

function validateShot(
  mismatches: Array<BackfillMismatch>,
  index: number,
  raw: unknown,
  row: schema.ShotEntity,
): void {
  const item = isPlainRecord(raw) ? raw : {};
  const id = stringField(item, "id");
  const base: MismatchBase = { id, index, kind: "shot" };
  check(mismatches, base, "data", raw, shotObjectFromRow(row));
  check(mismatches, base, "index", intField(item, "index"), row.index);
  check(mismatches, base, "sortIndex", index, row.sortIndex);
  check(mismatches, base, "sceneId", stringField(item, "sceneId"), row.sceneId ?? "");
  check(mismatches, base, "sceneHeading", stringField(item, "sceneHeading"), row.sceneHeading);
  check(
    mismatches,
    base,
    "shotType",
    stringField(item, "shotType", "medium") || "medium",
    row.shotType,
  );
  check(mismatches, base, "description", stringField(item, "description"), row.description);
  check(
    mismatches,
    base,
    "characterIds",
    stringListField(item, "characterIds", []),
    row.characterIds,
  );
  check(mismatches, base, "status", stringField(item, "status", "idle") || "idle", row.status);
  check(mismatches, base, "taskId", row.taskId, item["taskId"] ?? null);
  check(mismatches, base, "imageUrl", row.imageUrl, item["imageUrl"] ?? null);
  check(mismatches, base, "approved", boolField(item, "approved"), row.approved);
  check(mismatches, base, "prompt", stringField(item, "prompt"), row.prompt);
  check(
    mismatches,
    base,
    "negativePrompt",
    stringField(item, "negativePrompt"),
    row.negativePrompt,
  );
}

/** 回填一个项目并逐项校验；返回值只报事实，不抛异常（CLI 据此退码）。 */
export async function backfillProductionProject(
  exec: ProductionEntityDb,
  projectId: string,
  rawScenes: unknown,
  rawShots: unknown,
): Promise<BackfillProjectReport> {
  const scenes = Array.isArray(rawScenes) ? rawScenes : [];
  const shots = Array.isArray(rawShots) ? rawShots : [];
  const summary = await syncProductionEntities(exec, projectId, { scenes, shots });
  const mismatches: Array<BackfillMismatch> = [];
  const rows = await readEntityRowsForProject(exec, projectId);
  if (rows.scenes.length !== scenes.length) {
    mismatches.push({
      kind: "scene",
      index: -1,
      id: projectId,
      field: "rowCount",
      expected: scenes.length,
      actual: rows.scenes.length,
    });
  }
  if (rows.shots.length !== shots.length) {
    mismatches.push({
      kind: "shot",
      index: -1,
      id: projectId,
      field: "rowCount",
      expected: shots.length,
      actual: rows.shots.length,
    });
  }
  scenes.forEach((raw, index) => {
    const row = rows.scenes[index];
    if (row) {
      validateScene(mismatches, index, raw, row);
    }
  });
  shots.forEach((raw, index) => {
    const row = rows.shots[index];
    if (row) {
      validateShot(mismatches, index, raw, row);
    }
  });
  return {
    projectId,
    expectedScenes: scenes.length,
    expectedShots: shots.length,
    sceneCount: summary.sceneCount,
    shotCount: summary.shotCount,
    mismatches,
    ok: mismatches.length === 0,
  };
}

/** 回填全部（或指定）项目：读写同一事务执行者，逐项目汇总。 */
export async function backfillProductionEntities(
  exec: ProductionEntityDb,
  options: { projectId?: string } = {},
): Promise<BackfillReport> {
  const query = exec
    .select({ id: production.id, scenes: production.scenes, shots: production.shots })
    .from(production);
  const rows =
    options.projectId === undefined
      ? await query
      : await query.where(eq(production.id, options.projectId));
  const projects: Array<BackfillProjectReport> = [];
  for (const row of rows) {
    projects.push(await backfillProductionProject(exec, row.id, row.scenes, row.shots));
  }
  return {
    projectCount: projects.length,
    sceneCount: projects.reduce((sum, item) => sum + item.sceneCount, 0),
    shotCount: projects.reduce((sum, item) => sum + item.shotCount, 0),
    ok: projects.every((item) => item.ok),
    projects,
  };
}
