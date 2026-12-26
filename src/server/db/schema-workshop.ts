import type { JsonColumnType } from "./json-columns";

/**
 * 工坊四处持久化表（#6444 拆件）：MCP 会话 / 草稿 / production 主体 / 资产。触到
 * `schema.ts` 的 400 行口径后「只拆不改」搬来，schema.ts 末尾原样再导出。
 */

import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { createId } from "@paralleldrive/cuid2";
import { cuid, dateNotNull, user } from "./schema-common";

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
    visualBible: text("visualBible").notNull().default(""),
    negativeExtra: text("negativeExtra").notNull().default(""),
    idea: text("idea").notNull().default(""),
    scriptMarkdown: text("scriptMarkdown").notNull().default(""),
    scenes: text("scenes", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopSession.scenes">>(),
    characters: text("characters", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopSession.characters">>(),
    shots: text("shots", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopSession.shots">>(),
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
    scenes: text("scenes", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopDraft.scenes">>(),
    characters: text("characters", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopDraft.characters">>(),
    shots: text("shots", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"workshopDraft.shots">>(),
    /** 项目级成片规格（比例 / 清晰度 / 输出帧率）。 */
    output: text("output", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"workshopDraft.output">>(),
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
    visualBible: text("visualBible").notNull().default(""),
    negativeExtra: text("negativeExtra").notNull().default(""),
    scriptMarkdown: text("scriptMarkdown").notNull().default(""),
    scenes: text("scenes", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"production.scenes">>(),
    characters: text("characters", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"production.characters">>(),
    shots: text("shots", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<JsonColumnType<"production.shots">>(),
    /** 完成状态（阶段游标 + rendered 等），两侧一致展示的唯一来源（Phase 3d）。 */
    progress: text("progress", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"production.progress">>(),
    /** AI 自主执行 run 的协调状态（审批粒度 / 生命周期 / 每镜已处理 rev 快照，Phase 6）。
     *  由 run 控制端点单独写，不进工坊的 production 自动保存载荷（字段所有权）。 */
    run: text("run", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"production.run">>(),
    /** 整份剧本的 AI 评审判定 + 轮次历史（FR-QA-07 ② · #2477 的「剧本评审位」）。
     *  形状 `{ review, reviewHistory }`，归一在 `~/lib/production/review-types` 的
     *  `normalizeScriptReviewState`；写入口是 `server/agent/review.ts` 的 `reviewScript`
     *  （经 `patchContent` 的 `scriptReview`）。工坊自动保存不碰这列（字段所有权同 run）。 */
    scriptReview: text("scriptReview", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"production.scriptReview">>(),
    /** 项目级默认工作流（图像 / 视频 / 对口型 / TTS）；run.start 未显式传时按它回落。 */
    workflowDefaults: text("workflowDefaults", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"production.workflowDefaults">>(),
    /** 项目级成片规格（比例 / 清晰度 / 输出帧率）；建片与自主 run 缺省取它。 */
    output: text("output", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"production.output">>(),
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
 * 剧本历史版本：AI 改写 / 回退覆盖之前，把旧剧本正文与当时的评审
 * 判定快照留成独立一行（不再挤在 `production.scriptReview.revisions` 的 3 条上限里）。
 * 上限由 `resolveScriptRevisionLimit` 配（缺省 30），写入时按项目裁剪最旧的。
 */
export const scriptRevision = sqliteTable(
  "scriptRevision",
  {
    id: cuid(),
    projectId: text("projectId")
      .notNull()
      .references(() => production.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    at: dateNotNull("at")
      .notNull()
      .$defaultFn(() => new Date()),
    /** 触发原因：ai-revise / restore / legacy / manual（词表见 script-revision.ts）。 */
    reason: text("reason").notNull(),
    markdown: text("markdown").notNull(),
    /** 当时的评审判定快照 `{ review, history, humanVerdict }`。 */
    reviewSnapshot: text("reviewSnapshot", { mode: "json" })
      .notNull()
      .default(sql`'{}'`)
      .$type<JsonColumnType<"scriptRevision.reviewSnapshot">>(),
  },
  (t) => [
    index("script_revision_project_at_idx").on(t.projectId, t.at),
    index("script_revision_user_idx").on(t.userId),
  ],
);

/**
 * 资产库（ISSUE #4868）：跨项目沉淀的图片 / 视频 / 音乐 / 文档资产。
 *
 * - `scope`：`public`（公共，所有项目可引用）| `project`（仅所属项目内）；
 *   `projectId` 只在 `scope = 'project'` 时有值。
 * - `category`：参考素材 / 场景 / 分镜 / 风格 / 角色 / 文档 / 音乐（展示名
 *   与键的映射唯一出处是 `asset-categories.ts`，这里只存键）。
 * - `localPath`：资产的内容寻址逻辑地址（`/api/generated/objects/sha256/<前两位>/<完整 sha256>`）。
 *   入库时把来源任务产物字节写入共享 CAS（`asset-store.ts`）：同内容只落一份 blob，
 *   不双写旧的 `assets/<id>/`；删除原任务不影响资产引用，删除资产只删库行逻辑引用，
 *   不删共享 blob（物理清理走显式维护性 GC）。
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
    params: text("params", { mode: "json" }).$type<JsonColumnType<"asset.params">>(),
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
