#!/usr/bin/env node
/**
 * run-log.mjs —— 代理宿主的 **PostToolUse 钩子**：把每次工具调用记成一条开发过程事件。
 *
 * ## 为什么是钩子、不是让 AI 写日记
 *
 * 「AI 开发过程是黑盒」这件事的修法是**机械采集**：工具层每一次调用都是一个可观察事实
 * （工具名 / 命令 / cwd / 退出码 / 耗时），由宿主在事后回调里自动落到本机 JSONL ——
 * 靠 AI 自觉写日记必然漏记、美化、格式漂移。本钩子**只记可观察行为**，不记隐藏思维链。
 *
 * ## 它只做一件事，且 fail-open
 *
 * 读 stdin 的 PostToolUse 入参 → 归一成一条事件 → 交给
 * `scripts/agent-runs/agent-run-store.mjs` 的 `recordEvent()`（脱敏 / 大输出截断 / 追加写）。
 * **永远退 0**：记账线路不该把工具调用拦下来（同 `sleep-guard.mjs` 的 fail-open 口径 ——
 * 它拦 sleep 是另一件事，本文件什么都不拦）。
 *
 * ## 阶段归类（可观察事实 → 九阶段词表）
 *
 *   · 编辑类工具（Edit / Write / MultiEdit / NotebookEdit / apply_patch）→ `edit`
 *   · 命令里出现 vitest / playwright / test 脚本 → `test`
 *   · 命令里出现 lint / tsc / `scripts/gates/` / `pnpm check` → `gate`
 *   · `git commit` → `commit`；`git push` / `cnb pulls` → `pr`
 *   · 其余命令与工具 → `understand`
 *
 * 没给退出码时**不猜**（`exitCode` 省略），事件里只留在场的字段。
 *
 * 用法（宿主配置，人不手敲）：宿主把 PostToolUse 的 JSON 从 stdin 喂进来。
 */
import path from "node:path";
import process from "node:process";

import { repoRoot } from "../lib/git.mjs";
import { OUTPUT_PREVIEW_LIMIT } from "../agent-runs/agent-run-core.mjs";
import { recordEvent } from "../agent-runs/agent-run-store.mjs";

/** 编辑类工具名（大小写不敏感）。 */
const EDIT_TOOLS = new Set([
  "edit",
  "write",
  "multiedit",
  "notebookedit",
  "apply_patch",
  "create_file",
  "str_replace_editor",
]);

/**
 * 命令 → 阶段（按「看清它到底在干什么」的顺序排，先 match 先用）。
 * @param {string} command
 * @returns {string}
 */
export function phaseOfCommand(command) {
  const cmd = String(command);
  if (/\bgit\b[^\n]*\bcommit\b/.test(cmd)) {
    return "commit";
  }
  if (/\bgit\b[^\n]*\bpush\b/.test(cmd) || /\bcnb\b[^\n]*\bpulls?\b/.test(cmd)) {
    return "pr";
  }
  if (/\b(?:vitest|playwright|jest)\b/.test(cmd) || /\btest(?::[\w:-]+)?\b/.test(cmd)) {
    return "test";
  }
  if (
    /\b(?:oxlint|tsc|eslint)\b/.test(cmd) ||
    /scripts[\\/]gates[\\/]/.test(cmd) ||
    /\bpnpm\b[^\n]*\bcheck\b/.test(cmd)
  ) {
    return "gate";
  }
  if (/\bship:wait\b/.test(cmd)) {
    return "wait";
  }
  return "understand";
}

/**
 * 阶段归类：编辑类工具恒 `edit`，命令类看命令，其余 `understand`。
 *
 * @param {string} toolName
 * @param {string} command
 * @returns {string}
 */
export function phaseOf(toolName, command) {
  if (EDIT_TOOLS.has(String(toolName).toLowerCase())) {
    return "edit";
  }
  if (String(command) !== "") {
    return phaseOfCommand(command);
  }
  return "understand";
}

/**
 * 从工具回调的响应里取退出码：认 `exit_code` / `exitCode` / `status`（数字）。
 * 取不到就返回 `undefined` —— 「没给」与「0」分开。
 *
 * @param {unknown} response
 * @returns {number | undefined}
 */
export function exitCodeOf(response) {
  if (response === null || typeof response !== "object") {
    return undefined;
  }
  for (const key of ["exit_code", "exitCode", "status"]) {
    const value = /** @type {Record<string, unknown>} */ (response)[key];
    if (typeof value === "number" && Number.isInteger(value)) {
      return value;
    }
  }
  return undefined;
}

/**
 * 入参 → 事件（纯函数，便于用例直接喂形状）。
 *
 * @param {unknown} payload PostToolUse 入参
 * @returns {{event: Record<string, unknown>, output: string} | null} 认不出入参时回 `null`
 */
export function eventOf(payload) {
  if (payload === null || typeof payload !== "object") {
    return null;
  }
  const p = /** @type {Record<string, unknown>} */ (payload);
  const toolName = typeof p["tool_name"] === "string" ? p["tool_name"] : "";
  const input =
    p["tool_input"] !== null && typeof p["tool_input"] === "object"
      ? /** @type {Record<string, unknown>} */ (p["tool_input"])
      : {};
  const command = typeof input["command"] === "string" ? input["command"] : "";
  const cwd =
    typeof input["cwd"] === "string" ? input["cwd"] : typeof p["cwd"] === "string" ? p["cwd"] : "";
  const response = p["tool_response"];
  const exitCode = exitCodeOf(response);
  const durationMs =
    typeof p["duration_ms"] === "number" && Number.isFinite(p["duration_ms"])
      ? p["duration_ms"]
      : undefined;
  /** @type {Record<string, unknown>} */
  const event = {
    phase: phaseOf(toolName, command),
    name: toolName === "" ? "(未知工具)" : toolName,
    tool: toolName,
  };
  if (command !== "") {
    event["command"] = command;
  }
  if (cwd !== "") {
    event["cwd"] = cwd;
  }
  if (exitCode !== undefined) {
    event["exitCode"] = exitCode;
    event["result"] = exitCode === 0 ? "green" : "red";
  }
  if (durationMs !== undefined) {
    event["durationMs"] = Math.round(durationMs);
  }
  const output =
    typeof response === "string"
      ? response
      : response !== null && typeof response === "object"
        ? JSON.stringify(response)
        : "";
  return { event, output };
}

/**
 * 钩子入口：读 stdin → 记一条事件 → 退 0（fail-open，永不拦）。失败只走 stderr 一行。
 *
 * @param {{readStdin?: () => Promise<string>, log?: (s: string) => void, root?: string}} [io]
 * @returns {Promise<number>} 恒 0
 */
export async function main(io = {}) {
  const readStdin =
    io.readStdin ??
    (async () => {
      const chunks = [];
      for await (const chunk of process.stdin) {
        chunks.push(chunk);
      }
      return chunks.join("");
    });
  const log = io.log ?? ((s) => process.stderr.write(`${s}\n`));
  let payload;
  try {
    const raw = await readStdin();
    payload = raw === "" ? null : JSON.parse(raw);
  } catch {
    /* 入参读不出来 ⇒ 放行（fail-open，见文件头）。 */
    return 0;
  }
  const built = eventOf(payload);
  if (built === null) {
    return 0;
  }
  try {
    const root = io.root ?? repoRoot(import.meta.dirname);
    const res = recordEvent(root, built.event, {
      output: built.output,
      outputLimit: OUTPUT_PREVIEW_LIMIT,
    });
    if (!res.ok) {
      log(`[run-log] 这一条事件没记上（${res.reason ?? "未知原因"}）—— 不影响工具调用`);
    }
  } catch (error) {
    log(
      `[run-log] 记账失败：${error instanceof Error ? error.message : String(error)} —— 不影响工具调用`,
    );
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().then((code) => {
    process.exit(code);
  });
}
