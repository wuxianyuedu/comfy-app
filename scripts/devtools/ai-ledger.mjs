/**
 * ai-ledger.mjs —— AI 任务过程账本（事件追加、脱敏、摘要与读取）。
 *
 * 落盘位置固定在被 .gitignore 忽略的 `.workbuddy/` 下：
 *   `.workbuddy/tasks/<taskId>/contract.json`   任务合同
 *   `.workbuddy/runs/<taskId>/events.jsonl`     追加式事件账本
 *   `.workbuddy/runs/<taskId>/summary.json`     聚合摘要
 *
 * 隐私与体积边界：
 *   · 只落本地、默认不入库；
 *   · 不存原始对话，键名命中密钥形态的值统一替换为 [REDACTED]；
 *   · 单事件序列化后超过 8KB 时丢弃 data 只留摘要，单文件超过 5MB 轮转一份 .1 备份。
 */
import fs from "node:fs";
import path from "node:path";

import { mainCheckoutRoot } from "../lib/git.mjs";

export const EVENT_TYPES = Object.freeze([
  "task_created",
  "contract",
  "context_loaded",
  "plan",
  "command",
  "files_changed",
  "verification",
  "failure",
  "retry",
  "decision",
  "human_intervention",
  "issue_filed",
  "pr",
  "ci",
  "merged",
  "submitted",
  "finished",
]);

export const MAX_EVENT_BYTES = 8 * 1024;
export const MAX_EVENTS_FILE_BYTES = 5 * 1024 * 1024;
const REDACTED = "[REDACTED]";
const SECRET_KEY =
  /(?:token|secret|password|passwd|authorization|cookie|api[_-]?key|private[_-]?key)/i;
const TOKEN_SHAPE =
  /\b(?:sk|ghp|gho|ghu|ghs|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b|\bBearer\s+[A-Za-z0-9._-]{12,}\b|\b(?:token|secret|password|api[_-]?key)=[^\s"']+/gi;
const SAFE_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} taskId
 * @returns {string}
 */
export function assertTaskId(taskId) {
  if (typeof taskId !== "string" || !SAFE_TASK_ID.test(taskId)) {
    throw new Error(`任务 id 只能由字母、数字、点、下划线与连字符组成：${String(taskId)}`);
  }
  return taskId;
}

const taskRootCache = new Map();

/**
 * 任务合同与事件账本固定落在主检出的 `.workbuddy/` 下。
 *
 * 在隔离 worktree 里执行 `ai:brief` / `ai:verify` / `ai:submit` 时，传入的 root 是
 * worktree 根；这里统一解析回主检出根，避免同一任务在 worktree 里另写一份账本。
 * 非 git 目录（用例夹具）沿用传入 root。
 *
 * @param {string} root
 * @returns {string}
 */
export function resolveTaskRoot(root) {
  const key = path.resolve(root);
  const cached = taskRootCache.get(key);
  if (cached) {
    return cached;
  }
  const resolved = mainCheckoutRoot(key) ?? key;
  taskRootCache.set(key, resolved);
  return resolved;
}

/** @param {string} root */
export function tasksRoot(root) {
  return path.join(resolveTaskRoot(root), ".workbuddy", "tasks");
}

/** @param {string} root @param {string} taskId */
export function contractPath(root, taskId) {
  return path.join(tasksRoot(root), assertTaskId(taskId), "contract.json");
}

/** @param {string} root */
export function runsRoot(root) {
  return path.join(resolveTaskRoot(root), ".workbuddy", "runs");
}

/** @param {string} root */
export function archiveRoot(root) {
  return path.join(resolveTaskRoot(root), ".workbuddy", "archive");
}

/** @param {string} root */
export function reportsRoot(root) {
  return path.join(resolveTaskRoot(root), ".workbuddy", "reports");
}

/** @param {string} root @param {string} taskId */
export function taskRunDir(root, taskId) {
  return path.join(runsRoot(root), assertTaskId(taskId));
}

/** @param {string} root @param {string} taskId */
export function eventsPath(root, taskId) {
  return path.join(taskRunDir(root, taskId), "events.jsonl");
}

/** @param {string} root @param {string} taskId */
export function summaryPath(root, taskId) {
  return path.join(taskRunDir(root, taskId), "summary.json");
}

/**
 * 把文本里的凭据形状替换为占位符；不记录原始值。
 *
 * @param {string} text
 * @returns {string}
 */
export function redactText(text) {
  return text.replaceAll(TOKEN_SHAPE, (match) => {
    if (/^Bearer\s/i.test(match)) {
      return "Bearer [REDACTED]";
    }
    const key = match.includes("=") ? match.slice(0, match.indexOf("=") + 1) : "";
    return `${key}${REDACTED}`;
  });
}

/**
 * 截断超长文本，避免单个事件把账本撑大。
 *
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function clip(text, max) {
  return text.length > max ? `${text.slice(0, max)}…（已截断）` : text;
}

/**
 * 递归收窄待落盘数据：抹掉密钥键、截断长字符串、限制层级与数组长度。
 *
 * @param {unknown} value
 * @param {number} depth
 * @returns {unknown}
 */
export function sanitizeValue(value, depth = 0) {
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return clip(redactText(value), 1000);
  }
  if (depth >= 4) {
    return "[truncated]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (isRecord(value)) {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 50)) {
      out[key] = SECRET_KEY.test(key) ? REDACTED : sanitizeValue(item, depth + 1);
    }
    return out;
  }
  return clip(redactText(String(value)), 1000);
}

/**
 * 规范化一条事件；类型必须在白名单内。
 *
 * @param {string} taskId
 * @param {{type: string, stage?: string, result?: string, summary?: string,
 *   evidence?: string | null, data?: unknown}} input
 * @param {Date} [now]
 * @returns {Record<string, unknown>}
 */
export function buildEvent(taskId, input, now = new Date()) {
  assertTaskId(taskId);
  if (!EVENT_TYPES.includes(input.type)) {
    throw new Error(`未知事件类型：${input.type}`);
  }
  const event = {
    ts: now.toISOString(),
    type: input.type,
    taskId,
    stage: clip(redactText(String(input.stage ?? input.type)), 80),
    result: clip(redactText(String(input.result ?? "info")), 40),
    summary: clip(redactText(String(input.summary ?? "")), 500),
    evidence: input.evidence ? clip(redactText(String(input.evidence)), 500) : null,
    data: sanitizeValue(input.data ?? null),
  };
  if (Buffer.byteLength(JSON.stringify(event), "utf8") > MAX_EVENT_BYTES) {
    event.data = { truncated: true };
    event.summary = clip(String(event.summary), 200);
  }
  return event;
}

/**
 * 读取 JSON 文件并按对象返回；读不到 / 不是对象时返回 null。
 *
 * @param {string} file
 * @returns {Record<string, unknown> | null}
 */
export function readJsonRecord(file) {
  try {
    const parsed = /** @type {unknown} */ (JSON.parse(fs.readFileSync(file, "utf8")));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 读取某任务的事件（读不到返回空数组；损坏行跳过，不把整本账拖死）。
 *
 * @param {string} root
 * @param {string} taskId
 * @returns {Array<Record<string, unknown>>}
 */
export function readEvents(root, taskId) {
  const file = eventsPath(root, taskId);
  const rotated = path.join(taskRunDir(root, taskId), "events.1.jsonl");
  const lines = [];
  for (const source of [rotated, file]) {
    if (!fs.existsSync(source)) {
      continue;
    }
    lines.push(...fs.readFileSync(source, "utf8").split(/\r?\n/));
  }
  /** @type {Array<Record<string, unknown>>} */
  const events = [];
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    try {
      const parsed = /** @type {unknown} */ (JSON.parse(line));
      if (isRecord(parsed)) {
        events.push(parsed);
      }
    } catch {
      /* 损坏行跳过：单行写坏不应让整本账本读不出来 */
    }
  }
  return events;
}

/**
 * @param {string} root
 * @param {Array<Record<string, unknown>>} events
 * @returns {Record<string, unknown>}
 */
export function summarizeEvents(root, events) {
  /** @type {Record<string, number>} */
  const byType = {};
  /** @type {Record<string, number>} */
  const gateFailures = {};
  /** @type {Record<string, number>} */
  const failureReasons = {};
  let retries = 0;
  let ciRoundTrips = 0;
  let humanInterventions = 0;
  let issuesFiled = 0;
  let verificationTotal = 0;
  let verificationPass = 0;
  let verificationFail = 0;
  let firstRed = null;
  let status = "unknown";
  for (const event of events) {
    const type = String(event["type"] ?? "unknown");
    byType[type] = (byType[type] ?? 0) + 1;
    if (type === "retry") {
      retries += 1;
    } else if (type === "ci") {
      ciRoundTrips += 1;
    } else if (type === "human_intervention") {
      humanInterventions += 1;
    } else if (type === "issue_filed") {
      issuesFiled += 1;
    } else if (type === "verification") {
      verificationTotal += 1;
      const result = String(event["result"] ?? "");
      if (result === "pass") {
        verificationPass += 1;
        status = "verified";
      } else if (result === "fail") {
        verificationFail += 1;
        status = "red";
        firstRed ??= String(event["summary"] ?? "验证失败");
      }
      const data = isRecord(event["data"]) ? event["data"] : {};
      const gates = Array.isArray(data["gates"]) ? data["gates"] : [];
      for (const gate of gates) {
        if (isRecord(gate) && gate["status"] === "fail") {
          const id = String(gate["id"] ?? "unknown");
          gateFailures[id] = (gateFailures[id] ?? 0) + 1;
        }
      }
    } else if (type === "failure") {
      const reason = String(event["summary"] ?? "未命名失败");
      failureReasons[reason] = (failureReasons[reason] ?? 0) + 1;
      firstRed ??= reason;
      status = "red";
    } else if (type === "merged") {
      status = "merged";
    } else if (type === "pr" || type === "submitted") {
      status = "submitted";
    } else if (type === "finished") {
      status = status === "merged" ? "merged" : status === "unknown" ? "finished" : status;
    } else if (type === "task_created" || type === "contract") {
      status = status === "unknown" ? "started" : status;
    }
  }
  const timestamps = events
    .map((event) => Date.parse(String(event["ts"] ?? "")))
    .filter((ts) => Number.isFinite(ts));
  const firstTs = timestamps.length > 0 ? Math.min(...timestamps) : null;
  const lastTs = timestamps.length > 0 ? Math.max(...timestamps) : null;
  const taskId = path.basename(taskRunDir(root, String(events[0]?.["taskId"] ?? "unknown")));
  return {
    version: 1,
    taskId,
    updatedAt: new Date().toISOString(),
    eventCount: events.length,
    firstTs: firstTs === null ? null : new Date(firstTs).toISOString(),
    lastTs: lastTs === null ? null : new Date(lastTs).toISOString(),
    durationMs: firstTs === null || lastTs === null ? 0 : lastTs - firstTs,
    status,
    counts: {
      byType,
      retries,
      ciRoundTrips,
      humanInterventions,
      issuesFiled,
      failures: Object.values(failureReasons).reduce((sum, n) => sum + n, 0),
    },
    verification: {
      total: verificationTotal,
      pass: verificationPass,
      fail: verificationFail,
    },
    gateFailures: Object.entries(gateFailures)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([id, count]) => ({ id, count })),
    failureReasons: Object.entries(failureReasons)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([reason, count]) => ({ reason, count })),
    firstRed,
  };
}

/**
 * 追加一条事件并刷新 summary.json；返回实际落盘的事件。
 *
 * @param {string} root
 * @param {string} taskId
 * @param {{type: string, stage?: string, result?: string, summary?: string,
 *   evidence?: string | null, data?: unknown}} input
 * @param {{now?: Date}} [options]
 * @returns {Record<string, unknown>}
 */
export function appendEvent(root, taskId, input, options = {}) {
  const now = options.now ?? new Date();
  const event = buildEvent(taskId, input, now);
  const dir = taskRunDir(root, taskId);
  fs.mkdirSync(dir, { recursive: true });
  const file = eventsPath(root, taskId);
  if (fs.existsSync(file) && fs.statSync(file).size > MAX_EVENTS_FILE_BYTES) {
    const rotated = path.join(dir, "events.1.jsonl");
    if (fs.existsSync(rotated)) {
      fs.rmSync(rotated, { force: true });
    }
    fs.renameSync(file, rotated);
  }
  fs.appendFileSync(file, `${JSON.stringify(event)}\n`, "utf8");
  writeSummary(root, taskId, { now });
  return event;
}

/**
 * 根据当前事件重算并写入摘要。
 *
 * @param {string} root
 * @param {string} taskId
 * @param {{now?: Date}} [options]
 * @returns {Record<string, unknown>}
 */
export function writeSummary(root, taskId, options = {}) {
  const events = readEvents(root, taskId);
  const summary = summarizeEvents(root, events);
  if (options.now) {
    summary["updatedAt"] = options.now.toISOString();
  }
  summary["taskId"] = assertTaskId(taskId);
  const file = summaryPath(root, taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  return summary;
}

/**
 * @param {string} root
 * @param {string} taskId
 * @returns {Record<string, unknown> | null}
 */
export function readSummary(root, taskId) {
  return readJsonRecord(summaryPath(root, taskId));
}

/**
 * @param {string} root
 * @param {string} taskId
 * @returns {Record<string, unknown> | null}
 */
export function readContract(root, taskId) {
  return readJsonRecord(contractPath(root, taskId));
}

/**
 * @param {string} root
 * @param {Record<string, unknown>} contract
 * @returns {string}
 */
export function writeContract(root, contract) {
  const taskId = assertTaskId(String(contract["taskId"] ?? ""));
  const file = contractPath(root, taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(contract, null, 2)}\n`, "utf8");
  return file;
}

/**
 * 列出有合同的任务 id。
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listTaskIds(root) {
  const dir = tasksRoot(root);
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
