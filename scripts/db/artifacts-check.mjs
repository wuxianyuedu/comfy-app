#!/usr/bin/env node
/**
 * artifacts-check.mjs —— 产物完整性体检（主动入口，只读）。
 *
 * 扫描库里引用的 /api/generated/... 产物路径，核对盘上是否存在。
 * 不改数据库、不改产物文件；结果落盘到 data/backups/last-artifacts-check.json。
 *
 * 用法：`pnpm db:artifacts-check [--json]`
 * 退码：0 = 全在；1 = 有缺失；2 = 没跑起来（参数错 / 库不存在 / 存储根不可用）。
 */
import process from "node:process";
import { pathToFileURL } from "node:url";

import { runArtifactsCheck } from "./db-backup-core.mjs";

const USAGE_TEXT = "用法：pnpm db:artifacts-check [--json]\n";

/** @param {string[]} argv */
export function usageReject(argv) {
  const unknown = argv.filter((arg) => arg !== "--json" && arg !== "--help");
  if (unknown.length > 0) {
    return { code: 2, message: `未知参数：${unknown.join(" ")}\n${USAGE_TEXT}` };
  }
  return null;
}

/** @param {string[]} argv */
function main(argv) {
  if (argv.includes("--help")) {
    process.stdout.write(USAGE_TEXT);
    return 0;
  }
  const reject = usageReject(argv);
  if (reject) {
    process.stderr.write(reject.message);
    return reject.code;
  }
  const json = argv.includes("--json");
  const result = runArtifactsCheck(process.cwd(), { databaseUrl: process.env["DATABASE_URL"] });
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (!result.ok) {
    process.stderr.write(`[db:artifacts-check] ${result.reason}\n`);
  } else {
    process.stdout.write(
      `[db:artifacts-check] 引用产物 ${result.total} 个 · 缺失 ${result.missing.length} 个\n`,
    );
    for (const item of result.missing.slice(0, 20)) {
      process.stdout.write(`  缺失：${item}\n`);
    }
    if (result.missing.length > 20) {
      process.stdout.write(`  ... 其余 ${result.missing.length - 20} 个省略\n`);
    }
  }
  if (!result.ok) {
    return 2;
  }
  return result.missing.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
