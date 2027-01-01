// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：runMirror（下）：回读一致性、派发失败、重试与预算。
import { describe, expect, it } from "vitest";
import { mirrorReadbackKind } from "../../scripts/ci/ci-build-mirror-readout.mjs";
import { CODE, exitCodeFor, runMirror } from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  PUSH_MAX_ATTEMPTS,
  PUSH_RETRY_BUDGET_MS,
  PUSH_TIMEOUT_MS,
  RETRY_BACKOFF_MS,
} from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { TOKEN, SHA, harnessPush } from "../helpers/ci-mirror-push-fixtures";

describe("runMirror（git 与 fetch 全假件）" + " · 第 3 段", () => {
  it("硬规则 17：任何回显（含推送报错）都不许出现令牌原值", async () => {
    const { io, heard } = harnessPush({ pushCode: 128 });
    await runMirror(io);
    const all = heard.join("\n");
    expect(all).not.toContain(TOKEN);
    expect(all).toContain("***");
  });

  it("推送那一跳被拒（仓库没建 / 令牌够不到）⇒ 退 2，一次推已发、派发不发", async () => {
    /* 旧「推送前那一读」的等价覆盖：现在第一刀就是内容推送，仓库不存在 / 令牌坏了
     * 由 push 自己回同一句话术；回读与派发都不再发生。 */
    const { io, pushes, calls, heard, remoteCalls } = harnessPush({
      pushCode: 128,
      pushStderr: "remote: Repository not found.\nfatal: Authentication failed",
    });
    const code = await runMirror(io);
    /* 前提没落地 ⇒ 「有一步没跑起来」（2），不是「有事实是红」（1）—— 后者会把人赶去改代码。 */
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(1);
    expect(remoteCalls()).toBe(0);
    expect(calls).toHaveLength(0);
    expect(heard.join("\n")).toContain("先去建仓库");
    expect(heard.join("\n")).toContain("结论：exit 2");
  });

  it("目标仓库是空的（首次推送，远端零条 ref）⇒ 不短路，推后回读一致照常派发", async () => {
    /* 没有探活之后，「空仓库」不再是推送前的一个分支：push 自己就把它推出来，
     * 随后回读必须按**具体 ref** 认（假件按第三个参数回同一条），不是拿任意一行代理。 */
    const { io, pushes, calls, heard, remoteCalls } = harnessPush();
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(1);
    expect(remoteCalls()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(heard.join("\n")).toContain("推送后回读：回读一致");
    expect(heard.join("\n")).not.toContain("目标仓库是空的");
  });

  it("推送成功但回读不符 ⇒ 退 1，不派发（远端那条 ref 没前进到本次 HEAD）", async () => {
    const other = "b".repeat(40);
    const { io, calls, heard, remoteCalls } = harnessPush({
      remoteStdout: `${other}\trefs/heads/cnb-pr-2649\n`,
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(remoteCalls()).toBe(1);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("回读不符");
    expect(all).toContain(`remote=${other} local=${SHA}`);
    expect(all).toContain("结论：exit 1");
    expect(all).toContain("小结（判决）");
    expect(all).toContain("推了但没到位");
    expect(all).not.toContain("不是内容判据红");
    expect(mirrorReadbackKind({ text: all })).toBe("fact-red");
  });

  it("推送成功但远端没有该 ref ⇒ 退 1（推了但没到位），不拿别的 ref 冒充", async () => {
    const other = "c".repeat(40);
    /* 回的是 `refs/heads/master-old`：不许按子串认成 `refs/heads/cnb-pr-2649`。 */
    const { io, calls, heard } = harnessPush({
      remoteStdout: `${other}\trefs/heads/cnb-pr-2649-old\n`,
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(calls).toHaveLength(0);
    expect(heard.join("\n")).toContain("远端没有 refs/heads/cnb-pr-2649");
  });

  it("推送成功但回读本身没通 ⇒ 退 2（没结论，不等于通过）", async () => {
    const { io, calls, heard, remoteCalls } = harnessPush({
      remoteCode: 128,
      remoteStderr: "fatal: Authentication failed",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(remoteCalls()).toBe(1);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("回读没通");
    expect(all).toContain("结论：exit 2");
    expect(all).toContain("不是内容判据红");
    expect(all).toContain("小结（没结论（可重试；不是判据红））");
    expect(all).toContain("wire=回读没通（没结论，可重试");
    expect(all).toContain("pnpm ship --rerun-ci");
    expect(all).not.toContain("推了但没到位");
    expect(mirrorReadbackKind({ text: all })).toBe("readback-no-fact");
  });

  it("推送那一跳的回话也不许出现令牌原值（硬规则 17）", async () => {
    const { io, heard } = harnessPush({
      pushCode: 128,
      pushStderr: `fatal: Authentication failed for 'https://oauth2:${TOKEN}@github.com/x.git/'`,
    });
    await runMirror(io);
    expect(heard.join("\n")).not.toContain(TOKEN);
  });

  it("推送失败 ⇒ 退 2，且一跳都不派发", async () => {
    const { io, calls, heard } = harnessPush({ pushCode: 128 });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(calls).toHaveLength(0);
    expect(heard.some((l) => l.includes("推送本身没通"))).toBe(true);
  });

  it("派发被拒（4xx 带 body）⇒ 退 1，body 脱敏后回显", async () => {
    const { io, heard } = harnessPush({
      dispatchStatus: 401,
      dispatchBody: `{"message":"Bad credentials ${TOKEN}"}`,
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(heard.join("\n")).toContain("HTTP 401");
    expect(heard.join("\n")).not.toContain(TOKEN);
  });

  it("派发请求没跑起来（网络层）⇒ 退 2，不读成「被拒」", async () => {
    const { io } = harnessPush({ fetchThrows: true });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
  });

  it("令牌缺席 ⇒ 退 2，git 与 fetch 一次都不碰", async () => {
    const { io, pushes, calls } = harnessPush({ env: { CNB_PULL_REQUEST_IID: "2649" } });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("dry-run ⇒ 退 0，payload 打出来，但一次推送与派发都不发", async () => {
    const { io, pushes, calls, heard } = harnessPush();
    const code = await runMirror({ ...io, dryRun: true });
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(heard.join("\n")).toContain("DRY-RUN");
    expect(heard.join("\n")).toContain("cnb-pr-2649");
  });

  it("推送那一跳撞上现场 `Connection was reset` 第一次、第二次通 ⇒ 退 0（cnb-95h 那形）", async () => {
    /* 旧「探活第一次抖动、第二次通」的等价覆盖：现在抖动发生在推送这一跳，
     * 重试语义、退避读数与最终派发都与原来同强度。 */
    const { io, pushes, calls, heard, sleeps, remoteCalls } = harnessPush({
      pushResults: [
        {
          code: 128,
          stderr:
            "fatal: unable to access 'https://github.com/wuxianyuedu/comfy-app.git/': Recv failure: Connection was reset",
        },
        { code: 0 },
      ],
    });
    expect(await runMirror(io)).toBe(CODE.OK);
    expect(pushes).toHaveLength(2);
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    expect(remoteCalls()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(heard.join("\n")).toContain(`推送第 1/${PUSH_MAX_ATTEMPTS} 次没通（可重试类）`);
  });

  it("推送撞上 GitHub `Internal Server Error` 重试一次后通 ⇒ 退 0，派发照发", async () => {
    const { io, pushes, calls, heard, sleeps } = harnessPush({
      pushResults: [
        {
          code: 1,
          stderr:
            "remote: Internal Server Error\n[remote rejected] HEAD -> cnb-pr-3157 (Internal Server Error)",
        },
        { code: 0 },
      ],
    });
    expect(await runMirror(io)).toBe(CODE.OK);
    /* 首跳 + 1 次重试就通 ⇒ 只推 2 次（上限是 10 次，别把「上限」当成「必然发生」）。 */
    expect(pushes).toHaveLength(2);
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    expect(calls).toHaveLength(1);
    expect(heard.join("\n")).toContain("次没通（可重试类）");
  });

  it("推送第一次 egress 超时、第二次通 ⇒ 退 0：推与派发照发，日志留重试行与退避读数", async () => {
    /* `cnb-pe2-1k6e1uhj8` 的形态：无回话是抖动不是硬阻断 —— 换到推送这一跳，重试一次就该通。 */
    const { io, pushes, calls, heard, sleeps, remoteCalls } = harnessPush({
      pushResults: [
        { code: -1, stderr: "git push 超时（>240000 ms）：这一跳没拿到任何回话" },
        { code: 0 },
      ],
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(2);
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    expect(remoteCalls()).toBe(1);
    expect(calls).toHaveLength(1);
    const all = heard.join("\n");
    expect(all).toContain(`推送第 1/${PUSH_MAX_ATTEMPTS} 次没通（可重试类）`);
    expect(all).toContain("已推");
  });

  it("推送重试耗尽 ⇒ 退 2，整条退避阶梯吃掉，结论行照旧是三态原值", async () => {
    const down = { code: -1, stderr: "git push 超时（>240000 ms）：这一跳没拿到任何回话" };
    const { io, pushes, heard, sleeps } = harnessPush({
      /* 序列用完后假件回落到这里，仍是 egress 失败 ⇒ 上限是真的被耗尽，不是「后面几次通了」。 */
      pushCode: down.code,
      pushResults: Array.from({ length: PUSH_MAX_ATTEMPTS }, () => down),
      pushStderr: down.stderr,
    });
    const code = await runMirror(io);
    /* 重试不改变退码：耗尽了仍是「前提没落地」（2），不是「判出的红」（1）。 */
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(PUSH_MAX_ATTEMPTS);
    /* 与旧探活同值（首跳 + 9 次重试），退避阶梯整条都要吃掉 —— 不再是旧口径的
     * 「3 次 + 15s 退避 ≈ 16s 就交账」（那次改动）。 */
    expect(sleeps).toEqual(RETRY_BACKOFF_MS.slice(0, PUSH_MAX_ATTEMPTS - 1));
    const all = heard.join("\n");
    expect(all).toContain("这一跳没通");
    expect(all).toContain("结论：exit 2");
    /* `--readout` 语义不变：折的仍只是对外那一位数，三态原值上面已逐行念过。 */
    expect(exitCodeFor(code, true)).toBe(0);
    expect(exitCodeFor(code, false)).toBe(2);
  });

  it("推送撞上认证 / 仓库类失败 ⇒ 一次就交账，一次重试都不试", async () => {
    const { io, pushes, heard, sleeps, remoteCalls } = harnessPush({
      pushCode: 128,
      pushStderr: "remote: Repository not found.\nfatal: Authentication failed",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    /* 「再试一百次也一样」的回话不许消耗重试 —— 重试它只会把真问题拖慢几分钟。 */
    expect(pushes).toHaveLength(1);
    expect(sleeps).toHaveLength(0);
    expect(remoteCalls()).toBe(0);
    expect(heard.join("\n")).toContain("先去建仓库");
  });

  it("推送 egress 失败重试一次后通 ⇒ 退 0，派照常发", async () => {
    const { io, pushes, calls, heard, sleeps } = harnessPush({
      pushResults: [
        {
          code: 128,
          stderr: "Failed to connect to github.com port 443: Could not connect to server",
        },
        { code: 0 },
      ],
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(2);
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    expect(calls).toHaveLength(1);
    expect(heard.join("\n")).toContain(`推送第 1/${PUSH_MAX_ATTEMPTS} 次没通（可重试类）`);
  });

  it("推送撞上认证类失败 ⇒ 不重试：只推一次，退 2", async () => {
    const { io, pushes, heard, sleeps } = harnessPush({
      pushCode: 128,
      pushStderr: "fatal: Invalid username or token",
    });
    const code = await runMirror(io);
    /* 自 那次改动 起推送失败一律交账为「前提没落地」（2），不再判成实例红（1）。 */
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(1);
    expect(sleeps).toHaveLength(0);
    expect(heard.join("\n")).toContain("推送本身没通");
  });

  it("推送重试耗尽仍 egress ⇒ 退 2，重试行与失败明细都留账", async () => {
    /* 全程 egress（不是「挂两次就通」）：`pushCode` 让每一次都失败，才谈得上「耗尽」。
     * 自 2026-11-05 起次数上限是 10 次 + 4 分钟预算，所以这里断言的是**整条退避阶梯**
     * 都被吃掉 —— 现场要的正是「别 6s 就交账」。 */
    const { io, pushes, calls, heard, sleeps } = harnessPush({
      pushCode: 128,
      pushStderr: "Connection reset by peer",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(PUSH_MAX_ATTEMPTS);
    expect(sleeps).toEqual(RETRY_BACKOFF_MS.slice(0, PUSH_MAX_ATTEMPTS - 1));
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain(`推送第 1/${PUSH_MAX_ATTEMPTS} 次没通`);
    expect(all).toContain("推送本身没通");
    expect(all).toContain("结论：exit 2");
  });

  it("那次改动：推送那一跳吃同一份预算 ⇒ 重试超时被裁到剩余量，不再 16s 就交账", async () => {
    const down = {
      code: -1,
      stderr:
        "fatal: unable to access 'https://github.com/x/y.git/': Recv failure: Connection was reset",
    };
    const base = harnessPush({
      pushCode: down.code,
      pushResults: Array.from({ length: PUSH_MAX_ATTEMPTS }, () => down),
      pushStderr: down.stderr,
    });
    let t = 0;
    const pushOpts: Array<{ timeout?: number | undefined } | undefined> = [];
    const io = {
      ...base.io,
      now: () => t,
      runGit: (args: Array<string>, opts?: { timeout?: number | undefined }) => {
        /* 只数**内容推送**那一跳：`git lfs push` 的参数表里也有 "push"，而它排在前面
         * 且不带 timeout 注入（它自己那份预算由 pushLfsObjects 管）。 */
        if (args.includes("push") && !args.includes("lfs")) {
          pushOpts.push(opts);
        }
        return base.io.runGit(args);
      },
      /* 假时钟由退避推进：一次真墙钟都不付，但预算真的在走。 */
      sleep: (ms: number) => {
        t += ms;
        return Promise.resolve();
      },
    };
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(base.pushes).toHaveLength(PUSH_MAX_ATTEMPTS);
    expect(base.calls).toHaveLength(0);
    expect(pushOpts).toHaveLength(PUSH_MAX_ATTEMPTS);
    /* 首刀不裁（照吃 240s 单跳上限），保护「慢但活着」的那一跳。 */
    expect(pushOpts[0]).toBeUndefined();
    /* 反向验证抓手：把推送那行 `budgetMs: wireBudget()` 摘掉，这里就该是 undefined。
     * 重试刀被裁到「剩余预算」与「单跳上限」的较小者——那次改动 起预算抬到 480s，
     * 首次退避后的剩余量（475s）已超过单跳上限，故重试刀照吃 240s。 */
    expect(pushOpts[1]).toEqual({
      timeout: Math.min(PUSH_TIMEOUT_MS, PUSH_RETRY_BUDGET_MS - (RETRY_BACKOFF_MS[0] ?? 0)),
    });
    /* 预算（480s）≥ 退避阶梯累计（230s）+ 一次完整尝试（240s）：10 刀全部跑得动，
     * 收口靠 PUSH_MAX_ATTEMPTS，不再靠「最后一刀只剩最小余量」。 */
    expect(pushOpts.at(-1)).toEqual({ timeout: PUSH_TIMEOUT_MS });
    /* 整档墙钟吃满退避阶梯（230s ≳ 3min），不再是旧口径「3 次 + 15s ≈ 16s」。 */
    expect(t).toBeGreaterThanOrEqual(3 * 60_000);
  });

  it("那次改动：首刀耗时也扣同一份预算 ⇒ 慢一次就把推送重试次数收口，不另领 4 分钟", async () => {
    const base = harnessPush({
      pushCode: 128,
      pushStderr: "Connection reset by peer",
    });
    let t = 0;
    let pushes = 0;
    const io = {
      ...base.io,
      now: () => t,
      runGit: (args: Array<string>) => {
        if (args.includes("push")) {
          pushes += 1;
          /* 首刀「慢但失败」：吃满单跳上限 240s 才回话，之后每刀 60s（egress 失败）。 */
          if (pushes === 1) {
            t += PUSH_TIMEOUT_MS;
          } else {
            t += 60_000;
          }
        }
        return base.io.runGit(args);
      },
      sleep: (ms: number) => {
        t += ms;
        return Promise.resolve();
      },
    };
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    /* 首刀吃掉 240s 后，剩余预算只够 5 刀（240 + 5 + 60 + 10 + 60 + 15 + 60 + 20 + 60
     * = 470s，第 6 刀发起前只剩 10s 余量）；若另领一份预算，这里会跑满
     * PUSH_MAX_ATTEMPTS = 10 次（反向验证抓手）。 */
    expect(base.pushes.length).toBeLessThan(PUSH_MAX_ATTEMPTS);
    expect(base.heard.join("\n")).toContain("推送重试预算用尽");
  });
});
