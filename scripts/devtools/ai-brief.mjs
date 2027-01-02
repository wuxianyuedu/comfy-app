#!/usr/bin/env node
/**
 * ai-brief.mjs —— AI 开工上下文包（`pnpm ai:brief`）。
 *
 * 只编排既有读数：按改动面复用 `gates:which` 的门禁/用例/规范/E2E 三问，拼成一份
 * 有界的「本次该看什么、该跑什么」；不跑门禁、不写文件、不发明第二套判定。
 *
 * 用法：
 *   pnpm ai:brief [--changed <路径…>] [--json]
 *   `pnpm ai:brief --help`（打印用法）
 *
 * 退出码：0 = 有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 / 参数不认识）。
 */
import process from "node:process";

import { isMainModule, scriptArgs } from "../lib/cli.mjs";
import { gateResult, writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { mapE2eSelection } from "../gates/e2e-which.mjs";
import {
  collectDocs,
  collectGates,
  collectTests,
  parseArgs,
  resolveFace,
} from "../gates/gates-which.mjs";
import { appendEvent } from "./ai-ledger.mjs";
import { selectRules } from "./ai-rules.mjs";

const TAG = "[ai:brief]";
const ROOT = repoRoot(import.meta.dirname);

/**
 * 把四类事实拼成 AI 上下文包（纯函数，便于用例钉住形状）。
 *
 * @param {{via: string, files: string[], gates: ReturnType<typeof collectGates>,
 *   tests: ReturnType<typeof collectTests>, docs: ReturnType<typeof collectDocs>,
 *   e2e: ReturnType<typeof mapE2eSelection>}} facts
 * @returns {{ok: boolean, code: number, problems: string[], details: unknown, via: string,
 *   stage: "ai:brief", files: string[], gates: ReturnType<typeof collectGates>,
 *   tests: ReturnType<typeof collectTests>, docs: ReturnType<typeof collectDocs>,
 *   rules: Array<{id: string}>,
 *   e2e: ReturnType<typeof mapE2eSelection>,
 *   commands: {verify: string, testAffected: string, gatesWhich: string, e2e: string | null},
 *   nextAction: string}}
 */
export function assembleBrief(facts) {
  const problems = [];
  if (!facts.gates.ok) {
    problems.push("读不到 .githooks/pre-commit 的步骤行，门禁那一半没有结论");
  }
  if (!facts.tests.ok) {
    problems.push(`受影响用例链没取到读数：${facts.tests.reason}`);
  }
  const code = problems.length === 0 ? 0 : 2;
  const commands = {
    verify: "pnpm verify:changed --json",
    testAffected: "pnpm test:affected --json",
    gatesWhich: "pnpm gates:which --json",
    e2e: facts.e2e.command,
  };
  const rules = selectRules(facts.files);
  const gate = gateResult({
    code,
    problems,
    details: {
      via: facts.via,
      files: facts.files,
      gates: facts.gates,
      tests: facts.tests,
      docs: facts.docs,
      rules,
      e2e: facts.e2e,
      commands,
    },
  });
  return {
    ...gate,
    stage: "ai:brief",
    via: facts.via,
    files: facts.files,
    gates: facts.gates,
    tests: facts.tests,
    docs: facts.docs,
    rules,
    e2e: facts.e2e,
    commands,
    nextAction: code === 0 ? "run-verify-changed" : "resolve-missing-context",
  };
}

/**
 * 人读摘要：只摆关键读数与下一步，不在终端倾倒全部用例名。
 *
 * @param {ReturnType<typeof assembleBrief>} brief
 * @returns {string}
 */
function renderHuman(brief) {
  const gates = brief.gates;
  const tests = brief.tests;
  const docs = brief.docs;
  const lines = [
    `${TAG} 改动面 ${brief.files.length} 个路径（${brief.via}）`,
    `  · 门禁：本地先跑 \`pnpm verify:changed --json\`；钩子本地形态档 ${gates.localTier} 条、重档 ${gates.heavy} 条（重档不自动跑）`,
  ];
  if (gates.hit.length > 0) {
    lines.push(`  · 命中的收窄面：${gates.hit.map((x) => x.label).join(" / ")}`);
  }
  lines.push(
    `  · 受影响用例：${tests.ok ? `模式 ${tests.mode}，共 ${tests.tests.length} 份（固定 ${tests.fixedStructural} + 受影响 ${tests.affected}）` : "⚠ 没取到读数"}`,
  );
  if (docs.matched.length === 0) {
    lines.push("  · 必读规范：按路径未命中（按动作判断的三项仍要对照）");
  } else {
    for (const entry of docs.matched) {
      lines.push(`  · 必读规范：${entry.scope} → ${entry.doc} ${entry.spec}`);
    }
  }
  for (const entry of docs.actionOnly) {
    lines.push(`  · 按动作对照：${entry.scope} → ${entry.doc} ${entry.spec}`);
  }
  lines.push(
    `  · 命中硬规则：${brief.rules.length} 条（详情 pnpm ai:rules --changed <路径…> --json）`,
  );
  lines.push(
    `  · E2E：${brief.e2e.specs.length > 0 ? brief.e2e.specs.join(" / ") : "无登记（自行判断）"}`,
  );
  lines.push(`  · 下一步：${brief.commands.verify}`);
  return `${lines.join("\n")}\n`;
}

/**
 * @param {string[]} [argv]
 * @returns {number}
 */
export function main(argv = scriptArgs()) {
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(
      "用法：\n" +
        "  pnpm ai:brief [--changed <路径…>] [--json]\n" +
        "  按改动面输出本次最小上下文包（门禁/用例/规范/E2E + 可执行下一步）；只读，不跑门禁。\n" +
        "退出码：0 = 有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 / 参数不认识）\n",
    );
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2，没有结论）\n`);
    return 2;
  }
  if (args.changed?.length === 0) {
    process.stderr.write(`${TAG} \`--changed\` 后面没有路径 —— 这不是「改动面为空」（退 2）\n`);
    return 2;
  }
  const face = resolveFace(args.changed, {});
  if (!face.ok) {
    process.stderr.write(`${TAG} 没有结论：取不到改动面（${face.reason}）（退 2）\n`);
    return 2;
  }
  const files = [...new Set([...face.files, ...face.renamedFrom])]
    .map((f) => String(f).replaceAll("\\", "/"))
    .filter(Boolean);
  if (files.length === 0) {
    process.stderr.write(`${TAG} 没有结论：改动面为空（${face.via}）（退 2）\n`);
    return 2;
  }
  const brief = assembleBrief({
    via: face.via,
    files,
    gates: collectGates(files),
    tests: collectTests(files),
    docs: collectDocs(files),
    e2e: mapE2eSelection(files),
  });
  const taskId = process.env["COMFY_AI_TASK_ID"]?.trim() ?? "";
  if (taskId !== "") {
    try {
      appendEvent(ROOT, taskId, {
        type: "context_loaded",
        stage: "brief",
        result: brief.code === 0 ? "ok" : "fail",
        summary: `上下文包：${files.length} 个路径，必读规范 ${brief.docs.matched.length} 条`,
        data: {
          files: files.slice(0, 20),
          docs: brief.docs.matched.map((entry) => entry.spec).slice(0, 20),
          rules: brief.rules.map((rule) => rule.id).slice(0, 20),
          tests: brief.tests.tests.slice(0, 20),
        },
      });
    } catch (error) {
      process.stderr.write(
        `${TAG} 账本写入失败（不影响上下文包）：${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  }
  if (args.json) {
    writeStdout(`${JSON.stringify(brief, null, 2)}\n`);
  } else {
    writeStdout(renderHuman(brief));
  }
  return brief.code;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
