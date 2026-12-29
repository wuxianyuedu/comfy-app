/**
 * `check-executor-host-stability.mjs` 的纯逻辑分件：日志 / 快照解析、三态判决与读数格式化。
 *
 * 拆出它只为把 CLI 入口压回文件长度硬闸内（主文件保留参数解析与 main）；这里不含
 * 命令行入口，也不做任何网络请求或写盘。三态退码与读数口径见主文件头注释。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

export const CODE = { PRESENT: 0, ABSENT: 1, NO_VERDICT: 2 };

/** @typedef {{ ts: number, kind: "boot" | "shutdown" | "bootFailure" }} HostEvent */
/** @typedef {{ status: unknown, finishedAt: unknown }} TaskRow */
/**
 * @typedef {object} DayRow
 * @property {string} date
 * @property {number} boots
 * @property {number} shutdowns
 * @property {number} bootFailures
 * @property {{ succeeded: number, failed: number, cancelled: number, timeout: number }} tasks
 */
/**
 * @typedef {object} Snapshot
 * @property {string | null} coverageStart
 * @property {DayRow[] | null} days
 * @property {number} pending
 */
/**
 * @typedef {object} Totals
 * @property {number} boots
 * @property {number} shutdowns
 * @property {number} bootFailures
 * @property {number} succeeded
 * @property {number} failed
 * @property {number} cancelled
 * @property {number} timeout
 */
/**
 * @typedef {object} StabilityResult
 * @property {number} code
 * @property {string} verdict
 * @property {string} headline
 * @property {string[]} window
 * @property {DayRow[]} days
 * @property {Totals} [totals]
 * @property {number} pending
 */

/** @param {Date} date @returns {string} */
function localDateKey(date) {
  /** @param {number} n @returns {string} */
  const p2 = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`;
}

/** @param {string} dateKey @param {number} deltaDays @returns {string} */
function shiftDateKey(dateKey, deltaDays) {
  const parts = dateKey.split("-").map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return localDateKey(new Date(year, month - 1, day + deltaDays, 12));
}

/**
 * 窗口按本地自然日，从早到晚；最后一天 = `now` 所在日。
 * @param {Date} now
 * @param {number} days
 * @returns {string[]}
 */
export function windowDates(now, days) {
  const today = localDateKey(now);
  /** @type {string[]} */
  const out = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    out.push(shiftDateKey(today, -offset));
  }
  return out;
}

const TS_RE =
  /^\[(?<y>\d{4})-(?<mo>\d{2})-(?<d>\d{2}) (?<h>\d{2}):(?<mi>\d{2}):(?<s>\d{2})\.(?<ms>\d{3})\]/;

/** @param {string} line @returns {Date | null} */
function parseLogStamp(line) {
  const g = TS_RE.exec(line)?.groups;
  const n = Number;
  return g
    ? new Date(n(g["y"]), n(g["mo"]) - 1, n(g["d"]), n(g["h"]), n(g["mi"]), n(g["s"]), n(g["ms"]))
    : null;
}

/**
 * 解析一份宿主编排日志：只认运行时 boot / shutdown / boot FAILED 三类事件。
 * @param {string} text
 * @returns {HostEvent[]}
 */
function parseHostLog(text) {
  /** @type {HostEvent[]} */
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("[executor-host] ")) {
      continue;
    }
    const ts = parseLogStamp(line);
    if (ts === null) {
      continue;
    }
    const body = line.slice(line.lastIndexOf("[executor-host] ") + "[executor-host] ".length);
    if (body.startsWith("boot pid=") && body.includes("mode=runtime")) {
      events.push({ ts: ts.getTime(), kind: "boot" });
    } else if (body.startsWith("shutdown sig=")) {
      events.push({ ts: ts.getTime(), kind: "shutdown" });
    } else if (body.startsWith("runtime boot FAILED")) {
      events.push({ ts: ts.getTime(), kind: "bootFailure" });
    }
  }
  return events;
}

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walkHostLogs(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkHostLogs(full, out);
    } else if (entry.isFile() && entry.name === "executor-host.log") {
      out.push(full);
    }
  }
  return out;
}

/**
 * @param {string[]} logRoots
 * @returns {{ files: string[], events: HostEvent[] }}
 */
export function readLogEvents(logRoots) {
  const files = logRoots.flatMap((root) => walkHostLogs(root));
  /** @type {HostEvent[]} */
  const events = [];
  for (const file of files) {
    try {
      events.push(...parseHostLog(fs.readFileSync(file, "utf8")));
    } catch {
      /* 单份日志读不到不冒充结论：整体仍受 coverage 判据约束 */
    }
  }
  return { files, events };
}

/** @param {unknown} value @returns {number | null} */
function toDateMs(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * @param {string} dbFile
 * @returns {{ ok: true, rows: TaskRow[] } | { ok: false, reason: string }}
 */
export function readHostTasks(dbFile) {
  if (!fs.existsSync(dbFile)) {
    return { ok: false, reason: `任务库不存在：${dbFile}` };
  }
  /** @type {import("node:sqlite").DatabaseSync | undefined} */
  let db;
  try {
    db = new DatabaseSync(dbFile, { readOnly: true });
    const raw = db
      .prepare(
        "SELECT status, finishedAt FROM task WHERE claimedBy = 'host' AND status IN " +
          "('SUCCEEDED','FAILED','CANCELLED','TIMEOUT','QUEUED','RUNNING')",
      )
      .all();
    /** @type {TaskRow[]} */
    const rows = [];
    for (const row of raw) {
      rows.push({ status: row["status"] ?? null, finishedAt: row["finishedAt"] ?? null });
    }
    return { ok: true, rows };
  } catch (error) {
    return {
      ok: false,
      reason: `任务库不可读：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    try {
      db?.close();
    } catch {
      /* 关库失败不影响读数 */
    }
  }
}

/** @param {string} date @returns {DayRow} */
function emptyDay(date) {
  return {
    date,
    boots: 0,
    shutdowns: 0,
    bootFailures: 0,
    tasks: { succeeded: 0, failed: 0, cancelled: 0, timeout: 0 },
  };
}

/** @param {unknown} status @returns {"succeeded" | "failed" | "cancelled" | "timeout" | null} */
function taskBucket(status) {
  switch (status) {
    case "SUCCEEDED": {
      return "succeeded";
    }
    case "FAILED": {
      return "failed";
    }
    case "CANCELLED": {
      return "cancelled";
    }
    case "TIMEOUT": {
      return "timeout";
    }
    default: {
      return null;
    }
  }
}

/**
 * @param {{ events: HostEvent[], tasks: TaskRow[], now: Date, days: number }} input
 * @returns {Snapshot}
 */
export function buildSnapshot({ events, tasks, now, days }) {
  const dates = windowDates(now, days);
  /** @type {Map<string, DayRow>} */
  const byDate = new Map();
  for (const date of dates) {
    byDate.set(date, emptyDay(date));
  }
  /** @type {string[]} */
  const eventDates = [];
  for (const event of events) {
    const key = localDateKey(new Date(event.ts));
    eventDates.push(key);
    const day = byDate.get(key);
    if (!day) {
      continue;
    }
    if (event.kind === "boot") {
      day.boots += 1;
    } else if (event.kind === "shutdown") {
      day.shutdowns += 1;
    } else {
      day.bootFailures += 1;
    }
  }
  let pending = 0;
  for (const row of tasks) {
    const bucket = taskBucket(row.status);
    if (bucket === null) {
      pending += 1;
      continue;
    }
    const finished = toDateMs(row.finishedAt);
    if (finished === null) {
      continue;
    }
    const day = byDate.get(localDateKey(new Date(finished)));
    if (day) {
      day.tasks[bucket] += 1;
    }
  }
  const sortedDates = [...eventDates].sort((a, b) => a.localeCompare(b));
  const coverageStart = sortedDates[0] ?? null;
  /** @type {DayRow[]} */
  const outDays = [];
  for (const date of dates) {
    const day = byDate.get(date);
    if (day) {
      outDays.push(day);
    }
  }
  return { coverageStart, days: outDays, pending };
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {number} */
function finiteOrZero(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * @param {unknown} value
 * @returns {DayRow | null}
 */
function toDayRow(value) {
  if (!isRecord(value) || typeof value["date"] !== "string") {
    return null;
  }
  const tasks = isRecord(value["tasks"]) ? value["tasks"] : {};
  return {
    date: value["date"],
    boots: finiteOrZero(value["boots"]),
    shutdowns: finiteOrZero(value["shutdowns"]),
    bootFailures: finiteOrZero(value["bootFailures"]),
    tasks: {
      succeeded: finiteOrZero(tasks["succeeded"]),
      failed: finiteOrZero(tasks["failed"]),
      cancelled: finiteOrZero(tasks["cancelled"]),
      timeout: finiteOrZero(tasks["timeout"]),
    },
  };
}

/**
 * @param {unknown} raw
 * @returns {Snapshot | null}
 */
export function parseSnapshot(raw) {
  if (!isRecord(raw)) {
    return null;
  }
  const rawDays = Array.isArray(raw["days"]) ? raw["days"] : null;
  /** @type {DayRow[] | null} */
  const days = rawDays === null ? null : [];
  if (rawDays !== null && days !== null) {
    for (const item of rawDays) {
      const row = toDayRow(item);
      if (row !== null) {
        days.push(row);
      }
    }
  }
  return {
    coverageStart: typeof raw["coverageStart"] === "string" ? raw["coverageStart"] : null,
    days,
    pending: finiteOrZero(raw["pending"]),
  };
}

/**
 * 纯判决：快照 + 窗口 → 三态读数（离线快照与现场扫描共用同一份）。
 * @param {Snapshot | null} snapshot
 * @param {{ now: Date, days: number }} options
 * @returns {StabilityResult}
 */
export function evaluate(snapshot, { now, days }) {
  const window = windowDates(now, days);
  const windowStart = window[0] ?? "";
  const windowEnd = window.at(-1) ?? "";
  const dayRows = snapshot?.days ?? null;
  const pending = snapshot?.pending ?? 0;
  if (dayRows === null) {
    return {
      code: CODE.NO_VERDICT,
      verdict: "unknown",
      headline: "未校验 ? 快照缺少 days",
      window,
      days: [],
      pending,
    };
  }
  /** @type {Map<string, DayRow>} */
  const byDate = new Map();
  for (const row of dayRows) {
    byDate.set(row.date, row);
  }
  const missingDates = window.filter((date) => !byDate.has(date));
  if (missingDates.length > 0) {
    return {
      code: CODE.NO_VERDICT,
      verdict: "unknown",
      headline: `未校验 ? 缺少 ${missingDates.join(" / ")} 的宿主读数`,
      window,
      days: [],
      pending,
    };
  }
  if (snapshot?.coverageStart && snapshot.coverageStart > windowStart) {
    return {
      code: CODE.NO_VERDICT,
      verdict: "unknown",
      headline: `未校验 ? 宿主日志只从 ${snapshot.coverageStart} 开始，盖不住 ${windowStart}..${windowEnd}`,
      window,
      days: [],
      pending,
    };
  }
  /** @type {DayRow[]} */
  const rows = [];
  for (const date of window) {
    const row = byDate.get(date);
    if (row) {
      rows.push(row);
    }
  }
  const missingBootDays = rows.filter((d) => d.boots < 1).map((d) => d.date);
  const totals = rows.reduce(
    (acc, d) => {
      acc.boots += d.boots;
      acc.shutdowns += d.shutdowns;
      acc.bootFailures += d.bootFailures;
      acc.succeeded += d.tasks.succeeded;
      acc.failed += d.tasks.failed;
      acc.cancelled += d.tasks.cancelled;
      acc.timeout += d.tasks.timeout;
      return acc;
    },
    { boots: 0, shutdowns: 0, bootFailures: 0, succeeded: 0, failed: 0, cancelled: 0, timeout: 0 },
  );
  const summary =
    `启动 ${totals.boots} 次 / 关停 ${totals.shutdowns} 次 / boot 失败 ${totals.bootFailures} 次 · ` +
    `收口 成功${totals.succeeded} 失败${totals.failed} 取消${totals.cancelled} 超时${totals.timeout} · 未收口 ${pending}`;
  if (missingBootDays.length > 0) {
    return {
      code: CODE.ABSENT,
      verdict: "absent",
      headline: `缺勤 ✗ ${missingBootDays.join(" / ")} 没有运行时宿主启动（窗口 ${windowStart}..${windowEnd}）· ${summary}`,
      window,
      days: rows,
      totals,
      pending,
    };
  }
  return {
    code: CODE.PRESENT,
    verdict: "present",
    headline: `出勤 ✓ 最近 ${days} 天宿主每天都有运行时启动（${windowStart}..${windowEnd}）· ${summary}`,
    window,
    days: rows,
    totals,
    pending,
  };
}

/**
 * @param {StabilityResult} result
 * @param {boolean} json
 */
export function output(result, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  process.stdout.write(`[executor-host-stability] ${result.headline}\n`);
  for (const day of result.days) {
    const t = day.tasks;
    process.stdout.write(
      `  ${day.date} boots=${day.boots} shutdowns=${day.shutdowns} ` +
        `bootFailures=${day.bootFailures} tasks=成功${t.succeeded}/失败${t.failed}/` +
        `取消${t.cancelled}/超时${t.timeout}\n`,
    );
  }
}
