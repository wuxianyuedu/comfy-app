import type { JsonColumnType } from "./json-columns";

/**
 * 工作流库四表（#6355）：`workflowTemplate` / 版本快照 / 模型标签 / 标签连接表。
 * schema.ts 触到 900 行文件行数硬闸（规范 §12.6）后「只拆不改」搬来，schema.ts 末尾
 * `export * from "./schema-workflow"` 原样再导出 —— 导入方（`~/server/db/schema`）
 * 与 drizzle-kit 的导出面均无损，表名与列一字未动。
 */

import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import { cuid, dateNotNull, user } from "./schema-common";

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
    /** 模型提示词方言声明（tag / natural / video）；null = 按底模族与任务类型推断。 */
    promptDialect: text("promptDialect"),
    origin: text("origin").notNull().default("cloud"),
    /* 启用态（#5676）：停用行不进 workflow.list、拒绝执行；默认 true（存量自动启用）。 */
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    paramMap: text("paramMap", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplate.paramMap">
    >(),
    workflowIO: text("workflowIO", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplate.workflowIO">
    >(),
    /** 工作流说明（note）译文缓存：按原文 hash 存译文与模型元信息，随工作流共享。 */
    noteTranslations: text("noteTranslations", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplate.noteTranslations">
    >(),
    rawJson: text("rawJson", { mode: "json" }).$type<JsonColumnType<"workflowTemplate.rawJson">>(),
    /* 列表行的「RAW 原件有内容」物化列（#4557）：workflow.list 不再把 rawJson
     * 大列整批拉进列表（单行可达数 MB），hasRaw 由仓储在写入 rawJson 时物化
     * （与 hasRawContent 同一口径：rawJson.nodes 是非空数组）。存量行为 NULL，
     * 列表查询按用户惰性回填一次。 */
    hasRaw: integer("hasRaw", { mode: "boolean" }),
    positions: text("positions", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplate.positions">
    >(),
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
    // ⚠️ 刻意**没有** (userId, name) 的在线行部分唯一索引（#5338）：在线同名唯一、
    // 本地行不受名字约束（同名双轨），但 drizzle-kit 0.31 的 push 读不到 WHERE，
    // partial index 每次都 DROP+CREATE 不收敛。**线上也没有这张索引**：在线行的
    // 同名唯一靠 db-unique-sweep.mjs 的第 ⑥ 步在 push/migrate 时删重（只删在线行，
    // 本地磁盘行不连坐，#5679）+ 写入侧的事务内查重；重复导入防重另靠内容校验和
    // （workflow-mutations）。
  ],
);

/** 工作流版本快照（#6355）：每次工作流内容被新版本覆盖之前，把**旧的那一份**
 * 逐字留一份，供「还原到上一个版本」使用。
 *
 * 为什么落在库里的行、而不是磁盘上的备份文件：磁盘侧文件是**用户自己的**，
 * 本应用的回滚不该改写它（§8「删除不动磁盘文件」同一条边界）；而版本历史
 * 是「库里的这一行」的属性，跟着行走才能随行一起删（本表对 workflowTemplate
 * 是 `onDelete: "cascade"`）。
 *
 * 一次快照就是「被覆盖掉的那一版」的完整可还原状态：RAW 原件、布局坐标、
 * 对外参数连线（paramMap）与对外 IO 编辑（workflowIO）。`reason` 记下这一版
 * 是被哪个动作顶掉的（同步 / 粘贴更新 / 还原本身），列表里要念给人听。 */
export const workflowTemplateVersion = sqliteTable(
  "workflowTemplateVersion",
  {
    id: cuid(),
    workflowTemplateId: text("workflowTemplateId")
      .notNull()
      .references(() => workflowTemplate.id, { onDelete: "cascade" }),
    /* 冗余一份 userId：列表 / 还原的鉴权条件按用户过滤时不必再 join 主表
     * （与 workflowModelTag 同一种做法）。 */
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /* 顶掉这一版的动作：resync（磁盘同步）/ update-json（粘贴更新）/
     * restore（还原之前先把当前版存一份）/ import（导入期覆盖）。词表是
     * `WORKFLOW_VERSION_REASONS`（`src/lib/workflow/workflow-version.ts`），
     * 自由文本会在展示时静默变成一串英文标识符。 */
    reason: text("reason").notNull(),
    /** 覆盖前的 RAW 原件（逐字，不做任何格式转换 —— 与 rawJson 列同一口径）。 */
    rawJson: text("rawJson", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplateVersion.rawJson">
    >(),
    paramMap: text("paramMap", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplateVersion.paramMap">
    >(),
    workflowIO: text("workflowIO", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplateVersion.workflowIO">
    >(),
    positions: text("positions", { mode: "json" }).$type<
      JsonColumnType<"workflowTemplateVersion.positions">
    >(),
    /** 这一版的校验和（SHA-1，与 `sourceChecksum` 同一算法）：还原到它之后
     *  主表的 sourceChecksum 也回填这个值，磁盘「有没有更新」的判据才对得上。 */
    sourceChecksum: text("sourceChecksum"),
    sourceMtime: integer("sourceMtime"),
    taskType: text("taskType").notNull().default("TXT2IMG"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    /* 版本列表按「最近一个」排序取前 N 条，这条复合索引让它走有序扫描。 */
    index("wtv_tpl_created_idx").on(t.workflowTemplateId, t.createdAt),
    /* 删除靠外键级联；单条还原 / 裁剪要按 (模板, 用户) 定位。 */
    index("wtv_user_idx").on(t.userId),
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

// ── 行类型推断（表在哪，行类型就在哪：schema.ts 只再导出，别两处各写一份）──
export type WorkflowTemplate = InferSelectModel<typeof workflowTemplate>;
export type WorkflowTemplateInsert = InferInsertModel<typeof workflowTemplate>;
export type WorkflowTemplateVersion = InferSelectModel<typeof workflowTemplateVersion>;
export type WorkflowTemplateVersionInsert = InferInsertModel<typeof workflowTemplateVersion>;
export type WorkflowModelTag = InferSelectModel<typeof workflowModelTag>;
