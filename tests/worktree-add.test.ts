/**
 * `pnpm worktree:add`（ISSUE #5174 / #6261）：落点判据把硬规则 30 变成机器可判的禁令 ——
 * 功能 worktree 只许仓内 `.worktrees/`，系统临时目录只留给不经本入口的自动化探针。
 */
/* 下面第二组用例走**真进程 + 真 git**：本判据断的是「本工具的旗标翻译成 git 的旗标」，
 * 纯函数那一层看不出 argv 组装与进程退出码之间的接线（#6407 的现场就是接线错了、
 * 而构造函数本身没被测过）。夹具自带一个临时仓库与它的 `.worktrees/` 落点 ——
 * 本入口的落点判据只认「相对本检出」的形状，不拿跑用例的检出做实验。 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";

import {
  checkWorktreeLocation,
  formatWorktreeCreated,
  parseWorktreeAddArgs,
  runWorktreeSetup,
  worktreeAddArgs,
  worktreeSetupPlan,
} from "../scripts/devtools/worktree-add.mjs";

const SCRIPT = path.resolve("scripts/devtools/worktree-add.mjs");

/** 本文件造出来的夹具目录；用例失败也一律收尾。 */
const dirs: Array<string> = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 起一份「像真实检出」的夹具：一次提交 + 空 `.worktrees/`（本入口只在与链接无关的方向上改）。 */
function makeFakeCheckout(name: string): string {
  /* `realpath`：macOS 的 `/var` → `/private/var` 会让「脚本报的路径」与「夹具以为的路径」
   * 不是同一串，落点判据按字符串前缀比，不归一就判不出。Windows 上是恒等变换。 */
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `worktree-add-${name}-`)));
  dirs.push(dir);
  const ok = (args: Array<string>) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: gitSandboxEnv() });
    expect(r.status, `git ${args.join(" ")}: ${r.stderr}`).toBe(0);
  };
  ok(["init", "-q", "-b", "main", "."]);
  writeFileSync(path.join(dir, "tracked.txt"), "base\n");
  ok(["add", "-A"]);
  ok(["commit", "-qm", "base"]);
  mkdirSync(path.join(dir, ".worktrees"), { recursive: true });
  return dir;
}

function runAdd(cwd: string, args: Array<string>) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: gitSandboxEnv(),
  });
}

/** 「这一个落点现在挂着哪条分支」—— 从 git 自己的原值读，不猜。 */
function checkedOutBranch(worktree: string): string {
  const r = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: worktree,
    encoding: "utf8",
    env: gitSandboxEnv(),
  });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}

const root = path.resolve("G:/repo");
const tmp = path.resolve("G:/Temp");

describe("checkWorktreeLocation", () => {
  it("仓库 .worktrees/ 放行", () => {
    expect(checkWorktreeLocation({ target: path.join(root, ".worktrees", "x"), root }).ok).toBe(
      true,
    );
  });
  it("系统临时目录、.git/ 下、仓库里其它目录都拒绝", () => {
    expect(checkWorktreeLocation({ target: path.join(tmp, "x"), root }).ok).toBe(false);
    expect(checkWorktreeLocation({ target: path.join(root, ".git", "wt-x"), root }).ok).toBe(false);
    expect(checkWorktreeLocation({ target: path.join(root, "wt-x"), root }).ok).toBe(false);
  });
  it("大小写与分隔符差异不影响判据", () => {
    const v = checkWorktreeLocation({
      target: path.join(root, ".WORKTREES", "x").toLowerCase(),
      root: root.toLowerCase(),
    });
    expect(v.ok).toBe(true);
  });
});

describe("worktreeAddArgs —— 本工具的 --branch 必须翻译成 git 的 -b（ISSUE #6407）", () => {
  /** 真实现场：`git worktree add <path> --branch <名>` 报 `error: unknown option \`branch'` 并退 129。 */
  it("`--branch` 映射为 `-b`，argv 里不许出现 git 不认的 `--branch`", () => {
    const args = worktreeAddArgs({ target: "/repo/.worktrees/x", branch: "fix/6407-argv" });
    expect(args).toEqual(["worktree", "add", "/repo/.worktrees/x", "-b", "fix/6407-argv"]);
    expect(args).not.toContain("--branch");
    /* 位置也要钉住：`-b` 与分支名必须紧邻，否则 git 会把分支名读成第二个落点。 */
    expect(args[args.indexOf("-b") + 1]).toBe("fix/6407-argv");
  });

  it("`--detach` 路径不变（`--detach <ref>` 是 git 自己的旗标）", () => {
    expect(worktreeAddArgs({ target: "/repo/.worktrees/x", detach: "origin/master" })).toEqual([
      "worktree",
      "add",
      "/repo/.worktrees/x",
      "--detach",
      "origin/master",
    ]);
  });

  it("两个都不给就只建树", () => {
    expect(worktreeAddArgs({ target: "/repo/.worktrees/x" })).toEqual([
      "worktree",
      "add",
      "/repo/.worktrees/x",
    ]);
  });
});

describe("worktree:add 真进程接线（ISSUE #6407 的现场）", () => {
  it("`--branch <名>` 建出挂着该分支的 worktree，不再是 git 的 `unknown option` 退 129", () => {
    const checkout = makeFakeCheckout("branch");
    const target = path.join(checkout, ".worktrees", "feature");

    const r = runAdd(checkout, [target, "--branch", "fix/6407-e2e"]);
    expect(r.status, `stdout:${r.stdout}\nstderr:${r.stderr}`).toBe(0);
    expect(r.stdout).toContain(">>> git worktree add");
    /* 回显那一行本身就是证据：跑起来的 argv 里是 `-b`，不是 `--branch`
     * （`git worktree add … --branch x` 会退 129，先撞在状态码上）。 */
    expect(r.stdout).toContain("-b fix/6407-e2e");
    expect(r.stdout).not.toContain("--branch");
    expect(checkedOutBranch(target)).toBe("fix/6407-e2e");
  }, 120_000);

  it("`--detach <ref>` 还走同一条路（翻译没有把另一支弄坏）", () => {
    const checkout = makeFakeCheckout("detach");
    const target = path.join(checkout, ".worktrees", "detached");

    const r = runAdd(checkout, [target, "--detach", "HEAD"]);
    expect(r.status, `stdout:${r.stdout}\nstderr:${r.stderr}`).toBe(0);
    expect(r.stdout).toContain("--detach");
    expect(checkedOutBranch(target)).toBe("HEAD");
  }, 120_000);

  it("`--branch` 少了分支名 ⇒ 退 2 且一条 git 命令都不跑", () => {
    const checkout = makeFakeCheckout("empty");
    const target = path.join(checkout, ".worktrees", "empty");

    const r = runAdd(checkout, [target, "--branch"]);
    expect(r.status, "用法不成立是 2，不是「git 建树失败」的 1").toBe(2);
    expect(r.stderr).toContain("--branch 少了分支名");
    expect(r.stdout, "前置不成立时仍然起了 git").not.toContain("worktree add");
  }, 120_000);

  it("不加 --setup 时打印完整的初始化提示（env:init / .env 后果 / install / db:push / --setup）", () => {
    const checkout = makeFakeCheckout("hint");
    const target = path.join(checkout, ".worktrees", "hint");

    const r = runAdd(checkout, [target]);
    expect(r.status, `stdout:${r.stdout}\nstderr:${r.stderr}`).toBe(0);
    expect(r.stdout).toContain("pnpm env:init");
    expect(r.stdout).toContain("Invalid environment variables");
    expect(r.stdout).toContain("pnpm install --frozen-lockfile");
    expect(r.stdout).toContain("pnpm db:push");
    expect(r.stdout).toContain("--setup");
    expect(r.stdout).toContain("pnpm worktree:remove");
  }, 120_000);
});

describe("parseWorktreeAddArgs / formatWorktreeCreated", () => {
  it("解析 --setup（本工具旗标，不进 git argv）；用法错误仍按原话拒绝", () => {
    expect(parseWorktreeAddArgs([".worktrees/x", "--branch", "feat/x", "--setup"])).toEqual({
      ok: true,
      target: ".worktrees/x",
      branch: "feat/x",
      detach: null,
      setup: true,
    });
    expect(parseWorktreeAddArgs([".worktrees/x"])).toEqual({
      ok: true,
      target: ".worktrees/x",
      branch: null,
      detach: null,
      setup: false,
    });
    expect(
      parseWorktreeAddArgs([".worktrees/x", "--branch", "a", "--detach", "HEAD"]),
    ).toMatchObject({
      ok: false,
    });
    expect(parseWorktreeAddArgs([".worktrees/x", "--branch"])).toMatchObject({ ok: false });
    expect(parseWorktreeAddArgs(["--setup"])).toMatchObject({ ok: false });
  });

  it("未给 --setup：提示三步初始化、缺 .env 的后果与 --setup 快捷方式", () => {
    const notice = formatWorktreeCreated("fake/wt", { setup: false });
    expect(notice.code).toBe(0);
    expect(notice.stderr).toBe("");
    expect(notice.stdout).toContain("pnpm install --frozen-lockfile");
    expect(notice.stdout).toContain("pnpm env:init");
    expect(notice.stdout).toContain("pnpm db:push");
    expect(notice.stdout).toContain("Invalid environment variables");
    expect(notice.stdout).toContain("--setup");
    expect(notice.stdout).toContain("pnpm worktree:remove");
  });

  it("--setup 成功：退 0，提示初始化完成与起 dev 命令", () => {
    const notice = formatWorktreeCreated("fake/wt", {
      setup: true,
      init: { ok: true, failed: null, status: 0, stderr: "" },
    });
    expect(notice.code).toBe(0);
    expect(notice.stderr).toBe("");
    expect(notice.stdout).toContain("初始化完成");
    expect(notice.stdout).toContain("pnpm dev");
    expect(notice.stdout).toContain("pnpm worktree:remove");
  });

  it("--setup 失败：退 1，stderr 点名失败步骤 + 手工重跑命令，不打印完成", () => {
    const notice = formatWorktreeCreated("fake/wt", {
      setup: true,
      init: {
        ok: false,
        failed: { label: "生成/补齐 .env", args: ["env:init"] },
        status: 1,
        stderr: "env:init boom",
      },
    });
    expect(notice.code).toBe(1);
    expect(notice.stderr).toContain("初始化失败");
    expect(notice.stderr).toContain("pnpm env:init");
    expect(notice.stderr).toContain("env:init boom");
    expect(notice.stderr).toContain("手工重跑");
    expect(notice.stdout).not.toContain("初始化完成");
    expect(notice.stdout).not.toContain("worktree:remove");
  });
});

describe("worktreeSetupPlan / runWorktreeSetup", () => {
  it("初始化顺序：install --frozen-lockfile → env:init → db:push；命令串由同一份清单拼出", () => {
    expect(worktreeSetupPlan().map((step) => step.args)).toEqual([
      ["install", "--frozen-lockfile"],
      ["env:init"],
      ["db:push"],
    ]);
  });

  it("按序在同一个新树 cwd 里执行；任一步失败立即停并回报失败步骤", () => {
    const target = path.resolve("fake-worktree-target");
    const calls: Array<{ args: Array<string>; cwd: string }> = [];
    const ok = runWorktreeSetup(target, {
      run: (args, cwd) => {
        calls.push({ args, cwd });
        return { ok: true, status: 0 };
      },
    });
    expect(ok).toEqual({ ok: true, failed: null, status: 0, stderr: "" });
    expect(calls).toEqual([
      { args: ["install", "--frozen-lockfile"], cwd: target },
      { args: ["env:init"], cwd: target },
      { args: ["db:push"], cwd: target },
    ]);

    const seen: Array<string> = [];
    const failed = runWorktreeSetup(target, {
      run: (args) => {
        seen.push(args.join(" "));
        return args[0] === "env:init"
          ? { ok: false, status: 1, stderr: "env:init boom" }
          : { ok: true, status: 0 };
      },
    });
    expect(seen).toEqual(["install --frozen-lockfile", "env:init"]);
    expect(failed.ok).toBe(false);
    expect(failed.failed?.args).toEqual(["env:init"]);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toBe("env:init boom");
  });
});
