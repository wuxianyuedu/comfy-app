import type { JsonColumnType } from "./json-columns";

/**
 * FR-SR 系列 / 季 / 集 / 角色库表（#2477）。schema.ts 触到 900 行硬闸（规范 §12.6）后「只拆不改」搬来，末尾
 * `export * from "./schema-series"` 原样再导出（导入方与 drizzle-kit push 均无损）。`db:push --force` 自动批准丢数据，
 * 故只新增表、绝不改 `production` 的 `characters`/`shots` 列（走 `db:generate` + `db:migrate`）；`character` 对齐 `workshop/types.ts`。
 */

import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { relations, sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";
import { cuid, dateNotNull, user } from "./schema-common";
import { production } from "./schema-workshop";

export const series = sqliteTable(
  "series",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("未命名系列"),
    description: text("description").notNull().default(""),
    coverUrl: text("coverUrl"),
    /** 系列风格锚：关联 `skill.slug`，系列下各集默认沿用。 */
    styleSlug: text("styleSlug"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("series_user_idx").on(t.userId)],
);

export const season = sqliteTable(
  "season",
  {
    id: cuid(),
    seriesId: text("seriesId")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    seasonNumber: integer("seasonNumber").notNull().default(1),
    title: text("title").notNull().default(""),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("season_series_idx").on(t.seriesId),
    // 同一系列下季号唯一（#3849）：服务端按「现有最大季号 +1」发号（UI 建季
    // 不传号），唯一索引兜住并发与显式传号撞号的路径。
    uniqueIndex("season_series_number_uniq").on(t.seriesId, t.seasonNumber),
  ],
);

/** 集状态词表（#4049）：路由的 zod 与列的取值同源，不再两处手抄。 */
export const EPISODE_STATUSES = ["draft", "producing", "done"] as const;

export const episode = sqliteTable(
  "episode",
  {
    id: cuid(),
    seasonId: text("seasonId")
      .notNull()
      .references(() => season.id, { onDelete: "cascade" }),
    /** 外链 `project.id`（= `production.id`）。可空以便回填存量项目；唯一：
     *  一个项目至多归属一个 episode，未归属的 episode 为 NULL（SQLite 唯一索引
     *  对 NULL 不视为相等，允许多个未归属 episode 共存）。 */
    projectId: text("projectId"),
    episodeNumber: integer("episodeNumber").notNull().default(1),
    title: text("title").notNull().default(""),
    synopsis: text("synopsis").notNull().default(""),
    coverUrl: text("coverUrl"),
    targetDurationSec: integer("targetDurationSec"),
    /** 集级交付清单（ISSUE #5217 / FR-SR-05）：封面 / 字幕 / 成片路径 + 镜头版本；
     *  外来 JSON，读侧逐字段收窄，不与 `production` 的 JSON 列共用真值。 */
    delivery: text("delivery", { mode: "json" }).$type<JsonColumnType<"episode.delivery">>(),
    /** draft | producing | done。 */
    status: text("status").notNull().default("draft"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("episode_season_idx").on(t.seasonId),
    // 同一季下集号唯一（#3849）：服务端按「现有最大集号 +1」发号（UI 建集
    // 不传号），唯一索引兜住并发与显式传号撞号的路径。
    uniqueIndex("episode_season_number_uniq").on(t.seasonId, t.episodeNumber),
    uniqueIndex("episode_project_uniq").on(t.projectId),
  ],
);

/**
 * 项目场景实体（FR-SR-03 项目内 JSON 列逐项迁移）：字段对齐 `production.scenes[]`
 * 的 `Scene` 形状（`src/lib/workshop/types.ts`），`projectId` 指回 `production.id`，
 * `episodeId` 可空指回 `episode.id`（未归属剧集的项目为 NULL）。
 * `data` 保留原始场景快照（逐字段相等 + 未显式列出的扩展字段不丢）；`sortIndex`
 * 保留数组顺序，读侧按它还原 `production.scenes`。
 */
export const scene = sqliteTable(
  "scene",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => production.id, { onDelete: "cascade" }),
    episodeId: text("episodeId").references(() => episode.id, { onDelete: "set null" }),
    heading: text("heading").notNull().default(""),
    location: text("location").notNull().default(""),
    time: text("time").notNull().default(""),
    action: text("action").notNull().default(""),
    dialogue: text("dialogue").notNull().default(""),
    shotCount: integer("shotCount").notNull().default(0),
    sortIndex: integer("sortIndex").notNull().default(0),
    data: text("data", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"scene.data">>(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("scene_project_sort_idx").on(t.projectId, t.sortIndex),
    index("scene_episode_idx").on(t.episodeId),
  ],
);

/**
 * 项目镜头实体（FR-SR-03）：字段对齐 `production.shots[]` 的 `Shot` 形状，
 * `sceneId` 外键指向 `scene.id`（未匹配场景的 `""` 落库为 NULL，读侧还原空串），
 * `index` 是镜号排序列；`approved` / `status` 独立成列供按镜查询与筛选。
 * `data` 保留原始镜头快照（逐字段相等 + 未显式列出的扩展字段不丢）。
 */
export const shot = sqliteTable(
  "shot",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => production.id, { onDelete: "cascade" }),
    episodeId: text("episodeId").references(() => episode.id, { onDelete: "set null" }),
    sceneId: text("sceneId").references(() => scene.id, { onDelete: "set null" }),
    index: integer("index").notNull().default(0),
    sortIndex: integer("sortIndex").notNull().default(0),
    sceneHeading: text("sceneHeading").notNull().default(""),
    shotType: text("shotType").notNull().default("medium"),
    /** 机位角度（与景别正交）：eye_level / low_angle / high_angle / bird_eye / dutch；缺省 = 未指定。 */
    cameraAngle: text("cameraAngle"),
    cameraMove: text("cameraMove"),
    description: text("description").notNull().default(""),
    promptHints: text("promptHints", { mode: "json" }).$type<JsonColumnType<"shot.promptHints">>(),
    negativeHints: text("negativeHints", { mode: "json" }).$type<
      JsonColumnType<"shot.negativeHints">
    >(),
    characterIds: text("characterIds", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"shot.characterIds">>(),
    skillSlug: text("skillSlug"),
    promptOverridden: integer("promptOverridden", { mode: "boolean" }),
    status: text("status").notNull().default("idle"),
    taskId: text("taskId"),
    imageUrl: text("imageUrl"),
    referenceImages: text("referenceImages", { mode: "json" }).$type<
      JsonColumnType<"shot.referenceImages">
    >(),
    referenceRoles: text("referenceRoles", { mode: "json" }).$type<
      JsonColumnType<"shot.referenceRoles">
    >(),
    dialogue: text("dialogue"),
    voice: text("voice", { mode: "json" }).$type<JsonColumnType<"shot.voice">>(),
    audioUrl: text("audioUrl"),
    approved: integer("approved", { mode: "boolean" }),
    review: text("review", { mode: "json" }).$type<JsonColumnType<"shot.review">>(),
    videoQC: text("videoQC", { mode: "json" }).$type<JsonColumnType<"shot.videoQC">>(),
    previewUrl: text("previewUrl"),
    motion: text("motion"),
    duration: real("duration"),
    transition: text("transition"),
    clipStatus: text("clipStatus"),
    clipUrl: text("clipUrl"),
    videoVia: text("videoVia"),
    lipSyncNotice: text("lipSyncNotice"),
    lipSync: text("lipSync"),
    segments: text("segments", { mode: "json" }).$type<JsonColumnType<"shot.segments">>(),
    anchors: text("anchors", { mode: "json" }).$type<JsonColumnType<"shot.anchors">>(),
    continuityFromShotId: text("continuityFromShotId"),
    coverageFromShotId: text("coverageFromShotId"),
    coveragePreset: text("coveragePreset"),
    screenDirection: text("screenDirection"),
    axisSide: text("axisSide"),
    actionBeat: text("actionBeat"),
    dialogueTiming: text("dialogueTiming"),
    soundMood: text("soundMood"),
    notes: text("notes"),
    cameraFocalLength: real("cameraFocalLength"),
    reworkHistory: text("reworkHistory", { mode: "json" }).$type<
      JsonColumnType<"shot.reworkHistory">
    >(),
    clipTaskId: text("clipTaskId"),
    params: text("params", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"shot.params">>(),
    prompt: text("prompt").notNull().default(""),
    negativePrompt: text("negativePrompt").notNull().default(""),
    data: text("data", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"shot.data">>(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("shot_project_index_idx").on(t.projectId, t.index),
    index("shot_scene_idx").on(t.sceneId),
    index("shot_episode_idx").on(t.episodeId),
    index("shot_status_idx").on(t.status),
    index("shot_task_idx").on(t.taskId),
  ],
);

/** 系列角色库（FR-SR-03）：字段对齐 `Character`（`src/lib/workshop/types.ts`）。 */
export const character = sqliteTable(
  "character",
  {
    id: cuid(),
    seriesId: text("seriesId")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ageGender: text("ageGender").notNull().default(""),
    appearance: text("appearance").notNull().default(""),
    costume: text("costume").notNull().default(""),
    personality: text("personality").notNull().default(""),
    temperament: text("temperament").notNull().default(""),
    styleTags: text("styleTags", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"character.styleTags">>(),
    skillSlug: text("skillSlug"),
    positivePrompt: text("positivePrompt").notNull().default(""),
    negativePrompt: text("negativePrompt").notNull().default(""),
    params: text("params", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"character.params">>(),
    portraitUrl: text("portraitUrl"),
    portraits: text("portraits", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"character.portraits">>(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("character_series_idx").on(t.seriesId),
    // 同一系列下角色名唯一（#3849）：promoteFromProduction 按 name 合并 /
    // 去重，同名两行会让合并只命中其一；服务端 create / 改名路径把撞名转成
    // 业务冲突（409），这里补上库级兜底。
    uniqueIndex("character_series_name_uniq").on(t.seriesId, t.name),
  ],
);

/** 集 ↔ 角色 关联（FR-SR-03：引用而非拷贝）。 */
export const episodeCharacter = sqliteTable(
  "episode_character",
  {
    id: cuid(),
    episodeId: text("episodeId")
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    characterId: text("characterId")
      .notNull()
      .references(() => character.id, { onDelete: "cascade" }),
    /** 该角色在本集中的定位 / 备注（如「男主」「反派」）。 */
    role: text("role").notNull().default(""),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("episode_character_episode_idx").on(t.episodeId),
    uniqueIndex("episode_character_uniq").on(t.episodeId, t.characterId),
  ],
);

/** 跨集资产的种类（ISSUE #5215）：风格锚 / 场景 / 镜头模板。词表与 router 的 zod 同源。 */
export const SERIES_ASSET_KINDS = ["style", "scene", "shot"] as const;

/**
 * 系列级可复用资产（ISSUE #5215 / FR-SR-03）：风格锚、场景、镜头模板从 JSON 列实体化，
 * 按系列归属、可被多集引用。`version` 在正文变更时递增，`refCount` 由集关联增删维护，
 * 两者都只是展示口径（变更提示 / 「被 N 集引用」），真值来自 `episode_asset` 关联行。
 */
export const seriesAsset = sqliteTable(
  "seriesAsset",
  {
    id: cuid(),
    seriesId: text("seriesId")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    /** 见 SERIES_ASSET_KINDS。 */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    /** 别名 / 变体名（同义引用，创作时用任一名字指到同一资产）。 */
    alias: text("alias"),
    /** 镜头模板引用（FR-SR-03）：`kind = "shot"` 时直接指向 `shot.id`（引用而非拷贝）。 */
    shotId: text("shotId").references(() => shot.id, { onDelete: "set null" }),
    /** 资产正文：风格锚配置 / 场景设定 / 镜头模板（外来 JSON，逐字段消费时校验）。 */
    data: text("data", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"seriesAsset.data">>(),
    version: integer("version").notNull().default(1),
    refCount: integer("refCount").notNull().default(0),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("series_asset_series_idx").on(t.seriesId),
    index("series_asset_shot_idx").on(t.shotId),
    uniqueIndex("series_asset_series_kind_name_uniq").on(t.seriesId, t.kind, t.name),
  ],
);

/** 集 ↔ 系列资产 引用（ISSUE #5215）：引用而非拷贝，删集只清关联不动资产。 */
export const episodeAsset = sqliteTable(
  "episode_asset",
  {
    id: cuid(),
    episodeId: text("episodeId")
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    assetId: text("assetId")
      .notNull()
      .references(() => seriesAsset.id, { onDelete: "cascade" }),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("episode_asset_episode_idx").on(t.episodeId),
    index("episode_asset_asset_idx").on(t.assetId),
    uniqueIndex("episode_asset_uniq").on(t.episodeId, t.assetId),
  ],
);

export const seriesRelations = relations(series, ({ many }) => ({
  seasons: many(season),
  assets: many(seriesAsset),
}));
export const seasonRelations = relations(season, ({ one, many }) => ({
  series: one(series, { fields: [season.seriesId], references: [series.id] }),
  episodes: many(episode),
}));
export const episodeRelations = relations(episode, ({ one, many }) => ({
  season: one(season, { fields: [episode.seasonId], references: [season.id] }),
  characters: many(episodeCharacter),
  assets: many(episodeAsset),
}));
export const characterRelations = relations(character, ({ many }) => ({
  episodeLinks: many(episodeCharacter),
}));
export const episodeCharacterRelations = relations(episodeCharacter, ({ one }) => ({
  episode: one(episode, {
    fields: [episodeCharacter.episodeId],
    references: [episode.id],
  }),
  character: one(character, {
    fields: [episodeCharacter.characterId],
    references: [character.id],
  }),
}));

export const seriesAssetRelations = relations(seriesAsset, ({ one, many }) => ({
  series: one(series, { fields: [seriesAsset.seriesId], references: [series.id] }),
  episodeLinks: many(episodeAsset),
}));
export const episodeAssetRelations = relations(episodeAsset, ({ one }) => ({
  episode: one(episode, { fields: [episodeAsset.episodeId], references: [episode.id] }),
  asset: one(seriesAsset, { fields: [episodeAsset.assetId], references: [seriesAsset.id] }),
}));

export type Series = InferSelectModel<typeof series>;
export type Season = InferSelectModel<typeof season>;
export type Episode = InferSelectModel<typeof episode>;
export type CharacterEntity = InferSelectModel<typeof character>;
export type EpisodeCharacter = InferSelectModel<typeof episodeCharacter>;
export type SeriesInsert = InferInsertModel<typeof series>;
export type SeasonInsert = InferInsertModel<typeof season>;
export type EpisodeInsert = InferInsertModel<typeof episode>;
export type CharacterEntityInsert = InferInsertModel<typeof character>;
export type EpisodeCharacterInsert = InferInsertModel<typeof episodeCharacter>;
export type SeriesAsset = InferSelectModel<typeof seriesAsset>;
export type EpisodeAsset = InferSelectModel<typeof episodeAsset>;
export type SeriesAssetInsert = InferInsertModel<typeof seriesAsset>;
export type EpisodeAssetInsert = InferInsertModel<typeof episodeAsset>;
export type SceneEntity = InferSelectModel<typeof scene>;
export type ShotEntity = InferSelectModel<typeof shot>;
export type SceneEntityInsert = InferInsertModel<typeof scene>;
export type ShotEntityInsert = InferInsertModel<typeof shot>;
