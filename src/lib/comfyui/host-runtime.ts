/**
 * 宿主运行时图（P3 §5 ADR §13 的 3-E1）。
 *
 * 为什么单独有这一份：`scripts/executor-host.mjs` 原来在 `bootRuntime()` 里逐个
 * `await import("../src/lib/**.ts")` —— 那是**源码态**图，只有装了 `tsx` 的 dev 检出
 * 能加载，standalone/桌包产物里既没有 TS 源也没有 devDependency。把「宿主需要哪些
 * 模块」从入口里抽出来集中成一份静态图，构建期就能由打包器算出闭包并预编译成一个
 * 文件（见 `scripts/build/build-executor-host.mjs`），入口侧只留一次「用哪份图」的选择。
 *
 * 这里**不**放任何进程外壳职责（env 解析、日志通道、心跳、argv 钩子、领取节拍都留在
 * 入口），理由与 §18.4 一致：这份模块要能被两种加载形态复用（dev=tsx 载 TS 源，
 * 产物=预编译件），带上 `process.argv` / `process.exit` 之类就不可复用了。
 *
 * 出口形状就是入口要的依赖注入清单：加/减 seam 只改这一处，两侧（dev/产物）同形。
 */
import { drizzle } from "drizzle-orm/sqlite-proxy";

import { createTaskRepoImpl } from "../core/repository-task-impl";
import * as appSchema from "~/server/db/schema";
import { createRenderFarmRepo, type RenderFarmRepo } from "../core/repository-render-farm";
import { logger } from "../core/logger";
import { isSchemaReady } from "../db-schema-ready";
import { openNodeSqlite } from "../sqlite/sqlite-driver";
import {
  applySqlitePragmas,
  SQLITE_BUSY_TIMEOUT_MS,
  SQLITE_PRAGMAS,
} from "../sqlite/sqlite-pragmas";
import { configureDispatch, claimAndDispatchOnce } from "./executor-dispatch";
import { configureExecutorCli, cliProcs } from "./executor-cli";
import { reapInFlightCliProcs } from "./cli-procs-shutdown";
import { configureExecutorFinalize } from "./executor-finalize";
import { configureExecutorWs } from "./executor-ws";
import { getView, interrupt, resolveComfyBase } from "./client";
import { configureEnqueue } from "./enqueue";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import { configureReaper, startReaper } from "./reaper";
import { configureRunner } from "./runner-state";
import { configureTraceLogPath } from "./trace";

import type { TaskRepoImpl } from "../core/repository-task-impl";

/** 建 host 片自己的仓储：node:sqlite 文件库 + 那份共用 PRAGMA 清单，与 Next 侧同 schema。
 *
 *  `dbFile` 由入口算好传来（绝对路径判据在入口那侧：`ROOT` 与 `process.chdir` 都在
 *  它手里），这里不碰 `process.cwd()`，保证两种加载形态读到同一个库。
 *  PRAGMA 走 `~/lib/sqlite/sqlite-pragmas` 那一份而不是本地再列两行：宿主与内嵌 server 写的
 *  是同一个库文件。等待预算则用 `PRAGMA busy_timeout`：node:sqlite 一个进程只有一条
 *  连接，这条 PRAGMA 对它之后的每条语句都生效（libsql `file:` 连接池那种「开机那条
 *  PRAGMA 只落在当时借到的一条连接上、池后开的连接没有预算」的坑不再存在，ISSUE #3171）。
 *  预算给在本侧、不给 Next 侧的理由见 `sqlite-pragmas` 文件头：同步等锁会占住本进程
 *  事件循环，宿主是为执行而生的进程，Next 还要响应界面。
 *  清单的应用走 `applySqlitePragmas`（撞锁有界重试）：三处站点要的是同一件事，
 *  各写一遍就必然漏一处（ISSUE #1282）。 */
export async function createHostRepo(dbFile: string): Promise<TaskRepoImpl & RenderFarmRepo> {
  const handle = openNodeSqlite(dbFile);
  await applySqlitePragmas(handle, [
    ...SQLITE_PRAGMAS,
    `PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`,
  ]);
  /* 读侧 JSON 列校验的注入点在 `~/lib/sqlite/sqlite-json-columns`；执行宿主不注册校验器
   * （注册实现住在数据层），只跑驱动本身。 */
  const db = drizzle(handle.proxy, { schema: appSchema });
  return {
    ...createTaskRepoImpl(db, { owner: "host" }),
    ...createRenderFarmRepo(db),
  };
}

/** 八条 seam 的注入器：入口按自己的顺序调，参数全是本进程那份 host 仓储。 */
export {
  claimAndDispatchOnce,
  cliProcs,
  configureDispatch,
  configureEnqueue,
  configureExecutorCli,
  configureExecutorFinalize,
  configureExecutorWs,
  configureReaper,
  configureRunner,
  configureTraceLogPath,
  getView,
  interrupt,
  isSchemaReady,
  killProcessTree,
  logger,
  reapInFlightCliProcs,
  resolveComfyBase,
  startReaper,
};
