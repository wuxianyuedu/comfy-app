#!/usr/bin/env node
/**
 * dev-query.mjs —— 开发问答命令的跨平台入口（`pnpm dev:query <子命令>`）。
 *
 * 把原先散落在 `docs/guides/DEV-QUERIES.md` 的 POSIX 管道示例收成 Node 实现，
 * Windows（PowerShell / cmd）与 macOS / Linux 共用同一套参数与输出。
 *
 * 子命令：
 *   type-errors [pattern]        跑 `tsc --noEmit`，只列命中 pattern 的类型报错行
 *   find <pattern> [路径…]       递归按正则搜文件内容（默认排除 node_modules/.git/.next 等）
 *   scripts [filter]             列出 package.json 的脚本名（可按子串过滤）
 *   clean-next-types             删除 `.next/dev/types`（Next 类型缓存出问题时的清理）
 *
 * 参数解析不做 shell 展开：模式里含 `|`、空格等都按原样传入即可。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[dev:query]";
const DEFAULT_EXCLUDES = ["node_modules", ".git", ".next", "dist", "coverage", "log", ".tmp"];

const HELP = `用法：pnpm dev:query <子命令> [参数…]

子命令：
  type-errors [pattern]      跑 tsc --noEmit，只列命中 pattern 的类型报错行（缺省全部）
  find <pattern> [路径…]     递归按正则搜文件内容
        [--ext .ts,.tsx] [--exclude a,b] [--files-only] [--ignore-case]
  scripts [filter]           列出 package.json 脚本名（可按子串过滤）
  clean-next-types           删除 .next/dev/types 缓存目录

退出码：0 = 有结果 / 1 = 没有匹配 / 2 = 参数或运行错误
`;

/**
 * @param {string} value
 * @param {string} [flags]
 * @returns {RegExp | null}
 */
function compileRegex(value, flags = "u") {
  try {
    return new RegExp(value, flags);
  } catch (error) {
    process.stderr.write(
      `${TAG} 正则无效：${error instanceof Error ? error.message : String(error)}\n`,
    );
    return null;
  }
}

/** @param {string} dir @param {Set<string>} excludes @param {string[]} out */
function walk(dir, excludes, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!excludes.has(entry.name)) {
        walk(full, excludes, out);
      }
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

/**
 * @param {string[]} args
 * @returns {number}
 */
function runFind(args) {
  const parsed = parseCliArgs(args, {
    positionals: true,
    boolean: ["--files-only", "--ignore-case"],
    value: ["--ext"],
    multi: ["--exclude"],
  });
  if (parsed.unknown.length > 0) {
    process.stderr.write(`${TAG} find 不认识的参数：${parsed.unknown.join(" / ")}（退 2）\n`);
    return 2;
  }
  const pattern = parsed.positionals.at(0);
  const rest = parsed.positionals.slice(1);
  if (pattern === undefined) {
    process.stderr.write(`${TAG} find 缺少 <pattern>（退 2）\n`);
    return 2;
  }
  const regex = compileRegex(pattern, parsed.flags.has("--ignore-case") ? "iu" : "u");
  if (regex === null) {
    return 2;
  }
  const excludeList = parsed.lists["--exclude"] ?? [];
  const excludes = new Set(
    excludeList.length > 0
      ? excludeList
          .flatMap((item) => item.split(","))
          .map((item) => item.trim())
          .filter(Boolean)
      : DEFAULT_EXCLUDES,
  );
  const rawExt = parsed.values["--ext"];
  const exts =
    rawExt === undefined
      ? null
      : rawExt
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
  const targets = (rest.length > 0 ? rest : ["."]).map((item) => path.resolve(ROOT, item));
  const files = [];
  for (const target of targets) {
    if (!fs.existsSync(target)) {
      process.stderr.write(`${TAG} 路径不存在：${target}\n`);
      return 2;
    }
    if (fs.statSync(target).isDirectory()) {
      walk(target, excludes, files);
    } else {
      files.push(target);
    }
  }
  const filesOnly = parsed.flags.has("--files-only");
  let matches = 0;
  let truncated = false;
  for (const file of files.sort()) {
    if (exts !== null && !exts.some((ext) => file.endsWith(ext))) {
      continue;
    }
    let content;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!regex.test(content)) {
      continue;
    }
    const rel = path.relative(ROOT, file).replaceAll("\\", "/");
    if (filesOnly) {
      matches += 1;
      process.stdout.write(`${rel}\n`);
    } else {
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (!regex.test(lines[i] ?? "")) {
          continue;
        }
        matches += 1;
        process.stdout.write(`${rel}:${i + 1}:${String(lines[i] ?? "").trim()}\n`);
        if (matches >= 200) {
          truncated = true;
          break;
        }
      }
    }
    if (truncated) {
      break;
    }
  }
  if (matches === 0) {
    process.stderr.write(`${TAG} 没有匹配：${pattern}\n`);
    return 1;
  }
  if (truncated) {
    process.stderr.write(
      `${TAG} 匹配超过 200 处，只显示前 200 处（请收窄路径或加 --files-only）\n`,
    );
  }
  return 0;
}

/** @param {string[]} args @returns {number} */
function runTypeErrors(args) {
  const pattern = args.at(0);
  const filter = pattern === undefined ? null : compileRegex(pattern, "u");
  if (pattern !== undefined && filter === null) {
    return 2;
  }
  const tsc = path.join(ROOT, "node_modules/typescript/bin/tsc");
  if (!fs.existsSync(tsc)) {
    process.stderr.write(`${TAG} 找不到 node_modules/typescript，请先 pnpm install（退 2）\n`);
    return 2;
  }
  const child = spawnSync(process.execPath, [tsc, "--noEmit"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 10 * 60_000,
    maxBuffer: 1 << 26,
  });
  const output = `${child.stdout ?? ""}\n${child.stderr ?? ""}`;
  const errorLines = output
    .split(/\r?\n/)
    .filter((line) => /error TS\d+/.test(line))
    .filter((line) => filter === null || filter.test(line));
  if (errorLines.length === 0) {
    process.stdout.write(`${TAG} 没有匹配的类型报错\n`);
    return child.status === 0 ? 0 : 1;
  }
  process.stdout.write(`${errorLines.join("\n")}\n`);
  return 1;
}

/** @param {string[]} args @returns {number} */
function runScripts(args) {
  const filter = args.at(0) ?? "";
  const pkgPath = path.join(ROOT, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const scripts =
    typeof pkg.scripts === "object" && pkg.scripts !== null ? Object.keys(pkg.scripts) : [];
  const hits = scripts.filter((name) => name.includes(filter)).sort();
  if (hits.length === 0) {
    process.stderr.write(`${TAG} 没有匹配的脚本：${filter}\n`);
    return 1;
  }
  process.stdout.write(`${hits.join("\n")}\n`);
  return 0;
}

/** @returns {number} */
function runCleanNextTypes() {
  const target = path.join(ROOT, ".next/dev/types");
  if (!fs.existsSync(target)) {
    process.stdout.write(`${TAG} 已经是干净的：${path.relative(ROOT, target)}\n`);
    return 0;
  }
  fs.rmSync(target, { recursive: true, force: true });
  process.stdout.write(`${TAG} 已删除：${path.relative(ROOT, target)}\n`);
  return 0;
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function main(argv = process.argv.slice(2)) {
  const command = argv.at(0);
  const rest = argv.slice(1);
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === "type-errors") {
    return runTypeErrors(rest);
  }
  if (command === "find") {
    return runFind(rest);
  }
  if (command === "scripts") {
    return runScripts(rest);
  }
  if (command === "clean-next-types") {
    return runCleanNextTypes();
  }
  process.stderr.write(`${TAG} 不认识的子命令：${command}（退 2）\n\n${HELP}`);
  return 2;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
