/**
 * AI 任务协议第三、四阶段契约用例：风险审批门、提交证据、收尾归档与流程摩擦周报。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { isRecord } from "~/lib/is-record";
import {
  appendEvent,
  archiveRoot,
  contractPath,
  readContract,
  taskRunDir,
} from "../scripts/devtools/ai-ledger.mjs";
import { startTask } from "../scripts/devtools/ai-task.mjs";
import {
  buildCommitMessage,
  buildPrBody,
  buildShipArgs,
  listChangedPaths,
  main as submitMain,
  parseArgs as parseSubmitArgs,
  pathAllowed,
  riskGate,
  validateSubmit,
} from "../scripts/devtools/ai-submit.mjs";
import { archiveTask, main as finishMain } from "../scripts/devtools/ai-finish.mjs";
import {
  buildFrictionCandidates,
  main as frictionMain,
  renderFrictionReport,
} from "../scripts/devtools/ai-friction.mjs";

const tempDirs: Array<string> = [];

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-task-phase3-"));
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

describe("ai:submit —— 风险审批矩阵与提交前校验", () => {
  test("R0/R1 可自动合并；R2 需人工批准+回滚且不自动合并；R3 另需逐动作确认", () => {
    expect(riskGate("R0")).toMatchObject({ ok: true, autoMerge: true });
    expect(riskGate("R1")).toMatchObject({ ok: true, autoMerge: true });
    expect(riskGate("R2", {})).toMatchObject({ ok: false, autoMerge: false });
    expect(riskGate("R2", { humanApproved: true, rollback: "整笔 revert" })).toMatchObject({
      ok: true,
      autoMerge: false,
    });
    expect(riskGate("R3", { humanApproved: true, rollback: "整笔 revert" })).toMatchObject({
      ok: false,
      autoMerge: false,
    });
    expect(
      riskGate("R3", { humanApproved: true, rollback: "整笔 revert", confirmR3: true }),
    ).toMatchObject({ ok: true, autoMerge: false });
    expect(riskGate("RX")).toMatchObject({ ok: false });
  });

  test("validateSubmit：越界路径 / 风险抬高 / 缺验证记录分别拦住", () => {
    const contract = {
      taskId: "t1",
      risk: "R1",
      allowedPaths: ["src/**"],
      acceptance: ["新增入口"],
    };
    expect(pathAllowed("src/**", "src/lib/a.ts")).toBe(true);
    expect(pathAllowed("src/**", "docs/a.md")).toBe(false);
    const base = {
      contract,
      events: [{ type: "verification", result: "pass" }],
      changedPaths: ["src/lib/a.ts"],
    };
    expect(validateSubmit(base)).toMatchObject({ ok: true, code: 0, autoMerge: true });
    const outOfScope = validateSubmit({ ...base, changedPaths: ["docs/a.md"] });
    expect(outOfScope.ok).toBe(false);
    expect(outOfScope.outOfScope).toEqual(["docs/a.md"]);
    const riskHigher = validateSubmit({
      ...base,
      changedPaths: ["src-tauri/src/lib.rs"],
    });
    expect(riskHigher.ok).toBe(false);
    expect(riskHigher.problems.join("\n")).toContain("实际改动风险 R2 高于合同声明 R1");
    const noVerify = validateSubmit({ ...base, events: [] });
    expect(noVerify.ok).toBe(false);
    expect(noVerify.problems.join("\n")).toContain("没有本地验证记录");
    const failedVerify = validateSubmit({
      ...base,
      events: [
        { type: "verification", result: "pass" },
        { type: "verification", result: "fail" },
      ],
    });
    expect(failedVerify.ok).toBe(false);
  });

  test("PR 正文与提交信息由合同和验证证据生成；ship 参数带齐 --add 与审批策略", () => {
    const contract = {
      taskId: "task-x",
      goal: "补齐提交闭环",
      risk: "R2",
      approval: "human-approval",
      acceptance: ["门禁拦住越界", "PR 正文可读"],
      nonGoals: ["不改平台 API"],
      issue: 42,
    };
    const body = buildPrBody({
      contract,
      changedPaths: ["scripts/devtools/ai-submit.mjs", "tests/ai-task-phase3.test.ts"],
      events: [
        { type: "verification", result: "pass" },
        { type: "verification", result: "pass" },
      ],
      handle: "tester",
      rollback: "整笔 revert",
    });
    expect(body).toContain("**[评论人：tester]**");
    expect(body).toContain("- [x] 门禁拦住越界");
    expect(body).toContain("- 本地验证：共 2 次，通过 2 次");
    expect(body).toContain("- 回滚说明：整笔 revert");
    expect(body).toContain("## 非目标");
    expect(buildCommitMessage(contract, "chore(devflow): 补齐提交闭环")).toContain(
      "任务：task-x（风险 R2）",
    );
    const autoArgs = buildShipArgs({
      changedPaths: ["a.ts", "b.ts"],
      messageFile: "/tmp/msg.txt",
      bodyFile: "/tmp/body.md",
      title: "chore(devflow): 测试",
      autoMerge: true,
      issue: 42,
    });
    expect(autoArgs.join(" ")).toContain("--add a.ts --add b.ts");
    expect(autoArgs).toContain("--message-file");
    expect(autoArgs).toContain("--pr-body-file");
    expect(autoArgs).toContain("--mode");
    expect(autoArgs).toContain("42");
    const manualArgs = buildShipArgs({
      changedPaths: ["a.ts"],
      messageFile: "/tmp/msg.txt",
      bodyFile: "/tmp/body.md",
      title: "chore(devflow): 测试",
      autoMerge: false,
      issue: 42,
    });
    expect(manualArgs).not.toContain("--mode");
  });

  test("预演模式写出 PR 正文与提交信息，不改合同状态、不调 ship", () => {
    const root = makeRoot();
    const started = startTask(
      {
        goal: "补齐 PR 正文",
        risk: "R1",
        paths: ["src/lib/a.ts"],
        id: "task-dry-run",
        createWorktree: false,
      },
      { root, baseSha: "base-sha" },
    );
    expect(started.ok).toBe(true);
    appendEvent(root, "task-dry-run", {
      type: "verification",
      stage: "verify",
      result: "pass",
      summary: "本地验证全绿",
    });
    const parsed = parseSubmitArgs(["--id", "task-dry-run", "--dry-run", "--json"]);
    expect(parsed.id).toBe("task-dry-run");
    expect(parsed.dryRun).toBe(true);
    const code = submitMain(["--id", "task-dry-run", "--dry-run", "--json"], {
      root,
      changedPaths: ["src/lib/a.ts"],
      handle: "tester",
    });
    expect(code).toBe(0);
    const runDir = taskRunDir(root, "task-dry-run");
    expect(fs.readFileSync(path.join(runDir, "pr-body.md"), "utf8")).toContain(
      "**[评论人：tester]**",
    );
    expect(fs.readFileSync(path.join(runDir, "commit-message.txt"), "utf8")).toContain(
      "任务：task-dry-run",
    );
    expect(readContract(root, "task-dry-run")?.["status"]).toBe("active");
    expect(listChangedPaths(root, "HEAD")).toEqual([]);
  });

  test("validateSubmit 对 R2 缺人工材料给可执行提示", () => {
    const contract = {
      taskId: "t2",
      risk: "R2",
      allowedPaths: ["package.json"],
    };
    const result = validateSubmit({
      contract,
      changedPaths: ["package.json"],
      events: [{ type: "verification", result: "pass" }],
      options: {},
    });
    expect(result.ok).toBe(false);
    expect(result.problems.join("\n")).toContain("--human-approved");
    expect(result.problems.join("\n")).toContain("--rollback");
  });
});

describe("ai:finish / ai:friction —— 收尾归档与流程摩擦", () => {
  test("archiveTask 复制合同/事件/摘要/PR 正文并写 manifest", () => {
    const root = makeRoot();
    startTask(
      { goal: "归档测试", paths: ["src/lib/a.ts"], id: "task-finish", createWorktree: false },
      { root, baseSha: "base-sha" },
    );
    appendEvent(root, "task-finish", { type: "finished", result: "ok", summary: "完成" });
    const runDir = taskRunDir(root, "task-finish");
    fs.writeFileSync(path.join(runDir, "pr-body.md"), "正文", "utf8");
    const contract = readContract(root, "task-finish") ?? {};
    const archived = archiveTask({
      root,
      taskId: "task-finish",
      contract: { ...contract, status: "finished" },
      now: new Date("2027-01-02T05:00:00.000Z"),
    });
    expect(archived.dir).toBe(path.join(archiveRoot(root), "task-finish"));
    expect(archived.files).toContain("contract.json");
    expect(archived.files).toContain("events.jsonl");
    expect(archived.files).toContain("pr-body.md");
    const manifest = readJson(path.join(archived.dir, "manifest.json"));
    expect(manifest["status"]).toBe("finished");
    expect(manifest["taskId"]).toBe("task-finish");

    const finishCode = finishMain(["--id", "task-finish", "--json"], {
      root,
      skipWorktreeRemove: true,
      skipCloseIssue: true,
      now: new Date("2027-01-02T06:00:00.000Z"),
    });
    expect(finishCode).toBe(0);
    const updated = readJson(contractPath(root, "task-finish"));
    expect(updated["status"]).toBe("finished");
  });

  test("流程摩擦候选按阈值提取，并落盘 Markdown 周报", () => {
    const aggregated = {
      taskCount: 2,
      eventCount: 5,
      metrics: {
        retries: 3,
        ciRoundTrips: 3,
        humanInterventions: 1,
        issuesFiled: 0,
        gateFailuresTop: [
          { key: "lint", count: 3 },
          { key: "docs", count: 1 },
        ],
        failureReasonsTop: [{ key: "验证失败", count: 2 }],
      },
      tasks: [{ taskId: "t1", status: "verified", eventCount: 3, retries: 2 }],
    };
    const candidates = buildFrictionCandidates(aggregated);
    const gateCandidates = candidates.filter((item) => item.kind === "gate-failure");
    expect(gateCandidates).toHaveLength(1);
    expect(gateCandidates[0]?.title).toContain("lint");
    expect(candidates.map((item) => item.kind)).toEqual(
      expect.arrayContaining([
        "failure-repeat",
        "retries",
        "ci-round-trips",
        "human-interventions",
      ]),
    );
    const report = renderFrictionReport({
      since: "7d",
      cutoff: "2027-01-01T00:00:00.000Z",
      aggregated,
      candidates,
    });
    expect(report).toContain("# 流程摩擦周报");
    expect(report).toContain("lint");

    const root = makeRoot();
    const code = frictionMain(["--since", "7d", "--json"], {
      root,
      now: new Date("2027-01-02T05:00:00.000Z"),
    });
    expect(code).toBe(0);
    const outDir = path.join(root, ".workbuddy", "reports");
    const files = fs.readdirSync(outDir);
    expect(files).toContain("friction-2027-01-02.md");
    expect(fs.readFileSync(path.join(outDir, files[0] ?? ""), "utf8")).toContain("# 流程摩擦周报");
  });
});
