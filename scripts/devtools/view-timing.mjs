/**
 * view-timing.mjs — 钩子 / 合并前复算耗时账的人读版入口。
 */
import fs from "node:fs";
import path from "node:path";

import { echoCommandLine } from "../launcher-core/command-echo.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPTS = {
  precommit: "scripts/gates/precommit-timing.mjs",
  premerge: "scripts/gates/premerge-timing.mjs",
};

/**
 * @param {Array<string>} rawArgs
 * @returns {{ target: string, rest: Array<string> }}
 */
function parseArgs(rawArgs) {
  let target = "both";
  const rest = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i] ?? "";
    if (arg.toLowerCase() === "-target" || arg.toLowerCase() === "--target") {
      target = rawArgs[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (arg.toLowerCase().startsWith("--target=")) {
      target = arg.slice("--target=".length);
      continue;
    }
    rest.push(arg);
  }
  return { target, rest };
}

function main() {
  const { target, rest } = parseArgs(scriptArgs());
  if (target !== "both" && target !== "precommit" && target !== "premerge") {
    console.log(`[ERROR] 非法 Target：${target}（可选 both / precommit / premerge）`);
    process.exitCode = 1;
    return;
  }
  /** @type {Array<"precommit" | "premerge">} */
  const names = target === "both" ? ["precommit", "premerge"] : [target];
  let exitCode = 0;
  for (const name of names) {
    const scriptRel = SCRIPTS[name];
    const script = path.join(ROOT, scriptRel);
    if (!fs.existsSync(script)) {
      console.log(`[ERROR] 未找到 ${scriptRel}（耗时账的跨平台实现）。`);
      exitCode = 1;
      continue;
    }
    echoCommandLine(process.execPath, [script, ...rest]);
    const result = runCommand(process.execPath, [script, ...rest], {
      cwd: ROOT,
      stdio: "inherit",
      timeoutMs: 0,
      echo: false,
    });
    if (result.status !== 0) {
      exitCode = result.status ?? 1;
    }
  }
  process.exitCode = exitCode;
}

main();
