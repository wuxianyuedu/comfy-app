#!/usr/bin/env node
/**
 * 执行器宿主的稳定性出勤读数（按 `check:daily-attendance` 的三态形状）。
 *
 * 判什么：最近 N 个自然日（默认 3 天）里，执行宿主是否每天至少启动过一次
 * （`executor-host.log` 的 `boot pid=... mode=runtime`），并把 host 片任务的
 * 收口情况（成功 / 失败 / 取消 / 超时 / 未收口）一并念出来。宿主中途退出由
 * 监督者立即重启并把重启写进同一份日志，这里只读日志与任务表，不另造事件表。
 *
 * 三态退码（与 `check:daily-attendance` 同口径）：
 *  0 出勤：窗口内每天都有运行时宿主启动；
 *  1 缺勤：日志覆盖窗口，但至少有一天没有运行时宿主启动；
 *  2 没结论：没有宿主日志 / 日志没盖满窗口 / 任务库读不到 / 参数不合法。
 *
 * 用法：
 *   pnpm check:executor-host-stability
 *   pnpm check:executor-host-stability --days 3 --json
 *   node scripts/gates/check-executor-host-stability.mjs --from <快照.json> --now <ISO 时刻>
 *
 * `--from` 离线快照形状：`{ coverageStart, days: [{ date, boots, shutdowns,
 * bootFailures, tasks: { succeeded, failed, cancelled, timeout } }], pending }`。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  CODE,
  evaluate,
  output,
  parseSnapshot,
  buildSnapshot,
  readHostTasks,
  readLogEvents,
  windowDates,
} from "./executor-host-stability-parts.mjs";
import { scriptArgs } from "../lib/cli.mjs";

const DEFAULT_DAYS = 3;

/**
 * @param {Array<string>} argv
 * @returns {{days:number, root:string, db:string|null, from:string|null, now:string|null, json:boolean}}
 */
function parseArgs(argv) {
  /** @type {{days:number, root:string, db:string|null, from:string|null, now:string|null, json:boolean}} */
  const out = {
    days: DEFAULT_DAYS,
    root: process.cwd(),
    db: null,
    from: null,
    now: null,
    json: false,
  };
  const valueFlags = new Set(["--days", "--root", "--db", "--from", "--now"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--json") {
      out.json = true;
      continue;
    }
    if (!valueFlags.has(arg)) {
      throw new Error(`不认识的参数：${arg}`);
    }
    const value = argv[i + 1] ?? "";
    if (value === "") {
      throw new Error(`${arg} 缺参数值`);
    }
    i += 1;
    if (arg === "--days") {
      const days = Number.parseInt(value, 10);
      if (!Number.isInteger(days) || days < 1 || days > 30) {
        throw new Error("--days 须为 1..30 的整数");
      }
      out.days = days;
    } else if (arg === "--root") {
      out.root = path.resolve(value);
    } else if (arg === "--db") {
      out.db = path.resolve(value);
    } else if (arg === "--from") {
      out.from = path.resolve(value);
    } else {
      out.now = value;
    }
  }
  return out;
}

/**
 * @param {string} headline
 * @param {boolean} json
 * @param {string[]} [window]
 * @returns {never}
 */
function emitNoVerdict(headline, json, window = []) {
  output(
    { code: CODE.NO_VERDICT, verdict: "unknown", headline, window, days: [], pending: 0 },
    json,
  );
  process.exit(CODE.NO_VERDICT);
}

/** @returns {ReturnType<typeof parseArgs>} */
function readArgs() {
  try {
    return parseArgs(scriptArgs());
  } catch (error) {
    return emitNoVerdict(
      `未校验 ? ${error instanceof Error ? error.message : String(error)}`,
      false,
    );
  }
}

function main() {
  const args = readArgs();
  const now = args.now === null ? new Date() : new Date(args.now);
  if (Number.isNaN(now.getTime())) {
    emitNoVerdict(`未校验 ? --now 不是合法时刻：${args.now}`, args.json);
  }
  if (args.from !== null) {
    /** @type {unknown} */
    let snapshot;
    try {
      snapshot = JSON.parse(fs.readFileSync(args.from, "utf8"));
    } catch (error) {
      emitNoVerdict(
        `未校验 ? 快照读不到：${error instanceof Error ? error.message : String(error)}`,
        args.json,
      );
    }
    const result = evaluate(parseSnapshot(snapshot), { now, days: args.days });
    output(result, args.json);
    process.exit(result.code);
  }
  const { events } = readLogEvents([path.join(args.root, "log")]);
  if (events.length === 0) {
    emitNoVerdict(
      "未校验 ? 找不到运行时宿主日志（log/**/executor-host.log 无 boot 记录）",
      args.json,
      windowDates(now, args.days),
    );
  }
  const tasks = readHostTasks(args.db ?? path.join(args.root, "db.sqlite"));
  if (!tasks.ok) {
    emitNoVerdict(`未校验 ? ${tasks.reason}`, args.json, windowDates(now, args.days));
  }
  const snapshot = buildSnapshot({ events, tasks: tasks.rows, now, days: args.days });
  const result = evaluate(snapshot, { now, days: args.days });
  output(result, args.json);
  process.exit(result.code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main();
}
