// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 7 段。
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { closeIssues } from "../../scripts/ship/ship-close.mjs";
import { commentHeader } from "../../scripts/ship/ship-ticket.mjs";
import { finishIssueWork, runIssueAction } from "../../scripts/ship/ship-claim.mjs";
import { runAppendIssueComment, runIssueComment } from "../../scripts/ship/ship-issue-new.mjs";
import {
  appendComment,
  normalizeImageAssetLinks,
  readCommentBodies,
  sameCommentBody,
  stripTrailingNewline,
} from "../../scripts/ship/ship-comment.mjs";
import { issueIo, scratch, slug, handle, opts } from "../helpers/ship-claim-fixtures";

const H = "#";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 7 段", () => {
  it("finishIssueWork：结束评论没落地 ⇒ 2 且标签保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`],
      postCommentFails: true,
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
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("closeIssues 验真关闭后带上 handle：补「开发结束」评论并撤自己的处理人标签，参与人保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        closeIssue: true,
        landed: {
          title: `fix(x): 一格 (${H}2187)`,
          sha: "abc1234",
          verified: true,
        },
        handle,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("closeIssues 验真关闭但处理人是别人：不代发结束评论、不动标签", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        closeIssue: true,
        landed: {
          title: `fix(x): 一格 (${H}2187)`,
          sha: "abc1234",
          verified: true,
        },
        handle,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()).toEqual([]);
      expect(f.labels()).toEqual(["处理人:someone-else"]);
    } finally {
      s.cleanup();
    }
  });

  describe("ship-comment：PR 落点的回读命令形状（那次改动）", () => {
    const PULL_PAGE = {
      status: 200,
      stdout: JSON.stringify({
        status: 200,
        data: [{ body: "读数：回执两条，逐字比对通过。" }],
      }),
      stderr: "",
      error: null,
    };
    const POST_OK = {
      /* status 是 cnb 的**进程退出码**（0 = 命令正常结束）；HTTP 201 在 stdout JSON 里
       *（那次改动 的现场读数：`status 201、data.id=…`）。 */
      status: 0,
      stdout: JSON.stringify({ status: 201, data: { id: "1" } }),
      stderr: "",
      error: null,
    };

    it("pull 侧回读命令的形状里没有 --sort（list-pull-comments 不支持它）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return PULL_PAGE;
      };
      const bodies = readCommentBodies({
        run,
        slug: "o/r",
        number: 3277,
        route: "pull",
      });
      expect(bodies).toEqual(["读数：回执两条，逐字比对通过。"]);
      const list = calls.find((a) => a.includes("list-pull-comments"));
      expect(list).toBeTruthy();
      expect(list?.includes("--sort")).toBe(false);
    });

    it("issue 侧回读照旧带 --sort -created（单子评论区支持它）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return PULL_PAGE;
      };
      readCommentBodies({ run, slug: "o/r", number: 2187, route: "issue" });
      const list = calls.find((a) => a.includes("list-issue-comments"));
      expect(list).toBeTruthy();
      const at = list?.indexOf("--sort") ?? -1;
      expect(at).toBeGreaterThan(-1);
      expect(list?.[at + 1]).toBe("-created");
    });

    it("PR 落点正向链：写成功 + 回读读到 ⇒ posted 且 bodies 含正文（不再念「没跑起来」）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return args.includes("post-pull-comment") ? POST_OK : PULL_PAGE;
      };
      const logs: Array<string> = [];
      const wrote = appendComment({
        run,
        log: (line) => {
          logs.push(line);
        },
        slug: "o/r",
        number: 3277,
        body: "读数：回执两条，逐字比对通过。",
        mkTmp: (_name, text) => {
          const f = path.join(mkdtempSync(path.join(os.tmpdir(), "ship-pull-comment-")), "c.md");
          fs.writeFileSync(f, text, "utf8");
          return f;
        },
        route: "pull",
      });
      expect(wrote.posted).toBe(true);
      expect(wrote.bodies).toEqual(["读数：回执两条，逐字比对通过。"]);
      // post 与回读都是 pulls 命名空间，且回读尾巴没有 --sort。
      expect(calls.some((a) => a.includes("post-pull-comment"))).toBe(true);
      const list = calls.find((a) => a.includes("list-pull-comments"));
      expect(list?.includes("--sort")).toBe(false);
      // 「写那一步没跑起来」那句话不再出现（那次改动 的症状本体）。
      expect(logs.join("\n")).not.toContain("没跑起来");
    });
  });

  describe("--comment：往单子上写一条读数（那次改动）", () => {
    const bodyText = "读数：回执两条，逐字比对通过。\n";

    function commentFixture(body = bodyText) {
      const dir = mkdtempSync(path.join(os.tmpdir(), "ship-comment-test-"));
      const bodyFile = path.join(dir, "comment.md");
      fs.writeFileSync(bodyFile, body, "utf8");
      return { dir, bodyFile };
    }

    function runComment(
      f: ReturnType<typeof issueIo>,
      s: ReturnType<typeof scratch>,
      argv: Array<string>,
    ) {
      return runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(argv),
        mkTmp: s.mkTmp,
        commentIssue: runIssueComment,
        dryRun: opts(argv).dryRun,
      });
    }

    it("写成并逐字回读 ⇒ 0：先 post 再 list，评论首行是本检出的署名", () => {
      const f = issueIo();
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
        expect(said).toBeGreaterThan(-1);
        /* 写完之后必须再问平台一次（回执不是结论）。 */
        expect(f.calls.slice(said + 1).some((c) => c.includes("list-issue-comments"))).toBe(true);
        expect(f.comments()[0]?.startsWith(`${commentHeader(handle)}\n\n`)).toBe(true);
        expect(f.comments()[0]).toContain("读数：回执两条");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("号属于 PR：单子路由 404 ⇒ 自动改走 pulls post-pull-comment，回读也走 PR 侧（那次改动）", () => {
      const f = issueIo({ commentOnPull: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "6348", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(true);
        const pullAt = f.calls.findIndex((c) => c.includes("post-pull-comment"));
        expect(pullAt).toBeGreaterThan(-1);
        /* 回读必须跟着实际路由切（PR 侧没有 `--sort`，见 那次改动）。 */
        const listAt = f.calls.findIndex((c) => c.includes("list-pull-comments"));
        expect(listAt).toBeGreaterThan(pullAt);
        expect(f.calls.slice(pullAt + 1).some((c) => c.includes("list-issue-comments"))).toBe(
          false,
        );
        expect(f.log.join("\n")).toContain("改试 PR 评论路由");
        expect(f.log.join("\n")).toContain("list-pull-comments");
        expect(f.comments()[0]).toContain("读数：回执两条");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("两条路由都 404 ⇒ 2，且失败读数带平台 errcode / errmsg（不再吞成「没跑起来」）", () => {
      const f = issueIo({ commentOnPull: true, pullPostFails: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "6348", "--body-file", bodyFile]);
        expect(code).toBe(CODE.NOT_RUN);
        expect(f.calls.filter((c) => c.includes("post-issue-comment")).length).toBe(1);
        expect(f.calls.filter((c) => c.includes("post-pull-comment")).length).toBe(1);
        const said = f.log.join("\n");
        expect(said).toContain("pull 路由");
        expect(said).toContain("errcode 404");
        expect(said).toContain("not found");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("平台收掉末尾换行（1818 ⇄ 1817 那一跑）⇒ 仍判 0：比对先归一", () => {
      const f = issueIo({ stripCommentTail: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        /* 回读里那条确实少了末尾换行 —— 判 0 是因为归一口径，不是因为平台原样存下。 */
        expect(f.comments()[0]?.endsWith("\n")).toBe(false);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("回读里没有逐字相同的那一条 ⇒ 1（不念「已评论」），且不重复投递", () => {
      const f = issueIo({ commentRewrite: (t) => `${t}（平台改过）` });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.RED);
        expect(f.calls.filter((c) => c.includes("post-issue-comment")).length).toBe(1);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("写动作失败 ⇒ 2；写成功但回读没跑起来 ⇒ 2（两件事话术分开）", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const failed = issueIo({ postCommentFails: true });
        expect(runComment(failed, s, ["--comment", "2187", "--body-file", bodyFile])).toBe(
          CODE.NOT_RUN,
        );
        const halfDone = issueIo({ commentListFails: true });
        expect(runComment(halfDone, s, ["--comment", "2187", "--body-file", bodyFile])).toBe(
          CODE.NOT_RUN,
        );
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("缺 --body-file / 空文件 ⇒ 2，且一条 cnb 都不发", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture("");
      try {
        for (const argv of [
          ["--comment", "2187"],
          ["--comment", "2187", "--body-file", bodyFile],
        ]) {
          const f = issueIo();
          expect(runComment(f, s, argv)).toBe(CODE.NOT_RUN);
          expect(f.calls).toEqual([]);
        }
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("与 --claim 同跑 / --body-file 单独出现 ⇒ 2，一次写动作都不发", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const both = issueIo();
        expect(
          runComment(both, s, ["--comment", "2187", "--claim", "2187", "--body-file", bodyFile]),
        ).toBe(CODE.NOT_RUN);
        expect(both.calls).toEqual([]);
        const orphan = issueIo();
        expect(runComment(orphan, s, ["--body-file", bodyFile])).toBe(CODE.NOT_RUN);
        expect(orphan.calls).toEqual([]);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("--dry-run：只念计划，一条都不写", () => {
      const f = issueIo();
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile, "--dry-run"]);
        expect(code).toBe(CODE.GREEN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("CI 那条链（runAppendIssueComment）改用同一份写+回读后，仍按 marker 认回读", () => {
      const f = issueIo();
      const s = scratch();
      try {
        const yes = runAppendIssueComment({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          number: 2187,
          body: "构建 cnb-x-1 读数。",
          marker: "cnb-x-1",
          mkTmp: s.mkTmp,
        });
        expect(yes).toBe(true);
        const no = runAppendIssueComment({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          number: 2187,
          body: "另一条读数。",
          marker: "cnb-y-2",
          mkTmp: s.mkTmp,
        });
        expect(no).toBe(false);
      } finally {
        s.cleanup();
      }
    });

    it("比对口径：只吃末尾那一个换行，正文里任何一处差异都不许被抹平", () => {
      expect(sameCommentBody("a\n\nb\n", "a\n\nb")).toBe(true);
      expect(sameCommentBody("a\n\nb\r\n", "a\n\nb")).toBe(true);
      expect(sameCommentBody("a\n\nb", "a\n\nc")).toBe(false);
      expect(sameCommentBody("a\n\nb\n\n", "a\n\nb")).toBe(false);
      expect(stripTrailingNewline("x\r\n")).toBe("x");
    });

    it("带图正文：平台把上传图片的相对链接改写成绝对地址后，逐字比对仍判同一条（那次改动）", () => {
      /* 平台改写的真实形状：正文里是相对形态，落库后每张图被加上域名前缀
       * （那次改动 那条截图回帖实测：四张图各差 39 字 = `https://cnb.cool/moon-read/comfy-app-t3`）。 */
      const rel = "/-/imgs/issues/3623/abc/screenshot.png";
      const abs = `https://cnb.cool/moon-read/comfy-app-t3${rel}`;
      expect(normalizeImageAssetLinks(`![](${abs})`)).toBe(`![](${rel})`);
      expect(sameCommentBody(`![](${rel})`, `![](${abs})`)).toBe(true);
      expect(sameCommentBody(`![](${abs})`, `![](${rel})`)).toBe(true);
      expect(sameCommentBody(`![](${abs})`, `![](${abs})`)).toBe(true);
      // 附件（/-/files/）与 HTML <img src> 形态同吃（那次改动 的现场：总结评论
      // 带四张 <img src='/-/imgs/...'> 相对链接，回读被平台绝对化）。
      expect(normalizeImageAssetLinks("https://cnb.cool/o/r/-/files/issues/1/k/a.zip")).toBe(
        "/-/files/issues/1/k/a.zip",
      );
      expect(
        sameCommentBody(
          "<img alt='s.png' src='/-/imgs/issues/1/k/s.png'>",
          "<img alt='s.png' src='https://cnb.cool/moon-read/comfy-app-t3/-/imgs/issues/1/k/s.png'>",
        ),
      ).toBe(true);
      // 归一只覆盖「指向 /-/imgs/ 资产的绝对地址」这一类：不同的图、不同的文字仍判不同。
      expect(sameCommentBody(`![](${rel})`, "![](/-/imgs/issues/3623/abc/other.png)")).toBe(false);
      expect(sameCommentBody(`![](${rel}) 前文`, `![](${abs}) 后文`)).toBe(false);
      // 非 /-/imgs/ 的绝对地址不归一 —— 别的 URL 差异照旧逐字，不放宽。
      expect(
        sameCommentBody("见 https://cnb.cool/x/y/-/pulls/1", "见 https://cnb.cool/x/z/-/pulls/1"),
      ).toBe(false);
    });
  });
});
