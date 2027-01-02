#!/usr/bin/env node
/**
 * ai-submit.mjs —— AI 任务提交闭环（`pnpm ai:submit`）。
 *
 * 读取任务合同、事件账本与当前改动面，核对允许路径与风险是否越界；按 R0~R3 审批矩阵
 * 决定是否允许提交、是否可自动合并；从合同与验证证据生成 PR 正文，再调用既有 `ship`
 * 完成提交、推送、开 PR 与等待 CI。
 *
 * 用法：
 *   pnpm ai:submit --id <taskId> [--title <PR 标题>] [--human-approved]
 *       [--rollback <回滚或开关说明>] [--confirm-r3] [--dry-run] [--json]
 *   `pnpm ai:submit --help`
 *
 * 退出码：0 = 提交闭环完成；1 = ship 判红/失败；2 = 合同或门禁不成立。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { gateResult, writeStdout } from "../lib/gate.mjs";
import { gitText, repoRoot } from "../lib/git.mjs";
import { runGateStep } from "../lib/proc.mjs";
import { resolveDevHandle } from "../platform/dev-handle.mjs";
import {
  appendEvent,
  readContract,
  readEvents,
  resolveTaskRoot,
  taskRunDir,
  writeContract,
} from "./ai-ledger.mjs";
import {
  buildCommitMessage,
  buildPrBody,
  buildShipArgs,
  listChangedPaths,
  validateSubmit,
} from "./ai-submit-core.mjs";

export {
  buildCommitMessage,
  buildPrBody,
  buildShipArgs,
  listChangedPaths,
  pathAllowed,
  riskGate,
  validateSubmit,
} from "./ai-submit-core.mjs";

const TAG = "[ai:submit]";
const ROOT = repoRoot(import.meta.dirname);

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: [
      "--help",
      "-h",
      "--json",
      "--dry-run",
      "--human-approved",
      "--confirm-r3",
      "--no-merge",
    ],
    value: ["--id", "--title", "--rollback"],
    positionals: true,
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    dryRun: parsed.flags.has("--dry-run"),
    humanApproved: parsed.flags.has("--human-approved"),
    confirmR3: parsed.flags.has("--confirm-r3"),
    noMerge: parsed.flags.has("--no-merge"),
    id: parsed.values["--id"] ?? parsed.positionals.at(0) ?? "",
    title: parsed.values["--title"] ?? "",
    rollback: parsed.values["--rollback"] ?? "",
    unknown: parsed.unknown,
  };
}

const USAGE =
  "用法：\n" +
  "  pnpm ai:submit --id <taskId> [--title <PR 标题>] [--human-approved]\n" +
  "      [--rollback <回滚说明>] [--confirm-r3] [--no-merge] [--dry-run] [--json]\n" +
  "  核对合同/改动面/验证证据与风险审批后，生成 PR 正文并调用 pnpm ship。\n" +
  "退出码：0 = 提交闭环完成；1 = ship 判红；2 = 合同或门禁不成立\n";

/**
 * @param {string[]} argv
 * @param {{root?: string, changedPaths?: string[], handle?: string, skipShip?: boolean}} [deps]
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
  const events = readEvents(root, taskId);
  const mainRoot = resolveTaskRoot(root);
  const worktreeRel = typeof contract["worktree"] === "string" ? contract["worktree"] : "";
  const workRoot =
    worktreeRel !== "" && fs.existsSync(path.resolve(mainRoot, worktreeRel))
      ? path.resolve(mainRoot, worktreeRel)
      : root;
  const changedPaths =
    deps.changedPaths ??
    listChangedPaths(
      workRoot,
      typeof contract["baseSha"] === "string" ? contract["baseSha"] : null,
    );
  const validated = validateSubmit({
    contract,
    changedPaths,
    events,
    options: {
      humanApproved: args.humanApproved,
      rollback: args.rollback,
      confirmR3: args.confirmR3,
    },
  });
  if (!validated.ok) {
    if (args.json) {
      writeStdout(
        `${JSON.stringify(
          {
            ...gateResult({ code: validated.code, problems: validated.problems }),
            stage: "ai:submit",
            ...validated,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stderr.write(
        `${TAG} 不能提交：\n${validated.problems.map((p) => `  · ${p}`).join("\n")}\n`,
      );
    }
    return validated.code;
  }
  const issue = typeof contract["issue"] === "number" ? contract["issue"] : null;
  const trimmedTitle = args.title.trim();
  const title =
    trimmedTitle === ""
      ? `chore(devflow): ${String(contract["goal"] ?? taskId)}`.slice(0, 72)
      : trimmedTitle;
  const handle = deps.handle ?? resolveDevHandle({ root: workRoot, env: process.env }).name;
  const prBody = buildPrBody({
    contract,
    changedPaths,
    events,
    handle,
    rollback: args.rollback,
  });
  const message = buildCommitMessage(contract, title);
  const autoMerge = validated.autoMerge && !args.noMerge;
  const runDir = taskRunDir(root, taskId);
  fs.mkdirSync(runDir, { recursive: true });
  const bodyFile = path.join(runDir, "pr-body.md");
  const messageFile = path.join(runDir, "commit-message.txt");
  fs.writeFileSync(bodyFile, prBody, "utf8");
  fs.writeFileSync(messageFile, message, "utf8");
  const shipArgs = buildShipArgs({
    changedPaths,
    messageFile,
    bodyFile,
    title,
    autoMerge,
    issue,
  });
  if (args.dryRun || deps.skipShip) {
    const result = {
      ok: true,
      code: 0,
      stage: "ai:submit",
      taskId,
      dryRun: true,
      risk: validated.risk,
      approval: contract["approval"] ?? "",
      autoMerge,
      changedPaths,
      bodyFile,
      messageFile,
      title,
      shipArgs,
      problems: [],
    };
    if (args.json) {
      writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      writeStdout(
        `${TAG} 预演通过（未提交）：${taskId} · 风险 ${validated.risk} · ${changedPaths.length} 个路径\n` +
          `  PR 正文：${bodyFile}\n  下一步：去掉 --dry-run 运行 pnpm ai:submit\n`,
      );
    }
    return 0;
  }
  const shipPath = path.join(workRoot, "scripts", "ship", "ship.mjs");
  const res = runGateStep(process.execPath, [shipPath, ...shipArgs], {
    cwd: workRoot,
    timeoutMs: 20 * 60 * 1000,
    echo: true,
  });
  const shipCode = typeof res.status === "number" ? res.status : 1;
  const ok = shipCode === 0;
  appendEvent(
    root,
    taskId,
    {
      type: "submitted",
      stage: "submit",
      result: ok ? "ok" : "fail",
      summary: ok
        ? `提交闭环完成：风险 ${validated.risk}${autoMerge ? "（自动合并）" : ""}`
        : `ship 退码 ${shipCode}`,
      evidence: `.workbuddy/runs/${taskId}/pr-body.md`,
      data: { shipCode, autoMerge, changedPaths: changedPaths.length },
    },
    { now: new Date() },
  );
  const updated = {
    ...contract,
    status: ok ? (autoMerge ? "merged" : "submitted") : "submit-failed",
  };
  writeContract(root, updated);
  if (ok) {
    appendEvent(root, taskId, {
      type: "pr",
      stage: "submit",
      result: "ok",
      summary: "ship 完成提交并开出/复用 PR",
      data: { autoMerge },
    });
    if (autoMerge) {
      appendEvent(root, taskId, {
        type: "merged",
        stage: "submit",
        result: "ok",
        summary: "ship --mode auto 报告合并完成",
        data: { commit: gitText(["rev-parse", "HEAD"], { cwd: workRoot }).out.trim() },
      });
    }
  }
  const result = {
    ok,
    code: ok ? 0 : 1,
    stage: "ai:submit",
    taskId,
    risk: validated.risk,
    autoMerge,
    shipCode,
    changedPaths,
    problems: ok ? [] : [`ship 退码 ${shipCode}`],
    nextAction: ok ? `pnpm ai:finish --id ${taskId}` : "pnpm ship --diagnose",
  };
  if (args.json) {
    writeStdout(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    writeStdout(
      ok
        ? `${TAG} ✓ ${taskId} 提交闭环完成${autoMerge ? "（已自动合并）" : "（已开 PR）"}\n下一步：${result.nextAction}\n`
        : `${TAG} ✗ ship 退码 ${shipCode}；先 pnpm ship --diagnose\n`,
    );
  }
  return result.code;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
