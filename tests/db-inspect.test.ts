/**
 * `pnpm db:inspect`（ISSUE #5171）：只读语句形状收口，写语句当场拒绝。
 */
import { describe, expect, it } from "vitest";

import { checkReadOnlySql, usageReject } from "../scripts/db/db-inspect.mjs";

describe("checkReadOnlySql", () => {
  it("单条 SELECT / WITH 放行", () => {
    expect(checkReadOnlySql("SELECT count(*) AS c FROM task").ok).toBe(true);
    expect(checkReadOnlySql("WITH x AS (SELECT 1) SELECT * FROM x;").ok).toBe(true);
  });
  it("写语句与藏了第二条语句的输入拒绝", () => {
    expect(checkReadOnlySql("DELETE FROM task").ok).toBe(false);
    expect(checkReadOnlySql("SELECT 1; DROP TABLE task").ok).toBe(false);
    expect(checkReadOnlySql("SELECT 1; UPDATE task SET id = 2").ok).toBe(false);
  });
  it("空语句拒绝", () => {
    expect(checkReadOnlySql("").ok).toBe(false);
  });
});

describe("usageReject（ISSUE #6378：--help 与未知参数不再被吞）", () => {
  it("--help 放行（用法由 main 打印、退 0），不再被静默吞掉照跑", () => {
    expect(usageReject(["--help"])).toBeNull();
  });
  it("未知参数点名拒绝、退 2 —— 包括第一个位置的 --help 同类旗标", () => {
    expect(usageReject(["--bogus"])?.code).toBe(2);
    expect(usageReject(["--bogus"])?.message).toContain("--bogus");
    expect(usageReject(["--foo", "--bar"])?.message).toContain("--foo --bar");
  });
  it("旗标缺席时不豁免任何下标（#6378 根因：argv[0] 曾恒被豁免）", () => {
    // 第一个位置上的未知参数必须被点名，而不是被当成缺位旗标的「值」。
    expect(usageReject(["--quiet", "--json"])?.code).toBe(2);
  });
  it("合法组合放行", () => {
    expect(usageReject([])).toBeNull();
    expect(usageReject(["--json"])).toBeNull();
    expect(usageReject(["--table", "task", "--limit", "5"])).toBeNull();
    expect(usageReject(["--sql", "SELECT 1"])).toBeNull();
  });
});
