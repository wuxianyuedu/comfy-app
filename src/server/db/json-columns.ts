/**
 * `src/server/db/json-columns.ts` —— SQLite JSON 列的读侧 schema 唯一登记处。
 * 每列一条 `{ "表.列": ZodSchema }`；schema 文件用 `JsonColumnType<"表.列">` 推到列上，
 * 读写侧按同一份 schema 校验（`parseJsonColumn`），不再各自手写收窄。
 */
import { z } from "zod";

import { workflowNoteTranslationsSchema } from "~/lib/workflow/workflow-note-translations";

export const jsonRecordSchema = z.record(z.string(), z.unknown());
export const jsonArraySchema = z.array(z.unknown());
export const jsonStringArraySchema = z.array(z.string());
export const jsonNumberRecordSchema = z.record(z.string(), z.number());
export const projectWorkflowDefaultsSchema = z.object({
  imageWorkflowId: z.string().optional(),
  lipSyncWorkflowId: z.string().optional(),
  ttsWorkflowId: z.string().optional(),
  videoWorkflowId: z.string().optional(),
});
export const filmOutputSchema = z.object({
  clarity: z.string().optional(),
  fps: z.number().optional(),
  ratio: z.string().optional(),
  upscaleToTarget: z.boolean().optional(),
});
export const filmSubtitleTrackSchema = z.object({
  items: z.array(
    z.object({
      end: z.number(),
      start: z.number(),
      text: z.string(),
    }),
  ),
  styleId: z.string(),
});

export const JSON_COLUMN_SCHEMAS = {
  "asset.params": jsonRecordSchema,
  "character.params": jsonRecordSchema,
  "character.portraits": jsonArraySchema,
  "character.styleTags": jsonStringArraySchema,
  "characterProfile.params": jsonRecordSchema,
  "characterProfile.portraits": jsonArraySchema,
  "characterProfile.qualityIssues": jsonStringArraySchema,
  "characterProfile.tags": jsonStringArraySchema,
  "codeFilm.contract": jsonRecordSchema,
  "codeFilmRender.logs": jsonArraySchema,
  "episode.delivery": jsonRecordSchema,
  "filmProject.logs": jsonArraySchema,
  "filmProject.subtitleTrack": filmSubtitleTrackSchema,
  "filmShot.params": jsonRecordSchema,
  "llmConfig.extraModels": jsonArraySchema,
  "llmConfig.temperatureByTask": jsonNumberRecordSchema,
  "production.characters": jsonArraySchema,
  "production.output": filmOutputSchema,
  "production.progress": jsonRecordSchema,
  "production.run": jsonRecordSchema,
  "production.scenes": jsonArraySchema,
  "production.scriptReview": jsonRecordSchema,
  "production.shots": jsonArraySchema,
  "production.workflowDefaults": projectWorkflowDefaultsSchema,
  "project.edges": jsonArraySchema,
  "project.nodes": jsonArraySchema,
  "renderFarmConfig.quota": jsonRecordSchema,
  "renderNode.capabilities": jsonRecordSchema,
  "renderNode.rates": jsonRecordSchema,
  "remoteModel.capabilities": jsonStringArraySchema,
  "remoteModel.inputTypes": jsonStringArraySchema,
  "remoteModel.outputTypes": jsonStringArraySchema,
  "remoteModel.reasoningLevels": jsonStringArraySchema,
  "remoteModel.reasoningParamMapping": jsonRecordSchema,
  "scene.data": jsonRecordSchema,
  "seriesAsset.data": jsonRecordSchema,
  "shot.anchors": jsonRecordSchema,
  "shot.characterIds": jsonStringArraySchema,
  "shot.data": jsonRecordSchema,
  "shot.negativeHints": jsonStringArraySchema,
  "shot.params": jsonRecordSchema,
  "shot.promptHints": jsonRecordSchema,
  "shot.referenceImages": jsonStringArraySchema,
  "shot.referenceRoles": jsonStringArraySchema,
  "shot.review": jsonRecordSchema,
  "shot.reworkHistory": jsonArraySchema,
  "shot.segments": jsonArraySchema,
  "shot.videoQC": jsonRecordSchema,
  "shot.voice": jsonRecordSchema,
  "scriptRevision.reviewSnapshot": jsonRecordSchema,
  "skill.defaultParams": jsonRecordSchema,
  "task.execPayload": jsonRecordSchema,
  "task.logs": jsonArraySchema,
  "task.params": jsonRecordSchema,
  "task.progressNode": jsonRecordSchema,
  "task.rawCli": jsonStringArraySchema,
  "task.referenceImages": jsonArraySchema,
  "task.resultImages": jsonArraySchema,
  "task.workflowSnapshot": jsonRecordSchema,
  "workflowTemplate.noteTranslations": workflowNoteTranslationsSchema,
  "workflowTemplate.paramMap": jsonRecordSchema,
  "workflowTemplate.positions": jsonRecordSchema,
  "workflowTemplate.rawJson": jsonRecordSchema,
  "workflowTemplate.workflowIO": jsonRecordSchema,
  "workflowTemplateVersion.paramMap": jsonRecordSchema,
  "workflowTemplateVersion.positions": jsonRecordSchema,
  "workflowTemplateVersion.rawJson": jsonRecordSchema,
  "workflowTemplateVersion.workflowIO": jsonRecordSchema,
  "workshopDraft.characters": jsonArraySchema,
  "workshopDraft.output": filmOutputSchema,
  "workshopDraft.scenes": jsonArraySchema,
  "workshopDraft.shots": jsonArraySchema,
  "workshopSession.characters": jsonArraySchema,
  "workshopSession.scenes": jsonArraySchema,
  "workshopSession.shots": jsonArraySchema,
} as const;

export type JsonColumnKey = keyof typeof JSON_COLUMN_SCHEMAS;

/** 某 JSON 列的静态类型：由登记表里的 schema 推导（不是 unknown）。 */
export type JsonColumnType<K extends JsonColumnKey> = z.infer<(typeof JSON_COLUMN_SCHEMAS)[K]>;

/**
 * 读侧统一出口：按列名用登记 schema 解析 JSON 值/文本；失败抛带列名与行标识的错误（不回落默认值）。
 * @param key 表.列
 * @param value 已解析的 JSON 值或原始 JSON 文本
 * @param rowId 出错时用于定位行的标识
 */
export function parseJsonColumn<K extends JsonColumnKey>(
  key: K,
  value: unknown,
  rowId: string,
): JsonColumnType<K>;
export function parseJsonColumn(key: JsonColumnKey, value: unknown, rowId: string): unknown {
  const schema = JSON_COLUMN_SCHEMAS[key];
  const input = typeof value === "string" ? safeParseJson(value, key, rowId) : value;
  try {
    return schema.parse(input);
  } catch (error) {
    throw new Error(`JSON 列 ${key}（行 ${rowId}）形状不合法：${String(error)}`, { cause: error });
  }
}

function safeParseJson(text: string, key: string, rowId: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`JSON 列 ${key}（行 ${rowId}）不是合法 JSON：${String(error)}`, {
      cause: error,
    });
  }
}

/** 可空列的统一出口：null 保留为 null，其余按同一份 schema 校验。 */
export function parseNullableJsonColumn<K extends JsonColumnKey>(
  key: K,
  value: unknown,
  rowId: string,
): JsonColumnType<K> | null {
  if (value === null) {
    return null;
  }
  return parseJsonColumn(key, value, rowId);
}

/** 可选可空列的出口：undefined 保持缺省，null 保持 null，其余按同一份 schema 校验。 */
export function parseOptionalJsonColumn<K extends JsonColumnKey>(
  key: K,
  value: unknown,
  rowId: string,
): JsonColumnType<K> | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return parseNullableJsonColumn(key, value, rowId);
}

/** 写侧统一出口：写入前按同一份 schema 校验。 */
export function serializeJsonColumn<K extends JsonColumnKey>(key: K, value: unknown): string {
  const parsed = JSON_COLUMN_SCHEMAS[key].safeParse(value);
  if (!parsed.success) {
    throw new Error(`JSON 列 ${key} 写入值形状不合法：${parsed.error.message}`);
  }
  return JSON.stringify(parsed.data);
}
