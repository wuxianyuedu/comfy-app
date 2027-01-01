/**
 * 收尾回收（`cli-procs-shutdown.ts`）：宿主收到 SIGTERM/SIGINT 时把在飞 comfy-cli
 * 逐个整树收掉并发 `interrupt()`。
 *
 * 判据形状：`cliProcs` / `killProcessTree` / `interrupt` 全部注入 —— 收的是谁、
 * 怎么收、错了会不会抛，都能逐条断言，不必起真进程（真进程那条在
 * `tests/executor-host-supervisor.test.ts` 的「监督者重启前回收」那格）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reapInFlightCliProcs, type CliProcHandle } from "./cli-procs-shutdown";

const tmpDirs: Array<string> = [];
let ledgerFile = "";
let originalLedgerEnv: string | undefined;

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-procs-shutdown-"));
  tmpDirs.push(dir);
  ledgerFile = path.join(dir, "cli-procs.json");
  originalLedgerEnv = process.env["COMFYAPP_HOST_CLI_PROCS"];
  process.env["COMFYAPP_HOST_CLI_PROCS"] = ledgerFile;
});

afterEach(() => {
  if (originalLedgerEnv === undefined) {
    delete process.env["COMFYAPP_HOST_CLI_PROCS"];
  } else {
    process.env["COMFYAPP_HOST_CLI_PROCS"] = originalLedgerEnv;
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

/** 本模块只读句柄的 `pid` 一个字段，所以依赖类型按那个最小形状收（不假装是完整
 *  ChildProcess）—— 用例也就不必做类型断言。 */
type ProcLike = CliProcHandle;
const handle = (pid: number | undefined): ProcLike => ({ pid });

describe("reapInFlightCliProcs —— 宿主收尾回收在飞 comfy-cli", () => {
  it("空表：返回 null（收尾日志一行都不刷）且一次 kill / interrupt 都不发", async () => {
    const killProcessTree = vi.fn(() => Promise.resolve({ ok: true }));
    const interrupt = vi.fn(() => Promise.resolve());
    const line = await reapInFlightCliProcs({
      cliProcs: new Map(),
      killProcessTree,
      interrupt,
    });
    expect(line).toBeNull();
    expect(killProcessTree).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
  });

  it("有在飞子进程：逐个整树回收（不是单杀）+ 清表 + interrupt + 读数落一行", async () => {
    const procs = new Map<string, ProcLike>([
      ["t-1", handle(1234)],
      ["t-2", handle(5678)],
    ]);
    const killProcessTree = vi.fn(() => Promise.resolve({ ok: true }));
    const interrupt = vi.fn(() => Promise.resolve());
    const line = await reapInFlightCliProcs({ cliProcs: procs, killProcessTree, interrupt });
    expect(killProcessTree.mock.calls).toEqual([
      [{ pid: 1234, detached: false, force: true }],
      [{ pid: 5678, detached: false, force: true }],
    ]);
    expect(procs.size).toBe(0);
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(line).toBe("shutdown-reaped inFlight=2 killed=2 interrupt=sent");
  });

  it("`interrupt` 没发成：如实写 `failed:<原因>`，回收本身仍照常完成（不抛）", async () => {
    const procs = new Map<string, ProcLike>([["t-1", handle(1234)]]);
    const line = await reapInFlightProcsInterruptFailing(procs);
    expect(line).toBe("shutdown-reaped inFlight=1 killed=1 interrupt=failed:连不上 ComfyUI");
  });

  it("kill 抛错：那一条记不上、其余照收，`interrupt` 照发，函数不 reject", async () => {
    const procs = new Map<string, ProcLike>([
      ["t-1", handle(1234)],
      ["t-2", handle(5678)],
    ]);
    const killProcessTree = vi.fn((opts: { pid: number }) =>
      opts.pid === 1234 ? Promise.reject(new Error("EPERM")) : Promise.resolve({ ok: true }),
    );
    const interrupt = vi.fn(() => Promise.resolve());
    const line = await reapInFlightCliProcs({ cliProcs: procs, killProcessTree, interrupt });
    expect(line).toBe("shutdown-reaped inFlight=2 killed=1 interrupt=sent");
    expect(procs.size).toBe(0);
  });

  it("句柄没有 pid（起不来那种）：照样从表里摘掉，不发 kill", async () => {
    const procs = new Map<string, ProcLike>([
      ["t-1", handle(undefined)],
      ["t-2", handle(4321)],
    ]);
    const killProcessTree = vi.fn(() => Promise.resolve({ ok: true }));
    const line = await reapInFlightCliProcs({
      cliProcs: procs,
      killProcessTree,
      interrupt: () => Promise.resolve(),
    });
    expect(killProcessTree.mock.calls).toEqual([[{ pid: 4321, detached: false, force: true }]]);
    expect(line).toBe("shutdown-reaped inFlight=2 killed=1 interrupt=sent");
  });
});

/* `interrupt` 抛错那一格单独抽出来：`mockRejectedValue` 的 rejected promise 会被
 * `use-unknown-in-catch-callback-variable` / unhandled 检查盯上，包一层更清楚。 */
async function reapInFlightProcsInterruptFailing(
  procs: Map<string, ProcLike>,
): Promise<string | null> {
  return reapInFlightCliProcs({
    cliProcs: procs,
    killProcessTree: () => Promise.resolve({ ok: true }),
    interrupt: () =>
      new Promise<void>((_resolve, reject) => {
        reject(new Error("连不上 ComfyUI"));
      }),
  });
}
