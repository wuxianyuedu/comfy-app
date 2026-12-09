/**
 * `pnpm status:checkout`（ISSUE #5168）：porcelain 按列解析、worktree 清单读取，
 * 缺省零网络（不声称「已最新」）。
 */
import { describe, expect, it } from "vitest";

import {
  parseAheadBehind,
  statusSummary,
  upstreamName,
  worktreePaths,
} from "../scripts/devtools/checkout-status.mjs";

describe("statusSummary", () => {
  it("按 X / Y 两列分三档，不把未改动的读成已暂存", () => {
    const s = statusSummary("M  a.ts\n M b.ts\n?? c.ts\nM  d.ts\n");
    expect(s.staged).toEqual(["a.ts", "d.ts"]);
    expect(s.changed).toEqual(["b.ts"]);
    expect(s.untracked).toEqual(["c.ts"]);
    expect(s.total).toBe(4);
  });
});

describe("worktreePaths", () => {
  it("只取 worktree 行，忽略其余 porcelain 字段", () => {
    expect(
      worktreePaths(
        "worktree /repo\nHEAD 1234\nbranch refs/heads/master\n\nworktree /repo/.worktrees/x\nHEAD 5678\n",
      ),
    ).toEqual(["/repo", "/repo/.worktrees/x"]);
  });
});

describe("parseAheadBehind（ISSUE #6375：左 ahead / 右 behind）", () => {
  it("左列是 branch 独有提交数（ahead），右列是上游独有（behind）", () => {
    // 复算基准：main 领先 other 3、落后 1 时 `rev-list --left-right --count main...other` = "3 1"。
    expect(parseAheadBehind("3\t1\n")).toEqual({ ahead: 3, behind: 1 });
    expect(parseAheadBehind("0 0")).toEqual({ ahead: 0, behind: 0 });
    expect(parseAheadBehind("")).toEqual({ ahead: 0, behind: 0 });
    expect(parseAheadBehind("12 4")).toEqual({ ahead: 12, behind: 4 });
  });
});

describe("upstreamName（ISSUE #6375：rev-parse 旗标回显不算上游）", () => {
  it("合法输出取分支名，去掉 detached 的前导星号", () => {
    expect(upstreamName({ status: 0, stdout: "origin/master\n" })).toBe("origin/master");
    expect(upstreamName({ status: 0, stdout: "*origin/master" })).toBe("origin/master");
  });
  it("rev-parse 失败、空输出或旗标回显一律按「没有上游」处理", () => {
    expect(upstreamName({ status: 128, stdout: "--abbrev-symbol\n@{upstream}\n" })).toBe("");
    expect(upstreamName({ status: 0, stdout: "--quiet\n" })).toBe("");
    expect(upstreamName({ status: 0, stdout: "" })).toBe("");
  });
});
