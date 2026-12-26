import type { JsonColumnType } from "./json-columns";

/**
 * 模型与内容目录八表（#6444 拆件）：LLM 配置 / 供应商 / 远端模型目录 / 技能，以及成片
 * 项目与镜头、审计日志。触到 `schema.ts` 的 400 行口径后「只拆不改」搬来，schema.ts
 * 末尾 `export * from` 原样再导出 —— 导入方与 drizzle-kit 的导出面均无损。
 */

import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";
import { cuid, dateNotNull, user } from "./schema-common";
import { shot } from "./schema-series";

export const llmConfig = sqliteTable("llmConfig", {
  id: text("id").primaryKey(), // "singleton"
  provider: text("provider").notNull().default("local"),
  baseUrl: text("baseUrl").notNull().default(OLLAMA_DEFAULT_BASE_URL),
  model: text("model").notNull().default(""),
  /** 本地 Ollama 候选模型名（JSON，纯名字字符串数组）：设置页可勾选多个，
   *  供工坊本地组切换使用。本地模型不持有 apiKey；远端独立模型见 remoteModel 表。 */
  extraModels: text("extraModels", { mode: "json" }).$type<
    JsonColumnType<"llmConfig.extraModels">
  >(),
  apiKey: text("apiKey"),
  temperature: real("temperature").notNull().default(0.7),
  temperatureByTask: text("temperatureByTask", { mode: "json" }).$type<
    JsonColumnType<"llmConfig.temperatureByTask">
  >(),
  maxTokens: integer("maxTokens").notNull().default(2048),
  updatedAt: dateNotNull("updatedAt")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});

/**
 * LLM 供应商表（#3501）：Base URL / API 格式 / API Key 挂在供应商上，
 * 模型只声明「我属于哪个供应商」+ 自己的窗口 / 能力等配置。
 *
 * 为什么独立成表而不是继续塞进 `llmConfig`：用户会配多个供应商
 * （OpenAI 兼容 / Anthropic / 自建网关），全局只有一份 apiKey 时换供应商
 * 就得重填密钥；且远端模型的密钥与全局密钥是两回事，混在一格会互相覆盖。
 */
export const llmProvider = sqliteTable(
  "llmProvider",
  {
    id: cuid(),
    /** 供应商名（展示用），唯一 */
    name: text("name").notNull(),
    /** 接口地址（不含动作路径段，路径由 apiFormat 决定） */
    baseUrl: text("baseUrl").notNull().default(""),
    /** 接口格式：chat-completions / anthropic-messages / responses（词表见
     *  `~/lib/llm/provider-types`；库里存字符串，读侧按白名单收窄） */
    apiFormat: text("apiFormat").notNull().default("chat-completions"),
    /** 供应商级密钥；密文(enc:v1:...)或历史明文。模型条目可另带自己的密钥。 */
    apiKey: text("apiKey"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("llmProvider_name_uniq").on(t.name)],
);

/**
 * 远端独立模型表（option C：与本地 Ollama 候选彻底分开存放）。
 * 设置页配置的「远端模型」落这里，不再与本地候选混在 llmConfig.extraModels。
 * 每个条目可带独立 baseUrl / apiKey —— apiKey 仅远端模型才有，本地模型没有。
 *
 * #3501 起每个模型可挂在 `providerId` 下（供应商提供 Base URL / 格式 / 密钥）；
 * `providerId` 为空的行是历史遗留（旧设置页整份清单保存写入的），
 * 首次读供应商列表时会被迁进「默认供应商」。
 */
export const remoteModel = sqliteTable(
  "remoteModel",
  {
    id: cuid(),
    /** 模型名，唯一（同名重复添加会被唯一索引拒绝；运行时与工坊按名字引用） */
    name: text("name").notNull(),
    /** 所属供应商；NULL = 历史遗留条目（尚未归入供应商） */
    providerId: text("providerId"),
    /** 独立接口地址；空 = 跟随所属供应商 / llmConfig.baseUrl */
    baseUrl: text("baseUrl"),
    /** 接口格式（#3517 起下移到模型级：同一供应商下文本 / 图片 / 视频模型
     *  可能各用一套协议）。空 = 跟随所属供应商（历史行），读侧按白名单收窄。 */
    apiFormat: text("apiFormat"),
    /** 独立密钥；仅远端模型持有。密文(enc:v1:...)或历史明文。 */
    apiKey: text("apiKey"),
    /** 用途：chat / image / video */
    kind: text("kind").notNull().default("chat"),
    /** 是否启用（停用的模型不下发给工坊下拉、不参与按名解析） */
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** 上下文窗口（token）；NULL = 未知 */
    contextWindow: integer("contextWindow"),
    /** 最大输出 token；NULL = 未知 */
    maxOutputTokens: integer("maxOutputTokens"),
    /** 输入类型（JSON 数组：text / image / video / pdf） */
    inputTypes: text("inputTypes", { mode: "json" }).$type<
      JsonColumnType<"remoteModel.inputTypes">
    >(),
    /** 输出类型（JSON 数组：text / image / video，#3577）；NULL = 未标注 */
    outputTypes: text("outputTypes", { mode: "json" }).$type<
      JsonColumnType<"remoteModel.outputTypes">
    >(),
    /** 模型能力（JSON 数组：structured-output / native-web-search / system-messages / temperature / top-p / max-tokens） */
    capabilities: text("capabilities", { mode: "json" }).$type<
      JsonColumnType<"remoteModel.capabilities">
    >(),
    /** 推理等级（JSON 数组；各家叫法不同，只做去重不做白名单） */
    reasoningLevels: text("reasoningLevels", { mode: "json" }).$type<
      JsonColumnType<"remoteModel.reasoningLevels">
    >(),
    /** 推理参数映射（JSON：{ param, values }，见 `~/lib/llm/provider-types`） */
    reasoningParamMapping: text("reasoningParamMapping", { mode: "json" }).$type<
      JsonColumnType<"remoteModel.reasoningParamMapping">
    >(),
    /** 「智能配置」：按模型名推断窗口 / 输出上限 / 输入类型（关掉 = 全部手填） */
    smartConfig: integer("smartConfig", { mode: "boolean" }).notNull().default(true),
    /** 工坊按模式的输入/输出适配器（JSON 数组字符串；RemoteModeAdapter[]）。
     *  配置后工坊按该模型在对应模式下的字段映射发起请求，替代统一猜测。
     *  #3622/#3659 起是模型级 envelope（RemoteModelAdaptersDoc）：含模型级
     *  端点路径 endpointPath（#3656 设置页下拉也落这一格）。 */
    workshopAdapters: text("workshopAdapters"),
    /** 额外请求体字段（#3626）：raw JSON 对象文本，透传进请求 body 且覆盖运行时默认
     *  组装（用途是把厂商特有的字段原样带上，如 `extra_body.response_format`）。
     *  文本 / 图像 / 视频三种 kind 都生效；空串 / NULL = 未配置、不发送。 */
    extraBody: text("extraBody"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("remoteModel_name_uniq").on(t.name),
    index("remoteModel_kind_idx").on(t.kind),
    index("remoteModel_provider_idx").on(t.providerId),
  ],
);

export const skill = sqliteTable(
  "skill",
  {
    id: cuid(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description").notNull(),
    icon: text("icon").notNull().default("✨"),
    category: text("category").notNull().default("style"),
    promptTemplate: text("promptTemplate").notNull(),
    negativePrompt: text("negativePrompt"),
    defaultParams: text("defaultParams", { mode: "json" }).$type<
      JsonColumnType<"skill.defaultParams">
    >(),
    recommendedModel: text("recommendedModel"),
    tags: text("tags").default("[]"),
    coverUrl: text("coverUrl"),
    isBuiltIn: integer("isBuiltIn", { mode: "boolean" }).notNull().default(false),
    sortOrder: integer("sortOrder").notNull().default(0),
    isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("skill_cat_idx").on(t.category),
    index("skill_active_idx").on(t.isActive),
    index("skill_builtin_idx").on(t.isBuiltIn),
  ],
);

export const filmProject = sqliteTable(
  "filmProject",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 关联的统一项目 id（proj_*）。Phase 5：成片挂到统一项目下，
     *  可从该项目的 `production.shots` 直接建片（而非自建剧本再平行分镜）。 */
    projectId: text("projectId"),
    title: text("title").notNull(),
    script: text("script").notNull(),
    type: text("type").notNull().default("short_video"),
    styleSlug: text("styleSlug"),
    size: text("size").notNull().default("1280x720"),
    fps: integer("fps").notNull().default(16),
    framesPerShot: integer("framesPerShot").notNull().default(49),
    subtitleOn: integer("subtitleOn", { mode: "boolean" }).notNull().default(true),
    /** 词级字幕开关（ISSUE #5277）：打开后 SRT 按词打点，缺省仍用整句口径。 */
    wordSubtitleOn: integer("wordSubtitleOn", { mode: "boolean" }).notNull().default(false),
    /** 项目级口型工作流（工作流库 id）：有对白镜头的口型通道优先用它，缺省回落全局配置。 */
    lipSyncWorkflowId: text("lipSyncWorkflowId"),
    /** 独立字幕轨（校对后的条目与样式预设；NULL 表示按台词与配音词轴现场生成）。 */
    subtitleTrack: text("subtitleTrack", { mode: "json" }).$type<
      JsonColumnType<"filmProject.subtitleTrack">
    >(),
    /** 最近一次字幕烧录失败原因（非空 =「字幕未烧录」，交付自检判失败）。 */
    subtitleBurnError: text("subtitleBurnError"),
    bgmName: text("bgmName"),
    /** BGM 音量倍率（0..2）、淡入 / 淡出秒数与循环开关（自主成片 / 曲库配乐共用）。 */
    bgmVolume: real("bgmVolume").notNull().default(0.35),
    bgmFadeIn: real("bgmFadeIn").notNull().default(0),
    bgmFadeOut: real("bgmFadeOut").notNull().default(0),
    bgmLoop: integer("bgmLoop", { mode: "boolean" }).notNull().default(true),
    status: text("status").notNull().default("PARSING"),
    progress: integer("progress").notNull().default(0),
    finalVideo: text("finalVideo"),
    logs: text("logs", { mode: "json" }).$type<JsonColumnType<"filmProject.logs">>(),
    error: text("error"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("film_user_created_idx").on(t.userId, t.createdAt),
    index("film_project_idx").on(t.projectId),
  ],
);

export const filmShot = sqliteTable(
  "filmShot",
  {
    id: cuid(),
    filmId: text("filmId")
      .notNull()
      .references(() => filmProject.id, { onDelete: "cascade" }),
    /** 关联的统一镜头 id（`shot.id`）。Phase 5：成片逐镜生成结果按它回写统一项目
     *  对应 Shot 的视频态（clipUrl / clipStatus）。自由建片时为 null。 */
    shotId: text("shotId").references(() => shot.id, { onDelete: "set null" }),
    order: integer("order").notNull(),
    heading: text("heading"),
    prompt: text("prompt").notNull(),
    negative: text("negative"),
    params: text("params", { mode: "json" }).$type<JsonColumnType<"filmShot.params">>(),
    taskId: text("taskId"),
    status: text("status").notNull().default("IDLE"),
    progress: integer("progress").notNull().default(0),
    videoPath: text("videoPath"),
    duration: real("duration"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("film_shot_film_order_idx").on(t.filmId, t.order)],
);

export const auditLog = sqliteTable(
  "auditLog",
  {
    id: cuid(),
    event: text("event").notNull(),
    userId: text("userId"),
    ip: text("ip"),
    meta: text("meta"),
    /** FR-TM-04：结构化操作留痕（旧行这些列可为空，读侧按缺省回落）。 */
    actorType: text("actorType"),
    actorId: text("actorId"),
    runId: text("runId"),
    action: text("action"),
    objectType: text("objectType"),
    objectId: text("objectId"),
    projectId: text("projectId"),
    before: text("before"),
    after: text("after"),
    outcome: text("outcome"),
    changeRequestId: text("changeRequestId"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("audit_event_idx").on(t.event),
    index("audit_user_idx").on(t.userId),
    index("audit_created_idx").on(t.createdAt),
    index("audit_project_idx").on(t.projectId),
    index("audit_object_idx").on(t.objectType, t.objectId),
    index("audit_actor_idx").on(t.actorType, t.actorId),
  ],
);
