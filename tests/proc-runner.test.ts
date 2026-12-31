import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "../src/lib/is-record";
import { createConcurrencyLimiter, mapLimit, runProcess } from "../scripts/lib/proc/index.mjs";

const tempDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("工具脚本子进程执行器", () => {
  it("mapLimit 不超过给定并发上限并保持结果顺序", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      active -= 1;
      return n * 2;
    });
    expect(peak).toBe(2);
    expect(results).toEqual([2, 4, 6, 8, 10]);
  });

  it("createConcurrencyLimiter 串行化超过上限的任务", async () => {
    const runLimited = createConcurrencyLimiter(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        runLimited(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 0));
          active -= 1;
        }),
      ),
    );
    expect(peak).toBe(2);
  });

  it("采集退出码与 stdout/stderr", async () => {
    const result = await runProcess(
      process.execPath,
      ["-e", "process.stdout.write('out');process.stderr.write('err');process.exit(3)"],
      { timeoutMs: 10_000 },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(3);
    expect(result.outcome).toBe("ran");
    expect(result.stdout).toBe("out");
    expect(result.stderr).toBe("err");
    expect(result.timedOut).toBe(false);
  });

  it("超时统一标 ETIMEDOUT 并回收子进程", async () => {
    const result = await runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      timeoutMs: 80,
    });
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(result.errorCode).toBe("ETIMEDOUT");
    expect(result.outcome).toBe("aborted");
  });

  it("子进程读数落 ledger 且可聚合", () => {
    const dir = mkdtempSync(join(tmpdir(), "proc-stats-"));
    tempDirs.push(dir);
    const ledger = join(dir, "proc.jsonl");
    const statsPath = join(process.cwd(), "scripts", "lib", "proc", "stats.cjs");
    const script = `
      const stats = require(${JSON.stringify(statsPath)});
      stats.noteSpawn("git", ["ls-files"]);
      stats.noteSpawn(process.execPath, ["-v"]);
      stats.noteReuse("git ls-files", 2);
    `;
    const result = spawnSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      env: { ...process.env, COMFY_PROC_LEDGER: ledger },
    });
    expect(result.status).toBe(0);
    const lines = readFileSync(ledger, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const parsed: unknown = JSON.parse(lines[0] ?? "");
    if (!isRecord(parsed)) {
      throw new Error("proc 账本记录不是对象");
    }
    expect(parsed["spawns"]).toBe(2);
    expect(parsed["gitSpawns"]).toBe(1);
    expect(parsed["reused"]).toBe(2);
  });
});
