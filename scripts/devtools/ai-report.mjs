/**
 * ai-report.mjs —— AI 任务过程账本聚合读账口（`pnpm ai:report`）。
 *
 * 读取 `.workbuddy/runs/<taskId>/events.jsonl`，按时间窗聚合阶段失败 Top N、重试、
 * CI 往返、人工介入与首红原因，供后续流程优化使用；只读，不修改账本、不判红。
 *
 * 用法：
 *   pnpm ai:report [--since 7d|24h|YYYY-MM-DD] [--json]（按时间窗聚合，可输出 JSON）
 *   pnpm ai:report --help
 *
 * 退出码：0 = 有读数（窗口内没有事件也算有读数，给零值）；2 = 参数读不出 / 目录读不到。
 */
import fs from "node:fs";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { isRecord, readEvents, readSummary, runsRoot } from "./ai-ledger.mjs";

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[ai:report]";

/**
 * 解析时间窗：`7d` / `24h` / `YYYY-MM-DD`；解析不了返回 null。
 *
 * @param {string} raw
 * @param {Date} [now]
 * @returns {number | null}
 */
export function parseSinceMs(raw, now = new Date()) {
  const value = raw.trim();
  const relative = /^(?<count>\d+)(?<unit>[hd])$/.exec(value)?.groups;
  if (relative) {
    const n = Number(relative["count"]);
    const unit = relative["unit"] === "d" ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000;
    return now.getTime() - n * unit;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = Date.parse(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * @param {Map<string, number>} counts
 * @param {string} key
 */
function bump(counts, key) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/**
 * @param {Map<string, number>} counts
 * @param {number} limit
 * @returns {Array<{key: string, count: number}>}
 */
function top(counts, limit = 10) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

/**
 * @param {unknown} value
 * @returns {Array<{key: string, count: number}>}
 */
function parseTop(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(isRecord)
    .map((item) => ({ key: String(item["key"] ?? ""), count: Number(item["count"] ?? 0) }));
}

/**
 * @param {unknown} event
 * @param {Map<string, number>} gateFailures
 */
function recordGateFailures(event, gateFailures) {
  const data = isRecord(event) && isRecord(event["data"]) ? event["data"] : {};
  const gates = Array.isArray(data["gates"]) ? data["gates"] : [];
  for (const gate of gates) {
    if (isRecord(gate) && gate["status"] === "fail") {
      bump(gateFailures, String(gate["id"] ?? "unknown"));
    }
  }
}

/**
 * 聚合指定时间窗内的全部任务账本。
 *
 * @param {string} root
 * @param {{sinceMs: number}} options
 * @returns {{taskCount: number, eventCount: number, metrics: Record<string, unknown>, tasks: Array<Record<string, unknown>>}} 任务聚合读数
 */
export function aggregateRuns(root, { sinceMs }) {
  const dir = runsRoot(root);
  const taskDirs = fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  /** @type {Record<string, number>} */
  const byType = {};
  const gateFailures = new Map();
  const failureReasons = new Map();
  const firstReds = new Map();
  /** @type {Record<string, number>} */
  const stageDurations = {};
  let retries = 0;
  let ciRoundTrips = 0;
  let humanInterventions = 0;
  let issuesFiled = 0;
  let prs = 0;
  let merged = 0;
  let verificationTotal = 0;
  let verificationPass = 0;
  let verificationFail = 0;
  let eventCount = 0;
  const tasks = [];
  for (const taskId of taskDirs) {
    const all = readEvents(root, taskId);
    const events = all.filter((event) => {
      const ts = Date.parse(String(event["ts"] ?? ""));
      return Number.isFinite(ts) && ts >= sinceMs;
    });
    if (events.length === 0) {
      continue;
    }
    eventCount += events.length;
    let firstRed = null;
    let taskVerification = 0;
    let taskFail = 0;
    let taskPass = 0;
    let taskRetries = 0;
    for (const event of events) {
      const type = String(event["type"] ?? "unknown");
      byType[type] = (byType[type] ?? 0) + 1;
      const data = isRecord(event["data"]) ? event["data"] : {};
      if (typeof data["durationMs"] === "number") {
        stageDurations[type] = (stageDurations[type] ?? 0) + data["durationMs"];
      }
      if (type === "retry") {
        retries += 1;
        taskRetries += 1;
      } else if (type === "ci") {
        ciRoundTrips += 1;
      } else if (type === "human_intervention") {
        humanInterventions += 1;
      } else if (type === "issue_filed") {
        issuesFiled += 1;
      } else if (type === "pr") {
        prs += 1;
      } else if (type === "merged") {
        merged += 1;
      } else if (type === "verification") {
        verificationTotal += 1;
        taskVerification += 1;
        const result = String(event["result"] ?? "");
        if (result === "pass") {
          verificationPass += 1;
          taskPass += 1;
        } else if (result === "fail") {
          verificationFail += 1;
          taskFail += 1;
          const reason = String(event["summary"] ?? "验证失败");
          firstRed ??= reason;
          bump(firstReds, reason);
        }
        recordGateFailures(event, gateFailures);
      } else if (type === "failure") {
        const reason = String(event["summary"] ?? "未命名失败");
        firstRed ??= reason;
        bump(failureReasons, reason);
      }
    }
    const summary = readSummary(root, taskId);
    tasks.push({
      taskId,
      eventCount: events.length,
      status: typeof summary?.["status"] === "string" ? summary["status"] : "unknown",
      firstRed,
      verification: { total: taskVerification, pass: taskPass, fail: taskFail },
      retries: taskRetries,
    });
  }
  const taskCount = tasks.length;
  return {
    taskCount,
    eventCount,
    metrics: {
      tasks: taskCount,
      events: eventCount,
      byType,
      retries,
      ciRoundTrips,
      humanInterventions,
      issuesFiled,
      prs,
      merged,
      verifications: {
        total: verificationTotal,
        pass: verificationPass,
        fail: verificationFail,
      },
      gateFailuresTop: top(gateFailures),
      failureReasonsTop: top(failureReasons),
      firstRedTop: top(firstReds),
      stageDurationsMs: stageDurations,
    },
    tasks,
  };
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json"],
    value: ["--since"],
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    since: parsed.values["--since"] ?? "7d",
    unknown: parsed.unknown,
  };
}

/**
 * @param {string[]} argv
 * @param {{root?: string, now?: Date}} [deps]
 * @returns {number}
 */
export function main(argv = scriptArgs(), deps = {}) {
  const root = deps.root ?? ROOT;
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(
      "用法：\n" +
        "  pnpm ai:report [--since 7d|24h|YYYY-MM-DD] [--json]\n" +
        "  聚合 .workbuddy/runs 账本：失败 Top N / 重试 / CI 往返 / 人工介入 / 首红原因。\n" +
        "退出码：0 = 有读数（零事件也是零值读数）；2 = 参数或目录读不出\n",
    );
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2）\n`);
    return 2;
  }
  const sinceMs = parseSinceMs(args.since, deps.now);
  if (sinceMs === null) {
    process.stderr.write(`${TAG} --since 解析不了：${args.since}（示例：7d / 24h / 2027-01-01）\n`);
    return 2;
  }
  let aggregated;
  try {
    aggregated = aggregateRuns(root, { sinceMs });
  } catch (error) {
    process.stderr.write(
      `${TAG} 读取账本失败：${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  const result = {
    ok: true,
    code: 0,
    stage: "ai:report",
    since: args.since,
    cutoff: new Date(sinceMs).toISOString(),
    ...aggregated,
  };
  if (args.json) {
    writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  const m = aggregated.metrics;
  const gateTop = parseTop(m["gateFailuresTop"]);
  const reasonTop = parseTop(m["failureReasonsTop"]);
  const verification = isRecord(m["verifications"]) ? m["verifications"] : {};
  const lines = [
    `${TAG} 时间窗 ${args.since}（自 ${result.cutoff}）`,
    `  任务 ${aggregated.taskCount} 个 · 事件 ${aggregated.eventCount} 条 · 验证 ${String(verification["total"] ?? 0)} 次（红 ${String(verification["fail"] ?? 0)}）`,
    `  重试 ${String(m["retries"] ?? 0)} · CI 往返 ${String(m["ciRoundTrips"] ?? 0)} · 人工介入 ${String(m["humanInterventions"] ?? 0)} · 已立单 ${String(m["issuesFiled"] ?? 0)}`,
  ];
  if (gateTop.length > 0) {
    lines.push(
      `  失败门禁 Top：${gateTop.map((x) => `${String(x.key)}×${String(x.count)}`).join(" / ")}`,
    );
  }
  if (reasonTop.length > 0) {
    lines.push(
      `  失败原因 Top：${reasonTop.map((x) => `${String(x.key)}×${String(x.count)}`).join(" / ")}`,
    );
  }
  writeStdout(`${lines.join("\n")}\n`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
