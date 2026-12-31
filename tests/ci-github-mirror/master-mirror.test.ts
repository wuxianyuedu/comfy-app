// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：master 档：无 IID 的上下文与 runMasterMirror。
import { describe, expect, it } from "vitest";
import {
  CODE,
  DEFAULT_REPO,
  MASTER_REF,
  buildPushUrl,
  LFS_FAILURE_KINDS,
  resolveMasterContext,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  PUSH_MAX_ATTEMPTS,
  PUSH_RETRY_BUDGET_MS,
  PUSH_TIMEOUT_MS,
  RETRY_BACKOFF_MS,
} from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { runMasterMirror } from "../../scripts/ci/ci-github-mirror-master.mjs";
import { LFS_FAILURE_SHORT_ACTIONS } from "../../scripts/ci/ci-mirror-failure-report.mjs";
import { TOKEN, SHA, gitOk, harnessMaster } from "../helpers/ci-mirror-push-fixtures";

describe("resolveMasterContext（push 档：没有 IID，ref 恒为 master）", () => {
  it("令牌缺席 ⇒ 不通过，并点名缺什么", () => {
    const got = resolveMasterContext({ env: {}, runGit: gitOk });
    expect(got.ok).toBe(false);
    if (got.ok) {
      throw new Error("unreachable：ok=false 已由上一行断言");
    }
    expect(got.reasons.join("\n")).toContain("GITHUB_MIRROR_TOKEN");
  });

  it("HEAD 取不到 ⇒ 不通过", () => {
    const got = resolveMasterContext({
      env: { GITHUB_MIRROR_TOKEN: TOKEN },
      runGit: () => ({ code: 128, stderr: "not a repo", stdout: "" }),
    });
    expect(got.ok).toBe(false);
  });

  it("齐了 ⇒ ok：ref 恒为 master（不读 IID），repo 可被 GITHUB_MIRROR_REPO 覆盖", () => {
    const got = resolveMasterContext({ env: { GITHUB_MIRROR_TOKEN: TOKEN }, runGit: gitOk });
    expect(got).toMatchObject({ headSha: SHA, ok: true, ref: MASTER_REF, repo: DEFAULT_REPO });
    const overridden = resolveMasterContext({
      env: { GITHUB_MIRROR_REPO: "other/repo", GITHUB_MIRROR_TOKEN: TOKEN },
      runGit: gitOk,
    });
    expect(overridden).toMatchObject({ ok: true, repo: "other/repo" });
  });
});

describe("runMasterMirror（推送 + 回读，没有派发那一跳）", () => {
  it("LFS 核对失败 ⇒ 小结也念核对回话，不落到「其他 / git-lfs 原话」（那次改动 同批）", async () => {
    const { heard, io } = harnessMaster({
      fetchImpl: () => Promise.reject(new TypeError("fetch failed")),
      lfsJsonStdout: JSON.stringify({ files: [{ oid: "a".repeat(64), size: 1 }] }),
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    const last = heard.at(-1) ?? "";
    expect(last.startsWith("[mirror-master] 小结（判决）：")).toBe(true);
    expect(last).toContain("LFS=败（类别：LFS 核对没通过）");
    expect(last).not.toContain(LFS_FAILURE_SHORT_ACTIONS.OTHER);
    expect(last).toContain("fetch failed");
  });

  it("推成 ⇒ 退 0；--force 打到 refs/heads/master，且日志里没有任何「已派发」", async () => {
    const { heard, io, pushes } = harnessMaster();
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes[0]?.[0]).toBe("-c");
    expect(pushes[0]?.[1]).toBe("core.hooksPath=");
    expect(pushes[0]).toContain("--force");
    expect(pushes[0]).toContain(`HEAD:refs/heads/${MASTER_REF}`);
    expect(pushes[0]).toContain(buildPushUrl(DEFAULT_REPO, TOKEN));
    expect(heard.some((l) => l.includes("已推") && l.includes(MASTER_REF))).toBe(true);
    /* schedule 那一族（daily / package-desktop）跑默认分支，推完即就位 ——
     * 多一句「已派发」就是冒充 PR 那一格的出勤（check-mirror-attendance 只认 [mirror]）。 */
    expect(heard.join("\n")).not.toContain("已派发");
    expect(heard.every((l) => l.startsWith("[mirror-master]"))).toBe(true);
  });

  it("推送那一跳被拒 ⇒ 退 2，一次推已发、回读不发", async () => {
    const { heard, io, pushes, remoteCalls } = harnessMaster({
      pushCode: 128,
      pushStderr: "remote: Repository not found.\nfatal: Authentication failed",
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(1);
    /* 前闸读了一次（读到的远端 = 本地 HEAD ⇒ 照推），推送后的回读没有发生。 */
    expect(remoteCalls()).toBe(1);
    expect(heard.join("\n")).toContain("先去建仓库");
    expect(heard.join("\n")).toContain("[mirror-master] 结论：exit 2");
  });

  it("目标仓库是空的（首次推送）⇒ 不短路，推后回读一致照常收尾", async () => {
    const { heard, io, pushes, remoteCalls } = harnessMaster();
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(1);
    /* 前闸一发 + 推送后回读一发。 */
    expect(remoteCalls()).toBe(2);
    expect(heard.join("\n")).toContain("[mirror-master] 推送后回读：回读一致");
    expect(heard.join("\n")).not.toContain("目标仓库是空的");
  });

  it("推送失败 ⇒ 退 2；硬规则 17：回显里不许出现令牌原值", async () => {
    const { heard, io } = harnessMaster({ pushCode: 128 });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    const all = heard.join("\n");
    expect(all).toContain("[mirror-master] 推送本身没通");
    expect(all).not.toContain(TOKEN);
    expect(all).toContain("***");
  });

  it("master 档回读不符 ⇒ 退 1，前缀仍是 [mirror-master]", async () => {
    const other = "d".repeat(40);
    const { heard, io } = harnessMaster({
      remoteStdout: `${other}\trefs/heads/${MASTER_REF}\n`,
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(heard.join("\n")).toContain("[mirror-master] 结论：exit 1");
    expect(heard.join("\n")).toContain("回读不符");
  });

  it("master 档回读没通 ⇒ 退 2，没结论不等于通过", async () => {
    const { heard, io, remoteCalls } = harnessMaster({
      remoteCode: 128,
      remoteStderr: "fatal: Authentication failed",
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    /* 前闸那一发（读不到 ⇒ 闸不可用照推）+ 推送后回读那一发（也没通）。 */
    expect(remoteCalls()).toBe(2);
    const all = heard.join("\n");
    expect(all).toContain("[mirror-master] 结论：exit 2");
    expect(all).toContain("回读没通");
    expect(all).toContain("不是内容判据红");
    expect(all).toContain("[mirror-master] 小结（没结论（可重试；不是判据红））");
    expect(all).not.toContain("推了但没到位");
  });

  /* ── 那次改动：推送前的远端更新闸（只挂在 master 档） ─────────────────── */

  it("前闸：远端是本次 HEAD 的后代（远端更新）⇒ 拒推，双 sha 在场，一次 push 都不发", async () => {
    const ahead = "e".repeat(40);
    const { heard, io, pushes, remoteCalls } = harnessMaster({
      remoteStdout: `${ahead}\trefs/heads/${MASTER_REF}\n`,
      remoteIsAncestor: false,
      headIsAncestor: true,
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(pushes).toHaveLength(0);
    /* 只读了闸那一发；没有推送，也就没有推送后的回读。 */
    expect(remoteCalls()).toBe(1);
    const all = heard.join("\n");
    expect(all).toContain(`remote=${ahead}`);
    expect(all).toContain(`local=${SHA}`);
    expect(all).toContain("远端比本次 HEAD 更新");
    expect(all).toContain("[mirror-master] 结论：exit 1");
  });

  it("前闸：远端与本次 HEAD 分叉 ⇒ 拒推（强推会丢掉远端那侧的提交）", async () => {
    const other = "f".repeat(40);
    const { heard, io, pushes } = harnessMaster({
      remoteStdout: `${other}\trefs/heads/${MASTER_REF}\n`,
      remoteIsAncestor: false,
      headIsAncestor: false,
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(pushes).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("已分叉");
    expect(all).toContain(`remote=${other}`);
    expect(all).toContain(`local=${SHA}`);
    expect(all).toContain("[mirror-master] 结论：exit 1");
  });

  it("前闸：完整克隆下远端 sha 本地不存在 ⇒ 必不是祖先，拒推", async () => {
    const other = "a".repeat(40);
    const { heard, io, pushes } = harnessMaster({
      localHasRemote: false,
      remoteStdout: `${other}\trefs/heads/${MASTER_REF}\n`,
      shallow: false,
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(pushes).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("远端有本地没有的提交");
    expect(all).toContain(`remote=${other}`);
    expect(all).toContain("[mirror-master] 结论：exit 1");
  });

  it("前闸：shallow 检出 ⇒ 按「闸不可用」放行，照推（本地缺对象不构成证据）", async () => {
    const other = "b".repeat(40);
    const { heard, io, pushes } = harnessMaster({
      localHasRemote: false,
      remoteResults: [
        { code: 0, stdout: `${other}\trefs/heads/${MASTER_REF}\n` },
        { code: 0, stdout: `${SHA}\trefs/heads/${MASTER_REF}\n` },
      ],
      shallow: true,
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(1);
    expect(heard.join("\n")).toContain("闸不可用");
    expect(heard.join("\n")).toContain("照推");
  });

  it("前闸：ls-remote 读不到 ⇒ 只念「闸不可用」并照推，不重试、不占推送预算", async () => {
    const { heard, io, pushes, sleeps } = harnessMaster({
      remoteResults: [
        { code: 128, stderr: "fatal: unable to access: Could not resolve host" },
        { code: 0, stdout: `${SHA}\trefs/heads/${MASTER_REF}\n` },
      ],
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(1);
    /* 闸是单发：读失败不进退避阶梯，一次 sleep 都不付。 */
    expect(sleeps).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("闸不可用");
    expect(all).toContain("ls-remote 没通");
    expect(all).toContain("照推");
  });

  it("前闸：远端 ref 不存在（首次推送）⇒ 照推", async () => {
    const { heard, io, pushes } = harnessMaster({
      remoteResults: [
        { code: 0, stdout: "" },
        { code: 0, stdout: `${SHA}\trefs/heads/${MASTER_REF}\n` },
      ],
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(1);
    expect(heard.join("\n")).toContain("首次推送");
    expect(heard.join("\n")).toContain("照推");
  });

  it("前闸：远端与本次 HEAD 相等 / 落后 ⇒ 照推（0 次拒推）", async () => {
    /* 相等：默认假件就回本次 HEAD，照推（0 对象）。 */
    const equal = harnessMaster();
    expect(await runMasterMirror(equal.io)).toBe(CODE.OK);
    expect(equal.pushes).toHaveLength(1);
    expect(equal.heard.join("\n")).toContain("前闸：远端与本次 HEAD 相等");

    /* 落后：远端 sha 在本地、且是 HEAD 的祖先 ⇒ 照推（这次推才是前进）。 */
    const behind = "c".repeat(40);
    const older = harnessMaster({
      remoteResults: [
        { code: 0, stdout: `${behind}\trefs/heads/${MASTER_REF}\n` },
        { code: 0, stdout: `${SHA}\trefs/heads/${MASTER_REF}\n` },
      ],
    });
    expect(await runMasterMirror(older.io)).toBe(CODE.OK);
    expect(older.pushes).toHaveLength(1);
    expect(older.heard.join("\n")).toContain("落后于本次 HEAD");
    expect(older.heard.join("\n")).not.toContain("拒推");
  });

  it("令牌缺席 ⇒ 退 2，git 一次都不碰", async () => {
    const { heard, io, pushes } = harnessMaster({ env: {} });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(0);
    expect(heard.join("\n")).toContain("GITHUB_MIRROR_TOKEN");
  });

  it("dry-run ⇒ 退 0，计划打出来，但一次推送都不发", async () => {
    const { heard, io, pushes } = harnessMaster();
    const code = await runMasterMirror({ ...io, dryRun: true });
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(0);
    expect(heard.join("\n")).toContain("DRY-RUN");
    expect(heard.join("\n")).toContain(MASTER_REF);
  });

  it("与 PR 格同一套韧性：推送那一跳 egress 重试后通 ⇒ 退 0，前缀是 [mirror-master]", async () => {
    const { heard, io, pushes, sleeps, remoteCalls } = harnessMaster({
      pushResults: [
        { code: -1, stderr: "git push 超时（>240000 ms）：这一跳没拿到任何回话" },
        { code: 0 },
      ],
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(pushes).toHaveLength(2);
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    /* 前闸一发 + 推送后回读一发（闸不占推送重试预算，所以退避表仍只有推送那一跳）。 */
    expect(remoteCalls()).toBe(2);
    expect(heard.every((l) => l.startsWith("[mirror-master]"))).toBe(true);
    expect(heard.join("\n")).toContain(
      `[mirror-master] 推送第 1/${PUSH_MAX_ATTEMPTS} 次没通（可重试类）`,
    );
  });

  it("与 PR 格同一套韧性：推送认证类失败不重试、egress 重试耗尽退 2", async () => {
    const auth = harnessMaster({ pushCode: 128, pushStderr: "fatal: Invalid username or token" });
    expect(await runMasterMirror(auth.io)).toBe(CODE.NO_FACT);
    expect(auth.pushes).toHaveLength(1);
    expect(auth.sleeps).toHaveLength(0);
    expect(auth.heard.join("\n")).toContain("[mirror-master] 推送本身没通");

    /* 全程 egress（同 PR 档那条）：整条退避阶梯都要被吃掉，退码仍是「前提没落地」。 */
    const eg = harnessMaster({ pushCode: 128, pushStderr: "Connection timed out" });
    expect(await runMasterMirror(eg.io)).toBe(CODE.NO_FACT);
    expect(eg.pushes).toHaveLength(PUSH_MAX_ATTEMPTS);
    expect(eg.sleeps).toEqual(RETRY_BACKOFF_MS.slice(0, PUSH_MAX_ATTEMPTS - 1));
    expect(eg.heard.join("\n")).toContain("[mirror-master] 推送本身没通");
    expect(eg.heard.join("\n")).toContain("[mirror-master] 结论：exit 2");
  });

  it("master 档同样跑 LFS 第二跳：daily / 桌包的 checkout 也开 lfs:true，前缀是 [mirror-master]", async () => {
    /* master 这一推服务的对象是 GitHub 侧的 schedule（daily / package-desktop）——
     * 它们的 checkout 同样开 `lfs: true`，对象不在就是同一格假红。 */
    const { heard, io, lfsPushes } = harnessMaster();
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.OK);
    expect(lfsPushes).toHaveLength(1);
    expect(lfsPushes[0]).toContain("lfs");
    expect(lfsPushes[0]).not.toContain("--all");
    expect(heard.some((l) => l.startsWith("[mirror-master]") && l.includes("LFS 推送：通"))).toBe(
      true,
    );
  });

  it("master 档 LFS 推送失败 ⇒ 退 1，与 PR 档同一族话术", async () => {
    const { heard, io, lfsPushes } = harnessMaster({
      lfsCode: 1,
      lfsStderr: "batch response: This repository is over its data quota.",
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(lfsPushes).toHaveLength(1);
    const all = heard.join("\n");
    expect(all).toContain("[mirror-master] LFS 推送失败");
    expect(all).toContain("Billing");
  });

  it("master 档 LFS 失败 ⇒ 收尾小结在结尾，前缀仍是 [mirror-master]，不冒充派发", async () => {
    const { heard, io } = harnessMaster({
      lfsCode: 1,
      lfsStderr: "exit status 1\nError getting local refs.",
    });
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.FAIL);
    const last = heard.at(-1) ?? "";
    expect(last.startsWith("[mirror-master] 小结（判决）：")).toBe(true);
    expect(last).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.LOCAL_REFS}）`);
    expect(last).not.toContain("派发=");
    /* 类别行与结尾小结**两处都有**：翻到结尾不必回滚，翻不到结尾也能读到类。 */
    expect(heard.join("\n")).toContain(`类别=${LFS_FAILURE_KINDS.LOCAL_REFS}`);
  });

  it("那次改动：master 档推送那一跳同样吃这份预算（两档不漂移）", async () => {
    const down = {
      code: -1,
      stderr: "git push 超时（>240000 ms）：这一跳没拿到任何回话",
    };
    const base = harnessMaster({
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
      sleep: (ms: number) => {
        t += ms;
        return Promise.resolve();
      },
    };
    const code = await runMasterMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    /* LFS 先行（与 PR 档同一顺序）：它先跑通，refs 那一跳再按重试阶梯吃满。 */
    expect(base.pushes).toHaveLength(PUSH_MAX_ATTEMPTS);
    expect(base.lfsPushes).toHaveLength(1);
    /* 与 PR 档同一组读数：首刀不裁、重试刀裁到「剩余预算与单跳上限的较小者」
     * （那次改动 起预算 480s，首次退避后的剩余量 475s 已超单跳上限 ⇒ 照吃 240s）。
     * 把 master 档推送的 `budgetMs: wireBudget()` 摘掉，这几条就会红。 */
    expect(pushOpts[0]).toBeUndefined();
    expect(pushOpts[1]).toEqual({
      timeout: Math.min(PUSH_TIMEOUT_MS, PUSH_RETRY_BUDGET_MS - (RETRY_BACKOFF_MS[0] ?? 0)),
    });
    expect(pushOpts.at(-1)).toEqual({ timeout: PUSH_TIMEOUT_MS });
    expect(base.heard.every((l) => l.startsWith("[mirror-master]"))).toBe(true);
  });
});
