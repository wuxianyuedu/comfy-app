/**
 * AI 任务合同、风险分级与过程账本的契约用例（第二阶段）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { isRecord } from "~/lib/is-record";
import { aggregateRuns, parseSinceMs } from "../scripts/devtools/ai-report.mjs";
import {
  appendEvent,
  contractPath,
  eventsPath,
  readEvents,
  summaryPath,
} from "../scripts/devtools/ai-ledger.mjs";
import { classifyPath, inferRisk } from "../scripts/devtools/ai-risk.mjs";
import { startTask } from "../scripts/devtools/ai-task.mjs";
import { formatRunReport } from "../scripts/platform/session-report.mjs";

const tempDirs: Array<string> = [];

function stringList(value: unknown): Array<string> {
  return Array.isArray(value) ? value.map(String) : [];
}

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-task-phase2-"));
  tempDirs.push(root);
  return root;
}

function readJson(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!isRecord(parsed)) {
    throw new Error(`${file} 不是 JSON 对象`);
  }
  return parsed;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("ai:task —— 风险分级与任务合同", () => {
  test("路径风险分级：文档/测试 R0、普通源码 R1、公共面 R2、密钥/权限 R3", () => {
    expect(classifyPath("docs/guides/a.md").risk).toBe("R0");
    expect(classifyPath("tests/a.test.ts").risk).toBe("R0");
    expect(classifyPath("src/lib/foo.ts").risk).toBe("R1");
    expect(classifyPath("drizzle/0001.sql").risk).toBe("R2");
    expect(classifyPath("package.json").risk).toBe("R2");
    expect(classifyPath(".env.local").risk).toBe("R3");
    expect(classifyPath("src/lib/auth/session.ts").risk).toBe("R3");
    expect(inferRisk(["docs/a.md", "src/lib/foo.ts"]).risk).toBe("R1");
    expect(inferRisk(["docs/a.md"]).risk).toBe("R0");
    expect(inferRisk([".env.local", "src/lib/foo.ts"]).risk).toBe("R3");
  });

  test("startTask 落合同与账本；显式低风险不能盖过路径推断的高风险", () => {
    const root = makeRoot();
    const now = new Date("2027-01-02T05:00:00.000Z");
    const res = startTask(
      {
        goal: "补一个普通功能",
        issue: 42,
        risk: "R0",
        paths: ["drizzle/0001.sql"],
        id: "task-contract-test",
        createWorktree: false,
      },
      { root, now, suffix: "abcd", baseSha: "base-sha" },
    );
    expect(res.ok).toBe(true);
    expect(res.taskId).toBe("task-contract-test");
    expect(res.worktreeCreated).toBe(false);
    expect(res.paths?.["contract"]).toBe(".workbuddy/tasks/task-contract-test/contract.json");
    expect(res.paths?.["events"]).toBe(".workbuddy/runs/task-contract-test/events.jsonl");
    expect(fs.existsSync(contractPath(root, "task-contract-test"))).toBe(true);

    const contract = readJson(contractPath(root, "task-contract-test"));
    expect(contract["risk"]).toBe("R2");
    expect(contract["approval"]).toBe("human-approval");
    expect(Array.isArray(contract["riskReasons"])).toBe(true);
    expect(stringList(contract["riskReasons"]).join("\n")).toContain("低于路径推断");
    expect(contract["baseSha"]).toBe("base-sha");

    const events = readEvents(root, "task-contract-test");
    expect(events.map((event) => event["type"])).toEqual(["task_created", "contract"]);
    const summary = readJson(summaryPath(root, "task-contract-test"));
    expect(summary["eventCount"]).toBe(2);
    expect(summary["status"]).toBe("started");

    const duplicate = startTask(
      { goal: "重复", id: "task-contract-test", createWorktree: false },
      { root, now, baseSha: "base-sha" },
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.code).toBe(2);
  });

  test("空目标与非法风险级别返回 2", () => {
    const root = makeRoot();
    expect(startTask({ goal: "  " }, { root }).code).toBe(2);
    expect(
      startTask({ goal: "x", risk: "R9", id: "task-bad-risk" }, { root, baseSha: null }).code,
    ).toBe(2);
  });
});

describe("ai-ledger —— 追加、脱敏与摘要", () => {
  test("凭据形状不落盘；追加后 summary 同步刷新", () => {
    const root = makeRoot();
    const base = new Date("2027-01-02T05:00:00.000Z");
    startTask(
      { goal: "脱敏测试", id: "task-redact", createWorktree: false },
      { root, now: base, baseSha: "sha" },
    );
    appendEvent(
      root,
      "task-redact",
      {
        type: "command",
        stage: "run",
        result: "info",
        summary: "Authorization: Bearer abcdefghijklmnop token=supersecret",
        data: {
          token: "sk-1234567890abcdef",
          password: "hunter2",
          note: "key sk-1234567890abcdef",
          count: 3,
        },
      },
      { now: new Date(base.getTime() + 1000) },
    );
    const raw = fs.readFileSync(eventsPath(root, "task-redact"), "utf8");
    expect(raw).not.toContain("supersecret");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("sk-1234567890abcdef");
    const event = readEvents(root, "task-redact").at(-1);
    const eventData = event?.["data"];
    expect(isRecord(eventData)).toBe(true);
    expect(isRecord(eventData) ? eventData["token"] : null).toBe("[REDACTED]");
    expect(String(event?.["summary"])).toContain("token=[REDACTED]");

    const summary = readJson(summaryPath(root, "task-redact"));
    expect(summary["eventCount"]).toBe(3);
    const counts = isRecord(summary["counts"]) ? summary["counts"] : {};
    expect(counts["byType"]).toMatchObject({
      task_created: 1,
      contract: 1,
      command: 1,
    });
  });
});

describe("ai:report —— 时间窗聚合", () => {
  test("parseSinceMs 支持相对窗口与日期，非法值返回 null", () => {
    const fixed = new Date("2027-01-02T00:00:00.000Z");
    expect(parseSinceMs("7d", fixed)).toBe(fixed.getTime() - 7 * 24 * 60 * 60 * 1000);
    expect(parseSinceMs("24h", fixed)).toBe(fixed.getTime() - 24 * 60 * 60 * 1000);
    expect(parseSinceMs("2027-01-01", fixed)).toBe(Date.parse("2027-01-01T00:00:00.000Z"));
    expect(parseSinceMs("bad", fixed)).toBeNull();
  });

  test("聚合失败门禁 Top、重试、验证红绿与首红；时间窗外事件不计入", () => {
    const root = makeRoot();
    const now = new Date("2027-01-02T10:00:00.000Z");
    startTask(
      { goal: "报告测试", id: "task-report-a", createWorktree: false },
      { root, now, baseSha: "sha" },
    );
    appendEvent(
      root,
      "task-report-a",
      {
        type: "verification",
        stage: "verify",
        result: "fail",
        summary: "pnpm ai:verify 退 1",
        data: {
          durationMs: 1200,
          gates: [
            { id: "lint", status: "fail" },
            { id: "typecheck", status: "pass" },
          ],
        },
      },
      { now: new Date(now.getTime() + 1000) },
    );
    appendEvent(root, "task-report-a", { type: "retry", stage: "verify", result: "info" });
    appendEvent(
      root,
      "task-report-a",
      { type: "verification", stage: "verify", result: "pass", summary: "pnpm ai:verify 退 0" },
      { now: new Date(now.getTime() + 2000) },
    );
    appendEvent(root, "task-report-a", { type: "ci", stage: "ci", result: "fail" });
    appendEvent(root, "task-report-a", { type: "human_intervention", stage: "review" });

    startTask(
      { goal: "旧任务", id: "task-report-old", createWorktree: false },
      { root, now: new Date("2026-12-01T00:00:00.000Z"), baseSha: "sha" },
    );
    appendEvent(
      root,
      "task-report-old",
      { type: "failure", stage: "verify", result: "fail", summary: "旧失败" },
      { now: new Date("2026-12-01T00:00:01.000Z") },
    );

    const aggregated = aggregateRuns(root, {
      sinceMs: now.getTime() - 7 * 24 * 60 * 60 * 1000,
    });
    expect(aggregated.taskCount).toBe(1);
    expect(aggregated.metrics["retries"]).toBe(1);
    expect(aggregated.metrics["ciRoundTrips"]).toBe(1);
    expect(aggregated.metrics["humanInterventions"]).toBe(1);
    expect(aggregated.metrics["verifications"]).toEqual({ total: 2, pass: 1, fail: 1 });
    expect(aggregated.metrics["gateFailuresTop"]).toEqual([{ key: "lint", count: 1 }]);
    expect(aggregated.metrics["firstRedTop"]).toEqual([{ key: "pnpm ai:verify 退 1", count: 1 }]);
  });
});

describe("report:session —— 按任务账本生成汇报", () => {
  test("formatRunReport 展示合同验收项与事件时间线", () => {
    const root = makeRoot();
    const res = startTask(
      { goal: "汇报骨架", id: "task-run-report", createWorktree: false },
      { root, now: new Date("2027-01-02T05:00:00.000Z"), baseSha: "sha" },
    );
    const markdown = formatRunReport(
      "task-run-report",
      res.contract ?? null,
      readEvents(root, "task-run-report"),
    );
    expect(markdown).toContain("# 开发汇报（任务 task-run-report）");
    expect(markdown).toContain("- [ ] pnpm ai:verify --json 全绿");
    expect(markdown).toContain("| task_created |");
  });
});
