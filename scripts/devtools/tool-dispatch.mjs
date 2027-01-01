#!/usr/bin/env node
/**
 * tool-dispatch.mjs — Windows 双击入口的统一调度器。
 *
 * `.ps1` 薄入口只负责定位仓库根并把工具 id 与原始参数交给本文件；真正的执行目标、
 * 参数映射、默认参数与运行期白名单全部来自 `tools/tools.registry.json`。
 */
import fs from "node:fs";
import path from "node:path";

import { echoCommandLine } from "../launcher-core/command-echo.mjs";
import { pnpmInvocation, powershellHost } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const REGISTRY_REL = "tools/tools.registry.json";

/**
 * @typedef {{
 *   id: string,
 *   groupId: string,
 *   label: string,
 *   description: string,
 *   kind: "ps1" | "script",
 *   entry?: string,
 *   altCommand?: string | null,
 *   order?: number,
 *   dispatch: {
 *     kind: "node" | "powershell" | "pnpm",
 *     script: string,
 *     fixedArgs?: string[],
 *     defaultArgs?: string[],
 *     switchMap?: Record<string, string>,
 *   },
 *   passthroughArgs?: boolean,
 * }} RegistryTool
 * @typedef {{ schemaVersion: number, groups: Array<{ id: string, label: string, hint: string }>, tools: RegistryTool[] }} Registry
 * @typedef {{ command: string, args: string[] } | { error: string }} Invocation
 */

/** 读取唯一入口注册表。 @param {string} [root] @returns {Registry} */
export function readRegistry(root = ROOT) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, REGISTRY_REL), "utf8"));
  if (typeof raw !== "object" || raw === null || !Array.isArray(raw.tools)) {
    throw new Error(`${REGISTRY_REL} 缺少 tools 数组`);
  }
  return /** @type {Registry} */ (raw);
}

/** 按 id 查注册项。 @param {Registry} registry @param {string} id @returns {RegistryTool | null} */
export function findRegisteredTool(registry, id) {
  return registry.tools.find((tool) => tool.id === id) ?? null;
}

/**
 * 把旧入口的 PowerShell 风格参数映射成目标脚本参数。
 * @param {RegistryTool} tool
 * @param {string[]} rawArgs
 * @returns {string[]}
 */
export function normalizeArgs(tool, rawArgs) {
  const spec = tool.dispatch;
  const mapped = rawArgs.map((arg) => spec.switchMap?.[arg] ?? arg);
  let base = mapped;
  if (base.length === 0) {
    base = spec.defaultArgs ? [...spec.defaultArgs] : [];
  }
  return [...(spec.fixedArgs ?? []), ...base];
}

/**
 * 计算一次调度的可执行形态（不真正启动子进程，便于单测）。
 * @param {RegistryTool} tool
 * @param {string[]} rawArgs
 * @param {{ root?: string, platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv }} [options]
 * @returns {Invocation}
 */
export function buildInvocation(
  tool,
  rawArgs,
  { root = ROOT, platform = process.platform, env = process.env } = {},
) {
  const spec = tool.dispatch;
  const args = normalizeArgs(tool, rawArgs);
  const target = path.join(root, spec.script);
  if ((spec.kind === "node" || spec.kind === "powershell") && !fs.existsSync(target)) {
    return { error: `未找到执行目标：${spec.script}（工具 ${tool.id}）` };
  }
  if (spec.kind === "node") {
    return { command: process.execPath, args: [target, ...args] };
  }
  if (spec.kind === "powershell") {
    const host = powershellHost({ platform }) ?? "powershell.exe";
    return {
      command: host,
      args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", target, ...args],
    };
  }
  const invocation = pnpmInvocation(["run", spec.script, "--", ...args], { env, platform });
  if (!invocation) {
    return { error: `PATH 上找不到可用的 pnpm（工具 ${tool.id}）` };
  }
  return { command: invocation.command, args: invocation.args };
}

function printUsage() {
  console.log("用法：node scripts/devtools/tool-dispatch.mjs <tool-id> [args...]");
  console.log("      node scripts/devtools/tool-dispatch.mjs --list");
}

/** @param {Registry} registry */
function listTools(registry) {
  for (const group of registry.groups) {
    console.log(`${group.id}\t${group.label}`);
    for (const tool of registry.tools.filter((item) => item.groupId === group.id)) {
      console.log(`  ${tool.id}\t${tool.label}`);
    }
  }
}

function main() {
  const [id, ...rawArgs] = scriptArgs();
  if (!id || id === "--help" || id === "-h") {
    printUsage();
    process.exitCode = id ? 0 : 2;
    return;
  }
  const registry = readRegistry();
  if (id === "--list") {
    listTools(registry);
    return;
  }
  const tool = findRegisteredTool(registry, id);
  if (!tool) {
    console.error(`[ERROR] 未登记的工具 id：${id}`);
    console.error(
      "        用 --list 查看可用 id，入口元数据唯一来源是 tools/tools.registry.json。",
    );
    process.exitCode = 2;
    return;
  }
  const invocation = buildInvocation(tool, rawArgs);
  if ("error" in invocation) {
    console.error(`[ERROR] ${invocation.error}`);
    process.exitCode = 1;
    return;
  }
  echoCommandLine(invocation.command, invocation.args);
  const result = runCommand(invocation.command, invocation.args, {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
    timeoutMs: 0,
    echo: false,
  });
  if (result.error) {
    console.error(`[ERROR] 启动失败：${result.error.message}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = result.status ?? 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === import.meta.filename) {
  main();
}
