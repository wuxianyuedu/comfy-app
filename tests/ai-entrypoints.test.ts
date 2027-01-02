/**
 * AI 原生入口第一阶段的契约用例：
 *   · `pnpm ai:brief` 把既有四问事实拼成有界上下文包（不另发明判定）；
 *   · `pnpm ai:verify` 把 `verify:changed --json` 归一成统一的信封；
 *   · `AGENTS.md` 点名的核心闭环入口必须都在 `package.json` 里真实存在。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { assembleBrief } from "../scripts/devtools/ai-brief.mjs";
import {
  normalizeVerifyResult,
  parseArgs as parseVerifyArgs,
} from "../scripts/devtools/ai-verify.mjs";
import { collectDocs, collectGates } from "../scripts/gates/gates-which.mjs";
import { mapE2eSelection } from "../scripts/gates/e2e-which.mjs";
import { isRecord } from "~/lib/is-record";

const BRIEF = join(process.cwd(), "scripts", "devtools", "ai-brief.mjs");
const VERIFY = join(process.cwd(), "scripts", "devtools", "ai-verify.mjs");

function makeFacts(overrides: Partial<Parameters<typeof assembleBrief>[0]> = {}) {
  const files = ["src/lib/endpoints.ts"];
  return {
    via: "--changed（显式名单）",
    files,
    gates: collectGates(files),
    tests: {
      ok: true as const,
      mode: "narrow",
      tests: ["tests/x.test.ts"],
      reasons: {},
      fixedStructural: 1,
      affected: 0,
    },
    docs: collectDocs(files),
    e2e: mapE2eSelection(files),
    ...overrides,
  };
}

describe("ai:brief —— 上下文包拼装", () => {
  test("有读数 ⇒ code=0，四问事实与可执行命令都在，下一步是跑 verify:changed", () => {
    const brief = assembleBrief(makeFacts());
    expect(brief).toMatchObject({
      ok: true,
      code: 0,
      stage: "ai:brief",
      nextAction: "run-verify-changed",
    });
    expect(brief.docs.matched.map((x) => x.scope)).toContain("lib 层边界与门禁");
    expect(brief.rules.map((rule) => rule.id)).toContain("lib-boundaries-and-size");
    expect(brief.commands).toMatchObject({
      verify: "pnpm verify:changed --json",
      testAffected: "pnpm test:affected --json",
      gatesWhich: "pnpm gates:which --json",
    });
    expect(brief.e2e).toHaveProperty("specs");
  });

  test("用例链读不到 ⇒ 退 2 并把原因写进 problems（不伪装成空清单）", () => {
    const brief = assembleBrief(
      makeFacts({
        tests: {
          ok: false,
          reason: "affected-tests 退出码 2",
          mode: null,
          tests: [],
          reasons: {},
          fixedStructural: 0,
          affected: 0,
          stdout: "",
          stderr: "基线取不到",
        },
      }),
    );
    expect(brief.ok).toBe(false);
    expect(brief.code).toBe(2);
    expect(brief.problems.join("\n")).toContain("affected-tests 退出码 2");
    expect(brief.nextAction).toBe("resolve-missing-context");
  });

  test("`--help` ⇒ 退 0 且说明只读与三态退出码", () => {
    const child = spawnSync(process.execPath, [BRIEF, "--help"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    expect(child.status).toBe(0);
    expect(child.stdout).toContain("ai:brief");
    expect(child.stdout).toContain("--json");
    expect(child.stdout).toContain("0 = 有读数");
  });
});

describe("ai:verify —— 信封归一", () => {
  const successOut = JSON.stringify({
    ok: true,
    code: 0,
    problems: [],
    via: "--changed（显式名单）",
    files: 2,
    workers: 4,
    steps: [
      { name: "format", code: 0, detail: "通过", tail: "" },
      { name: "tests", code: 0, detail: "未触及（跳过）", tail: "" },
    ],
  });

  test("全绿 ⇒ ok=true、pass/skip 分开、nextAction=submit", () => {
    const got = normalizeVerifyResult({ childCode: 0, stdout: successOut, stderr: "" });
    expect(got).toMatchObject({
      ok: true,
      code: 0,
      stage: "ai:verify",
      via: "--changed（显式名单）",
      files: 2,
      workers: 4,
      nextAction: "submit",
    });
    expect(got.gates.map((g) => g.id)).toEqual(["format", "tests"]);
    expect(got.gates.map((g) => g.status)).toEqual(["pass", "skip"]);
  });

  test("有档红 ⇒ ok=false、失败档给 fixCommand、nextAction=fix-and-rerun", () => {
    const stdout = JSON.stringify({
      ok: false,
      code: 1,
      problems: ["lint 红"],
      via: "git",
      files: 1,
      workers: 1,
      steps: [
        { name: "format", code: 0, detail: "通过", tail: "" },
        { name: "lint", code: 1, detail: "有错", tail: "x.ts:1" },
      ],
    });
    const got = normalizeVerifyResult({ childCode: 1, stdout, stderr: "" });
    expect(got.ok).toBe(false);
    expect(got.code).toBe(1);
    expect(got.gates[1]).toMatchObject({
      status: "fail",
      fixCommand: "pnpm verify:changed",
    });
    expect(got.problems).toContain("lint 红");
    expect(got.nextAction).toBe("fix-and-rerun");
  });

  test("子进程没吐出 JSON（退 2）⇒ 没有结论，nextAction 指环境/调用", () => {
    const got = normalizeVerifyResult({ childCode: 2, stdout: "usage...\n", stderr: "未知旗标" });
    expect(got.ok).toBe(false);
    expect(got.code).toBe(2);
    expect(got.gates).toEqual([]);
    expect(got.problems.join("\n")).toContain("未知旗标");
    expect(got.nextAction).toBe("fix-environment-or-invocation");
  });

  test("stdout 前置逐档人类可读行 ⇒ 仍能截出末尾 JSON 信封", () => {
    const noisy = `[ok] verify:changed · format\n>>> pnpm run typecheck\n${successOut}\n`;
    const got = normalizeVerifyResult({ childCode: 0, stdout: noisy, stderr: "" });
    expect(got.ok).toBe(true);
    expect(got.code).toBe(0);
    expect(got.files).toBe(2);
    expect(got.gates.map((g) => g.id)).toEqual(["format", "tests"]);
  });

  test("参数解析与 verify:changed 同组旗标；非法 --workers 进 unknown", () => {
    expect(
      parseVerifyArgs(["--changed", "a.ts", "--workers", "8", "--json", "--no-tests"]),
    ).toEqual({
      help: false,
      json: true,
      noTests: true,
      changed: ["a.ts"],
      workers: 8,
      unknown: [],
    });
    expect(parseVerifyArgs(["--workers", "0"]).unknown).toEqual(["--workers"]);
  });

  test("`--help` ⇒ 退 0 且列出旗标与退码语义", () => {
    const child = spawnSync(process.execPath, [VERIFY, "--help"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    expect(child.status).toBe(0);
    expect(child.stdout).toContain("ai:verify");
    expect(child.stdout).toContain("--workers");
    expect(child.stdout).toContain("nextAction");
  });
});

describe("AGENTS.md 与 package.json —— 核心闭环入口一致", () => {
  const agents = readFileSync(join(process.cwd(), "AGENTS.md"), "utf8");
  const parsedPkg: unknown = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const pkg: Record<string, unknown> = isRecord(parsedPkg) ? parsedPkg : {};
  const scripts: Record<string, unknown> = isRecord(pkg["scripts"]) ? pkg["scripts"] : {};
  const required = [
    "ai:brief",
    "ai:verify",
    "ai:task",
    "ai:report",
    "ai:rules",
    "ai:submit",
    "ai:finish",
    "ai:friction",
    "gates:which",
    "verify:changed",
    "test:affected",
    "worktree:add",
    "worktree:remove",
    "dev:query",
    "ship",
  ];

  test("AGENTS 点名的入口都在 package.json 里有脚本", () => {
    for (const name of required) {
      expect(typeof scripts[name]).toBe("string");
    }
  });

  test("每个核心入口都在 AGENTS.md 以 `pnpm <名>` 的形态出现（写了就真能照抄）", () => {
    for (const name of required) {
      expect(agents).toContain(`pnpm ${name}`);
    }
  });

  test("AGENTS.md 收缩为 ≤80 行的路由层，硬规则正文不回流", () => {
    expect(agents.split(/\r?\n/).length).toBeLessThanOrEqual(81);
    expect(agents).not.toContain("## 硬规则（违反");
    expect(agents).toContain("pnpm ai:rules");
  });
});
