/**
 * `production-entities-map.ts` — `production.scenes` / `production.shots` JSON
 * 与 `scene` / `shot` 独立表之间的逐字段映射（FR-SR-03）。
 *
 * 纯函数、零 IO：写侧把 JSON 条目拆成列（关键查询列独立成列，原始对象存
 * `data` 快照保证逐字段相等），读侧从行还原对象。刻意不引 `server-only`，
 * 供 Next 仓储、MCP 纯 Node 桥与回填脚本共用同一份口径。
 */
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";
import type {
  SceneEntity,
  SceneEntityInsert,
  ShotEntity,
  ShotEntityInsert,
} from "~/server/db/schema";

type JsonObject = Record<string, unknown>;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asOptionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function asOptionalReal(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asOptionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asObject(value: unknown): JsonObject | null {
  return isPlainRecord(value) ? { ...value } : null;
}

function asArray(value: unknown): Array<unknown> | null {
  return isUnknownArray(value) ? [...value] : null;
}

function asStringArray(value: unknown): Array<string> | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string");
}

/** 场景条目 → `scene` 行；数组顺序写入 `sortIndex`，无 id 的脏条目跳过（JSON 原值仍在）。 */
export function sceneEntityRows(
  projectId: string,
  episodeId: string | null,
  value: unknown,
): Array<SceneEntityInsert> {
  if (!Array.isArray(value)) {
    return [];
  }
  const rows: Array<SceneEntityInsert> = [];
  value.forEach((item, sortIndex) => {
    if (!isPlainRecord(item)) {
      return;
    }
    const id = asString(item["id"]);
    if (id === "") {
      return;
    }
    rows.push({
      id,
      projectId,
      episodeId,
      heading: asString(item["heading"]),
      location: asString(item["location"]),
      time: asString(item["time"]),
      action: asString(item["action"]),
      dialogue: asString(item["dialogue"]),
      shotCount: asInt(item["shotCount"]),
      sortIndex,
      data: { ...item },
    });
  });
  return rows;
}

/** `scene` 行的冲突更新集（主键之外全部列）。 */
export function sceneConflictSet(row: SceneEntityInsert): Omit<SceneEntityInsert, "id"> {
  const set = { ...row };
  Reflect.deleteProperty(set, "id");
  return set;
}

/** 镜头条目 → `shot` 行；`sceneId` 空串 / 指向不存在场景均落 NULL（data 保留原值）。 */
export function shotEntityRows(
  projectId: string,
  episodeId: string | null,
  value: unknown,
  validSceneIds: ReadonlySet<string>,
): Array<ShotEntityInsert> {
  if (!Array.isArray(value)) {
    return [];
  }
  const rows: Array<ShotEntityInsert> = [];
  value.forEach((item, sortIndex) => {
    if (!isPlainRecord(item)) {
      return;
    }
    const id = asString(item["id"]);
    if (id === "") {
      return;
    }
    const rawSceneId = asString(item["sceneId"]);
    rows.push({
      id,
      projectId,
      episodeId,
      sceneId: rawSceneId !== "" && validSceneIds.has(rawSceneId) ? rawSceneId : null,
      index: asInt(item["index"]),
      sortIndex,
      sceneHeading: asString(item["sceneHeading"]),
      shotType: asString(item["shotType"], "medium") || "medium",
      cameraAngle: asOptionalString(item["cameraAngle"]),
      cameraMove: asOptionalString(item["cameraMove"]),
      description: asString(item["description"]),
      promptHints: asObject(item["promptHints"]),
      negativeHints: asStringArray(item["negativeHints"]),
      characterIds: asStringArray(item["characterIds"]) ?? [],
      skillSlug: asOptionalString(item["skillSlug"]),
      promptOverridden: asOptionalBoolean(item["promptOverridden"]),
      status: asString(item["status"], "idle") || "idle",
      taskId: asOptionalString(item["taskId"]),
      imageUrl: asOptionalString(item["imageUrl"]),
      referenceImages: asStringArray(item["referenceImages"]),
      referenceRoles: asStringArray(item["referenceRoles"]),
      dialogue: asOptionalString(item["dialogue"]),
      voice: asObject(item["voice"]),
      audioUrl: asOptionalString(item["audioUrl"]),
      approved: asOptionalBoolean(item["approved"]),
      review: asObject(item["review"]),
      videoQC: asObject(item["videoQC"]),
      previewUrl: asOptionalString(item["previewUrl"]),
      motion: asOptionalString(item["motion"]),
      duration: asOptionalReal(item["duration"]),
      transition: asOptionalString(item["transition"]),
      clipStatus: asOptionalString(item["clipStatus"]),
      clipUrl: asOptionalString(item["clipUrl"]),
      videoVia: asOptionalString(item["videoVia"]),
      lipSyncNotice: asOptionalString(item["lipSyncNotice"]),
      lipSync: asOptionalString(item["lipSync"]),
      segments: asArray(item["segments"]),
      anchors: asObject(item["anchors"]),
      continuityFromShotId: asOptionalString(item["continuityFromShotId"]),
      coverageFromShotId: asOptionalString(item["coverageFromShotId"]),
      coveragePreset: asOptionalString(item["coveragePreset"]),
      screenDirection: asOptionalString(item["screenDirection"]),
      axisSide: asOptionalString(item["axisSide"]),
      actionBeat: asOptionalString(item["actionBeat"]),
      dialogueTiming: asOptionalString(item["dialogueTiming"]),
      soundMood: asOptionalString(item["soundMood"]),
      notes: asOptionalString(item["notes"]),
      cameraFocalLength: asOptionalReal(item["cameraFocalLength"]),
      reworkHistory: asArray(item["reworkHistory"]),
      clipTaskId: asOptionalString(item["clipTaskId"]),
      params: asObject(item["params"]) ?? {},
      prompt: asString(item["prompt"]),
      negativePrompt: asString(item["negativePrompt"]),
      data: { ...item },
    });
  });
  return rows;
}

/** `shot` 行的冲突更新集（主键之外全部列）。 */
export function shotConflictSet(row: ShotEntityInsert): Omit<ShotEntityInsert, "id"> {
  const set = { ...row };
  Reflect.deleteProperty(set, "id");
  return set;
}

/** 行 → JSON 对象：优先回放 `data` 快照（逐字段保留），空快照时从列还原。 */
export function sceneObjectFromRow(row: SceneEntity): JsonObject {
  const data = isPlainRecord(row.data) ? row.data : {};
  if (Object.keys(data).length > 0) {
    return { ...data, id: row.id };
  }
  return {
    id: row.id,
    heading: row.heading,
    location: row.location,
    time: row.time,
    action: row.action,
    dialogue: row.dialogue,
    shotCount: row.shotCount,
  };
}

/** 行 → JSON 对象：优先回放 `data` 快照；空快照时按列拼出一个可读的镜头形状。 */
export function shotObjectFromRow(row: ShotEntity): JsonObject {
  const data = isPlainRecord(row.data) ? row.data : {};
  if (Object.keys(data).length > 0) {
    return { ...data, id: row.id };
  }
  const object: JsonObject = {
    id: row.id,
    index: row.index,
    sceneId: row.sceneId ?? "",
    sceneHeading: row.sceneHeading,
    shotType: row.shotType,
    description: row.description,
    characterIds: row.characterIds,
    status: row.status,
    prompt: row.prompt,
    negativePrompt: row.negativePrompt,
    params: row.params,
  };
  const optional: Array<[string, unknown]> = [
    ["cameraAngle", row.cameraAngle],
    ["cameraMove", row.cameraMove],
    ["promptHints", row.promptHints],
    ["negativeHints", row.negativeHints],
    ["skillSlug", row.skillSlug],
    ["promptOverridden", row.promptOverridden],
    ["taskId", row.taskId],
    ["imageUrl", row.imageUrl],
    ["referenceImages", row.referenceImages],
    ["referenceRoles", row.referenceRoles],
    ["dialogue", row.dialogue],
    ["voice", row.voice],
    ["audioUrl", row.audioUrl],
    ["approved", row.approved],
    ["review", row.review],
    ["videoQC", row.videoQC],
    ["previewUrl", row.previewUrl],
    ["motion", row.motion],
    ["duration", row.duration],
    ["transition", row.transition],
    ["clipStatus", row.clipStatus],
    ["clipUrl", row.clipUrl],
    ["videoVia", row.videoVia],
    ["lipSyncNotice", row.lipSyncNotice],
    ["lipSync", row.lipSync],
    ["segments", row.segments],
    ["anchors", row.anchors],
    ["continuityFromShotId", row.continuityFromShotId],
    ["coverageFromShotId", row.coverageFromShotId],
    ["coveragePreset", row.coveragePreset],
    ["screenDirection", row.screenDirection],
    ["axisSide", row.axisSide],
    ["actionBeat", row.actionBeat],
    ["dialogueTiming", row.dialogueTiming],
    ["soundMood", row.soundMood],
    ["notes", row.notes],
    ["cameraFocalLength", row.cameraFocalLength],
    ["reworkHistory", row.reworkHistory],
    ["clipTaskId", row.clipTaskId],
  ];
  for (const [key, value] of optional) {
    if (value !== null) {
      object[key] = value;
    }
  }
  return object;
}
