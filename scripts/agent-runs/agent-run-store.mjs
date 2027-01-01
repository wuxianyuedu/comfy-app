/**
 * agent-run-store.mjs —— 一次 run 的**写侧**（开 run、记事件、收尾落 summary）。
 *
 * 写侧只有两件事：把事件归一（脱敏 / 剔除敏感路径 / 大输出截断）后 append-only 落盘，
 * 以及收尾时把 `summary.md` 写出来。**best-effort**：任何一步失败只回 `{ok:false, reason}`，
 * 绝不抛、绝不改调用方的退出码（与 `precommit-timing` 的记账线路同口径）。
 *
 * ## 谁在写（自动采集，不靠 AI 自觉写日记）
 *
 *   · `.githooks/pre-commit` 收尾的 `record_timing` 一格里加一行 —— 每次提交自动产生
 *     一条 `commit` / `gate` 事件，带暂存文件数、总墙钟、退出码、逐步耗时（门禁档位与结果
 *     从每个步骤的退出码推）。
 *   · `scripts/agent-hooks/run-log.mjs` —— 代理宿主的 PostToolUse 钩子（stdin 一份工具调用
 *     入参），把「工具名 / 命令 / cwd / 退出码 / 耗时」记成 `edit` / `gate` / `test` 事件。
 *   · `scripts/agent-runs/dev-report.mjs record` —— 人 / 脚本手工补录（计划、等待、收尾、
 *     用户介入、PR、关联单号）。
 *
 * 三处写的是**同一份 JSONL**、走同一个 `appendEvent`，所以读数只有一套。
 */
import fs from "node:fs";
import path from "node:path";

import {
  appendEvent,
  newRunId,
  runPaths,
  truncateOutput,
  OUTPUT_PREVIEW_LIMIT,
  PHASES,
} from "./agent-run-core.mjs";

export { PHASES };

/** 环境变量：显式指定本次 run id（同一任务的多条链路据此并到一份日志）。 */
export const RUN_ENV_KEY = "COMFY_AGENT_RUN";

/**
 * 一个日期目录下的 run 文件名（读不到 = 空数组，不是错误）。
 *
 * @param {string} dir
 * @returns {string[]}
 */
function readJsonlNames(dir) {
  try {
    return fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl"));
  } catch {
    return [];
  }
}

/**
 * 现有 run：先从环境变量取，再退到「今天最新的一份 run」（没有就新建）。
 *
 * 为什么退到「今天最新」：代理宿主的钩子与钩子里的 pre-commit 是**两次独立进程**，
 * 中间没有共同的内存；它们唯一能自动对齐的锚就是「当天最后一次建出来的 run」。
 *
 * @param {string} root
 * @param {{now?: Date | undefined, env?: Record<string, string | undefined> | undefined, create?: boolean | undefined}} [opts]
 * @returns {string | null} runId；`create:false` 且没有现成的回 `null`
 */
export function currentRunId(root, opts = {}) {
  const env = opts.env ?? process.env;
  const explicit = env[RUN_ENV_KEY];
  if (typeof explicit === "string" && explicit !== "") {
    return explicit;
  }
  const now = opts.now ?? new Date();
  const day = now.toISOString().slice(0, 10);
  const dir = runPaths(root, `${day}-000000-0000`).dir;
  const names = readJsonlNames(dir);
  if (names.length > 0) {
    const latest = names.sort().at(-1) ?? "";
    if (latest.endsWith(".jsonl")) {
      return latest.slice(0, -".jsonl".length);
    }
  }
  if (opts.create === false) {
    return null;
  }
  const id = newRunId(now);
  startRun(root, { runId: id, now });
  return id;
}

/**
 * 开一份 run：写一条 `phase: "plan"` 的起点事件（之后本 run 就出现在当日目录里）。
 *
 * @param {string} root
 * @param {{runId?: string | undefined, issue?: string | undefined, branch?: string | undefined, now?: Date | undefined, goal?: string | undefined}} [opts]
 * @returns {{ok: boolean, runId: string, reason?: string}}
 */
export function startRun(root, opts = {}) {
  const runId = opts.runId ?? newRunId(opts.now ?? new Date());
  const res = appendEvent(root, runId, {
    phase: "plan",
    name: "run-start",
    ...(opts.goal === undefined ? {} : { goal: opts.goal }),
    ...(opts.issue === undefined ? {} : { issue: opts.issue }),
    ...(opts.branch === undefined ? {} : { branch: opts.branch }),
  });
  if (res.ok) {
    return { ok: true, runId };
  }
  if (res.reason === undefined) {
    return { ok: false, runId };
  }
  return { ok: false, runId, reason: res.reason };
}

/**
 * 记一条事件：归一（脱敏 / 截断 / 剔除敏感键）后追加。**永不抛**。
 *
 * @param {string} root
 * @param {Record<string, unknown>} raw 至少要有 `phase`
 * @param {{runId?: string | undefined, now?: Date | undefined, output?: string | undefined, outputLimit?: number | undefined, env?: Record<string, string | undefined> | undefined}} [opts]
 * @returns {{ok: boolean, runId: string, redactions: number, truncated?: boolean, sha256?: string, reason?: string}}
 */
export function recordEvent(root, raw, opts = {}) {
  const runId = opts.runId ?? currentRunId(root, { now: opts.now, env: opts.env });
  if (runId === null) {
    return {
      ok: false,
      runId: "",
      redactions: 0,
      reason: "没有可用的 run（create:false 且当日无日志）",
    };
  }
  /** @type {Record<string, unknown>} */
  const event = { ...raw };
  const phase = typeof raw["phase"] === "string" ? raw["phase"] : "understand";
  event["phase"] = PHASES.includes(phase) ? phase : "understand";
  let truncated = false;
  let sha256 = "";
  if (typeof opts.output === "string") {
    const cut = truncateOutput(opts.output, opts.outputLimit ?? OUTPUT_PREVIEW_LIMIT);
    event["output"] = cut.preview;
    event["outputBytes"] = cut.bytes;
    event["outputSha256"] = cut.sha256;
    truncated = cut.truncated;
    sha256 = cut.sha256;
  }
  const res = appendEvent(root, runId, event);
  return {
    ok: res.ok,
    runId,
    redactions: res.redactions,
    truncated,
    sha256,
    ...(res.reason === undefined ? {} : { reason: res.reason }),
  };
}

/**
 * 收尾：记一条 `wrapup` 事件，并把 `summary.md` 写到同一目录。
 *
 * @param {string} root
 * @param {{runId?: string | undefined, status?: "success" | "failed" | "interrupted", renderSummary?: ((runId: string) => string) | undefined, now?: Date | undefined, env?: Record<string, string | undefined> | undefined}} [opts]
 * @returns {{ok: boolean, runId: string, summaryPath?: string, reason?: string}}
 */
export function finishRun(root, opts = {}) {
  const runId = opts.runId ?? currentRunId(root, { now: opts.now, env: opts.env });
  if (runId === null) {
    return { ok: false, runId: "", reason: "没有可用的 run" };
  }
  const status = opts.status ?? "success";
  const res = appendEvent(root, runId, { phase: "wrapup", name: "run-end", status });
  if (!res.ok) {
    if (res.reason === undefined) {
      return { ok: false, runId };
    }
    return { ok: false, runId, reason: res.reason };
  }
  if (typeof opts.renderSummary !== "function") {
    return { ok: true, runId };
  }
  const { summary } = runPaths(root, runId);
  try {
    fs.mkdirSync(path.dirname(summary), { recursive: true });
    fs.writeFileSync(summary, opts.renderSummary(runId), "utf8");
    return { ok: true, runId, summaryPath: summary };
  } catch (error) {
    return { ok: false, runId, reason: error instanceof Error ? error.message : String(error) };
  }
}
