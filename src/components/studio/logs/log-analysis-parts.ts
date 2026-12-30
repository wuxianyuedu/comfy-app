import { isRecord } from "~/lib/is-record";
import type { LogEntry, LogLevel, LogOriginFilter } from "./log-types";
import { logEntryKey } from "./log-timeline";

function serializeRecordLike(value: Record<string, unknown>): string | null {
  const stack = value["stack"];
  if (typeof stack !== "string") {
    return null;
  }
  const head = typeof value["message"] === "string" ? value["message"] : JSON.stringify(value);
  return `${head}\n${stack}`;
}

export function serializeOne(a: unknown): string {
  if (typeof a === "string") {
    return a;
  }
  if (typeof a === "number" || typeof a === "boolean") {
    return String(a);
  }
  if (a === undefined) {
    return "undefined";
  }
  if (a === null) {
    return "null";
  }
  if (a instanceof Error) {
    return a.stack !== undefined && a.stack !== ""
      ? `${a.name}: ${a.message}\n${a.stack}`
      : `${a.name}: ${a.message}`;
  }
  // 保留可能来自序列化错误对象的类栈字符串。
  if (isRecord(a)) {
    const recordLike = serializeRecordLike(a);
    if (recordLike !== null) {
      return recordLike;
    }
  }
  try {
    return JSON.stringify(a, null, 2);
  } catch {
    return typeof a === "bigint" ? String(a) : "";
  }
}

/**
 * 按**行身份**挑出代表行：同一条日志被多路读到、时间线上落成多份时只留第一份；视图去重只折叠长成一样的连续行，副本行长在 `origin` 上。
 * 但**数字**不同：`all` 按身份计一次，逐来源各按自己文件条数计（与 `computeFiltered` 逐条对齐）。
 * 守恒只在每个来源内部成立，跨来源相加≠全部来源，界面必须分开摆。 */
export function dedupeByIdentity(
  logs: Array<LogEntry>,
  origin: LogOriginFilter = "all",
): Array<LogEntry> {
  if (origin !== "all") {
    return logs;
  }
  const seen = new Set<string>();
  const out: Array<LogEntry> = [];
  for (const entry of logs) {
    const key = logEntryKey(entry);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(entry);
  }
  return out;
}

export function parseLogLevel(level: string): LogLevel {
  switch (level.toLowerCase()) {
    case "error": {
      return "error";
    }
    case "warn":
    case "warning": {
      return "warn";
    }
    case "debug": {
      return "debug";
    }
    default: {
      return "info";
    }
  }
}

/* ── console 的 printf 风格占位符 ────────────────────────────────────────
 * `console.error("… %s …", value)` 的 `%s` 是格式占位符而非日志内容，浏览器/Node 会换成实参；
 * 面板按 " " 拼接全部实参，成了「模板 + `%s` 原样 + 实参缀尾巴」，真正要说的「哪个 key 重复」
 * 被隔在 150 字符外（相关记录）。只认 `%s`/`%d`/`%i`/`%o`/`%O`/`%c`/`%%`；`%c` 必须吃掉
 * （tRPC loggerLink 逐帧样式参数）。噪判据看 `args[0]` 原串、不受展开影响——过滤认原始形态。 */

/** 占位符 → 消费一个实参的方式；`drop` 表示消费但不进正文（`%c` 的样式表）。 */
export const PLACEHOLDER_KINDS: Record<string, "text" | "number" | "object" | "drop"> = {
  s: "text",
  d: "number",
  i: "number",
  f: "number",
  o: "object",
  O: "object",
  c: "drop",
};
