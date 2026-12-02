/** `schema.ts` — Drizzle SQLite schema（表定义与行类型）。表名严格对齐现有 `db.sqlite`，保证
 * `drizzle-kit push` 以 ALTER 方式同步、**不破坏已有数据**。列形态（改了就是改库文件格式）：
 * `DateTime` 一律 ISO 文本 TEXT + `dateNotNull`/`dateNull`（不用默认 integer timestamp，已有行是
 * ISO 文本）；`Boolean` 用 `integer(...,{mode:"boolean"})`，`Json` 用 `text(...,{mode:"json"})`，
 * id 默认 cuid2（Project 复用客户端 `proj_*`）。@module server/db/schema */
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { cuid, dateNotNull, dateNull, user } from "./schema-common";
import type { InferSelectModel, InferInsertModel } from "drizzle-orm";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";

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
    nodes: text("nodes", { mode: "json" }).notNull().default("[]"),
    edges: text("edges", { mode: "json" }).notNull().default("[]"),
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
    params: text("params", { mode: "json" }).notNull(),
    workflowName: text("workflowName").notNull(),
    workflowSnapshot: text("workflowSnapshot", { mode: "json" }),
    projectId: text("projectId"),
    /**
     * 工坊镜头号：这条任务为「哪一镜」跑的；只有按镜生成（工坊镜头生图）才有值，其余 NULL。
     * 旧行**不回填**且不能回填：提交时 `params` 没记镜头，按时间/名称猜归属会写错，代价是健康度条
     * 长期报假数。因此读侧口径是「NULL = 归属未知」，**不等于**「这一镜没出过图」。
     */
    shotId: text("shotId"),
    referenceImages: text("referenceImages", { mode: "json" }),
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
    promptId: text("promptId"),
    progress: integer("progress").notNull().default(0),
    resultImages: text("resultImages", { mode: "json" }),
    logs: text("logs", { mode: "json" }),
    /** comfy-cli 的**完整原始输出**（不截断，P3 §5 ADR §14 D1 的 4-B2）：面板为防刷屏截断，
     *  「查看完整输出」要的是完整 JSON 与整段 traceback —— 此前只活在执行进程内存
     *  （`runnerState.rawCli`），host 执行的任务点进去永远为空。收口时整包落一次（成功/失败都写，
     *  只带归属守卫、不带终态守卫，尾随输出不该被挡）；行数上限由 `RAW_CLI_MAX_LINES` 兜着。 */
    rawCli: text("rawCli", { mode: "json" }),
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
    execPayload: text("execPayload", { mode: "json" }),
    /** 当前执行节点的进度快照（P3 §5 ADR §13-3C 决定 D1）：
     *  `{ id, label?, value, max }`，由 executor-ws 的 progress 帧写入。
     *  SSE 改纯 DB 轮询后（D3），画布「当前节点 + 步数」展示在 inline/host
     *  两模式下走同一契约；无节点信息的进度帧不覆写本列（保留上一个）。 */
    progressNode: text("progressNode", { mode: "json" }),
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

export const workflowTemplate = sqliteTable(
  "workflowTemplate",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    taskType: text("taskType").notNull().default("TXT2IMG"),
    modes: text("modes").notNull().default("[]"),
    defaultMode: text("defaultMode"),
    origin: text("origin").notNull().default("cloud"),
    /* 是否启用（#5676）：停用的工作流不进 workflow.list（选用界面的统一出口），
     * 也拒绝按 id 直接执行；工作流库管理页用 includeDisabled 仍可见可恢复。
     * 默认 true —— 存量行 migrate 后自动启用，不影响已有配置。 */
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    paramMap: text("paramMap", { mode: "json" }),
    workflowIO: text("workflowIO", { mode: "json" }),
    rawJson: text("rawJson", { mode: "json" }),
    /* 列表行的「RAW 原件有内容」物化列（#4557）：workflow.list 不再把 rawJson
     * 大列整批拉进列表（单行可达数 MB），hasRaw 由仓储在写入 rawJson 时物化
     * （与 hasRawContent 同一口径：rawJson.nodes 是非空数组）。存量行为 NULL，
     * 列表查询按用户惰性回填一次。 */
    hasRaw: integer("hasRaw", { mode: "boolean" }),
    positions: text("positions", { mode: "json" }),
    sourcePath: text("sourcePath"),
    sourceChecksum: text("sourceChecksum"),
    sourceMtime: integer("sourceMtime"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("wt_user_idx").on(t.userId),
    // workflow.list 的 listForUser：按 userId 过滤 + createdAt desc 排序。仅有
    // userId 单列索引时仍需整段临时 B-tree 排序；复合索引让有序扫描走索引。
    index("wt_user_created_idx").on(t.userId, t.createdAt),
    // ⚠️ 刻意**没有** (userId, name) 的在线行部分唯一索引（#5338）：在线 = 数据库
    // 稳定版、同名唯一，本地行不受名字约束（同名双轨）——但这个约束的库级闸
    // 做不了，与上面 task 表那条同一条先例：drizzle-kit 0.31 的 SQLite push 用
    // pragma_index_list/info 收集索引，**读不到 WHERE 子句**，partial index 在
    // 它眼里永远是无条件索引 ⇒ 每次 push 都 DROP+CREATE、两次不收敛（实测，
    // 建了会让 pnpm db:push 永久红）。该索引由 db-unique-sweep.mjs 的
    // ensureWorkflowTemplateNameUniqIndex 在 push / migrate / 启动自动同步成功
    // 之后幂等创建（IF NOT EXISTS + 旧全量形态替换）；双击重复导入的防重改由
    // 内容校验和幂等承接（workflow-mutations 本地导入分支）。
  ],
);

export const workflowModelTag = sqliteTable(
  "workflowModelTag",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("wmt_user_name_uniq").on(t.userId, t.name),
    index("wmt_user_idx").on(t.userId),
  ],
);

// 显式多对多连接表（不用 ORM 隐式 m2m：关联行能直接被查询/批量取用）
export const workflowModelTagToWorkflowTemplate = sqliteTable(
  "workflowModelTag_workflowTemplate",
  {
    workflowModelTag: text("workflowModelTag")
      .notNull()
      .references(() => workflowModelTag.id, { onDelete: "cascade" }),
    workflowTemplate: text("workflowTemplate")
      .notNull()
      .references(() => workflowTemplate.id, { onDelete: "cascade" }),
  },
  (t) => [
    index("wmtt_wt_idx").on(t.workflowTemplate),
    /* 反向索引：按标签找它绑定的模板（`templateHasTagIdsWhere` 的 IN 查询），
     * 没有这侧索引时连接表全扫。 */
    index("wmtt_tag_idx").on(t.workflowModelTag),
    // 同一对 (标签, 模板) 只许一行（#3849）：setModelTags 的「删了再插」在并发
    // 交错时曾落下重复关联行、计数虚高（#3835/#3870 的现场），此前只靠
    // immediate 事务把交错串行化 —— 这里补上库级兜底。
    uniqueIndex("wmtt_tag_wt_uniq").on(t.workflowModelTag, t.workflowTemplate),
  ],
);

export const llmConfig = sqliteTable("llmConfig", {
  id: text("id").primaryKey(), // "singleton"
  provider: text("provider").notNull().default("local"),
  baseUrl: text("baseUrl").notNull().default(OLLAMA_DEFAULT_BASE_URL),
  model: text("model").notNull().default(""),
  /** 本地 Ollama 候选模型名（JSON，纯名字字符串数组）：设置页可勾选多个，
   *  供工坊本地组切换使用。本地模型不持有 apiKey；远端独立模型见 remoteModel 表。 */
  extraModels: text("extraModels", { mode: "json" }),
  apiKey: text("apiKey"),
  temperature: real("temperature").notNull().default(0.7),
  temperatureByTask: text("temperatureByTask", { mode: "json" }),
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
    inputTypes: text("inputTypes", { mode: "json" }),
    /** 输出类型（JSON 数组：text / image / video，#3577）；NULL = 未标注 */
    outputTypes: text("outputTypes", { mode: "json" }),
    /** 模型能力（JSON 数组：structured-output / native-web-search / system-messages） */
    capabilities: text("capabilities", { mode: "json" }),
    /** 推理等级（JSON 数组；各家叫法不同，只做去重不做白名单） */
    reasoningLevels: text("reasoningLevels", { mode: "json" }),
    /** 推理参数映射（JSON：{ param, values }，见 `~/lib/llm/provider-types`） */
    reasoningParamMapping: text("reasoningParamMapping", { mode: "json" }),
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
    defaultParams: text("defaultParams", { mode: "json" }),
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
    bgmName: text("bgmName"),
    status: text("status").notNull().default("PARSING"),
    progress: integer("progress").notNull().default(0),
    finalVideo: text("finalVideo"),
    logs: text("logs", { mode: "json" }),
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
    /** 关联的统一镜头 id（production.shots[].id）。Phase 5：成片逐镜生成结果按它
     *  回写统一项目对应 Shot 的视频态（clipUrl / clipStatus）。自由建片时为 null。 */
    shotId: text("shotId"),
    order: integer("order").notNull(),
    heading: text("heading"),
    prompt: text("prompt").notNull(),
    negative: text("negative"),
    params: text("params", { mode: "json" }),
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
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("audit_event_idx").on(t.event),
    index("audit_user_idx").on(t.userId),
    index("audit_created_idx").on(t.createdAt),
  ],
);

// ── 工坊 MCP 会话（AI 驱动的流水线状态，服务端持久化，与界面共享同一项目）──
// userId 允许为空：MCP 会话通常是系统（AI）所有，不绑定登录用户。
export const workshopSession = sqliteTable(
  "workshopSession",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("userId"),
    title: text("title").notNull().default("未命名工坊项目"),
    type: text("type").notNull().default("short_video"),
    tone: text("tone").notNull().default(""),
    logline: text("logline").notNull().default(""),
    idea: text("idea").notNull().default(""),
    scriptMarkdown: text("scriptMarkdown").notNull().default(""),
    scenes: text("scenes", { mode: "json" }).notNull().default("[]"),
    characters: text("characters", { mode: "json" }).notNull().default("[]"),
    shots: text("shots", { mode: "json" }).notNull().default("[]"),
    stage: text("stage").notNull().default("script"),
    /** 绑定的界面项目（#2482）：proj_* 即 production.id。非空 = 会话与界面共享
     *  同一份真值（权威读在 production，会话内容列退化为写时镜像）；
     *  NULL = 桥之前的遗留会话，首次写时桥接（写时建/绑项目）。 */
    projectId: text("projectId"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("workshop_session_user_idx").on(t.userId),
    index("workshop_session_updated_idx").on(t.updatedAt),
  ],
);

// ── 工坊前端项目草稿的服务端镜像（防丢持久化）──────────────────
// 工坊界面编辑的剧本/角色/分镜/镜头草稿默认只落在浏览器 localStorage，
// 清缓存 / 隐私模式 / webview 存储重置即丢。此表把每个前端项目
// （id 即前端生成的 wsp_* 项目 id）按行落库到本地 db.sqlite，
// 启动时由 drizzle-kit push 自动建表（与 workshopSession 并列，互不污染）。
export const workshopDraft = sqliteTable(
  "workshopDraft",
  {
    id: text("id").primaryKey(), // = 前端项目 id（wsp_*），应用启动后稳定不变
    userId: text("userId"),
    title: text("title").notNull().default("未命名工坊项目"),
    type: text("type").notNull().default("short_video"),
    tone: text("tone").notNull().default(""),
    logline: text("logline").notNull().default(""),
    scriptMarkdown: text("scriptMarkdown").notNull().default(""),
    scenes: text("scenes", { mode: "json" }).notNull().default("[]"),
    characters: text("characters", { mode: "json" }).notNull().default("[]"),
    shots: text("shots", { mode: "json" }).notNull().default("[]"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("workshop_draft_user_updated_idx").on(t.userId, t.updatedAt)],
);

// ── 统一生产模型（Phase 3b：画布 / 工坊 / 成片共享的项目生产数据）──────────
// 项目为容器：镜头 / 场景 / 角色 / 进度作为**一份**共享生产数据挂在 proj_* 上，
// 工坊写入、画布读取并物化为节点，取代此前「工坊 shot 在 workshopDraft、画布节点
// 在 project.nodes」两份并行、互不同步的割裂。id = project.id（proj_*），一对一。
// 启动时由 drizzle-kit push 自动建表（纯新增表，不动既有表）。
export const production = sqliteTable(
  "production",
  {
    id: text("id").primaryKey(), // = project.id（proj_*）
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("未命名项目"),
    type: text("type").notNull().default("short_video"),
    tone: text("tone").notNull().default(""),
    logline: text("logline").notNull().default(""),
    scriptMarkdown: text("scriptMarkdown").notNull().default(""),
    scenes: text("scenes", { mode: "json" }).notNull().default("[]"),
    characters: text("characters", { mode: "json" }).notNull().default("[]"),
    shots: text("shots", { mode: "json" }).notNull().default("[]"),
    /** 完成状态（阶段游标 + rendered 等），两侧一致展示的唯一来源（Phase 3d）。 */
    progress: text("progress", { mode: "json" }).notNull().default("{}"),
    /** AI 自主执行 run 的协调状态（审批粒度 / 生命周期 / 每镜已处理 rev 快照，Phase 6）。
     *  由 run 控制端点单独写，不进工坊的 production 自动保存载荷（字段所有权）。 */
    run: text("run", { mode: "json" }).notNull().default("{}"),
    /** 整份剧本的 AI 评审判定 + 轮次历史（FR-QA-07 ② · #2477 的「剧本评审位」）。
     *  形状 `{ review, reviewHistory }`，归一在 `~/lib/production/review-types` 的
     *  `normalizeScriptReviewState`；写入口是 `server/agent/review.ts` 的 `reviewScript`
     *  （经 `patchContent` 的 `scriptReview`）。工坊自动保存不碰这列（字段所有权同 run）。 */
    scriptReview: text("scriptReview", { mode: "json" }).notNull().default("{}"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("production_user_updated_idx").on(t.userId, t.updatedAt)],
);

/**
 * 资产库（ISSUE #4868）：跨项目沉淀的图片 / 视频 / 音乐 / 文档资产。
 *
 * - `scope`：`public`（公共，所有项目可引用）| `project`（仅所属项目内）；
 *   `projectId` 只在 `scope = 'project'` 时有值。
 * - `category`：参考素材 / 场景 / 分镜 / 风格 / 角色 / 文档 / 音乐（展示名
 *   与键的映射唯一出处是 `asset-categories.ts`，这里只存键）。
 * - `localPath`：资产自己的产物地址（`/api/generated/assets/<id>/<文件名>`）。
 *   入库时把来源任务产物**复制**进资产目录（`asset-store.ts`），不与任务共享
 *   文件 —— 删除原任务不清空资产，资产删除也不影响原任务。
 * - `params`：入库那一刻的**完整生成参数快照**（提交参数 + 模型 / 种子 / 尺寸），
 *   与 `prompt` / `negativePrompt` / `workflowName` 一起构成「任何时候都能按
 *   原样重新生成」的充分输入。
 */
export const asset = sqliteTable(
  "asset",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mediaType: text("mediaType").notNull().default("image"),
    category: text("category").notNull().default("reference"),
    scope: text("scope").notNull().default("public"),
    projectId: text("projectId"),
    subdir: text("subdir"),
    localPath: text("localPath").notNull(),
    width: integer("width"),
    height: integer("height"),
    sourceTaskId: text("sourceTaskId"),
    prompt: text("prompt"),
    negativePrompt: text("negativePrompt"),
    params: text("params", { mode: "json" }),
    workflowName: text("workflowName"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("asset_user_created_idx").on(t.userId, t.createdAt),
    index("asset_scope_category_idx").on(t.scope, t.category),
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
export type WorkflowTemplate = InferSelectModel<typeof workflowTemplate>;
export type WorkflowModelTag = InferSelectModel<typeof workflowModelTag>;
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
export type WorkflowTemplateInsert = InferInsertModel<typeof workflowTemplate>;

// ── FR-SR（#2477）：系列 / 季 / 集 / 角色库五表在本文件触到 900 行文件行数
// 硬闸（规范 §12.6）后拆到 schema-series.ts，这里原样再导出，故
// `~/server/db/schema` 的既有导入方与 drizzle-kit push 的导出面均无损。
export * from "./schema-series";

// ── 角色库（ISSUE #5009）：跨项目二次元角色档案池，拆出独立文件同理（900 行文件行数硬闸）──
export * from "./schema-character";

// ── 生图暂停控制（ISSUE #5055）：单行表，拆出独立文件同理（900 行文件行数硬闸）──
export * from "./schema-generation-control";
