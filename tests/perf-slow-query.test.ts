/**
 * SQLite 慢查询观测（ISSUE #5389）：阈值解析 / SQL 截断 / caller 归因 /
 * proxy 计时包装这四件可判的事实。
 * 落盘走注入的 sink，不碰真实磁盘。
 */
import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SLOW_QUERY_MS,
  type DbSlowQueryRecord,
  callerFromStack,
  makeSlowQueryRecord,
  resolveDbSlowQueryEnabled,
  resolveSlowQueryThreshold,
  truncateSql,
  wrapProxyWithSlowQueryLogging,
} from "../src/lib/perf/slow-query";
import { summarizeRecords } from "../scripts/devtools/perf-report.mjs";

/** 类型守卫：确认 mock 收到的确实是慢查询记录。 */
function isSlowQueryRecord(value: unknown): value is DbSlowQueryRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "db-slow-query"
  );
}

describe("resolveSlowQueryThreshold —— 阈值解析", () => {
  it("缺省用默认 100ms", () => {
    expect(resolveSlowQueryThreshold(undefined)).toBe(DEFAULT_SLOW_QUERY_MS);
    expect(resolveSlowQueryThreshold({})).toBe(DEFAULT_SLOW_QUERY_MS);
  });

  it("合法数值（含 0）生效", () => {
    expect(resolveSlowQueryThreshold({ slowQueryMs: "250" })).toBe(250);
    expect(resolveSlowQueryThreshold({ slowQueryMs: "0" })).toBe(0);
    expect(resolveSlowQueryThreshold({ slowQueryMs: " 12.5 " })).toBe(12.5);
  });

  it("非法 / 负数回落默认，观测不成为新故障源", () => {
    expect(resolveSlowQueryThreshold({ slowQueryMs: "abc" })).toBe(DEFAULT_SLOW_QUERY_MS);
    expect(resolveSlowQueryThreshold({ slowQueryMs: "-5" })).toBe(DEFAULT_SLOW_QUERY_MS);
    expect(resolveSlowQueryThreshold({ slowQueryMs: "NaN" })).toBe(DEFAULT_SLOW_QUERY_MS);
  });
});

describe("resolveDbSlowQueryEnabled —— 采集开关", () => {
  it("dev 默认开、生产默认关", () => {
    expect(resolveDbSlowQueryEnabled({ nodeEnv: "development" })).toBe(true);
    expect(resolveDbSlowQueryEnabled({ nodeEnv: "production" })).toBe(false);
  });

  it("显式 flag 覆盖：1 开 / 0 关", () => {
    expect(resolveDbSlowQueryEnabled({ nodeEnv: "production", collectFlag: "1" })).toBe(true);
    expect(resolveDbSlowQueryEnabled({ nodeEnv: "development", collectFlag: "0" })).toBe(false);
  });
});

describe("truncateSql —— SQL 截断", () => {
  it("折叠空白、去首尾", () => {
    expect(truncateSql("  select  *\n from t  ")).toBe("select * from t");
  });

  it("超长截断且标注省略", () => {
    const out = truncateSql("x".repeat(600), 10);
    expect(out).toBe(`${"x".repeat(7)}...`);
    expect(out.length).toBe(10);
  });
});

describe("callerFromStack —— 调用点归因", () => {
  it("跳过观测模块自身帧，取第一个调用点", () => {
    const stack = [
      "Error",
      "    at wrapProxyWithSlowQueryLogging (/app/src/lib/perf/slow-query.ts:1:1)",
      "    at listWorkflows (/app/src/server/repos/workflow.ts:42:10)",
      "    at handler (/app/src/app/api/x/route.ts:9:2)",
    ].join("\n");
    expect(callerFromStack(stack)).toContain("listWorkflows");
  });

  it("无栈回 unknown", () => {
    expect(callerFromStack(undefined)).toBe("unknown");
    expect(callerFromStack("Error\n    at native")).toBe("unknown");
  });
});

describe("makeSlowQueryRecord —— 记录形状", () => {
  it("SQL / caller 都按有界规则收口，kind 固定", () => {
    const record = makeSlowQueryRecord({
      at: 123,
      durationMs: 250,
      sql: "select * from t",
      caller: "at foo (/app/a.ts:1:1)",
      sqlMaxChars: 8,
    });
    expect(record.kind).toBe("db-slow-query");
    expect(record.sql).toBe("selec...");
    expect(record.at).toBe(123);
    expect(record.durationMs).toBe(250);
  });
});

describe("wrapProxyWithSlowQueryLogging —— proxy 计时", () => {
  const ok = () => Promise.resolve({ rows: [] as Array<unknown> });

  it("关闭时原样返回 proxy（零开销）", async () => {
    const emit = vi.fn();
    const wrapped = wrapProxyWithSlowQueryLogging(ok, emit, {
      thresholdMs: 100,
      isEnabled: false,
    });
    expect(wrapped).toBe(ok);
    await wrapped("select 1", [], "all");
    expect(emit).not.toHaveBeenCalled();
  });

  it("慢于阈值才发记录，快查询不发", async () => {
    const emit = vi.fn();
    let t = 0;
    let advance = 0;
    const proxy = () => {
      t += advance; // 查询执行期间推进时钟
      return Promise.resolve({ rows: [] as Array<unknown> });
    };
    const wrapped = wrapProxyWithSlowQueryLogging(proxy, emit, {
      thresholdMs: 100,
      isEnabled: true,
      now: () => t,
    });
    advance = 50;
    await wrapped("select fast", [], "all");
    expect(emit).not.toHaveBeenCalled();
    advance = 150;
    await wrapped("select slow", [], "all");
    expect(emit).toHaveBeenCalledTimes(1);
    const raw: unknown = emit.mock.calls[0]?.[0];
    if (!isSlowQueryRecord(raw)) {
      throw new Error("expected a slow query record");
    }
    expect(raw.durationMs).toBe(150);
    expect(raw.sql).toContain("select slow");
  });

  it("查询抛错时仍计时发出，且不吞错", async () => {
    const emit = vi.fn();
    let t = 0;
    const failing = () => Promise.reject(new Error("boom"));
    const wrapped = wrapProxyWithSlowQueryLogging(failing, emit, {
      thresholdMs: 100,
      isEnabled: true,
      now: () => (t += 200),
    });
    await expect(wrapped("select bad", [], "all")).rejects.toThrow("boom");
    expect(emit).toHaveBeenCalledTimes(1);
  });
});

describe("perf:report 慢查询汇总 —— 汇总口径", () => {
  it("按耗时降序取前 10", () => {
    const records = [
      { kind: "db-slow-query", at: 1, durationMs: 120, sql: "select a", caller: "foo" },
      { kind: "db-slow-query", at: 2, durationMs: 450, sql: "select b", caller: "bar" },
      { kind: "db-slow-query", at: 3, durationMs: 200, sql: "select c", caller: "baz" },
    ];
    const summary = summarizeRecords(records);
    expect(summary.slowQueries.map((r: { durationMs: number }) => r.durationMs)).toEqual([
      450, 200, 120,
    ]);
    expect(summary.slowQueries[0]?.sql).toBe("select b");
  });

  it("混入其它 kind 不影响慢查询汇总", () => {
    const summary = summarizeRecords([
      { kind: "longtask", durationMs: 999, view: "x" },
      { kind: "db-slow-query", at: 1, durationMs: 150, sql: "select 1", caller: "z" },
    ]);
    expect(summary.slowQueries).toHaveLength(1);
  });
});
