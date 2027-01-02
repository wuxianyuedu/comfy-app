/**
 * tests/harness/test-db-schema.ts — 内存测试库的建表 SQL 与类型定义。
 *
 * 从旧 `tests/helpers/test-db.ts` 的数据面迁入 harness；表结构必须与 `~/server/db/schema` 对齐。
 */
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import type * as schema from "~/server/db/schema";

export type Row = Record<string, unknown>;
/** schema.ts 中声明为 `{ mode: "json" }` 的列（存为 JSON 字符串，读取需解析）。 */
export const jsonColumns = new Set<string>([
  "nodes",
  "edges",
  "params",
  "workflowSnapshot",
  "referenceImages",
  "resultImages",
  "logs",
  "validationErrors",
  "execPayload",
  "progressNode",
  "rawCli",
  "paramMap",
  "workflowIO",
  "noteTranslations",
  "rawJson",
  "positions",
  "defaultParams",
  "datasetImages",
  "temperatureByTask",
  "scenes",
  "characters",
  "shots",
  "progress",
  "run",
  "scriptReview",
  "workflowDefaults",
  "styleTags",
  "tags",
  "qualityIssues",
  "portraits",
  "inputTypes",
  "outputTypes",
  "capabilities",
  "reasoningLevels",
  "reasoningParamMapping",
  "contract",
  "subtitleTrack",
  "rates",
  "quota",
]);
export const TABLES = [
  "user",
  "session",
  "account",
  "verification",
  "post",
  "project",
  "model",
  "userModelConfig",
  "favorite",
  "task",
  "taskImage",
  "taskLog",
  "workflowTemplate",
  "workflowModelTag",
  "workflowModelTag_workflowTemplate",
  "llmConfig",
  "llmProvider",
  "skill",
  "filmProject",
  "filmShot",
  "auditLog",
  "remoteModel",
  "workshopSession",
  "workshopDraft",
  "production",
  "scriptRevision",
  "asset",
  "series",
  "season",
  "episode",
  "character",
  "episode_character",
  "seriesAsset",
  "codeFilm",
  "codeFilmRender",
  "episode_asset",
  "characterProfile",
  "generationControl",
  "teamMember",
  "teamRoleAssignment",
  "changeRequest",
  "shareLink",
  "renderNode",
  "renderFarmConfig",
  "scene",
  "shot",
];
export const CREATE_SQL = `CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY, name TEXT, email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL DEFAULT 0,
  image TEXT, password TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY, expiresAt TEXT NOT NULL, token TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL, ipAddress TEXT, userAgent TEXT, userId TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL, issuer TEXT, userId TEXT NOT NULL,
  accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt TEXT, refreshTokenExpiresAt TEXT,
  scope TEXT, password TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expiresAt TEXT NOT NULL,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS post (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, createdById TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, nodes TEXT NOT NULL DEFAULT '[]',
  edges TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS model (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, fileName TEXT NOT NULL, folder TEXT, subfolder TEXT,
  baseModel TEXT, coverUrl TEXT, description TEXT, category TEXT, isAvailable INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'LOCAL', scannedAt TEXT, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS userModelConfig (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, folder TEXT NOT NULL, label TEXT, type TEXT NOT NULL,
  types TEXT NOT NULL DEFAULT '[]', enabled INTEGER NOT NULL DEFAULT 1, isCustom INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS favorite (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, modelId TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, type TEXT NOT NULL, prompt TEXT NOT NULL, negativePrompt TEXT,
  params TEXT NOT NULL, workflowName TEXT NOT NULL, workflowSnapshot TEXT, projectId TEXT, shotId TEXT, referenceImages TEXT,
  status TEXT NOT NULL DEFAULT 'QUEUED', sortOrder INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0, parentId TEXT, promptId TEXT, progress INTEGER NOT NULL DEFAULT 0, resultImages TEXT,
  logs TEXT, error TEXT, validationErrors TEXT, createdAt TEXT NOT NULL, finishedAt TEXT, claimedBy TEXT, execPayload TEXT, progressNode TEXT, claimedAt TEXT, rawCli TEXT
);
CREATE TABLE IF NOT EXISTS taskImage (
  id TEXT PRIMARY KEY, taskId TEXT NOT NULL, localPath TEXT NOT NULL, mediaType TEXT NOT NULL DEFAULT 'image',
  seed TEXT, width INTEGER, height INTEGER, isCover INTEGER NOT NULL DEFAULT 0, sortIndex INTEGER NOT NULL DEFAULT 0,
  humanRating INTEGER, isFavorite INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS taskLog (
  taskId TEXT NOT NULL, seq INTEGER NOT NULL, t INTEGER NOT NULL, level TEXT NOT NULL, msg TEXT NOT NULL, src TEXT,
  PRIMARY KEY (taskId, seq), FOREIGN KEY (taskId) REFERENCES task(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workflowTemplate (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, taskType TEXT NOT NULL DEFAULT 'TXT2IMG',
  modes TEXT NOT NULL DEFAULT '[]', defaultMode TEXT, promptDialect TEXT, origin TEXT NOT NULL DEFAULT 'cloud', enabled INTEGER NOT NULL DEFAULT 1,
  paramMap TEXT, workflowIO TEXT, noteTranslations TEXT, rawJson TEXT, hasRaw INTEGER, positions TEXT, sourcePath TEXT, sourceChecksum TEXT, sourceMtime INTEGER, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflowModelTag (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflowTemplateVersion (
  id TEXT PRIMARY KEY, workflowTemplateId TEXT NOT NULL, userId TEXT NOT NULL, reason TEXT NOT NULL,
  rawJson TEXT, paramMap TEXT, workflowIO TEXT, positions TEXT, sourceChecksum TEXT, sourceMtime INTEGER,
  taskType TEXT NOT NULL DEFAULT 'TXT2IMG', createdAt TEXT NOT NULL,
  FOREIGN KEY (workflowTemplateId) REFERENCES workflowTemplate(id) ON DELETE CASCADE, FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workflowModelTag_workflowTemplate (
  workflowModelTag TEXT NOT NULL, workflowTemplate TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS llmConfig (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL DEFAULT 'local', baseUrl TEXT NOT NULL DEFAULT 'http://localhost:11434/v1',
  model TEXT NOT NULL DEFAULT '', extraModels TEXT, apiKey TEXT, temperature REAL NOT NULL DEFAULT 0.7,
  temperatureByTask TEXT, maxTokens INTEGER NOT NULL DEFAULT 2048, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS skill (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '✨',
  category TEXT NOT NULL DEFAULT 'style', promptTemplate TEXT NOT NULL, negativePrompt TEXT, defaultParams TEXT,
  recommendedModel TEXT, tags TEXT DEFAULT '[]', coverUrl TEXT, isBuiltIn INTEGER NOT NULL DEFAULT 0,
  sortOrder INTEGER NOT NULL DEFAULT 0, isActive INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS filmProject (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, projectId TEXT, title TEXT NOT NULL, script TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'short_video',
  styleSlug TEXT, size TEXT NOT NULL DEFAULT '1280x720', fps INTEGER NOT NULL DEFAULT 16, framesPerShot INTEGER NOT NULL DEFAULT 49,
  subtitleOn INTEGER NOT NULL DEFAULT 1, wordSubtitleOn INTEGER NOT NULL DEFAULT 0, lipSyncWorkflowId TEXT, subtitleTrack TEXT, subtitleBurnError TEXT, bgmName TEXT, bgmVolume REAL NOT NULL DEFAULT 0.35, bgmFadeIn REAL NOT NULL DEFAULT 0, bgmFadeOut REAL NOT NULL DEFAULT 0, bgmLoop INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'PARSING', progress INTEGER NOT NULL DEFAULT 0,
  finalVideo TEXT, logs TEXT, error TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS filmShot (
  id TEXT PRIMARY KEY, filmId TEXT NOT NULL, shotId TEXT, "order" INTEGER NOT NULL, heading TEXT, prompt TEXT NOT NULL,
  negative TEXT, params TEXT, taskId TEXT, status TEXT NOT NULL DEFAULT 'IDLE', progress INTEGER NOT NULL DEFAULT 0,
  videoPath TEXT, duration REAL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auditLog (
  id TEXT PRIMARY KEY, event TEXT NOT NULL, userId TEXT, ip TEXT, meta TEXT, createdAt TEXT NOT NULL, actorType TEXT, actorId TEXT, runId TEXT, action TEXT, objectType TEXT, objectId TEXT, projectId TEXT, before TEXT, after TEXT, outcome TEXT, changeRequestId TEXT
);
CREATE TABLE IF NOT EXISTS changeRequest (id TEXT PRIMARY KEY, userId TEXT NOT NULL, projectId TEXT NOT NULL, objectType TEXT NOT NULL DEFAULT 'project_content', objectId TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT 'update', actorType TEXT NOT NULL DEFAULT 'ai', actorId TEXT, runId TEXT, reason TEXT NOT NULL DEFAULT '', patch TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decidedBy TEXT, decisionNote TEXT NOT NULL DEFAULT '', decidedAt TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS shareLink (id TEXT PRIMARY KEY, userId TEXT NOT NULL, objectType TEXT NOT NULL, objectId TEXT NOT NULL, projectId TEXT, permission TEXT NOT NULL DEFAULT 'view', recipient TEXT NOT NULL DEFAULT '', watermark INTEGER NOT NULL DEFAULT 1, expiresAt TEXT NOT NULL, revokedAt TEXT, lastAccessedAt TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS remoteModel (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, providerId TEXT, baseUrl TEXT, apiFormat TEXT, apiKey TEXT,
  kind TEXT NOT NULL DEFAULT 'chat', enabled INTEGER NOT NULL DEFAULT 1, contextWindow INTEGER,
  maxOutputTokens INTEGER, inputTypes TEXT, outputTypes TEXT, capabilities TEXT, reasoningLevels TEXT,
  reasoningParamMapping TEXT, smartConfig INTEGER NOT NULL DEFAULT 1, workshopAdapters TEXT,
  extraBody TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS llmProvider (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, baseUrl TEXT NOT NULL DEFAULT '',
  apiFormat TEXT NOT NULL DEFAULT 'chat-completions', apiKey TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workshopSession (
  id TEXT PRIMARY KEY, userId TEXT, title TEXT NOT NULL DEFAULT '未命名工坊项目', type TEXT NOT NULL DEFAULT 'short_video',
  tone TEXT NOT NULL DEFAULT '', logline TEXT NOT NULL DEFAULT '', idea TEXT NOT NULL DEFAULT '',
  visualBible TEXT NOT NULL DEFAULT '', negativeExtra TEXT NOT NULL DEFAULT '',
  scriptMarkdown TEXT NOT NULL DEFAULT '', scenes TEXT NOT NULL DEFAULT '[]', characters TEXT NOT NULL DEFAULT '[]',
  shots TEXT NOT NULL DEFAULT '[]', stage TEXT NOT NULL DEFAULT 'script', projectId TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workshopDraft (
  id TEXT PRIMARY KEY, userId TEXT, title TEXT NOT NULL DEFAULT '未命名工坊项目', type TEXT NOT NULL DEFAULT 'short_video',
  tone TEXT NOT NULL DEFAULT '', logline TEXT NOT NULL DEFAULT '', scriptMarkdown TEXT NOT NULL DEFAULT '',
  scenes TEXT NOT NULL DEFAULT '[]', characters TEXT NOT NULL DEFAULT '[]', shots TEXT NOT NULL DEFAULT '[]', output TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL,
  mediaType TEXT NOT NULL DEFAULT 'image', category TEXT NOT NULL DEFAULT 'reference',
  scope TEXT NOT NULL DEFAULT 'public', projectId TEXT, subdir TEXT, localPath TEXT NOT NULL,
  width INTEGER, height INTEGER, sourceTaskId TEXT, prompt TEXT, negativePrompt TEXT,
  params TEXT, workflowName TEXT, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS production (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, title TEXT NOT NULL DEFAULT '未命名项目', type TEXT NOT NULL DEFAULT 'short_video',
  tone TEXT NOT NULL DEFAULT '', logline TEXT NOT NULL DEFAULT '', scriptMarkdown TEXT NOT NULL DEFAULT '',
  visualBible TEXT NOT NULL DEFAULT '', negativeExtra TEXT NOT NULL DEFAULT '',
  scenes TEXT NOT NULL DEFAULT '[]', characters TEXT NOT NULL DEFAULT '[]', shots TEXT NOT NULL DEFAULT '[]',
  progress TEXT NOT NULL DEFAULT '{}', run TEXT NOT NULL DEFAULT '{}', scriptReview TEXT NOT NULL DEFAULT '{}', workflowDefaults TEXT NOT NULL DEFAULT '{}', output TEXT NOT NULL DEFAULT '{}', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scene ("id" text PRIMARY KEY NOT NULL, "projectId" text NOT NULL, "episodeId" text, "heading" text DEFAULT '' NOT NULL, "location" text DEFAULT '' NOT NULL, "time" text DEFAULT '' NOT NULL, "action" text DEFAULT '' NOT NULL, "dialogue" text DEFAULT '' NOT NULL, "shotCount" integer DEFAULT 0 NOT NULL, "sortIndex" integer DEFAULT 0 NOT NULL, "data" text DEFAULT '{}' NOT NULL, "createdAt" text NOT NULL, "updatedAt" text NOT NULL);
CREATE TABLE IF NOT EXISTS shot ("id" text PRIMARY KEY NOT NULL, "projectId" text NOT NULL, "episodeId" text, "sceneId" text, "index" integer DEFAULT 0 NOT NULL, "sortIndex" integer DEFAULT 0 NOT NULL, "sceneHeading" text DEFAULT '' NOT NULL, "shotType" text DEFAULT 'medium' NOT NULL, "cameraAngle" text, "cameraMove" text, "description" text DEFAULT '' NOT NULL, "promptHints" text, "negativeHints" text, "characterIds" text DEFAULT '[]' NOT NULL, "skillSlug" text, "promptOverridden" integer, "status" text DEFAULT 'idle' NOT NULL, "taskId" text, "imageUrl" text, "referenceImages" text, "referenceRoles" text, "dialogue" text, "voice" text, "audioUrl" text, "approved" integer, "review" text, "videoQC" text, "previewUrl" text, "motion" text, "duration" real, "transition" text, "clipStatus" text, "clipUrl" text, "videoVia" text, "lipSyncNotice" text, "lipSync" text, "segments" text, "anchors" text, "continuityFromShotId" text, "coverageFromShotId" text, "coveragePreset" text, "screenDirection" text, "axisSide" text, "actionBeat" text, "dialogueTiming" text, "soundMood" text, "notes" text, "cameraFocalLength" real, "reworkHistory" text, "clipTaskId" text, "params" text DEFAULT '{}' NOT NULL, "prompt" text DEFAULT '' NOT NULL, "negativePrompt" text DEFAULT '' NOT NULL, "data" text DEFAULT '{}' NOT NULL, "createdAt" text NOT NULL, "updatedAt" text NOT NULL);
CREATE TABLE IF NOT EXISTS scriptRevision (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL, userId TEXT NOT NULL, at TEXT NOT NULL,
  reason TEXT NOT NULL, markdown TEXT NOT NULL, reviewSnapshot TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (projectId) REFERENCES production(id) ON DELETE CASCADE,
  FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, title TEXT NOT NULL DEFAULT '未命名系列',
  description TEXT NOT NULL DEFAULT '', coverUrl TEXT, styleSlug TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS season (
  id TEXT PRIMARY KEY, seriesId TEXT NOT NULL, seasonNumber INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS episode (
  id TEXT PRIMARY KEY, seasonId TEXT NOT NULL, projectId TEXT, episodeNumber INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL DEFAULT '', synopsis TEXT NOT NULL DEFAULT '', coverUrl TEXT,
  targetDurationSec INTEGER, delivery TEXT, status TEXT NOT NULL DEFAULT 'draft',
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "character" (
  id TEXT PRIMARY KEY, seriesId TEXT NOT NULL, name TEXT NOT NULL, ageGender TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '', costume TEXT NOT NULL DEFAULT '', personality TEXT NOT NULL DEFAULT '',
  temperament TEXT NOT NULL DEFAULT '', styleTags TEXT NOT NULL DEFAULT '[]', skillSlug TEXT,
  positivePrompt TEXT NOT NULL DEFAULT '', negativePrompt TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}', portraitUrl TEXT, portraits TEXT NOT NULL DEFAULT '[]',
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS episode_character (
  id TEXT PRIMARY KEY, episodeId TEXT NOT NULL, characterId TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seriesAsset (
  id TEXT PRIMARY KEY, seriesId TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, alias TEXT, shotId TEXT,
  data TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1, refCount INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS episode_asset (
  id TEXT PRIMARY KEY, episodeId TEXT NOT NULL, assetId TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS characterProfile (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, archetype TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  portraitUrl TEXT, portraits TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
  source TEXT NOT NULL DEFAULT 'manual', taskId TEXT, params TEXT, width INTEGER, height INTEGER,
  qualityScore INTEGER, qualityIssues TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS codeFilm (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, projectId TEXT, title TEXT NOT NULL,
  contract TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, finalVideo TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS codeFilmRender (
  id TEXT PRIMARY KEY, filmId TEXT NOT NULL, shotId TEXT NOT NULL,
  backend TEXT NOT NULL DEFAULT 'blender', contractHash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', progress INTEGER NOT NULL DEFAULT 0,
  logs TEXT, outputUrl TEXT, durationMs INTEGER, error TEXT,
  adoptedAt TEXT, startedAt TEXT, finishedAt TEXT, createdAt TEXT NOT NULL
);

-- 与 schema.ts 对齐的唯一索引（缺了它们，仓储的 onConflictDoUpdate 会直接抛
-- ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint）：
CREATE UNIQUE INDEX IF NOT EXISTS umc_user_folder_uniq ON userModelConfig (userId, folder);
CREATE UNIQUE INDEX IF NOT EXISTS model_file_folder_uniq ON model (fileName, folder);
CREATE UNIQUE INDEX IF NOT EXISTS fav_user_model_uniq ON favorite (userId, modelId);
CREATE UNIQUE INDEX IF NOT EXISTS wmt_user_name_uniq ON workflowModelTag (userId, name);
CREATE UNIQUE INDEX IF NOT EXISTS remoteModel_name_uniq ON remoteModel (name);
CREATE UNIQUE INDEX IF NOT EXISTS llmProvider_name_uniq ON llmProvider (name);
CREATE UNIQUE INDEX IF NOT EXISTS episode_project_uniq ON episode (projectId);
CREATE UNIQUE INDEX IF NOT EXISTS episode_character_uniq ON episode_character (episodeId, characterId);
CREATE UNIQUE INDEX IF NOT EXISTS wmtt_tag_wt_uniq ON workflowModelTag_workflowTemplate (workflowModelTag, workflowTemplate);
CREATE UNIQUE INDEX IF NOT EXISTS character_series_name_uniq ON "character" (seriesId, name);
CREATE UNIQUE INDEX IF NOT EXISTS series_asset_series_kind_name_uniq ON seriesAsset (seriesId, kind, name);
CREATE UNIQUE INDEX IF NOT EXISTS episode_asset_uniq ON episode_asset (episodeId, assetId);
CREATE TABLE IF NOT EXISTS generationControl (
  id TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0, pausedAt TEXT, updatedAt TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS characterProfile_user_name_uniq ON characterProfile (userId, name);
CREATE UNIQUE INDEX IF NOT EXISTS season_series_number_uniq ON season (seriesId, seasonNumber);
CREATE UNIQUE INDEX IF NOT EXISTS episode_season_number_uniq ON episode (seasonId, episodeNumber);
-- wt_user_name_uniq 已随唯一性清理批次移除（在线/本地允许同名，唯一性由应用层承——
-- publishToOnline 的 keyed mutex 内 find-or-create；migration 0016 删旧索引）。
CREATE UNIQUE INDEX IF NOT EXISTS account_provider_account_user_uniq ON account (providerId, accountId, userId);
CREATE TABLE IF NOT EXISTS teamMember (userId TEXT PRIMARY KEY, addedBy TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS teamRoleAssignment (id TEXT PRIMARY KEY, userId TEXT NOT NULL, role TEXT NOT NULL, scopeType TEXT NOT NULL, scopeId TEXT NOT NULL DEFAULT '', assignedBy TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS team_role_assignment_user_scope_uniq ON teamRoleAssignment (userId, scopeType, scopeId); CREATE TABLE IF NOT EXISTS renderNode (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', bootId TEXT NOT NULL DEFAULT '', capabilities TEXT NOT NULL DEFAULT '{}', rates TEXT NOT NULL DEFAULT '{}', lastSeenAt TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL); CREATE TABLE IF NOT EXISTS renderFarmConfig (id TEXT PRIMARY KEY, quota TEXT NOT NULL DEFAULT '{}', updatedAt TEXT NOT NULL);
`;

export type TestTables = {
  llmConfig: Array<Row>;
  llmProviders: Array<Row>;
  models: Array<Row>;
  posts: Array<Row>;
  projects: Array<Row>;
  remoteModels: Array<Row>;
  taskImages: Array<Row>;
  taskLogs: Array<Row>;
  tasks: Array<Row>;
  users: Array<Row>;
  workflowModelTags: Array<Row>;
  workflowTemplates: Array<Row>;
};

/* 实例本体就是 drizzle（$reset/$dispose/$tables/$sqlTrace 是 Object.assign 附加键）：交集类型避免强转。 */
export type TestDb = SqliteRemoteDatabase<typeof schema> & {
  $dispose(): void;
  $reset(): void;
  /** 本条用例经过宿主的 SQL 顺序（`$reset()` 清空）。判「读有没有落在事务内」用它。 */
  $sqlTrace: Array<string>;
  $tables: TestTables;
};
