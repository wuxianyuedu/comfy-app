/**
 * `db.ts` -- Drizzle over one `node:sqlite` connection (`file:./db.sqlite`);
 * dev singleton on globalThis (hot reloads). The runtime driver moved from
 * `@libsql/client` to the SQLite bundled with Node (ISSUE #3171): same schema,
 * same PRAGMAs, one less 8.5 MB native addon in every process. NOTE
 * (ASCII-only): code-frame spans are byte offsets and panic on multibyte chars,
 * killing `next build` (standards sec.5).
 */
import "server-only";
import path from "node:path";

import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";

import { env } from "~/env";
import { openNodeSqlite, type NodeSqliteHandle } from "~/lib/sqlite/sqlite-driver";
import { gateProxyWithPragmas } from "~/lib/sqlite/sqlite-pragmas";
import { withSqliteTxGuard } from "~/lib/sqlite/sqlite-tx-guard";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sql } from "drizzle-orm";
import { logger } from "~/lib/core/logger";
import { setJsonColumnRowValidator } from "~/lib/sqlite/sqlite-json-columns";
import {
  createJsonColumnRowValidator,
  setJsonColumnViolationReporter,
  type JsonColumnViolation,
} from "./db/json-column-read";
import { createDbSlowQueryLogger } from "~/lib/perf/db-slow-logger.server";
import {
  resolveDbSlowQueryEnabled,
  resolveSlowQueryThreshold,
  wrapProxyWithSlowQueryLogging,
} from "~/lib/perf/slow-query";
import * as schema from "./db/schema";

/** Fallback DB file when `DATABASE_URL` carries no path (relative to CWD).
 *  Same anchor as drizzle-kit, see `resolveDbPath`. */
const DEFAULT_DB_FILE = "./db.sqlite";

function resolveDbPath(url: string): string {
  // MUST use the same anchor as drizzle-kit push: relative paths resolve against the process CWD (both run at root).
  // `new URL(url)` turned "file:./db.sqlite" into file:///db.sqlite -- on Windows the drive root (F:\db.sqlite), a new
  // empty database; that made the workflow library render empty (Drizzle migration gap root cause).
  // `url || DEFAULT_DB_FILE` guards empty/undefined at build time (`SKIP_ENV_VALIDATION=1`), where `url.startsWith`
  // would throw and kill `next build`; the default yields a readable 503 (health route), not a build crash.
  const value = url || DEFAULT_DB_FILE;
  const raw = value.startsWith("file:") ? value.slice("file:".length) : value;
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), raw || DEFAULT_DB_FILE);
}

// Absolutize here so hot reloads, the executor host and drizzle-kit keep
// pointing at the same file regardless of process CWD shifts.
/* The connection is a globalThis singleton too (ISSUE #4284): hot reloads
 * re-execute this module, and without a cache each pass opens a fresh
 * DatabaseSync connection, runs the PRAGMAs again, then drops it via `??`
 * with nobody closing it -- handles and memory grow monotonically, and on
 * Windows the leftover open handle keeps db.sqlite locked. */
const nodeSqlite = (globalThis.comfyNodeSqlite ??= openNodeSqlite(
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- runtime fallback: env.DATABASE_URL is undefined when validation is skipped (build-time module keeps ASCII only)
  resolveDbPath(env.DATABASE_URL ?? DEFAULT_DB_FILE),
));

/* Read-side JSON column validation reports here so the column name + row id
 * survive the DrizzleQueryError wrapper that only keeps "Failed query: ...". */
function reportJsonColumnViolation(violation: JsonColumnViolation): void {
  logger.error(violation, "json_column_invalid");
}
setJsonColumnViolationReporter(reportJsonColumnViolation);
setJsonColumnRowValidator(createJsonColumnRowValidator());
// PRAGMA init must NOT be a top-level await (ISSUE #3252): TLA makes Turbopack
// emit this module as an async module, and `db` is imported by
// `repository-base` -- the base class of every `class X extends
// DrizzleRepository`. Under an async module those `extends` clauses evaluate
// before the base class is exported ("Class extends value undefined") when the
// instrumentation hook loads the film/repository graph. Gate the drizzle proxy
// on the init promise instead: the module stays synchronous, while every query
// still waits for WAL/foreign_keys (with the #1282 busy retry) before it runs.
/* Slow-query observation (ISSUE #5389): wrap the raw callback BEFORE the
 * PRAGMA gate so every query is timed. The logger is best-effort (dev on by
 * default, production off unless COMFYAPP_DB_SLOW_QUERY=1) and never throws. */
const slowQueryEnabled = resolveDbSlowQueryEnabled({
  collectFlag: process.env["COMFYAPP_DB_SLOW_QUERY"],
  nodeEnv: env.NODE_ENV,
});
const slowQueryThresholdMs = resolveSlowQueryThreshold({
  slowQueryMs: process.env["COMFYAPP_DB_SLOW_QUERY_MS"],
});
const emitSlowQuery = createDbSlowQueryLogger({
  thresholdMs: slowQueryThresholdMs,
  isEnabled: slowQueryEnabled,
});
const timedProxy = wrapProxyWithSlowQueryLogging(nodeSqlite.proxy, emitSlowQuery, {
  thresholdMs: slowQueryThresholdMs,
  isEnabled: slowQueryEnabled,
});
const gatedProxy = gateProxyWithPragmas({ ...nodeSqlite, proxy: timedProxy });

declare global {
  /* Dev-reload singleton keeps the existing global key `db` (renaming it would
   * desync cross-module reads/writes). Ambient declaration instead of the old
   * `globalThis as unknown as { db: ... }` cast, so access stays typed. */
  var db: SqliteRemoteDatabase<typeof schema> | undefined;
  /** Hot-reload singleton (ISSUE #4284): the connection is opened once and
   * reused across reloads. */
  var comfyNodeSqlite: NodeSqliteHandle | undefined;
}

/* Transaction isolation guard (ISSUE #4734 / ISSUE #3850): `.transaction()`
 * callbacks run inside a statement scope so interleaving statements from other
 * requests fail loudly instead of reading uncommitted data. See
 * `~/lib/sqlite/sqlite-tx-guard` and lib-layer standards 18.10.2. */
export const db = withSqliteTxGuard(globalThis.db ?? drizzle(gatedProxy, { schema }));

/** The retired libsql driver exposed the client as `$client`; tests use that
 *  property (and `closeDb`) to release the handle before unlinking a temp
 *  database on Windows. Keep the shape without pretending the proxy has more
 *  API than the handle. */
/* SAFETY: reviewed */
(db as SqliteRemoteDatabase<typeof schema> & { $client?: NodeSqliteHandle }).$client = nodeSqlite;

if (env.NODE_ENV !== "production") {
  globalThis.db = db;
}

/**
 * Close the underlying `node:sqlite` handle (tests only today); nothing in the
 * app closes it. Tests pointing `DATABASE_URL` at a temp file must release the
 * handle first: Windows cannot unlink an open sqlite file (`rmSync` fails with
 * EPERM).
 */
export function closeDb(): void {
  nodeSqlite.close();
}

/** Liveness probe for the health route (keeps the route off `db` / `orm`, standards 1 sec.1.10); same `SELECT 1`.
 *
 *  It **returns the promise** and callers must await it: the async facade would otherwise report "db: up" for
 *  a broken database (route answers 200 while the rejection floats unserved). Kept ASCII: code-frame byte slicing
 *  panics on multibyte chars (AGENTS hard rule 16 / standards 12 sec.12.4.6). */
export async function pingDatabase(): Promise<unknown> {
  return db.run(sql`select 1`);
}
