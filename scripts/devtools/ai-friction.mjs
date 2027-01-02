#!/usr/bin/env node
/**
 * ai-friction.mjs —— 周期性流程摩擦报告（`pnpm ai:friction`）。
 *
 * 按时间窗聚合任务账本，输出失败门禁 Top、重复失败原因、重试 / CI 往返 / 人工介入等
 * 摩擦候选，并落盘到 `.workbuddy/reports/friction-<日期>.md`；`--file-issues` 时可把候选
 * 逐条交给 `pnpm ship --new-issue` 立案（默认只出报告，不写平台）。
 *
 * 用法：
 *   pnpm ai:friction [--since 7d|24h|YYYY-MM-DD] [--out <文件>] [--file-issues] [--json]
 *   pnpm ai:friction --help
 *
 * 退出码：0 = 有报告；1 = 部分候选立案失败；2 = 参数不成立。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { runGateStep } from "../lib/proc.mjs";
import { reportsRoot, resolveTaskRoot } from "./ai-ledger.mjs";
import { aggregateRuns, parseSinceMs } from "./ai-report.mjs";

const TAG = "[ai:friction]";
const ROOT = repoRoot(import.meta.dirname);

/**
 * 从聚合读数里提取需要跟踪的流程摩擦候选（纯函数）。
 *
 * @param {{taskCount: number, eventCount: number, metrics: Record<string, unknown>,
 *   tasks: Array<Record<string, unknown>>}} aggregated
 * @returns {Array<{kind: string, title: string, detail: string, count: number}>}
 */
export function buildFrictionCandidates(aggregated) {
  const metrics = aggregated.metrics;
  /** @param {unknown} value */
  const top = (value) =>
    Array.isArray(value)
      ? value
          .filter((item) => typeof item === "object" && item !== null)
          .map((item) => ({
            key: String(item["key"] ?? "unknown"),
            count: Number(item["count"] ?? 0),
          }))
      : [];
  const candidates = [];
  for (const item of top(metrics["gateFailuresTop"])) {
    if (item.count >= 2) {
      candidates.push({
        kind: "gate-failure",
        title: `流程摩擦：门禁 ${item.key} 反复判红`,
        detail: `时间窗内 ${item.count} 次验证在 ${item.key} 判红，检查判据稳定性、提示可读性或本地预防入口。`,
        count: item.count,
      });
    }
  }
  for (const item of top(metrics["failureReasonsTop"])) {
    if (item.count >= 2) {
      candidates.push({
        kind: "failure-repeat",
        title: `流程摩擦：失败原因反复出现（${item.key.slice(0, 24)}）`,
        detail: `同一失败原因出现 ${item.count} 次：${item.key}`,
        count: item.count,
      });
    }
  }
  if (Number(metrics["retries"] ?? 0) >= 3) {
    candidates.push({
      kind: "retries",
      title: "流程摩擦：任务验证重试偏多",
      detail: `时间窗内记录 ${String(metrics["retries"])} 次 retry，检查验证入口是否缺少更早反馈。`,
      count: Number(metrics["retries"]),
    });
  }
  if (Number(metrics["ciRoundTrips"] ?? 0) >= 3) {
    candidates.push({
      kind: "ci-round-trips",
      title: "流程摩擦：CI 往返次数偏多",
      detail: `时间窗内记录 ${String(metrics["ciRoundTrips"])} 次 CI 往返，检查本地可复现覆盖是否不足。`,
      count: Number(metrics["ciRoundTrips"]),
    });
  }
  if (Number(metrics["humanInterventions"] ?? 0) >= 1) {
    candidates.push({
      kind: "human-interventions",
      title: "流程摩擦：任务需要人工介入",
      detail: `时间窗内记录 ${String(metrics["humanInterventions"])} 次人工介入，回看卡点是否可以前移为入口或规范。`,
      count: Number(metrics["humanInterventions"]),
    });
  }
  return candidates;
}

/**
 * 渲染周报 Markdown。
 *
 * @param {{since: string, cutoff: string,
 *   aggregated: {taskCount: number, eventCount: number, metrics: Record<string, unknown>,
 *     tasks: Array<Record<string, unknown>>},
 *   candidates: ReturnType<typeof buildFrictionCandidates>}} input
 * @returns {string}
 */
export function renderFrictionReport(input) {
  const metrics = input.aggregated.metrics;
  const lines = [
    "# 流程摩擦周报",
    "",
    `- 时间窗：${input.since}（自 ${input.cutoff}）`,
    `- 任务数：${input.aggregated.taskCount} · 事件数：${input.aggregated.eventCount}`,
    `- 重试：${String(metrics["retries"] ?? 0)} · CI 往返：${String(metrics["ciRoundTrips"] ?? 0)} · 人工介入：${String(metrics["humanInterventions"] ?? 0)} · 已立单：${String(metrics["issuesFiled"] ?? 0)}`,
    "",
    "## 摩擦候选（发现即立案）",
    "",
  ];
  if (input.candidates.length === 0) {
    lines.push("- 本窗口没有达到阈值的摩擦候选。");
  } else {
    input.candidates.forEach((candidate, index) => {
      lines.push(
        `${index + 1}. **${candidate.title}**（${candidate.kind} · 计数 ${candidate.count}）`,
      );
      lines.push(`   - ${candidate.detail}`);
    });
  }
  const gateTop = Array.isArray(metrics["gateFailuresTop"]) ? metrics["gateFailuresTop"] : [];
  if (gateTop.length > 0) {
    lines.push("", "## 失败门禁 Top", "");
    for (const item of gateTop) {
      if (typeof item === "object" && item !== null) {
        lines.push(`- ${String(item["key"] ?? "")}：${String(item["count"] ?? 0)} 次`);
      }
    }
  }
  lines.push("", "## 任务清单", "");
  for (const task of input.aggregated.tasks) {
    lines.push(
      `- ${String(task["taskId"] ?? "")}：${String(task["status"] ?? "")}，事件 ${String(task["eventCount"] ?? 0)} 条，重试 ${String(task["retries"] ?? 0)}`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--file-issues"],
    value: ["--since", "--out"],
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    fileIssues: parsed.flags.has("--file-issues"),
    since: parsed.values["--since"] ?? "7d",
    out: parsed.values["--out"] ?? "",
    unknown: parsed.unknown,
  };
}

/**
 * @param {{root: string, candidate: {title: string, detail: string}, now: Date}} input
 * @returns {{ok: boolean, code: number}}
 */
function fileCandidateIssue(input) {
  const mainRoot = resolveTaskRoot(input.root);
  const dir = path.join(mainRoot, ".tmp", "friction-issues");
  fs.mkdirSync(dir, { recursive: true });
  const slug = `${input.now.getTime()}-${Math.abs([...input.candidate.title].reduce((sum, ch) => sum + (ch.codePointAt(0) ?? 0), 0))}`;
  const bodyFile = path.join(dir, `${slug}.md`);
  const body = `**[评论人：doubao]**\n\n## 现象\n\n${input.candidate.detail}\n\n## 期望\n\n由流程摩擦周报自动立案，按需排查并收口。\n`;
  fs.writeFileSync(bodyFile, body, "utf8");
  const ship = path.join(mainRoot, "scripts", "ship", "ship.mjs");
  const res = runGateStep(
    process.execPath,
    [
      ship,
      "--new-issue",
      input.candidate.title.slice(0, 72),
      "--issue-body-file",
      bodyFile,
      "--priority",
      "P2",
    ],
    { cwd: mainRoot, timeoutMs: 180_000, echo: false },
  );
  const code = typeof res.status === "number" ? res.status : 1;
  return { ok: code === 0, code };
}

const USAGE =
  "用法：\n" +
  "  pnpm ai:friction [--since 7d|24h|YYYY-MM-DD] [--out <文件>] [--file-issues] [--json]\n" +
  "  生成流程摩擦报告（失败门禁 Top / 重试 / CI 往返 / 人工介入 / 立案候选）。\n" +
  "退出码：0 = 有报告；1 = 部分候选立案失败；2 = 参数不成立\n";

/**
 * @param {string[]} argv
 * @param {{root?: string, now?: Date, skipFileIssues?: boolean}} [deps]
 * @returns {number}
 */
export function main(argv = scriptArgs(), deps = {}) {
  const root = deps.root ?? ROOT;
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(USAGE);
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2）\n`);
    return 2;
  }
  const now = deps.now ?? new Date();
  const sinceMs = parseSinceMs(args.since, now);
  if (sinceMs === null) {
    process.stderr.write(`${TAG} --since 解析不了：${args.since}（退 2）\n`);
    return 2;
  }
  const aggregated = aggregateRuns(root, { sinceMs });
  const candidates = buildFrictionCandidates(aggregated);
  const report = renderFrictionReport({
    since: args.since,
    cutoff: new Date(sinceMs).toISOString(),
    aggregated,
    candidates,
  });
  const date = now.toISOString().slice(0, 10);
  const outFile = args.out
    ? path.resolve(args.out)
    : path.join(reportsRoot(root), `friction-${date}.md`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, report, "utf8");
  const filed = [];
  if (args.fileIssues) {
    for (const candidate of candidates) {
      filed.push(
        deps.skipFileIssues
          ? { title: candidate.title, ok: true, code: 0 }
          : { title: candidate.title, ...fileCandidateIssue({ root, candidate, now }) },
      );
    }
  }
  const failed = filed.filter((item) => !item.ok);
  const result = {
    ok: failed.length === 0,
    code: failed.length === 0 ? 0 : 1,
    stage: "ai:friction",
    since: args.since,
    cutoff: new Date(sinceMs).toISOString(),
    reportFile: outFile,
    taskCount: aggregated.taskCount,
    eventCount: aggregated.eventCount,
    candidates,
    filed,
    problems: failed.map((item) => `立案失败：${item.title}`),
  };
  if (args.json) {
    writeStdout(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    writeStdout(
      `${TAG} 报告已生成：${outFile}\n` +
        `  任务 ${aggregated.taskCount} 个 · 事件 ${aggregated.eventCount} 条 · 立案候选 ${candidates.length} 条` +
        `${filed.length > 0 ? ` · 已立案 ${filed.length - failed.length}/${filed.length}` : ""}\n`,
    );
  }
  return result.code;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
