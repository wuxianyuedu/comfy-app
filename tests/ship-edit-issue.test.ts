/**
 * `--edit-issue` 的写 + 独立回读（ISSUE #5165 / #6759）：正文只从文件进、写后逐字回读，
 * 平台吃掉末尾换行不许被读成「没改上」；回读取不到不许念「已改」。
 *
 * #6759 起三枚字段（正文 / 标题 / 优先级）一条口径：**写你给了的那几个，回读你写了的那几个**
 * —— 没给的那一枚既不许进 `update-issue` 的参数，也不许参与回读判定。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { parseArgs } from "../scripts/ship/ship-args.mjs";
import { classifyEditReadback, runEditIssue } from "../scripts/ship/ship-issue-edit.mjs";

const tmpDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function mkCtx(bodyText = "## 症状\n\n正文里有中文和换行。\n") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-edit-issue-"));
  tmpDirs.push(dir);
  const bodyFile = path.join(dir, "body.md");
  fs.writeFileSync(bodyFile, bodyText, "utf8");
  const calls: Array<Array<string>> = [];
  let sentBody = "";
  let sentTitle = "";
  let backBody: string | null = null;
  let backTitle: string | null = null;
  let backPriority = "P1";
  let writeOk = true;
  let readOk = true;
  const mkTmp = (name: string, text: string) => {
    const file = path.join(dir, `${name}.md`);
    fs.writeFileSync(file, text, "utf8");
    return file;
  };
  const run = (_cmd: string, args: Array<string>) => {
    calls.push(args);
    if (args[1] === "update-issue") {
      const at = args.indexOf("--body-file");
      if (at !== -1) {
        sentBody = fs.readFileSync(String(args[at + 1]), "utf8");
      }
      const atTitle = args.indexOf("--title");
      if (atTitle !== -1) {
        sentTitle = String(args[atTitle + 1]);
      }
      if (!writeOk) {
        return { status: 0, stdout: "not json", stderr: "", error: null };
      }
      return {
        status: 0,
        stdout: JSON.stringify({ status: 200, data: {} }),
        stderr: "",
        error: null,
      };
    }
    if (args[1] === "get-issue") {
      if (!readOk) {
        return { status: 0, stdout: "no json", stderr: "", error: null };
      }
      return {
        status: 0,
        stdout: JSON.stringify({
          status: 200,
          data: {
            number: 5165,
            state: "open",
            /* 平台原样回读我们发过去的标题；用例要造「回读不一样」时显式覆盖。 */
            title: backTitle ?? sentTitle,
            priority: backPriority,
            /* 平台吃掉末尾换行（#2719 的 ⑤）。 */
            body: backBody ?? sentBody.replace(/\r?\n$/, ""),
            labels: [],
          },
        }),
        stderr: "",
        error: null,
      };
    }
    return { status: 0, stdout: "{}", stderr: "", error: null };
  };
  const lines: Array<string> = [];
  const ctx = {
    run,
    log: (s: string) => lines.push(s),
    slug: "org/repo",
    number: 5165,
    root: dir,
    handle: "d-win",
    mkTmp,
    opt: { issueBodyFile: bodyFile } as Record<string, unknown>,
  };
  return {
    ctx,
    calls,
    lines,
    bodyFile,
    control: {
      setBackBody: (v: string | null) => (backBody = v),
      setBackTitle: (v: string) => (backTitle = v),
      setBackPriority: (v: string) => (backPriority = v),
      setWriteOk: (v: boolean) => (writeOk = v),
      setReadOk: (v: boolean) => (readOk = v),
      sentBody: () => sentBody,
    },
  };
}

describe("classifyEditReadback（ISSUE #5165）", () => {
  it("平台吃掉末尾换行仍算同一份正文", () => {
    expect(
      classifyEditReadback({
        body: "a\nb\n",
        priority: null,
        back: { body: "a\nb", title: "t", priority: "" },
      }),
    ).toBe("green");
  });
  it("正文不同或优先级不同落红", () => {
    expect(
      classifyEditReadback({
        body: "a\nb\n",
        priority: null,
        back: { body: "a\nc\n", title: "t", priority: "" },
      }),
    ).toBe("red");
    expect(
      classifyEditReadback({
        body: "a\n",
        priority: "P1",
        back: { body: "a", title: "t", priority: "P2" },
      }),
    ).toBe("red");
  });
  it("回读取不到落「没结论」而不是「没改上」", () => {
    expect(classifyEditReadback({ body: "a", priority: null, back: null })).toBe("no-run");
  });
});

describe("classifyEditReadback 的标题（ISSUE #6759）", () => {
  it("标题不同落红", () => {
    expect(
      classifyEditReadback({
        title: "新标题",
        back: { body: "", title: "旧标题", priority: "" },
      }),
    ).toBe("red");
  });
  it("标题两侧空白不算差异（平台会 trim）", () => {
    expect(
      classifyEditReadback({
        title: " 新标题 ",
        back: { body: "", title: "新标题", priority: "" },
      }),
    ).toBe("green");
  });
  it("没给标题就不拿标题去比 —— 回读里标题是什么都不影响结论", () => {
    expect(
      classifyEditReadback({
        body: "a\n",
        back: { body: "a", title: "别人改成了这个", priority: "" },
      }),
    ).toBe("green");
  });
  it("三枚字段一个都没给 ⇒ 没结论（不冒充绿）", () => {
    expect(classifyEditReadback({ back: { body: "", title: "", priority: "" } })).toBe("no-run");
  });
});

describe("--edit-issue 的写与回读", () => {
  it("正文只从文件进，写后 get-issue 逐字回读，退 0", () => {
    const { ctx, lines, calls, control } = mkCtx();
    expect(runEditIssue(ctx)).toBe(0);
    expect(calls[0]).toContain("update-issue");
    expect(calls[0]).toContain("5165");
    expect(calls[0]).toContain("--body-file");
    expect(calls[0]).not.toContain("--title");
    expect(calls[1]).toContain("get-issue");
    expect(control.sentBody()).toContain("## 症状");
    expect(lines.join("\n")).toContain("已回读（get-issue，逐字相同）");
    expect(lines.join("\n")).toContain("正文");
  });

  it("给了 --priority 就一并写并回读", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = { ...ctx.opt, priority: "P1" };
    expect(runEditIssue(ctx)).toBe(0);
    expect(calls[0]).toContain("P1");
    expect(lines.join("\n")).toContain("优先级=P1");
  });

  it("给了 --issue-title 就与正文同一次写下去，并逐字回读", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = { ...ctx.opt, issueTitle: "改好的标题" };
    expect(runEditIssue(ctx)).toBe(0);
    expect(calls[0]).toContain("--title");
    expect(calls[0]).toContain("改好的标题");
    expect(lines.join("\n")).toContain("标题「改好的标题」");
  });

  it("只给 --issue-title 也能单独改标题，不带 --body-file", () => {
    const { ctx, calls } = mkCtx();
    ctx.opt = { issueTitle: "只改标题" };
    expect(runEditIssue(ctx)).toBe(0);
    expect(calls[0]).toContain("--title");
    expect(calls[0]).not.toContain("--body-file");
  });

  it("回读的标题与发出去的不同退 1，并且不念成功", () => {
    const { ctx, lines, control } = mkCtx();
    ctx.opt = { issueTitle: "新标题" };
    control.setBackTitle("还是旧标题");
    expect(runEditIssue(ctx)).toBe(1);
    expect(lines.join("\n")).toContain("标题 请求「新标题」");
    expect(lines.join("\n")).not.toContain("已回读");
  });

  it("--issue-title 是空的当场停 2，不把标题清空", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = { ...ctx.opt, issueTitle: "" };
    expect(runEditIssue(ctx)).toBe(2);
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("空标题是破坏");
  });

  it("标题里带换行当场停 2，不写", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = { ...ctx.opt, issueTitle: "第一行\n第二行" };
    expect(runEditIssue(ctx)).toBe(2);
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("带了换行");
  });

  it("--dry-run 念出将写的标题且一条都不写", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = { ...ctx.opt, issueTitle: "预览用标题" };
    expect(runEditIssue({ ...ctx, dryRun: true })).toBe(0);
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("预览用标题");
    expect(lines.join("\n")).toContain("一条都没写");
  });

  it("写那一步没跑起来退 2，不念「已改」", () => {
    const { ctx, lines, control } = mkCtx();
    control.setWriteOk(false);
    expect(runEditIssue(ctx)).toBe(2);
    expect(lines.join("\n")).not.toContain("已回读");
  });

  it("回读正文与发出的不同退 1", () => {
    const { ctx, lines, control } = mkCtx();
    control.setBackBody("单子被别人同时改了");
    expect(runEditIssue(ctx)).toBe(1);
    expect(lines.join("\n")).toContain("不是同一份");
  });

  it("回读取不到退 2，不冒充成功也不冒充红", () => {
    const { ctx, lines, control } = mkCtx();
    control.setReadOk(false);
    expect(runEditIssue(ctx)).toBe(2);
    expect(lines.join("\n")).toContain("回读没跑起来");
  });

  it("三枚字段一个都不给就当场停 2，不投空写", () => {
    const { ctx, lines, calls } = mkCtx();
    ctx.opt = {};
    expect(runEditIssue(ctx)).toBe(2);
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("--issue-body-file");
    expect(lines.join("\n")).toContain("--issue-title");
  });
});

describe("--edit-issue 的命令行形状", () => {
  it("空格与等号两种写法都能解析", () => {
    expect(parseArgs(["--edit-issue", "5165"]).editIssue).toBe(5165);
    expect(parseArgs(["--edit-issue=5165"]).editIssue).toBe(5165);
  });
  it("不像号 / 重复给号不当作没要这个动作", () => {
    expect(parseArgs(["--edit-issue", "abc"]).editIssueBad).toHaveLength(1);
    expect(parseArgs(["--edit-issue", "5165", "--edit-issue", "5166"]).editIssueBad).toHaveLength(
      1,
    );
  });
  it("--issue-title 的空格与等号两种写法都能解析", () => {
    expect(parseArgs(["--edit-issue", "5165", "--issue-title", "新标题"]).issueTitle).toBe(
      "新标题",
    );
    expect(parseArgs(["--edit-issue=5165", "--issue-title=新标题"]).issueTitle).toBe("新标题");
  });
  it("没给 --issue-title 时是 null（区分「没给」与「给了空串」）", () => {
    expect(parseArgs(["--edit-issue", "5165"]).issueTitle).toBeNull();
    expect(parseArgs(["--edit-issue", "5165", "--issue-title", ""]).issueTitle).toBe("");
  });
});
