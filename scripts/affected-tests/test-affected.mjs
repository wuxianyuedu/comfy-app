#!/usr/bin/env node
/**
 * test-affected.mjs —— 把 CI 的「受影响用例」执行者向本地开口（ISSUE #5170）。
 *
 * `run-affected-tests.mjs` 已经解过命令行长度、分块、超时指纹隔离复跑这些坑，
 * 但它没有 pnpm 入口，本地想复现那一格只能自己拼命令、把改动面铺进 argv 再撞 8191 上限。
 * 这里只做三件薄事：算改动面（走 stdin，不进 argv）、**直接执行**既有执行者、
 * 把「改动面 → 命中清单 → 退码」的读数摆在同一张屏。判决链一个字不改。
 *
 * `--json` 时 stdout 只输出**单个 JSON 文档**（`{ ok, code, problems, details, stage,
 * base, files, entry, selection, logs, nextAction }`），子进程日志改走 stderr，
 * 不再和 JSON 混在同一个 stdout 里；`selection` 复用既有判决链的 `--json` 原值。
 *
 * 用法：`pnpm test:affected [--report|--json] [--base origin/master]`
 * 退码沿用既有执行者：0 绿 / 1 真红 / 2 没跑起来（含改动面为空，**不兜成全量**）。
 */
import path from "node:path";
import process from "node:process";

import { runGateStep } from "../launcher-core/shell.mjs";
import { gateResult } from "../lib/gate.mjs";

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, "scripts/affected-tests/run-affected-tests.mjs");
const SELECTOR = path.join(ROOT, "scripts/affected-tests/affected-tests.mjs");

/**
 * 改动面 = 相对基线的三点 diff + 当前工作树的 porcelain 路径。纯函数（喂形状）。
 *
 * @param {{diff:string, status:string}} input
 * @returns {string[]}
 */
export function changedPaths({ diff, status }) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const fromDiff = String(diff ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const fromStatus = String(status ?? "")
    .split("\0")
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  return [...new Set([...fromDiff, ...fromStatus])].sort();
}

/**
 * 解析命令行。
 *
 * @param {string[]} argv
 * @returns {{json: boolean, dryRun: boolean, report: boolean, base: string, unknown: string[]}}
 */
export function parseArgs(argv) {
  const knownFlags = new Set(["--json", "--report", "--dry-run"]);
  const unknown = [];
  let base = "origin/master";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (knownFlags.has(arg)) {
      continue;
    }
    if (arg === "--base") {
      const value = argv.at(i + 1);
      if (value === undefined || value === "" || value.startsWith("--")) {
        unknown.push("--base");
      } else {
        base = value;
        i += 1;
      }
      continue;
    }
    unknown.push(arg);
  }
  return {
    json: argv.includes("--json"),
    dryRun: argv.includes("--dry-run"),
    report: argv.includes("--report"),
    base,
    unknown,
  };
}

/**
 * `--json` 的信封：单个 JSON 文档，日志与选例原值都在 details 里。
 *
 * @param {{base: string, files: string[], entry: string, code: number,
 *   stdout: string, stderr: string, selection: unknown}} input
 * @returns {{ok: boolean, code: number, problems: string[], details: unknown,
 *   stage: "test:affected", base: string, files: string[], entry: string,
 *   selection: unknown, logs: {stdout: string, stderr: string}, nextAction: string}}
 */
export function buildJsonEnvelope(input) {
  const problems = input.code === 0 ? [] : [`run-affected-tests 退出码 ${input.code}`];
  const logs = { stdout: input.stdout, stderr: input.stderr };
  const gate = gateResult({
    code: input.code,
    problems,
    details: {
      base: input.base,
      files: input.files,
      entry: input.entry,
      selection: input.selection,
      logs,
    },
  });
  return {
    ...gate,
    stage: "test:affected",
    base: input.base,
    files: input.files,
    entry: input.entry,
    selection: input.selection,
    logs,
    nextAction:
      input.code === 0 ? "submit" : input.code === 1 ? "fix-and-rerun" : "inspect-environment",
  };
}

/**
 * 取选例读数：复用 `affected-tests.mjs --changed-stdin --json` 的原值（不另算筛法）。
 *
 * @param {string[]} files
 * @returns {{ok: true, mode: string, tests: string[], reasons: Record<string, string>}
 *   | {ok: false, reason: string}}
 */
function readSelection(files) {
  const child = runGateStep(process.execPath, [SELECTOR, "--changed-stdin", "--json"], {
    cwd: ROOT,
    timeoutMs: 120_000,
    echo: false,
    input: `${files.join("\n")}\n`,
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stdout = String(child.stdout ?? "");
  if (child.status !== 0) {
    return {
      ok: false,
      reason: `affected-tests 退出码 ${child.status ?? "null"}`,
    };
  }
  try {
    return { ok: true, ...JSON.parse(stdout) };
  } catch {
    return { ok: false, reason: "affected-tests 的 stdout 不是 JSON" };
  }
}

/**
 * 执行受影响用例。
 *
 * @param {string[]} argv
 * @returns {number}
 */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.unknown.length > 0) {
    process.stderr.write(
      "用法：pnpm test:affected [--report|--json] [--base origin/master]\n" +
        "  改动面走 stdin 喂给既有执行者，不铺进 argv；空改动面退 2，不跑成全量。\n",
    );
    if (args.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            ...gateResult({ code: 2, problems: [`不认识的参数：${args.unknown.join(" / ")}`] }),
            stage: "test:affected",
            nextAction: "fix-invocation",
          },
          null,
          2,
        )}\n`,
      );
    }
    return 2;
  }
  /** @param {string} cmd @param {string[]} cmdArgs */
  const run = (cmd, cmdArgs) =>
    runGateStep(cmd, cmdArgs, { cwd: ROOT, timeoutMs: 30_000, echo: false });
  const files = changedPaths({
    diff: run("git", ["-c", "core.quotePath=false", "diff", "--name-only", `${args.base}...HEAD`])
      .stdout,
    status: run("git", ["status", "--porcelain=v1", "-z"]).stdout,
  });
  if (files.length === 0) {
    process.stderr.write(
      "[test:affected] 改动面为空 ⇒ 退 2；空清单喂进去会跑成全量，那是更坏的失效。\n",
    );
    if (args.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            ...gateResult({
              code: 2,
              problems: ["改动面为空（不兜成全量）"],
              details: { base: args.base, files: [] },
            }),
            stage: "test:affected",
            base: args.base,
            files: [],
            nextAction: "check-base-or-changes",
          },
          null,
          2,
        )}\n`,
      );
    }
    return 2;
  }
  const note = `[test:affected] 改动面 ${files.length} 个文件 → run-affected-tests --changed-stdin（既有判据，不另算清单）`;
  if (!args.json) {
    process.stdout.write(`${note}\n`);
    for (const f of files.slice(0, 20)) {
      process.stdout.write(`  ${f}\n`);
    }
  }
  const child = runGateStep(
    process.execPath,
    [ENTRY, "--changed-stdin", ...(args.dryRun ? ["--dry-run"] : [])],
    {
      cwd: ROOT,
      timeoutMs: 30 * 60_000,
      echo: false,
      input: `${files.join("\n")}\n`,
    },
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stdout = String(child.stdout ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stderr = String(child.stderr ?? "");
  const code = child.status ?? 2;
  if (args.json) {
    const selection = readSelection(files);
    // 日志走 stderr，stdout 只留单个 JSON 文档。
    process.stderr.write(stdout);
    process.stderr.write(stderr);
    process.stdout.write(
      `${JSON.stringify(
        buildJsonEnvelope({
          base: args.base,
          files,
          entry: ENTRY,
          code,
          stdout,
          stderr,
          selection,
        }),
        null,
        2,
      )}\n`,
    );
    return code;
  }
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.stdout.write(
    `[test:affected] 退码 ${code}${code === 0 ? "（绿）" : code === 1 ? "（真红）" : "（没跑起来，不是绿）"}\n`,
  );
  return code;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename)
) {
  process.exitCode = main(process.argv.slice(2));
}
