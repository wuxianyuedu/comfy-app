/** `pnpm dev:cache:report` 的纯函数与日志取数（ISSUE #6309）。 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildReport,
  latestNextjsLog,
  reloadSignals,
} from "../scripts/devtools/report-dev-cache.mjs";

function reportInput(over: Record<string, unknown> = {}) {
  return {
    appVersion: "0.1.0",
    arch: "x64",
    branch: "feat/x",
    commit: "abc123",
    env: {},
    log: null,
    nextVersion: "^16.5.0",
    node: "v26.12.1",
    note: "页面每 2 秒整页刷新一次",
    now: new Date("2026-12-08T06:00:00.000Z"),
    platform: "win32",
    ...over,
  };
}

describe("buildReport", () => {
  it("默认缓存档写「默认开启」，带分支 / HEAD / 现象与上报命令", () => {
    const text = buildReport(reportInput());
    expect(text).toContain("缓存档：默认开启");
    expect(text).toContain("feat/x / abc123");
    expect(text).toContain("页面每 2 秒整页刷新一次");
    expect(text).toContain("pnpm dev:cache:report");
    expect(text).toContain("没找到 `log/runs/*/nextjs/nextjs-stdout-*.log`");
  });

  it("COMFY_TURBOPACK_DEV_CACHE=0 写「关闭（=0）」；有日志时带计数与原文", () => {
    const text = buildReport(
      reportInput({
        env: { COMFY_TURBOPACK_DEV_CACHE: "0" },
        log: {
          lines: ["GET /workspace 200 in 2ms", "✓ Compiled in 1.2s", "GET / 200"],
          path: "log/runs/x/nextjs/nextjs-stdout-a.log",
        },
      }),
    );
    expect(text).toContain("缓存档：关闭（=0）");
    expect(text).toContain("GET/workspace 200 × 2");
    expect(text).toContain("✓ Compiled × 1");
    expect(text).toContain("nextjs-stdout-a.log");
  });
});

describe("reloadSignals", () => {
  it("只数 GET / 或 /workspace 的 200 与 ✓ Compiled", () => {
    expect(
      reloadSignals([
        "GET /workspace 200 in 2ms",
        "GET / 200 in 1ms",
        "✓ Compiled in 1.2s",
        "GET /api/health 200 in 1ms",
      ]),
    ).toEqual({ compiled: 1, getRequests: 2 });
  });
});

describe("latestNextjsLog", () => {
  it("取最近一次 nextjs-stdout 日志并截到尾部 120 行", () => {
    const root = mkdtempSync(join(tmpdir(), "dev-cache-report-"));
    try {
      const dir = join(root, "log", "runs", "run-a", "nextjs");
      mkdirSync(dir, { recursive: true });
      const lines = Array.from({ length: 130 }, (_, i) => `line-${String(i)}`);
      writeFileSync(join(dir, "nextjs-stdout-a.log"), lines.join("\n"), "utf8");
      const got = latestNextjsLog(root);
      expect(got?.path).toBe("log/runs/run-a/nextjs/nextjs-stdout-a.log");
      expect(got?.lines).toHaveLength(120);
      expect(got?.lines[0]).toBe("line-10");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("没有日志目录回 null（不抛）", () => {
    expect(latestNextjsLog("/definitely/not/a/checkout")).toBeNull();
  });
});
