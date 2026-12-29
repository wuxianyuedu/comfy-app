// ── Workshop MCP 本地 DB 客户端 ────────────────────────────────
// 独立的 node:sqlite 连接（与 Next 进程的 ~/server/db 解耦）：MCP stdio / 独立 HTTP
// 进程无需启动 Next、也不触碰 `~/env`；路径与 drizzle-kit push 一致（相对 CWD 解析），
// 避免 Windows 盘符根错误。运行时驱动从 @libsql/client 换成 Node 自带的 node:sqlite
// 不再为每个进程加载 8.5 MB 原生件，同步语句经 `~/lib/sqlite/sqlite-driver`
// 包成 drizzle sqlite-proxy 要的异步回调。刻意不 import "server-only" —— 该包在普通
// Node 进程里会抛错。
import path from "node:path";

import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";

import { openNodeSqlite, type NodeSqliteHandle } from "~/lib/sqlite/sqlite-driver";
import { gateProxyWithPragmas } from "~/lib/sqlite/sqlite-pragmas";
import { withSqliteTxGuard } from "~/lib/sqlite/sqlite-tx-guard";
import { logger } from "~/lib/core/logger";
import { setJsonColumnRowValidator } from "~/lib/sqlite/sqlite-json-columns";
import {
  createJsonColumnRowValidator,
  setJsonColumnViolationReporter,
  type JsonColumnViolation,
} from "~/server/db/json-column-read";
import * as schema from "~/server/db/schema";

/** 未配置 `DATABASE_URL` 时与 drizzle-kit 同锚点的兜底库文件（相对进程 CWD）。 */
const DEFAULT_DB_FILE = "./db.sqlite";

function resolveDbPath(url: string): string {
  const raw = url.startsWith("file:") ? url.slice("file:".length) : url;
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), raw || DEFAULT_DB_FILE);
}

const dbUrl = process.env["DATABASE_URL"] ?? "file:./db.sqlite";
/* 连接与实例都挂 globalThis 单例：热重载会重新执行本模块，
 * 无缓存时每次都新开一个 DatabaseSync 连接（旧连接无人关闭，句柄与内存
 * 单调增长，Windows 上还会锁住 db.sqlite）。 */
const nodeSqlite = (globalThis.comfyWorkshopNodeSqlite ??= openNodeSqlite(resolveDbPath(dbUrl)));
// PRAGMA 清单与 `~/server/db` 共用（`~/lib/sqlite/sqlite-pragmas`），加一条不必改两处；等锁预算
// 本侧刻意不给 —— node:sqlite 是单连接，`PRAGMA busy_timeout` 就是同步等锁，会把这个
// 服务进程的事件循环一起停住（判据与实测见该文件头）。走共用出口以容忍
// 「别的进程正在同时切 WAL」：`next build` 起 7 个 worker 每个都 import 这条链，全新
// 库文件只让一个拿到独占锁（实测 3/8 抛 SQLITE_BUSY）。
//
// 这里**不能**用顶层 await（与 `~/server/db` 同一条理由）：带 TLA 的模块
// 在 Turbopack 里会被编成 async module，凡是从这条链上 `class extends` 出来的模块都
// 可能在基类导出注册前求值 ⇒ `Class extends value undefined`。共用出口把初始化 promise
// gate 在 drizzle proxy 上：模块同步导出，而每条查询仍在 PRAGMA 就位之后才跑。
const gatedProxy = gateProxyWithPragmas(nodeSqlite);

declare global {
  /** 热重载单例：连接与 drizzle 实例只建一次，重载复用。 */
  var comfyWorkshopNodeSqlite: NodeSqliteHandle | undefined;
  var comfyWorkshopDb: SqliteRemoteDatabase<typeof schema> | undefined;
}

/* 事务隔离守卫：`.transaction()` 回调在语句作用域内
 * 执行，跨宏任务插入打开事务的语句会当场报错（见 `~/lib/sqlite/sqlite-tx-guard`
 * 与 lib 层规范 §18.10.2）。 */
export const workshopDb = withSqliteTxGuard(
  (globalThis.comfyWorkshopDb ??= drizzle(gatedProxy, { schema })),
);

/* 读侧 JSON 列校验失败的上报口：驱动只抛错，日志落在本进程的 logger 上，
 * 列名与行标识才不会随 DrizzleQueryError 的包装丢失。 */
function reportJsonColumnViolation(violation: JsonColumnViolation): void {
  logger.error(violation, "json_column_invalid");
}
setJsonColumnViolationReporter(reportJsonColumnViolation);
setJsonColumnRowValidator(createJsonColumnRowValidator());
