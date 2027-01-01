/**
 * agent-run-core.mjs —— AI 开发过程日志的**存储 / 脱敏 / 截断 / 聚合**内核（`pnpm dev:report` 的一半）。
 *
 * ## 它记什么、不记什么
 *
 * 记「可观察的开发过程」：阶段、工具名、命令与 cwd、退出码、耗时、改动文件、门禁与测试结果、
 * 重试、用户介入、大输出的引用、最终状态。**不记隐藏思维链** —— 那一层不可观察也不该落盘。
 *
 * ## 落点与保留
 *
 * `<检出根>/.tmp/agent-runs/<yyyy-mm-dd>/<run-id>.jsonl`（append-only）+ 同目录 `summary.md`。
 * `.tmp/` 原本就在 `.gitignore` 里（本机作业目录），所以日志**不进 Git 状态**、不污染受管资源。
 * 保留期默认 30 天，`pruneAgentRuns()` 按日期目录整目录清（报告侧只读，不自己删）。
 *
 * ## 四条硬约束（都在这一个文件里实现，调用方只转述）
 *
 *   1. **best-effort**：写日志失败只是少一行账，**绝不影响**被记账那一步的成败 ——
 *      一条记账线路变成必经之路，迟早有人为了它绕过它（与 pre-commit 耗时账同口径）。
 *   2. **脱敏**：敏感键（password / token / secret / cookie / authorization / apiKey …）的值、
 *      常见凭据形状（Bearer / sk- / ghp_ …）、URL 内嵌口令一律替换成 `***`；`.env` 类路径
 *      从文件清单里剔除。命中数进读数，不回显原值。
 *   3. **大输出只留截断 + 引用**：`truncateOutput()` 留前 N 字符预览 + 全文 sha256 + 字节数，
 *      整段不复制（预览也过同一道脱敏）。
 *   4. **三态**：读不出来的行 / 文件单独计数，绝不折成「0 条」或「绿」。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** run 日志根目录（相对检出根，`.tmp/` 已被 .gitignore 忽略）。 */
export const RUN_ROOT_REL = ".tmp/agent-runs";
/** 单次大输出保留的预览字符上限（超过即截断 + 记 sha256）。 */
export const OUTPUT_PREVIEW_LIMIT = 2000;
/** 默认保留天数（到期由 `pruneAgentRuns()` 整目录清）。 */
export const DEFAULT_KEEP_DAYS = 30;

/** 阶段词表（与工单里「理解/计划/编辑/门禁/测试/提交/PR/等待/收尾」一一对应）。 */
export const PHASES = [
  "understand",
  "plan",
  "edit",
  "gate",
  "test",
  "commit",
  "pr",
  "wait",
  "wrapup",
];

/** 门禁 / 测试结果的四态：「没跑」与「绿」分开（报告里不许把 unrun 读成 green）。 */
export const RESULTS = ["green", "red", "skip", "unrun"];

/** 敏感键名：命中即整值替换成 `***`。 */
const SENSITIVE_KEY_RE =
  /(?:^|[_.-])(?:pass(?:word|wd)?|passphrase|secret|token|api[_-]?key|apikey|cookie|authorization|credential|session[_-]?id|private[_-]?key|access[_-]?key|client[_-]?secret)(?:$|[_.-])/i;

/** 凭据形状（前缀锚定 / Bearer / URL 内嵌口令）：命中即整段替换（值不回显）。 */
const SECRET_SHAPES = [
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:sk|ghp|gho|ghs|ghr|github_pat|xox[baprs]|AKIA|hf)[-_A-Za-z0-9]{12,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:[a-z][a-z0-9+.-]*):\/\/[^/\s:@]+:[^/\s@]+@/gi,
];

/** 敏感路径：`.env` 一族不进文件清单（记了等于把「哪些密钥在盘上」写进日志）。 */
const SENSITIVE_PATH_RE =
  /(?:^|[/\\])(?:\.env(?:\.[^/\\]*)?|id_(?:rsa|ed25519)(?:\.pub)?|\.npmrc|\.netrc)$/;

/** 被剔除的键名 / 路径计数（读数用，只报数不回显）。 */
export function isSensitiveKey(/** @type {string} */ key) {
  return SENSITIVE_KEY_RE.test(key);
}

/** @param {string} rel */
export function isSensitivePath(rel) {
  return SENSITIVE_PATH_RE.test(rel);
}

/**
 * 文本脱敏：凭据形状整段替换，`KEY=value` 形态只在键名敏感时替换值。
 *
 * @param {string} text
 * @returns {{text: string, redactions: number}} 命中数（只报数量，不回显）
 */
export function redactText(text) {
  let out = String(text);
  let redactions = 0;
  for (const re of SECRET_SHAPES) {
    out = out.replace(re, () => {
      redactions += 1;
      return "***";
    });
  }
  out = out.replaceAll(
    /(?<key>[A-Za-z_][\w.-]*)\s*(?<sep>=|:)\s*(?<value>[^\s,;"'`]+)/g,
    (whole, key, sep, value) => {
      if (!isSensitiveKey(key) || value === "***") {
        return whole;
      }
      redactions += 1;
      return `${key}${sep}***`;
    },
  );
  return { text: out, redactions };
}

/**
 * 大输出截断：只留前 `limit` 字符 + 全文 sha256 + 字节数（整段不复制）。
 *
 * @param {string} text
 * @param {number} [limit]
 * @returns {{preview: string, bytes: number, sha256: string, truncated: boolean, redactions: number}}
 */
export function truncateOutput(text, limit = OUTPUT_PREVIEW_LIMIT) {
  const { text: clean, redactions } = redactText(text);
  const bytes = Buffer.byteLength(clean, "utf8");
  const sha256 = crypto.createHash("sha256").update(clean, "utf8").digest("hex");
  const cap = Number.isFinite(limit) && limit > 0 ? limit : OUTPUT_PREVIEW_LIMIT;
  if (clean.length <= cap) {
    return { preview: clean, bytes, sha256, truncated: false, redactions };
  }
  const dropped = clean.length - cap;
  return {
    preview: `${clean.slice(0, cap)}…[已截断 ${dropped} 字符；全文 sha256=${sha256}]`,
    bytes,
    sha256,
    truncated: true,
    redactions,
  };
}

/**
 * 事件归一：脱敏 + 剔除敏感键与 `.env` 路径（未声明的键不动，但字符串值一律过脱敏）。
 *
 * @param {Record<string, unknown>} raw
 * @returns {{event: Record<string, unknown>, redactions: number}}
 */
export function sanitizeEvent(raw) {
  let redactions = 0;
  /** @type {Record<string, unknown>} */
  const event = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isSensitiveKey(key)) {
      redactions += 1;
      continue;
    }
    if (typeof value === "string") {
      const clean = redactText(value);
      redactions += clean.redactions;
      event[key] = clean.text;
      continue;
    }
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
      const kept = value.filter((v) => !isSensitivePath(v));
      redactions += value.length - kept.length;
      event[key] = kept.map((v) => {
        const clean = redactText(v);
        redactions += clean.redactions;
        return clean.text;
      });
      continue;
    }
    event[key] = value;
  }
  return { event, redactions };
}

/**
 * 一次 run 的落盘路径。`runId` 的前 10 位就是日期目录（见 `newRunId`）。
 *
 * @param {string} root 检出根
 * @param {string} runId
 * @returns {{dir: string, jsonl: string, summary: string}}
 */
export function runPaths(root, runId) {
  const day = runId.slice(0, 10);
  const dir = path.join(root, RUN_ROOT_REL, day);
  return {
    dir,
    jsonl: path.join(dir, `${runId}.jsonl`),
    summary: path.join(dir, `${runId}.summary.md`),
  };
}

/**
 * 生成 run id：`<yyyy-mm-dd>-<HHmmss>-<4 hex>`（前 10 位 = 日期目录名）。
 *
 * @param {Date} [now]
 * @returns {string}
 */
export function newRunId(now = new Date()) {
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  const hms = iso.slice(11, 19).replaceAll(":", "");
  return `${day}-${hms}-${crypto.randomBytes(2).toString("hex")}`;
}

/**
 * 追加一行事件（append-only）。**best-effort**：失败只回 `{ok:false}`，绝不抛。
 *
 * @param {string} root
 * @param {string} runId
 * @param {Record<string, unknown>} event
 * @returns {{ok: boolean, redactions: number, reason?: string, file?: string}}
 */
export function appendEvent(root, runId, event) {
  const { event: clean, redactions } = sanitizeEvent(event);
  const { jsonl } = runPaths(root, runId);
  const line = `${JSON.stringify({ ts: new Date().toISOString(), runId, ...clean })}\n`;
  try {
    fs.mkdirSync(path.dirname(jsonl), { recursive: true });
    fs.appendFileSync(jsonl, line, "utf8");
    return { ok: true, redactions, file: jsonl };
  } catch (error) {
    return {
      ok: false,
      redactions,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 读一份 run 日志；半截行（上次写入被打断）跳过并计数 —— 跳过数进读数，不静默。
 *
 * @param {string} file
 * @returns {{events: Array<Record<string, unknown>>, broken: number}}
 */
export function readRunFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return { events: [], broken: 1 };
  }
  /** @type {Array<Record<string, unknown>>} */
  const events = [];
  let broken = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        events.push(/** @type {Record<string, unknown>} */ (parsed));
      } else {
        broken += 1;
      }
    } catch {
      broken += 1;
    }
  }
  return { events, broken };
}

/**
 * 列出保留期内的 run 日志文件（按日期目录名过滤，老的整目录不读）。
 *
 * @param {string} root
 * @param {{sinceDay?: string}} [opts] `yyyy-mm-dd`，含当天
 * @returns {string[]} 绝对路径（按文件名升序）
 */
export function listRunFiles(root, opts = {}) {
  const base = path.join(root, RUN_ROOT_REL);
  let dirs;
  try {
    dirs = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return [];
  }
  /** @type {string[]} */
  const out = [];
  for (const entry of dirs) {
    if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) {
      continue;
    }
    if (opts.sinceDay !== undefined && entry.name < opts.sinceDay) {
      continue;
    }
    const dir = path.join(base, entry.name);
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => n.endsWith(".jsonl")).sort()) {
      out.push(path.join(dir, name));
    }
  }
  return out;
}

/**
 * 「保留期前的那一天」：`now` 往前 `days` 天的 `yyyy-mm-dd`（UTC，与 run id 同一天口径）。
 *
 * @param {number} days
 * @param {Date} [now]
 * @returns {string}
 */
export function cutoffDay(days, now = new Date()) {
  const ms = now.getTime() - Math.max(0, days) * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * 保留期清理：整目录删掉早于 `cutoffDay` 的日期目录（连 summary.md 一起）。
 *
 * @param {string} root
 * @param {{keepDays?: number, now?: Date}} [opts]
 * @returns {{removed: string[], kept: number, reason?: string}}
 */
export function pruneAgentRuns(root, opts = {}) {
  const base = path.join(root, RUN_ROOT_REL);
  const keepDays = opts.keepDays ?? DEFAULT_KEEP_DAYS;
  const cutoff = cutoffDay(keepDays, opts.now ?? new Date());
  let dirs;
  try {
    dirs = fs.readdirSync(base, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { removed: [], kept: 0 };
    }
    return {
      removed: [],
      kept: 0,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  /** @type {string[]} */
  const removed = [];
  let kept = 0;
  for (const entry of dirs) {
    if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) {
      continue;
    }
    if (entry.name >= cutoff) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(path.join(base, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    } catch {
      kept += 1;
    }
  }
  return { removed, kept };
}
