/**
 * 19 章 §19.3「数字 ⇄ 执行者 ⇄ 状态」状态列 ⇄ 现役接线的双向对账。
 *
 * 状态列是手写台账：执行者接线从读数档接成硬闸（或反过来）时，没有判据要求同批改这一列，
 * 读表的人会据此判断「这条没闸，可以放过」。本判据只读文档与三处现役接线
 * （`.githooks/pre-commit` / `.github/workflows/pr-gate.yml` / `.github/workflows/daily.yml`），
 * 不重写其它行、不调整阈值，也不改两个判据自身的行为：
 *   · 标「硬闸」的行必须在这三处之一找得到执行者；
 *   · 在这三处真实接线的判据，不得在表里标「仅评审」或「读数档」。
 */
// @affected-source docs/standards/19-代码质量最严规范.md
// @affected-source .githooks/pre-commit
// @affected-source .github/workflows/pr-gate.yml
// @affected-source .github/workflows/daily.yml
// @affected-source scripts/gates/run-ast-gates.cjs
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOC_REL = "docs/standards/19-代码质量最严规范.md";
const WIRING_RELS = [
  ".githooks/pre-commit",
  ".github/workflows/pr-gate.yml",
  ".github/workflows/daily.yml",
];
const AGGREGATE_REL = "scripts/gates/run-ast-gates.cjs";
const SCRIPT_RE = /scripts\/[A-Za-z0-9_./-]+\.(?:mjs|cjs|js)/g;
const TEST_RE = /tests\/[A-Za-z0-9_./-]+\.(?:test|spec)\.(?:ts|tsx|js|mjs)/g;
const REL_SCRIPT_RE = /["'](?<spec>\.{1,2}\/[^"']+\.(?:mjs|cjs|js))["']/g;

type TableRow = {
  executor: string;
  no: string;
  status: string;
  what: string;
};

type WiringInput = {
  aggregate: string;
  root: string;
  wiring: string;
};

function extractScripts(text: string): Array<string> {
  return [...text.matchAll(SCRIPT_RE)].map((match) => match[0]);
}

function extractTests(text: string): Array<string> {
  return [...text.matchAll(TEST_RE)].map((match) => match[0]);
}

function parseRows(doc: string): Array<TableRow> {
  return doc.split(/\r?\n/).flatMap((line) => {
    if (!/^\|\s*\d+\s*\|/.test(line)) {
      return [];
    }
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 4) {
      return [];
    }
    const [no, what, executor, status] = cells;
    if (no === undefined || what === undefined || executor === undefined || status === undefined) {
      return [];
    }
    return [{ executor, no, status, what }];
  });
}

function statusHead(status: string): string {
  return status.split(/[（(]/)[0] ?? "";
}

function isHardGate(status: string): boolean {
  return statusHead(status).includes("硬闸");
}

function isReadoutOrReviewOnly(status: string): boolean {
  const head = statusHead(status);
  return !head.includes("硬闸") && (head.includes("仅评审") || head.includes("读数档"));
}

/** 三处接线直接点名的脚本（反向对账只看直接接线，不把脚本内部引用算成接线）。 */
function directWiredScripts(wiring: string): Set<string> {
  return new Set(extractScripts(wiring));
}

/**
 * 正向对账可达的脚本：三处接线直接点名的脚本，加上它们（以及聚合档）继续引用到的脚本。
 * 这样 AST 聚合档里的成员（例如函数复杂度、吞错判据）也能追到现役执行者。
 */
function reachableWiredScripts(input: WiringInput): Set<string> {
  const refs = new Set(extractScripts(input.wiring));
  if (refs.has(AGGREGATE_REL)) {
    for (const match of input.aggregate.matchAll(/script:\s*"(?<name>[^"]+)"/g)) {
      const name = match.groups?.["name"];
      if (name !== undefined) {
        refs.add(`scripts/gates/${name}`);
      }
    }
  }
  const queue = [...refs];
  while (queue.length > 0) {
    const rel = queue.pop();
    if (rel === undefined) {
      continue;
    }
    const abs = path.join(input.root, rel);
    if (!existsSync(abs)) {
      continue;
    }
    let text: string;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const nextRefs = extractScripts(text);
    for (const match of text.matchAll(REL_SCRIPT_RE)) {
      const spec = match.groups?.["spec"];
      if (spec !== undefined) {
        nextRefs.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)));
      }
    }
    for (const ref of nextRefs) {
      if (!refs.has(ref)) {
        refs.add(ref);
        queue.push(ref);
      }
    }
  }
  return refs;
}

function hasWiredEvidence(row: TableRow, wiring: string, reachable: Set<string>): boolean {
  const refs = extractScripts(row.executor);
  if (refs.some((ref) => reachable.has(ref))) {
    return true;
  }
  if (
    extractTests(row.executor).length > 0 &&
    /vitest|full-suite-run|ci-affected-tests/.test(wiring)
  ) {
    return true;
  }
  if (/\boxlint\b/.test(row.executor) && /oxlint|pnpm run lint/.test(wiring)) {
    return true;
  }
  if (/\btsc\b/.test(row.executor) && wiring.includes("tsc --noEmit")) {
    return true;
  }
  if (
    /覆盖率|COMFY_COVERAGE_ENFORCE|coverage/.test(row.executor) &&
    /enforce-coverage|full-suite-run/.test(wiring)
  ) {
    return true;
  }
  return false;
}

function reconcile(doc: string, input: WiringInput): Array<string> {
  const rows = parseRows(doc);
  const direct = directWiredScripts(input.wiring);
  const reachable = reachableWiredScripts(input);
  const problems: Array<string> = [];
  for (const row of rows) {
    if (isHardGate(row.status) && !hasWiredEvidence(row, input.wiring, reachable)) {
      problems.push(`硬闸行找不到执行者：${row.no} ${row.what}（${row.executor}）`);
    }
    const wired = extractScripts(row.executor).filter((ref) => direct.has(ref));
    if (wired.length > 0 && isReadoutOrReviewOnly(row.status)) {
      problems.push(
        `真实接线的判据却标「仅评审 / 读数档」：${row.no} ${row.what}（${wired.join("、")}）`,
      );
    }
  }
  return problems;
}

function readWiring(): WiringInput {
  const wiring = WIRING_RELS.map((rel) => readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
  return {
    aggregate: readFileSync(path.join(ROOT, AGGREGATE_REL), "utf8"),
    root: ROOT,
    wiring,
  };
}

const SAMPLE_WIRING = 'run "x" node scripts/gates/check-patch-coverage.mjs --strict 60';
const SAMPLE_INPUT: WiringInput = { aggregate: "", root: ROOT, wiring: SAMPLE_WIRING };

describe("§19.3 状态列 ⇄ 现役接线", () => {
  it("正样本：标硬闸且脚本在三处接线之一 ⇒ 无违规", () => {
    const doc = [
      "| 8 | patch coverage | `scripts/gates/check-patch-coverage.mjs` | 硬闸（PR 档 `--strict 60`） |",
    ].join("\n");
    expect(reconcile(doc, SAMPLE_INPUT)).toEqual([]);
  });

  it("反样本：真实接线却标读数档 ⇒ 判违规", () => {
    const doc = ["| 8 | patch coverage | `scripts/gates/check-patch-coverage.mjs` | 读数档 |"].join(
      "\n",
    );
    const problems = reconcile(doc, SAMPLE_INPUT);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("真实接线的判据却标");
  });

  it("反样本：全仓读数档 / 改动面仅评审但真实接线 ⇒ 判违规", () => {
    const doc = [
      "| 10 | 仓库内容不留 tracker 号 | `scripts/gates/check-issue-refs.mjs` | 全仓：读数档；改动面：仅评审 |",
    ].join("\n");
    const input: WiringInput = {
      wiring:
        'run "仓库内容不留 tracker 号（新增行）" node scripts/gates/check-issue-refs.mjs --staged',
      aggregate: "",
      root: ROOT,
    };
    const problems = reconcile(doc, input);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("真实接线的判据却标");
  });

  it("反样本：标硬闸却找不到执行者 ⇒ 判违规", () => {
    const doc = ["| 8 | patch coverage | `scripts/gates/check-not-wired.mjs` | 硬闸 |"].join("\n");
    const problems = reconcile(doc, SAMPLE_INPUT);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("硬闸行找不到执行者");
  });

  it("真实文档：§19.3 的状态列与三处现役接线一致", () => {
    const doc = readFileSync(path.join(ROOT, DOC_REL), "utf8");
    expect(parseRows(doc).length).toBeGreaterThan(30);
    expect(reconcile(doc, readWiring())).toEqual([]);
  });
});
