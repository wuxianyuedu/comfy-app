/**
 * `pnpm worktree:prune-probes`：只读盘点 + 显式收掉「没人认领」的 linked worktree 残留
 * （探针临时树 `doc-probe-tree-*` / 目录已不在的登记 / 超龄 detached）。
 * 纯函数那半喂形状，真 git 那半在 mkdtemp 夹具里跑：默认只列计划、`--yes` 才收，
 * 收完回读 `git worktree list`（回执不算结论）。
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";

import {
  classifyWorktrees,
  isProbePath,
  parseFlags,
  parseWorktreeList,
} from "../scripts/devtools/worktree-prune-probes.mjs";
import { worktreeSuspects } from "../scripts/devtools/checkout-status.mjs";

const SCRIPT = path.resolve("scripts/devtools/worktree-prune-probes.mjs");

const dirs: Array<string> = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function gitIn(cwd: string, args: Array<string>) {
  return spawnSync("git", args, { cwd, encoding: "utf8", env: gitSandboxEnv() });
}

/** 夹具仓库：一次提交（不带分支的 linked worktree 才能挂在它上面）。 */
function makeFakeCheckout(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "prune-probes-")));
  dirs.push(dir);
  const ok = (args: Array<string>) => {
    const r = gitIn(dir, args);
    expect(r.status, `git ${args.join(" ")}: ${r.stderr}`).toBe(0);
  };
  ok(["init", "-q", "-b", "main", "."]);
  writeFileSync(path.join(dir, "tracked.txt"), "base\n");
  ok(["add", "-A"]);
  ok(["commit", "-qm", "base"]);
  return dir;
}

/** 建一棵 detached 探针树：父目录名带 `doc-probe-tree-` 前缀（与真探针同形）。 */
function addProbeTree(checkout: string): string {
  const parent = mkdtempSync(path.join(tmpdir(), "doc-probe-tree-"));
  dirs.push(parent);
  mkdirSync(path.join(parent, "x"));
  rmSync(path.join(parent, "x"), { recursive: true, force: true });
  const dir = path.join(parent, "tree");
  const r = gitIn(checkout, ["worktree", "add", "--detach", dir, "HEAD"]);
  expect(r.status, `git worktree add: ${r.stderr}`).toBe(0);
  return dir;
}

function runPrune(cwd: string, args: Array<string>) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: gitSandboxEnv(),
  });
}

function linkedPaths(checkout: string): Array<string> {
  return parseWorktreeList(gitIn(checkout, ["worktree", "list", "--porcelain"]).stdout).map(
    (e) => e.path,
  );
}

describe("parseWorktreeList", () => {
  it("空行分块，取路径 / 分支 / detached / prunable", () => {
    const rows = parseWorktreeList(
      [
        "worktree /repo",
        "HEAD 1111",
        "branch refs/heads/master",
        "",
        "worktree /repo/.worktrees/x",
        "HEAD 2222",
        "detached",
        "",
        "worktree /tmp/doc-probe-tree-abc/tree",
        "HEAD 3333",
        "detached",
        "prunable gitdir file points to non-existent location",
        "",
      ].join("\n"),
    );
    expect(rows.map((r) => r.path)).toEqual([
      "/repo",
      "/repo/.worktrees/x",
      "/tmp/doc-probe-tree-abc/tree",
    ]);
    expect(rows[0]?.branch).toBe("refs/heads/master");
    expect(rows[1]?.detached).toBe(true);
    expect(rows[2]?.prunable).toBe(true);
  });
});

describe("isProbePath", () => {
  it("路径里有一级目录带探针前缀就算", () => {
    expect(isProbePath("/tmp/doc-probe-tree-kjMM7h/tree")).toBe(true);
    expect(isProbePath("G:/Temp/doc-probe-tree-abc/tree")).toBe(true);
    expect(isProbePath("/repo/.worktrees/feat-x")).toBe(false);
  });
});

describe("classifyWorktrees", () => {
  const now = Date.UTC(2027, 0, 1);

  it("主 worktree 与有分支的 worktree 一律不收", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "feat-worktree-"));
    dirs.push(dir);
    const rows = classifyWorktrees(
      [
        { path: dir, branch: "refs/heads/master", detached: false, prunable: false },
        { path: dir, branch: "refs/heads/feat/x", detached: false, prunable: false },
      ],
      { mainPath: dir, now },
    );
    expect(rows).toEqual([]);
  });

  it("目录还在的探针树按 probe 收，即使目录挺新", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "doc-probe-tree-"));
    dirs.push(dir);
    const rows = classifyWorktrees([{ path: dir, branch: "", detached: true, prunable: false }], {
      mainPath: "/repo",
      now,
    });
    expect(rows.map((r) => r.kind)).toEqual(["probe"]);
    expect(rows[0]?.action).toBe("remove");
  });

  it("目录已不在的探针树按 probe 收、收法换成 prune", () => {
    const rows = classifyWorktrees(
      [{ path: "/tmp/doc-probe-tree-gone/tree", branch: "", detached: true, prunable: true }],
      { mainPath: "/repo", now },
    );
    expect(rows).toEqual([
      { path: "/tmp/doc-probe-tree-gone/tree", kind: "probe", action: "prune", ageDays: null },
    ]);
  });

  it("目录已不在的登记按 missing 收（走 prune）", () => {
    const rows = classifyWorktrees(
      [{ path: "/tmp/vanished-tree", branch: "", detached: true, prunable: true }],
      { mainPath: "/repo", now },
    );
    expect(rows).toEqual([
      { path: "/tmp/vanished-tree", kind: "missing", action: "prune", ageDays: null },
    ]);
  });

  it("detached 只有超过 maxAgeDays 才收，未超龄的不动", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "stale-detached-"));
    dirs.push(dir);
    const fresh = classifyWorktrees([{ path: dir, branch: "", detached: true, prunable: false }], {
      mainPath: "/repo",
      now: Date.now(),
    });
    expect(fresh).toEqual([]);
    const old = new Date(Date.now() - 30 * 86_400_000);
    utimesSync(dir, old, old);
    const stale = classifyWorktrees([{ path: dir, branch: "", detached: true, prunable: false }], {
      mainPath: "/repo",
      maxAgeDays: 7,
    });
    expect(stale.map((r) => r.kind)).toEqual(["stale-detached"]);
  });
});

describe("parseFlags", () => {
  it("拼错旗标或 max-age-days 不是非负数字 ⇒ 一条问题，不静默回落", () => {
    expect(parseFlags(["--yes"]).confirmed).toBe(true);
    expect(parseFlags(["--max-age-days", "3"]).maxAgeDays).toBe(3);
    expect(parseFlags(["--max-age-days", "abc"]).bad.join("")).toContain("只认非负数字");
    expect(parseFlags(["--yse"]).bad.join("")).toContain("不认识的参数");
  });
});

describe("worktree:prune-probes —— 默认只读、--yes 才收", () => {
  it("①干跑只列计划、一条也不删；--yes 收掉探针树且回读确认", () => {
    const checkout = makeFakeCheckout();
    const probe = addProbeTree(checkout);
    expect(linkedPaths(checkout)).toContain(probe);

    const dry = runPrune(checkout, []);
    expect(dry.status, dry.stdout + dry.stderr).toBe(0);
    expect(dry.stdout).toContain("待收 probe");
    expect(dry.stdout).toContain("dry-run");
    expect(existsSync(probe), "只读档删了东西").toBe(true);
    expect(linkedPaths(checkout)).toContain(probe);

    const yes = runPrune(checkout, ["--yes"]);
    expect(yes.status, yes.stdout + yes.stderr).toBe(0);
    expect(yes.stdout).toContain("已收干净");
    expect(existsSync(probe)).toBe(false);
    expect(linkedPaths(checkout)).not.toContain(probe);
  }, 60_000);

  it("②没有残留时退 0 并明说「都有人认领」", () => {
    const checkout = makeFakeCheckout();
    const r = runPrune(checkout, []);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("没有可疑残留");
  }, 60_000);

  it("③目录已不在的探针树：--yes 走 prune 注销登记", () => {
    const checkout = makeFakeCheckout();
    const probe = addProbeTree(checkout);
    rmSync(path.dirname(probe), { recursive: true, force: true });

    const rows = classifyWorktrees(
      parseWorktreeList(gitIn(checkout, ["worktree", "list", "--porcelain"]).stdout),
      { mainPath: checkout },
    );
    expect(rows.map((r) => [r.kind, r.action])).toEqual([["probe", "prune"]]);

    const yes = runPrune(checkout, ["--yes"]);
    expect(yes.status, yes.stdout + yes.stderr).toBe(0);
    expect(linkedPaths(checkout)).not.toContain(probe);
  }, 60_000);
});

describe("status:checkout 的可疑残留提示", () => {
  it("复用同一份判据：探针树在清单里就报一条 suspects", () => {
    const probe = mkdtempSync(path.join(tmpdir(), "doc-probe-tree-"));
    dirs.push(probe);
    const stdout = [
      "worktree /repo",
      "HEAD 1",
      "branch refs/heads/master",
      "",
      `worktree ${probe}`,
      "HEAD 1",
      "detached",
      "",
    ].join("\n");
    const suspects = worktreeSuspects(stdout, Date.now());
    expect(suspects.map((s) => s.kind)).toEqual(["probe"]);
  });
});
