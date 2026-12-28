// ship 的取数判据（原 `tests/ship.test.ts` 第五批分片，用例体逐行搬移、不重排）：main() 单子动作 + --dry-run 补关 + --diagnose。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { main } from "../../scripts/ship/ship.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("main() 的单子动作：独立于主流程，在 master 上、没碎片时也能跑", () => {
  /** 只答单子动作需要的那几跳 —— 别的一律空响应（走了就是用例失败）。 */
  function issueMainIo(rows: Array<{ number: number; priority: string; title: string }>) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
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
        return ok("cnb\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/cnb/master");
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
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "list-issues") {
        return ok(JSON.stringify({ status: 200, data: rows }));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  it("--claims：不跑 preflight（master 上、没有碎片也照样列得出来）", async () => {
    const f = issueMainIo([{ number: 2187, priority: "P1", title: "领一张单试试" }]);
    const code = await main({
      args: ["--claims"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls.some((c) => c.includes("list-issues"))).toBe(true);
    expect(f.calls.some((c) => c.includes("--state open"))).toBe(true);
    // 主流程那几跳一次都没伸手：单子动作排在阶段 0 之前。
    expect(f.calls.some((c) => c.includes("status --porcelain"))).toBe(false);
    expect(f.calls.some((c) => c.includes("check-deps-freshness"))).toBe(false);
    expect(f.log.join("\n")).toContain(`${H}2187 · P1 · 领一张单试试`);
  });

  it("--claim 与 --merge 同跑 ⇒ 2，且一张单子都不碰", async () => {
    const f = issueMainIo([]);
    const code = await main({
      args: ["--claim", "2187", "--merge"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.some((c) => c.includes("issues"))).toBe(false);
    expect(f.log.join("\n")).toContain("不与");
  });
});

/**
 * `--dry-run` 与「只补关」那一路（那次改动）：一次 `--dry-run` 真的关掉了两张单（置 closed/completed、发
 * 「开发结束」评论、撤处理人标签）。根因不是机制不管关单，而是装配层那一次调用少传 `dryRun: opt.dryRun`
 * （同文件 `--diagnose` / `--stage-log` / `--claim` 都带了）。故用例打在 `main()` 上：一对 —— 写面零发送 + 对照实发一次。
 */

describe("那次改动 --dry-run 底下「只补关」：读面照跑，写面一条不发", () => {
  /** 只答这一族要的那几跳；`calls` 记下每一次伸手（含 git，写动作要从里面筛）。 */
  function closeMainIo() {
    const calls: Array<string> = [];
    const log: Array<string> = [];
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
        return ok("cnb\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/cnb/master");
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
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: { number: 2069, is_merged: true, title: `fix(a): 那一格 (${H}2070)` },
          }),
        );
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "update-issue") {
        return ok(JSON.stringify({ status: 200, data: { number: 2070, state: "closed" } }));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 2070,
              state: "closed",
              state_reason: "completed",
              closed_at: "2026-10-30T08:19:09Z",
              /* 处理人标签**不在场**：这一族自己会念「不代发『开发结束』、不动标签」，
               * 对照组因此只余「关单」这一件写动作要盯。 */
              labels: [],
            },
          }),
        );
      }
      return ok("");
    };
    /** 写面那四条命令（读面是 get-issue / get-pull / list-*）。 */
    const WRITE = ["update-issue", "post-issue-comment", "post-issue-labels", "delete-issue-label"];
    const writes = (list: Array<string>) => list.filter((c) => WRITE.some((w) => c.includes(w)));
    return { run, calls, log, writes };
  }

  const ARGS = ["--close-issue", "2070", "--as-merged", "2069"];

  it("带 --dry-run ⇒ 凭据照样回读，四件写动作一件不发，退 0（它跑起来了，结论是「可以关而这次没写」）", async () => {
    const f = closeMainIo();
    const code = await main({
      args: [...ARGS, "--dry-run"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.writes(f.calls)).toEqual([]);
    // 读面照跑：落地证明仍取自平台回读，不是被 dry-run 跳过。
    expect(f.calls.some((c) => c.includes("get-pull"))).toBe(true);
    const all = f.log.join("\n");
    expect(all).toContain("is_merged=true");
    expect(all).toContain(`${H}2070 将置 state=closed / state_reason=completed`);
    expect(all).toContain("一条写命令都没发");
  });

  it("同一组旗标不带 --dry-run ⇒ 确实发了一次 update-issue（对照：缺了它，上一条能被「整条没跑」冒充绿）", async () => {
    const f = closeMainIo();
    const code = await main({
      args: ARGS,
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    const updates = f.calls.filter((c) => c.includes("update-issue"));
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain("--state closed --state-reason completed");
    expect(f.log.join("\n")).not.toContain("一条写命令都没发");
  });
});

/**
 * `--diagnose`（那次改动）：CI 红了之后只读取回失败格与日志摘要。① 真红 ⇒ 1 且屏幕出现失败行（不是只给
 * 链接）；② 绿 ⇒ 0 且一次也不按格取日志；③ 不给构建号时按 HEAD 的 sha 归属，归属不到 ⇒ 2（没结论），不拿最新一条顶。
 */

describe("--diagnose：只读取回失败格与日志摘要", () => {
  const FAILED = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "error",
          stages: [
            { status: "success", name: "Prepare", id: "prepare" },
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "error", name: "受影响用例", id: "stage-1" },
            { status: "skipped", name: "生产构建", id: "stage-2" },
          ],
        },
      },
    },
  };
  const GREEN = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "success",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "success", name: "受影响用例", id: "stage-1" },
          ],
        },
      },
    },
  };
  const STAGE_DETAIL = {
    status: 200,
    data: {
      status: "error",
      duration: 93,
      error: "",
      content: ["RUN v5.0.3", " × 缺键时念 pnpm env:init 5ms", " Test Files  1 failed (1)"],
    },
  };

  function diagnoseIo(opts: {
    build?: unknown;
    builds?: Array<unknown>;
    headSha?: string;
    /** 开放 PR 清单（`pulls list-pulls --state open` 的响应，那次改动 冲突分型用）。 */
    openPulls?: unknown;
    /** `pulls get-pull` 的响应（那次改动 冲突分型用）；不给则回读没跑起来。 */
    pull?: unknown;
    stage?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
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
        return ok("feat/x");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "git" && key.includes("rev-parse HEAD")) {
        return ok(opts.headSha ?? "d02ec96364d5f3713b77c91b0d3fe789878f1747");
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(JSON.stringify({ status: 200, data: opts.builds ?? [] }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
        return ok(JSON.stringify(opts.build ?? null));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-stage") {
        return ok(JSON.stringify(opts.stage ?? {}));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        return ok(JSON.stringify(opts.openPulls ?? { status: 200, data: [] }));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(opts.pull ? JSON.stringify(opts.pull) : "");
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const runMain = (f: ReturnType<typeof diagnoseIo>, args: Array<string>) =>
    main({
      args,
      run: f.run,
      log: (l: string) => f.log.push(l),
    });

  it("真红 ⇒ 1：点名红格、给出带行号的失败行与完整日志链接，且不写平台", async () => {
    const f = diagnoseIo({ build: FAILED, stage: STAGE_DETAIL });
    const code = await runMain(f, ["--diagnose", "cnb-723-1k5h25hkt"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("真失败");
    expect(text).toContain("失败格：受影响用例");
    expect(text).toContain("L2  × 缺键时念 pnpm env:init");
    expect(text).toContain("Test Files  1 failed");
    expect(text).toContain("base-check.mjs");
    // 只读：一条写动作都没发（建 / 评论 / 合并 / 关单）。
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("绿 ⇒ 0，且一次也不按格取日志（那是红才需要的读）", async () => {
    const f = diagnoseIo({ build: GREEN });
    const code = await runMain(f, ["--diagnose", "cnb-green"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("绿");
    expect(f.calls.some((c) => c.includes("get-build-stage"))).toBe(false);
  });

  it("不给构建号 ⇒ 按 HEAD 的 sha 在 pull_request 构建里归属", async () => {
    const f = diagnoseIo({
      build: FAILED,
      stage: STAGE_DETAIL,
      builds: [
        {
          sn: "cnb-old",
          sha: "0000000",
          event: "pull_request",
          createTime: "2026-10-22T00:00:00Z",
        },
        {
          sn: "cnb-mine",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-10-23T01:00:00Z",
        },
      ],
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("归属到构建 cnb-mine");
    expect(f.calls.some((c) => c.includes("--sn cnb-mine"))).toBe(true);
  });

  it("归属不到 ⇒ 5（读数缺失，没有结论），不拿「最新那条」顶上", async () => {
    /* 那次改动 码表化：归不到 build 且 PR 侧也取不到读数 ⇒ 5 READOUT_MISSING（此前是 2）。 */
    const f = diagnoseIo({ build: FAILED, builds: [] });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.READOUT_MISSING);
    expect(f.log.join("\n")).toContain("没找到 pull_request 构建");
    expect(f.calls.some((c) => c.includes("get-build-status"))).toBe(false);
  });

  it("那次改动：归不到 build 且当前分支的开放 PR 冲突 ⇒ 报冲突与出口（真因不是「排队」）", async () => {
    /* 活证据 PR 那次改动 的形状：归属不到 build 的真因是 PR 冲突、平台永不派生。 */
    const f = diagnoseIo({
      builds: [],
      openPulls: {
        status: 200,
        data: [{ number: 3075, head: { ref: "refs/heads/feat/x" } }],
      },
      pull: {
        status: 200,
        data: {
          number: 3075,
          mergeable_state: "conflict",
          blocked_on: "code_conflict",
          is_merged: false,
          state: "open",
        },
      },
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.CONFLICT);
    const text = f.log.join("\n");
    expect(text).toContain(`PR ${H}3075 与 base 冲突`);
    expect(text).toContain("不是「还在排队」");
    expect(text).toContain("git push");
    expect(text).toContain("pnpm ship");
    /* 诊断仍是只读：分型只多看两眼（list-pulls / get-pull），一条写动作都不发。 */
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("那次改动：归不到 build 但开放 PR 可合并 ⇒ 明说「是另一回事」，不栽给冲突", async () => {
    const f = diagnoseIo({
      builds: [],
      openPulls: {
        status: 200,
        data: [{ number: 3075, head: { ref: "refs/heads/feat/x" } }],
      },
      pull: {
        status: 200,
        data: {
          number: 3075,
          mergeable_state: "mergeable",
          blocked_on: "",
          is_merged: false,
          state: "open",
        },
      },
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.CI_PENDING);
    const text = f.log.join("\n");
    expect(text).toContain("可合并（不是冲突）");
    expect(text).not.toContain("与 base 冲突");
  });

  it("那次改动：归不到 build 且没有开放 PR（或回读没跑起来）⇒ 照实念「未知」，不猜", async () => {
    /* 缺键 / 无 PR 夹具：开放清单为空 ⇒ 分型取不到读数，只许念「未知」。 */
    const f = diagnoseIo({ builds: [] });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.READOUT_MISSING);
    const text = f.log.join("\n");
    expect(text).toContain("只能报未知");
    expect(text).not.toContain("与 base 冲突");
    expect(text).not.toContain("可合并（不是冲突）");
  });

  it("与 --merge 同跑 ⇒ 2，且一条 build 命令都不发（一次只做一件）", async () => {
    const f = diagnoseIo({});
    const code = await runMain(f, ["--diagnose", "--merge"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("不与");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });

  it("--dry-run 只打印计划，不读平台", async () => {
    const f = diagnoseIo({});
    const code = await runMain(f, ["--diagnose", "--dry-run"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("--dry-run 计划");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });
});

/**
 * `--new-issue`（那次改动）：建单 → 补 `提单人:` → 独立回读。负控制重点在「回执不算结论」：回执给了号但
 * 回读里标签不在 ⇒ 2；标题对不上 ⇒ 1（公开状态不是请求的那件事）。
 */
