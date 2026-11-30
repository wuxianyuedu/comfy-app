/**
 * workflow:validate —— 工作流 JSON 离线校验 CLI（ISSUE #5411）。
 *
 * 导入前在本地判「这份 RAW 能不能用」：RAW 形状、节点重复、断链、模式声明、
 * 对外参数落点。判据全在 `scripts/lib/workflow-validate.mjs`（纯函数、零依赖），
 * 这里只做「读文件 → 调用 → 打印 → 定退出码」，不复制任何判定（§12.12 / §12.20）。
 *
 * 用法：`pnpm workflow:validate <file.json> [--json]`
 * 退出码：0 = 无 error（warning 只提示）；1 = 有 error；2 = 用法错 / 读不到文件 / JSON 解析失败。
 *
 * 不联网、不写仓库文件：要查「缺哪些节点类」（object_info）是另一趟在线判据，
 * 本入口故意不带这个面，避免把离线工具变成网络工具。
 */
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { hasErrors, validateWorkflow } from "../lib/workflow-validate.mjs";

/** 人读报告：读数一行 + 每条 issue 一行。 */
/**
 * @param {import("../lib/workflow-validate.mjs").Report} report
 * @param {{ file: string, log: (s: string) => void }} ctx
 */
function printHuman(report, { file, log }) {
  const { nodeCount, linkCount, modes, resolvedParams } = report.stats;
  const errors = report.issues.filter((i) => i.level === "error").length;
  const warnings = report.issues.length - errors;
  log(`[workflow:validate] ${file}`);
  log(
    `  节点 ${nodeCount} · 连线 ${linkCount} · 模式 ${modes.length > 0 ? modes.join(",") : "（无）"} · ` +
      `已落点参数 ${resolvedParams} · 错误 ${errors} · 警告 ${warnings}`,
  );
  for (const item of report.issues) {
    log(`  [${item.level === "error" ? "错误" : "警告"}] ${item.code} · ${item.message}`);
  }
  if (report.issues.length === 0) {
    log("  ✓ 离线判据全过（不含 ComfyUI 节点类存在性，那需要 object_info）。");
  }
}

/**
 * 跑一次校验。抽成函数便于用例直接喂 JSON 文本、不真起子进程。
 *
 * @param {{ text: string, file?: string, json?: boolean, log?: (s: string) => void }} opts
 * @returns {number} 退出码（0/1）
 */
export function runValidation({
  text,
  file = "<stdin>",
  json = false,
  log = (s) => process.stdout.write(`${s}\n`),
}) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (json) {
      log(
        JSON.stringify({
          file,
          fatal: "JSON 解析失败",
          issues: [{ level: "error", code: "JSON_PARSE", message: "文件不是有效 JSON" }],
        }),
      );
    } else {
      log(`[workflow:validate] ${file}：JSON 解析失败，请检查文件内容。`);
    }
    return 2;
  }
  const report = validateWorkflow(parsed);
  if (json) {
    log(JSON.stringify({ file, ...report }, null, 2));
  } else {
    printHuman(report, { file, log });
  }
  return hasErrors(report) ? 1 : 0;
}

/** @param {string[]} argv */
async function main(argv) {
  const json = argv.includes("--json");
  const positional = argv.filter((a) => a !== "--json");
  if (positional.length !== 1 || argv.some((a) => a.startsWith("-") && a !== "--json")) {
    process.stderr.write(
      "用法：pnpm workflow:validate <file.json> [--json]\n" +
        "  离线校验 ComfyUI RAW 工作流；不联网、不写仓库文件。\n" +
        "  退出码：0 全过 · 1 有错误 · 2 用法错或读不到文件。\n",
    );
    return 2;
  }
  const file = positional[0];
  if (file === undefined) {
    process.stderr.write("用法：pnpm workflow:validate <file.json> [--json]\n");
    return 2;
  }
  let text;
  try {
    text = String(await readFile(file, "utf8"));
  } catch {
    process.stderr.write(`[workflow:validate] 读不到文件：${file}\n`);
    return 2;
  }
  return runValidation({ text, file, json });
}

/* 只在作为 CLI 直接运行时执行主流程；被 import 时仅暴露纯函数。 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
