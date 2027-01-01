/**
 * 执行器宿主监督者的重启判据：宿主进程被杀 / 异常退出后按退避重启，新进程拿到
 * 新的 boot id；宿主与监督者在同一棵进程树里，入口回收能一并收走。
 *
 * 用例在临时根里放假宿主（不碰真实 DB / tsx），监督者按 cwd 找 `scripts/executor-host.mjs`，
 * 因此测的是真实重启链，不是源码文本。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isRecord } from "~/lib/is-record";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SUPERVISOR = path.join(REPO_ROOT, "scripts", "launcher-core", "executor-host-supervisor.mjs");
const REAP = path.join(REPO_ROOT, "scripts", "reap-process.mjs");
const tmpRoots: Array<string> = [];
const children: Array<ReturnType<typeof spawn>> = [];
function mkRoot(stubHost: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "executor-host-supervisor-"));
  tmpRoots.push(root);
  const script = path.join(root, "scripts", "executor-host.mjs");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, stubHost, "utf8");
  return root;
}
type StartRow = { bootId: string; pid: number };
function parseStartRow(line: string): StartRow | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    typeof parsed["pid"] !== "number" ||
    typeof parsed["bootId"] !== "string"
  ) {
    return null;
  }
  return { bootId: parsed["bootId"], pid: parsed["pid"] };
}

function readJsonLines(file: string): Array<StartRow> {
  if (!fs.existsSync(file)) {
    return [];
  }
  const rows: Array<StartRow> = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const row = line.trim() === "" ? null : parseStartRow(line);
    if (row !== null) {
      rows.push(row);
    }
  }
  return rows;
}

const HOST_STUB =
  "import fs from 'node:fs';\n" +
  "const file = process.env.COMFYAPP_SUPERVISOR_TEST_FILE;\n" +
  "fs.appendFileSync(file, JSON.stringify({ pid: process.pid, bootId: process.env.COMFYAPP_HOST_BOOT_ID }) + '\\n');\n" +
  "const lines = fs.readFileSync(file, 'utf8').trim().split('\\n').length;\n" +
  "if (process.env.COMFYAPP_SUPERVISOR_TEST_EXIT_FIRST === '1' && lines === 1) process.exit(7);\n" +
  "setInterval(() => {}, 500);\n";

/** 会拉起一个「长跑子进程模拟 comfy-cli」并把它记进跨进程账本的假宿主。
 *
 *  第一轮：起一个 `setInterval` 不停的长跑子进程（真正模拟在飞的 comfy-cli），把它的
 *  pid 写进 `COMFYAPP_HOST_CLI_PROCS` 指的那份账本，然后**以非零码退出**（模拟宿主
 *  崩溃：来不及清理自己的子进程）。第二轮：只记录启动，然后自己退出（不在本用例的
 *  判据里）。
 *
 *  判据是：监督者重启**之前**必须把那个长跑子进程回收掉 —— 那时它已经不在旧宿主下面
 *  （POSIX 被 init 收养），「按旧宿主 pid 整树回收」抓不到，只有账本认得出它。 */
const HOST_STUB_WITH_LONG_CHILD =
  "import fs from 'node:fs';\n" +
  "import { spawn } from 'node:child_process';\n" +
  "import path from 'node:path';\n" +
  "const starts = process.env.COMFYAPP_SUPERVISOR_TEST_FILE;\n" +
  "const ledger = process.env.COMFYAPP_HOST_CLI_PROCS;\n" +
  "fs.appendFileSync(starts, JSON.stringify({ pid: process.pid, bootId: process.env.COMFYAPP_HOST_BOOT_ID }) + '\\n');\n" +
  "const rounds = fs.readFileSync(starts, 'utf8').trim().split('\\n').length;\n" +
  "if (rounds > 1) { setInterval(() => {}, 500); }\n" +
  "else {\n" +
  "  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 500);'], { stdio: 'ignore' });\n" +
  "  fs.writeFileSync(process.env.COMFYAPP_SUPERVISOR_TEST_CHILD_PID, String(child.pid), 'utf8');\n" +
  "  fs.mkdirSync(path.dirname(ledger), { recursive: true });\n" +
  "  fs.writeFileSync(ledger, JSON.stringify([{ pid: child.pid, taskId: 't-crash' }]), 'utf8');\n" +
  "  // 宿主崩溃：自己不清理那个子进程（真实形态：OOM / SIGKILL 走不到清理代码）\n" +
  "  process.exit(7);\n" +
  "}\n" +
  "setInterval(() => {}, 500);\n";

afterEach(() => {
  while (children.length > 0) {
    const child = children.pop();
    if (child?.pid !== undefined) {
      spawnSync(process.execPath, [REAP, String(child.pid), "--force"], {
        encoding: "utf8",
        timeout: 10_000,
      });
    }
  }
  while (tmpRoots.length > 0) {
    const dir = tmpRoots.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("executor-host-supervisor", () => {
  it("宿主异常退出（code=7）→ 自动重启，boot id 带 -r2，重启读数落日志", async () => {
    const root = mkRoot(HOST_STUB);
    const starts = path.join(root, "starts.jsonl");
    const logPath = path.join(root, "log", "current", "services", "executor-host.log");
    const child = spawn(process.execPath, [SUPERVISOR], {
      cwd: root,
      env: {
        ...process.env,
        COMFY_EXECUTOR: "host",
        COMFYAPP_HOST_BOOT_ID: "boot-stamp",
        COMFYAPP_HOST_LOG: logPath,
        COMFYAPP_HOST_RESTART_DELAY_MS: "30",
        COMFYAPP_SUPERVISOR_TEST_FILE: starts,
        COMFYAPP_SUPERVISOR_TEST_EXIT_FIRST: "1",
      },
      stdio: "ignore",
    });
    children.push(child);

    await expect
      .poll(() => readJsonLines(starts).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    const rows = readJsonLines(starts);
    expect(rows[0]?.bootId).toBe("boot-stamp");
    expect(rows[1]?.bootId).toBe("boot-stamp-r2");
    expect(rows[1]?.pid).not.toBe(rows[0]?.pid);

    await expect
      .poll(() => fs.existsSync(logPath) && fs.readFileSync(logPath, "utf8"), { timeout: 5000 })
      .toContain("host exited pid=");
    const log = fs.readFileSync(logPath, "utf8");
    expect(log).toContain("code=7");
    expect(log).toContain("starting host attempt=2");
    expect(log).toContain("nextDelayMs=30");
  }, 30_000);

  it("宿主崩溃遗留的长跑子进程（模拟 comfy-cli）→ 监督者重启前已整树回收", async () => {
    const root = mkRoot(HOST_STUB_WITH_LONG_CHILD);
    const starts = path.join(root, "starts.jsonl");
    const childPidFile = path.join(root, "cli-child.pid");
    const child = spawn(process.execPath, [SUPERVISOR], {
      cwd: root,
      env: {
        ...process.env,
        COMFY_EXECUTOR: "host",
        COMFYAPP_HOST_BOOT_ID: "reap-stamp",
        COMFYAPP_HOST_LOG: path.join(root, "log", "current", "services", "executor-host.log"),
        COMFYAPP_HOST_CLI_PROCS: path.join(root, "cli-procs.json"),
        COMFYAPP_HOST_RESTART_DELAY_MS: "30",
        COMFYAPP_SUPERVISOR_TEST_FILE: starts,
        COMFYAPP_SUPERVISOR_TEST_CHILD_PID: childPidFile,
      },
      stdio: "ignore",
    });
    children.push(child);

    /* 等到第二轮宿主起来 —— 此刻监督者已经跑完「回收旧宿主遗留子进程」那一跳。 */
    await expect
      .poll(() => readJsonLines(starts).length, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2);
    const longChildPid = Number.parseInt(fs.readFileSync(childPidFile, "utf8").trim(), 10);
    expect(Number.isInteger(longChildPid) && longChildPid > 0).toBe(true);
    /* 那个子进程此刻必须已经不在（被监督者按账本整树回收过）。 */
    await expect
      .poll(
        () => {
          try {
            process.kill(longChildPid, 0);
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 5000 },
      )
      .toBe(false);
    const log = fs.readFileSync(
      path.join(root, "log", "current", "services", "executor-host.log"),
      "utf8",
    );
    expect(log).toContain(`reap stale cli pid=${longChildPid}`);
  }, 40_000);

  it("宿主被 SIGKILL → 监督者拉起新进程（人为杀掉宿主后可恢复）", async () => {
    const root = mkRoot(HOST_STUB);
    const starts = path.join(root, "starts.jsonl");
    const child = spawn(process.execPath, [SUPERVISOR], {
      cwd: root,
      env: {
        ...process.env,
        COMFY_EXECUTOR: "host",
        COMFYAPP_HOST_BOOT_ID: "kill-stamp",
        COMFYAPP_HOST_LOG: path.join(root, "host.log"),
        COMFYAPP_HOST_RESTART_DELAY_MS: "30",
        COMFYAPP_SUPERVISOR_TEST_FILE: starts,
      },
      stdio: "ignore",
    });
    children.push(child);

    await expect
      .poll(() => readJsonLines(starts).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    const first = readJsonLines(starts)[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      throw new Error("stub host 没写下启动记录");
    }
    process.kill(first.pid, "SIGKILL");

    await expect
      .poll(() => readJsonLines(starts).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    const second = readJsonLines(starts)[1];
    expect(second?.pid).not.toBe(first.pid);
    expect(second?.bootId).toBe("kill-stamp-r2");
  }, 30_000);
});
