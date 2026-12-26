import type { JsonColumnType } from "./json-columns";

/** `schema.ts` — Drizzle SQLite schema（表定义与行类型）。表名严格对齐现有 `db.sqlite`，保证
 * `drizzle-kit push` 以 ALTER 方式同步、**不破坏已有数据**。列形态（改了就是改库文件格式）：
 * `DateTime` 一律 ISO 文本 TEXT + `dateNotNull`/`dateNull`（不用默认 integer timestamp，已有行是
 * ISO 文本）；`Boolean` 用 `integer(...,{mode:"boolean"})`，`Json` 用 `text(...,{mode:"json"})`，
 * id 默认 cuid2（Project 复用客户端 `proj_*`）。@module server/db/schema */
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";
import { cuid, dateNotNull, dateNull, user } from "./schema-common";
import type { InferSelectModel, InferInsertModel } from "drizzle-orm";
/* 拆件后的表定义在 `schema-llm` / `schema-workshop`：**再导出**给消费方（`export *` 在文末），
 * 而本文件的关系与行类型要按名字引用它们，所以这里还要显式 import 一次 —— `export *`
 * 只转出、不入作用域。 */
import { filmProject, filmShot } from "./schema-llm";
import type { auditLog, llmConfig, llmProvider, remoteModel, skill } from "./schema-llm";
import type { asset, production, workshopDraft, workshopSession } from "./schema-workshop";
import { shot } from "./schema-series";

// ── 自定义 DateTime 列（库文件里存 ISO 字符串）──────────────────
// `dateNotNull` / `dateNull` / `cuid` 都在 schema-common.ts（schema.ts 与
// schema-series.ts 共用的叶子模块；拆分件先于本模块体求值，构造器必须放在
// 零依赖处）。dateNull 也住叶子：拆分件（schema-generation-control）同样在
// 求值期就要调用它。

// ── Better Auth 表（表名单数，对齐 better-auth 的默认命名）─────────
// `user` 表本体在 schema-common.ts（零依赖叶子）；本文件其余表与 schema-series.ts
// 都经 FK 惰性回调引用它。这里原样再导出，`~/server/db/schema` 的导入面不变。
export { user };
export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: dateNotNull("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: dateNotNull("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: dateNotNull("updatedAt")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId").notNull(),
    providerId: text("providerId").notNull(),
    issuer: text("issuer"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    idToken: text("idToken"),
    accessTokenExpiresAt: dateNull("accessTokenExpiresAt"),
    refreshTokenExpiresAt: dateNull("refreshTokenExpiresAt"),
    scope: text("scope"),
    password: text("password"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // 同一用户在同一外部身份（provider + account）至多一行（#3937，对齐
    // better-auth 的 account 语义）；存量重复由 db-unique-sweep 清洗。
    uniqueIndex("account_provider_account_user_uniq").on(t.providerId, t.accountId, t.userId),
  ],
);

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: dateNotNull("expiresAt").notNull(),
  createdAt: dateNotNull("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: dateNotNull("updatedAt")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});

// ── 业务表 ───────────────────────────────────────────────────────
export const post = sqliteTable(
  "post",
  {
    id: cuid(),
    name: text("name").notNull(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
    createdById: text("createdById")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("post_name_idx").on(t.name)],
);

export const project = sqliteTable(
  "project",
  {
    id: text("id").primaryKey(), // 复用客户端 proj_* id
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nodes: text("nodes", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"project.nodes">>(),
    edges: text("edges", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"project.edges">>(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("project_user_updated_idx").on(t.userId, t.updatedAt)],
);

export const model = sqliteTable(
  "model",
  {
    id: cuid(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    fileName: text("fileName").notNull(),
    folder: text("folder"),
    subfolder: text("subfolder"),
    baseModel: text("baseModel"),
    coverUrl: text("coverUrl"),
    description: text("description"),
    category: text("category"),
    isAvailable: integer("isAvailable", { mode: "boolean" }).notNull().default(false),
    source: text("source").notNull().default("LOCAL"),
    scannedAt: dateNull("scannedAt"), // 最近一次同步命中该行（#5817 详情侧栏）
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("model_file_folder_uniq").on(t.fileName, t.folder),
    index("model_type_idx").on(t.type),
    index("model_folder_idx").on(t.folder),
    index("model_avail_idx").on(t.isAvailable),
  ],
);

export const userModelConfig = sqliteTable(
  "userModelConfig",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    folder: text("folder").notNull(),
    label: text("label"),
    type: text("type").notNull(),
    types: text("types").notNull().default("[]"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    isCustom: integer("isCustom", { mode: "boolean" }).notNull().default(false),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("umc_user_folder_uniq").on(t.userId, t.folder),
    index("umc_user_idx").on(t.userId),
  ],
);

export const favorite = sqliteTable(
  "favorite",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    modelId: text("modelId")
      .notNull()
      .references(() => model.id, { onDelete: "cascade" }),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("fav_user_model_uniq").on(t.userId, t.modelId)],
);

export const task = sqliteTable(
  "task",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    prompt: text("prompt").notNull(),
    negativePrompt: text("negativePrompt"),
    params: text("params", { mode: "json" }).notNull().$type<JsonColumnType<"task.params">>(),
    workflowName: text("workflowName").notNull(),
    workflowSnapshot: text("workflowSnapshot", { mode: "json" }).$type<
      JsonColumnType<"task.workflowSnapshot">
    >(),
    projectId: text("projectId"),
    /**
     * 工坊镜头号：这条任务为「哪一镜」跑的；只有按镜生成（工坊镜头生图）才有值，其余 NULL。
     * 旧行**不回填**且不能回填：提交时 `params` 没记镜头，按时间/名称猜归属会写错，代价是健康度条
     * 长期报假数。因此读侧口径是「NULL = 归属未知」，**不等于**「这一镜没出过图」。
     */
    shotId: text("shotId").references(() => shot.id, { onDelete: "set null" }),
    referenceImages: text("referenceImages", { mode: "json" }).$type<
      JsonColumnType<"task.referenceImages">
    >(),
    /** 来源任务（#2483 · FR-QA-09）：重绘 / 放大等「带修改的重跑」指回原任务。
     *  只作追溯展示（产物面板「来源任务」），不参与执行；常规提交为 NULL。 */
    parentId: text("parentId"),
    status: text("status").notNull().default("QUEUED"),
    /**
     * 队列顺序：领取按它升序，列表按它降序；同值仍以 createdAt / id 决胜。
     * 新行默认 0 保持原有先入先出语义；「提前执行」写入比队首更小的值，
     * 不改 createdAt —— 提交时刻是历史事实，调整队列不该篡改它。
     */
    sortOrder: integer("sortOrder").notNull().default(0),
    /** FR-TM-07 任务优先级：越大越先领；默认 0 保持原有 FIFO（sortOrder）语义。 */
    priority: integer("priority").notNull().default(0),
    promptId: text("promptId"),
    progress: integer("progress").notNull().default(0),
    resultImages: text("resultImages", { mode: "json" }).$type<
      JsonColumnType<"task.resultImages">
    >(),
    logs: text("logs", { mode: "json" }).$type<JsonColumnType<"task.logs">>(),
    /** comfy-cli 的**完整原始输出**（不截断，P3 §5 ADR §14 D1 的 4-B2）：面板为防刷屏截断，
     *  「查看完整输出」要的是完整 JSON 与整段 traceback —— 此前只活在执行进程内存
     *  （`runnerState.rawCli`），host 执行的任务点进去永远为空。收口时整包落一次（成功/失败都写，
     *  只带归属守卫、不带终态守卫，尾随输出不该被挡）；行数上限由 `RAW_CLI_MAX_LINES` 兜着。 */
    rawCli: text("rawCli", { mode: "json" }).$type<JsonColumnType<"task.rawCli">>(),
    error: text("error"),
    validationErrors: text("validationErrors"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    finishedAt: dateNull("finishedAt"),
    /** 执行归属（P3 §5 ADR §6 的 inline/host 互斥列）：'inline' | 'host'，
     *  NULL 归 inline（历史行与未带归属的建行）。写入时机在提交侧（tRPC generate
     *  按 COMFY_EXECUTOR 写值），领取侧见 `repository-task-impl.ts` 的
     *  `claimNextQueued`。 */
    claimedBy: text("claimedBy"),
    /** 被领走的时刻（P3 §5 ADR §14 D1 的 4-B2：状态栏「已运行 mm:ss」的时间基准）。此前只在
     *  执行进程内存（`runnerState.startedAt`），host 执行时读不到，耗时那格永远为空 —— 而那正是
     *  用户最想要的数。写入点：`claimNextQueued`（与 `claimedBy` 同一语句，4-B3 收敛后 `markRunning`
     *  那处不再需要）。历史行不回填：NULL = 没记下开始时刻，前端不显示耗时；拿 `createdAt` 冒充会把排队算进去。 */
    claimedAt: dateNull("claimedAt"),
    /** 提交时刻的执行载荷（RAW 原件，P3 §5 ADR §13-3B1 决定 1）：host 领到行后
     *  由它重建 Job，不经 `workflowName` 回查模板——模板被改/删也不影响在队任务
     *  执行「点运行时那一刻」的图。inline 路径不读它（仍走现查的同一份入参），
     *  但同样写入，保证两种模式下行形态一致、可事后复现。 */
    execPayload: text("execPayload", { mode: "json" }).$type<JsonColumnType<"task.execPayload">>(),
    /** 当前执行节点的进度快照（P3 §5 ADR §13-3C 决定 D1）：
     *  `{ id, label?, value, max }`，由 executor-ws 的 progress 帧写入。
     *  SSE 改纯 DB 轮询后（D3），画布「当前节点 + 步数」展示在 inline/host
     *  两模式下走同一契约；无节点信息的进度帧不覆写本列（保留上一个）。 */
    progressNode: text("progressNode", { mode: "json" }).$type<
      JsonColumnType<"task.progressNode">
    >(),
  },
  (t) => [
    index("task_user_created_idx").on(t.userId, t.createdAt),
    // 归属查询（某项目的哪几镜出过图）走这条复合索引；它的**最左前缀**同时覆盖
    // 原来只按 projectId 过滤的查询，故不再单列一条 task_project_idx
    // （与上方 (status, finishedAt) 的处理同一口径）。
    index("task_project_shot_idx").on(t.projectId, t.shotId),
    // 状态过滤（task.list / reaper 扫陈旧 QUEUED·RUNNING）与按 finishedAt 收敛：
    // 复合 (status, finishedAt) 的最左前缀也覆盖纯 status 过滤。better-sqlite3
    // 同步执行，缺索引时这些过滤退化成全表扫并卡住整个 server 事件循环。
    index("task_status_finished_idx").on(t.status, t.finishedAt),
    // promptId → task 反查（执行器对账 / history 回捞），此前无索引。
    index("task_prompt_id_idx").on(t.promptId),
    index("task_claimed_by_idx").on(t.status, t.claimedBy),
    // 队列领取读路径（claimNextQueued / peekNextQueued / listQueuedIds 按
    // status=QUEUED + claimedBy 归属过滤，ORDER BY sortOrder, createdAt, id）。
    // 只新增、不替换上面那条旧索引：替换会让 drizzle-kit 产出 DROP INDEX，
    // 被启动链路判成「要人决定丢不丢得起」而拒绝自动同步。
    index("task_claim_order_idx").on(t.status, t.claimedBy, t.sortOrder, t.createdAt),
    // FR-TM-07 优先级领取路径：priority DESC 优先，其余队列序不变；只新增索引，
    // 不替换旧索引（避免 drizzle-kit 生成 DROP INDEX 被启动自检按危险变更拦下）。
    index("task_priority_order_idx").on(
      t.status,
      t.claimedBy,
      t.priority,
      t.sortOrder,
      t.createdAt,
    ),
    // ⚠️ 刻意**没有** (projectId, shotId) 的活动任务唯一索引（#3849）：同一镜头
    // 同时至多一条 QUEUED/RUNNING 任务（重复扣款形态）的库级闸做不了 ——
    // drizzle-kit 0.31 的 SQLite diff 对部分索引（WHERE）与表达式索引都会
    // 永远 DROP+CREATE、两次 push 不收敛（#3849 实测，普通列索引无此问题），
    // 建了会让 `pnpm db:push` 永久红。该约束由应用层承：单发生成的
    // KeyedAsyncMutex 锁内查重（generate.ts）+ 整季批量入队的占用集合与互斥
    // （series-generation.ts），口径见规范 §8.9 ②。
  ],
);

export const taskImage = sqliteTable(
  "taskImage",
  {
    id: cuid(),
    taskId: text("taskId")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    localPath: text("localPath").notNull(),
    mediaType: text("mediaType").notNull().default("image"),
    seed: text("seed"),
    width: integer("width"),
    height: integer("height"),
    isCover: integer("isCover", { mode: "boolean" }).notNull().default(false),
    sortIndex: integer("sortIndex").notNull().default(0),
    /** 人工评分 0~5（#2480，人判「这张好 / 这张废」的落点）；null = 还没评过。 */
    humanRating: integer("humanRating"),
    /** 人工收藏（#2480）：「优秀样本进 few-shot」沉淀机制的输入（与模型库的
     *  `favorite` 表无关——那张表挂 user↔model，这张列挂产物本身）。 */
    isFavorite: integer("isFavorite", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    // 每次 task.list / history 带 includeImages 都按 taskId IN(...) 回表；
    // 产物行随任务增长，此前无索引 → 近全表扫。
    index("taskimage_task_idx").on(t.taskId),
  ],
);

/**
 * 任务执行日志的**增量行存**（#4605）：一行一条日志，替代「整包防抖重写 task.logs 列」。
 *
 * 为什么单独立表而不是继续用 `task.logs` JSON 列：长任务高频日志期，旧形态每 200ms 把
 * 最多 5000 行的 JSON 列整列重写一次（单列 MB 级），同时 SSE 每 3s/连接整列读回 ——
 * 单连接 SQLite 上持续制造写放大与序列化开销，加剧与进度写、reaper 写的 SQLITE_BUSY
 * 竞争。改为按 `(taskId, seq)` 追加后，写入是每次防抖窗口一小批 INSERT，SSE 读是
 * 「游标之后的尾段」，两者都不再随日志总量增长。
 *
 * `seq` 是**每任务单调递增**的行号，由写入侧（`runner-state.log()`）分配；行删除
 * （重跑清场、裁剪旧行）后新行的 seq 继续增大，SSE 游标按 seq 比大小因此不需要回退。
 * 行形状与 `LogEntry`（`t`/`level`/`msg`/`src`）一致，读侧原样组帧。
 *
 * `task.logs` 列**保留**：它仍是收口时整包落一次的「完整记录」（历史行也在这里），
 * SSE 回放对没有增量行的旧任务回落读它。
 */
export const taskLog = sqliteTable(
  "taskLog",
  {
    taskId: text("taskId")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    t: integer("t").notNull(),
    level: text("level").notNull(),
    msg: text("msg").notNull(),
    src: text("src"),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.seq] }),
    // SSE 增量读按 (taskId, seq > 游标) 扫尾段；复合主键已覆盖该前缀，这里不再单列索引。
  ],
);

// ── 关系（仅 include 用到：task.images / filmProject.shots）────────
export const taskRelations = relations(task, ({ many }) => ({
  images: many(taskImage),
}));
export const taskImageRelations = relations(taskImage, ({ one }) => ({
  task: one(task, { fields: [taskImage.taskId], references: [task.id] }),
}));
export const filmProjectRelations = relations(filmProject, ({ many }) => ({
  shots: many(filmShot),
}));
export const filmShotRelations = relations(filmShot, ({ one }) => ({
  film: one(filmProject, {
    fields: [filmShot.filmId],
    references: [filmProject.id],
  }),
}));

// ── 行类型推断（从表定义推出 select / insert 形状）──────────────
export type User = InferSelectModel<typeof user>;
export type Session = InferSelectModel<typeof session>;
export type Account = InferSelectModel<typeof account>;
export type Verification = InferSelectModel<typeof verification>;
export type Post = InferSelectModel<typeof post>;
export type Project = InferSelectModel<typeof project>;
export type Model = InferSelectModel<typeof model>;
export type UserModelConfig = InferSelectModel<typeof userModelConfig>;
export type Favorite = InferSelectModel<typeof favorite>;
export type Task = InferSelectModel<typeof task>;
export type TaskImage = InferSelectModel<typeof taskImage>;
export type LlmConfig = InferSelectModel<typeof llmConfig>;
export type LlmProvider = InferSelectModel<typeof llmProvider>;
export type LlmProviderInsert = InferInsertModel<typeof llmProvider>;
export type RemoteModel = InferSelectModel<typeof remoteModel>;
export type RemoteModelInsert = InferInsertModel<typeof remoteModel>;
export type Skill = InferSelectModel<typeof skill>;
export type FilmProject = InferSelectModel<typeof filmProject>;
export type FilmShot = InferSelectModel<typeof filmShot>;
export type AuditLog = InferSelectModel<typeof auditLog>;
export type WorkshopSession = InferSelectModel<typeof workshopSession>;
export type Production = InferSelectModel<typeof production>;
export type Asset = InferSelectModel<typeof asset>;
export type WorkshopSessionInsert = InferInsertModel<typeof workshopSession>;

export type WorkshopDraft = InferSelectModel<typeof workshopDraft>;
export type WorkshopDraftInsert = InferInsertModel<typeof workshopDraft>;

export type UserInsert = InferInsertModel<typeof user>;
export type TaskInsert = InferInsertModel<typeof task>;
export type ProjectInsert = InferInsertModel<typeof project>;
export type SkillInsert = InferInsertModel<typeof skill>;
export type FilmProjectInsert = InferInsertModel<typeof filmProject>;

// ── FR-SR（#2477）：系列 / 季 / 集 / 角色库五表在本文件触到 900 行文件行数
// 硬闸（规范 §12.6）后拆到 schema-series.ts，这里原样再导出，故
// `~/server/db/schema` 的既有导入方与 drizzle-kit push 的导出面均无损。
export * from "./schema-series";

// ── 角色库（ISSUE #5009）：跨项目二次元角色档案池，拆出独立文件同理（900 行文件行数硬闸）──
export * from "./schema-character";

// ── 生图暂停控制（ISSUE #5055）：单行表，拆出独立文件同理（900 行文件行数硬闸）──
export * from "./schema-generation-control";

// ── 工作流库四表(#6355) / 代码成片两表(P4-B)：拆件后原样再导出，`~/server/db/schema` 导入面与 drizzle-kit 导出面均无损。──
export * from "./schema-workflow";
export * from "./schema-llm";
export * from "./schema-workshop";
export * from "./schema-codefilm";
export * from "./schema-team";
export * from "./schema-render-farm";

// ── JSON 列读侧 schema 登记表出口：lib 侧数据层只允许经 schema 引用数据层成员。──
export {
  JSON_COLUMN_SCHEMAS,
  parseJsonColumn,
  parseNullableJsonColumn,
  parseOptionalJsonColumn,
  serializeJsonColumn,
} from "./json-columns";
