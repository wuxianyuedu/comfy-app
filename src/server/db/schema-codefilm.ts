import type { JsonColumnType } from "./json-columns";

/**
 * 代码成片（P4-B）两表：`codeFilm`（合同持久化 + 版本）与 `codeFilmRender`（逐镜渲染历史）。
 *
 * 为什么拆件：`schema.ts` 已到 816 行，把两张表塞回去会贴到 900 行文件行数硬闸
 * （规范 §12.6）；按 `schema-workflow` / `schema-series` 的先例「只拆不改」——
 * schema.ts 末尾 `export * from "./schema-codefilm"` 原样再导出，导入方
 * （`~/server/db/schema`）与 drizzle-kit 的导出面均无损。
 *
 * 依赖方向：只从 `schema-common`（零依赖叶子）取构造器，不 import schema.ts ——
 * schema.ts 的 `export *` 会让本文件先求值，反向依赖会撞上未初始化绑定。
 */

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import { cuid, dateNotNull, dateNull, user } from "./schema-common";

/** 一部代码成片：制片合同（JSON）+ 版本号。
 *
 * 「片子可不断完善」的落点：每次保存把 `version` +1 并整份覆盖 `contract`
 * （失败片不删在渲染行那一侧；合同的历史版本不在本表，取 P4-C 需要时再补
 * `codeFilmVersion`，本单不做）。`finalVideo` 记最近一次合成的成片地址。 */
export const codeFilm = sqliteTable(
  "codeFilm",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 关联的统一项目 id（proj_*）；自由建片为 null。 */
    projectId: text("projectId"),
    title: text("title").notNull(),
    /** 制片合同（`codeFilmContractSchema` 解析后的规范化 JSON）。 */
    contract: text("contract", { mode: "json" })
      .notNull()
      .$type<JsonColumnType<"codeFilm.contract">>(),
    /** 保存版本号：每次 `saveFilm` 覆盖合同时 +1（新建为 1）。 */
    version: integer("version").notNull().default(1),
    /** 最近一次 `compose` 产出的成片地址（`/api/generated/films/…`）。 */
    finalVideo: text("finalVideo"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("codefilm_user_updated_idx").on(t.userId, t.updatedAt),
    index("codefilm_project_idx").on(t.projectId),
  ],
);

/** 一次逐镜渲染的历史留档（废片不删）：同一镜可有多行，`adoptedAt` 非空的那一行
 * 是该镜当前采用的版本；`adoptRender` 只挪这个指针，不删历史。 */
export const codeFilmRender = sqliteTable(
  "codeFilmRender",
  {
    id: cuid(),
    filmId: text("filmId")
      .notNull()
      .references(() => codeFilm.id, { onDelete: "cascade" }),
    /** 合同里的镜头 id（`shots[].id`）。 */
    shotId: text("shotId").notNull(),
    /** 渲染后端；P4-B 只服务 blender（枚举留在列上给 P4-C 的快速预览）。 */
    backend: text("backend").notNull().default("blender"),
    /** 编译后作业的 sha256 前 16 位：同合同同镜的重渲可对比「是不是同一份输入」。 */
    contractHash: text("contractHash").notNull(),
    /** PENDING → RUNNING → DONE / FAILED / CANCELLED（终态口径见 render-status.ts）。 */
    status: text("status").notNull().default("PENDING"),
    /** 0–100：渲染阶段按驱动写出帧数推进（编码阶段 95，完成 100）。 */
    progress: integer("progress").notNull().default(0),
    /** 渲染日志（JSON 行数组，含失败尾段），上限由运行器截断。 */
    logs: text("logs", { mode: "json" }).$type<JsonColumnType<"codeFilmRender.logs">>(),
    /** 产物地址（`/api/generated/films/…`）；失败 / 取消为 null。存 URL 而不是磁盘路径：
     *  历史面板 / SSE / 合成入口都直接消费它，磁盘→URL 的换算只在合成侧做一次
     *  （`artifactDiskPath`）。 */
    outputUrl: text("outputUrl"),
    durationMs: integer("durationMs"),
    error: text("error"),
    /** 当前采用的版本指针：非空 = 该镜的「采用此版」。 */
    adoptedAt: dateNull("adoptedAt"),
    startedAt: dateNull("startedAt"),
    finishedAt: dateNull("finishedAt"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("codefilm_render_film_shot_idx").on(t.filmId, t.shotId),
    index("codefilm_render_film_created_idx").on(t.filmId, t.createdAt),
  ],
);

export type CodeFilm = InferSelectModel<typeof codeFilm>;
export type CodeFilmInsert = InferInsertModel<typeof codeFilm>;
export type CodeFilmRender = InferSelectModel<typeof codeFilmRender>;
export type CodeFilmRenderInsert = InferInsertModel<typeof codeFilmRender>;
