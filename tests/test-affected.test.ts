/**
 * `pnpm test:affected`（ISSUE #5170）：改动面走 stdin，空集绝不兜成全量。
 */
import { describe, expect, it } from "vitest";

import {
  buildJsonEnvelope,
  changedPaths,
  parseArgs,
} from "../scripts/affected-tests/test-affected.mjs";

describe("changedPaths", () => {
  it("三点 diff 与工作树 porcelain 并集去重、按名排序", () => {
    const rows = changedPaths({
      diff: "src/a.ts\ntests/a.test.ts\n",
      status: "M  src/a.ts\0 M tests/b.test.ts\0?? docs/x.md\0",
    });
    expect(rows).toEqual(["docs/x.md", "src/a.ts", "tests/a.test.ts", "tests/b.test.ts"]);
  });
  it("空面保持空，调用方据此退 2 而不是跑全量", () => {
    expect(changedPaths({ diff: "", status: "" })).toEqual([]);
  });
  it("行尾与 CRLF 不制造空路径", () => {
    expect(changedPaths({ diff: "a.ts\r\n\r\n", status: "" })).toEqual(["a.ts"]);
  });
});

describe("parseArgs", () => {
  it("识别 --json / --report / --dry-run 与 --base 值", () => {
    expect(parseArgs(["--json", "--report", "--dry-run", "--base", "HEAD~1"])).toEqual({
      json: true,
      dryRun: true,
      report: true,
      base: "HEAD~1",
      unknown: [],
    });
  });
  it("未知参数与缺值的 --base 都进 unknown", () => {
    expect(parseArgs(["--bogus", "--base", "--json"])).toEqual({
      json: true,
      dryRun: false,
      report: false,
      base: "origin/master",
      unknown: ["--bogus", "--base"],
    });
  });
});

describe("buildJsonEnvelope", () => {
  const baseInput = {
    base: "origin/master",
    files: ["src/a.ts"],
    entry: "scripts/affected-tests/run-affected-tests.mjs",
    stdout: "runner out\n",
    stderr: "runner err\n",
    selection: { ok: true, mode: "narrow", tests: ["tests/a.test.ts"], reasons: {} },
  };
  it("退 0 ⇒ 单个信封、ok=true、nextAction=submit，日志放 logs", () => {
    const got = buildJsonEnvelope({ ...baseInput, code: 0 });
    expect(got).toMatchObject({
      ok: true,
      code: 0,
      stage: "test:affected",
      base: "origin/master",
      files: ["src/a.ts"],
      nextAction: "submit",
      problems: [],
      logs: { stdout: "runner out\n", stderr: "runner err\n" },
    });
    expect(got.selection).toEqual(baseInput.selection);
  });
  it("退 1 / 2 ⇒ ok=false，problems 点名退码，nextAction 区分真红与环境", () => {
    const red = buildJsonEnvelope({ ...baseInput, code: 1 });
    expect(red.ok).toBe(false);
    expect(red.problems.join("\n")).toContain("1");
    expect(red.nextAction).toBe("fix-and-rerun");
    const env = buildJsonEnvelope({ ...baseInput, code: 2 });
    expect(env.nextAction).toBe("inspect-environment");
  });
});
