// ship 的取数判据（原 `tests/ship.test.ts` 第二批分片，用例体逐行搬移、不重排）：closeIssues：回执不算结论，独立回读三件原值才算。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";
import { closeIssues } from "../../scripts/ship/ship-close.mjs";

const H = "#";

describe("closeIssues：回执不算结论，独立回读三件原值才算", () => {
  /** 按 cnb 的子命令答；`calls` 记录每一次伸手。 */
  function io(opts: {
    body?: string;
    closedAt?: string | null;
    merged?: Array<{ is_merged: boolean; number: number; title: string }>;
    /** `--as-merged` 那条凭据 PR 的回读形状（那次改动）：`null` = 取不到（非 JSON）。 */
    pull?: { is_merged?: boolean; title?: string } | null;
    state?: string;
    stateReason?: string | null;
    update?: string | null;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const json = (data: unknown) =>
      JSON.stringify({ status: 200, contentType: "application/json", data });
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      if (args[0] === "pulls" && args[1] === "get-pull") {
        if (opts.pull === null || opts.pull === undefined) {
          return { status: 0, stdout: "", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: json({ number: 2487, ...opts.pull }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "pulls" && args[1] === "list-pulls") {
        return {
          status: 0,
          stdout: json(opts.merged ?? []),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "update-issue") {
        if (opts.update === null) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: opts.update ?? json({ number: 2070, state: "closed" }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "get-issue") {
        return {
          status: 0,
          stdout: json({
            number: 2070,
            state: opts.state ?? "closed",
            state_reason: opts.stateReason ?? "completed",
            closed_at: opts.closedAt ?? "2026-10-21T08:54:30Z",
            /* 不给 `body` 时**不补空串** —— 「回读里没这一格」与「正文是空的」是两件事，
             * 后者可以念成零条，前者不行（那次改动）。 */
            ...(opts.body === undefined ? {} : { body: opts.body }),
          }),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return { run, calls, log };
  }

  const landedOk = {
    title: `fix(a): 一格 (${H}2070)`,
    sha: "abc1234",
    verified: true,
  };

  it("合上了 ⇒ 关它、再回读，并把三件原值打出来", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls[0]).toContain("--state closed --state-reason completed");
    // 回读是一次**独立的** get-issue，不是复用 update 的返回。
    expect(f.calls.some((c) => c.includes("get-issue"))).toBe(true);
    expect(f.log.join("\n")).toContain("state=closed");
    expect(f.log.join("\n")).toContain("closed_at=2026-10-21T08:54:30Z");
  });

  it("正文里还列着条目 ⇒ 念出形态读数，退码一次也不动（是读数不是闸，那次改动）", () => {
    /* 「处置了几条」机器读不出来，但「正文里数得出几条」能。这一格钉的不是数字，
     * 是**方向**：unchecked > 0 时退码必须仍是 GREEN —— 做成闸就会逼人把正文删短来凑数
     * （与 §13.10.9 那句「随手挂一张别人的单子」同型）。 */
    const f = io({
      body: "### 红的那两条\n- [ ] 体积那条\n- [ ] 预算那条\n- [x] 已经修掉的\n1. 待确认的警告\n",
    });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    const all = f.log.join("\n");
    expect(all).toContain("小节 1");
    expect(all).toContain("未勾 2/已勾 1");
    expect(all).toContain("序号 1");
    expect(all).toContain("不改退码");
    expect(code).toBe(CODE.GREEN);
  });

  it("回读里没有正文那一格 ⇒ 念「正文没读到」，不许念成「零条」", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    const all = f.log.join("\n");
    expect(all).toContain("正文没读到");
    expect(all).not.toContain("小节 0");
    expect(code).toBe(CODE.GREEN);
  });

  it("回读说还开着 ⇒ 红（1），不跟着回执念成绿", () => {
    const f = io({ state: "open", stateReason: null, closedAt: null });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("state=open");
  });

  it("关闭调用没拿到 JSON ⇒ 2，且**不发**那次回读（没执行者就不去猜）", () => {
    const f = io({ update: null });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.includes("get-issue"))).toEqual([]);
  });

  it("最要紧的那条安全边界：这一跳没合并成 ⇒ cnb **一次都不碰**", () => {
    /* 误把 `--close-issue` 带在轮询那一跳（或合并被拒的那一次）上时，
     * 世界不能被改动 —— 关掉一张没落地的单子，正是这一族最贵的误读。 */
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: `fix(a): 一格 (${H}2070)`, sha: "", verified: false },
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
    expect(f.log.join("\n")).toContain("没有执行");
  });

  it("合上了但标题无号、人也没点名 ⇒ 按设计跳过（SKIPPED）：cnb 一次都不碰，不再读成失败（7213）", () => {
    /* 全托管现场（ISSUE 7213）：合并 ✓、清分支 ✓、关单无事可做 —— 旧形状退 2，
     * 屏幕结论行「有一步没跑起来」把一次成功交付读成失败。 */
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: "docs(x): 这行没写号", sha: "abc1234", verified: true },
    });
    expect(code, f.log.join("\n")).toBe(CODE.SKIPPED);
    expect(f.calls).toEqual([]);
    const all = f.log.join("\n");
    expect(all).toContain("按设计跳过");
    expect(all).toContain("不是失败");
    expect(all).toContain("docs(x): 这行没写号");
  });

  it("跳过时标题里的裸引用顺手给补关出口：号与 --as-merged 都替人念出来（7213）", () => {
    const f = io({});
    const ref = 7115;
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: `feat(docs): 与 #${ref} 同源的一格`, sha: "abc1234", verified: true },
    });
    expect(code, f.log.join("\n")).toBe(CODE.SKIPPED);
    const all = f.log.join("\n");
    expect(all).toContain(`标题引用了 #${ref}`);
    expect(all).toContain(`--close-issue ${ref}`);
    expect(all).toContain("--as-merged");
  });

  it("已经关着的单子再跑一次：幂等，回读带的是第一次那个时刻", () => {
    const f = io({ closedAt: "2026-10-21T07:02:02Z" });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("closed_at=2026-10-21T07:02:02Z");
  });

  it("没给 --close-issue ⇒ 这一格根本不存在（不落任何码、也不打字）", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: false,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log).toEqual([]);
  });

  /* ── 补关通道（那次改动）：人点名的号，前提换成「平台查得到落地证明」 ── */

  it("补关：平台查得到它随某条已合并 PR 落地 ⇒ 关它并回读（来源要念出来）", () => {
    const f = io({
      merged: [
        {
          number: 2182,
          is_merged: true,
          title: `fix(ci): 四条判据 (${H}2179) (${H}2182)`,
        },
      ],
    });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: null,
      explicit: [2179],
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls.some((c) => c.includes("list-pulls"))).toBe(true);
    expect(f.calls.some((c) => c.includes("update-issue") && c.includes("2179"))).toBe(true);
    expect(f.log.join("\n")).toContain(`落地证明是已合并的 PR ${H}2182`);
  });

  it("补关：查不到落地证明 ⇒ 2，且**一次写动作都不发**", () => {
    const f = io({ merged: [] });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: null,
      explicit: [2179],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
    expect(f.log.join("\n")).toContain("查不到");
    expect(f.log.join("\n")).not.toContain("手动");
  });

  /**
   * `--as-merged` 改的是「凭什么关」那一条前提（那次改动）。三态各有出口：`true` 关；`false` 退 1
   * （前提被平台推翻是事实，不是没跑起来）；取不到退 2（既不关也不判未合并）。每格同时问「写动作发没发」
   * 与「退码是几」—— 只钉一侧会漏掉「念成 2 让人去重跑」与「念成 0 就是假完成」。
   */
  describe("那次改动 --as-merged：凭据由人点名，合并与否仍由平台回读", () => {
    it("点名的 PR 回读 is_merged=true ⇒ 关，且**不再**扫「已合并 PR」那份列表", () => {
      const f = io({
        pull: {
          is_merged: true,
          title: `fix(e2e): 对齐换页后的 /models (${H}2487)`,
        },
      });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("update-issue"))).toBe(true);
      /* 有了点名的凭据就不必再反查列表 —— 那一路正是这张单**结构上**走不通的那条。
       * 断言「没扫」而不是「扫了也没关系」：留着那趟扫描会把两条凭据混成一句读得通的话。 */
      expect(f.calls.some((c) => c.includes("list-pulls"))).toBe(false);
      const text = f.log.join("\n");
      expect(text).toContain("is_merged=true");
      expect(text).toContain(`PR ${H}2487`);
      expect(text).toContain("state=closed");
    });

    it("点名的 PR 回读 is_merged=false ⇒ 退 **1**（前提被推翻），一张也不关", () => {
      const f = io({
        pull: { is_merged: false, title: `fix(x): 还没人审 (${H}2487)` },
      });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      /* 这一格落红而不是 2 是有意的：命令跑起来了、平台也答了，答案是「那条 PR 没合并」。
       * 念成 2 会让人去重跑，念成 0 就是假完成 —— 两头都不许。 */
      expect(code, f.log.join("\n")).toBe(CODE.RED);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
      expect(f.log.join("\n")).toContain("前提不成立");
    });

    it("那条 PR 取不到读数 ⇒ 退 **2**，既不关也不判它没合并", () => {
      const f = io({ pull: null });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      expect(code, f.log.join("\n")).toBe(CODE.NOT_RUN);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
      expect(f.log.join("\n")).toContain("没有结论");
    });
  });

  /**
   * 引用与认领是两件事（那次改动）。现场：PR 那次改动 标题里的 `那次改动` 被推定成本轮要关的单子 —— 那次只是
   * 运气（已 closed，重复关 no-op），在世单子就是静默关掉别人的单，而 `update-issue` 包装退出码照旧 0。
   * 下面三条按贵的顺序：先钉不关（后果最重），再钉念出来（可审计），最后钉人点名那条路没被收窄误伤。
   */
  describe("标题正文里的裸 #号 不算认领凭证（那次改动）", () => {
    const mixedTitleLanded = {
      title: `test(gates): ${H}730 那格改判忽略面 (${H}2603)`,
      sha: "abc1234",
      verified: true,
    };

    it("只关 (那次改动)，那次改动 一次都不碰", () => {
      const f = io({});
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: mixedTitleLanded,
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      const updates = f.calls.filter((c) => c.includes("update-issue"));
      /* 「一次都不碰」要数调用次数，不能只看没报错：多关一张单子在退出码上是零成本。 */
      expect(updates).toHaveLength(1);
      expect(updates[0]).toContain("--number 2603");
      expect(updates.join("\n")).not.toContain("--number 730");
    });

    it("那句「没关」要念出来 —— 静默不关与静默关掉，读者读到的是同一种「不知道处理过没有」", () => {
      const f = io({});
      closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: mixedTitleLanded,
      });
      const all = f.log.join("\n");
      expect(all).toContain(`标题引用了 ${H}730`);
      expect(all).toContain("没关");
      /* 出口要给全：只说「没关」而不说怎么才能关，读者会以为这是脚本漏了什么。 */
      expect(all).toContain("--close-issue 730");
    });

    it("人点名仍然算 —— 收窄只针对**推定**，不针对显式动作（硬规则 28 第一条）", () => {
      const f = io({});
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: { title: "test(gates): 一格没有括号号", sha: "", verified: true },
        explicit: [730],
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toHaveLength(1);
      expect(f.calls[0]).toContain("--number 730");
    });
  });
});

/**
 * `--as-merged`（那次改动）的函数层与入口层：回读三态、旗标两种写法、误用当场拒。动作面三格嵌在上面那个
 * describe（共用假执行者 `io`，不抄第二份）。防两个反向误读：把「按标题反查不到」当「没落地」（每日档自动
 * 立案的单子永远关不掉）；或接受人一句「随那条 PR 落的」（正是 `--force-close`，`ship-close.mjs` 文件头第 3 条禁止）。
 */
