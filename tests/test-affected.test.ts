/**
 * `pnpm test:affected`（ISSUE #5170）：改动面走 stdin，空集绝不兜成全量。
 */
import { describe, expect, it } from "vitest";

import { resolveAffectedTests } from "../scripts/affected-tests/affected-tests.mjs";
import {
  buildJsonEnvelope,
  changedPaths,
  main,
  parseAffectedArgs,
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
  it("porcelain -z 的改名 / 复制记录保留旧路径，短文件名不被切坏", () => {
    expect(changedPaths({ diff: "", status: "R  new.ts\0old.ts\0" })).toEqual(["new.ts", "old.ts"]);
    expect(changedPaths({ diff: "", status: "C  new.ts\0old.ts\0" })).toEqual(["new.ts", "old.ts"]);
    expect(changedPaths({ diff: "", status: "R  a.ts\0b.ts\0" })).toEqual(["a.ts", "b.ts"]);
    expect(
      changedPaths({
        diff: "",
        status: "M  a.ts\0R  src/new.ts\0src/old.ts\0?? docs/x.md\0",
      }),
    ).toEqual(["a.ts", "docs/x.md", "src/new.ts", "src/old.ts"]);
  });
  it("name-status -M 的改名行也带出旧路径", () => {
    expect(changedPaths({ diff: "R100\told.ts\tnew.ts\n", status: "" })).toEqual([
      "new.ts",
      "old.ts",
    ]);
  });
  it("改名旧路径进入改动面 ⇒ 按旧路径分片读文件的用例入选", () => {
    const FROM = "src/lib/old/endpoints.ts";
    const TO = "src/lib/endpoints.ts";
    const CONSUMER = "tests/joins-old-path.test.ts";
    const changed = changedPaths({ diff: "", status: `R  ${TO}\0${FROM}\0` });
    expect(changed).toEqual([TO, FROM].sort());
    const res = resolveAffectedTests({
      changedPaths: changed,
      testFiles: [CONSUMER],
      sourceFiles: [],
      readText: () =>
        'const p = path.join(ROOT, "src/lib/old", "endpoints.ts");\nit("x", () => p);\n',
      tracked: [CONSUMER],
    });
    expect(res.reasons[CONSUMER]).toContain("按旧路径片引用");
  });
});

describe("CLI 参数解析与 --json 输出", () => {
  it("--base 吃掉下一个 token；缺值 / 未知旗标退 2", () => {
    expect(parseAffectedArgs(["--base", "origin/master", "--json"])).toEqual({
      base: "origin/master",
      dryRun: false,
      json: true,
      ok: true,
      report: false,
    });
    expect(parseAffectedArgs(["--base=origin/master", "--report"])).toMatchObject({
      dryRun: false,
      ok: true,
      report: true,
    });
    expect(parseAffectedArgs(["--dry-run"])).toMatchObject({
      dryRun: true,
      ok: true,
      report: false,
    });
    expect(parseAffectedArgs(["--base"]).ok).toBe(false);
    expect(parseAffectedArgs(["--base", "--json"]).ok).toBe(false);
    expect(parseAffectedArgs(["--base", ""]).ok).toBe(false);
    expect(parseAffectedArgs(["--nope"]).ok).toBe(false);
    let err = "";
    expect(main(["--base"], { writeErr: (t) => (err += t) })).toBe(2);
    expect(err).toContain("--base 缺值");
  });

  it("--base 进入正常流程，--report / --dry-run 契约清晰，--json 的 stdout 可被 JSON.parse", () => {
    const childCalls: Array<{
      args: Array<string>;
      cmd: string;
      opts: { input?: string } | undefined;
    }> = [];
    const runGit = (args: Array<string>): { ok: boolean; stdout: string } => {
      const last = args.at(-1);
      if (args.includes("diff") && last === "base...HEAD") {
        return { ok: true, stdout: "M\tsrc/a.ts\nR100\told.ts\tnew.ts\n" };
      }
      if (args.includes("diff") && last === "HEAD") {
        return { ok: true, stdout: "M\tsrc/b.ts\n" };
      }
      if (args.includes("ls-files")) {
        return { ok: true, stdout: "docs/new.md\n" };
      }
      return { ok: false, stdout: "" };
    };
    const runGateStep = (
      cmd: string,
      args: Array<string> = [],
      opts?: { cwd?: string; echo?: boolean; input?: string; timeoutMs?: number },
    ): { status: number | null; stderr?: string; stdout?: string } => {
      childCalls.push({ args, cmd, opts });
      return { status: 0, stderr: "child-err\n", stdout: "child-out\n" };
    };
    let out = "";
    let err = "";
    const code = main(["--base", "base", "--json", "--report"], {
      collectFanout: () => null,
      entry: "/entry.mjs",
      root: process.cwd(),
      runGateStep,
      runGit,
      writeErr: (t) => (err += t),
      writeOut: (t) => (out += t),
    });
    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({
      ok: true,
      code: 0,
      stage: "test:affected",
      base: "base",
      entry: "/entry.mjs",
      fanout: null,
      files: ["docs/new.md", "new.ts", "old.ts", "src/a.ts", "src/b.ts"],
      selection: null,
      logs: { stdout: "child-out\n", stderr: "child-err\n" },
      nextAction: "submit",
    });
    expect(err).toContain("child-out");
    expect(childCalls).toHaveLength(1);
    expect(childCalls[0]?.args).not.toContain("--dry-run");
    expect(childCalls[0]?.opts?.input).toContain("old.ts");

    let dryOut = "";
    let dryErr = "";
    const dryCalls: Array<Array<string>> = [];
    const dryCode = main(["--base", "base", "--dry-run"], {
      collectFanout: () => null,
      entry: "/entry.mjs",
      root: process.cwd(),
      runGateStep: (_cmd, args = []) => {
        dryCalls.push(args);
        return { status: 0, stdout: "dry-out\n" };
      },
      runGit,
      writeErr: (t) => (dryErr += t),
      writeOut: (t) => (dryOut += t),
    });
    expect(dryCode).toBe(0);
    expect(dryCalls[0]).toContain("--dry-run");
    expect(dryOut).toContain("[fanout] 扇出读数没读到");
    expect(dryOut).toContain("dry-out");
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
