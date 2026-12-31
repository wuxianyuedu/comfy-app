/**
 * 跨检出开发实例的**应用进程归属**。
 *
 * `dev:status` / `dev:clean` 只认「本检出根 + 应用进程形态」的进程：编排器、dev / start 脚本与
 * next CLI 算实例；带检出路径的 `rg.exe`、编辑器等纯查询 / 编辑类进程既不计入实例，也不进清理面。
 */
import { describe, expect, it, vi } from "vitest";

import { buildInstancesReading, processesOfRoot } from "../scripts/launcher-core/dev-instances.mjs";
import {
  planInstanceClean,
  reapInstanceTargets,
} from "../scripts/launcher-core/dev-instances-clean.mjs";

const ROOT_A = "/repo/comfy-app-t3";
const ROOT_B = "/repo/comfy-app-t3-branch5";

describe("dev 实例归属只认应用进程形态", () => {
  it("processesOfRoot 只认应用进程形态：带检出路径的 rg.exe / 编辑器不算实例", () => {
    const table = [
      { pid: 10, ppid: 1, rssBytes: 100, cmdline: `node ${ROOT_A}/scripts/dev.mjs -p 3311` },
      { pid: 11, ppid: 1, rssBytes: 200, cmdline: `node ${ROOT_A}/scripts/dev-launcher.mjs` },
      {
        pid: 12,
        ppid: 1,
        rssBytes: 300,
        cmdline: `node ${ROOT_A}/node_modules/next/dist/bin/next dev --turbopack`,
      },
      {
        pid: 40,
        ppid: 1,
        rssBytes: 32_768,
        cmdline: `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`,
      },
      { pid: 41, ppid: 1, rssBytes: 4096, cmdline: `"C:\\Tools\\Code.exe" ${ROOT_A}` },
      {
        pid: 42,
        ppid: 1,
        rssBytes: 500,
        cmdline: `node ${ROOT_B}/node_modules/next/dist/bin/next dev`,
      },
    ];
    const got = processesOfRoot(table, new Map([[40, [3752]]]), ROOT_A);
    expect(got.map((p) => p.pid)).toEqual([10, 11, 12]);
    expect(got.some((p) => p.pid === 40 || p.pid === 41 || p.pid === 42)).toBe(false);
  });

  it("只有带检出路径的 rg.exe 时：总览不把它算成实例进程，dev:clean 计划也不列候选", () => {
    const table = [
      {
        pid: 40,
        ppid: 1,
        rssBytes: 32_768,
        cmdline: `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`,
      },
    ];
    const reading = buildInstancesReading({
      root: ROOT_A,
      records: [],
      table,
      listening: new Map([[40, [3752]]]),
      now: 5_000_000,
    });
    const inst = reading.instances.find((i) => i.root === ROOT_A);
    expect(inst?.pids).toEqual([]);
    expect(inst?.processes).toEqual([]);
    expect(inst?.rssBytes).toBe(0);
    expect(reading.processes).toEqual([]);

    const plan = planInstanceClean(reading.instances, { all: true });
    expect(plan.targets).toEqual([]);
    expect(plan.skipped.some((s) => s.root === ROOT_A && s.reason.includes("没有命令行"))).toBe(
      true,
    );
  });
});

describe("清理执行（reapInstanceTargets）回收前复核应用进程形态", () => {
  it("命令行含检出路径但不是应用进程（rg.exe / 编辑器）⇒ 跳过不杀", async () => {
    const calls: Array<number> = [];
    const result = await reapInstanceTargets(
      [{ root: ROOT_A, reason: "孤儿", pids: [40, 41], live: false }],
      {
        readCommandLines: vi.fn(() =>
          Promise.resolve(
            new Map([
              [40, `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`],
              [41, `"C:\\Tools\\Code.exe" ${ROOT_A}`],
            ]),
          ),
        ),
        reap: vi.fn(({ pid }: { pid: number }) => {
          calls.push(pid);
          return Promise.resolve({ ok: true, via: "taskkill" });
        }),
        readTable: vi.fn(() => Promise.resolve([])),
        clearRecord: vi.fn(),
      },
    );
    expect(calls).toEqual([]);
    expect(result.reaped).toBe(0);
    expect(result.skippedForeign).toBe(2);
    expect(result.failed).toBe(0);
  });
});
