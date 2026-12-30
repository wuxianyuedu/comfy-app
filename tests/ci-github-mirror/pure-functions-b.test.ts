// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：纯函数（下）：远端探测话术、超时预算、egress 判别、重试。
import { describe, expect, it } from "vitest";
import {
  CODE,
  classifyLfsPushFailure,
  dispatchPayload,
  exitCodeFor,
  explainLfsPushFailure,
  explainRemoteProbeFailure,
  gitSubcommand,
  gitTimeoutFor,
  isEgressFailure,
  LFS_FAILURE_KINDS,
  lfsPushArgs,
  MIRROR_REMOTE_NAME,
  mirrorRefFor,
  pushArgs,
  runGitWithRetry,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  LFS_PUSH_RETRY_BUDGET_MS,
  PUSH_MAX_ATTEMPTS,
  PUSH_RETRY_BUDGET_MS,
  PUSH_TIMEOUT_MS,
  REMOTE_READ_TIMEOUT_MS,
  RETRY_BACKOFF_MS,
  RETRY_MIN_ATTEMPT_MS,
  VERIFY_MAX_ATTEMPTS,
  VERIFY_RETRY_BUDGET_MS,
} from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { createWireBudget } from "../../scripts/ci/ci-mirror-wire-budget.mjs";
import { MANUAL_PR_MARKER } from "../../scripts/ci/ci-mirror-payload.mjs";
import {
  isTransientRemoteFailure,
  shouldRetryGitFailure,
} from "../../scripts/ci/ci-mirror-failure-report.mjs";
import { SHA } from "../helpers/ci-mirror-push-fixtures";

describe("纯函数" + " · 第 2 段", () => {
  it("explainRemoteProbeFailure：5xx 瞬时那一族不吞进 ref 被拒，仍走通用兜底", () => {
    /* 服务端瞬时错与 ruleset 拦截的下一动作不同（重试 vs 查保护规则），不许混成一族。 */
    const readout = explainRemoteProbeFailure(
      "remote: Internal Server Error\n ! [remote rejected] HEAD -> cnb-pr-5537 (failed)",
    );
    expect(readout).toContain("现场拿真值在本地");
    expect(readout).not.toContain("这一条 ref 被拒");
  });

  it("gitTimeoutFor：网络两跳各给一个数，本地那跳不限", () => {
    expect(gitTimeoutFor(["ls-remote", "https://github.com/x/y"])).toBe(REMOTE_READ_TIMEOUT_MS);
    /* 推送那一跳的参数表以 `-c core.hooksPath=` 开头 ⇒ 子命令不在 args[0] 上。按 args[0] 判
     * 会给出一份**不限时**的推送，而「限时的缺席」不会红，只会退回吃平台外框那一刀的旧形态。 */
    expect(gitSubcommand(pushArgs("https://oauth2:t@github.com/x/y", "refs/heads/cnb-pr-1"))).toBe(
      "push",
    );
    expect(gitTimeoutFor(pushArgs("https://oauth2:t@github.com/x/y", "refs/heads/cnb-pr-1"))).toBe(
      PUSH_TIMEOUT_MS,
    );
    expect(gitTimeoutFor(["rev-parse", "HEAD"])).toBeUndefined();
    /* 远端读单次上限 2026-11-02 从 15s 放宽到 30s：`cnb-pe2-1k6e1uhj8` 连续两跑 15s 无回话、
     * 同日 19:47 同 runner 却通过 —— 15s 把「慢但活着」的抖动截成了「没通」。 */
    expect(REMOTE_READ_TIMEOUT_MS).toBe(30_000);
    /* 那次改动：推送前不再有探活，推送第一刀就是这一格唯一的网络写入口；回读另领
     * 60s 预算（VERIFY_RETRY_BUDGET_MS），不占推送预算。wire 预算 480s +
     * LFS 预算 300s + 回读 60s = 840s 仍落在 15m 外框内（预算翻倍后外框 10m → 15m）。 */
    expect(VERIFY_MAX_ATTEMPTS).toBe(3);
    expect(VERIFY_RETRY_BUDGET_MS).toBe(60_000);
    expect(PUSH_RETRY_BUDGET_MS + LFS_PUSH_RETRY_BUDGET_MS + VERIFY_RETRY_BUDGET_MS).toBeLessThan(
      15 * 60_000,
    );
    expect(PUSH_RETRY_BUDGET_MS + PUSH_TIMEOUT_MS).toBeLessThan(15 * 60_000);
  });

  it("createWireBudget：一个起点、后续跳取剩余量，用尽后不为负（那次改动）", () => {
    let t = 1000;
    const budget = createWireBudget(() => t);
    /* 推送第一刀那一刻起算：满额。 */
    expect(budget()).toBe(PUSH_RETRY_BUDGET_MS);
    /* 首刀花掉的时间要在重试里被扣掉，而不是再领一份 240s。 */
    t += 200_000;
    expect(budget()).toBe(PUSH_RETRY_BUDGET_MS - 200_000);
    /* 超过窗口也不许给出负数（runGitWithRetry 按「低于一次尝试就不再发起」收口）。 */
    t += 600_000;
    expect(budget()).toBe(0);
  });

  it("推送重试窗口：瞬时失败也要试满 3–5 分钟，不是 6s 就交账（2026-11-05 现场）", () => {
    /* 现场那一形：`Recv failure: Connection was reset` 一次只要 0.3s，旧口径「2 次 + 5s 退避」
     * ⇒ 整格 6s 收工，读起来就是「才 1.2 分钟就失败」。新口径的时长由退避阶梯攒出来。 */
    const ladder = RETRY_BACKOFF_MS.slice(0, PUSH_MAX_ATTEMPTS - 1);
    /* 表比次数短时 runGitWithRetry 按末项补齐，所以这里也要按次数补齐再求和。 */
    const waits = Array.from(
      { length: PUSH_MAX_ATTEMPTS - 1 },
      (_v, i) => ladder[i] ?? ladder.at(-1)!,
    );
    const total = waits.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeGreaterThanOrEqual(3 * 60_000);
    /* 也不能超过预算 —— 否则后几次退避只是账面上的数，实际到点就被预算拦下。 */
    expect(total).toBeLessThanOrEqual(PUSH_RETRY_BUDGET_MS);
    /* 预算里还要留得下一次完整尝试，否则「试满」是假的。 */
    expect(PUSH_RETRY_BUDGET_MS - total).toBeGreaterThanOrEqual(RETRY_MIN_ATTEMPT_MS);
  });

  it("推送预算真的会咬：挂住的那一跳不叠加成第二刀 240s，到点就按最后一次交账", async () => {
    /* 假时钟：一次尝试「挂」满 200s 才回话。旧口径（2 × 240s）下这一形能连着付两刀；
     * 有预算之后，第二刀发起前就得先问「剩下的够不够一次尝试」。 */
    let t = 0;
    const heard: Array<string> = [];
    const result = await runGitWithRetry(
      pushArgs("https://oauth2:t@github.com/x/y", "refs/heads/cnb-pr-1"),
      {
        budgetMs: PUSH_RETRY_BUDGET_MS,
        label: "推送",
        log: (line: string) => heard.push(line),
        maxAttempts: PUSH_MAX_ATTEMPTS,
        now: () => t,
        prefix: "mirror",
        runGit: () => {
          t += 200_000;
          return { code: 128, stderr: "Connection reset by peer", stdout: "" };
        },
        sleep: (ms: number) => {
          t += ms;
          return Promise.resolve();
        },
      },
    );
    expect(result.code).toBe(128);
    /* 预算 480s（那次改动）：挂 200s 一刀 → 5s 退避 → 再挂 200s → 10s 退避 → 还剩
     * 65s 够第三刀（同样被 200s 吃掉）⇒ 第 4 刀发起前预算见底，按最后一次交账。 */
    expect(result.attempts).toBe(3);
    expect(heard.join("\n")).toContain("重试预算用尽");
    /* 整档墙钟不超过预算 —— 这是「预算」与「次数」之外真正承重的那一条。 */
    expect(t).toBeLessThanOrEqual(PUSH_RETRY_BUDGET_MS + 200_000);
  });

  it("预算只裁重试、不裁首刀：LFS 首跳仍吃 240s，预算充足时重试也以单跳上限封顶", async () => {
    /* 反控制：LFS 预算 300s 若把首刀裁到预算，一次「慢但正常」的对象上传会被掐死。
     * 这里用假时钟钉死剩余量，逐次记下传给 git 执行器的超时参数。 */
    const seen: Array<{ timeout?: number | undefined } | undefined> = [];
    const result = await runGitWithRetry(lfsPushArgs(MIRROR_REMOTE_NAME), {
      budgetMs: LFS_PUSH_RETRY_BUDGET_MS,
      label: "LFS 推送",
      log: () => undefined,
      maxAttempts: 2,
      now: () => 0,
      prefix: "mirror",
      runGit: (_args: Array<string>, opts?: { timeout?: number | undefined }) => {
        seen.push(opts);
        return { code: 128, stderr: "Connection reset by peer", stdout: "" };
      },
      sleep: () => Promise.resolve(),
    });
    expect(result.attempts).toBe(2);
    expect(seen[0]).toBeUndefined();
    expect(seen[1]).toEqual({
      timeout: Math.min(PUSH_TIMEOUT_MS, LFS_PUSH_RETRY_BUDGET_MS - RETRY_BACKOFF_MS[0]!),
    });
  });

  it("LFS 首刀挂满 240s 超时后仍会发起重试（预算盖过超时刀 + 退避 + 最小尝试）", async () => {
    expect(LFS_PUSH_RETRY_BUDGET_MS).toBeGreaterThanOrEqual(
      PUSH_TIMEOUT_MS + RETRY_BACKOFF_MS[0]! + RETRY_MIN_ATTEMPT_MS,
    );
    let t = 0;
    const seen: Array<{ timeout?: number | undefined } | undefined> = [];
    const sleeps: Array<number> = [];
    const result = await runGitWithRetry(lfsPushArgs(MIRROR_REMOTE_NAME), {
      budgetMs: LFS_PUSH_RETRY_BUDGET_MS,
      label: "LFS 推送",
      log: () => undefined,
      maxAttempts: 2,
      now: () => t,
      prefix: "mirror",
      runGit: (_args: Array<string>, opts?: { timeout?: number | undefined }) => {
        seen.push(opts);
        if (seen.length === 1) {
          t += opts?.timeout ?? PUSH_TIMEOUT_MS;
          return {
            code: -1,
            stderr: `git lfs 超时（>${String(PUSH_TIMEOUT_MS)} ms）：这一跳没拿到任何回话 —— 是没通，不是判出的红`,
            stdout: "",
          };
        }
        return { code: 0, stderr: "", stdout: "Uploading LFS objects: 100% (1/1), 8.6 MB" };
      },
      sleep: (ms: number) => {
        sleeps.push(ms);
        t += ms;
        return Promise.resolve();
      },
    });
    expect(result.code).toBe(0);
    expect(result.attempts).toBe(2);
    expect(seen[0]).toBeUndefined();
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
    expect(seen[1]).toEqual({
      timeout: LFS_PUSH_RETRY_BUDGET_MS - PUSH_TIMEOUT_MS - RETRY_BACKOFF_MS[0]!,
    });
  });

  it("isEgressFailure：egress 那组判据与话术函数同源，认证 / 仓库类不认", () => {
    expect(isEgressFailure("Failed to connect to github.com port 443 after 21114 ms")).toBe(true);
    expect(isEgressFailure("git ls-remote 超时（>30000 ms）：这一跳没拿到任何回话")).toBe(true);
    expect(isEgressFailure("fatal: unable to access: Could not resolve host")).toBe(true);
    /* 那次改动：GA 桌包回传 CNB 的二进制 PUT 撞的是 Node fetch 自己掐断的那一形，
     * 既不是 HTTP 应答也不是 git 措辞 —— 旧正则不认，超时一次就交账、不重试。 */
    expect(isEgressFailure("TimeoutError: The operation was aborted due to timeout")).toBe(true);
    expect(isEgressFailure("PUT 网络层没跑起来：TimeoutError: 操作超时")).toBe(true);
    /* 这三类「再试一百次也一样」⇒ 不许消耗重试（文件头第 8 条）。 */
    expect(isEgressFailure("remote: Repository not found.\nfatal: Authentication failed")).toBe(
      false,
    );
    expect(isEgressFailure("fatal: Invalid username or token")).toBe(false);
    expect(isEgressFailure("remote: Repository access blocked")).toBe(false);
  });

  it("现场四种失败原话：egress 三形认、远端 5xx 只进重试面不进话术", () => {
    /* 2026-11-04 三跑「重试=0 次」的现场原话，逐字取自镜像格日志。 */
    const reset =
      "fatal: unable to access 'https://github.com/wuxianyuedu/comfy-app.git/': Recv failure: Connection was reset";
    const schannel =
      "fatal: unable to access 'https://github.com/wuxianyuedu/comfy-app.git/': schannel: server closed abruptly (missing close_notify)";
    expect(isEgressFailure(reset)).toBe(true);
    expect(isEgressFailure(schannel)).toBe(true);
    /* 话术跟着纠偏：不再被念成「令牌活不活」（出勤读数因此从 token-scope 回 egress）。 */
    expect(explainRemoteProbeFailure(reset)).toContain("这一跳没通");
    expect(explainRemoteProbeFailure(reset)).not.toContain("令牌活不活");

    const fiveHundred =
      "remote: Internal Server Error\n[remote rejected] HEAD -> cnb-pr-3157 (Internal Server Error)";
    /* 服务端 500 到了 GitHub，不是节点出网：话术不认它，重试认它。 */
    expect(isEgressFailure(fiveHundred)).toBe(false);
    expect(isTransientRemoteFailure(fiveHundred)).toBe(true);
    expect(shouldRetryGitFailure(fiveHundred)).toBe(true);
    expect(shouldRetryGitFailure(reset)).toBe(true);
    /* 反控制：认证 / 仓库三族在放宽后的重试面里仍一次都不试。 */
    for (const text of [
      "remote: Repository not found.\nfatal: Authentication failed",
      "fatal: Invalid username or token",
      "remote: Repository access blocked",
    ]) {
      expect(shouldRetryGitFailure(text)).toBe(false);
    }
  });

  it("git-lfs batch 的 Go 服务端 5xx 话术：Server error ... from HTTP 502 认瞬时错、可重试（那次改动）", () => {
    /* 现场 PR 那次改动 两跑（`cnb-c7d-1k89n2806` / `cnb-8on-1k89nbiul`）的原话：
     * git-lfs 的 batch response 是 Go 的 `Server error &{...}s(MISSING) from HTTP 502`，
     * 既不是 `Internal Server Error`、也没有 `remote: HTTP 5xx` 前缀 —— 旧正则一条都不
     * 命中，于是上游 502 被念成「类别=其他 / 重试 0 次」、一跳交账、不派发。 */
    const upstream502 = "batch response: Fatal error: Server error &{...}s(MISSING) from HTTP 502";
    /* 正控：同一事实源的两个消费面（重试决策 + 话术分类）都认这一形。 */
    expect(isTransientRemoteFailure(upstream502)).toBe(true);
    expect(shouldRetryGitFailure(upstream502)).toBe(true);
    /* 它不是 egress（包到了 GitHub，是服务端没接住），话术不许念成节点出网。 */
    expect(isEgressFailure(upstream502)).toBe(false);
    /* 5xx 的各形态都认，措辞里的 `&{...}` 任意内容不挡 `from HTTP 5xx`。 */
    for (const shape of [
      "batch response: Server error &{Message:x RequestID:y} from HTTP 500",
      "batch response: Fatal error: Server error &{...} from HTTP 503",
    ]) {
      expect(isTransientRemoteFailure(shape)).toBe(true);
      expect(shouldRetryGitFailure(shape)).toBe(true);
    }
    /* 反控：只认 5xx，认证 / 配额 / 仓库不存在仍一次都不重试。 */
    for (const text of [
      "remote: HTTP 401 Unauthorized",
      "batch response: This repository is over its data quota. (402 Payment Required)",
      "batch request: Repository or object not found: exit status 404",
      "Server error &{...} from HTTP 200 ok",
    ]) {
      expect(isTransientRemoteFailure(text)).toBe(false);
      expect(shouldRetryGitFailure(text)).toBe(false);
    }
  });

  it("runGitWithRetry：git-lfs 的上游 502 不再单次即弃（那次改动）", async () => {
    const heard: Array<string> = [];
    let calls = 0;
    const ctx = (stderr: string) => ({
      budgetMs: LFS_PUSH_RETRY_BUDGET_MS,
      label: "LFS 推送",
      log: (line: string) => {
        heard.push(line);
      },
      maxAttempts: 2,
      now: () => 0,
      prefix: "mirror",
      runGit: () => {
        calls += 1;
        return calls === 1
          ? { code: 128, stderr, stdout: "" }
          : { code: 0, stderr: "", stdout: "" };
      },
      sleep: () => Promise.resolve(),
    });
    const args = lfsPushArgs(MIRROR_REMOTE_NAME);
    const retried = await runGitWithRetry(
      args,
      ctx("batch response: Fatal error: Server error &{...}s(MISSING) from HTTP 502"),
    );
    expect(retried.attempts).toBe(2);
    expect(retried.code).toBe(0);
    expect(heard.join("\n")).toContain("可重试类");
  });

  /* git-lfs 是 Go 写的，batch 请求不经 git / curl，回话是 Go net 包在 Winsock / POSIX
   * 那一层抛的措辞。这一族与上面「Recv failure / schannel」讲的是同一件事，但一个字
   * 都对不上；漏认的现场是 LFS 那一跳「重试=1 次」、类别念成「其他」（PR 那次改动 首跑
   * `cnb-dto-1k6tb0h72`）。判据补在 ci-mirror-failure-report.mjs，这里钉住它三个消费面
   * 同源：话术、重试、LFS 失败分类。 */
  it("git-lfs / Go net 的 TCP connect 超时：现场原话认 egress、可重试、分类 EGRESS（那次改动）", () => {
    const windowsConnectTimeout =
      'batch response: Post "https://oauth2:***@github.com/x/y.git/info/lfs/objects/batch": dial tcp 20.205.243.166:443: connectex: A connection attempt failed because the connected party did not properly respond after a period of time, or established connection failed because connected host has failed to respond.';
    expect(isEgressFailure(windowsConnectTimeout)).toBe(true);
    expect(shouldRetryGitFailure(windowsConnectTimeout)).toBe(true);
    expect(explainRemoteProbeFailure(windowsConnectTimeout)).toContain("这一跳没通");

    const classified = classifyLfsPushFailure(windowsConnectTimeout);
    expect(classified.kind).toBe("EGRESS");
    expect(classified.label).toBe(LFS_FAILURE_KINDS.EGRESS);
    expect(classified.next).toContain("节点侧");
    expect(classified.short).toContain("DNS");
    /* evidence 是最后一条非空行、按 160 字截断：现场这一整行比它长，逐字对拍。 */
    expect(classified.evidence).toBe(windowsConnectTimeout.slice(0, 160));
    expect(explainLfsPushFailure(windowsConnectTimeout)).toContain(
      `类别=${LFS_FAILURE_KINDS.EGRESS}`,
    );
  });

  it("Go net 的 POSIX / DNS / Winsock 形态都在 egress 面，认证 / 配额 / 仓库不存在仍不认（那次改动）", () => {
    const goNetShapes = [
      "batch response: dial tcp 20.205.243.166:443: connectex: A connection attempt failed",
      "batch response: dial tcp 20.205.243.166:443: connectex: No connection could be made because the target machine actively refused it",
      "batch response: dial tcp 20.205.243.166:443: i/o timeout",
      "batch response: dial tcp 20.205.243.166:443: connect: connection refused",
      "batch response: dial tcp: lookup github.com on 10.0.0.1:53: no such host",
    ];
    for (const shape of goNetShapes) {
      expect(isEgressFailure(shape)).toBe(true);
      expect(shouldRetryGitFailure(shape)).toBe(true);
      expect(classifyLfsPushFailure(shape).kind).toBe("EGRESS");
    }
    /* 反控制：这三族「再试一百次也一样」，判据补形之后不许被顺带认成出网问题。 */
    const nonEgress: Array<[string, string]> = [
      ["fatal: Authentication failed for 'https://github.com/x/y.git/'", "AUTH"],
      ["batch response: This repository is over its data quota. (402 Payment Required)", "QUOTA"],
      ["batch request: Repository or object not found: exit status 404", "LFS_DISABLED"],
    ];
    for (const [text, kind] of nonEgress) {
      expect(isEgressFailure(text)).toBe(false);
      expect(shouldRetryGitFailure(text)).toBe(false);
      expect(classifyLfsPushFailure(text).kind).toBe(kind);
    }
  });

  it("runGitWithRetry：Go net connect 超时不再单次即弃，认证仍一次交账（那次改动）", async () => {
    const heard: Array<string> = [];
    let calls = 0;
    /* 首刀给指定回话、第二刀通：只判「有没有发起第 2 次」，不碰预算 / 退避阶梯。 */
    const ctx = (stderr: string) => ({
      budgetMs: LFS_PUSH_RETRY_BUDGET_MS,
      label: "LFS 推送",
      log: (line: string) => {
        heard.push(line);
      },
      maxAttempts: 2,
      now: () => 0,
      prefix: "mirror",
      runGit: () => {
        calls += 1;
        return calls === 1
          ? { code: 128, stderr, stdout: "" }
          : { code: 0, stderr: "", stdout: "" };
      },
      sleep: () => Promise.resolve(),
    });
    const args = lfsPushArgs(MIRROR_REMOTE_NAME);
    const retried = await runGitWithRetry(
      args,
      ctx("batch response: dial tcp 20.205.243.166:443: connectex: A connection attempt failed"),
    );
    expect(retried.attempts).toBe(2);
    expect(retried.code).toBe(0);
    expect(heard.join("\n")).toContain("可重试类");

    heard.length = 0;
    calls = 0;
    const notRetried = await runGitWithRetry(args, ctx("fatal: Authentication failed"));
    expect(notRetried.attempts).toBe(1);
    expect(notRetried.code).toBe(128);
    expect(heard.join("\n")).not.toContain("可重试类");
  });

  it("exitCodeFor：读数档折的是退码那一位数，三态原值另说", () => {
    expect(exitCodeFor(CODE.NO_FACT, true)).toBe(0);
    expect(exitCodeFor(CODE.FAIL, true)).toBe(0);
    expect(exitCodeFor(CODE.OK, true)).toBe(0);
    /* 摘掉 `--readout` 就是承重档：1 / 2 原样出去。这一步留给「回读那一格上线」那单 ——
     * 现在先接进判决，就是把一条还没通的外部件挂在必经之路上（那次改动 / 那次改动 的同形）。 */
    expect(exitCodeFor(CODE.NO_FACT, false)).toBe(2);
    expect(exitCodeFor(CODE.FAIL, false)).toBe(1);
  });

  it("dispatchPayload：event_type 与 client_payload 逐键对应 workflow 的消费面", () => {
    const p = dispatchPayload({
      baseSha: "aa".repeat(20),
      cnbCommit: "bb".repeat(20),
      cnbMergeSha: "cc".repeat(20),
      headSha: SHA,
      mergeTree: "dd".repeat(20),
      prNumber: "2649",
      ref: mirrorRefFor("2649"),
    });
    expect(p.event_type).toBe("cnb-pr-sync");
    expect(p.client_payload).toEqual({
      base_sha: "a".repeat(40),
      branch: "cnb-pr-2649",
      cnb_commit: "b".repeat(40),
      cnb_short: "bbbbbbbb",
      cnb_merge_sha: "c".repeat(40),
      head_sha: SHA,
      /* 树指纹（那次改动）：GA 侧配方格（ci-mirror-recipe.mjs）据此核对检出树。 */
      merge_tree: "d".repeat(40),
      pr_number: "2649",
      /* 不给标题 ⇒ 键在、值为空串：workflow 的 run-name 据此退回老格式
       * `PR #号 · sha`（与没有这个键的老 payload 渲染出同一句）。 */
      pr_title: "",
    });
    /* 按需档（没有 PR 号）：`pr_number` 送显式占位词，读的人才分得出「按需档」与
     * 「自动档漏了 PR 号」（那次改动）。 */
    expect(
      dispatchPayload({
        baseSha: "",
        cnbCommit: "",
        cnbMergeSha: "",
        headSha: SHA,
        prNumber: "",
        ref: "cnb-pr-manual",
      }).client_payload["pr_number"],
    ).toBe(MANUAL_PR_MARKER);
    /* 给了标题就原样进 payload（归一在 `ci-mirror-payload.mjs` 那一侧做，这里不做二次改写）。 */
    expect(
      dispatchPayload({
        baseSha: "",
        cnbCommit: "",
        cnbMergeSha: "",
        headSha: SHA,
        prNumber: "2649",
        ref: mirrorRefFor("2649"),
        title: "fix(ci): run 标题带上 PR 标题",
      }).client_payload["pr_title"],
    ).toBe("fix(ci): run 标题带上 PR 标题");
    /* merge_tree 与 title 同款：缺省（老调用方 / 取不到）键在、值为空串 ⇒ GA 侧配方格
     * 对空值只打印配方、不核对（增量契约，不把没有指纹的旧形状判红）。 */
    expect(
      dispatchPayload({
        baseSha: "",
        cnbCommit: "",
        cnbMergeSha: "",
        headSha: SHA,
        prNumber: "2649",
        ref: mirrorRefFor("2649"),
      }).client_payload["merge_tree"],
    ).toBe("");
  });
});
