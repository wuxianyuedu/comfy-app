// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 3 段。
import os from "node:os";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 3 段", () => {
  it("--claim：已在名下、只缺评论 ⇒ 只补评论，不重复打标签（幂等）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(false);
      expect(f.comments()[0]).toContain("已接单");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：旧单只有处理人、缺参与人 ⇒ 只补参与人（不重复打处理人）", () => {
    const f = issueIo({ labels: [`处理人:${handle}`] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const puts = f.calls.filter((c) => c.includes("post-issue-labels"));
      expect(puts).toHaveLength(1);
      expect(puts[0]).toContain(`--labels 参与人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.comments()[0]).toContain("已接单");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：评论写失败 ⇒ 2 且标签**保留**（下一跑只补评论）", () => {
    const f = issueIo({ postCommentFails: true });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.comments()).toEqual([]);
    } finally {
      s.cleanup();
    }
  });

  it("--claim --dry-run：只念计划，一次写动作都不发", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187", "--dry-run"]),
        mkTmp: s.mkTmp,
        dryRun: true,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.labels()).toEqual([]);
      expect(f.calls.some((c) => c.includes("post-issue"))).toBe(false);
      expect(f.log.join("\n")).toContain("一条都没写");
    } finally {
      s.cleanup();
    }
  });

  it("--release：评论先于撤标签，撤后独立回读；参与人保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
      const drop = f.calls.findIndex((c) => c.includes("delete-issue-label"));
      expect(said).toBeGreaterThan(-1);
      expect(said).toBeLessThan(drop);
      // 撤完标签再问一次事实：回执不算结论。
      expect(f.calls.slice(drop + 1).some((c) => c.startsWith("issues get-issue"))).toBe(true);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.calls.some((c) => c.includes("delete-issue-label") && c.includes("参与人:"))).toBe(
        false,
      );
    } finally {
      s.cleanup();
    }
  });
});
