// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：--new-issue 建单与 parseArgs 形状。
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { parseArgs } from "../../scripts/ship/ship-args.mjs";
import { postAuthorLabel, readIssueBody } from "../../scripts/ship/ship-issue-new.mjs";
import { main } from "../../scripts/ship/ship.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("--new-issue：一步建单并回读", () => {
  function newIssueIo(opts: {
    created?: unknown;
    /** 按次序弹出的「补标签」应答（post / put 共用一条队；弹完后的默认应答 `{}`）。 */
    labelReplies?: Array<unknown>;
    labelsOk?: boolean;
    readback?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const labelQueue = [...(opts.labelReplies ?? [])];
    const ok = (stdout: string): FakeResult => ({
      status: 0,
      stdout,
      stderr: "",
      error: null,
    });
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      const key = args.join(" ");
      if (cmd === "cnb" && args[0] === "--version") {
        return ok("1.15.25");
      }
      if (cmd === "git" && key.includes("@{u}")) {
        return ok("");
      }
      if (cmd === "git" && key === "remote") {
        return ok("origin\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/origin/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok("master");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "create-issue") {
        return ok(JSON.stringify(opts.created ?? { data: { number: 2222 } }));
      }
      if (
        cmd === "cnb" &&
        args[0] === "issues" &&
        (args[1] === "post-issue-labels" || args[1] === "put-issue-labels")
      ) {
        const reply = labelQueue.shift();
        return ok(JSON.stringify(reply ?? {}));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        return ok(
          JSON.stringify(
            opts.readback ?? {
              data: {
                number: 2222,
                state: "open",
                title: "fix(ship): 一步建单",
                priority: "P1",
                labels: [{ name: "提单人:yuedu-win" }],
              },
            },
          ),
        );
      }
      return ok("");
    };
    return { run, calls, log };
  }

  function withBody(text: string) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ship-new-issue-"));
    const file = path.join(dir, "body.md");
    fs.writeFileSync(file, text, "utf8");
    return { dir, file };
  }

  it("正文开头补一行粗体署名，正文本身一字不改（旧的末尾署名不再追加）", () => {
    const tmp = withBody("## 症状\n\nCI 红了\n");
    try {
      const got = readIssueBody(tmp.dir, tmp.file, "yuedu-win");
      expect(got.ok).toBe(true);
      expect(got.text.startsWith("**[评论人：yuedu-win]**\n\n## 症状")).toBe(true);
      expect(got.text).toContain("CI 红了");
      expect(got.text).not.toContain("提单人:");
      expect(readIssueBody(tmp.dir, tmp.file, null).text.startsWith("**[评论人：未配]**")).toBe(
        true,
      );
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("正文文件里自己已写署名行 ⇒ 不再前插第二遍（那次改动 那两行的现场）", () => {
    const tmp = withBody("**[评论人：b-win]**\n\n## 症状\n\n正文\n");
    try {
      const got = readIssueBody(tmp.dir, tmp.file, "yuedu-win");
      expect(got.ok).toBe(true);
      expect(got.text.match(/\*\*\[评论人：/g) ?? []).toHaveLength(1);
      expect(got.text).toBe("**[评论人：b-win]**\n\n## 症状\n\n正文\n");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  const runMain = (
    f: ReturnType<typeof newIssueIo>,
    args: Array<string>,
    tmp: { dir: string },
    env: Record<string, string | undefined> = {
      COMFYAPP_DEV_HANDLE: "yuedu-win",
    },
    /* 「未配留痕」那一格要把 root 指到临时目录：本仓根上有 `.env`，短路回落到它
     * 就等于在开发机上永远测不到「没配」那一形。 */
    root?: string,
  ) =>
    main({
      args,
      run: f.run,
      env,
      log: (l: string) => f.log.push(l),
      resolveGitDir: () => tmp.dir,
      ...(root !== undefined && root !== "" ? { root } : {}),
    });

  it("建单 → 打 提单人: → get-issue 回读，三件原值念出来", async () => {
    const tmp = withBody("## 症状\n\nCI 红了\n");
    const f = newIssueIo({});
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--priority", "P1"],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("create-issue"))).toBe(true);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(true);
      expect(f.calls.some((c) => c.includes("get-issue"))).toBe(true);
      expect(text).toContain(`✓ ${H}2222 已回读`);
      expect(text).toContain("labels=[提单人:yuedu-win]");
      expect(text).toContain("pnpm ship --claim 2222");
      // 不跑主流程任何一段（建单独立于提交 / 合并）。
      expect(f.calls.some((c) => c.includes("status --porcelain"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("postAuthorLabel 状态机：非 404 不重试；404→重试一次；再 404→降级 put（那次改动）", () => {
    const notFound = { status: 404, errcode: 404, errmsg: "not found" };
    const log: Array<string> = [];
    const mk = (replies: Array<unknown>) => {
      const calls: Array<string> = [];
      const run = (_cmd: string, args: Array<string>): FakeResult => {
        calls.push(String(args[1] ?? ""));
        return {
          status: 0,
          stdout: JSON.stringify(replies.shift() ?? {}),
          stderr: "",
          error: null,
        };
      };
      return { run, calls };
    };
    const base = {
      slug: "o/r",
      number: 7,
      label: "提单人:t",
      delayMs: 0,
      log: (s: string) => log.push(s),
    };

    /* 首发就不是 404 ⇒ 一次调用，不重试也不降级。 */
    const clean = mk([{}]);
    postAuthorLabel({ ...base, run: clean.run });
    expect(clean.calls).toEqual(["post-issue-labels"]);

    /* 404 ⇒ 原端点重试一次，仍不含 put。 */
    const retry = mk([notFound, {}]);
    postAuthorLabel({ ...base, run: retry.run });
    expect(retry.calls).toEqual(["post-issue-labels", "post-issue-labels"]);

    /* 404 → 404 ⇒ 降级 put-issue-labels（那次改动 的手工出口）。 */
    const fallback = mk([notFound, notFound, {}]);
    postAuthorLabel({ ...base, run: fallback.run });
    expect(fallback.calls).toEqual(["post-issue-labels", "post-issue-labels", "put-issue-labels"]);

    /* 全程 404 ⇒ 试满三条命令即止，成没成交给回读（这里只念过程）。 */
    log.length = 0;
    const giveUp = mk([notFound, notFound, notFound]);
    postAuthorLabel({ ...base, run: giveUp.run });
    expect(giveUp.calls).toEqual(["post-issue-labels", "post-issue-labels", "put-issue-labels"]);
    expect(log.join("\n")).toContain("404");

    /* cnb 不在（cnbJson ⇒ null）不是 404 ⇒ 不触发重试，按「没跑起来」交回读判。 */
    const enoent = { calls: [] as Array<string> };
    postAuthorLabel({
      ...base,
      run: (_cmd: string, args: Array<string>) => {
        enoent.calls.push(String(args[1] ?? ""));
        return { status: null, stdout: "", stderr: "", error: "ENOENT" };
      },
    });
    expect(enoent.calls).toEqual(["post-issue-labels"]);
  });

  it("建单后补标签偶发 404 ⇒ 重试一次后落地，整单仍绿（那次改动）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      labelReplies: [{ status: 404, errcode: 404, errmsg: "not found" }],
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("post-issue-labels"))).toHaveLength(2);
      expect(f.calls.some((c) => c.includes("put-issue-labels"))).toBe(false);
      expect(text).toContain("404");
      expect(text).toContain("重试一次");
      expect(text).toContain(`✓ ${H}2222 已回读`);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("补标签重试仍 404 ⇒ 降级 put-issue-labels，回读在场照常绿（那次改动）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      labelReplies: [
        { status: 404, errcode: 404, errmsg: "not found" },
        { status: 404, errcode: 404, errmsg: "not found" },
      ],
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("post-issue-labels"))).toHaveLength(2);
      expect(f.calls.filter((c) => c.includes("put-issue-labels"))).toHaveLength(1);
      expect(text).toContain("降级改用 put-issue-labels");
      expect(text).toContain("labels=[提单人:yuedu-win]");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("负控制：回读里没有 提单人: 标签 ⇒ 2（回执不算结论）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "fix(ship): 一步建单",
          priority: "P1",
          labels: [],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).toContain("回读里没有 提单人:yuedu-win");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("回读标题与请求不一致 ⇒ 1（公开状态不是这一件事）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "别的标题",
          priority: "P1",
          labels: [{ name: "提单人:yuedu-win" }],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      expect(code).toBe(CODE.RED);
      expect(f.log.join("\n")).toContain("不一致");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("缺正文文件 / 词表外的优先级 ⇒ 2，且一条 create-issue 都不发", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const missing = newIssueIo({});
    try {
      const noBody = await runMain(missing, ["--new-issue", "fix(ship): 一步建单"], tmp);
      expect(noBody).toBe(CODE.NOT_RUN);
      expect(missing.calls.some((c) => c.includes("create-issue"))).toBe(false);

      const badPriority = newIssueIo({});
      const code = await runMain(
        badPriority,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--priority", "P9"],
        tmp,
      );
      expect(code).toBe(CODE.NOT_RUN);
      expect(badPriority.calls.some((c) => c.includes("create-issue"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("短名是取的 ⇒ 单子照样建、不因「回读没有标签」退 2（那次改动）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "fix(ship): 一步建单",
          priority: "P2",
          labels: [],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
        {},
        tmp.dir,
      );
      expect(code).toBe(CODE.GREEN);
      /* 取值链给的短名（`git config user.name` / 兜底 `cnb`）建单时**会**按标签
       * （名字非空就按，那次改动）：回读里没有它时念一条 ⚠ 读数并给出
       * `--claim` 补上的出口，但**不**退 2 —— 把它读成「你填了却没落上」是
       * 那次改动 拦的那个误判，旧实现那句「是取的 ⇒ 不带标签」与回读互相推翻。 */
      const text = f.log.join("\n");
      expect(text).toContain("没在回读里");
      expect(text).toContain("--claim 2222");
      expect(text).not.toContain("这次建单不带");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("--dry-run 只说要建什么，一条都不写", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({});
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--dry-run"],
        tmp,
      );
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).toContain("--dry-run");
      expect(f.calls.some((c) => c.includes("create-issue"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });
});

describe("parseArgs：--diagnose / --new-issue 两格的形状", () => {
  it("--diagnose 的构建号可选，给了就收下", () => {
    const auto = parseArgs(["--diagnose"]);
    expect(auto.diagnose).toBe(true);
    expect(auto.diagnoseSn).toBeNull();
    expect(parseArgs(["--diagnose", "cnb-x"]).diagnoseSn).toBe("cnb-x");
    expect(parseArgs(["--diagnose=cnb-y"]).diagnoseSn).toBe("cnb-y");
  });

  it("--new-issue 缺标题 ⇒ 记进 newIssueBad；正文与优先级各自成格", () => {
    const missing = parseArgs(["--new-issue"]);
    expect(missing.newIssue).toBeNull();
    expect(missing.newIssueBad).toEqual(["(缺标题)"]);
    const full = parseArgs([
      "--new-issue",
      "fix(ship): x",
      "--issue-body-file",
      "body.md",
      "--priority",
      "P1",
    ]);
    expect(full.newIssue).toBe("fix(ship): x");
    expect(full.issueBodyFile).toBe("body.md");
    expect(full.priority).toBe("P1");
    expect(full.newIssueBad).toEqual([]);
    expect(parseArgs(["--new-issue=fix: x"]).newIssue).toBe("fix: x");
    expect(parseArgs(["--priority=P0"]).priority).toBe("P0");
  });
});
