// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 4 段。
import os from "node:os";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { misclaimReleaseComment, runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 4 段", () => {
  it("--release：不在我名下且单子开着 ⇒ 红，一次写动作都不发", () => {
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
        opt: opts(["--release", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      expect(f.calls.some((c) => c.includes("post-issue"))).toBe(false);
      expect(f.labels()).toEqual(["处理人:someone-else"]);
    } finally {
      s.cleanup();
    }
  });

  it("--release：结束评论没落地 ⇒ 2 且标签保留（不出现无声释放）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`],
      postCommentFails: true,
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
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.calls.some((c) => c.includes("delete-issue-label"))).toBe(false);
      expect(f.log.join("\n")).toContain("保留");
    } finally {
      s.cleanup();
    }
  });

  it("--release --misclaim：评论用误领文案，处理人与参与人两枚都撤（那次改动）", () => {
    const f = issueIo({ labels: [`处理人:${handle}`, `参与人:${handle}`] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187", "--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("误领释放");
      expect(f.comments()[0]).not.toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).not.toContain(`参与人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("--release --misclaim：幂等 —— 误领释放在场就不再发评论，直接补撤标签", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
      comments: [misclaimReleaseComment(handle)],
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
        opt: opts(["--release", "2187", "--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(false);
      expect(f.labels()).not.toContain(`处理人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("--misclaim：单独出现 ⇒ 2（只跟 --release 同用，不当独立旗标）", () => {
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
        opt: opts(["--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).toContain("只跟 --release");
      expect(f.calls.some((c) => c.includes("issues"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });
});
