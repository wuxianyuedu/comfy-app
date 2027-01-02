#!/usr/bin/env node
/**
 * tools-registry.mjs — 入口注册表生成器与一致性检查器。
 *
 * 唯一入口元数据在 `tools/tools.registry.json`；Windows 薄入口由本脚本生成。
 * 用法：
 *   node scripts/devtools/tools-registry.mjs --write   重新生成所有登记的双击入口
 *   node scripts/devtools/tools-registry.mjs --check   校验注册表完整性与生成物一致性
 */
import fs from "node:fs";
import path from "node:path";
import { scriptArgs } from "../lib/cli.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const REGISTRY_REL = "tools/tools.registry.json";
const ENTRY_LOGICS_DIR = "tools/scripts/";
const LOGIC_SUFFIX = ".logic.ps1";
const BOM = "\uFEFF";

/**
 * @typedef {{
 *   id?: string,
 *   groupId?: string,
 *   label?: string,
 *   description?: string,
 *   kind?: string,
 *   entry?: string,
 *   altCommand?: string | null,
 *   doubleClick?: boolean,
 *   dispatch?: { kind?: string, script?: string },
 * }} RegistryTool
 * @typedef {{
 *   groups?: Array<{ id?: string, label?: string, hint?: string }>,
 *   tools?: Array<RegistryTool>,
 * }} Registry
 */

/**
 * @param {string} rel
 * @returns {unknown}
 */
function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

/** @returns {Record<string, string>} */
function readPackageScripts() {
  const pkg = readJson("package.json");
  if (typeof pkg !== "object" || pkg === null || !("scripts" in pkg)) {
    return {};
  }
  const scripts = pkg.scripts;
  if (typeof scripts !== "object" || scripts === null) {
    return {};
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command === "string") {
      out[name] = command;
    }
  }
  return out;
}

/** @param {RegistryTool} tool @returns {string} */
function renderWrapper(tool) {
  return [
    "# 由 scripts/devtools/tools-registry.mjs 根据 tools/tools.registry.json 生成，请勿手改。",
    "# 修改入口元数据后运行 pnpm tools:sync 重新生成。",
    "#Requires -Version 5.1",
    '$ErrorActionPreference = "Stop"',
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)",
    "Set-Location -LiteralPath $root",
    `& node "scripts/devtools/tool-dispatch.mjs" "${tool.id ?? ""}" @args`,
    "exit $LASTEXITCODE",
    "",
  ].join("\n");
}

/** @returns {Array<string>} */
function listDiskEntries() {
  /** @type {Array<string>} */
  const out = [];
  /** @param {string} dir */
  function walk(dir) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) {
      return;
    }
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (rel !== "tools/scripts") {
          walk(rel);
        }
        continue;
      }
      if (
        entry.isFile() &&
        entry.name.endsWith(".ps1") &&
        !rel.startsWith(ENTRY_LOGICS_DIR) &&
        !rel.endsWith(LOGIC_SUFFIX)
      ) {
        out.push(rel);
      }
    }
  }
  walk("tools");
  return out.sort();
}

/**
 * @param {unknown} registry
 * @param {Record<string, string>} scripts
 * @returns {Array<string>}
 */
function validateRegistry(registry, scripts) {
  /** @type {Array<string>} */
  const problems = [];
  if (typeof registry !== "object" || registry === null) {
    return ["注册表不是 JSON 对象"];
  }
  const obj = /** @type {Registry} */ (registry);
  const { groups, tools } = obj;
  if (!Array.isArray(groups) || !Array.isArray(tools)) {
    return ["注册表缺少 groups / tools 数组"];
  }
  const groupIds = new Set();
  for (const group of groups) {
    if (!group.id || !group.label || !group.hint) {
      problems.push("存在缺少 id / label / hint 的分组");
      continue;
    }
    if (groupIds.has(group.id)) {
      problems.push(`分组 id 重复：${group.id}`);
    }
    groupIds.add(group.id);
  }
  const ids = new Set();
  const entries = new Set();
  for (const tool of tools) {
    const label = tool.id ?? "(无 id)";
    if (!tool.id || !tool.groupId || !tool.label || !tool.description) {
      problems.push(`工具 ${label} 缺少 id / groupId / label / description`);
    }
    if (tool.id && ids.has(tool.id)) {
      problems.push(`工具 id 重复：${tool.id}`);
    }
    if (tool.id) {
      ids.add(tool.id);
    }
    if (!groupIds.has(tool.groupId)) {
      problems.push(`工具 ${label} 指向不存在的分组：${String(tool.groupId)}`);
    }
    if (tool.kind !== "ps1" && tool.kind !== "script") {
      problems.push(`工具 ${label} 的 kind 非法：${String(tool.kind)}`);
      continue;
    }
    if (tool.kind === "ps1") {
      if (!tool.entry?.startsWith("tools/")) {
        problems.push(`工具 ${label} 缺少合法的 entry 路径`);
      } else if (entries.has(tool.entry)) {
        problems.push(`入口被重复登记：${tool.entry}`);
      } else {
        entries.add(tool.entry);
      }
      if (!tool.doubleClick) {
        problems.push(`工具 ${label} 登记为 ps1 却未标 doubleClick`);
      }
      if (typeof tool.altCommand === "string" && tool.altCommand) {
        const match = /^pnpm\s+(?:run\s+)?(?<name>[\w:@.-]+)/u.exec(tool.altCommand);
        const name = match?.groups?.["name"];
        if (!name || !(name in scripts)) {
          problems.push(`工具 ${label} 的跨平台等价命令指向不存在的 pnpm 脚本：${tool.altCommand}`);
        }
      }
    } else {
      const rawName = tool.dispatch?.kind === "pnpm" ? tool.dispatch.script : tool.label;
      const name = rawName ?? "";
      if (name === "" || !(name in scripts)) {
        problems.push(`工具 ${label} 指向不存在的 package.json 脚本：${String(name)}`);
      }
    }
    const spec = tool.dispatch;
    if (!spec || !["node", "powershell", "pnpm"].includes(spec.kind ?? "") || !spec.script) {
      problems.push(`工具 ${label} 缺少合法 dispatch（kind / script）`);
      continue;
    }
    if (spec.kind === "node" || spec.kind === "powershell") {
      const target = path.join(ROOT, spec.script);
      if (!fs.existsSync(target)) {
        problems.push(`工具 ${label} 的执行目标不存在：${spec.script}`);
      }
    }
    if (spec.kind === "pnpm" && !(spec.script in scripts)) {
      problems.push(`工具 ${label} 的 pnpm 目标不存在：${spec.script}`);
    }
  }
  for (const entry of listDiskEntries()) {
    if (!entries.has(entry)) {
      problems.push(`磁盘入口未登记进 ${REGISTRY_REL}：${entry}`);
    }
  }
  return problems;
}

/**
 * @param {Registry} registry
 * @returns {Array<string>}
 */
function checkWrappers(registry) {
  /** @type {Array<string>} */
  const problems = [];
  for (const tool of registry.tools ?? []) {
    if (tool.kind !== "ps1") {
      continue;
    }
    const entry = tool.entry;
    if (!entry) {
      problems.push(`已登记 ps1 工具缺少 entry：${tool.id ?? "(无 id)"}`);
      continue;
    }
    const abs = path.join(ROOT, entry);
    if (!fs.existsSync(abs)) {
      problems.push(`登记入口文件不存在：${entry}`);
      continue;
    }
    const expected = BOM + renderWrapper(tool);
    const actual = fs.readFileSync(abs, "utf8");
    if (actual !== expected) {
      problems.push(`薄入口与注册表不一致：${entry}（运行 pnpm tools:sync 重新生成）`);
    }
  }
  return problems;
}

const args = new Set(scriptArgs());
if (!args.has("--write") && !args.has("--check")) {
  console.error("用法：node scripts/devtools/tools-registry.mjs --write|--check");
  process.exit(2);
}
const rawRegistry = readJson(REGISTRY_REL);
const scripts = readPackageScripts();
const problems = validateRegistry(rawRegistry, scripts);
const registry =
  typeof rawRegistry === "object" && rawRegistry !== null
    ? /** @type {Registry} */ (rawRegistry)
    : {};
const tools = registry.tools ?? [];
if (args.has("--write")) {
  if (problems.length > 0) {
    console.error("[tools-registry] 注册表校验失败：");
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }
    process.exit(1);
  }
  let written = 0;
  for (const tool of tools) {
    if (tool.kind !== "ps1" || !tool.entry) {
      continue;
    }
    fs.mkdirSync(path.dirname(path.join(ROOT, tool.entry)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, tool.entry), BOM + renderWrapper(tool), "utf8");
    written += 1;
  }
  console.log(`[tools-registry] 已生成 ${written} 个薄入口`);
  process.exit(0);
}
problems.push(...checkWrappers({ groups: registry.groups ?? [], tools }));
if (problems.length > 0) {
  console.error("[tools-registry] 校验失败：");
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}
console.log(
  `[tools-registry] OK：${tools.length} 条工具、` +
    `${tools.filter((tool) => tool.kind === "ps1").length} 个薄入口一致`,
);
