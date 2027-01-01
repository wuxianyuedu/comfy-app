#!/usr/bin/env node
/**
 * report-dev-cache.mjs —— Turbopack dev 持久缓存问题的**一键上报**（ISSUE #6309）。
 *
 * 背景：`experimental.turbopackFileSystemCacheForDev` 在 16.5 观察期默认开启，
 * 但 #3559 / 上游 vercel/next.js #100267 的「整页每 ~2.3s 重载一次」仍可能复现。
 * 现象是界面自己在刷、console 一条报错都没有 —— 口头描述很难对上账，所以这里
 * 把平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志尾部一次收齐，
 * 让报告直接可比较。
 *
 * 用法：
 *   pnpm dev:cache:report --note "页面每 2 秒整页刷新一次"          # 只生成报告
 *   pnpm dev:cache:report --note "…" --post                         # 评论到 ISSUE #6309
 *
 * 默认不开 `--post`：先把报告落 `.tmp/dev-cache-report.md` 并打印下一步，避免
 * 误把「只是好奇」也刷进单子。`--post` 走 `pnpm ship --comment`（平台写动作，
 * 不在本脚本里另写一套）。
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { runGateStep, runPnpmSync } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ISSUE_NUMBER = 6309;
const TAG = "[dev-cache-report]";
const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 取最近一次 nextjs stdout 日志（`log/runs/<run>/nextjs/nextjs-stdout-*.log`，
 * 按 mtime 取最新）。取不到回 null —— 没有日志不是失败，报告里如实写。
 *
 * @param {string} root
 * @returns {{path: string, lines: Array<string>} | null}
 */
export function latestNextjsLog(root) {
  const runsDir = path.join(root, "log", "runs");
  let runNames;
  try {
    runNames = fs.readdirSync(runsDir);
  } catch {
    return null;
  }
  let best = null;
  for (const runName of runNames) {
    const nextDir = path.join(runsDir, runName, "nextjs");
    let names;
    try {
      names = fs.readdirSync(nextDir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^nextjs-stdout-.*\.log$/.test(name)) {
        continue;
      }
      const abs = path.join(nextDir, name);
      let mtime;
      try {
        mtime = fs.statSync(abs).mtimeMs;
      } catch {
        continue;
      }
      if (best === null || mtime > best.mtime) {
        let text = "";
        try {
          text = fs.readFileSync(abs, "utf8");
        } catch {
          /* 读不到就只报路径；别让上报工具自己把「没有读数」变成失败。 */
        }
        best = { mtime, path: abs, text };
      }
    }
  }
  if (best === null) {
    return null;
  }
  return {
    lines: best.text.split(/\r?\n/).slice(-120),
    path: path.relative(root, best.path).replaceAll("\\", "/"),
  };
}

/**
 * 从日志尾部数「重载循环」的两个信号：`GET /workspace 200` 与 `✓ Compiled`。
 * 只做读数，不判「已复现」—— 真正的判断留给报告读者。
 *
 * @param {Array<string>} lines
 * @returns {{compiled: number, getRequests: number}}
 */
export function reloadSignals(lines) {
  let getRequests = 0;
  let compiled = 0;
  for (const line of lines) {
    if (/GET \/(?:workspace)? 200/.test(line)) {
      getRequests += 1;
    }
    if (/✓ Compiled/.test(line)) {
      compiled += 1;
    }
  }
  return { compiled, getRequests };
}

/**
 * @param {{branch: string, commit: string, env: Record<string, string | undefined>, log: {lines: Array<string>, path: string} | null, nextVersion: string, note: string, now: Date, platform: string, arch: string, node: string, appVersion: string}} input
 * @returns {string}
 */
export function buildReport(input) {
  const cache = input.env["COMFY_TURBOPACK_DEV_CACHE"] === "0" ? "关闭（=0）" : "默认开启";
  const signals = input.log === null ? null : reloadSignals(input.log.lines);
  const logBlock =
    input.log === null
      ? "（没找到 `log/runs/*/nextjs/nextjs-stdout-*.log`；请把 dev 控制台里反复出现的行贴在这里）"
      : `\`\`\`text\n${input.log.lines.join("\n")}\n\`\`\``;
  return [
    "## #3559 / #6309 dev 持久缓存回滚循环报告",
    "",
    `- 时间：${input.now.toISOString()}`,
    `- 平台：${input.platform} ${input.arch} · Node ${input.node}`,
    `- Next：${input.nextVersion} · 应用：${input.appVersion}`,
    `- 分支 / HEAD：${input.branch} / ${input.commit}`,
    `- 缓存档：${cache}`,
    `- 现象：${input.note.trim() || "（未填写：请补充你看到的现象，例如「页面每 2 秒整页刷新一次」）"}`,
    signals === null
      ? "- 日志信号：没找到日志"
      : `- 日志信号（尾部 120 行）：GET/workspace 200 × ${String(signals.getRequests)} · ✓ Compiled × ${String(signals.compiled)}`,
    "",
    `### 最近 nextjs 日志${input.log === null ? "" : `（${input.log.path}）`}`,
    "",
    logBlock,
    "",
    `> 一键重发：\`pnpm dev:cache:report --note "…" --post\``,
  ].join("\n");
}

/** @param {string} command @param {string[]} args @param {string} root */
function read(command, args, root) {
  const res = runGateStep(command, args, { cwd: root, timeoutMs: 30_000, echo: false });
  return res.ok ? res.stdout.trim() : "（读不到）";
}

/** @param {string[]} argv */
function parseArgs(argv) {
  const noteAt = argv.indexOf("--note");
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    note: noteAt === -1 ? "" : String(argv[noteAt + 1] ?? ""),
    post: argv.includes("--post"),
  };
}

/** @param {string[]} argv */
function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(
      "用法：pnpm dev:cache:report [--note <现象>] [--post]\n" +
        "  收集平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志；\n" +
        "  --post 直接评论到 ISSUE #6309，否则只写 .tmp/dev-cache-report.md。\n",
    );
    return 0;
  }
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const report = buildReport({
    appVersion: String(packageJson.version ?? ""),
    arch: process.arch,
    branch: read("git", ["rev-parse", "--abbrev-ref", "HEAD"], ROOT),
    commit: read("git", ["rev-parse", "HEAD"], ROOT),
    env: process.env,
    log: latestNextjsLog(ROOT),
    nextVersion: String(packageJson.dependencies?.next ?? packageJson.devDependencies?.next ?? ""),
    node: process.version,
    note: args.note,
    now: new Date(),
    platform: process.platform,
  });
  const out = path.join(ROOT, ".tmp", "dev-cache-report.md");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${report}\n`, "utf8");
  writeStdout(`${TAG} 报告已落 ${out}\n`);
  if (!args.post) {
    writeStdout(
      `${TAG} 确认内容后评论：pnpm ship --comment ${String(ISSUE_NUMBER)} --body-file ${out}\n` +
        `${TAG} 或加 --post 让本工具代发。\n`,
    );
    return 0;
  }
  const sent = runPnpmSync(["ship", "--comment", String(ISSUE_NUMBER), "--body-file", out], {
    cwd: ROOT,
    timeoutMs: 120_000,
  });
  writeStdout(sent.stdout);
  process.stderr.write(sent.stderr);
  if (!sent.ok) {
    process.stderr.write(`${TAG} 评论没送出去（见上面 ship 的原话），报告仍在 ${out}\n`);
    return 1;
  }
  writeStdout(`${TAG} 已评论到 ISSUE #${String(ISSUE_NUMBER)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
