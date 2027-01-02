#!/usr/bin/env node
/**
 * ai-finish.mjs —— AI 任务收尾闭环（`pnpm ai:finish`）。
 *
 * 收尾动作：追加 `finished` 事件 → 把合同、事件账本、摘要与 PR 正文归档到
 * `.workbuddy/archive/<taskId>/` → 清理该任务的隔离 worktree（可用 `--keep-worktree` 保留）
 * → 按显式旗标走 `ship --close-issue` 关单。归档只写本地忽略目录，不动仓库内容。
 *
 * 用法：
 *   pnpm ai:finish --id <taskId> [--keep-worktree] [--close-issue] [--dry-run] [--json]
 *   `pnpm ai:finish --help`
 *
 * 退出码：0 = 收尾完成；1 = 清理或关单失败；2 = 合同/参数不成立。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { runGateStep } from "../lib/proc.mjs";
import {
  appendEvent,
  archiveRoot,
  contractPath,
  eventsPath,
  readContract,
  readEvents,
  resolveTaskRoot,
  summaryPath,
  writeContract,
} from "./ai-ledger.mjs";

const TAG = "[ai:finish]";
const ROOT = repoRoot(import.meta.dirname);

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--keep-worktree", "--close-issue", "--dry-run"],
    value: ["--id"],
    positionals: true,
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    keepWorktree: parsed.flags.has("--keep-worktree"),
    closeIssue: parsed.flags.has("--close-issue"),
    dryRun: parsed.flags.has("--dry-run"),
    id: parsed.values["--id"] ?? parsed.positionals.at(0) ?? "",
    unknown: parsed.unknown,
  };
}

/**
 * 收尾归档：复制台账文件并写 manifest；返回实际归档的文件列表。
 *
 * @param {{root: string, taskId: string, contract: Record<string, unknown>,
 *   now?: Date}} input
 * @returns {{dir: string, files: string[], manifest: Record<string, unknown>}}
 */
export function archiveTask(input) {
  const root = resolveTaskRoot(input.root);
  const taskId = input.taskId;
  const dir = path.join(archiveRoot(input.root), taskId);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [
    { name: "contract.json", source: contractPath(input.root, taskId) },
    { name: "events.jsonl", source: eventsPath(input.root, taskId) },
    { name: "summary.json", source: summaryPath(input.root, taskId) },
    {
      name: "pr-body.md",
      source: path.join(path.dirname(eventsPath(input.root, taskId)), "pr-body.md"),
    },
    {
      name: "commit-message.txt",
      source: path.join(path.dirname(eventsPath(input.root, taskId)), "commit-message.txt"),
    },
  ];
  /** @type {string[]} */
  const files = [];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate.source)) {
      fs.copyFileSync(candidate.source, path.join(dir, candidate.name));
      files.push(candidate.name);
    }
  }
  const events = readEvents(root, taskId);
  const manifest = {
    version: 1,
    taskId,
    archivedAt: (input.now ?? new Date()).toISOString(),
    status: String(input.contract["status"] ?? "finished"),
    risk: String(input.contract["risk"] ?? ""),
    issue: input.contract["issue"] ?? null,
    eventCount: events.length,
    files,
  };
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return { dir, files: [...files, "manifest.json"], manifest };
}

/**
 * @param {{root: string, worktree: string}} input
 * @returns {{attempted: boolean, ok: boolean, code: number, reason: string}}
 */
export function removeTaskWorktree(input) {
  const mainRoot = resolveTaskRoot(input.root);
  const target = path.resolve(mainRoot, input.worktree);
  if (!fs.existsSync(target)) {
    return { attempted: false, ok: true, code: 0, reason: "worktree 已不在磁盘上" };
  }
  if (path.resolve(target) === path.resolve(mainRoot)) {
    return { attempted: false, ok: false, code: 2, reason: "目标是主检出根，拒绝删除" };
  }
  const script = path.join(mainRoot, "scripts", "devtools", "worktree-remove.mjs");
  if (!fs.existsSync(script)) {
    return { attempted: true, ok: false, code: 2, reason: `找不到工作树清理脚本：${script}` };
  }
  try {
    process.chdir(mainRoot);
  } catch {
    /* 切换失败时继续用显式 cwd 执行，清理脚本会自己回报失败 */
  }
  const res = runGateStep(process.execPath, [script, target], {
    cwd: mainRoot,
    timeoutMs: 300_000,
    echo: true,
  });
  const code = typeof res.status === "number" ? res.status : 1;
  return {
    attempted: true,
    ok: code === 0,
    code,
    reason: code === 0 ? "worktree 已清理" : `worktree-remove 退码 ${code}`,
  };
}

/**
 * @param {{root: string, taskId: string, issue: number | null, closeIssue: boolean}} input
 * @returns {{attempted: boolean, ok: boolean, code: number, reason: string}}
 */
export function closeTaskIssue(input) {
  if (!input.closeIssue || input.issue === null) {
    return { attempted: false, ok: true, code: 0, reason: "未要求关单" };
  }
  const mainRoot = resolveTaskRoot(input.root);
  const shipScript = path.join(mainRoot, "scripts", "ship", "ship.mjs");
  const res = runGateStep(process.execPath, [shipScript, "--close-issue", String(input.issue)], {
    cwd: mainRoot,
    timeoutMs: 300_000,
    echo: true,
  });
  const code = typeof res.status === "number" ? res.status : 1;
  return {
    attempted: true,
    ok: code === 0,
    code,
    reason: code === 0 ? `已通过 ship 关单 ${input.issue}` : `ship --close-issue 退码 ${code}`,
  };
}

const USAGE =
  "用法：\n" +
  "  pnpm ai:finish --id <taskId> [--keep-worktree] [--close-issue] [--dry-run] [--json]\n" +
  "  归档账本摘要、清理隔离 worktree、记录结束事件；关单走 --close-issue 显式旗标。\n" +
  "退出码：0 = 收尾完成；1 = 清理或关单失败；2 = 合同/参数不成立\n";

/**
 * @param {string[]} argv
 * @param {{root?: string, skipWorktreeRemove?: boolean, skipCloseIssue?: boolean, now?: Date}} [deps]
 * @returns {number}
 */
export function main(argv = scriptArgs(), deps = {}) {
  const root = deps.root ?? ROOT;
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(USAGE);
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2）\n`);
    return 2;
  }
  const taskId = args.id.trim();
  if (taskId === "") {
    process.stderr.write(`${TAG} 缺少任务 id：--id <taskId>（退 2）\n`);
    return 2;
  }
  const contract = readContract(root, taskId);
  if (!contract) {
    process.stderr.write(`${TAG} 找不到任务合同：${taskId}（退 2）\n`);
    return 2;
  }
  const issue = typeof contract["issue"] === "number" ? contract["issue"] : null;
  const worktreeRel = typeof contract["worktree"] === "string" ? contract["worktree"] : "";
  const planned = {
    taskId,
    risk: contract["risk"] ?? "",
    issue,
    worktree: worktreeRel || null,
    keepWorktree: args.keepWorktree,
    closeIssue: args.closeIssue,
  };
  if (args.dryRun) {
    const result = {
      ok: true,
      code: 0,
      stage: "ai:finish",
      dryRun: true,
      ...planned,
      problems: [],
    };
    if (args.json) {
      writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const worktreeNote = worktreeRel && !args.keepWorktree ? ` · 清理 ${worktreeRel}` : "";
      const closeNote = args.closeIssue && issue !== null ? ` · 关单 ${issue}` : "";
      writeStdout(
        `${TAG} 预演：${taskId} · 归档到 .workbuddy/archive/${taskId}/${worktreeNote}${closeNote}\n`,
      );
    }
    return 0;
  }
  const now = deps.now ?? new Date();
  appendEvent(
    root,
    taskId,
    {
      type: "finished",
      stage: "finish",
      result: "ok",
      summary: "任务收尾：归档账本并记录结束",
      data: { issue, worktree: worktreeRel || null, keepWorktree: args.keepWorktree },
    },
    { now },
  );
  let worktreeResult = { attempted: false, ok: true, code: 0, reason: "无隔离 worktree" };
  if (worktreeRel !== "" && !args.keepWorktree) {
    worktreeResult = deps.skipWorktreeRemove
      ? { attempted: false, ok: true, code: 0, reason: "测试跳过清理" }
      : removeTaskWorktree({ root, worktree: worktreeRel });
  }
  const updated = {
    ...contract,
    status: "finished",
    finishedAt: now.toISOString(),
    worktreeCleaned: worktreeRel === "" ? true : args.keepWorktree ? false : worktreeResult.ok,
  };
  writeContract(root, updated);
  const archived = archiveTask({ root, taskId, contract: updated, now });
  let closeResult = { attempted: false, ok: true, code: 0, reason: "未要求关单" };
  if (args.closeIssue && issue !== null) {
    closeResult = deps.skipCloseIssue
      ? { attempted: false, ok: true, code: 0, reason: "测试跳过关单" }
      : closeTaskIssue({ root, taskId, issue, closeIssue: true });
  }
  const ok = worktreeResult.ok && closeResult.ok;
  const problems = [];
  if (!worktreeResult.ok) {
    problems.push(worktreeResult.reason);
  }
  if (!closeResult.ok) {
    problems.push(closeResult.reason);
  }
  const result = {
    ok,
    code: ok ? 0 : 1,
    stage: "ai:finish",
    taskId,
    archive: archived.dir,
    files: archived.files,
    manifest: archived.manifest,
    worktree: worktreeResult,
    closeIssue: closeResult,
    problems,
  };
  if (args.json) {
    writeStdout(`${JSON.stringify(result, null, 2)}\n`);
  } else if (ok) {
    writeStdout(
      `${TAG} ✓ ${taskId} 已归档到 ${archived.dir}\n` +
        `  ${worktreeResult.reason}` +
        `${closeResult.attempted ? ` · ${closeResult.reason}` : ""}\n`,
    );
  } else {
    process.stderr.write(`${TAG} ✗ 收尾未完全成功：${problems.join("；")}\n`);
  }
  return result.code;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
