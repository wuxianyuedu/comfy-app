/**
 * SQLite 慢查询落盘（ISSUE #5389）：logger 的开关、阈值与按次命名。
 * 写盘走注入的 sink，不碰真实磁盘。
 */
import { describe, expect, it } from "vitest";

import {
  createDbSlowQueryLogger,
  dbSlowLogFileName,
  type SlowQuerySink,
} from "../src/lib/perf/db-slow-logger.server";
import type { DbSlowQueryRecord } from "../src/lib/perf/slow-query";

function fakeSink() {
  const lines: Array<{ file: string; line: string }> = [];
  const sink: SlowQuerySink = {
    appendLine(file, line) {
      lines.push({ file, line });
    },
  };
  return { sink, lines };
}

const rec = (durationMs: number): DbSlowQueryRecord => ({
  kind: "db-slow-query",
  at: 1,
  durationMs,
  sql: "select 1",
  caller: "at foo (/app/a.ts:1:1)",
});

describe("dbSlowLogFileName —— 按次命名", () => {
  it("含日期时刻、.jsonl 后缀、无非法字符", () => {
    const name = dbSlowLogFileName(new Date("2026-11-30T12:34:56.000Z"));
    expect(name).toBe("db-slow-2026-11-30-12-34-56.jsonl");
    expect(name).not.toMatch(/[:T]/);
  });
});

describe("createDbSlowQueryLogger —— 落盘口径", () => {
  it("关闭时不写盘", () => {
    const { sink, lines } = fakeSink();
    const log = createDbSlowQueryLogger({
      thresholdMs: 100,
      isEnabled: false,
      sink,
      now: () => new Date("2026-11-30T12:00:00.000Z"),
    });
    log(rec(500));
    expect(lines).toHaveLength(0);
  });

  it("低于阈值不写", () => {
    const { sink, lines } = fakeSink();
    const log = createDbSlowQueryLogger({
      thresholdMs: 100,
      isEnabled: true,
      sink,
      now: () => new Date("2026-11-30T12:00:00.000Z"),
    });
    log(rec(99));
    expect(lines).toHaveLength(0);
  });

  it("达阈值写一行 JSONL，落在 perf 目录下", () => {
    const { sink, lines } = fakeSink();
    const log = createDbSlowQueryLogger({
      thresholdMs: 100,
      isEnabled: true,
      sink,
      now: () => new Date("2026-11-30T12:00:00.000Z"),
    });
    log(rec(120));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.file).toContain("perf");
    expect(lines[0]?.file).toContain("db-slow-");
    expect(JSON.parse(lines[0]?.line ?? "{}")).toEqual(rec(120));
  });

  it("sink 抛错被吞，不影响查询", () => {
    const sink: SlowQuerySink = {
      appendLine() {
        throw new Error("disk full");
      },
    };
    const log = createDbSlowQueryLogger({
      thresholdMs: 100,
      isEnabled: true,
      sink,
      now: () => new Date("2026-11-30T12:00:00.000Z"),
    });
    expect(() => {
      log(rec(200));
    }).not.toThrow();
  });

  it("同一 logger 内文件名稳定", () => {
    const { sink, lines } = fakeSink();
    const fixed = new Date("2026-11-30T12:00:00.000Z");
    const log = createDbSlowQueryLogger({
      thresholdMs: 100,
      isEnabled: true,
      sink,
      now: () => fixed,
    });
    log(rec(120));
    log(rec(130));
    expect(lines[0]?.file).toBe(lines[1]?.file);
  });
});
