import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord, isUnknownArray } from "~/lib/is-record";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";

const REPO_ROOT = resolve(".");
const SCRIPT = join(REPO_ROOT, "scripts", "gates", "precommit-timing.mjs");
const HOOK = join(REPO_ROOT, ".githooks", "pre-commit");

const tempDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function run(args: Array<string>, cwd = REPO_ROOT) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    env: gitSandboxEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    code: typeof r.status === "number" ? r.status : -1,
    out: String(r.stdout),
    err: String(r.stderr),
  };
}

function makeRepo() {
  const repo = mkdtempSync(join(tmpdir(), "precommit-proc-repo-"));
  tempDirs.push(repo);
  const init = spawnSync("git", ["init", "--quiet"], {
    cwd: repo,
    encoding: "utf8",
    env: gitSandboxEnv(),
  });
  if (init.status !== 0) {
    throw new Error(`git init 失败：${init.stderr}`);
  }
  return repo;
}

describe("子进程与快照复用读数", () => {
  it("record 读取 proc 账并在报告里列 Top 慢脚本与趋势", () => {
    const repo = makeRepo();
    const dir = mkdtempSync(join(tmpdir(), "precommit-proc-dir-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "proc.jsonl"),
      [
        JSON.stringify({
          pid: 1,
          script: "scripts/gates/check-a.cjs",
          ms: 4200,
          spawns: 3,
          gitSpawns: 1,
          reused: 4,
        }),
        JSON.stringify({
          pid: 2,
          script: "scripts/gates/check-b.cjs",
          ms: 900,
          spawns: 1,
          gitSpawns: 0,
          reused: 2,
        }),
      ].join("\n"),
      "utf8",
    );
    const wrote = run(["record", "--total-ms", "12000", "--exit", "0", "--junit-dir", dir], repo);
    expect(wrote.code, wrote.err).toBe(0);
    expect(wrote.out).toContain("子进程 4 个（git 1）");
    expect(wrote.out).toContain("快照复用 6 次");

    const parsed: unknown = JSON.parse(run(["--json"], repo).out);
    expect(isUnknownArray(parsed)).toBe(true);
    const first = isUnknownArray(parsed) ? parsed[0] : undefined;
    if (!isRecord(first)) {
      throw new Error("账本第一条不是对象");
    }
    const proc: unknown = first["proc"];
    expect(isRecord(proc)).toBe(true);
    if (!isRecord(proc)) {
      throw new Error("proc 读数不是对象");
    }
    expect(proc["records"]).toBe(2);
    const scripts = proc["scripts"];
    const firstScript = isUnknownArray(scripts) ? scripts[0] : undefined;
    expect(isRecord(firstScript) ? firstScript["script"] : undefined).toBe("check-a.cjs");

    const report = run(["--last", "1"], repo);
    expect(report.code, report.err).toBe(0);
    expect(report.out).toContain("子进程与快照复用");
    expect(report.out).toContain("Top 慢脚本");
    expect(report.out).toContain("check-a.cjs");
    expect(report.out).toContain("只降不增观察");
  });

  it("钩子在分组前生成共享快照并导出账本路径", () => {
    const hook = readFileSync(HOOK, "utf8");
    expect(hook).toContain("repo-context.cjs prepare");
    expect(hook).toMatch(/export COMFY_REPO_CONTEXT COMFY_PROC_LEDGER/);
  });
});
