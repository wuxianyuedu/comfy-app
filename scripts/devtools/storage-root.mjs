#!/usr/bin/env node
/**
 * 存储根维护命令：初始化标记目录，或把当前主根一次性迁移到新根。
 *
 * 用法：
 *   pnpm storage:init <目录>
 *   pnpm storage:migrate --root <新根> [--from <旧根>] [--app-root <应用根>]
 */
import path from "node:path";
import process from "node:process";

import { initializeStorageRoot, storageMarkerPath } from "../launcher-core/storage-root.mjs";
import { migrateStorageRoot } from "../launcher-core/storage-root-migrate.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

/** @param {string} line */
function out(line) {
  writeStdout(`${line}\n`);
}

/** @param {string} message */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

/**
 * @param {string[]} argv
 * @returns {{ flags: Record<string, string | undefined>, positional: string[] }}
 */
function parseFlags(argv) {
  /** @type {Record<string, string | undefined>} */
  const flags = {};
  /** @type {string[]} */
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index] ?? "";
    if (item === "--root" || item === "--from" || item === "--app-root") {
      flags[item.slice(2)] = argv[index + 1] ?? "";
      index += 1;
    } else if (item.startsWith("--root=")) {
      flags["root"] = item.slice("--root=".length);
    } else if (item.startsWith("--from=")) {
      flags["from"] = item.slice("--from=".length);
    } else if (item.startsWith("--app-root=")) {
      flags["app-root"] = item.slice("--app-root=".length);
    } else if (item !== "") {
      positional.push(item);
    }
  }
  return { flags, positional };
}

function usage() {
  return [
    "用法：",
    "  node scripts/devtools/storage-root.mjs init <目录> [--app-root <应用根>]",
    "  node scripts/devtools/storage-root.mjs migrate --root <新根> [--from <旧根>] [--app-root <应用根>]",
  ].join("\n");
}

/** @param {string[]} argv */
function runInit(argv) {
  const { flags, positional } = parseFlags(argv);
  let rawRoot = flags["root"] ?? "";
  for (const arg of positional) {
    rawRoot = arg;
    break;
  }
  if (rawRoot === "") {
    fail(`缺少存储根目录。\n${usage()}`);
    return;
  }
  const appRoot = path.resolve(flags["app-root"] ?? process.cwd());
  const root = path.resolve(appRoot, rawRoot);
  const result = initializeStorageRoot(root);
  out(`存储根已初始化：${result.root}`);
  out(`初始化标记：${storageMarkerPath(result.root)}`);
}

/**
 * @param {string[]} argv
 * @returns {Promise<void>}
 */
async function runMigrate(argv) {
  const { flags } = parseFlags(argv);
  if (typeof flags["root"] !== "string" || flags["root"].trim() === "") {
    fail(`缺少 --root 新根目录。\n${usage()}`);
    return;
  }
  const appRoot = flags["app-root"] ?? process.cwd();
  const report = await migrateStorageRoot({
    appRoot,
    root: flags["root"],
    sourceRoot: flags["from"],
  });
  if (report.status === "already-migrated") {
    out(`主根已经是迁移目标：${report.root}`);
    return;
  }
  out(`迁移完成：${report.root}`);
  out(
    `复制 ${String(report.copied)} 个文件，跳过 ${String(report.skipped)} 个相同文件，` +
      `校验 ${String(report.verified)} 个文件通过`,
  );
  out(`旧根已保留为只读回退：${report.previousRoots.join("、")}`);
  for (const warning of report.warnings) {
    out(`告警：${warning}`);
  }
}

const [command, ...rest] = scriptArgs();
if (command === "init") {
  runInit(rest);
} else if (command === "migrate") {
  await runMigrate(rest);
} else {
  fail(usage());
}
