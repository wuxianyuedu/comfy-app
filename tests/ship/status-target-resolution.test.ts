// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：--status 目标解析与退码映射。
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { main } from "../../scripts/ship/ship.mjs";
import { runStatus } from "../../scripts/ship/ship-status.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("ship --status：只读状态口整链（那次改动，假执行者）", () => {
  const MERGED_PULL = {
    status: 200,
    data: {
      number: 3804,
      state: "closed",
      is_merged: true,
      mergeable_state: "merged",
      title: `fix(x): 子页签加载收窄（${H}3800） (${H}3804)`,
      head: { ref: "refs/heads/fix/3800", sha: "752272cbb734acc83702016e94ce272a9279681c" },
      base: { ref: "refs/heads/master" },
    },
  };
  const OPEN_PULL = {
    status: 200,
    data: {
      number: 3810,
      state: "open",
      is_merged: false,
      mergeable_state: "mergeable",
      title: `feat(y): 下一件（${H}3811）`,
      head: { ref: "refs/heads/feat/3811", sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747" },
      base: { ref: "refs/heads/master" },
    },
  };
  const GREEN_STATUS = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "success",
          stages: [{ status: "success", name: "GA 回调结论回读", id: "stage-0" }],
        },
      },
    },
  };
  const FAILED_STATUS = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "error",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "error", name: "受影响用例", id: "stage-1" },
          ],
        },
      },
    },
  };
  const RUNNING_STATUS = {
    status: 200,
    data: {
      status: "pending",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "running",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            {
              status: "running",
              name: "受影响用例",
              id: "stage-1",
              startTime: "2026-11-14T10:00:00Z",
            },
          ],
        },
      },
    },
  };
  const ISSUE_CLOSED = {
    status: 200,
    data: { number: 3800, state: "closed", state_reason: "completed" },
  };
  const ISSUE_OPEN = {
    status: 200,
    data: { number: 3811, state: "open", state_reason: "open" },
  };

  /** 假执行者：与 --diagnose 那组同一形状（读数按命令 + 参数分发）。 */
  function statusIo(opts: {
    branch?: string;
    builds?: Array<unknown>;
    buildStatus?: unknown;
    issues?: Record<string, unknown>;
    openOrAllPulls?: Array<unknown>;
    pull?: unknown;
    stageDetail?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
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
        return ok(opts.branch ?? "feat/3811");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(opts.pull ? JSON.stringify(opts.pull) : "");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        const list = opts.openOrAllPulls ?? [];
        return ok(JSON.stringify({ status: 200, data: list }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(JSON.stringify({ status: 200, data: opts.builds ?? [] }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
        return ok(JSON.stringify(opts.buildStatus ?? null));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-stage") {
        return ok(JSON.stringify(opts.stageDetail ?? {}));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        const num = String(args[args.indexOf("--number") + 1] ?? "");
        return ok(JSON.stringify(opts.issues?.[num] ?? { status: 200, data: { state: "open" } }));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  /* root 注入到临时目录：`.git/ship-result.json` 是**这台检出**的事实源（那次改动），
   * 不注入的话真实 ship 跑的落盘读数会泄进用例 —— 恰好是 ship-result.mjs 文件头
   * 点名要防的那件事。 */
  const runMain = (f: ReturnType<typeof statusIo>, args: Array<string>) =>
    main({
      args,
      run: f.run,
      log: (l: string) => f.log.push(l),
      root: mkdtempSync(path.join(os.tmpdir(), "ship-status-test-")),
    });

  it("已合并 PR（点名号）⇒ 0：PR / CI / 关单 / 上一次跑四格一行不缺，一次也不写平台", async () => {
    const f = statusIo({
      pull: MERGED_PULL,
      builds: [
        {
          sn: "cnb-m1",
          sha: "752272cbb734acc83702016e94ce272a9279681c",
          event: "pull_request",
          createTime: "2026-11-14T09:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
      issues: { "3800": ISSUE_CLOSED },
    });
    const code = await runMain(f, ["--status", "3804"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain(`目标：PR ${H}3804（来源：点名）`);
    expect(text).toContain("is_merged=true");
    expect(text).toContain("CI：绿");
    expect(text).toContain("GA 回读");
    expect(text).toContain(`关单：${H}3800 · state=closed`);
    expect(text).toContain("本地上一次跑：没有落盘读数");
    /* 只读：一条写动作都没发。 */
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("开放 PR + CI 红 ⇒ 1：指向 --diagnose，不在这里抄逐格读数", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-r1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: FAILED_STATUS,
      stageDetail: { status: 200, data: { error: "", content: [" × 真失败行"] } },
      issues: { "3811": ISSUE_OPEN },
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("CI：红");
    expect(text).toContain("pnpm ship --diagnose cnb-r1");
    expect(text).toContain(`关单：${H}3811 · state=open`);
    expect(text).toContain("未关");
  });

  it("开放 PR + CI 绿 ⇒ 0：下一动作是 --merge（合并要人点名）", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-g1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("CI：绿");
    expect(text).toContain("pnpm ship --merge");
  });

  it("CI 在跑 ⇒ 4（无终态），不给绿也不给红", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-p1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: RUNNING_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    expect(code).toBe(CODE.CI_PENDING);
    expect(f.log.join("\n")).toContain("CI：在跑");
  });

  it("关闭未合并的 PR ⇒ 2（没有结论）：不再读 CI、不念绿，出口念「它没有下一跑」（那次改动）", async () => {
    /* 现场（那次改动）：`state=closed` + `is_merged=false`，而它的历史 build 是绿的 ——
     * 照旧念绿会把「已放弃」读成「已交付」。 */
    const closedUnmerged = {
      status: 200,
      data: {
        ...OPEN_PULL.data,
        state: "closed",
        is_merged: false,
        mergeable_state: "mergeable",
      },
    };
    const f = statusIo({
      pull: closedUnmerged,
      builds: [
        {
          sn: "cnb-old1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.NOT_RUN);
    expect(text).toContain("lifecycle=closed-unmerged");
    expect(text).toContain("已关闭、未合并");
    expect(text).not.toContain("CI：绿");
    /* 那条 build 读数的命令一次也没发出去 —— 不是「念了但被覆盖」。 */
    expect(f.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
    expect(f.calls.some((c) => c.includes("get-build-status"))).toBe(false);
  });

  it("分支名目标：清单窗口取满且没命中 ⇒ 1（没提过 PR，与 --branches 同判）", async () => {
    const f = statusIo({ branch: "feat/none", openOrAllPulls: [] });
    const code = await runMain(f, ["--status", "feat/none"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("没提过 PR");
    expect(text).toContain("pnpm ship");
  });

  it("点名号取不到 ⇒ 2（没有结论），不冒充「没提过 PR」", async () => {
    const f = statusIo({ pull: null });
    const code = await runMain(f, ["--status", "9999"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("取不到");
  });

  it("冲突 PR ⇒ 3：当场念解冲突出口，不去问 build", async () => {
    const conflicted = {
      status: 200,
      data: { ...OPEN_PULL.data, mergeable_state: "conflict", blocked_on: "code_conflict" },
    };
    const f = statusIo({ pull: conflicted });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.CONFLICT);
    expect(text).toContain("冲突");
    expect(text).toContain("git merge");
    expect(f.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
  });

  it("缺省目标 = 当前分支；在主干上回落「上一次跑的 PR」（来源念出来）", async () => {
    const f1 = statusIo({
      pull: OPEN_PULL,
      branch: "feat/3811",
      openOrAllPulls: [OPEN_PULL.data],
      builds: [],
    });
    const code1 = await runMain(f1, ["--status"]);
    expect(code1).toBe(CODE.CI_PENDING);
    expect(f1.log.join("\n")).toContain("目标：分支 feat/3811（来源：当前分支）");

    /* 主干上没有工作分支的 PR：读落盘那份「上一次跑」（注入，不碰真 .git）。
     * main() 没有这格的注入口 ⇒ 直接打 runStatus（装配层同一份 io 注入）。 */
    const f2 = statusIo({ pull: MERGED_PULL, branch: "master", builds: [] });
    const code2 = runStatus({
      run: f2.run,
      log: (l: string) => f2.log.push(l),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      target: null,
      dryRun: false,
      localBranch: "master",
      trunkBranch: "master",
      root: "/tmp/does-not-matter",
      /* currentArgv 与夹具记录的 argv 不同 ⇒ 那份记录不会被当成「这一跑自己」跳过。 */
      currentArgv: ["--status"],
      readLastRun: () => ({
        found: true,
        path: "/tmp/ship-result.json",
        reason: "ok",
        result: {
          version: 1,
          status: "green",
          startedAt: "2026-11-14T08:40:00.000Z",
          finishedAt: null,
          interruptedBy: null,
          pid: 1,
          cwd: "/tmp",
          argv: ["ship", "--merge"],
          branch: "master",
          headSha: null,
          repo: "moon-read/comfy-app-t3",
          pr: 3804,
          stages: [],
          lines: [],
          lineCount: 0,
          truncated: false,
          exitCode: 0,
          conclusion: "[ship] 结论：exit 0 —— 全绿到终态",
          events: [],
          eventsTruncated: false,
        },
      }),
    });
    expect(code2).toBe(CODE.GREEN);
    expect(f2.log.join("\n")).toContain("来源：上一次跑的落盘读数");
    expect(f2.log.join("\n")).toContain(`目标：PR ${H}3804`);
    expect(f2.log.join("\n")).toContain("exit 0 —— 全绿到终态");
  });

  it("那次改动：本地上一次跑补「走到哪」一行；完整事件时间线归 --result，不在这里抄", () => {
    const f = statusIo({ pull: OPEN_PULL, builds: [], buildStatus: GREEN_STATUS });
    const code = runStatus({
      run: f.run,
      log: (l: string) => f.log.push(l),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      target: "3810",
      dryRun: false,
      localBranch: "feat/3811",
      trunkBranch: "master",
      root: "/tmp/does-not-matter",
      /* currentArgv 与夹具记录的 argv 不同 ⇒ 那份记录不会被当成「这一跑自己」跳过。 */
      currentArgv: ["--status", "3810"],
      readLastRun: () => ({
        found: true,
        path: "/tmp/ship-result.json",
        reason: "ok",
        result: {
          version: 2,
          status: "running",
          startedAt: "2026-11-15T08:00:00.000Z",
          finishedAt: null,
          interruptedBy: null,
          pid: 1,
          cwd: "/tmp",
          argv: ["--no-wait"],
          branch: "feat/3811",
          headSha: "d02ec96",
          repo: "moon-read/comfy-app-t3",
          pr: 3810,
          stages: ["预检通过 | branch=feat/3811", "等 CI | build=cnb-g2 | pr=3810"],
          lines: [],
          lineCount: 2,
          truncated: false,
          exitCode: null,
          conclusion: null,
          events: [],
          eventsTruncated: false,
        },
      }),
    });
    expect(code).toBe(CODE.CI_PENDING);
    const text = f.log.join("\n");
    expect(text).toContain("本地上一次跑：2026-11-15T08:00:00.000Z · status=running");
    expect(text).toContain("本地上一次跑走到哪：▶ 等 CI | build=cnb-g2 | pr=3810");
    expect(text).not.toContain("事件（");
  });

  it("--dry-run：只打印计划，一条 cnb 都不发", async () => {
    const f = statusIo({});
    const code = await runMain(f, ["--status=3810", "--dry-run"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("--dry-run 计划");
    expect(f.calls.some((c) => c.startsWith("cnb pulls"))).toBe(false);
  });

  it("与显式动作同行 ⇒ 2（一次只做一件，读数不许被读成动作）", async () => {
    const f = statusIo({ pull: MERGED_PULL });
    const code = await runMain(f, ["--status", "--merge"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("只读、一次只做一件");
    expect(f.calls.some((c) => c.includes("get-pull"))).toBe(false);
  });
});
