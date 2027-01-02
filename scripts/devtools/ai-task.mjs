/**
 * ai-task.mjs —— AI 任务合同与默认隔离入口（`pnpm ai:task`）。
 *
 * 只编排既有事实：生成任务合同、按声明路径推断风险级别、默认建 `.worktrees/<taskId>`
 * 与 `feat/<taskId>` 分支，并把开工事件写进任务过程账本；不新增门禁判定，不代替 ship。
 *
 * 用法：
 *   pnpm ai:task start "<目标>" [--issue N] [--risk R0..R3]
 *       [--path <计划改动路径…>] [--accept <验收项…>] [--non-goal <非目标…>]
 *       [--id <taskId>] [--base <ref>] [--no-worktree] [--json]
 *   pnpm ai:task status <taskId> [--json]
 *   pnpm ai:task list [--json]
 *
 * 退出码：0 = 有结果；1 = 建 worktree 等操作失败；2 = 参数 / 状态不成立（没有结论）。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { gateResult, writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { runGateStep } from "../launcher-core/shell.mjs";
import {
  appendEvent,
  contractPath,
  eventsPath,
  listTaskIds,
  readContract,
  readEvents,
  readSummary,
  redactText,
  summaryPath,
  writeContract,
} from "./ai-ledger.mjs";
import { RISKS, approvalFor, inferRisk, toPosix } from "./ai-risk.mjs";

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[ai:task]";
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * @param {Date} now
 * @param {string} suffix
 */
export function makeTaskId(now, suffix) {
  const stamp = now.toISOString().replaceAll(/[-:T]/g, "").slice(0, 14);
  return `task-${stamp}-${suffix}`;
}

/** @param {string} root @returns {string | null} */
function gitHead(root) {
  try {
    const res = runGateStep("git", ["rev-parse", "HEAD"], {
      cwd: root,
      timeoutMs: 30_000,
      maxBuffer: 64 * 1024,
      echo: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return res.status === 0 && res.stdout.trim() !== "" ? res.stdout.trim() : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} root
 * @param {string} taskId
 * @param {string} baseRef
 * @returns {{ok: boolean, error: string}}
 */
function makeWorktree(root, taskId, baseRef) {
  const relative = `.worktrees/${taskId}`;
  const target = path.join(root, relative);
  if (fs.existsSync(target)) {
    return { ok: false, error: `隔离 worktree 已存在：${relative}` };
  }
  try {
    const res = runGateStep(
      "git",
      ["worktree", "add", path.join(root, ".worktrees", taskId), "-b", `feat/${taskId}`, baseRef],
      {
        cwd: root,
        timeoutMs: 120_000,
        echo: false,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout).trim().split(/\r?\n/).slice(-3).join(" ");
      return {
        ok: false,
        error: `隔离 worktree 创建失败（git 退 ${String(res.status)}）：${detail}`,
      };
    }
    return { ok: true, error: "" };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * @typedef {{
 *   goal: string, issue?: number | null, risk?: string | null, paths?: string[],
 *   acceptance?: string[], nonGoals?: string[], id?: string | null,
 *   baseRef?: string, createWorktree?: boolean
 * }} StartTaskInput
 */

/**
 * 建立任务合同与账本；`deps.root` / `deps.now` / `deps.suffix` / `deps.baseSha` 便于用例注入。
 *
 * @param {StartTaskInput} input
 * @param {{root?: string, now?: Date, suffix?: string, baseSha?: string | null}} [deps]
 * @returns {{ok: boolean, code: number, problems: string[], taskId?: string,
 *   contract?: Record<string, unknown>, paths?: Record<string, string>,
 *   worktreeCreated?: boolean}}
 */
export function startTask(input, deps = {}) {
  const root = deps.root ?? ROOT;
  const goal = redactText(input.goal.trim());
  if (goal === "") {
    return { ok: false, code: 2, problems: ["目标不能为空"] };
  }
  const now = deps.now ?? new Date();
  const suffix = deps.suffix ?? crypto.randomBytes(2).toString("hex");
  const taskId = input.id ?? makeTaskId(now, suffix);
  if (!SAFE_ID.test(taskId)) {
    return {
      ok: false,
      code: 2,
      problems: [`任务 id 只能由字母、数字、点、下划线与连字符组成：${taskId}`],
    };
  }
  if (fs.existsSync(contractPath(root, taskId))) {
    return { ok: false, code: 2, problems: [`任务合同已存在：${taskId}（拒绝覆盖）`] };
  }
  if (input.risk && !RISKS.includes(input.risk)) {
    return { ok: false, code: 2, problems: [`风险级别只能是 R0..R3：${input.risk}`] };
  }
  const paths = [...new Set((input.paths ?? []).map(toPosix).filter(Boolean))];
  const inferred = inferRisk(paths);
  const declared = input.risk ?? null;
  const finalRisk =
    declared !== null && RISKS.indexOf(declared) > RISKS.indexOf(inferred.risk)
      ? declared
      : inferred.risk;
  const riskReasons = [...inferred.reasons];
  if (declared !== null && declared !== finalRisk) {
    riskReasons.push(
      `显式声明 ${declared} 低于路径推断 ${inferred.risk}，按更高风险 ${finalRisk} 记录`,
    );
  }
  const createWorktree = input.createWorktree !== false;
  const branch = `feat/${taskId}`;
  const worktree = `.worktrees/${taskId}`;
  if (createWorktree) {
    const made = makeWorktree(root, taskId, input.baseRef ?? "HEAD");
    if (!made.ok) {
      return { ok: false, code: 1, problems: [made.error] };
    }
  }
  const acceptance =
    input.acceptance && input.acceptance.length > 0
      ? input.acceptance.map(redactText)
      : ["pnpm ai:verify --json 全绿", "平台 CI 全绿"];
  const contract = {
    version: 1,
    taskId,
    goal,
    issue: input.issue ?? null,
    risk: finalRisk,
    approval: approvalFor(finalRisk),
    riskReasons,
    allowedPaths: paths.length > 0 ? paths : ["**"],
    nonGoals: (input.nonGoals ?? []).map(redactText),
    acceptance,
    branch: createWorktree ? branch : null,
    worktree: createWorktree ? worktree : null,
    baseSha: deps.baseSha ?? gitHead(root),
    createdAt: now.toISOString(),
    status: "active",
  };
  writeContract(root, contract);
  appendEvent(
    root,
    taskId,
    {
      type: "task_created",
      stage: "start",
      result: "ok",
      summary: `任务开工：${goal}`,
      data: { issue: contract.issue, risk: finalRisk, allowedPaths: contract.allowedPaths },
    },
    { now },
  );
  appendEvent(
    root,
    taskId,
    {
      type: "contract",
      stage: "start",
      result: "ok",
      summary: `合同落盘：风险 ${finalRisk} · 审批 ${contract.approval}`,
      evidence: `.workbuddy/tasks/${taskId}/contract.json`,
      data: { acceptance: contract.acceptance, riskReasons },
    },
    { now },
  );
  return {
    ok: true,
    code: 0,
    problems: [],
    taskId,
    contract,
    paths: {
      contract: path.relative(root, contractPath(root, taskId)).replaceAll("\\", "/"),
      events: path.relative(root, eventsPath(root, taskId)).replaceAll("\\", "/"),
      summary: path.relative(root, summaryPath(root, taskId)).replaceAll("\\", "/"),
    },
    worktreeCreated: createWorktree,
  };
}

/**
 * @param {string[]} argv
 * @returns {{help: boolean, json: boolean, unknown: string[], positionals: string[],
 *   issue: string | undefined, risk: string | undefined, id: string | undefined,
 *   base: string | undefined, paths: string[], acceptance: string[], nonGoals: string[],
 *   noWorktree: boolean}}
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--no-worktree"],
    value: ["--issue", "--risk", "--id", "--base"],
    multi: ["--path", "--accept", "--non-goal"],
    positionals: true,
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    noWorktree: parsed.flags.has("--no-worktree"),
    unknown: parsed.unknown,
    positionals: parsed.positionals,
    issue: parsed.values["--issue"],
    risk: parsed.values["--risk"],
    id: parsed.values["--id"],
    base: parsed.values["--base"],
    paths: parsed.lists["--path"] ?? [],
    acceptance: parsed.lists["--accept"] ?? [],
    nonGoals: parsed.lists["--non-goal"] ?? [],
  };
}

const USAGE =
  "用法：\n" +
  '  pnpm ai:task start "<目标>" [--issue N] [--risk R0..R3]\n' +
  "      [--path <计划改动路径…>] [--accept <验收项…>] [--non-goal <非目标…>]\n" +
  "      [--id <taskId>] [--base <ref>] [--no-worktree] [--json]\n" +
  "  pnpm ai:task status <taskId> [--json]\n" +
  "  pnpm ai:task list [--json]\n" +
  "退出码：0 = 有结果；1 = 建 worktree 失败；2 = 参数 / 状态不成立\n";

/** @param {string} text */
function emitError(text) {
  process.stderr.write(`${TAG} ${text}\n`);
}

/**
 * @param {string[]} argv
 * @param {{root?: string}} [deps]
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
    emitError(`不认识的参数：${args.unknown.join(" / ")}（退 2）`);
    return 2;
  }
  const [command = "", ...rest] = args.positionals;
  if (command === "start") {
    const goal = rest.join(" ").trim();
    if (goal === "") {
      emitError("缺少目标（退 2）");
      return 2;
    }
    if (args.issue !== undefined && !/^\d+$/.test(args.issue)) {
      emitError(`--issue 需要数字：${args.issue}（退 2）`);
      return 2;
    }
    const started = startTask(
      {
        goal,
        issue: args.issue === undefined ? null : Number(args.issue),
        risk: args.risk ?? null,
        paths: args.paths,
        acceptance: args.acceptance,
        nonGoals: args.nonGoals,
        id: args.id ?? null,
        baseRef: args.base ?? "HEAD",
        createWorktree: !args.noWorktree,
      },
      { root },
    );
    if (!started.ok) {
      emitError(started.problems.join("；"));
      if (args.json) {
        writeStdout(
          `${JSON.stringify(
            { ...gateResult({ code: started.code, problems: started.problems }), stage: "ai:task" },
            null,
            2,
          )}\n`,
        );
      }
      return started.code;
    }
    const result = {
      ok: true,
      code: 0,
      stage: "ai:task",
      taskId: started.taskId,
      contract: started.contract,
      paths: started.paths,
      worktreeCreated: started.worktreeCreated,
      nextAction: "set-env-and-run-ai-brief",
    };
    if (args.json) {
      writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const contract = /** @type {Record<string, unknown>} */ (started.contract ?? {});
      const worktree = String(contract["worktree"] ?? "未创建（--no-worktree）");
      const branch = contract["branch"] ? ` · 分支 ${String(contract["branch"])}` : "";
      writeStdout(
        `${TAG} ✓ 任务已建立：${String(started.taskId ?? "")}\n` +
          `  风险：${String(contract["risk"] ?? "")}（${String(contract["approval"] ?? "")}）\n` +
          `  worktree：${worktree}${branch}\n` +
          `  下一步：设置 COMFY_AI_TASK_ID=${String(started.taskId ?? "")} 后运行 pnpm ai:brief --changed <路径…> --json\n`,
      );
    }
    return 0;
  }
  if (command === "status") {
    const taskId = rest[0];
    if (!taskId || !SAFE_ID.test(taskId)) {
      emitError("用法：pnpm ai:task status <taskId>（退 2）");
      return 2;
    }
    const contract = readContract(root, taskId);
    if (!contract) {
      emitError(`找不到任务合同：${taskId}（退 2）`);
      return 2;
    }
    const summary = readSummary(root, taskId);
    const events = readEvents(root, taskId);
    const result = {
      ok: true,
      code: 0,
      stage: "ai:task",
      taskId,
      contract,
      summary,
      eventCount: events.length,
    };
    if (args.json) {
      writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const status = String(summary?.["status"] ?? "unknown");
      writeStdout(
        `${TAG} ${taskId} · ${String(contract["risk"] ?? "")} · ${status}\n` +
          `  目标：${String(contract["goal"] ?? "")}\n` +
          `  事件：${events.length} 条；下一步：${status === "verified" ? `pnpm ai:submit --id ${taskId}` : "继续开发并运行 pnpm ai:verify --json"}\n`,
      );
    }
    return 0;
  }
  if (command === "list") {
    const ids = listTaskIds(root);
    if (args.json) {
      writeStdout(
        `${JSON.stringify({ ok: true, code: 0, stage: "ai:task", tasks: ids }, null, 2)}\n`,
      );
    } else {
      writeStdout(`${TAG} 任务合同：${ids.length > 0 ? ids.join(" / ") : "（无）"}\n`);
    }
    return 0;
  }
  emitError(`未知子命令：${command || "（空）"}（退 2）`);
  return 2;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
