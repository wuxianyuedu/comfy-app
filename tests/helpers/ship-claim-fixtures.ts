/**
 * `tests/ship/ship-claim-*.test.ts` 的共享夹具（原 ship-claim describe 内 helper）。
 */
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../../scripts/ship/ship-args.mjs";
import type { FakeResult } from "./ship-fixtures";

export function issueIo(
  opts: {
    commentListFails?: boolean;
    /** 这个号属于 PR：单子评论路由回 404，评论落在 PR 评论区（那次改动）。 */
    commentOnPull?: boolean;
    /** 平台落下来的正文被别人改过（回读只剩「形似」，用于负控制）。 */
    commentRewrite?: (text: string) => string;
    comments?: Array<string>;
    getIssueFails?: boolean;
    labels?: Array<string>;
    listFails?: boolean;
    listRows?: Array<{ number: number; priority: string; title: string }>;
    pages?: Array<Array<{ number: number; priority: string; title: string }>>;
    postCommentFails?: boolean;
    /** PR 评论路由也 404（两处都不认这个号）。 */
    pullPostFails?: boolean;
    state?: string;
    /** 平台落评论时把末尾那个换行收掉（实测口径，那次改动 的 ⑤）。 */
    stripCommentTail?: boolean;
    writeExtraHandler?: string | null;
  } = {},
) {
  let state = opts.state ?? "open";
  let labels = [...(opts.labels ?? [])];
  const comments = [...(opts.comments ?? [])];
  const calls: Array<string> = [];
  const log: Array<string> = [];
  const json = (data: unknown) =>
    JSON.stringify({ status: 200, contentType: "application/json", data });
  const arg = (args: Array<string>, name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? "" : String(args[i + 1] ?? "");
  };
  const run = (_cmd: string, args: Array<string>): FakeResult => {
    calls.push(args.join(" "));
    if (args[0] === "issues" && args[1] === "update-issue") {
      state = "closed";
      return {
        status: 0,
        stdout: json({ number: 2187, state }),
        stderr: "",
        error: null,
      };
    }
    if (args[0] === "issues" && args[1] === "get-issue") {
      if (opts.getIssueFails === true) {
        return { status: 0, stdout: "boom", stderr: "", error: null };
      }
      return {
        status: 0,
        stdout: json({
          number: "2187",
          state,
          title: "领一张单试试",
          priority: "P1",
          labels: labels.map((name) => ({ name })),
        }),
        stderr: "",
        error: null,
      };
    }
    if (args[0] === "issues" && args[1] === "post-issue-labels") {
      const name = arg(args, "--labels");
      if (name) {
        labels.push(name);
      }
      // 竞态夹具：另一个会话在我之后也把它的处理人标签打了上来。
      if (opts.writeExtraHandler !== undefined && opts.writeExtraHandler !== "") {
        labels.push(`处理人:${opts.writeExtraHandler}`);
      }
      return { status: 0, stdout: json({}), stderr: "", error: null };
    }
    if (args[0] === "issues" && args[1] === "delete-issue-label") {
      const name = arg(args, "--name");
      labels = labels.filter((x) => x !== name);
      return { status: 0, stdout: json({}), stderr: "", error: null };
    }
    if (args[0] === "issues" && args[1] === "post-issue-comment") {
      if (opts.postCommentFails === true) {
        return { status: 0, stdout: "boom", stderr: "", error: null };
      }
      /* 号在 PR 命名空间时，平台回 404 信封而进程仍退 0（那次改动 的现场形态）。 */
      if (opts.commentOnPull === true) {
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 404,
            data: { errcode: 404, errmsg: "not found" },
          }),
          stderr: "",
          error: null,
        };
      }
      const text = fs.readFileSync(arg(args, "--body-file"), "utf8");
      const stored = opts.stripCommentTail === true ? text.replace(/\r?\n$/, "") : text;
      comments.unshift(opts.commentRewrite ? opts.commentRewrite(stored) : stored);
      return { status: 0, stdout: json({}), stderr: "", error: null };
    }
    if (args[0] === "pulls" && args[1] === "post-pull-comment") {
      if (opts.pullPostFails === true) {
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 404,
            data: { errcode: 404, errmsg: "not found" },
          }),
          stderr: "",
          error: null,
        };
      }
      const text = fs.readFileSync(arg(args, "--body-file"), "utf8");
      const stored = opts.stripCommentTail === true ? text.replace(/\r?\n$/, "") : text;
      comments.unshift(opts.commentRewrite ? opts.commentRewrite(stored) : stored);
      return { status: 0, stdout: json({}), stderr: "", error: null };
    }
    if (args[0] === "pulls" && args[1] === "list-pull-comments") {
      /* PR 侧没有 `--sort`（那次改动）；顺序由夹具的「新到旧」保证。 */
      if (opts.commentListFails === true) {
        return { status: 0, stdout: "boom", stderr: "", error: null };
      }
      return {
        status: 0,
        stdout: json(comments.map((body) => ({ body }))),
        stderr: "",
        error: null,
      };
    }
    if (args[0] === "issues" && args[1] === "list-issue-comments") {
      if (opts.commentListFails === true) {
        return { status: 0, stdout: "boom", stderr: "", error: null };
      }
      return {
        status: 0,
        stdout: json(comments.map((body) => ({ body }))),
        stderr: "",
        error: null,
      };
    }
    if (args[0] === "issues" && args[1] === "list-issues") {
      if (opts.listFails === true) {
        return { status: 0, stdout: "boom", stderr: "", error: null };
      }
      const page = Number(arg(args, "--page") || "1");
      const rows = opts.pages ? (opts.pages[page - 1] ?? []) : (opts.listRows ?? []);
      return {
        status: 0,
        stdout: json(rows),
        stderr: "",
        error: null,
      };
    }
    return { status: 0, stdout: "", stderr: "", error: null };
  };
  return {
    run,
    calls,
    log,
    labels: () => labels,
    comments: () => comments,
  };
}

/** 评论正文要落盘（`--body-file` 那条路），用完清掉。 */
export function scratch() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ship-claim-test-"));
  let n = 0;
  return {
    mkTmp: (_name: string, text: string) => {
      const p = path.join(dir, `f-${n++}.tmp`);
      fs.writeFileSync(p, text, "utf8");
      return p;
    },
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const slug = "moon-read/comfy-app-t3";
export const handle = "yuedu-win";
export const opts = (argv: Array<string>) => parseArgs(argv);
