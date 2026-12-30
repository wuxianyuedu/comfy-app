import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "../src/lib/is-record";
import { gitSandboxEnv } from "./helpers/git-sandbox-env";

const REPO_ROOT = resolve(".");
const CONTEXT_CLI = join(REPO_ROOT, "scripts", "lib", "repo-context.cjs");
const SCAN_READ = join(REPO_ROOT, "scripts", "gates", "gate-scan-read.cjs");

const tempDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTemp(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: Array<string>) {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: gitSandboxEnv(),
  });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(" ")} 失败：${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

describe("仓库上下文快照", () => {
  it("生成一次快照后，暂存面读取不再起 git 进程且记复用", () => {
    const repo = makeTemp("repo-context-repo-");
    const outDir = makeTemp("repo-context-out-");
    writeFileSync(join(repo, "a.txt"), "a\n", "utf8");
    writeFileSync(join(repo, "b.txt"), "b\n", "utf8");
    mkdirSync(join(repo, "nested"));
    writeFileSync(join(repo, "nested", "c.txt"), "c\n", "utf8");
    git(repo, ["init", "--quiet"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "--quiet", "-m", "init"]);
    writeFileSync(join(repo, "b.txt"), "b2\n", "utf8");
    writeFileSync(join(repo, "new.txt"), "new\n", "utf8");
    git(repo, ["add", "b.txt", "new.txt"]);

    const snapshotFile = join(outDir, "repo-context.json");
    const prepared = spawnSync(
      process.execPath,
      [CONTEXT_CLI, "prepare", "--out", snapshotFile, "--cwd", repo],
      { encoding: "utf8", env: gitSandboxEnv() },
    );
    expect(prepared.status, prepared.stderr).toBe(0);
    const rawSnapshot: unknown = JSON.parse(readFileSync(snapshotFile, "utf8"));
    if (!isRecord(rawSnapshot)) {
      throw new Error("快照不是对象");
    }
    const trackedFiles = rawSnapshot["trackedFiles"];
    const stagedFiles = rawSnapshot["stagedFiles"];
    expect(Array.isArray(trackedFiles)).toBe(true);
    expect(Array.isArray(stagedFiles)).toBe(true);
    const tracked = Array.isArray(trackedFiles) ? trackedFiles.map(String).sort() : [];
    const staged = Array.isArray(stagedFiles) ? stagedFiles.map(String).sort() : [];
    expect(tracked).toEqual(["a.txt", "b.txt", "nested/c.txt", "new.txt"]);
    expect(staged).toEqual(["b.txt", "new.txt"]);
    expect(rawSnapshot["mergeHead"]).toBeNull();

    const ledger = join(outDir, "proc.jsonl");
    const probe = `
      const { readCommitFace } = require(${JSON.stringify(SCAN_READ)});
      process.stdout.write(JSON.stringify(readCommitFace(process.argv[1])));
    `;
    const faceRun = spawnSync(process.execPath, ["-e", probe, repo], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...gitSandboxEnv(),
        COMFY_REPO_CONTEXT: snapshotFile,
        COMFY_PROC_LEDGER: ledger,
        PATH: "",
      },
    });
    expect(faceRun.status, faceRun.stderr).toBe(0);
    const rawFace: unknown = JSON.parse(faceRun.stdout);
    if (!isRecord(rawFace)) {
      throw new Error("暂存面结果不是对象");
    }
    const faceFiles = rawFace["files"];
    expect(Array.isArray(faceFiles)).toBe(true);
    expect(Array.isArray(faceFiles) ? faceFiles.map(String).sort() : []).toEqual([
      "b.txt",
      "new.txt",
    ]);
    expect(rawFace["rawCount"]).toBe(2);
    expect(rawFace["mergeNarrowed"]).toBe(false);

    const records = readFileSync(ledger, "utf8")
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line))
      .filter(isRecord);
    expect(records.some((r) => Number(r["reused"]) >= 1 && Number(r["gitSpawns"]) === 0)).toBe(
      true,
    );
  });
});
