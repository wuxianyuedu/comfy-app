/** FR-AG-05 三入口能力矩阵的漂移守卫：文档表是唯一对照，逐行核对 run.ts procedure、CLI 解析器与 MCP 注册表。 */
// 运行期 readdir 遍历 MCP 目录核对注册表，显式声明给「受影响用例」增量面：
// @affected-source src/
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildControlCall,
  buildStartCall,
  buildStatusCall,
  CONTROL_VERBS,
  controlVerbOf,
  parseArgs,
} from "../scripts/platform/agent-film-lib.mjs";
import { buildReviewCall, reviewActionOf } from "../scripts/platform/agent-film-review-lib.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const SPECS = read("docs/product/feature-specs/specs-17-ag.md");
const RUN_SRC = ["run.ts", "run-approve.ts"]
  .map((file) => read(path.join("src/server/api/routers", file)))
  .join("\n");
const WORKSHOP_SRC = read("src/server/api/routers/workshop.ts");
const CLI_SRC = ["agent-film-lib.mjs", "agent-film-review-lib.mjs", "agent-film-options-lib.mjs"]
  .map((file) => read(path.join("scripts/platform", file)))
  .join("\n");

const EXPECTED_PROCEDURES = [
  "status",
  "start",
  "pause",
  "resume",
  "approve",
  "cancel",
  "reviewScript",
  "reviseScript",
  "reviewShot",
  "reviewShotImage",
  "reviewCharacter",
  "autoselectShot",
  "regenerateShot",
] as const;
const CONTROL_PROCEDURES = new Set(CONTROL_VERBS.map((verb) => `run.${verb}`));
const CONTROL_VERB_SET: ReadonlySet<string> = new Set(CONTROL_VERBS);

type MatrixRow = { ability: string; cli: string; mcp: string; procedure: string };

function frAg05Section(text: string): string {
  const start = text.indexOf("#### FR-AG-05");
  expect(start).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\n#### ", start + 1);
  return text.slice(start, next === -1 ? undefined : next);
}

function cellsOf(line: string): Array<string> {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function codeOf(cell: string, label: string): string {
  const match = /^`(?<code>[^`]+)`$/.exec(cell);
  expect(match, `${label} 单元格应为单个反引号代码标识：${cell}`).not.toBeNull();
  return match?.groups?.["code"] ?? "";
}

function parseMatrix(section: string): Array<MatrixRow> {
  const lines = section.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => /^\|\s*能力\s*\|/.test(line));
  expect(headerIndex).toBeGreaterThan(0);
  expect(cellsOf(lines[headerIndex] ?? "")).toEqual([
    "能力",
    "tRPC procedure",
    "CLI 动词",
    "MCP 工具",
  ]);
  const rows: Array<MatrixRow> = [];
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.trim().startsWith("|")) {
      break;
    }
    const cells = cellsOf(line);
    expect(cells).toHaveLength(4);
    rows.push({
      ability: cells[0] ?? "",
      procedure: codeOf(cells[1] ?? "", "tRPC procedure"),
      cli: codeOf(cells[2] ?? "", "CLI 动词"),
      mcp: codeOf(cells[3] ?? "", "MCP 工具"),
    });
  }
  return rows;
}

function procedureName(identifier: string): string {
  const match = /^run\.(?<name>[A-Za-z0-9_]+)$/.exec(identifier);
  expect(match, `矩阵 procedure 应为 run.<name>：${identifier}`).not.toBeNull();
  return match?.groups?.["name"] ?? "";
}

function toSnake(name: string): string {
  return name.replaceAll(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
}

function registeredMcpTools(): Set<string> {
  const dir = path.join(ROOT, "src", "server", "mcp");
  const tools = new Set<string>();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }
    const source = readFileSync(path.join(dir, file), "utf8");
    for (const match of source.matchAll(/registerTool\(\s*"(?<tool>[a-z0-9_]+)"/g)) {
      const tool = match.groups?.["tool"];
      if (tool !== undefined) {
        tools.add(tool);
      }
    }
  }
  const controlSource = read(path.join("src/server/mcp/workshop-run-control-tool.ts"));
  for (const match of controlSource.matchAll(/verb:\s*"(?<verb>[a-z]+)"/g)) {
    const verb = match.groups?.["verb"];
    if (verb !== undefined) {
      tools.add(`workshop_run_${verb}`);
    }
  }
  return tools;
}

function expectedMcpName(proc: string): string {
  if (proc === "status") {
    return "workshop_get_run_status";
  }
  if (proc === "start") {
    return "workshop_run_to_next_stop";
  }
  if (CONTROL_VERB_SET.has(proc)) {
    return `workshop_run_${proc}`;
  }
  return `workshop_${toSnake(proc)}`;
}

function cliOptsForReview(cli: string) {
  const withArg = parseArgs([cli, "s1"]);
  return withArg.unknown?.includes("s1") ? parseArgs([cli]) : withArg;
}

describe("FR-AG-05 三入口能力矩阵", () => {
  const section = frAg05Section(SPECS);
  const rows = parseMatrix(section);
  const mcpTools = registeredMcpTools();
  const statusRow = rows.find((row) => row.procedure === "run.status");
  const startRow = rows.find((row) => row.procedure === "run.start");
  const controlRows = rows.filter((row) => CONTROL_PROCEDURES.has(row.procedure));
  const reviewRows = rows.filter(
    (row) =>
      !CONTROL_PROCEDURES.has(row.procedure) &&
      row.procedure !== "run.status" &&
      row.procedure !== "run.start",
  );

  it("文档条目标注已上线，矩阵覆盖全部核心能力且无空单元格", () => {
    expect(section).toContain("- 状态：已上线");
    expect(rows).toHaveLength(EXPECTED_PROCEDURES.length);
    expect(rows.map((row) => procedureName(row.procedure))).toEqual([...EXPECTED_PROCEDURES]);
    for (const row of rows) {
      expect(row.ability.length).toBeGreaterThan(0);
      expect(row.cli.startsWith("--")).toBe(true);
      expect(row.mcp.startsWith("workshop_")).toBe(true);
    }
  });

  it("每一行的 run.ts procedure、CLI 解析器与 MCP 注册项都对得上", () => {
    for (const row of rows) {
      const proc = procedureName(row.procedure);
      expect(RUN_SRC).toMatch(new RegExp(`^  ${proc}:\\s*authedProcedure\\b`, "m"));
      expect(CLI_SRC).toContain(`case "${row.cli}":`);
      expect(row.mcp).toBe(expectedMcpName(proc));
      expect(mcpTools.has(row.mcp), `MCP 未注册 ${row.mcp}`).toBe(true);
    }
  });

  it("CLI 状态 / 启动 / 控制动词构造的 tRPC 调用映射到同一能力", () => {
    const statusOpts = parseArgs(["--project", "p", statusRow?.cli ?? "--status"]);
    expect(statusOpts.status).toBe(true);
    expect(buildStatusCall(statusOpts).url).toContain("/api/trpc/run.status?input=");

    const startOpts = parseArgs(["--project", "p", startRow?.cli ?? "--idea", "一只猫"]);
    expect(startOpts.idea).toBe("一只猫");
    expect(buildStartCall(startOpts).url).toMatch(/\/api\/trpc\/run\.start$/);

    for (const row of controlRows) {
      const proc = procedureName(row.procedure);
      const opts = parseArgs(["--project", "p", row.cli]);
      expect(controlVerbOf(opts)).toBe(proc);
      const verb = controlVerbOf(opts) ?? "pause";
      expect(buildControlCall(verb, opts).url).toMatch(new RegExp(`/api/trpc/run\\.${proc}$`));
    }
  });

  it("CLI 评审 / 改写 / 重出经 workshop.* 转调，并与 run.ts 同名执行器对齐", () => {
    for (const row of reviewRows) {
      const proc = procedureName(row.procedure);
      const opts = cliOptsForReview(row.cli);
      expect(reviewActionOf(opts)).toBe(row.cli.slice(2));
      expect(buildReviewCall(opts).url).toMatch(new RegExp(`/api/trpc/workshop\\.${proc}$`));
      expect(WORKSHOP_SRC).toMatch(new RegExp(`^  ${proc}:\\s*authedProcedure\\b`, "m"));
    }
  });
});
