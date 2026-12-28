// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 6 段。
import os from "node:os";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { finishIssueWork, runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

const H = "#";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 6 段", () => {
  it("cnb 不在 / slug 取不到 ⇒ 2（没有执行者，不去猜单子状态）", () => {
    for (const ctx of [
      { cnbOk: false, slug },
      { cnbOk: true, slug: null },
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          cnbOk: ctx.cnbOk,
          slug: ctx.slug,
          handle,
          root: os.tmpdir(),
          opt: opts(["--claim", "2187"]),
          mkTmp: s.mkTmp,
        });
        expect(code).toBe(CODE.NOT_RUN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });

  it("finishIssueWork：处理人是我 ⇒ 结束评论 + 撤处理人（参与人保留）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        number: 2187,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.calls.findIndex((c) => c.includes("post-issue-comment"))).toBeLessThan(
        f.calls.findIndex((c) => c.includes("delete-issue-label")),
      );
    } finally {
      s.cleanup();
    }
  });

  it("finishIssueWork：处理人是别人 / 不在场 ⇒ 不代发、不动标签（退 0）", () => {
    for (const labels of [["处理人:someone-else"], []]) {
      const f = issueIo({ labels });
      const s = scratch();
      try {
        const code = finishIssueWork({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          handle,
          number: 2187,
          mkTmp: s.mkTmp,
        });
        expect(code).toBe(CODE.GREEN);
        expect(
          f.calls.some((c) => c.includes("post-issue-comment") || c.includes("delete-issue-label")),
        ).toBe(false);
      } finally {
        s.cleanup();
      }
    }
  });

  it("finishIssueWork：取的名字撞上别人的处理人 ⇒ 话术把『我是谁是怎么来的』说出来（那次改动）", () => {
    /* 「不代发」背后是两件事：处理人真是别人，与这份检出的「我是谁」落到了**取的**名字上
     * （链接 worktree 不带 .env ⇒ 跌到 git user.name）。后者要修留痕通道，话术必须分开。 */
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        handleExplicit: false,
        number: 2833,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).toContain("取的");
      expect(f.log.join("\n")).toContain(`ISSUE ${H}2833`);
      expect(
        f.calls.some((c) => c.includes("post-issue-comment") || c.includes("delete-issue-label")),
      ).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("finishIssueWork：显式的名字撞上别人的处理人 ⇒ 不打 worktree 提示（那真是别人在收尾）", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        handleExplicit: true,
        number: 2833,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).not.toContain(`ISSUE ${H}2833`);
    } finally {
      s.cleanup();
    }
  });
});
