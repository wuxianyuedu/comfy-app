/** 工坊桥共享的纯类型叶子：production-bridge 与其审计辅助都从这里取，避免模块环。 */
import type { FilmOutputSpec } from "~/lib/film/film-output";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import type { workshopDb } from "./db";

/** 事务执行者：`workshopDb` 本体或 `workshopDb.transaction` 回调里的那条连接
 *  （都从签名派生，不手写；与 `~/lib/core/repository-executor-types` 同一形状 ——
 *  本文件服务 MCP 纯 Node 进程，不能引 `~/lib/core` 的运行时模块，故在此按
 *  同口径派生一份）。
 *
 *  必须导出：它在公开签名 `ensureProductionProject.executor` 里被引用，typedoc
 *  只收「从入口可达且带 export」的符号——不导出会让 API 文档自检报
 *  「referenced … but not included」（修法先例）。 */
export type WorkshopExecutor =
  | typeof workshopDb
  | Parameters<Parameters<typeof workshopDb.transaction>[0]>[0];

export type SessionContent = {
  characters: Array<Character>;
  logline: string;
  negativeExtra: string;
  output: FilmOutputSpec;
  scenes: Array<Scene>;
  scriptMarkdown: string;
  shots: Array<Shot>;
  title: string;
  tone: string;
  type: string;
  visualBible: string;
};
