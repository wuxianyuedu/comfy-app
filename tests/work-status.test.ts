/**
 * `pnpm work:status` —— 开发状态的一张屏只读总览。
 *
 * 这里钉的是**三态纪律**（没读到 ≠ 没有条目）、CI 读数只念平台原值、分支落地沿用
 * `branchLandingRows` 的三态（窗口没取满 ⇒「没取到」不是「没合并」），以及它
 * 恒退 0（未知旗标才退 2）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  branchesCell,
  buildOverview,
  ciRedCell,
  claimsCell,
  commitStatusOf,
  highPriorityCell,
  issueRows,
  openIssues,
  openPullRows,
  parseSlug,
  pullsCell,
} from "../scripts/work-status/work-status-core.mjs";
import type { Cell } from "../scripts/work-status/work-status-core.mjs";
import { main, renderHuman } from "../scripts/work-status/work-status.mjs";

type Exec = { error: null; status: number; stderr: string; stdout: string };

/**
 * 一个假执行者：按子命令回固定 JSON（`routes` 的键是 `cmd args[0] args[1]`）。
 *
 * @param {Record<string, unknown>} routes
 */
function fakeRun(routes: Record<string, unknown>) {
  /** @type {Array<Array<string>>} */
  const calls: Array<Array<string>> = [];
  /** @param {string} cmd @param {Array<string>} args @returns {Exec} */
  const run = (cmd: string, args: Array<string>): Exec => {
    calls.push([cmd, ...args]);
    /* 键按「前缀命中」认：`git for-each-ref` 这类第二个参数是格式串（每次不同），
     * 所以先试最长键，退一格再试。 */
    const key = [`${cmd} ${args[0]} ${args[1]}`, `${cmd} ${args[0]}`].find((k) => k in routes);
    if (!key) {
      return { error: null, status: 0, stderr: "", stdout: "" };
    }
    const v = routes[key];
    return {
      error: null,
      status: 0,
      stderr: "",
      stdout: typeof v === "string" ? v : JSON.stringify(v),
    };
  };
  return { run, calls };
}

const SLUG = "org/repo";

describe("parseSlug", () => {
  it("https / ssh / 尾斜杠 / .git 都解析出 组织/仓库，认不出给 null", () => {
    expect(parseSlug("https://cnb.cool/org/repo")).toBe("org/repo");
    expect(parseSlug("https://cnb.cool/org/repo.git")).toBe("org/repo");
    expect(parseSlug("git@cnb.cool:org/repo.git")).toBe("org/repo");
    expect(parseSlug("not-a-url")).toBeNull();
  });
});

describe("issueRows", () => {
  it("取号 / 优先级 / 标题，非正号丢弃；形状认不出回 null（不是空数组）", () => {
    const rows = issueRows({
      data: [
        { number: "10", priority: "P1", title: "  a   b  ", labels: [{ name: "处理人:me" }] },
        { number: 0, priority: "P2", title: "坏行" },
      ],
    });
    expect(rows).toEqual([{ number: 10, priority: "P1", title: "a b", labels: ["处理人:me"] }]);
    expect(issueRows({ data: { errcode: 400 } })).toBeNull();
    expect(issueRows(null)).toBeNull();
  });
});

describe("commitStatusOf", () => {
  it("只念平台原值：顶层 state + 逐格 state / context；形状不对回 null", () => {
    expect(
      commitStatusOf({
        data: {
          state: "failure",
          statuses: [{ state: "error", context: "cnb/pull_request/pipeline-1(质量门禁)" }],
        },
      }),
    ).toEqual({
      state: "failure",
      statuses: [{ state: "error", context: "cnb/pull_request/pipeline-1(质量门禁)" }],
    });
    expect(commitStatusOf({ data: [] })).toBeNull();
    expect(commitStatusOf({ data: { errcode: 400 } })?.state).toBe("");
  });
});

describe("openPullRows", () => {
  it("剥掉 head.ref 的 refs/heads/ 前缀；形状认不出回 null", () => {
    const rows = openPullRows({
      data: [
        {
          number: "42",
          title: "t",
          mergeable_state: "conflict",
          head: { ref: "refs/heads/fix/x" },
        },
      ],
    });
    expect(rows).toEqual([{ number: 42, branch: "fix/x", mergeable: "conflict", title: "t" }]);
    expect(openPullRows({ data: { errcode: 400 } })).toBeNull();
  });
});

describe("openIssues：取不到不折成「0 条」，翻不满要说明", () => {
  it("取到就逐条带 labels；cnb 没答 ⇒ unreadable 且带原因", () => {
    const ok = fakeRun({
      "cnb issues list-issues": {
        data: [{ number: "7", priority: "P2", title: "一张", labels: [{ name: "提单人:me" }] }],
      },
    });
    const got = openIssues({ run: ok.run, slug: SLUG });
    expect(got.state).toBe("ok");
    expect(got.items).toHaveLength(1);
    expect(ok.calls[0]).toContain("--state");

    const bad = fakeRun({});
    const lost = openIssues({ run: bad.run, slug: SLUG });
    expect(lost.state).toBe("unreadable");
    expect(lost.items).toEqual([]);
    expect(lost.reason).toBeTruthy();
  });

  it("没有 slug ⇒ unreadable（不猜一个仓库名去读别人的单）", () => {
    const { run } = fakeRun({});
    expect(openIssues({ run, slug: null }).state).toBe("unreadable");
  });

  it("页页满且平台不给 has-more 键 ⇒ 翻到页界，如实说「只取了 N 页」", () => {
    const page = {
      data: Array.from({ length: 100 }, (_, i) => ({ number: i + 1, priority: "P2", title: "x" })),
    };
    const { run } = fakeRun({ "cnb issues list-issues": page });
    const got = openIssues({ run, slug: SLUG, maxPages: 2 });
    expect(got.state).toBe("ok");
    expect(got.items).toHaveLength(200);
    expect(got.note).toContain("只取了 2 页");
  });
});

describe("claimsCell / highPriorityCell / ciRedCell：按标签与优先级分组，不发明判据", () => {
  const ISSUES: Cell = {
    state: "ok",
    items: [
      { number: 5, priority: "P2", title: "P2 不算高优", labels: ["处理人:me", "提单人:me"] },
      { number: 3, priority: "P1", title: "b", labels: ["参与人:me"] },
      { number: 9, priority: "P0", title: "a", labels: ["提单人:ci-daily"] },
      { number: 8, priority: "P1", title: "c", labels: ["提单人:ci-pr"] },
    ],
  };

  it("领取中只认 `处理人:`（`参与人:` 是历史集合、不是当前状态）", () => {
    const got = claimsCell({ issues: ISSUES, handle: "me" });
    expect(got.items.map((r) => r.number)).toEqual([5]);
    expect(claimsCell({ issues: ISSUES, handle: "" }).state).toBe("unreadable");
  });

  it("高优单按优先级再按号倒序", () => {
    const got = highPriorityCell({ issues: ISSUES });
    expect(got.items.map((r) => r.number)).toEqual([9, 8, 3]);
  });

  it("CI 红单认 `提单人:ci-*` 这两枚机器署名的标签", () => {
    const got = ciRedCell({ issues: ISSUES });
    expect(got.items.map((r) => r.number)).toEqual([9, 8]);
  });

  it("limit 截断发生在筛选之后：领取单排在 limit 之外仍要列出来", () => {
    /* 开放工单前 2 条与「我」无关，领取中的那一条排在第 3 —— 先截断再筛会把它丢掉。 */
    const busy: Cell = {
      state: "ok",
      items: [
        { number: 101, priority: "P2", title: "别人的单 1", labels: ["处理人:other"] },
        { number: 102, priority: "P2", title: "别人的单 2", labels: ["参与人:me"] },
        { number: 103, priority: "P2", title: "我领取中的", labels: ["处理人:me"] },
      ],
    };
    const got = claimsCell({ issues: busy, handle: "me", limit: 1 });
    expect(got.items.map((r) => r.number)).toEqual([103]);
    /* 0 = 不限 */
    expect(claimsCell({ issues: busy, handle: "me", limit: 0 }).items).toHaveLength(1);
  });

  it("高优与 CI 红单在 --limit 1 下只列 1 条（先筛选再截断）", () => {
    const many: Cell = {
      state: "ok",
      items: [
        { number: 1, priority: "P2", title: "a", labels: ["提单人:other"] },
        { number: 2, priority: "P1", title: "b", labels: ["提单人:ci-daily"] },
        { number: 3, priority: "P0", title: "c", labels: ["提单人:ci-pr"] },
        { number: 4, priority: "P1", title: "d", labels: [] },
      ],
    };
    expect(highPriorityCell({ issues: many, limit: 1 }).items.map((r) => r.number)).toEqual([3]);
    expect(ciRedCell({ issues: many, limit: 1 }).items.map((r) => r.number)).toEqual([2]);
    expect(highPriorityCell({ issues: many, limit: 0 }).items).toHaveLength(3);
    expect(ciRedCell({ issues: many, limit: 0 }).items).toHaveLength(2);
  });

  it("上游状态是 unreadable 时三格原样透传（不各自折成 ok）", () => {
    const lost: Cell = { state: "unreadable", items: [], reason: "x" };
    expect(claimsCell({ issues: lost, handle: "me" }).state).toBe("unreadable");
    expect(highPriorityCell({ issues: lost }).state).toBe("unreadable");
    expect(ciRedCell({ issues: lost }).state).toBe("unreadable");
  });
});

describe("pullsCell：CI 读数取不到时留 null，不冒充绿", () => {
  it("开放 PR 逐条带 CI 原值；statuses 那一步没答 ⇒ ci=null", () => {
    const { run, calls } = fakeRun({
      "cnb pulls list-pulls": {
        data: [
          { number: 42, title: "t", mergeable_state: "mergeable", head: { ref: "refs/heads/f" } },
          { number: 43, title: "u", mergeable_state: "conflict", head: { ref: "refs/heads/g" } },
        ],
      },
      "cnb pulls list-pull-commit-statuses": { data: { state: "success", statuses: [{}] } },
    });
    const got = pullsCell({ run, slug: SLUG, limit: 20 });
    expect(got.state).toBe("ok");
    expect(got.items[0]?.ci).toBe("success");
    expect(got.items[1]?.mergeable).toBe("conflict");
    expect(calls.some((c) => c.includes("list-pull-commit-statuses"))).toBe(true);

    const noStatus = fakeRun({
      "cnb pulls list-pulls": {
        data: [{ number: 42, title: "t", mergeable_state: "mergeable", head: { ref: "f" } }],
      },
    });
    expect(pullsCell({ run: noStatus.run, slug: SLUG, limit: 20 }).items[0]?.ci).toBeNull();
  });

  it("清单没答 ⇒ unreadable", () => {
    const { run } = fakeRun({});
    expect(pullsCell({ run, slug: SLUG, limit: 20 }).state).toBe("unreadable");
  });
});

describe("branchesCell：落地判定沿用 branchLandingRows 的三态", () => {
  const gitRefs = (branches: Array<string>) =>
    [branches.map((b) => `${b}\tdeadbeef`).join("\n")].join("");

  it("窗口取满没命中 ⇒ not-merged；窗口没取满 ⇒ no-pull-in-window（不冒充「没合并」）", () => {
    /** @param {number} pageSize 页面记录数 */
    const make = (pageSize: number) =>
      fakeRun({
        "git for-each-ref": gitRefs(["master", "feat/x"]),
        "git rev-parse": { stdout: "feat/x\n" },
        "git ls-remote": { stdout: "abc\trefs/heads/feat/x\n" },
        "git symbolic-ref": { stdout: "origin/master\n" },
        "cnb pulls list-pulls": {
          data: Array.from({ length: pageSize }, (_, i) => ({
            number: i + 1,
            state: "closed",
            is_merged: false,
            head: { ref: `refs/heads/other-${i}` },
          })),
        },
      });

    /* 满页（100 条）且平台不给 has-more 键 ⇒ 翻到页界还没到顶 = 窗口没取满。 */
    const full = make(100);
    const gotFull = branchesCell({ run: full.run, slug: SLUG, limit: 20, maxPages: 1 });
    expect(gotFull.state).toBe("ok");
    expect(gotFull.items[0]?.verdict).toBe("no-pull-in-window");

    const complete = make(0);
    const gotComplete = branchesCell({ run: complete.run, slug: SLUG, limit: 20, maxPages: 1 });
    expect(gotComplete.state).toBe("ok");
    expect(gotComplete.items[0]?.verdict).toBe("not-merged");
  });

  it("本地读不到分支清单 ⇒ unreadable（不是「没有分支」）", () => {
    const { run } = fakeRun({});
    expect(branchesCell({ run, slug: SLUG, limit: 20 }).state).toBe("unreadable");
  });
});

describe("buildOverview / renderHuman：一格没读到要念出来", () => {
  const okRun = () =>
    fakeRun({
      "git remote get-url": { stdout: "https://cnb.cool/org/repo.git\n" },
      "git for-each-ref": "master\tdeadbeef\n",
      "git rev-parse": { stdout: "master\n" },
      "git ls-remote": { stdout: "" },
      "git symbolic-ref": { stdout: "origin/master\n" },
      "cnb issues list-issues": { data: [] },
      "cnb pulls list-pulls": { data: [] },
    });

  it("四格都读到 ⇒ state ok、anyUnreadable=false", async () => {
    const { run } = okRun();
    const o = await buildOverview({
      run,
      slug: SLUG,
      handle: "me",
      limit: 20,
      readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
    });
    expect(o.claims.state).toBe("ok");
    expect(o.highPriority.state).toBe("ok");
    expect(o.ciRed.state).toBe("ok");
    expect(o.pulls.state).toBe("ok");
    expect(o.branches.state).toBe("ok");
    expect(o.anyUnreadable).toBe(false);
    expect(renderHuman(o).join("\n")).toContain("work:status");
  });

  it("buildOverview 的 --limit 先筛选后截断：开放工单多于 limit 时我的领取单不丢", async () => {
    const { run } = fakeRun({
      "git remote get-url": { stdout: "https://cnb.cool/org/repo.git\n" },
      "git for-each-ref": "master\tdeadbeef\n",
      "git rev-parse": { stdout: "master\n" },
      "git symbolic-ref": { stdout: "origin/master\n" },
      "cnb issues list-issues": {
        data: [
          { number: 11, priority: "P2", title: "别人的 1", labels: [{ name: "处理人:other" }] },
          { number: 12, priority: "P1", title: "高优 1", labels: [{ name: "提单人:ci-pr" }] },
          { number: 13, priority: "P0", title: "高优 2", labels: [{ name: "处理人:me" }] },
        ],
      },
      "cnb pulls list-pulls": { data: [] },
    });
    const o = await buildOverview({
      run,
      slug: SLUG,
      handle: "me",
      limit: 1,
      readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
    });
    expect(o.claims.items.map((r) => r.number)).toEqual([13]);
    expect(o.highPriority.items.map((r) => r.number)).toEqual([13]);
    expect(o.ciRed.items.map((r) => r.number)).toEqual([12]);
  });

  it("cnb 全没答 ⇒ 联网那三格 unreadable、anyUnreadable=true，屏幕上点名「没读到」", async () => {
    const { run } = fakeRun({ "git remote get-url": { stdout: "https://cnb.cool/org/repo.git" } });
    const o = await buildOverview({
      run,
      slug: SLUG,
      handle: "me",
      limit: 20,
      readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
    });
    expect(o.claims.state).toBe("unreadable");
    expect(o.highPriority.state).toBe("unreadable");
    expect(o.ciRed.state).toBe("unreadable");
    expect(o.pulls.state).toBe("unreadable");
    expect(o.anyUnreadable).toBe(true);
    const text = renderHuman(o).join("\n");
    expect(text).toContain("没读到");
    expect(text).toContain("不是「没有待办」");
  });

  it("实例探测抛错 ⇒ 落「没量到」，不是「未发现」", async () => {
    const { run } = okRun();
    const o = await buildOverview({
      run,
      slug: SLUG,
      handle: "me",
      limit: 20,
      readInstances: () => Promise.reject(new Error("probe unavailable")),
    });
    expect(o.instances.state).toBe("unreadable");
    expect(renderHuman(o).join("\n")).toContain("不是「没有实例」");
  });

  it("--offline ⇒ 联网格显式 offline（与「没读到」长得不一样）", async () => {
    const { run } = okRun();
    const o = await buildOverview({
      run,
      slug: SLUG,
      handle: "me",
      limit: 20,
      offline: true,
      readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
    });
    expect(o.claims.state).toBe("offline");
    expect(o.anyUnreadable).toBe(false);
    expect(renderHuman(o).join("\n")).toContain("--offline");
  });
});

describe("main 的退码与话术", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("未知旗标退 2（这一格什么都没读，不是「没有待办」）", async () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(await main(["--bogus"])).toBe(2);
    err.mockRestore();
  });

  it("--help / -h 退 0 并打印用法", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["--help"])).toBe(0);
    expect(out.mock.calls.map((c) => String(c[0])).join("")).toContain("用法");
    expect(await main(["-h"])).toBe(0);
    out.mockRestore();
  });

  it("--limit 非整数退 2", async () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(await main(["--limit", "abc"])).toBe(2);
    err.mockRestore();
  });

  it("--limit=N 等号形生效且与 --limit N 等价；缺值 / 非整数退 2；拼错的等号旗标不退成静默忽略", async () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const badCodes = await Promise.all(
      [["--limit=abc"], ["--limit="], ["--limit=--json"], ["--limitfoo"]].map((argv) => main(argv)),
    );
    expect(badCodes).toEqual([2, 2, 2, 2]);
    err.mockRestore();

    const routes = {
      "cnb issues list-issues": {
        data: [
          { number: "1", priority: "P1", title: "a", labels: [{ name: "处理人:me" }] },
          { number: "2", priority: "P1", title: "b", labels: [] },
        ],
      },
      "cnb pulls list-pulls": { data: [] },
      "git for-each-ref": "",
      "git remote get-url": { stdout: "https://cnb.cool/org/repo.git" },
    };
    /** @param {unknown} value @returns {value is Record<string, unknown>} */
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === "object" && value !== null;
    /** @param {unknown} value @returns {Array<unknown>} */
    const itemsOf = (value: unknown): Array<unknown> =>
      isRecord(value) && Array.isArray(value["items"]) ? value["items"] : [];
    /** @param {Array<string>} argv @returns {Promise<Record<string, unknown>>} */
    const runJson = async (argv: Array<string>) => {
      const chunks: Array<string> = [];
      const out = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
        chunks.push(String(c));
        return true;
      });
      const code = await main(argv, {
        run: fakeRun(routes).run,
        slug: SLUG,
        handle: "me",
        readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
      });
      out.mockRestore();
      expect(code).toBe(0);
      const parsed: unknown = JSON.parse(chunks.join(""));
      if (!isRecord(parsed)) {
        throw new Error("work:status --json 的 stdout 不是对象");
      }
      return parsed;
    };
    const eq = await runJson(["--json", "--limit=1"]);
    const space = await runJson(["--json", "--limit", "1"]);
    expect(eq).toEqual(space);
    expect(itemsOf(eq["highPriority"])).toHaveLength(1);
    expect(itemsOf(eq["claims"])).toHaveLength(1);
  });

  it("--json --offline：stdout 只有可解析 JSON、code 0", async () => {
    const chunks: Array<string> = [];
    const out = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
      chunks.push(String(c));
      return true;
    });
    const code = await main(["--json", "--offline"], {
      run: fakeRun({ "git remote get-url": { stdout: "https://cnb.cool/org/repo.git" } }).run,
      slug: SLUG,
      handle: "me",
      readInstances: () => Promise.resolve({ running: false, pids: [], via: null }),
    });
    out.mockRestore();
    expect(code).toBe(0);
    const text = chunks.join("");
    expect(() => {
      JSON.parse(text);
    }).not.toThrow();
    expect(text).toContain('"code": 0');
    expect(text).toContain('"offline"');
  });
});
