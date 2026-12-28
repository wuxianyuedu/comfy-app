/**
 * Slow-query observation for the server DB (ISSUE #5389).
 *
 * Pure, IO-free helpers shared by the DB proxy (which times each query) and
 * `pnpm perf:report` (which ranks them). Kept ASCII-only because the proxy is
 * wired into the build-time module graph via `src/server/db.ts`; a multi-byte
 * character inside a rendered code frame panics `next build` (AGENTS hard rule
 * 16). Registered in `docs/reference-facts.md` under `comment.language.asciiOnly`.
 *
 * The record shape is a plain JSON object so it can be appended to a JSONL
 * file and consumed by the report without a schema dependency.
 */

/** A single slow query record (one line in `log/current/perf/db-slow.jsonl`). */
export type DbSlowQueryRecord = {
  at: number;
  /** Best-effort caller hint (`unknown` when the stack cannot be attributed). */
  caller: string;
  durationMs: number;
  kind: "db-slow-query";
  /** SQL text, truncated for safe logging (no bind parameters ever included). */
  sql: string;
};

/** Default slow-query threshold in ms (MySQL `long_query_time` style budget). */
export const DEFAULT_SLOW_QUERY_MS = 100;

/** Upper bound for stored SQL text (keeps a JSONL line bounded). */
export const SLOW_QUERY_SQL_MAX_CHARS = 500;

/**
 * Resolve the slow-query threshold from an injected env-like object.
 *
 * Pure so it can be unit-tested without touching `process.env`. Rules:
 * - an explicit, finite, non-negative numeric value wins;
 * - a malformed / negative / non-finite value falls back to the default (the
 *   observer must never become a new failure source);
 * - absence uses the default. Production enabling is a separate decision made
 *   by the DB proxy, not by this function.
 */
export function resolveSlowQueryThreshold(
  input: { slowQueryMs?: string | undefined } | undefined,
): number {
  const raw = input?.slowQueryMs;
  if (raw === undefined) {
    return DEFAULT_SLOW_QUERY_MS;
  }
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0) {
    return DEFAULT_SLOW_QUERY_MS;
  }
  return value;
}

/**
 * Decide whether DB slow-query capture is enabled from an injected env-like object.
 *
 * dev: on by default; production: off unless the explicit flag is `1`; an
 * explicit `0` always disables. Mirrors the perf-runtime collector semantics.
 */
export function resolveDbSlowQueryEnabled(input: {
  collectFlag?: string | undefined;
  nodeEnv?: string;
}): boolean {
  const flag = (input.collectFlag ?? "").trim();
  if (flag === "1") {
    return true;
  }
  if (flag === "0") {
    return false;
  }
  return input.nodeEnv !== "production";
}

/**
 * Truncate SQL text to a bounded, single-line form for logging.
 *
 * Collapses whitespace so one query always produces one JSONL line, then cuts
 * to `maxChars`. An ellipsis marker is appended when truncation happened.
 */
export function truncateSql(sql: string, maxChars = SLOW_QUERY_SQL_MAX_CHARS): string {
  const flat = sql.replaceAll(/\s+/g, " ").trim();
  if (flat.length <= maxChars) {
    return flat;
  }
  const ellipsis = "...";
  const keep = Math.max(0, maxChars - ellipsis.length);
  return `${flat.slice(0, keep)}${ellipsis}`;
}

/**
 * Build a slow-query record from a timing sample. Caller text is truncated via
 * the same bounded rules so a deep stack cannot blow up a log line.
 */
export function makeSlowQueryRecord(input: {
  at: number;
  caller: string;
  durationMs: number;
  sql: string;
  sqlMaxChars?: number | undefined;
}): DbSlowQueryRecord {
  return {
    kind: "db-slow-query",
    at: input.at,
    durationMs: input.durationMs,
    sql: truncateSql(input.sql, input.sqlMaxChars ?? SLOW_QUERY_SQL_MAX_CHARS),
    caller: truncateSql(input.caller, 200),
  };
}

/** Extract a best-effort caller location from an Error stack string. */
export function callerFromStack(stack: string | undefined): string {
  if (!stack) {
    return "unknown";
  }
  const frames = stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "));
  for (const frame of frames) {
    /* Skip this module's own frames so the reported site is the query caller. */
    if (frame.includes("slow-query") || frame.includes("db-slow")) {
      continue;
    }
    /* Keep the whole frame (`at fn (file:line)`) collapsed to one bounded line. */
    const collapsed = frame.replaceAll(/\s+/g, " ");
    if (collapsed && !collapsed.includes("at native")) {
      return truncateSql(collapsed, 160);
    }
  }
  return "unknown";
}

/** Minimal drizzle proxy shape (structurally matches `RemoteCallback`). */
export type TimedProxy = (
  sql: string,
  params: Array<unknown>,
  method: "run" | "all" | "values" | "get",
) => Promise<{ rows: Array<unknown> }>;

/**
 * Wrap a DB proxy so each query is timed and slow ones emit a record.
 *
 * Returns the original proxy untouched when disabled (zero per-query cost in
 * production default). Timing uses `performance.now`-style injected clock;
 * the caller is derived from a captured stack only on the slow path.
 */
export function wrapProxyWithSlowQueryLogging(
  proxy: TimedProxy,
  emit: (record: DbSlowQueryRecord) => void,
  opts: {
    isEnabled: boolean;
    now?: () => number;
    sqlMaxChars?: number;
    thresholdMs: number;
  },
): TimedProxy {
  if (!opts.isEnabled) {
    return proxy;
  }
  const now = opts.now ?? (() => Date.now());
  return async (sql, params, method) => {
    const start = now();
    try {
      return await proxy(sql, params, method);
    } finally {
      const durationMs = now() - start;
      if (durationMs >= opts.thresholdMs) {
        try {
          emit(
            makeSlowQueryRecord({
              at: Date.now(),
              durationMs,
              sql,
              caller: callerFromStack(new Error().stack),
              sqlMaxChars: opts.sqlMaxChars,
            }),
          );
        } catch {
          /* catch-ignore: Observation is best-effort: never let it fail the query. */
        }
      }
    }
  };
}
