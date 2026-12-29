/* sequential-await: 顺序依赖：后一步要用前一步的结果（串行路径） */
/**
 * `scripts/ship/run-commit.mjs` 的真实行为（ISSUE #5579）：预算到点要**回收
 * git + 钩子进程树**并回读 HEAD，不许把「measurement 没发生」念成「门槛红」。
 *
 * 三条真实 git 仓库用例（临时目录、真 `git init` / 真 pre-commit 钩子）：
 *   1. 无钩子 ⇒ committed，HEAD 前进；
 *   2. 钩子退 1 ⇒ gate_failed，HEAD 不动；
 *   3. 钩子 sleep 超过预算 ⇒ timed_out、HEAD 不动，且钩子里的子进程被整树回收。
 * 第 3 条是这次缺陷的回归：旧的 `spawnSync(timeout)` 只杀 git，钩子会继续跑完
 * 并把提交落地（status=null 被读成 -1）。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

const HELPER = resolve(__dirname, "../scripts/ship/run-commit.mjs");
const dirs: Array<string> = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

function git(dir: string, args: Array<string>): string {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "ship-commit-helper-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  /* Windows 默认 autocrlf=true 会在临时仓库里打 LF→CRLF 的提示，与判据无关。 */
  git(dir, ["config", "core.autocrlf", "false"]);
  writeFileSync(join(dir, "a.txt"), "one\n", "utf8");
  git(dir, ["add", "a.txt"]);
  /* 初次提交不走钩子（还没装）。 */
  git(dir, ["commit", "-q", "--no-verify", "-m", "init"]);
  return dir;
}

function writeHook(dir: string, body: string): void {
  const hooks = git(dir, ["rev-parse", "--git-dir"]).trim();
  const hook = resolve(dir, hooks, "hooks", "pre-commit");
  writeFileSync(hook, body, "utf8");
  chmodSync(hook, 0o755);
}

function runHelper(
  dir: string,
  input: { extraArgs?: Array<string>; message: string; timeoutMs: number },
): {
  headAfter: string;
  headBefore: string;
  outcome: string;
  reaped: boolean;
  status: number | null;
} {
  const r = spawnSync(process.execPath, [HELPER], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      SHIP_COMMIT_MESSAGE_B64: Buffer.from(input.message, "utf8").toString("base64"),
      SHIP_COMMIT_EXTRA_ARGS_B64: Buffer.from(
        JSON.stringify(input.extraArgs ?? []),
        "utf8",
      ).toString("base64"),
      SHIP_COMMIT_TIMEOUT_MS: String(input.timeoutMs),
      SHIP_COMMIT_KILL_GRACE_MS: "1000",
    },
    timeout: input.timeoutMs + 60_000,
  });
  const lines = r.stdout
    .trim()
    .split(/\r?\n/)
    .filter((item) => item.trim() !== "");
  const line = lines.at(-1) ?? "";
  const parsed: unknown = JSON.parse(line);
  const record = isRecord(parsed) ? parsed : {};
  return {
    outcome: typeof record["outcome"] === "string" ? record["outcome"] : "",
    status: typeof record["status"] === "number" ? record["status"] : null,
    headBefore: typeof record["headBefore"] === "string" ? record["headBefore"] : "",
    headAfter: typeof record["headAfter"] === "string" ? record["headAfter"] : "",
    reaped: record["reaped"] === true,
  };
}

async function processGone(pid: number, budgetMs = 5000): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    // sleep-ok: 轮询等钩子子进程真的退出（进程已死立即返回；不是等固定时长，也不是赌时间）
    await new Promise((resolveWait) => {
      setTimeout(resolveWait, 100);
    });
  }
  return false;
}

describe("run-commit.mjs（#5579）", () => {
  it("无钩子 ⇒ committed，HEAD 前进", () => {
    const dir = initRepo();
    const headBefore = git(dir, ["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, "a.txt"), "two\n", "utf8");
    git(dir, ["add", "a.txt"]);

    const result = runHelper(dir, { message: "test: commit", timeoutMs: 20_000 });
    expect(result.outcome).toBe("committed");
    expect(result.status).toBe(0);
    expect(result.headBefore).toBe(headBefore);
    expect(result.headAfter).not.toBe(headBefore);
    expect(git(dir, ["rev-parse", "HEAD"]).trim()).toBe(result.headAfter);
  });

  it("--allow-empty 透传后，干净树也能提交（#6328 的回归）", () => {
    const dir = initRepo();
    const headBefore = git(dir, ["rev-parse", "HEAD"]).trim();
    const result = runHelper(dir, {
      message: "test: empty",
      timeoutMs: 20_000,
      extraArgs: ["--allow-empty"],
    });
    expect(result.outcome).toBe("committed");
    expect(result.status).toBe(0);
    expect(result.headAfter).not.toBe(headBefore);
  });

  it("--allow-empty 不绕过钩子：钩子退 1 仍是 gate_failed，HEAD 不动", () => {
    const dir = initRepo();
    const headBefore = git(dir, ["rev-parse", "HEAD"]).trim();
    writeHook(dir, "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n");
    const result = runHelper(dir, {
      message: "test: empty but blocked",
      timeoutMs: 20_000,
      extraArgs: ["--allow-empty"],
    });
    expect(result.outcome).toBe("gate_failed");
    expect(result.headAfter).toBe(headBefore);
  });

  it("钩子退 1 ⇒ gate_failed，HEAD 不动", () => {
    const dir = initRepo();
    const headBefore = git(dir, ["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, "a.txt"), "three\n", "utf8");
    git(dir, ["add", "a.txt"]);
    writeHook(dir, "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n");

    const result = runHelper(dir, { message: "test: gate", timeoutMs: 20_000 });
    expect(result.outcome).toBe("gate_failed");
    expect(result.headAfter).toBe(headBefore);
    expect(git(dir, ["rev-parse", "HEAD"]).trim()).toBe(headBefore);
  });

  it("钩子超过预算 ⇒ timed_out、HEAD 不动、钩子子进程整树被回收", async () => {
    const dir = initRepo();
    const headBefore = git(dir, ["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, "a.txt"), "four\n", "utf8");
    git(dir, ["add", "a.txt"]);
    /* 钩子先记下自己的 node 子进程 pid，然后睡到远超预算；旧实现里它会活下来、
     * 钩子跑完后提交落地。新实现必须把整棵树收掉。 */
    writeHook(
      dir,
      [
        "#!/bin/sh",
        `node -e "require('fs').writeFileSync('hook-child.pid', String(process.pid)); setTimeout(() => {}, 60000)"`,
        "",
      ].join("\n"),
    );

    const result = runHelper(dir, { message: "test: timeout", timeoutMs: 5000 });
    expect(result.outcome).toBe("timed_out");
    expect(result.headAfter).toBe(headBefore);
    expect(result.reaped).toBe(true);

    const pidFile = join(dir, "hook-child.pid");
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number.parseInt(readFileSync(pidFile, "utf8"), 10);
    expect(pid).toBeGreaterThan(0);
    expect(await processGone(pid)).toBe(true);
    /* 提交没有偷偷落地。 */
    expect(git(dir, ["rev-parse", "HEAD"]).trim()).toBe(headBefore);
  });
});
