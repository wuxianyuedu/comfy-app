// ship 的取数判据（原 `tests/ship.test.ts` 按 describe 组拆分，用例体逐行搬移、不重排）：远端 ref 探测、push 预算、runCommitStage（跳过提交段）。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import {
  probeRemoteRef,
  pushFailureNote,
  remoteRefMovedLine,
  runCommitStage,
  runPushStage,
} from "../../scripts/ship/ship-local.mjs";
import { commitBudgetMs, pushBudgetMs } from "../../scripts/ship/ship-exec.mjs";

describe("probeRemoteRef / remoteRefMovedLine：并发会话共享检出时把两笔 sha 念出来（那次改动）", () => {
  /** 一份按 argv 派发的假执行器：只回答这三条读 ref 的命令。 */
  const makeRun = (table: Record<string, { status?: number; stdout: string }>) => {
    return (_cmd: string, args: Array<string>) => {
      const key =
        args[0] === "rev-parse" ? "rev-parse" : args[0] === "ls-remote" ? "ls-remote" : "rev-list";
      const row = table[key] ?? { status: 1, stdout: "" };
      return { status: row.status ?? 0, stdout: row.stdout, stderr: "", error: null };
    };
  };

  it("三件读数都取得到：远端 sha / 跟踪引用 sha / 远端多几笔", () => {
    const probe = probeRemoteRef(
      makeRun({
        "ls-remote": { stdout: "dd16e1903\trefs/heads/fix/x" },
        "rev-parse": { stdout: "c0d1043a9" },
        "rev-list": { stdout: "1\t3" },
      }),
      { remote: "origin", branch: "fix/x" },
    );
    expect(probe).toEqual({ aheadCount: 3, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" });
  });

  it("远端不可达 / 命令失败 ⇒ 三个字段都是 null（读数没发生，不编）", () => {
    const probe = probeRemoteRef(makeRun({}), { remote: "origin", branch: "fix/x" });
    expect(probe).toEqual({ aheadCount: null, remoteSha: null, trackedSha: null });
    /* 推不出远端名时连命令都不起。 */
    let called = 0;
    expect(
      probeRemoteRef(
        () => {
          called += 1;
          return { status: 0, stdout: "" };
        },
        { remote: null, branch: "fix/x" },
      ),
    ).toEqual({ aheadCount: null, remoteSha: null, trackedSha: null });
    expect(called).toBe(0);
  });

  it("两份 sha 不一致 ⇒ 念一句「本地跟踪引用是旧的」；一致或取不到 ⇒ 一个字不说", () => {
    const moved = remoteRefMovedLine(
      { aheadCount: 1, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" },
      { remote: "origin", branch: "fix/x" },
    );
    /* `short()` 是 9 位，两笔 sha 各念一段就够认人。 */
    expect(moved).toContain("dd16e190");
    expect(moved).toContain("c0d1043a");
    expect(moved).toContain("refs/remotes/origin/fix/x");
    /* 只念读数、不说要不要并 —— 并哪几笔进来是人判。 */
    expect(moved).toContain("脚本不自动 pull / rebase");
    expect(
      remoteRefMovedLine(
        { aheadCount: 1, remoteSha: "dd16e1903", trackedSha: "dd16e1903" },
        { remote: "origin", branch: "fix/x" },
      ),
    ).toBeNull();
    expect(
      remoteRefMovedLine(
        { aheadCount: null, remoteSha: null, trackedSha: null },
        {
          remote: "origin",
          branch: "fix/x",
        },
      ),
    ).toBeNull();
    expect(
      remoteRefMovedLine(
        { aheadCount: null, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" },
        {
          remote: null,
          branch: "fix/x",
        },
      ),
    ).toBeNull();
  });
});

describe("push 预算随复算预算走 + 预算砍的尸检行（那次改动）", () => {
  /* 现场还原：push 触发的 pre-push 复算是分钟级的（本机 84s~5m35s，光 type-aware
   * oxlint 一档 97~134s），固定 180s 的执行器预算把还在跑复算的 `git push` 整棵砍掉，
   * `status: null` 被读成 exit -1 —— 看起来像宿主杀进程，其实是 ship 自己的预算。 */
  it("pushBudgetMs：默认 = 复算预算 600s + LFS/网络余量 180s", () => {
    expect(pushBudgetMs({})).toBe(780_000);
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: undefined })).toBe(780_000);
  });

  it("pushBudgetMs：钩子那侧抬了复算预算（COMFY_PREMERGE_TIMEOUT_MS），push 预算自动跟着抬", () => {
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "1200000" })).toBe(1_380_000);
  });

  it("pushBudgetMs：复算预算非法时回落默认（钩子自己会退 2，push 不替它猜）", () => {
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "abc" })).toBe(780_000);
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "1000" })).toBe(780_000);
  });

  it("commitBudgetMs：默认 600s —— 慢机 D0 的 322~381s 不再被 180s 砍", () => {
    expect(commitBudgetMs({})).toBe(600_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: undefined })).toBe(600_000);
  });

  it("commitBudgetMs：可用 COMFY_PRECOMMIT_TIMEOUT_MS 抬，非法值回落默认", () => {
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "900000" })).toBe(900_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "abc" })).toBe(600_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "1000" })).toBe(600_000);
  });

  it("pushFailureNote：预算砍（ETIMEDOUT）给尸检话术 —— 测量没发生，不是复算红", () => {
    const note = pushFailureNote({ status: -1, stdout: "", stderr: "", error: "ETIMEDOUT" });
    expect(note).toContain("ETIMEDOUT");
    expect(note).toContain("测量没发生");
    expect(note).toContain("COMFY_PREMERGE_TIMEOUT_MS");
    /* 输出几乎全空是预算砍的形状：不许再落进「看原话定因」的 unknown。 */
    expect(note).not.toContain("看上面的 push 原话定因");
  });

  it("pushFailureNote：其余失败照旧按原话分型（remote 404 ⇒ 凭据话术）", () => {
    const note = pushFailureNote({
      status: 128,
      stdout: "",
      stderr: "remote: Repository Not Found.",
      error: null,
    });
    expect(note).toContain("凭据");
  });

  it("接线判据：runPushStage 的 push 带大预算，ETIMEDOUT 念尸检行", () => {
    const logs: Array<string> = [];
    /** @type {Array<{timeoutMs?: number} | undefined>} */
    const seenOpts: Array<{ timeoutMs?: number } | undefined> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      run: (_cmd: string, _args: Array<string>, opts?: { timeoutMs?: number }) => {
        seenOpts.push(opts);
        return { status: -1, stdout: "", stderr: "", error: "ETIMEDOUT" };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(got).toEqual({ stop: true, codes: [CODE.RED] });
    expect(seenOpts[0]?.timeoutMs).toBe(pushBudgetMs(process.env));
    const line = logs.join("\n");
    expect(line).toContain("push 失败（exit -1）");
    expect(line).toContain("ETIMEDOUT");
    expect(line).not.toContain("远端拒了");
  });
});

describe("runCommitStage：--add 点名的改动已全部在 HEAD ⇒ 跳过提交段（那次改动）", () => {
  /* 现场还原：并行检出的树上挂着**别的会话**的常驻脏文件，而本次工作的改动已经
   * 提交（甚至 amend 过）。旧的「树上有任何改动就进提交段」在这一形态下把已提交
   * 的工作堵死在本地：`git add` 全是空操作，钩子在空暂存面上判红。 */
  type Dirty = Record<string, string>;
  function makeCtx(opts: {
    adds: Array<string>;
    /** 覆盖 `git commit` 的返回（那次改动 的超时 / 门槛 / 落地三态）。 */
    commit?: {
      commitOutcome?: string;
      error: string | null;
      headAfter?: string;
      headBefore?: string;
      status: number;
      stderr?: string;
      stdout?: string;
      timedOut?: boolean;
    };
    dirty: Dirty;
    staged?: Array<string>;
  }) {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const optsSeen: Array<{ timeoutMs?: number } | undefined> = [];
    const run = (cmd: string, args: Array<string>, runOpts?: { timeoutMs?: number }) => {
      optsSeen.push(runOpts);
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        /* 按路径限定查询：输出非空 = 这条路径还有可提交的差异。 */
        const p = args[3] ?? "";
        return { error: null, status: 0, stderr: "", stdout: opts.dirty[p] ?? "" };
      }
      /* 封闭暂存面那一读（那次改动）：`git diff --cached --name-only -z`。
       * 夹具默认「暂存面 = 点名里那些 dirty 路径」，用例要造「预暂存文件」时给 `staged`。 */
      if (cmd === "git" && args[0] === "-c" && args[2] === "diff") {
        const list = opts.staged ?? Object.keys(opts.dirty);
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: list.map((f) => `${f}\u0000`).join(""),
        };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return { error: null, status: 0, stderr: "", stdout: "065c2fb79f\n" };
      }
      if (cmd === "git" && args[0] === "commit") {
        const c = opts.commit ?? { status: 0, error: null };
        return {
          status: c.status,
          stdout: c.stdout ?? "",
          stderr: c.stderr ?? "",
          error: c.error,
          ...(c.timedOut === undefined ? {} : { timedOut: c.timedOut }),
          ...(c.commitOutcome === undefined ? {} : { commitOutcome: c.commitOutcome }),
          ...(c.headBefore === undefined ? {} : { headBefore: c.headBefore }),
          ...(c.headAfter === undefined ? {} : { headAfter: c.headAfter }),
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    /* 三份名单由装配层从整树 porcelain 算出来 —— 名单含**所有**脏路径（含被点名的
     * 那些 dirty 路径），这里直接摆出对应形态。 */
    const ctx = {
      opt: { message: "test: x", messageFile: null, adds: opts.adds },
      root: "/tmp/nowhere",
      staged: [] as Array<string>,
      unstagedModified: Object.keys(opts.dirty),
      untracked: [] as Array<string>,
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    };
    return { calls, logs, ctx, optsSeen };
  }

  it("点名全在 HEAD + 树上有他人脏文件 ⇒ 跳过提交段（不发起 commit、不碰 git add），树上的改动被读出来", () => {
    const { calls, logs, ctx } = makeCtx({
      adds: ["src/a.ts", "docs/b.md"],
      dirty: {
        /* 他人会话的三份常驻脏文件（那次改动 现场）：不随本次提交。 */
        "oxlint.config.ts": " M oxlint.config.ts",
        "tests/x.test.ts": " M tests/x.test.ts",
        "tests/y.test.ts": " M tests/y.test.ts",
      },
    });
    const got = runCommitStage(ctx);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git add"))).toBe(false);
    const line = logs.join("\n");
    expect(line).toContain("已全部在 HEAD（065c2fb7）");
    expect(line).toContain("另有 3 项未提交改动");
    expect(line).toContain("保持原样留在工作区");
  });

  it("点名里有一条还有差异 ⇒ 照旧进提交段（git add + git commit 原样发生）", () => {
    const { calls, logs, ctx } = makeCtx({
      adds: ["src/a.ts", "docs/b.md"],
      dirty: { "src/a.ts": " M src/a.ts" },
    });
    const got = runCommitStage(ctx);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git add -- src/a.ts"))).toBe(true);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
    expect(logs.join("\n")).toContain("已提交（门槛全过）");
  });

  it("负控：没给 --add 且树脏 ⇒ 现状不变（仍走提交段，不加新的豁免）", () => {
    const { calls, ctx } = makeCtx({
      adds: [],
      dirty: { "oxlint.config.ts": " M oxlint.config.ts" },
    });
    runCommitStage(ctx);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
  });

  it("点名全在 HEAD 且树净 ⇒ 跳过但不念「另有」那行（没有可念的事实）", () => {
    const { logs, ctx } = makeCtx({ adds: ["src/a.ts"], dirty: {} });
    runCommitStage(ctx);
    const line = logs.join("\n");
    expect(line).toContain("已全部在 HEAD");
    expect(line).not.toContain("另有");
  });

  it("git commit 带单独的墙钟预算（那次改动）：慢机 D0 不被 180s 砍", () => {
    const { calls, ctx, optsSeen } = makeCtx({
      adds: ["src/a.ts"],
      dirty: { "src/a.ts": " M src/a.ts" },
    });
    runCommitStage(ctx);
    const commitIdx = calls.findIndex((c) => c.startsWith("git commit"));
    expect(commitIdx).toBeGreaterThanOrEqual(0);
    expect(optsSeen[commitIdx]?.timeoutMs).toBe(commitBudgetMs(process.env));
    expect(optsSeen[commitIdx]?.timeoutMs).toBeGreaterThan(180_000);
  });

  it("预算到点且 HEAD 未前进 ⇒ NOT_RUN + 独立念「预算到点」，不念成门槛拦下（那次改动）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: -1,
        error: "ETIMEDOUT",
        stderr: "[pre-commit] 0 master 分支提交守卫",
        timedOut: true,
        commitOutcome: "timed_out",
        headBefore: "065c2fb79f",
        headAfter: "065c2fb79f",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    const line = logs.join("\n");
    expect(line).toContain("提交段预算到点");
    expect(line).toContain("已回收 git commit");
    expect(line).toContain("不是门槛拦下");
    expect(line).not.toContain("提交被门槛拦下");
  });

  it("预算到点但 HEAD 已前进 ⇒ 念「提交实际落地」并继续（那次改动）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: 0,
        error: "ETIMEDOUT",
        timedOut: true,
        commitOutcome: "timeout_committed",
        headBefore: "065c2fb79f",
        headAfter: "abc1234def",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: false, codes: [CODE.GREEN] });
    const line = logs.join("\n");
    expect(line).toContain("HEAD 已前进");
    expect(line).toContain("提交实际落地");
    expect(line).not.toContain("提交被门槛拦下");
  });

  it("预算到点但执行器没给 outcome ⇒ 仍回读 HEAD 再下结论（那次改动）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: -1,
        error: "ETIMEDOUT",
        timedOut: true,
        headBefore: "065c2fb79f",
        headAfter: "abc1234def",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("提交实际落地");
  });

  it("钩子真的拦下（gate_failed）⇒ 仍是 RED，并保留原因（那次改动）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: 1,
        error: null,
        stderr: "[pre-commit] ✗ 组 C 失败",
        commitOutcome: "gate_failed",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.RED] });
    expect(logs.join("\n")).toContain("提交被门槛拦下（exit 1）");
  });

  it("执行器没给出可读结果（spawn_error）⇒ NOT_RUN，不冒充门槛红（那次改动）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: { status: -1, error: "COMMIT_HELPER_NO_RESULT", commitOutcome: "spawn_error" },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(logs.join("\n")).toContain("没有给出可读结果");
  });
});
