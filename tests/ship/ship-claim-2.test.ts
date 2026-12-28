// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 2 段。
import os from "node:os";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { commentHeader } from "../../scripts/ship/ship-ticket.mjs";
import { runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 2 段", () => {
  it("--claim：先打标签、再评论，两件都独立回读", () => {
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
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const put = f.calls.findIndex((c) => c.includes("post-issue-labels"));
      const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
      expect(put).toBeGreaterThan(-1);
      // 标签先落地（别人刷新时立刻看得见），评论晚一步。
      expect(put).toBeLessThan(said);
      // 两处写动作之后各问了一次平台（不是拿回执当结论）。
      expect(f.calls.slice(put + 1).some((c) => c.startsWith("issues get-issue"))).toBe(true);
      expect(f.calls.slice(said + 1).some((c) => c.startsWith("issues list-issue-comments"))).toBe(
        true,
      );
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.comments()[0]).toContain("已接单");
      expect(f.comments()[0]?.startsWith(`${commentHeader(handle)}\n\n`)).toBe(true);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：别人已领取 ⇒ 红，且一次写动作都不发", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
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
      expect(code).toBe(CODE.RED);
      expect(
        f.calls.some(
          (c) =>
            c.includes("post-issue-labels") ||
            c.includes("post-issue-comment") ||
            c.includes("delete-issue-label"),
        ),
      ).toBe(false);
      expect(f.log.join("\n")).toContain("仍然可以在单子上评论");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：单子已关闭 ⇒ 红（不是「已经领好了」）", () => {
    const f = issueIo({ state: "closed" });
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
      expect(code).toBe(CODE.RED);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：未配留痕 ⇒ 2，且一次 cnb 都不碰（连读都不读）", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle: null,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.calls).toEqual([]);
      // 空短名只可能来自装配层显式传空 ⇒ 话术点的是取值链，而不是「去配那个键」。
      expect(f.log.join("\n")).toContain("dev-handle.mjs");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：写后回读里冒出第二个处理人 ⇒ 红（标签不是锁，冲突要人裁定）", () => {
    const f = issueIo({ writeExtraHandler: "someone-else" });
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
      expect(code).toBe(CODE.RED);
      expect(f.log.join("\n")).toContain("冲突");
      // 冲突之后不再往下写评论 —— 先把这个事实交给人才说「正在开发中」。
      expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });
});
