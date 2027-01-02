#!/usr/bin/env node
/**
 * ai-verify.mjs —— AI 本地验证入口（`pnpm ai:verify`）。
 *
 * 只做一层薄封装：转调既有 `pnpm verify:changed`（format / docs / doc-table / lint /
 * typecheck / 受影响用例），把它的 `--json` 读数归一成统一的 `{ ok, code, stage,
 * problems, gates, nextAction }` 信封；不新增任何判据、不改变各档退出码语义。
 *
 * 用法：
 *   pnpm ai:verify [--changed <路径…>] [--no-tests] [--workers <n>] [--json]
 *   `pnpm ai:verify --help`（打印用法）
 *
 * 退出码沿用 `verify:changed`：0 全绿 / 1 有档红 / 2 没跑起来或改动面为空。
 */
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { gateResult, writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { runCommand } from "../lib/proc.mjs";
import { appendEvent, readEvents } from "./ai-ledger.mjs";

const ROOT = repoRoot(import.meta.dirname);
const ENTRY = path.join(ROOT, "scripts/devtools/verify-changed.mjs");
const TAG = "[ai:verify]";

/**
 * 解析命令行（与 verify-changed 同一组旗标）。
 *
 * @param {string[]} argv
 * @returns {{help: boolean, json: boolean, noTests: boolean, changed: string[] | null,
 *   workers: number | null, unknown: string[]}}
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--no-tests"],
    value: ["--workers"],
    multi: ["--changed"],
  });
  let workers = null;
  const rawWorkers = parsed.values["--workers"];
  if (rawWorkers !== undefined) {
    const n = Number(rawWorkers);
    if (rawWorkers === "" || !Number.isInteger(n) || n < 1) {
      parsed.unknown.push("--workers");
    } else {
      workers = n;
    }
  }
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    noTests: parsed.flags.has("--no-tests"),
    changed: parsed.lists["--changed"] ?? null,
    workers,
    unknown: parsed.unknown,
  };
}

/**
 * 把未知值收窄成普通对象；其余形态返回 null。
 *
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function asRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/**
 * 只解析 verify:changed 的 JSON 输出；解析不出来就返回 null。
 *
 * @param {string} stdout
 * @returns {Record<string, unknown> | null}
 */
function parseVerifyJson(stdout) {
  const text = stdout.trim();
  try {
    return asRecord(JSON.parse(text));
  } catch {
    // verify:changed 在 --json 下仍会先打逐档人类可读行（回显 / 通过 / 跳过），
    // JSON 信封固定是 stdout 末尾那一个对象：从最后一个行首 `{` 起截出再解析。
    let index = text.lastIndexOf("\n{");
    while (index !== -1) {
      try {
        return asRecord(JSON.parse(text.slice(index + 1)));
      } catch {
        index = text.lastIndexOf("\n{", index - 1);
      }
    }
    return null;
  }
}

/**
 * @typedef {{name?: unknown, code?: unknown, detail?: unknown, tail?: unknown}} VerifyStep
 */

/**
 * 归一 verify:changed 的一档状态：0 且带「跳过」说明 ⇒ skip；1 ⇒ fail；其余 ⇒ not_run。
 *
 * @param {unknown} rawCode
 * @param {unknown} detail
 * @returns {"pass" | "fail" | "skip" | "not_run"}
 */
function stepStatus(rawCode, detail) {
  const code = typeof rawCode === "number" ? rawCode : 2;
  if (code === 0) {
    return /未触及|跳过|按面未触及|显式名单档不跑|映射到 0 份用例/.test(String(detail ?? ""))
      ? "skip"
      : "pass";
  }
  return code === 1 ? "fail" : "not_run";
}

/**
 * 归一 verify:changed 的 JSON 读数（纯函数，便于用例钉住形状）。
 *
 * @param {{childCode: number | null, stdout: string, stderr: string}} input
 * @returns {{ok: boolean, code: number, problems: string[], details: unknown, via: string | null,
 *   stage: "ai:verify", files: number,
 *   workers: number | null, gates: Array<{id: string, status: string, code: number,
 *   detail: string, tail: string, fixCommand: string | null}>, nextAction: string}}
 */
export function normalizeVerifyResult(input) {
  const parsed = parseVerifyJson(input.stdout);
  const rawCode =
    parsed && typeof parsed["code"] === "number"
      ? parsed["code"]
      : typeof input.childCode === "number"
        ? input.childCode
        : 2;
  const code = rawCode;
  const rawProblems = parsed && Array.isArray(parsed["problems"]) ? parsed["problems"] : [];
  const problems =
    parsed === null
      ? [input.stderr.trim() || "verify:changed 没有输出 JSON"]
      : rawProblems.map((item) => String(item));
  const rawSteps = parsed && Array.isArray(parsed["steps"]) ? parsed["steps"] : [];
  const gates = rawSteps.map((item) => {
    const step = /** @type {VerifyStep} */ (asRecord(item) ?? {});
    const status = stepStatus(step.code, step.detail);
    return {
      id: typeof step.name === "string" ? step.name : "unknown",
      status,
      code: typeof step.code === "number" ? step.code : 2,
      detail: String(step.detail ?? ""),
      tail: String(step.tail ?? ""),
      fixCommand: status === "fail" ? "pnpm verify:changed" : null,
    };
  });
  const via = parsed && typeof parsed["via"] === "string" ? parsed["via"] : null;
  const files = parsed && typeof parsed["files"] === "number" ? parsed["files"] : 0;
  const workers = parsed && typeof parsed["workers"] === "number" ? parsed["workers"] : null;
  const gate = gateResult({
    code,
    problems,
    details: { via, files, workers, gates },
  });
  const ok = parsed !== null && code === 0;
  return {
    ...gate,
    ok,
    stage: "ai:verify",
    via,
    files,
    workers,
    gates,
    nextAction: ok ? "submit" : code === 1 ? "fix-and-rerun" : "fix-environment-or-invocation",
  };
}

/**
 * 把一次本地验证的结果追加到任务账本；未设置 COMFY_AI_TASK_ID 时什么都不做。
 *
 * @param {{code: number, files: number, problems: string[],
 *   gates: Array<{id: string, status: string}>}} result
 * @param {number} startedAt
 */
function recordVerifyLedger(result, startedAt) {
  const taskId = process.env["COMFY_AI_TASK_ID"]?.trim() ?? "";
  if (taskId === "") {
    return;
  }
  try {
    const prior = readEvents(ROOT, taskId);
    const last = prior.at(-1);
    if (
      last &&
      (last["type"] === "failure" || (last["type"] === "verification" && last["result"] === "fail"))
    ) {
      appendEvent(ROOT, taskId, {
        type: "retry",
        stage: "verify",
        result: "info",
        summary: "重新运行 pnpm ai:verify",
      });
    }
    const outcome = result.code === 0 ? "pass" : result.code === 1 ? "fail" : "not_run";
    appendEvent(ROOT, taskId, {
      type: "verification",
      stage: "verify",
      result: outcome,
      summary: `pnpm ai:verify 退 ${result.code}`,
      data: {
        code: result.code,
        files: result.files,
        durationMs: Math.round(performance.now() - startedAt),
        gates: result.gates.map((gate) => ({ id: gate.id, status: gate.status })),
      },
    });
    if (outcome === "fail") {
      appendEvent(ROOT, taskId, {
        type: "failure",
        stage: "verify",
        result: "fail",
        summary: result.problems[0] ?? "本地验证失败",
        data: { code: result.code },
      });
    }
  } catch (error) {
    process.stderr.write(
      `${TAG} 账本写入失败（不影响验证结论）：${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function main(argv = scriptArgs()) {
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(
      "用法：\n" +
        "  pnpm ai:verify [--changed <路径…>] [--no-tests] [--workers <n>] [--json]\n" +
        "  转调 verify:changed，输出统一的 { ok, code, stage, problems, gates, nextAction }。\n" +
        "退出码：0 = 全绿 / 1 = 有档红 / 2 = 没跑起来或改动面为空\n",
    );
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2，没有结论）\n`);
    if (args.json) {
      writeStdout(
        `${JSON.stringify(
          {
            ...gateResult({ code: 2, problems: [`不认识的参数：${args.unknown.join(" / ")}`] }),
            stage: "ai:verify",
            nextAction: "fix-invocation",
          },
          null,
          2,
        )}\n`,
      );
    }
    return 2;
  }
  const forward = [];
  if (args.changed !== null) {
    forward.push("--changed", ...args.changed);
  }
  if (args.noTests) {
    forward.push("--no-tests");
  }
  if (args.workers !== null) {
    forward.push("--workers", String(args.workers));
  }
  const startedAt = performance.now();
  if (!args.json) {
    const child = runCommand(process.execPath, [ENTRY, ...forward], {
      cwd: ROOT,
      stdio: "inherit",
      echo: false,
    });
    const code = child.status ?? 2;
    recordVerifyLedger({ code, files: 0, problems: [], gates: [] }, startedAt);
    return code;
  }
  const child = runCommand(process.execPath, [ENTRY, ...forward, "--json"], {
    cwd: ROOT,
    timeoutMs: 30 * 60_000,
    maxBuffer: 1 << 26,
    echo: false,
  });
  const result = normalizeVerifyResult({
    childCode: child.status,
    stdout: child.stdout,
    stderr: child.stderr,
  });
  recordVerifyLedger(result, startedAt);
  writeStdout(`${JSON.stringify(result, null, 2)}\n`);
  return result.code;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
