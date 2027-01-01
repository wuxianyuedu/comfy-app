import { describe, expect, it, vi } from "vitest";

import { devClean } from "../scripts/devtools/dev-clean.mjs";
import type { InstancesReading } from "../scripts/launcher-core/dev-instances.mjs";

const emptyReading: InstancesReading = { instances: [], processes: [], generatedAt: 0 };

describe("dev:clean --json 语义", () => {
  it("json 且不 apply 时只读输出计划，不调用回收", async () => {
    const lines: Array<string> = [];
    const reap = vi.fn(() =>
      Promise.resolve({ reaped: 1, skippedForeign: 0, failed: 0, targets: 1 }),
    );
    const code = await devClean({
      json: true,
      apply: false,
      log: (line: string) => lines.push(line),
      _inspectInstances: () => Promise.resolve(emptyReading),
      _planInstanceClean: () => ({
        targets: [{ root: "/r", reason: "orphan", pids: [1], live: false }],
        skipped: [],
      }),
      _reapInstanceTargets: reap,
    });
    expect(code).toBe(0);
    expect(reap).not.toHaveBeenCalled();
    expect(JSON.parse(lines.join("\n"))).toEqual({
      plan: { targets: [{ root: "/r", reason: "orphan", pids: [1], live: false }], skipped: [] },
      apply: false,
    });
  });

  it("json + apply 时真正回收并输出结果，失败时退出码为 1", async () => {
    const lines: Array<string> = [];
    const reap = vi.fn(() =>
      Promise.resolve({ reaped: 0, skippedForeign: 1, failed: 1, targets: 1 }),
    );
    const code = await devClean({
      json: true,
      apply: true,
      log: (line: string) => lines.push(line),
      _inspectInstances: () => Promise.resolve(emptyReading),
      _planInstanceClean: () => ({
        targets: [{ root: "/r", reason: "orphan", pids: [11], live: false }],
        skipped: [],
      }),
      _reapInstanceTargets: reap,
    });
    expect(code).toBe(1);
    expect(reap).toHaveBeenCalledTimes(1);
    const payload: unknown = JSON.parse(lines.join("\n"));
    expect(payload).toMatchObject({
      apply: true,
      result: { reaped: 0, skippedForeign: 1, failed: 1, targets: 1 },
      plan: { targets: [{ root: "/r", reason: "orphan", pids: [11], live: false }] },
    });
  });
});
