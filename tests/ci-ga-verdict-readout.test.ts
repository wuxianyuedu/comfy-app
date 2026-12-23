/**
 * `scripts/ci/ci-ga-verdict-readout.mjs` 的判据（ISSUE #3378 转正）。
 *
 * 钉住四件最容易静默失效的事：
 *   ① 只认 `cnb/api_trigger_ga_verdict/*` 这一条 context 的终态，多条并存取
 *      `updated_at` 最新那条（后写覆盖前写），不按数组顺序猜；
 *   ② success ⇒ 绿、failure/error ⇒ 红、pending / 缺席 / 未知词 ⇒ 没判过（fail-closed）；
 *   ③ 三种信封形状都能收，收不到是空读数而不是抛；
 *   ④ 前提不全 / 平台没回 / 到预算仍非终态 ⇒ 2，绝不静默成绿；
 *   ⑤ 明确判红时补「错误日志怎么取」的只读指针（绿 / 没判过 / --json 都不给）；
 *   ⑥ **别的 sha 的旧回调不入账**（ISSUE #6240）：那条 context 集合是按
 *      sha 分会话的，「后写覆盖前写」只在**同一跑**里成立 —— 证据不对的那几条既不
 *      翻红也不翻绿，本跑一份没有就照旧等 / 照旧没判过；
 *   ⑦ **判红时念得出「这条红是谁的」**（ISSUE #6369）：context / 回调 build /
 *     绑的 sha / 写入时刻都从手上已有的读数里取，读者不必再翻另一张单子的日志。
 *   ⑧ **看见的回调一笔都不是本跑 ⇒ 提前收工**（ISSUE #6372）：那几笔认得出绑的
 *     别的预合并 sha，本跑的回调再等也不会从它们变出来 —— 退码仍是 2（没结论、
 *     fail-closed 拦合），但话术要说清是哪一种「没判过」，别让读者去查错误的方向。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  attributionLines,
  belongsToOtherRun,
  DEFAULT_BUDGET_MS,
  errorLogsHint,
  greenCredentialLines,
  main,
  absentLines,
  notOursLines,
  onlyOthersRun,
  otherRunLines,
  ownersDenied,
  ownersDeniedLines,
  ownerShaMissingLines,
  identityLine,
  identityMarkLines,
  identityNotRecognizedLines,
  missReasonOf,
  shapeOf,
  unrecognizedTerminalLines,
  unverifiedLines,
  readCallbackOwners,
  readOneCallbackBuild,
  readCallbackStatus,
  snOfTargetUrl,
  STATUS_PREFIX,
  unverifiedStatus,
  verdictFromStatus,
} from "../scripts/ci/ci-ga-verdict-readout.mjs";
import {
  ABSENT_MARK,
  CALLBACK_STAGE_NAME,
  DENIED_MARK,
  identityOfCallbackLog,
  identityReadingOfCallbackLog,
} from "../scripts/ci/ci-ga-verdict-status.mjs";
/* 自报身份的认法本体在 `owner` 那一份，`status` 只是转出去（#6480 直接对认法立案）。 */
import {
  IDENTITY_DENIED,
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_LINE,
  IDENTITY_READ,
  identityFromStage,
} from "../scripts/ci/ci-ga-verdict-owner.mjs";
/* 第二条通路拆在 `identity-record` 那一份（R5 900 行硬闸，ISSUE #6550）。 */
import {
  identityFromBuildRecord,
  pickCallbackRecord,
} from "../scripts/ci/ci-ga-verdict-identity-record.mjs";
import { executorVersionOf } from "../scripts/ci/ci-ga-verdict-executor.mjs";
/* `callbackSnOf` 住在探针那一份（它与 `readOneCallbackBuild` / `callbackBuildDenied`
 * 同一族：都是「按一笔问出来」的读数；`status` 那边只是原样再导出，这里直接取实现）。 */
import { callbackSnOf } from "../scripts/ci/ci-ga-verdict-probe.mjs";
import {
  executorAbsent,
  readDispatchEvidence,
  renderDispatchEvidence,
} from "../scripts/ci/ci-ga-verdict-evidence.mjs";
import { relayCommentBody } from "../scripts/ci/ci-ga-logs-relay.mjs";
import {
  finalLookLines,
  finishHints,
  stopDecision,
  terminalLookPending,
} from "../scripts/ci/ci-ga-verdict-verdict.mjs";

const CTX = `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`;
const OWN = "cnb/pull_request/pipeline-1(质量门禁)";

describe("只认本族 context 的终态", () => {
  it("数组 / data / data.statuses 三种信封都收得到", () => {
    const rows = [{ context: CTX, state: "success", updated_at: "2026-11-08T11:00:00Z" }];
    for (const payload of [
      rows,
      { data: rows },
      { data: { statuses: rows } },
      { statuses: rows },
    ]) {
      expect(readCallbackStatus(payload)).toMatchObject({ present: true, state: "success" });
    }
  });

  it("自己这一跑的 pull_request context 与无关 context 都不算数（避免自指）", () => {
    const s = readCallbackStatus([
      { context: OWN, state: "error" },
      { context: "cnb/api_trigger_daily/pipeline-1(别的)", state: "success" },
    ]);
    expect(s.present).toBe(false);
    expect(verdictFromStatus(s)).toBe(2);
  });

  it("多条并存取 updated_at 最新的那条（后写覆盖前写）", () => {
    const s = readCallbackStatus({
      data: [
        { context: CTX, state: "failure", updated_at: "2026-11-08T10:00:00Z" },
        { context: CTX, state: "success", updated_at: "2026-11-08T11:00:00Z" },
        { context: CTX, state: "failure", updated_at: "2026-11-08T09:00:00Z" },
      ],
    });
    expect(s.state).toBe("success");
    expect(verdictFromStatus(s)).toBe(0);
  });

  it("应答形状不对时是空读数，不抛", () => {
    expect(readCallbackStatus(null).present).toBe(false);
    expect(readCallbackStatus({ data: "oops" }).present).toBe(false);
  });
});

describe("三态：fail-closed", () => {
  it("success 绿、failure/error 红", () => {
    expect(verdictFromStatus({ present: true, state: "success" })).toBe(0);
    expect(verdictFromStatus({ present: true, state: "failure" })).toBe(1);
    expect(verdictFromStatus({ present: true, state: "error" })).toBe(1);
  });

  it("pending / running / 未知词 / 缺席 / 空串一律没判过", () => {
    for (const state of ["pending", "running", "weird", ""]) {
      expect(verdictFromStatus({ present: true, state })).toBe(2);
    }
    expect(verdictFromStatus({ present: false, state: "success" })).toBe(2);
  });
});

/* ISSUE #6627：GA 早判了红，回读格却因为 PR 档读不到那两枚证据（构建记录 403 / 回调日志骨架），
 * 按 #6477 把终态红降级成「绿红未知 / 没判过」。现网三笔同形：#6583（lint 红）、#6571 同族、
 * #6595（GA run 48996997293 判 `test-gates/固定结构用例` 红；回调 `cnb-0op-1k9lh2025` 绑的 sha
 * 与本跑**逐字相同**，日志却念 `绑 sha=(未标)`）。手上还一枚没用起来的证据：**本进程亲眼看见这一行
 * 从「一行都没有」落到终态** —— 那条 context 只由本跑的回调写（GA 判完才派发，实测 138–308s）。
 * 第一眼就终态（来路不明，#6624 那一形）⇒ 一律保持「认不出归属」，处置一字不改。 */
describe("本跑期间出现的终态行 = 归属证据（ISSUE #6627）", () => {
  const SN = "cnb-0op-1k9l00000";
  const SHA = "04b0388678365c8f750129fa34dc04b038867836";
  const row = {
    context: CTX,
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${SN}#001`,
    updated_at: "2026-12-12T16:23:26Z",
  };
  /** 归属链被读权挡回来（PR 档那一形）：记录读不到、自报身份也读不到。 */
  const deniedEvidence = { denied: true, ownersRead: true };
  /** 回读格那一侧的折码口径（`readout` 主循环那一行）：认不出归属时降级成「没判过」。 */
  const folded = (s: ReturnType<typeof readCallbackStatus>) =>
    unverifiedStatus(s) ? 2 : verdictFromStatus(s);

  it("不给 sawAbsentBefore ⇒ 与今天逐字相同（认不出归属、退 2）", () => {
    const s = readCallbackStatus({ data: [row] }, { sha: SHA }, new Map(), deniedEvidence);
    expect(s.unverified).toBe(true);
    expect(s.emerged).toBe(false);
    expect(folded(s)).toBe(2);
  });

  it("上一眼无行 + 这一眼终态 ⇒ 认作本跑那一笔，红照旧折红", () => {
    const s = readCallbackStatus({ data: [row] }, { sha: SHA }, new Map(), {
      ...deniedEvidence,
      sawAbsentBefore: true,
    });
    expect(s.emerged).toBe(true);
    expect(s.unverified).toBe(false);
    expect(folded(s)).toBe(1);
    const decision = stopDecision({
      at: 0,
      code: folded(s),
      deadline: 10_000,
      status: s,
    });
    expect(decision.stop).toBe(true);
    expect(decision.codeWithOwner).toBe(1);
  });

  it("上一眼无行、这一眼还没终态 ⇒ 不算归属证据（继续等）", () => {
    const s = readCallbackStatus(
      { data: [{ ...row, state: "pending" }] },
      { sha: SHA },
      new Map(),
      { ...deniedEvidence, sawAbsentBefore: true },
    );
    expect(s.emerged).toBe(false);
    expect(folded(s)).toBe(2);
  });
});

/* ISSUE #6624：网页「重新构建」不改分支 tip ⇒ 预合并 sha 是同一枚合成提交，于是**上一跑**那笔
 * 回调写的终态行在 sha 上与本跑逐字相同 —— `belongsToOtherRun`（比 sha、比 PR 号）分不出来。
 * 唯一的分辨器是行自己的 `updated_at` 早不早于本跑回读格的起始。现网那一跑 33s 就收工，
 * 而 GA 侧的新派发还在跑（PR #6571 · `cnb-uqb-1k9l82tsj` vs run 48981600142）。 */
describe("上一跑的终态行不作本跑判决（ISSUE #6624）", () => {
  const START = Date.parse("2026-12-12T13:46:40Z");
  const OLD_ROW = {
    context: CTX,
    state: "error",
    updated_at: "2026-12-12T12:32:00Z",
  };

  it("行早于本跑起始 ⇒ 出「上一跑可能」的读数，但**不摘行、不改判决**", () => {
    const s = readCallbackStatus({ data: [OLD_ROW] }, {}, new Map(), { runStartMs: START });
    /* 只出读数：判决面与改动前逐字相同（摘行会改掉 #6477 那一族钉死的「一眼收工」）。 */
    expect(s.present).toBe(true);
    expect(s.state).toBe("error");
    expect(verdictFromStatus(s)).toBe(1);
    expect(s.stale).toMatchObject({ at: OLD_ROW.updated_at, state: "error" });
    const { stop } = stopDecision({
      at: START + 1000,
      code: 1,
      deadline: START + 70 * 60_000,
      status: s,
    });
    expect(stop).toBe(true);
  });

  it("行晚于本跑起始 ⇒ 那是本跑写的，照旧入账", () => {
    const s = readCallbackStatus(
      { data: [{ context: CTX, state: "success", updated_at: "2026-12-12T13:52:00Z" }] },
      {},
      new Map(),
      { runStartMs: START },
    );
    expect(s.present).toBe(true);
    expect(s.stale).toBeNull();
    expect(verdictFromStatus(s)).toBe(0);
  });

  it("没给 runStartMs ⇒ 行为与改动前逐字相同（不新增失败面）", () => {
    const s = readCallbackStatus({ data: [OLD_ROW] }, {}, new Map(), {});
    expect(s.present).toBe(true);
    expect(s.stale).toBeNull();
    expect(verdictFromStatus(s)).toBe(1);
  });

  it("那一枚时间读不出（空 / 非时间串）⇒ 不挡", () => {
    for (const at of ["", "昨天", "not-a-date"]) {
      const s = readCallbackStatus(
        { data: [{ context: CTX, state: "error", updated_at: at }] },
        {},
        new Map(),
        { runStartMs: START },
      );
      expect(s.stale).toBeNull();
      expect(s.present).toBe(true);
    }
  });
});

describe("主流程：站内短轮询，前提不全不静默", () => {
  const collect = (into: Array<string>) => (line: string) => {
    into.push(line);
  };
  const fakeFetch =
    (payload: unknown, status = 200) =>
    (_url: string, _init: unknown) =>
      Promise.resolve({
        json: () => Promise.resolve(payload),
        ok: status >= 200 && status < 300,
        status,
      });
  const baseArgv = ["--pr", "3378", "--repo", "moon-read/comfy-app-t3"];
  const baseEnv = { CNB_TOKEN: "t" };
  /** 每个用例独立的「一眼到预算」时钟：第一次给 0，之后给超过预算的值。 */
  const freshExpiredNow = () => {
    let n = 0;
    return () => (n++ === 0 ? 0 : 60_000);
  };
  /** 与时钟配对：预算 1ms，第二眼必到顶。 */
  const shortBudget = ["--budget-ms", "1"];

  it("前提不全 ⇒ 2，不碰 fetch", async () => {
    expect(await main({ argv: [], env: {}, log: collect([]) })).toBe(2);
  });

  /* ISSUE #6479 现场：`.cnb.yml` 那一格只传 `--sha` / `--pr`，slug 全靠 `CNB_REPO_SLUG`
   * 注入。它缺席时那几条 `cnb build …` 只会换回 404，读不到任何日志 —— 而旧读数里
   * 这与「读权 403」「平台没答」同形（现场为这个绕了两跑）。先把「slug 缺席」念出来。
   * **不是前提门禁**：平台的 status GET 与 slug 无关，照样跑，退码一个字不改。 */
  it("仓库 slug 缺席 ⇒ 先把成因念出来（不拿 404 冒充读权 / 平台没答）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "3378", "--budget-ms", "1"],
      env: { ...baseEnv },
      fetchImpl: fakeFetch({ data: [] }),
      log: collect(lines),
      now: freshExpiredNow(),
      run: () => ({ error: null, status: 1, stderr: "404 Not Found", stdout: "" }),
      sleep: () => undefined,
    });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("仓库 slug 缺席");
  });

  it("dry-run 不发起请求，也不冒充绿", async () => {
    const lines: Array<string> = [];
    expect(
      await main({
        argv: [...baseArgv, "--dry-run"],
        env: baseEnv,
        log: collect(lines),
      }),
    ).toBe(2);
    expect(lines[0]).toContain("DRY-RUN");
  });

  it("平台非 200 / 应答不是 JSON ⇒ 2", async () => {
    expect(
      await main({
        argv: baseArgv,
        env: baseEnv,
        fetchImpl: fakeFetch({}, 403),
        log: collect([]),
      }),
    ).toBe(2);
    expect(
      await main({
        argv: baseArgv,
        env: baseEnv,
        fetchImpl: () =>
          Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new Error("x")) }),
        log: collect([]),
      }),
    ).toBe(2);
  });

  it("读到明确终态直接收工：绿 0 / 红 1", async () => {
    const run = (state: string) =>
      main({
        argv: baseArgv,
        env: baseEnv,
        fetchImpl: fakeFetch({ data: [{ context: CTX, state }] }),
        log: collect([]),
      });
    expect(await run("success")).toBe(0);
    expect(await run("failure")).toBe(1);
  });

  it("pending 到预算仍没终态 ⇒ 2（GA 永不送回结论不放行）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "pending" }] }),
      now: freshExpiredNow(),
      sleep: () => undefined,
      log: collect(lines),
    });
    expect(code).toBe(2);
    /* 这一行说「这一笔状态是什么、据此判了什么」—— 旧的「还没判完」在
     * `state=error`（终态）时会自相矛盾（ISSUE #6461 复核）。 */
    expect(lines.join("\n")).toContain("这一笔没有可用判决");
    /* 「没判过」要念出已等墙钟与预算（#3593）：别让「GA 还在预算里跑」与
     * 「GA 压根没起跑」共用一句无声的 state=pending。 */
    expect(lines.join("\n")).toContain("已等");
  });

  it("status 缺席到预算 ⇒ 2，且把「没送回」念出来", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [...baseArgv, ...shortBudget],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [] }),
      now: freshExpiredNow(),
      sleep: () => undefined,
      log: collect(lines),
    });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("status 缺席");
    expect(lines.join("\n")).toContain("已等");
  });

  it("未终态那一眼也念出「已等 / 预算」（ISSUE #5544）", async () => {
    /* 现场（cnb-gri-1k8o7ekf2）：同一句「尚未跑到结论判定」连打几十行，
     * 看的人分不出自己走到 70m 预算的哪一段。未终态那一行因此与终态共用
     * 同一个读数函数 waitedLabel()，一眼就能读出「已等 Nm / 预算 Mm」。 */
    const lines: Array<string> = [];
    let ticks = 0;
    const code = await main({
      argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "pending" }] }),
      /* 时钟：前两眼停在预算内（读出「未终态」），第三眼到顶收工。
       * 预算 1ms 时「预算内」= 0，所以这里自己给时刻、不用 freshExpiredNow。 */
      now: () => {
        ticks += 1;
        return ticks < 3 ? 0 : 60_000;
      },
      sleep: () => undefined,
      log: collect(lines),
    });
    expect(code).toBe(2);
    const waiting = lines.filter((line) => line.includes("未终态"));
    expect(waiting.length).toBeGreaterThan(0);
    for (const line of waiting) {
      expect(line).toContain("已等");
      expect(line).toContain("预算");
    }
  });

  /* ISSUE #6617：旧话术在「本跑那一族一行 status 都没有」时也念
   * 「回调 build 已建档…（排队/启动中）」—— 那是一件没发生过的事被写成现场读数。
   * 实测那 5 分半全是 GA 判据本体（GA run 执行 138–308s；收尾 job 完成→回调建档 2–8s；
   * 回调 p50 3.9s），「平台 runner 排队」是个被这句假话喂出来的结论。 */
  it("未终态·一族都还没有 ⇒ 念「回调尚未派发」，不许说「已建档 / 排队」（ISSUE #6617）", async () => {
    const lines: Array<string> = [];
    let ticks = 0;
    const code = await main({
      argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [] }),
      /* 注入假执行者（`cnb` 不在场）：这一格判的是**话术形态**，不该为它去起真 CLI ——
       * 真起一次就是十几秒，而本档已有多条用例卡在 30s 挂钟上限附近（#6578 同一族）。 */
      run: () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" }),
      now: () => {
        ticks += 1;
        return ticks < 3 ? 0 : 60_000;
      },
      sleep: () => undefined,
      log: collect(lines),
    });
    expect(code).toBe(2);
    const waiting = lines.filter((line) => line.includes("未终态"));
    expect(waiting.length).toBeGreaterThan(0);
    for (const line of waiting) {
      expect(line).toContain("回调尚未派发");
      expect(line).not.toContain("已建档");
      expect(line).not.toContain("排队");
    }
  });

  it("未终态·行在场而 state 为空 ⇒ 这一形才念「已建档」（ISSUE #6617）", async () => {
    const lines: Array<string> = [];
    let ticks = 0;
    await main({
      argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "" }] }),
      run: () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" }),
      now: () => {
        ticks += 1;
        return ticks < 3 ? 0 : 60_000;
      },
      sleep: () => undefined,
      log: collect(lines),
    });
    const waiting = lines.filter((line) => line.includes("未终态"));
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting[0]).toContain("回调 build 已建档");
    expect(waiting[0]).not.toContain("回调尚未派发");
    /* 「排队/启动中」那半句一并收掉：建档在案不等于拿到了起跑时刻。 */
    expect(waiting[0]).not.toContain("排队");
  });

  /* ISSUE #6624 现网那一形：网页重建不改预合并 sha ⇒ 第一眼看中的是**上一跑**写的终态行，
   * 33s 就收工，而 GA 那跑还在跑。本单**不摘行**（会改掉 #6477 那一族契约），改为把这件事
   * 说出来并给出唯一有效的动作（换 tip）。判决与退码一个字不改。 */
  it("未终态·行比本跑还老 ⇒ 说一次「可能是上一跑的结论」，退码不变（ISSUE #6624）", async () => {
    const lines: Array<string> = [];
    const start = Date.parse("2026-12-12T13:46:40Z");
    let ticks = 0;
    const code = await main({
      argv: [...baseArgv, "--budget-ms", "60000", "--poll-ms", "1000"],
      env: baseEnv,
      fetchImpl: fakeFetch({
        data: [{ context: CTX, state: "failure", updated_at: "2026-12-12T12:32:00Z" }],
      }),
      log: collect(lines),
      now: () => start + ticks++ * 5000,
      run: () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" }),
      sleep: () => undefined,
    });
    /* 判决面不变：一条 failure 终态行照旧折红、拦合。 */
    expect(code).toBe(1);
    const all = lines.join("\n");
    /* 每 10s 一眼，但那句只说一次（说一次就够读者动手）。 */
    expect(lines.filter((line) => line.includes("这一行写在本跑开跑之前"))).toHaveLength(1);
    expect(all).toContain("上一跑");
    expect(all).toContain("--rerun-ci");
  });

  /* ISSUE #6627 现网那一形（PR #6595 · 回读格 `cnb-e0q-1k9lgth8r`）：L4–L16 一直「没有 status
   * 行」，L26 起 pending、L40 落 error，而归属两枚证据在 PR 档都读不到（记录 403、日志骨架）⇒
   * 旧处置是退 2「绿红未知」，可 GA 早判了红（run 48996997293 / test-gates 固定结构用例）。 */
  it("第一眼的确没有行、后来才落终态 ⇒ 认定本跑、折红退 1（ISSUE #6627）", async () => {
    const lines: Array<string> = [];
    const sn = "cnb-0op-1k9l00000";
    const rowAt = {
      context: CTX,
      state: "error",
      target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
      updated_at: "2026-12-12T16:23:26Z",
    };
    let look = 0;
    const code = await main({
      argv: [...baseArgv, "--budget-ms", "60000", "--poll-ms", "1000"],
      env: baseEnv,
      fetchImpl: () => {
        look += 1;
        const payload = look === 1 ? { data: [] } : { data: [rowAt] };
        return Promise.resolve({
          json: () => Promise.resolve(payload),
          ok: true,
          status: 200,
        });
      },
      log: collect(lines),
      now: () => 1_797_000_000_000 + look * 5000,
      run: () => ({ error: null, status: 0, stderr: "", stdout: '{"data":{"data":[]}}' }),
      sleep: () => undefined,
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    /* 说清这条红的归属依据是哪一手（不是 sha 等号，也不是自报身份）。 */
    expect(all).toContain("落到终态 ⇒ 认定是本跑那一笔");
    expect(all).not.toContain("绿红未知");
  });

  it("--json 给机器可读的一行结论", async () => {
    const lines: Array<string> = [];
    await main({
      argv: [...baseArgv, "--json"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "success" }] }),
      log: collect(lines),
    });
    expect(JSON.parse(lines.at(-1) ?? "{}")).toMatchObject({ code: 0, present: true });
    /* `waitedMs` 是 number（JSON.stringify 的入参类型保证），这里只钉「字段在场」：
     * `expect.any(Number)` 的 any 值会吃 no-unsafe-assignment，不走那条。 */
    expect(lines.at(-1)).toContain('"waitedMs":');
  });
});

describe("回读预算对齐 GA 的最坏路径（#3593；#5807 压到 30m 后又退回）", () => {
  const WORKFLOW = ".github/workflows/pr-gate.yml";
  /** 取某个 job 顶层的 `timeout-minutes`：job 键在 2 空格缩进，job 级预算在 4 空格
   * （step 级在 8 空格，第 5 个字符是空格进不了 ` {4}t`，不会被这一式命中）。 */
  const jobTimeoutMinutes = (source: string, job: string): number => {
    let inJob = false;
    for (const line of source.split("\n")) {
      if (/^ {2}\S/.test(line)) {
        inJob = line.startsWith(`  ${job}:`);
        continue;
      }
      if (inJob) {
        const m = /^ {4}timeout-minutes:\s*(?<minutes>\d+)/.exec(line);
        if (m?.groups?.minutes) {
          return Number(m.groups.minutes);
        }
      }
    }
    return Number.NaN;
  };
  const wf = readFileSync(WORKFLOW, "utf8");
  const heavy = jobTimeoutMinutes(wf, "heavy-gates");
  const callback = jobTimeoutMinutes(wf, "ga-verdict-callback");

  it("workflow 里两个 job 的顶层预算都读得到（读不到 = 解析面漂了，不变式失效）", () => {
    expect(heavy).toBeGreaterThan(0);
    expect(callback).toBeGreaterThan(0);
  });

  /* #3593 的不变式：预算必须盖得住 GA 自己的最坏路径。
   *
   * #5807 曾把它压到 30m（派发者口径「PR 的 GA 回调上限改为 30 分钟」），随后退回 ——
   * 30m 比 GA 最坏路径（`heavy-gates` 60m + 回调 5m）还短，等于用「没等到」替 GA
   * 抢答。真正要治的「推送镜像失败后还在等一个永远不会来的结论」由**开跑前取证**
   * 兜住（下面那一组用例），与本预算并存、互不替代。
   *
   * 所以这里恢复成一条**下限**：抬 GA 的 job 预算而不抬这里，当场红。 */
  it("DEFAULT_BUDGET_MS ≥ 最重 job + 回调 job + 5m 余量 —— GA 正常跑满也等得到结论", () => {
    expect(DEFAULT_BUDGET_MS).toBeGreaterThanOrEqual((heavy + callback + 5) * 60_000);
  });
});

/* ISSUE #6685：归属链每一跳走 `spawnSync`（`makeRunner`），一次同步阻塞就把事件循环堵住 ——
 * 循环里那句「到 deadline 就收工」轮不到执行，真正决定收工的是子进程的 180s。
 * 现场（#6647 评论 1）：PATH 上有真 `cnb` 的那一跑 **40s 被外层强杀、stdout 一行都没有**；
 * 同一份判据把 PATH 收窄后 1s 正常收工。
 *
 * 这一组钉的是「预算把子进程的超时也管住」：每一跳拿到的是 `max(1, min(单跳上限, 剩余预算))`
 * —— 压到剩余预算以内，且**下限是 1 而不是 0**（`spawnSync` 的 `timeout: 0` 是「不限时」，
 * 正好反向）。 */
describe("归属链的执行者：每一跳的超时压到剩余预算以内（ISSUE #6685）", () => {
  const baseEnv = { CNB_TOKEN: "t" };
  const baseArgv = ["--pr", "3378", "--repo", "o/r"];
  /**
   * 假执行者：记下每一跳拿到的超时，并把时钟往前推。
   *
   * `elapsed` 决定这一跳「挂了多久」—— 默认挂满它拿到的上限（最坏路径）；
   * 也可以只挂一小段，那时循环还会再来几眼，用来看超时是不是跟着剩余预算收缩。
   */
  const recorder = (
    clock: { at: number },
    spent: Array<number | undefined>,
    elapsed: (ms: number) => number = (ms) => ms,
  ) => {
    return (_cmd: string, _args: Array<string>, opts?: { timeoutMs?: number }) => {
      const given = opts?.timeoutMs;
      spent.push(given);
      clock.at += elapsed(given ?? 0);
      /* 超时这一族的形状与 `makeRunner` 一致：`runGateStep` 的 `timedOut` 由
       * `errorCode === "ETIMEDOUT"` 折出，`status` 是 null ⇒ `-1`。 */
      return { error: "ETIMEDOUT", status: -1, stdout: "", stderr: "", timedOut: true };
    };
  };
  /** 一行未终态的 status：让循环继续轮询，归属链每一眼都会被问到。 */
  const pendingRow = {
    context: CTX,
    state: "pending",
    target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-0op-1k9l00000#001",
    updated_at: "2026-12-12T16:23:26Z",
  };
  const fetchPending = () =>
    Promise.resolve({
      json: () => Promise.resolve({ data: [pendingRow] }),
      ok: true,
      status: 200,
    });

  it("每一跳拿到的超时跟着剩余预算收缩，且到点就收工念出读数", async () => {
    const BUDGET = 60_000;
    const clock = { at: 0 };
    const spent: Array<number | undefined> = [];
    const lines: Array<string> = [];
    const code = await main({
      argv: [...baseArgv, "--budget-ms", String(BUDGET), "--poll-ms", "100", "--skip-evidence"],
      env: baseEnv,
      fetchImpl: fetchPending,
      log: (l) => lines.push(l),
      now: () => clock.at,
      /* 每一跳只挂 1s（真实 `cnb` 多半几秒就回）：循环因此会再走几眼，看得出超时在收缩。 */
      run: recorder(clock, spent, () => 1000),
      sleep: (ms) => {
        clock.at += ms;
      },
    });
    const numbers = spent.filter((ms): ms is number => typeof ms === "number");
    /* 真的问到过归属链，而且不止一问（不是「一条都没跑」的空转用例）。 */
    expect(numbers.length).toBeGreaterThan(1);
    /* 第一跳拿到的是整份预算，不是 `makeRunner` 的 180s 缺省。 */
    expect(numbers[0]).toBe(BUDGET);
    /* 之后单调不增：压的是「剩余预算」，不是固定的单跳上限。尾巴上会贴着 1ms 那条
     * 下限（预算没了也照旧起这一跳），所以这里判「不增」而不是「严格递减」。 */
    let previous = BUDGET + 1;
    for (const ms of numbers) {
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(previous);
      previous = ms;
    }
    /* 真的往下走过：不止第一跳拿到整份预算。 */
    expect(numbers.filter((ms) => ms < BUDGET).length).toBeGreaterThan(0);
    /* 180s 那个缺省一次都没漏出来（漏出来就等于预算又被绕过了）。 */
    expect(numbers).not.toContain(180_000);
    /* 到点收工：退 2（没判过），并把「已等 Xm / 预算 Ym」那行结论 flush 出去 —— 不是无输出。 */
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("已等");
  });

  it("预算用尽之后每一跳的超时收到 1ms（不是 0 —— `spawnSync` 的 0 是「不限时」）", async () => {
    const BUDGET = 2000;
    const clock = { at: 0 };
    const spent: Array<number | undefined> = [];
    const code = await main({
      argv: [...baseArgv, "--budget-ms", String(BUDGET), "--poll-ms", "100", "--skip-evidence"],
      env: baseEnv,
      fetchImpl: fetchPending,
      log: () => undefined,
      now: () => clock.at,
      run: recorder(clock, spent),
      sleep: (ms) => {
        clock.at += ms;
      },
    });
    const numbers = spent.filter((ms): ms is number => typeof ms === "number");
    /* 第一跳把预算耗光（它拿到的是整份预算）。 */
    expect(numbers[0]).toBe(BUDGET);
    expect(numbers.length).toBeGreaterThan(1);
    /* 之后每一跳都只拿到 1ms：预算已经没了，但**照旧起这一跳**（退回「不起」会让
     * `--budget-ms 1` 那种现场一条子进程都跑不到），只是最多给它 1ms。 */
    for (const ms of numbers.slice(1)) {
      expect(ms).toBe(1);
    }
    /* 0 一次都不许出现：`spawnSync` 的 `timeout: 0` 等于「不限时」，正好把 180s 请回来。 */
    expect(numbers).not.toContain(0);
    expect(code).toBe(2);
  });
});

describe("开跑前取证：推送镜像失败就别再等 GA 结论（ISSUE #5807）", () => {
  const baseArgv = ["--pr", "42", "--repo", "o/r"];
  const baseEnv = { CNB_TOKEN: "t" };
  /** 一个「不该被调用」的 fetch：取证判定派发没发生时，一秒都不许轮询。 */
  const noPoll = () => {
    throw new Error("取证判定派发没发生之后不该再发轮询请求");
  };
  /** 假执行者：构建列表 → 逐格状态 → 格正文三段读数（形状照平台的 `-v` 信封）。 */
  /** 假执行者只吃第二个入参（参数表）；`_cmd` 显式占位，签名与 `ExecResult` 那族对齐。 */
  const fakeRunner =
    (text: string, stageStatus = "error") =>
    (_cmd: string, args: Array<string>) => {
      const joined = args.join(" ");
      const out = (payload: unknown) => ({
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify(payload),
      });
      if (joined.includes("get-build-logs")) {
        return out({
          data: [
            {
              createTime: "2026-12-03T00:00:00Z",
              event: "pull_request",
              eventUrl: "https://cnb.cool/o/r/-/pulls/42",
              sn: "cnb-x-1",
            },
          ],
        });
      }
      if (joined.includes("get-build-status")) {
        return out({
          data: {
            pipelinesStatus: {
              "cnb-x-1-002": {
                id: "cnb-x-1-002",
                name: "GitHub 镜像同步（平台池）",
                stages: [{ id: "stage-0", name: "GitHub 镜像同步", status: stageStatus }],
                status: stageStatus,
              },
            },
            status: stageStatus,
          },
        });
      }
      if (joined.includes("get-build-stage")) {
        return out({ data: { content: text } });
      }
      return { error: null, status: 1, stderr: "unexpected", stdout: "" };
    };

  it("镜像格念得出失败形状（egress）⇒ 一秒不轮询，exit 2 并把上游原因念出来", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: baseArgv,
      env: baseEnv,
      fetchImpl: noPoll,
      log: (line) => lines.push(line),
      run: fakeRunner("[mirror] 推送前这一读没通：到 github.com 这一跳没通（重试已耗尽）"),
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("取证");
    expect(all).toContain("egress");
    expect(all).toContain("不再等 GA 结论");
    expect(all).toContain("没判过");
  });

  it("镜像格明确念过「已推 + 已派发」⇒ 照旧轮询，不提前收工", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: baseArgv,
      env: baseEnv,
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () =>
            Promise.resolve({
              data: [{ context: `${STATUS_PREFIX}/p1(GA 判决回调)`, state: "success" }],
            }),
          ok: true,
          status: 200,
        }),
      log: (line) => lines.push(line),
      run: fakeRunner(
        "[mirror] ✓ 已推 wuxianyuedu/comfy-app:cnb-pr-42 @ 4439dde3 · 已派发 cnb-pr-sync",
      ),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).toContain("已推并已派发");
  });

  it("取证读不到（列表没答 / 没有本 PR 的构建）⇒ 照旧等，不退化成红", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: baseArgv,
      env: baseEnv,
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () =>
            Promise.resolve({
              data: [{ context: `${STATUS_PREFIX}/p1(GA 判决回调)`, state: "success" }],
            }),
          ok: true,
          status: 200,
        }),
      log: (line) => lines.push(line),
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).toContain("照旧按预算等结论");
  });

  it("显式给 run=null / 带 --skip-evidence ⇒ 不取证（本地自查与老行为）", async () => {
    /** 两档都跑一遍：`Promise.all` 而不是 for-await —— 轮询本就与并行无关，两档互不依赖。 */
    const runOne = async (io: {
      argv: Array<string>;
      run: ReturnType<typeof fakeRunner> | null;
    }) => {
      const lines: Array<string> = [];
      const code = await main({
        env: baseEnv,
        fetchImpl: (_url: string, _init: unknown) =>
          Promise.resolve({
            json: () =>
              Promise.resolve({
                data: [{ context: `${STATUS_PREFIX}/p1(GA 判决回调)`, state: "success" }],
              }),
            ok: true,
            status: 200,
          }),
        log: (line) => lines.push(line),
        ...io,
      });
      return { code, text: lines.join("\n") };
    };
    const results = await Promise.all([
      runOne({ argv: baseArgv, run: null }),
      runOne({ argv: [...baseArgv, "--skip-evidence"], run: fakeRunner("") }),
    ]);
    for (const { code, text } of results) {
      expect(code).toBe(0);
      expect(text).not.toContain("取证");
    }
  });
});

describe("判红时补「错误日志怎么取」的指针（只读，不改退码）", () => {
  const collect = (into: Array<string>) => (line: string) => {
    into.push(line);
  };
  const fakeFetch =
    (payload: unknown, status = 200) =>
    (_url: string, _init: unknown) =>
      Promise.resolve({
        json: () => Promise.resolve(payload),
        ok: status >= 200 && status < 300,
        status,
      });
  const baseArgv = ["--pr", "3378", "--repo", "moon-read/comfy-app-t3"];
  const baseEnv = { CNB_TOKEN: "t" };
  /** 每个用例独立的「一眼到预算」时钟：第一次给 0，之后给超过预算的值。 */
  const freshExpiredNow = () => {
    let n = 0;
    return () => (n++ === 0 ? 0 : 60_000);
  };
  const shortBudget = ["--budget-ms", "1"];

  it("提示带本 PR 号，命令形状与 GA 侧评论/描述里那条同源", () => {
    const hint = errorLogsHint("3378").join("\n");
    expect(hint).toContain("pnpm ship --gh-logs pr:3378");
    expect(hint).toContain("无需出站 github.com");
    const relay = relayCommentBody({
      pr: "3378",
      runId: "1",
      sha: "abcdef123456",
      fileName: "ga-logs.b64",
      assetPath: "a/b/ga-logs.b64",
      jobs: 1,
      bytes: 2,
    });
    expect(relay).toContain("pnpm ship --gh-logs pr:3378");
  });

  it("明确判红 ⇒ 退 1 且把提示念出来", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: baseArgv,
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "error" }] }),
      log: collect(lines),
    });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("pnpm ship --gh-logs pr:3378");
    expect(lines.join("\n")).toContain("这里没有失败 job 的日志正文");
  });

  it("绿 / 没判过都不给提示（不把「没判过」读成「有日志可取」）", async () => {
    const greenLines: Array<string> = [];
    expect(
      await main({
        argv: baseArgv,
        env: baseEnv,
        fetchImpl: fakeFetch({ data: [{ context: CTX, state: "success" }] }),
        log: collect(greenLines),
      }),
    ).toBe(0);
    expect(greenLines.join("\n")).not.toContain("错误日志怎么取");
    const pendingLines: Array<string> = [];
    expect(
      await main({
        argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
        env: baseEnv,
        fetchImpl: fakeFetch({ data: [{ context: CTX, state: "pending" }] }),
        now: freshExpiredNow(),
        sleep: () => undefined,
        log: collect(pendingLines),
      }),
    ).toBe(2);
    expect(pendingLines.join("\n")).not.toContain("错误日志怎么取");
  });

  it("--json 仍只给一行机器读数，判红也不夹提示", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [...baseArgv, "--json"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "failure" }] }),
      log: collect(lines),
    });
    expect(code).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ code: 1, present: true });
    expect(lines.join("\n")).not.toContain("错误日志怎么取");
  });

  it("前提不全也不刷提示（连 PR 号都没有，不拼半条命令）", async () => {
    const lines: Array<string> = [];
    expect(await main({ argv: [], env: {}, log: collect(lines) })).toBe(2);
    expect(lines.join("\n")).not.toContain("错误日志怎么取");
  });
});

describe("别的预合并 sha 的旧回调不入账（ISSUE #6240）", () => {
  /** #6237 现场：平台那笔 `conclusion=failure` 属于更早的时刻。 */
  const MERGE_SHA = "3a9b4242aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const OTHER_SHA = "6eae4fa7bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const snOf = (n: number) => `cnb-2f${n}-1k980ruo0`;
  /** 一条本族 status（`list-pull-commit-statuses` 的真实形状：**没有 sha 字段**，
   * `target_url` 指向那笔回调 build 的日志页）。 */
  const row = (n: number, over: Record<string, unknown> = {}) => ({
    context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
    description: "failure [29.7s]",
    state: "failure",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${snOf(n)}#001`,
    updated_at: "2026-12-07T01:59:00Z",
    ...over,
  });
  /** 假执行者：`get-build-logs --event api_trigger_ga_verdict` 回 sn → sha 的表。 */
  const ownersRunner =
    (owners: Record<string, string>) => (_cmd: string, _args: Array<string>) => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({
        data: {
          data: Object.entries(owners).map(([sn, sha]) => ({ sha, sn })),
          hasMore: false,
        },
      }),
    });

  it("解析器：从 target_url 认构建号", () => {
    expect(snOfTargetUrl(`https://cnb.cool/o/r/-/build/logs/${snOf(1)}#001`)).toBe(snOf(1));
    expect(snOfTargetUrl("https://cnb.cool/o/r/-/pulls/6241")).toBe("");
    expect(snOfTargetUrl("")).toBe("");
  });

  it("归属链第一、二环：从 target_url 的 sn 翻构建列表，认回那笔回调绑的 sha", () => {
    /* 只翻「要找的那几串 sn」；列表里没有的 leave 空。读不到时回空表（调用方据此
     * 照旧入账，不改判决）—— 这里两档各判一次，避免把「空表」读成「都归别人」。 */
    const owners = readCallbackOwners({
      run: ownersRunner({ [snOf(1)]: MERGE_SHA, "cnb-other-1": OTHER_SHA }),
      slug: "moon-read/comfy-app-t3",
      sns: [snOf(1)],
    });
    /* 表里那一项是整条归属读数（ISSUE #6442）：sha 之外还要 `title` / `eventUrl`
     * 里的 PR 号 —— 判「这笔是不是本跑的」靠的正是它。`selfReported: false` 是
     * ISSUE #6473 加的：这一份来自归属链（与本跑 sha 同源，可以拿它做等号），
     * 与回调日志那一份区分开。 */
    expect([...owners]).toEqual([
      [snOf(1), { eventUrl: "", pr: "", selfReported: false, sha: MERGE_SHA, title: "" }],
    ]);
    expect(
      readCallbackOwners({
        run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
        slug: "moon-read/comfy-app-t3",
        sns: [snOf(1)],
      }).size,
    ).toBe(0);
  });

  /* ISSUE #6218：归属不该靠「翻列表撞见它」—— 每条 PR 都派发、列表按创建时间倒序，
   * 老 PR 的回调会被别的 PR 的回调挤出三页，那时「证据取不到 ⇒ 照旧入账」就会把一条
   * 别人的旧判决记成本跑的结论。平台支持按构建号定向查，主路换成它。 */
  it("归属主路：按构建号定向查（--sn）拿得到 sha，且不再翻列表", () => {
    /** 记下每一次调用，用来证明定向查那一环真的走了 `--sn`。 */
    const calls: Array<Array<string>> = [];
    const onlySn = (args: Array<string>) => args.includes("--sn") && args.includes(snOf(1));
    const exec = (_cmd: string, args: Array<string>) => {
      calls.push(args);
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { data: onlySn(args) ? [{ sha: MERGE_SHA, sn: snOf(1) }] : [], hasMore: false },
        }),
      };
    };
    const owners = readCallbackOwners({
      run: exec,
      slug: "moon-read/comfy-app-t3",
      sns: [snOf(1)],
    });
    expect(owners.get(snOf(1))?.sha).toBe(MERGE_SHA);
    /* 定向查命中 ⇒ 一次就够：不该再翻那三页列表。 */
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("--sn");
  });

  it("定向查没答才退回翻页（老路径逐字保留）", () => {
    const calls: Array<Array<string>> = [];
    /* 定向查（带 `--sn`）一律空答 —— 模拟平台不认这个口径 / 那一刻没这条记录。 */
    const listOnly = (_cmd: string, args: Array<string>) => {
      calls.push(args);
      const hit = args.includes("--sn") ? [] : [{ sha: MERGE_SHA, sn: snOf(1) }];
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { data: hit } }),
      };
    };
    expect(
      readCallbackOwners({ run: listOnly, slug: "moon-read/comfy-app-t3", sns: [snOf(1)] }).get(
        snOf(1),
      )?.sha,
    ).toBe(MERGE_SHA);
    expect(calls.some((args) => args.includes("--sn"))).toBe(true);
    expect(calls.some((args) => args.includes("--page"))).toBe(true);
  });

  it("定向查自己坏掉不构成结论：不抛、回空读数，判决一个字不改", () => {
    const boom = () => {
      throw new Error("platform flake");
    };
    const nothing = { eventUrl: "", pr: "", selfReported: false, sha: "", title: "" };
    expect(readOneCallbackBuild(boom, "moon-read/comfy-app-t3", snOf(1))).toEqual(nothing);
    /* 没答（status≠0 / 没有 JSON）与空构建号都回空读数，且空号一个请求都不发。 */
    expect(
      readOneCallbackBuild(
        () => ({ error: null, status: 1, stderr: "", stdout: "" }),
        "r",
        snOf(1),
      ),
    ).toEqual(nothing);
    expect(readOneCallbackBuild(boom, "r", "")).toEqual(nothing);
  });

  /* ISSUE #6442 的根因形状：回调 build 自己绑的 sha 是**合并态**合成提交
   * （`commitTitle` 里 "Merged <head> into <base>"），与本跑的占位预合并 sha
   * 天然不同源 —— 拿它们做等号，本跑那一笔永远被判成「别人的」。 */
  it("自报 PR 号先回答「号是谁的」：是别张 PR ⇒ 别人的；是本 PR ⇒ 还要过 sha 那一层", () => {
    const MERGED = "6bdbab322261f07df80f887ff16d4cbb9237d15a";
    const PRERELEASE = "39f8699b0000000000000000000000000000000";
    const owner = { eventUrl: "", sha: MERGED, title: "fix(ci): 回读 (#6436) (#6438)" };
    /* 自报别张 PR 的号 ⇒ 别人的（这一层与 sha 无不同源无关）。 */
    expect(belongsToOtherRun(owner, { pr: "6436", sha: PRERELEASE })).toBe(true);
    /* 自报本 PR 的号、而绑的 sha 就是本跑预合并 sha ⇒ 入账（同源那一端也合上了）。 */
    expect(belongsToOtherRun(owner, { pr: "6438", sha: MERGED })).toBe(false);
    /* ⚠️ **自报本 PR 的号，不等于「这是本跑的」**（ISSUE #6472 · 现场 PR #6466 ·
     * `cnb-6fk-1k9g1p35t`）：`pull_request` build 被 `cancel-in-progress` 换代之后，
     * 上一代 run 的回调挂在一笔永远等不到 PR 事件的旧 sha 上 —— 号是本 PR 的，绑的
     * sha 却不是本跑那一枚。旧判据在这一格 `return false`（入账），于是「本 PR 的旧跑」
     * 被当成本跑判了红/绿；现在它落进 `others`，话术另行念（`otherRunLines`）。 */
    expect(belongsToOtherRun(owner, { pr: "6438", sha: PRERELEASE })).toBe(true);
    /* 没自报号 ⇒ 退回 sha 那一层：与本跑预合并 sha 或本分支头 sha 任一相同即入账。 */
    expect(belongsToOtherRun({ sha: MERGED }, { pr: "6438", sha: PRERELEASE })).toBe(true);
    expect(
      belongsToOtherRun({ sha: MERGED }, { headSha: MERGED, pr: "6438", sha: PRERELEASE }),
    ).toBe(false);
    /* 什么都没读到 ⇒ 证据缺席不作恶，照旧入账。 */
    expect(belongsToOtherRun({}, { pr: "6438", sha: PRERELEASE })).toBe(false);
  });

  /* 上面那条「对不上 ⇒ 别人的」有一个前提：**本跑预合并 sha 读到过**（ISSUE #6485 ·
   * PR 上那跑现场）。`pull_request` 事件里 `CNB_PULL_REQUEST_MERGE_SHA` 不进容器，
   * `--sha ""` ⇒ `run.sha` 缺；`run.headSha` 也在，于是旧写法只留 `theirs !== head`
   * 半边成立 —— 而回调自报的 sha 是合并态合成提交，本来就与分支头不同源，于是
   * **本跑自己那笔回调被稳稳判成「别人的」**，结论锁在 `2`。 */
  it("本跑预合并 sha 读不到时，「与分支头对不上」不构成「别人的」", () => {
    const MERGED = "6bdbab322261f07df80f887ff16d4cbb9237d15a";
    const HEAD = "edcd9a0871374d9c85ca72fe14a305e5493b2d34";
    /* 自报 sha ≠ 分支头，而本跑预合并 sha 缺席 ⇒ 比不出来，照旧入账（不作恶）。 */
    expect(
      belongsToOtherRun({ sha: MERGED, selfReported: true }, { headSha: HEAD, pr: "6485" }),
    ).toBe(false);
    /* 预合并 sha 在场、两端都读得到 ⇒ 仍按「对不上就是另一跑」判（判据没松）。 */
    expect(
      belongsToOtherRun(
        { sha: MERGED, selfReported: true },
        { headSha: HEAD, pr: "6485", sha: "1f00f00d00000000000000000000000000000000" },
      ),
    ).toBe(true);
    /* 自报 sha 与分支头相同呢？那是本跑那一笔（合成提交的 head），入账。 */
    expect(
      belongsToOtherRun(
        { sha: HEAD, selfReported: true },
        { headSha: HEAD, pr: "6485", sha: "1f00f00d00000000000000000000000000000000" },
      ),
    ).toBe(false);
  });

  /* 本单的另一半期望：**读数自洽** —— `readCallbackStatus` 判「本跑」时，
   * `attributionLines` 对同一笔也必须念「本跑」，不许一处折码、另一处说缺 sha。 */
  it("归属与身份读数同源：自报本跑号时两处都念「本跑」", () => {
    const MERGED = "6bdbab322261f07df80f887ff16d4cbb9237d15a";
    const owners = new Map([[snOf(1), { eventUrl: "", sha: MERGED, title: "fix(ci): x (#6442)" }]]);
    /* 绑的 sha 就是本跑预合并 sha：自报号 + 同源 sha 两枚合上，才是「本跑那一笔」。 */
    const status = readCallbackStatus({ data: [row(1)] }, { pr: "6442", sha: MERGED }, owners);
    expect(status).toMatchObject({ present: true, pr: "6442", state: "failure" });
    expect(verdictFromStatus(status)).toBe(1);
    const lines = attributionLines(status, "", "6442").join("\n");
    expect(lines).toContain("本跑");
    expect(lines).not.toContain("归属不可判");
    expect(lines).not.toContain("不是本跑");
  });

  it("归属判据只认 sha：本跑那份入账、别的 sha 那份不入账、证据缺席照旧入账", () => {
    expect(belongsToOtherRun({ sha: MERGE_SHA }, { sha: MERGE_SHA.toUpperCase() })).toBe(false);
    expect(belongsToOtherRun({ sha: MERGE_SHA }, { sha: OTHER_SHA })).toBe(true);
    /* 证据取不到就不作恶：本跑 sha 缺席 / 那笔 build 没 sha 值 ⇒ 照旧入账。 */
    expect(belongsToOtherRun({ sha: MERGE_SHA }, { sha: "" })).toBe(false);
    expect(belongsToOtherRun({ sha: "" }, { sha: OTHER_SHA })).toBe(false);
  });

  it("只有别人那笔 ⇒ 不入账（present=false，进 others）；本跑到了就照样判", () => {
    const owners = new Map([
      [snOf(1), MERGE_SHA],
      [snOf(2), OTHER_SHA],
    ]);
    const only = readCallbackStatus({ data: [row(1)] }, { sha: OTHER_SHA }, owners);
    expect(only.present).toBe(false);
    expect(only.others).toHaveLength(1);
    expect(only.others[0]).toMatchObject({ sha: MERGE_SHA, sn: snOf(1), state: "failure" });
    expect(verdictFromStatus(only)).toBe(2);
    const mine = readCallbackStatus(
      { data: [row(1), row(2, { state: "success" })] },
      { sha: OTHER_SHA },
      owners,
    );
    expect(mine).toMatchObject({ present: true, state: "success" });
    expect(mine.others).toHaveLength(1);
  });

  it("同一跑里后写覆盖前写；换了代（流水线 id 不同）时先到者为准", () => {
    const owners = new Map([
      [snOf(1), MERGE_SHA],
      [snOf(2), MERGE_SHA],
    ]);
    const sameRun = readCallbackStatus(
      {
        data: [
          row(1, { state: "failure", updated_at: "2026-12-07T01:00:00Z" }),
          row(2, { state: "success", updated_at: "2026-12-07T02:00:00Z" }),
        ],
      },
      { sha: MERGE_SHA },
      owners,
    );
    expect(sameRun.state).toBe("success");
    /* 旧代那条晚写（同一 sha，只是 pipeline id 不同）：不许把新代翻掉。 */
    const acrossGenerations = readCallbackStatus(
      {
        data: [
          row(1, { context: `${STATUS_PREFIX}/cnb-new-1(GA 判决回调)`, state: "success" }),
          row(2, {
            context: `${STATUS_PREFIX}/cnb-old-1(GA 判决回调)`,
            state: "failure",
            updated_at: "2026-12-07T03:00:00Z",
          }),
        ],
      },
      { sha: MERGE_SHA },
      owners,
    );
    expect(acrossGenerations.state).toBe("success");
  });

  it("主流程：#6237 现场 —— 平台只有别人 sha 那笔 failure，到预算 ⇒ 2（不是 1）", async () => {
    const lines: Array<string> = [];
    let n = 0;
    const code = await main({
      argv: ["--pr", "6237", "--repo", "moon-read/comfy-app-t3", "--budget-ms", "1"],
      env: { CNB_PULL_REQUEST_MERGE_SHA: OTHER_SHA, CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({ json: () => Promise.resolve({ data: [row(1)] }), ok: true, status: 200 }),
      now: () => (n++ === 0 ? 0 : 60_000),
      run: ownersRunner({ [snOf(1)]: MERGE_SHA }),
      sleep: () => undefined,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("不入账");
    expect(all).toContain("不是本跑");
    expect(all).toContain("status 缺席");
    /* 别人的红不许被读成 PR 的决定，也不许被读成「有日志可取」（那是判红才给的提示）。 */
    expect(all).not.toContain("错误日志怎么取");
  });

  it("主流程：本跑那笔在 ⇒ 照常折退码（--sha 大小写不敏感）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6241", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA.toUpperCase()],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () => Promise.resolve({ data: [row(1, { state: "success" })] }),
          ok: true,
          status: 200,
        }),
      run: ownersRunner({ [snOf(1)]: MERGE_SHA }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).not.toContain("不入账");
  });

  /* ⚠️ 判据在这一格上**改过**（#6372 第三跑）：从前是「归属表读不到 ⇒ 照旧入账」，
   * 于是 `cnb` 不可用（PR 档令牌没有 `repo-cnb-history:r`，环 1 / 环 2 全 403）时，
   * 一笔来路不明的 `failure` 会被**直接折红**—— 而 `attributionLines` 对同一笔念的是
   * 「归属不可判」。两句话打架，判决站在激进那一边 = 用「我没读到证据」判本 PR 红。
   * 现在这一档退 `2`（没判过、fail-closed 拦合）。「下一动作」那半句见 ISSUE #6538：
   * 不再念「补读权」（PR 事件上没有开关可改，#2551）。
   * 「照旧入账」那条安全边际没有消失，它退到本跑 sha 也取不到的那一形（见下一组）。 */
  it("归属表读不到（cnb 不可用）⇒ 认不出是谁的，退 2 而不是折红", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    let bindReads = 0;
    const code = await main({
      argv: ["--pr", "6237", "--repo", "moon-read/comfy-app-t3", "--sha", OTHER_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, _init: unknown) => {
        /* `polls` 只计 status 那一问：这条断言判的是「一眼收工、不把预算花在同一个空表上」，
         * 而绑定注解是**另一个端点**（`commit-annotations`）。混在一起会把「认不出时多问了一格」
         * 误读成「多轮了一次 status」—— 那是两件事，必须分开数。 */
        if (url.includes("commit-annotations")) {
          bindReads += 1;
        } else {
          polls += 1;
        }
        return Promise.resolve({
          json: () => Promise.resolve({ data: [row(1, { state: "failure" })] }),
          ok: true,
          status: 200,
        });
      },
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 证据读不到不是「再等等就变出来」：一眼收工，不把 70m 预算花在同一个空表上。 */
    expect(polls).toBe(1);
    /* 认不出这一档确实去问了绑定注解一次（那是它的升级出口）；但这份应答里没有绑定键
     * ⇒ 判决照旧 `2`，没有被「多问了一格」偷偷翻成红或绿。 */
    expect(bindReads).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("归属：回调构建列表读不成");
    expect(all).not.toContain("不入账");
    expect(all).toContain("认不出归属");
    /* 本跑绿红未知 ≠ 本跑判红（ISSUE #6545）：话术分档锁在这条结论行上。 */
    expect(all).toContain("绿红未知");
  });

  /* 绑定注解是上面那一档的**升级出口**（规范 §13.5.33.15）：
   * 归属表读不成（PR 档令牌结构性没有 `repo-cnb-history:r`），但预合并 sha 的元数据里
   * 躺着本次派发的 `ga-build` + `ga-at`，而那条读路径不要构建历史读权 ⇒ 归属认得下，
   * 这一跑的结论按 status 自己折（红就是红），不再念「绿红未知」。 */
  it("归属表读不成、但绑定注解认下同一笔回调 ⇒ 按 status 折红（不再折 2）", async () => {
    const lines: Array<string> = [];
    const atSec = Math.floor(Date.now() / 1000) + 5; // 派发发生在本次回读开窗之后
    const code = await main({
      argv: ["--pr", "6722", "--repo", "moon-read/comfy-app-t3", "--sha", OTHER_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, _init: unknown) =>
        Promise.resolve(
          url.includes("commit-annotations")
            ? {
                json: () =>
                  Promise.resolve([
                    { key: "ga-at", value: String(atSec) },
                    { key: "ga-build", value: snOf(1) },
                  ]),
                ok: true,
                status: 200,
              }
            : {
                json: () =>
                  Promise.resolve({
                    data: [
                      row(1, {
                        state: "failure",
                        /* 行本身也写于本跑开窗之后 —— 与绑定同向才成立。旧行（写于开窗之前）
                         * 与绑定命中互斥，那一形另有一条用例钉住。 */
                        updated_at: new Date().toISOString(),
                      }),
                    ],
                  }),
                ok: true,
                status: 200,
              },
        ),
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
      log: (line) => lines.push(line),
    });
    const all = lines.join("\n");
    expect(code).toBe(1);
    expect(all).toContain("归属（主证据 = 绑定注解）认下");
    /* 钉的是**结论行**：不再念「exit 2 —— 绿红未知」。（不能直接 not.toContain(绿红未知) ——
     * 认下那一行的解释里就带着这几个字，那是在说「不再折它」，不是还在折它。） */
    expect(all).not.toContain("结论：exit 2");
    expect(all).toContain("state=failure ⇒ 红");
    /* 降级不许静默：认下那一行要同时说清旁证这次没参与。 */
    expect(all).toContain("旁证");
  });

  /* 两处读数互斥 ⇒ 不认下。可达性与方向都记在 `bindChannel` 那段：写侧「归属绑定写入」格在
   * 「GA 结论判定」**之前**，同一条回调 build 按顺序跑 ⇒ `ga-at <= updated_at` 恒成立，
   * 于是「注解在本跑开窗之后、行却写于开窗之前」只能是仪器坏了，不是证据。 */
  it("绑定说 hit、那一行自己说写于开窗之前 ⇒ 两处矛盾 ⇒ 不认下，照旧折 2", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6736", "--repo", "moon-read/comfy-app-t3", "--sha", OTHER_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, _init: unknown) =>
        Promise.resolve(
          url.includes("commit-annotations")
            ? {
                json: () =>
                  Promise.resolve([
                    { key: "ga-at", value: String(Math.floor(Date.now() / 1000) + 5) },
                    { key: "ga-build", value: snOf(1) },
                  ]),
                ok: true,
                status: 200,
              }
            : {
                // 默认那条行的 updated_at 远早于本跑开窗 ⇒ 走的是旧行那一形。
                json: () => Promise.resolve({ data: [row(1, { state: "failure" })] }),
                ok: true,
                status: 200,
              },
        ),
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
      log: (line) => lines.push(line),
    });
    const all = lines.join("\n");
    expect(code).toBe(2);
    expect(all).toContain("互相矛盾");
    expect(all).toContain("结论：exit 2");
  });

  /* 反过来也要钉住：绑定注解**不是**新承重锚。键躺着但属于上一跑（时刻早于本跑开窗）
   * ⇒ 判决退回现状折 2，且要说清为什么没拿它翻案（假权威比没证据更坏）。 */
  it("绑定注解是上一跑留下的 ⇒ 不翻本跑判决，照旧折 2", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6722", "--repo", "moon-read/comfy-app-t3", "--sha", OTHER_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, _init: unknown) =>
        Promise.resolve(
          url.includes("commit-annotations")
            ? {
                json: () =>
                  Promise.resolve([
                    { key: "ga-at", value: String(Math.floor(Date.now() / 1000) - 7200) },
                    { key: "ga-build", value: snOf(1) },
                  ]),
                ok: true,
                status: 200,
              }
            : {
                json: () => Promise.resolve({ data: [row(1, { state: "failure" })] }),
                ok: true,
                status: 200,
              },
        ),
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
      log: (line) => lines.push(line),
    });
    const all = lines.join("\n");
    expect(code).toBe(2);
    expect(all).toContain("上一跑");
    expect(all).toContain("绿红未知");
  });
});

describe("判红时念得出「这条红是谁的」（ISSUE #6369）", () => {
  const MERGE_SHA = "765a0613aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  /** 一条带完整身份读数的本族 status（`target_url` 指向那笔回调 build 的日志页）。 */
  const row = (over: Record<string, unknown> = {}) => ({
    context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
    description: "failure [2m42s]",
    state: "failure",
    target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-4lm-1k9b0sjh2#001",
    updated_at: "2026-12-08T14:52:23Z",
    ...over,
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("解析器把身份读数一起交出来（sn / 绑的 sha / 写入时刻）", () => {
    const status = readCallbackStatus({ data: [row()] }, { sha: MERGE_SHA });
    expect(status.sn).toBe("cnb-4lm-1k9b0sjh2");
    expect(status.updatedAt).toBe("2026-12-08T14:52:23Z");
    expect(status.context).toBe(`${STATUS_PREFIX}/pipeline-1(GA 判决回调)`);
    /* 没给归属表 ⇒ sha 认不出（空串），但 sn 与写入时刻照样在。 */
    expect(status.sha).toBe("");
  });

  it("归属表给得出 sha ⇒ 读数里带上「是不是本跑」", () => {
    const owners = new Map([["cnb-4lm-1k9b0sjh2", MERGE_SHA]]);
    const lines = attributionLines(
      readCallbackStatus({ data: [row()] }, { sha: MERGE_SHA }, owners),
      MERGE_SHA,
    ).join("\n");
    expect(lines).toContain("回调 build=cnb-4lm-1k9b0sjh2");
    expect(lines).toContain("绑 sha=765a0613");
    expect(lines).toContain("写入 2026-12-08T14:52:23Z");
    expect(lines).toContain("· 本跑");
  });

  it("绑的 sha 认得出时，读数自己说「是不是本跑」（不让读者去猜）", () => {
    /* `readCallbackStatus` 拿到归属表后会先把「不是本跑」的那几条筛进 `others`
     * （#6240），所以「不同源」在解析器那一层表现为 `present=false` —— 这是既有
     * 归属链的读数，本组用例不重造它。`attributionLines` 自己那一句「不是本跑」
     * 覆盖的是另一档：**本跑那一笔认不出绑的 sha**（定向查没答）而调用方带着
     * 别的 sha 去问的情形。 */
    const status = readCallbackStatus({ data: [row()] }, { sha: MERGE_SHA }, new Map());
    const other = `029f716a${"b".repeat(32)}`;
    const lines = attributionLines({ ...status, sha: other }, MERGE_SHA).join("\n");
    expect(lines).toContain("绑 sha=029f716a");
    expect(lines).toContain("不是本跑");
    /* 认不出（空 sha）⇒ 明写「归属不可判」，不冒充本跑也不冒充别人。 */
    expect(attributionLines({ ...status, sha: "" }, MERGE_SHA).join("\n")).toContain("归属不可判");
  });

  it("没东西可念时不出空壳行（缺席不是一条读数）", () => {
    expect(attributionLines({}, MERGE_SHA)).toEqual([]);
    expect(attributionLines({ context: "", sha: "", sn: "", updatedAt: "" }, "")).toEqual([]);
  });

  it("主流程判红 ⇒ 归属读数与取日志指针一起念出来", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6365", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [row()] }),
      /* 归户**认得出**（#6372 第三跑起：认不出的那一档退 2，不再折红）——
       * 这条 build 的 `target_url` 里那串 sn 必须能从平台读回它绑的 sha。 */
      run: (_cmd: string, args: Array<string>) => ({
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: {
            data: args.includes("--sn") ? [{ sha: MERGE_SHA, sn: "cnb-4lm-1k9b0sjh2" }] : [],
          },
        }),
      }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain(`这条读数属于：context=${STATUS_PREFIX}`);
    expect(all).toContain("回调 build=cnb-4lm-1k9b0sjh2");
    expect(all).toContain("pnpm ship --gh-logs pr:6365");
  });

  it("--json 仍只给一行机器读数：归属散文不掺进去", async () => {
    /* 归属链自己的读数是**日志**、不是结论行：`--json` 的契约（一行机器读数）由上面
     * 那组老用例守着，这里只判「新加的归属散文没有被塞进机器读数那一行」。 */
    const lines: Array<string> = [];
    await main({
      argv: [
        "--pr",
        "6365",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--json",
        /* 取证那一跳会自己打「归户证据缺席」一行（它不是机器读数，但也不是本组要判
         * 的东西）；`--json` 的契约由上面那组老用例守着，这里只看归属散文没掺进去。 */
        "--skip-evidence",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [row()] }),
      run: () => ({ error: null, status: 1, stderr: "boom", stdout: "" }),
      log: (line) => lines.push(line),
    });
    const machine = lines.filter((line) => line.trimStart().startsWith("{"));
    expect(machine).toHaveLength(1);
    expect(() => {
      JSON.parse(machine[0] ?? "");
    }).not.toThrow();
    expect(lines.join("\n")).not.toContain("这条读数属于");
  });
});

describe("看见的回调一笔都不是本跑 ⇒ 提前收工，不是红（ISSUE #6372）", () => {
  const MERGE_SHA = "029f716aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const OTHER_SHA = "e3ff192ccccccccccccccccccccccccccccccccc";
  const snOf = (n: number) => `cnb-cb-${n}`;
  /** 一条带身份读数的本族 status；`target_url` 指向那笔回调 build 的日志页。 */
  const row = (n: number, over: Record<string, unknown> = {}) => ({
    context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`,
    description: "error [4s]",
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${snOf(n)}#001`,
    updated_at: "2026-12-08T16:13:31Z",
    ...over,
  });
  /** 归属链的假执行者：按 sn 回那笔 build 绑的 sha（形状照平台的 `-v` 信封）。 */
  const ownersRunner =
    (owners: Record<string, string>) => (_cmd: string, _args: Array<string>) => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({
        data: { data: Object.entries(owners).map(([sn, sha]) => ({ sha, sn })), hasMore: false },
      }),
    });

  it("onlyOthersRun：一笔都认不出 sha ⇒ 不算「只属于别人」（证据不全不作恶）", () => {
    expect(onlyOthersRun({ present: false, others: [] })).toBe(false);
    expect(onlyOthersRun({ present: false, others: [{ sha: "" }] })).toBe(false);
    expect(onlyOthersRun({ present: true, others: [{ sha: OTHER_SHA }] })).toBe(false);
    expect(onlyOthersRun({ present: false, others: [{ sha: OTHER_SHA }] })).toBe(true);
    expect(
      onlyOthersRun({ present: false, others: [{ sha: OTHER_SHA }, { sha: MERGE_SHA }] }),
    ).toBe(true);
  });

  it("verdictFromStatus 仍是三态那一个出处：第四档读数不另立一份判定", () => {
    /* 入参照抄 `readCallbackStatus` 的原样返回值：本跑一份没有时 `state` 是空串
     * （「第四档」不是第四种终态，只是「看见了别人的」，折码仍是 2）。 */
    expect(verdictFromStatus({ present: false, state: "", others: [{ sha: OTHER_SHA }] })).toBe(2);
    expect(verdictFromStatus({ present: false, state: "", others: [] })).toBe(2);
  });

  it("notOursLines：逐笔念出「谁的」并给出下一动作（不冒充判红）", () => {
    const lines = notOursLines(
      { others: [{ context: "", sn: snOf(1), sha: OTHER_SHA, state: "error" }] },
      MERGE_SHA,
    ).join("\n");
    expect(lines).toContain(snOf(1));
    expect(lines).toContain(OTHER_SHA.slice(0, 8));
    expect(lines).toContain(MERGE_SHA.slice(0, 8));
    expect(lines).toContain("不同源");
    expect(lines).toContain("为什么不折红/折绿");
    expect(lines).toContain("ci-ga-verdict-callback.mjs");
  });

  it("主流程：#6365 现场 —— 只有别人 sha 那笔 failure ⇒ 一秒不轮询，exit 2 并念出是哪一笔", async () => {
    const lines: Array<string> = [];
    let fetched = 0;
    const code = await main({
      argv: ["--pr", "6365", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) => {
        fetched += 1;
        return Promise.resolve({
          json: () => Promise.resolve({ data: [row(1)] }),
          ok: true,
          status: 200,
        });
      },
      run: ownersRunner({ [snOf(1)]: OTHER_SHA }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 只读一眼就该收工：不该把 70m 预算花在一个永远不会变成「本跑的结论」的东西上。 */
    expect(fetched).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("不是本跑的");
    expect(all).toContain(snOf(1));
    /* 别人的失败不许被读成本 PR 的红，也不许给出「错误日志怎么取」（那是判红才给的提示）。 */
    expect(all).not.toContain("错误日志怎么取");
  });

  it("主流程：别人那笔 + 本跑那笔并存 ⇒ 照常折本跑的退码", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6372", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () => Promise.resolve({ data: [row(1), row(2, { state: "success" })] }),
          ok: true,
          status: 200,
        }),
      run: ownersRunner({ [snOf(1)]: OTHER_SHA, [snOf(2)]: MERGE_SHA }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).not.toContain("不是本跑的");
  });

  it("--json 仍只给一行机器读数（第四档读数不掺散文）", async () => {
    const lines: Array<string> = [];
    await main({
      argv: [
        "--pr",
        "6365",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--json",
        "--skip-evidence",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () => Promise.resolve({ data: [row(1)] }),
          ok: true,
          status: 200,
        }),
      run: ownersRunner({ [snOf(1)]: OTHER_SHA }),
      log: (line) => lines.push(line),
    });
    const machine = lines.filter((line) => line.trimStart().startsWith("{"));
    expect(machine).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("不是本跑的");
  });
});

describe("预合并 sha 取自应答信封（#6372：--sha 与平台注入都取不到）", () => {
  const MERGE_SHA = "4b901d1e05b98573c764fb2090ac7abdecbff45d";
  const OTHER_SHA = "9f15afe6264042ceeff4aca7b4750b581ec5bf54";
  const snOf = (n: number) => `cnb-cb-${n}`;
  const CTX_SKELETON = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 与现场同形：信封顶层带 `sha`（本跑预合并 sha），status 项带 `target_url`。 */
  const envelope = (n: number, over: Record<string, unknown> = {}) => ({
    sha: MERGE_SHA,
    statuses: [
      {
        context: CTX_SKELETON,
        state: "error",
        target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${snOf(n)}#001`,
        updated_at: "2026-12-08T16:38:49Z",
      },
    ],
    ...over,
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("本跑那笔（归户认得出绑的就是信封 sha）⇒ 照常判红，不被当成别人", async () => {
    const lines: Array<string> = [];
    const code = await main({
      /* 不给 `--sha`、env 里也没有 —— 与 CI 那一格逐字同形。 */
      argv: ["--pr", "6372", "--repo", "moon-read/comfy-app-t3"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch(envelope(1)),
      run: (_cmd: string, args: Array<string>) => ({
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { data: args.includes("--sn") ? [{ sha: MERGE_SHA, sn: snOf(1) }] : [] },
        }),
      }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("本跑预合并 sha 取自应答信封");
    /* 归户认出来了 ⇒ 不入账那一行不该出现，也不该走「不是本跑的」。 */
    expect(all).not.toContain("不入账");
    expect(all).toContain("本跑");
  });

  it("归户认得出、但那笔绑的是别人的 sha ⇒ 提前收工 exit 2", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: ["--pr", "6372", "--repo", "moon-read/comfy-app-t3"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope(1))(url, init);
      },
      run: (_cmd: string, args: Array<string>) => ({
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { data: args.includes("--sn") ? [{ sha: OTHER_SHA, sn: snOf(1) }] : [] },
        }),
      }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    expect(polls).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("不是本跑的");
    expect(all).toContain(OTHER_SHA.slice(0, 8));
  });
});

describe("归属链两环都读不到时，读不出来 ≠ 它是本跑的（#6372 第三跑现场）", () => {
  /* 现场：`cnb-3n3-1k9b8ijmj`（PR #6372 · sha 78acb63a）。
   *   · 环 1 定向查 `build get-build-logs --sn <sn>`、环 2 翻页 `--event …` **全 403**
   *     （PR 档令牌没有 `repo-cnb-history:r`，#3491）⇒ 归属表恒为空；
   *   · status 里那笔 `state=error` 就是本跑自己的回调，`target_url` 上有它的 sn；
   *   · 上一版按 `#6240` 的「认不出 ⇒ 照旧入账」把它折成了**红**，而同一进程下一行
   *     `attributionLines` 对**同一笔**念的是「归属不可判：缺 sha 读数」—— 两句话打架，
   *     判决站在激进那一边，等于用「我没读到证据」判本 PR 红。
   * 修法：这一档退 `2`（没判过、fail-closed 拦合）。
   * ⚠️ 「下一动作」那半句改过一版（ISSUE #6538）：原先念「补读权」，可那一枚读权在 PR
   * 事件上**没有开关可改**（#2551），印成下一动作只把人指向一条走不通的路。 */
  const MERGE_SHA = "78acb63acd66422b623a1a01ccea156f803504e8";
  const sn = "cnb-sm7-1k9b8n4a5";
  const envelope = {
    sha: MERGE_SHA,
    statuses: [
      {
        context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`,
        state: "error",
        target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
        updated_at: "2026-12-08T16:45:28Z",
      },
    ],
  };
  /** 平台令牌读不到历史：两环都 403（`status !== 0` ⇒ 脚本回空串）。 */
  const denied = () => ({ error: null, status: 1, stderr: "403", stdout: "" });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("status 是 error 但归属表读不到 ⇒ 2（不是 1），且不把 70m 等完", async () => {
    /* 收工那一半被改过两次，两次的判据都留在这一行：
     *   · #6452：`denied` 与「平台答了空表」分开之后，403 那一形不再**一眼**收工
     *     （那时的断言是 `polls > 1`）——「我读不出来」不等于「本跑的回调不会来」；
     *   · #6477：可那一改把**终态**那一档也拖住了（现场 PR #6466 的 `error` 读了 70m）。
     *     本笔已是终态 ⇒ 等的只可能是归属读数，而 403 下那一份**结构性**到不了
     *     ⇒ 回到一眼收工。退码一个字没变（2），「不许折红」那三条断言也一字未动。 */
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope)(url, init);
      },
      run: denied,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 终态 + 结构性读不到 ⇒ 收工（#6477）。 */
    expect(polls).toBe(1);
    const all = lines.join("\n");
    /* 认不出 ⇒ 不许折红：既没有「⇒ 红」那行，也没有判红才给的取日志指针。 */
    expect(all).not.toContain("⇒ 红");
    expect(all).not.toContain("错误日志怎么取");
    expect(all).toContain("认不出归属");
    expect(all).toContain("绿红未知");
    /* 那枚读权在 PR 档上改不了 ⇒ 只作为背景出现，不许是下一动作（#6452）。 */
    expect(all).toContain("没有开关可改");
  });

  it("那一笔还没终态（pending）⇒ 照旧等，不拿「没读权」替 GA 抢答", async () => {
    /* `cnb-m8e-1k9ba2upc` 现场：`state=pending`（回调 build 还在跑、GA 结论在路上），
     * 而这一档当时一看认不出就收工退 2 —— 等于用「我没读权」替 GA 抢答，而它随后
     * 就把 `success` 送回来了（`cnb-aag-1k9baanci`）。没终态 = 还有得等。 */
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: ["--pr", "6372", "--repo", "moon-read/comfy-app-t3", "--budget-ms", "1200"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch({
          ...envelope,
          statuses: [{ ...envelope.statuses[0], state: "pending" }],
        })(url, init);
      },
      run: denied,
      log: (line) => lines.push(line),
    });
    /* 预算到点仍是没判过（2），但**不是**一眼收工：它一直在等。 */
    expect(code).toBe(2);
    expect(polls).toBeGreaterThan(1);
    expect(lines.join("\n")).toContain("继续等");
    expect(lines.join("\n")).not.toContain("认不出归属");
  });

  it("本跑 sha 也读不到 ⇒ 仍是「照旧入账」（证据不全不作恶，不替读者判红）", () => {
    /* 字母形态：本跑 sha 与信封 sha 都缺席 ⇒ 连「该挂哪笔」都比不了，此时不许把
     * 「我不知道」升格成一个退码结论 —— 与 #6240 的安全边际同一条口径。 */
    const status = readCallbackStatus({ statuses: envelope.statuses }, { sha: "" }, new Map(), {
      ownersRead: true,
      payloadSha: "",
    });
    expect(status.unverified).toBe(false);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("归属链这一眼压根没问 ⇒ 不判成「认不出」（与从前逐字同形）", () => {
    const status = readCallbackStatus(
      { statuses: envelope.statuses },
      { sha: MERGE_SHA },
      new Map(),
      { ownersRead: false, payloadSha: MERGE_SHA },
    );
    expect(status.unverified).toBe(false);
  });

  it("归户认得出绑的是自己的 sha ⇒ unverified 不成立，照常判红", () => {
    const status = readCallbackStatus(
      { statuses: envelope.statuses },
      { sha: MERGE_SHA },
      new Map([[sn, MERGE_SHA]]),
      { ownersRead: true, payloadSha: MERGE_SHA },
    );
    expect(status.unverified).toBe(false);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("--json 仍只给一行机器读数，这一档也不掺散文", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        "--json",
        /* 读权被拒那一档不再提前收工（ISSUE #6452）⇒ 用例自己把预算压到 1ms，
         * 不靠「一眼收工」那一支到点。 */
        "--budget-ms",
        "1",
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch(envelope),
      run: denied,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    const machine = lines.filter((line) => line.trim().startsWith("{"));
    expect(machine).toHaveLength(1);
    expect(machine[0]).toContain('"code":2');
    expect(lines.join("\n")).not.toContain("认不出归属");
  });

  /* ---- #6372 第四跑 `cnb-m8e-1k9ba2upc` 现场：认不出归属的两个方向都错了一格 ---- */

  it("未终态（pending）时不做「认不出」收工：等到终态才是结论", async () => {
    /* 现场读数：`回调 build=cnb-aag-1k9baanci · state=pending · 绑 sha=(未标)` ⇒ 4m 收工，
     * 而那一笔三秒后就 `success`。归属读权等不来，结论等得来 —— 所以这里等到的
     * 终态必须被读出来（退 0 / 日志写「绿」），而不是继续退 2。 */
    const lines: Array<string> = [];
    const states = ["pending", "pending", "success"];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        /* 这一条钉的是「等到终态才是结论」这件事本身，不是那一拍有多长：默认那一拍是
         * 另一眼，用例会空等 10s 并撞上 30s 的用例预算（落终态之后还要再等一拍才收工，
         * 见 #6519）。等待本身与它的读数由 #6519 那两条钉。 */
        "--final-look-wait-ms",
        "0",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: () => {
        const state = states[Math.min(polls, states.length - 1)] ?? "success";
        polls += 1;
        return Promise.resolve({
          json: () =>
            Promise.resolve({
              sha: MERGE_SHA,
              statuses: [
                {
                  context: CTX,
                  state,
                  target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
                  updated_at: "2026-12-08T17:13:27Z",
                },
              ],
            }),
          ok: true,
          status: 200,
        });
      },
      run: denied,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    expect(polls).toBe(3);
    const all = lines.join("\n");
    expect(all).toContain("未终态");
    expect(all).not.toContain("认不出归属");
  });

  it("终态 success + 认不出归属 ⇒ 仍判绿，不拿读不到的读权拦已到的结论", async () => {
    /* GA 自己把绿送到了；归属只说明「查不到这条 status 属于哪一跑」，不说明绿不成立。 */
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6372", "--repo", "moon-read/comfy-app-t3"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        sha: MERGE_SHA,
        statuses: [
          {
            context: CTX,
            state: "success",
            target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
            updated_at: "2026-12-08T17:13:27Z",
          },
        ],
      }),
      run: denied,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    const all = lines.join("\n");
    expect(all).toContain("⇒ 绿");
    expect(all).not.toContain("认不出归属");
  });

  it("终态 error + 认不出归属 ⇒ 仍是 2，且读权被拒时**也**收工（ISSUE #6477 再改这一半）", async () => {
    /* 退码与「认不出」这个结论一个字没改。收工那一半改过两次：
     *   · #6452：`denied` 与「平台答了空表」分开之后，403 那一形不再**一眼**收工
     *     （现场 2.1s 收工读起来像替 GA 抢答）；
     *   · #6477：那条「不提前收工」把**终态**那一档也一起拖住了 —— 现场
     *     （PR #6466 · `cnb-tvv-1k9fpk6im`）本笔从第一眼就是 `error`，却按「还没判完」
     *     读了 70m。本笔已是终态时，等的只可能是归属读数，而 403 下那一份结构性到不了。
     * ⇒ 现在收工，话术说清成因（`ownersDeniedLines` 末行也同步改掉了「走满预算」）。 */
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope)(url, init);
      },
      run: denied,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 终态 ⇒ 不再把预算走满（#6477）。 */
    expect(polls).toBe(1);
    expect(lines.join("\n")).toContain("认不出归属");
    expect(lines.join("\n")).toContain("绿红未知");
  });
});

describe("「认不出归属」只对问过平台、且本笔已报终态的那一笔成立（#6372 第四跑）", () => {
  /* 现场：`cnb-fmq-1k9b9qfsi`（PR #6372 · sha ff51260f）。那一跑唯一的红格是
   * `stage-0 GA 回调结论回读`，而它的日志与自己的话术打架：
   *   · 归属链两环**都跑了、都答了空**（`build get-build-logs --sn …` 与翻页列表
   *     各答 `data: []`；注意它连「列表取不到」那一行都没打 ⇒ 是「问过、没答」，不是
   *     「没问过」）；
   *   · 本跑那一笔是 `state=pending`（未终态，本该继续等那 70m 预算）；
   *   · 却打出 `结论：exit 2 —— 本跑那一笔**认不出归属**` 并一秒收工，把下一动作指到
   *     「补读权 `repo-cnb-history:r`」—— 而补了读权，那一笔也还是 pending。
   * 修法：`unverified` 加两条前提 ——「归属链问过平台却没给出记录」（新读数
   * `ownersUnanswered`）与「本笔已经报出终态」（pending 那一档本来就没有结论可折）。
   * 判据仍在 `verdictFromStatus` 那一个出处，一个退码词都没改。 */
  const MERGE_SHA = "ff51260f388514c8592137115f33046065af6b07";
  const sn = "cnb-89a-1k9ba1c0j";
  const CTX_SKELETON = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 与现场同形：信封顶层带本跑 sha，status 项带那笔回调 build 的日志页。 */
  const envelope = (state: string) => ({
    sha: MERGE_SHA,
    statuses: [
      {
        context: CTX_SKELETON,
        state,
        target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
        updated_at: "2026-12-08T17:08:21Z",
      },
    ],
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 归属链两环**都答了空**：这才是现场那一形（没答 ≠ 没问）。 */
  const emptyAnswer = (_cmd: string, _args: Array<string>) => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify({ data: { data: [], hasMore: false } }),
  });

  it("本跑那笔是 pending、归属链问过没答 ⇒ 继续等（不再一秒收工、不念「认不出」）", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        /* 预算压到 40ms、轮询间隔 10ms：到点前必然多看一眼 —— 一眼收工的那一版
         * （修复前）在这里恒为 1，而 `polls > 1` 就是「它在等」的当场读数。 */
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
        "--skip-evidence",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope("pending"))(url, init);
      },
      run: emptyAnswer,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 真的是**等满预算**才退回来，而不是一眼收工。 */
    expect(polls).toBeGreaterThan(1);
    const all = lines.join("\n");
    expect(all).not.toContain("认不出归属");
    expect(all).not.toContain("repo-cnb-history:r");
  });

  it("本跑那笔报出终态、归属链问过没答 ⇒ 仍按「认不出」退 2（第三跑那一档不倒退）", () => {
    const asked = new Set([sn]);
    const status = readCallbackStatus(envelope("error"), { sha: MERGE_SHA }, new Map(), {
      ownersRead: true,
      ownersUnanswered: asked,
      payloadSha: MERGE_SHA,
    });
    expect(status.unverified).toBe(true);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("本跑那笔报出终态、但这一笔压根没问过平台 ⇒ 照旧入账（证据不全不作恶）", () => {
    /* `ownersUnanswered` 在场但**没有**这一串 sn：这一眼没问它，就不许把
     * 「我不知道」升格成结论 —— 与 #6240 的安全边际同一条口径。 */
    const status = readCallbackStatus(envelope("error"), { sha: MERGE_SHA }, new Map(), {
      ownersRead: true,
      ownersUnanswered: new Set<string>(),
      payloadSha: MERGE_SHA,
    });
    expect(status.unverified).toBe(false);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("--json 仍只给一行机器读数（这一档不掺散文）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6372",
        "--repo",
        "moon-read/comfy-app-t3",
        "--json",
        "--budget-ms",
        "1",
        "--poll-ms",
        "1",
        "--skip-evidence",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch(envelope("pending")),
      run: emptyAnswer,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    const machine = lines.filter((line) => line.trim().startsWith("{"));
    expect(machine).toHaveLength(1);
    expect(machine[0]).toContain('"code":2');
  });
});

describe("回调自己带的 sha 就能认亲：不必绕道 target_url（ISSUE #6437）", () => {
  /* 现场（PR #6436 · 回调 build `cnb-kmv-1k9dcjcni` · 预合并 sha 39f8699b）：
   *   · 那几条 status 项**一个 `target_url` 都没有** ⇒ 归属链两环连输入都取不到，
   *     一笔都问不出去，本跑自己那笔 `failure` 被念成「没判过」；
   *   · 而回调 build 自己绑着**合并态合成 sha**（6bdbab32），`build get-build-logs
   *     --sha <预合并 sha> --event api_trigger_ga_verdict` 实测直接命中那一条记录，
   *     它的 `title` 尾巴就是 `(#6436)`。
   * 修法：归属链补一环「按本跑预合并 sha 定向枚举」，认出来的按 sn 入表 —— 于是
   * 「回调自己带的 sha 是不是本跑的」不再靠 `target_url` 那条路，真判决不再被念成
   * 「没判过」。退码口径一个字没改（红仍是 1、没结论仍是 2）。 */
  const MERGE_SHA = "39f8699b11111111111111111111111111111111";
  const MERGED_SHA = "6bdbab322261f07df80f887ff16d4cbb9237d15a";
  const sn = "cnb-kmv-1k9dcjcni";
  const CTX_SKELETON = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 与现场同形：信封顶层带本跑预合并 sha，status 项**不带 `target_url`**。 */
  const envelope = {
    sha: MERGE_SHA,
    statuses: [{ context: CTX_SKELETON, description: "failure [74ms]", state: "failure" }],
  };
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 假执行者：只认 `--sha <本跑预合并 sha>` 那一次枚举，其余（定向查 / 翻页）答空。 */
  const byShaRunner = (record: Record<string, unknown>) => (_cmd: string, args: Array<string>) => {
    const narrowed = args.includes("--sha");
    return {
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({
        data: { data: narrowed ? [record] : [], hasMore: false },
      }),
    };
  };

  it("归属链：按本跑预合并 sha 定向枚举认得出那笔回调自报的 PR 号", () => {
    const owners = readCallbackOwners({
      run: byShaRunner({
        eventUrl: `https://cnb.cool/moon-read/comfy-app-t3/-/commit/${MERGED_SHA}`,
        sha: MERGED_SHA,
        sn,
        title: "fix(ci): 结论行不再把别人那几笔的终态念成本跑的 state (#6422) (#6436)",
      }),
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
      mergeSha: MERGE_SHA,
    });
    const owner = owners.get(sn) ?? {};
    expect(owner).toMatchObject({ pr: "6436", sha: MERGED_SHA });
    /* 「按号定向枚举」这一环认出了它自报的 PR 号 —— 这是本单要的那一半（读数不再缺号）。 */
    /* 号对了、绑的 sha 不是本跑的（合并态合成提交）⇒ **不是这一跑的**（ISSUE #6472：
     * 自报本 PR 号只证明「它属于这张 PR」，不证明「它是这一跑判的」）。 */
    expect(belongsToOtherRun(owner, { pr: "6436", sha: MERGE_SHA })).toBe(true);
    /* 同一笔在别的 PR 上仍是「别人的」。 */
    expect(belongsToOtherRun(owner, { pr: "6438", sha: MERGE_SHA })).toBe(true);
    /* 绑的 sha 就是本跑那一枚 ⇒ 入账。 */
    expect(belongsToOtherRun(owner, { pr: "6436", sha: MERGED_SHA })).toBe(false);
  });

  it("没给本跑 sha ⇒ 这一环不发请求（不缺证据也不编证据）", () => {
    const seen: Array<Array<string>> = [];
    const owners = readCallbackOwners({
      run: (_cmd, args) => {
        seen.push(args);
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { data: [] } }),
        };
      },
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
    });
    expect(owners.size).toBe(0);
    expect(seen.some((args) => args.includes("--sha"))).toBe(false);
  });

  it("主流程：#6436 现场 —— 没有 target_url 也读得出本跑那笔 failure ⇒ 退 1，不再念「没判过」", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: ["--pr", "6436", "--repo", "moon-read/comfy-app-t3", "--skip-evidence"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope)(url, init);
      },
      run: byShaRunner({
        eventUrl: `https://cnb.cool/moon-read/comfy-app-t3/-/commit/${MERGED_SHA}`,
        sha: MERGED_SHA,
        sn,
        title: "fix(ci): 结论行不再把别人那几笔的终态念成本跑的 state (#6422) (#6436)",
      }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    expect(polls).toBeGreaterThan(0);
    expect(all).toContain("⇒ 红");
    expect(all).not.toContain("认不出归属");
    /* 判红那一眼仍给「错误日志怎么取」的入口（真判决出现时才给）。 */
    expect(all).toContain("pnpm ship --gh-logs pr:6436");
  });

  /* 这一环按本跑预合并 sha **收窄过**，命中的那几笔本来就是本跑的。所以哪怕它的
   * `title` 里自带别的号（PR 标题里的指代 `(#N)` 不等于「它属于哪张 PR」），也不能
   * 因此把它踢出归属表 —— 踢出去就退回「证据缺席 ⇒ 照旧入账」，一串别人的号反而
   * 变成折红的理由。收窄在前、认亲在后。 */
  it("主流程：枚举命中的那笔自报了别的号 ⇒ 仍按「本跑」入账（收窄在前、认亲在后）", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6436",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "1",
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch(envelope)(url, init);
      },
      run: byShaRunner({
        eventUrl: "",
        sha: MERGED_SHA,
        sn,
        title: "fix(ci): 别人那张单 (#6438)",
      }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(1);
    expect(polls).toBeGreaterThan(0);
    /* 判红那一眼同时念得出「这条红是谁的」（#6437 之前这里只会打「(未标)」）。 */
    const all = lines.join("\n");
    expect(all).toContain("⇒ 红");
    expect(all).toContain("回调 build=cnb-kmv-1k9dcjcni");
    expect(all).not.toContain("(归属不可判：缺 sha 读数)");
  });
});

describe("读权被拒不是「问过没答」：不提前收工、话术不再指「补读权」（ISSUE #6452）", () => {
  /* 现场（ISSUE #6452 · PR #6432 · `cnb-npn-1k9f2un8h`）：这一格在 #6437 之后
   * **2.1s 就退 2** —— 归属链三环全 403（PR 档令牌没有 `repo-cnb-history:r`，而它在
   * PR 事件上没有开关可改），`unverifiedStatus()` 折成「认不出归属」并走提前收工那一支，
   * 70m 预算根本没机会用上。
   *
   * 修法两半：① 回读侧认**回调自报的身份** —— 读它自己的日志那一句
   * `[ga-verdict] callback sha=… pr=…`（`get-build-stage` 走 `repo-cnb-trigger:r`，
   * 正是派发那一跳用的那枚，PR 档一定在），于是「没读权」不再等于「认不出」；
   * ② 万一还是认不出，「被 403 挡回来」这一档**不许**提前收工，话术也不再把人指向
   * 一条走不通的路。
   *
   * ⚠️ 平台**不让我们**写 status 的 `description`：实测写进去的是回调 build 自己的
   * 终态摘要（`success [4.7s]`），回读到的也是它 —— 那条路走不通，别再试第二次。 */
  const MERGE_SHA = `98b6cb7a${"a".repeat(32)}`;
  const sn = "cnb-pqn-1k9f2un8h";
  /** 与现场同形：`description` 是平台自己的摘要（我们写不进去，见上）。 */
  const described = (state: string, over: Record<string, unknown> = {}) => ({
    context: CTX,
    description: `${state} [4.7s]`,
    state,
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T07:43:11Z",
    ...over,
  });
  /** 回调 build 自己的日志那一格（现场原话，ANSI 上色照抄）。 */
  const callbackLog = (pr: string, sha: string) => (cmd: string, args: Array<string>) => {
    if (cmd !== "cnb" || !args.includes("get-build-stage")) {
      return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
    }
    return {
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({
        data: {
          content: [
            "\u001b[32mRunner[10.235.0.46][docker] 2026-12-10 16:31:06 $\u001b[0m",
            `\u001b[37m[ga-verdict] callback sha=${sha} (short=${sha.slice(0, 8)}) pr=${pr} role=callback\u001b[39m`,
          ],
        },
      }),
    };
  };
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /**
   * 两格日志的假执行者（ISSUE #6479）：`stage-0` 回 `stage0`，按名字查到的那一格回 `named`。
   *
   * 现场形态是「`stage-0` 读得到但只有源码行、真格才有自报行」—— 用它验「认不出就该再问」。
   *
   * @param {{lookupStatus?: number, named: string[], stage0: string[]}} io 两格各回什么
   * @returns {{calls: string[], run: (cmd: string, args: string[]) => unknown}} 执行者与调用记录
   */
  const twoStages = (io: {
    lookupStatus?: number;
    named: Array<string>;
    stage0: Array<string>;
  }) => {
    const calls: Array<string> = [];
    const lookupStatus = io.lookupStatus ?? 200;
    const run = (cmd: string, args: Array<string>) => {
      calls.push(`${cmd} ${args.join(" ")}`);
      if (args.includes("get-build-status")) {
        return lookupStatus === 403
          ? { error: null, status: 1, stderr: "403 Forbidden", stdout: "" }
          : {
              error: null,
              status: 0,
              stderr: "",
              stdout: JSON.stringify({
                data: {
                  pipelinesStatus: {
                    "p-001": { stages: [{ id: "stage-9", name: CALLBACK_STAGE_NAME }] },
                  },
                },
              }),
            };
      }
      const id = args[args.indexOf("--stageId") + 1];
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { content: id === "stage-0" ? io.stage0 : io.named } }),
      };
    };
    return { calls, run };
  };

  /** 三环全被读权挡回来（403）—— 现场那一形。 */
  const forbidden = (_cmd: string, _args: Array<string>) => ({
    error: null,
    status: 1,
    stderr: "errcode 10025 / status: 403 Forbidden: missing scope repo-cnb-history:r",
    stdout: "",
  });

  it("读回调自己的日志：从那一句 callback 里认出自报的 PR 号与绑定 sha", () => {
    expect(identityOfCallbackLog(callbackLog("6436", MERGE_SHA), "moon-read/x", sn)).toEqual({
      pr: "6436",
      sha: MERGE_SHA,
    });
    /* 读不到（403 / 空号）⇒ 空串，退回原来的三层判据 —— 证据缺席不作恶。 */
    expect(identityOfCallbackLog(forbidden, "moon-read/x", sn)).toEqual({ pr: "", sha: "" });
    expect(identityOfCallbackLog(callbackLog("6436", MERGE_SHA), "moon-read/x", "")).toEqual({
      pr: "",
      sha: "",
    });
    /* 那一格的名字与 `.cnb.yml` 的 `- name:` 同源（按名字在 stages[] 里认 id）。 */
    expect(CALLBACK_STAGE_NAME).toBe("GA 结论判定");
  });

  it("认格 id 那条 403 也不挡路：回落到 stage-0 照旧认得出自报身份", () => {
    /* 认格 id 那条 `get-build-status` 要构建历史读权（PR 档恒 403，`#3491`）——
     * 它读不到时 `callbackStageId()` 回落 `stage-0`，而**第一读就是它**
     * （ISSUE #6488：先按名字查到的格读，不再「先蒙 `stage-0`、认不出再问结构」——
     * 那一蒙在 `stage-0` 不是判定格时会把答案蒙没，现场 PR #6484 ·
     * `cnb-p79-1k9gb2o1o` 那一跑就是读到了 `Prepare` 的回显）。
     *
     * 这一条钉住的是「回落之后照旧读得到」：403 不是结论，判据一个字没松。 */
    const seen: Array<string> = [];
    const spy = (cmd: string, args: Array<string>) => {
      seen.push(args[1] ?? "");
      return cmd === "cnb" && args[1] === "get-build-status"
        ? { error: null, status: 1, stderr: "403 Forbidden", stdout: "" }
        : callbackLog("6466", MERGE_SHA)(cmd, args);
    };
    expect(identityOfCallbackLog(spy, "moon-read/x", sn)).toEqual({ pr: "6466", sha: MERGE_SHA });
    expect(seen).toContain("get-build-status");
  });

  /* ISSUE #6479 现场（PR #6466 · `cnb-unc-1k9g1utg9`）：「`stage-0` 读得到日志」被当成
   * 「格 id 蒙对了」。那一跑 `stage-0` 回的 `content` 非空，但只有那段 sh 的前半截
   * （`role=${GA_ROLE:-}` 那一族的**源码行**），没有执行出来的自报行 —— 于是旧判据
   * 「读到了 ⇒ 不必再问」让自报身份永远认不出，日志念「这一跑也没认出这一笔」，
   * 而按名字查到的那一格其实答得出 `callback sha=… pr=…`。 */
  it("stage-0 读得到日志但认不出自报身份 ⇒ 仍去问一次流水线结构（#6479 现场）", () => {
    const selfLine = `[ga-verdict] callback sha=${MERGE_SHA} (short=${MERGE_SHA.slice(0, 8)}) pr=6466 role=callback`;
    /* 现场形态：stage-0 只有源码行，真格有自报行 ⇒ 认得出。 */
    const doc = twoStages({ named: [selfLine], stage0: ["role=${GA_ROLE:-}"] });
    expect(identityOfCallbackLog(doc.run, "moon-read/x", sn)).toEqual({
      pr: "6466",
      sha: MERGE_SHA,
    });
    /* 两格都认不出（403 让 `callbackStageId()` 回落 stage-0）⇒ 空串，判决一个字不改。
     * 第二读仍然发生（ISSUE #6488 保留了 `#6479` 的方向：读到的这一格里**既没有**自报行、
     * **也没有**那段 sh 的调用字样 ⇒ 证据不足以说「就是这一格」，认一次格 id 才便宜）——
     * 「多读一次」是这里的代价，改的是「认得出」。第一读读的是**按名字查到的那一格**。 */
    const blind = twoStages({ lookupStatus: 403, named: ["y"], stage0: ["x"] });
    expect(identityOfCallbackLog(blind.run, "moon-read/x", sn)).toEqual({ pr: "", sha: "" });
    expect(blind.calls.filter((one) => one.includes("get-build-stage")).length).toBe(2);
  });

  it("自报的 PR 号就是本跑 ⇒ 入账（不靠构建历史读权也认得出本跑那一笔）", () => {
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [described("failure")] },
      { pr: "6432", sha: MERGE_SHA },
      new Map(),
      {
        identityOf: () => ({ pr: "6432", sha: MERGE_SHA }),
        ownersRead: true,
        payloadSha: MERGE_SHA,
      },
    );
    expect(status.present).toBe(true);
    expect(status.pr).toBe("6432");
    expect(status.sha).toBe(MERGE_SHA);
    expect(status.unverified).toBe(false);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("自报的 PR 号不是本跑 ⇒ 不入账（别人的红不折成本跑的红）", () => {
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [described("failure")] },
      { pr: "6436", sha: MERGE_SHA },
      new Map(),
      {
        identityOf: () => ({ pr: "6432", sha: MERGE_SHA }),
        ownersRead: true,
        payloadSha: MERGE_SHA,
      },
    );
    expect(status.present).toBe(false);
    expect(status.others).toHaveLength(1);
    expect(status.others[0]?.pr).toBe("6432");
    expect(verdictFromStatus(status)).toBe(2);
  });

  /* ISSUE #6473 现场（PR #6466 · build `cnb-l16-1k9g074ha`）：三环 403 ⇒ 只有回调自报那一条
   * 路走得通，而它**读到了 sha、没读到 `pr=`**。旧判据于是退回「sha 等不等」，而自报的 sha
   * 是合并态合成提交（与本跑预合并 sha 天然不同源）⇒ 本跑自己那笔 `state=error` 的回调被
   * 挤进 `others`，日志念「认不出归属」，同一进程下一行 `attributionLines` 又念「(未标)」。
   *
   * 判据改法：自报那一份 sha **不参与**「是不是别人的」的等号（它本来就不该参与），
   * 只有归属链读回来的同源 sha 才拿它比 —— 读不出 PR 号时退回「证据缺席不作恶」。 */
  it("自报身份只读到 sha、没读到 pr ⇒ 不得判成「别人的」（#6473 现场）", () => {
    const MERGED = "6bdbab322261f07df80f887ff16d4cbb9237d15a";
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [described("error")] },
      { pr: "6432", sha: MERGE_SHA },
      new Map(),
      {
        /* 现场形态：日志那一句只认出了 sha，`pr=` 那半段没读出来。 */
        identityOf: () => ({ pr: "", sha: MERGED }),
        ownersRead: true,
        payloadSha: MERGE_SHA,
      },
    );
    expect(status.others).toHaveLength(0);
    expect(status.present).toBe(true);
    expect(status.unverified).toBe(false);
    expect(verdictFromStatus(status)).toBe(1);
    /* 读数自洽：同一笔在身份那一行也得念得出它是本跑的。 */
    expect(attributionLines(status, MERGE_SHA, "6432").join("\n")).not.toContain("不是本跑");
  });

  it("归属链读回来的 sha 仍按等号判：别人的 sha 不入账（#6442 那一档不许退回去）", () => {
    const OTHER = `2c0ffee0${"b".repeat(32)}`;
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [described("failure")] },
      { pr: "6432", sha: MERGE_SHA },
      new Map([[sn, { eventUrl: "", sha: OTHER, title: "fix(ci): x" }]]),
      { ownersRead: true, payloadSha: MERGE_SHA },
    );
    expect(status.present).toBe(false);
    expect(status.others).toHaveLength(1);
    expect(status.others[0]?.sha).toBe(OTHER);
    expect(verdictFromStatus(status)).toBe(2);
  });

  it("归属链被 403 挡回来 ⇒ 传得出 denied 读数（与「答了空表」分得开）", () => {
    const deniedOut = new Set<string>();
    const owners = readCallbackOwners({
      deniedOut,
      log: () => undefined,
      mergeSha: MERGE_SHA,
      run: forbidden,
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
      unanswered: new Set<string>(),
    });
    expect(owners.size).toBe(0);
    expect(deniedOut.has(DENIED_MARK)).toBe(true);
    /* 「认不出」这个结论本身不因 denied 改变（判据仍只有一个出处）；denied 只让
     * 回读格**不提前收工**、并把话术换掉 —— 两件事分开记，别让它变成第二个判据。 */
    const status = readCallbackStatus(
      { statuses: [described("error", { description: "error [4s]" })] },
      { pr: "6432", sha: MERGE_SHA },
      owners,
      {
        denied: true,
        payloadSha: MERGE_SHA,
        ownersRead: true,
        ownersUnanswered: new Set([sn]),
      },
    );
    expect(status.denied).toBe(true);
    expect(status.unverified).toBe(true);
    expect(verdictFromStatus(status)).toBe(1);
  });

  it("ownersDenied 只认那一枚读数，别的一概不算", () => {
    expect(ownersDenied({ denied: true })).toBe(true);
    expect(ownersDenied({})).toBe(false);
    /* 读数缺席不是「被拒」：`denied` 只认那一枚明写的 true。 */
    expect(ownersDenied({ denied: false })).toBe(false);
  });

  /* ISSUE #6538：这一档（「问过没答 / 没问过」）与 `ownersDeniedLines`（403 那一档）是
   * 同一件事的两个出口，但只有后者在 #6452 / #6476 那一轮改了话术。前者留在「补读权 +
   * 送 GA_CALLBACK_SHA」这套 #6437 之后已经过期的口径上 —— 而两套数字都查得住：
   *
   *   · `repo-cnb-history:r` 在 PR 事件上**没有开关可改**（#2551）⇒ 「补读权」不是下一动作；
   *   · `GA_CALLBACK_SHA` **早就在送**（`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`），
   *     回读侧的按 sha 枚举也早在跑（`ci-ga-verdict-status.mjs` 的 `readCallbackOwners` 环 3）⇒ 它不是待办；
   *   · 而那枚 sha 换不来读权：环 3 与环 1 / 环 2 **共用** `get-build-logs` 与同一个 403。
   *     「送 sha 就能读出来」是这句话术真正的误导处。
   *
   * 判据一个字没改：这一档仍退 `2`（fail-closed 拦合）。 */
  it("unverifiedLines：三环都念出来，且不把「补读权 / 送 GA_CALLBACK_SHA」印成下一动作", () => {
    const text = unverifiedLines(
      { context: CTX, sha: MERGE_SHA, sn, state: "error" },
      MERGE_SHA,
    ).join("\n");
    expect(text).toContain("exit 2");
    /* 三环都点到名（旧话术只数「两环」，而 #6437 之后归属链是三环）。 */
    expect(text).toContain("--sn");
    expect(text).toContain("--sha");
    expect(text).toContain("--event");
    /* 三环共用同一枚读权 —— 这是「送 sha 换不来读权」那句话的因果前提。 */
    expect(text).toContain("repo-cnb-history:r");
    /* 两条过期路线都必须被**明说成不是下一动作**，而不是被印成下一动作。 */
    expect(text).toContain("没有开关");
    expect(text).toContain("GA_CALLBACK_SHA");
    expect(text).toContain("都**不是**下一动作");
    /* 唯一还走得通的那条：回调自己的日志（`repo-cnb-trigger:r`）。 */
    expect(text).toContain("get-build-stage");
    expect(text).toContain("repo-cnb-trigger:r");
  });

  it("ownersDeniedLines：下一动作是走得通的那两条，不再印「补读权」", () => {
    const text = ownersDeniedLines(
      { context: CTX, sha: MERGE_SHA, sn, state: "error" },
      MERGE_SHA,
    ).join("\n");
    expect(text).toContain("exit 2");
    /* 那枚读权在 PR 档上改不了 —— 所以它只许作为**背景**出现，不许是下一动作。 */
    expect(text).toContain("没有开关可改");
    expect(text).toContain("日志");
    expect(text).toContain("GA_CALLBACK_SHA");
    /* #6477 之后：终态不再把预算走满 —— 这句话术跟着改，别让日志与行为打架。 */
    expect(text).not.toContain("照旧把预算走满");
  });

  it("主流程：终态 error + 三环 403 + status 没自报身份 ⇒ 收工退 2（ISSUE #6477：终态不再走满预算）", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6432",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch({
          /* 旧形态：`description` 只有状态与耗时，没有自报身份 ⇒ 归属靠读权。 */
          statuses: [described("error", { description: "error [4s]" })],
        })(url, init);
      },
      log: (line) => lines.push(line),
      run: forbidden,
    });
    expect(code).toBe(2);
    /* 本笔已是终态、而归属链**结构性**读不到（403）⇒ 再等也等不到新读数（#6477）。
     * 「读不出来」仍不是「本跑的回调不会来」，所以退码照旧是 2、话术照旧说清成因。 */
    expect(polls).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("认不出归属");
    expect(all).toContain("绿红未知");
    expect(all).toContain("没有开关可改");
    /* 不再把人指向那条走不通的路（旧话术里的「补读权」是下一动作）。 */
    expect(all).not.toContain("而是**补读权**");
  });

  /**
   * 复现 ISSUE #6493 的现场：**自报身份那一读发生在回调还在跑的时候**。
   *
   * 线上（PR #6487 · 回读格 `cnb-1nj-1k9gd264g`）：那一跑已等 6m，回调 build
   * `cnb-294-1k9gdda6d` 还在排队，「自报身份」这一跳读回的是**骨架**（没 content），
   * 而同一格等它跑完有 89 行、第 86 行就是 `callback self sha=f1b467b4… pr=6487`。
   *
   * 旧实现把「没认出来」也缓存到底（`selfReported.set` 无条件落）⇒ 这一跑唯一走得通的
   * 归属证据被永久判死。缓存只该缓存**认出来了的那一份**：没认出来就下一眼重读。
   * 退码一个字不改（认不出仍是 `2`）。 */
  it("自报身份第一眼没认出来 ⇒ 下一眼重读，认出来就认得出本跑（#6493 现场）", async () => {
    const lines: Array<string> = [];
    let reads = 0;
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6487",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "600",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      /* 前一眼 pending（回调还在排队 —— 就是现场那一刻），之后才落终态；而那条自报行
       * 也是**第二眼**才写上去的。收工判定若把「这一刻读不到」当成「永远读不到」，
       * 这一跑就再也拿不到那条证据。 */
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        const state = polls === 1 ? "pending" : "failure";
        return fakeFetch({ statuses: [described(state)] })(url, init);
      },
      log: (line) => lines.push(line),
      /* 第一眼（含它内部的两次探测）：那条格还是骨架；**第二眼**才写上去 —— 就是现场
       * 「读的时候回调还在排队、读完它才落盘」那一刻。 */
      run: (cmd: string, args: Array<string>) => {
        if (!args.includes("get-build-stage")) {
          return forbidden(cmd, args);
        }
        reads += 1;
        if (polls <= 1) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: JSON.stringify({ data: { duration: 1 } }),
          };
        }
        return callbackLog("6487", MERGE_SHA)(cmd, args);
      },
    });
    /* 认出来了就是本跑的`failure` ⇒ 红。 */
    expect(code).toBe(1);
    expect(reads).toBeGreaterThan(1);
    const all = lines.join("\n");
    expect(all).not.toContain("认不出归属");
  });

  /* ISSUE #6636：同一形态的读数每眼重念 ⇒ 3 分钟刷十几到三十行同文（现场 `cnb-r71-1k9lh63lv`
   * 的 L19/L22/L25/L29 与 `cnb-e0q-1k9lgth8r` 的 L17/L20/L23/L27/L30/L33）。修的是**说**，
   * 不是**读** —— #6490 / #6500 的缓存规则（骨架不落缓存、下一眼重读）必须一字不动。 */
  it("同形态的自报身份读数只念一次，但每眼照样重读（ISSUE #6636）", async () => {
    const lines: Array<string> = [];
    let reads = 0;
    const code = await main({
      argv: [
        "--pr",
        "6487",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "600",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      /* 一直 pending ⇒ 这一跑从头到尾没有终态，每一眼都会去读一次自报身份。 */
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ statuses: [described("pending")] })(url, init),
      log: (line) => lines.push(line),
      run: (cmd: string, args: Array<string>) => {
        if (!args.includes("get-build-stage")) {
          return forbidden(cmd, args);
        }
        reads += 1;
        /* 每眼都回骨架（形态不变）。 */
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { duration: 1 } }),
        };
      },
      sleep: () => undefined,
    });
    expect(code).toBe(2);
    /* 读没省：多眼照样各读一次。 */
    expect(reads).toBeGreaterThan(2);
    /* 说收敛了：同形态只念一遍。 */
    expect(lines.filter((line) => line.includes("自报身份：build "))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("执行者：cnb "))).toHaveLength(1);
  });

  it("形态变了要说第二次（骨架 → 认出身份，读者看得见那次转折）（ISSUE #6636）", async () => {
    const lines: Array<string> = [];
    let polls = 0;
    const code = await main({
      argv: [
        "--pr",
        "6487",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "600",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => {
        // `polls` 只计 status 那一问：绑定注解是另一个端点（`commit-annotations`），
        // 混计会把「认不出时多问了一格」读成「多轮了一次 status」——两件事必须分开数。
        if (!url.includes("commit-annotations")) {
          polls += 1;
        }
        return fakeFetch({ statuses: [described(polls === 1 ? "pending" : "failure")] })(url, init);
      },
      log: (line) => lines.push(line),
      run: (cmd: string, args: Array<string>) => {
        if (!args.includes("get-build-stage")) {
          return forbidden(cmd, args);
        }
        if (polls <= 1) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: JSON.stringify({ data: { duration: 1 } }),
          };
        }
        return callbackLog("6487", MERGE_SHA)(cmd, args);
      },
      sleep: () => undefined,
    });
    expect(code).toBe(1);
    const said = lines.filter((line) => line.includes("自报身份：build "));
    /* 第一次是「没认出来」、第二次是认出来了 ⇒ 两行都在，去重不许吃掉那次转折。 */
    expect(said.length).toBeGreaterThanOrEqual(2);
    expect(said[0]).toContain("没认出来");
    expect(said.at(-1)).not.toContain("没认出来");
  });

  it("主流程：status 自报了本跑身份 ⇒ 三环全 403 也照样读出本跑的判决", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6432", "--repo", "moon-read/comfy-app-t3", "--skip-evidence"],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ statuses: [described("failure")] })(url, init),
      log: (line) => lines.push(line),
      /* 三环全 403，但回调 build 自己的日志读得到（`repo-cnb-trigger:r` 那一枚）。 */
      run: (cmd: string, args: Array<string>) =>
        args.includes("get-build-stage")
          ? callbackLog("6432", MERGE_SHA)(cmd, args)
          : forbidden(cmd, args),
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("⇒ 红");
    expect(all).not.toContain("认不出归属");
    /* 判红那一眼念得出这笔绑的是哪个 sha、自报的是哪张 PR（#6369 的读数不倒退）。 */
    expect(all).toContain(`绑 sha=${MERGE_SHA.slice(0, 8)}`);
    expect(all).toContain("自报 PR #6432");
  });

  it("--json 仍只给一行机器读数（这一档不掺散文）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6432",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--json",
        "--budget-ms",
        "1",
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ statuses: [described("error", { description: "error [4s]" })] })(url, init),
      log: (line) => lines.push(line),
      run: forbidden,
    });
    expect(code).toBe(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.startsWith("{")).toBe(true);
  });
});

describe("执行者不在场 ≠ 平台没答：这一格根本没有 `cnb` CLI（ISSUE #6461）", () => {
  /* 现场（PR #6460 · `cnb-qi7-1k9fhn8aj` 的 `stage-0 GA 回调结论回读`，success 1m10s）：
   *
   *   L2  [ga-readout] 取证：构建列表取不到（`cnb` 不可用 / 平台没答）⇒ 无法判断派发发生没发生
   *   L8  [ga-readout] 归属：回调构建列表取不到 ⇒ 归户证据缺席（照旧入账，不改判决）
   *
   * 这一格跑在**平台池 Linux 容器**里，而那个容器没有 `cnb` —— `makeRunner()` 每次都是
   * `ENOENT`。同一份代码在本机（`cnb` 在 PATH 上）读同一笔回调 build 是正常的，所以
   * 问题不在代码能不能读到，而在这台机器上**执行者根本不在场**。
   *
   * 修法两半（判据一个字不松，拿不到证据仍是 `2`）：
   *   ① 两种缺席在读数上分开 —— 执行者缺席要说得出它的名字与下一动作；
   *   ② 其余缺席的话术把「`cnb` 不可用」摘掉，别再把读者指去查令牌 / 端点。
   */
  const MERGE_SHA = `7f1c2d3e${"b".repeat(32)}`;
  const sn = "cnb-qi7-1k9fhn8aj";
  /** 执行者不在场的那一形：spawn 层 `ENOENT`（`makeRunner` 的原样回执）。 */
  const absent = () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" });
  /** 平台答了、但读不成列表（与「没有 cnb」截然不同的一档）。 */
  const refused = () => ({ error: null, status: 1, stderr: "boom", stdout: "" });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  const described = (state: string) => ({
    context: CTX,
    description: `${state} [4.7s]`,
    state,
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T08:46:11Z",
  });

  it("executorAbsent 只认 spawn 层那一枚错误码", () => {
    expect(executorAbsent({ error: "ENOENT", status: -1 })).toBe(true);
    expect(executorAbsent({ error: null, status: -1 })).toBe(true);
    /* 平台答了（哪怕答的是 1 / 403）不算缺席：那说明命令起起来了。 */
    expect(executorAbsent({ error: null, status: 1, stderr: "403 Forbidden" })).toBe(false);
    expect(executorAbsent({ error: null, status: 0 })).toBe(false);
    /* 字符串 / null（人读错误那一族）一律不算 —— 缺席只有 spawn 层那个形状。 */
    expect(executorAbsent(null)).toBe(false);
    expect(executorAbsent("ENOENT")).toBe(false);
  });

  it("取证：执行者缺席时念得出「没有 cnb」，不再说成「平台没答」", () => {
    const evidence = readDispatchEvidence({ pr: 6460, run: absent, slug: "moon-read/x" });
    expect(evidence?.state).toBe("unknown");
    expect(evidence?.absent).toBe(true);
    expect(evidence?.note).toContain("没有 `cnb` CLI");
    /* 旧话术那句「`cnb` 不可用 / 平台没答」把病因读成平台侧 —— 这一档不是。 */
    expect(evidence?.note).not.toContain("不可用");
    if (evidence === null) {
      throw new Error("取证读数缺席 —— 这个用例的输入是确定的，不该是 null");
    }
    const text = renderDispatchEvidence(evidence).join("\n");
    expect(text).toContain("cnbcool/cnb-cli");
    expect(text).toContain("不改任何结论");
  });

  it("取证：平台答了但读不成列表 ⇒ 仍是「取不到」，但不提「cnb 不可用」", () => {
    const evidence = readDispatchEvidence({ pr: 6460, run: refused, slug: "moon-read/x" });
    expect(evidence?.state).toBe("unknown");
    expect(evidence?.absent).toBeUndefined();
    expect(evidence?.note).toContain("构建列表读不成");
    /* 这一形在线上最常见（ISSUE #6461 复核）：`cnb` 在、令牌缺 `repo-cnb-history:r`。
     * 话术要把这条真实成因与下一动作念出来，不许只写「平台没答」。 */
    expect(evidence?.note).toContain("repo-cnb-history:r");
    expect(evidence?.note).not.toContain("不可用");
    if (evidence === null) {
      throw new Error("取证读数缺席 —— 这个用例的输入是确定的，不该是 null");
    }
    const text = renderDispatchEvidence(evidence).join("\n");
    expect(text).not.toContain("cnbcool/cnb-cli");
  });

  it("归属链：三环全 ENOENT ⇒ 传得出那一枚读数（与 403 分得开）", () => {
    const out = new Set<string>();
    const owners = readCallbackOwners({
      deniedOut: out,
      log: () => undefined,
      mergeSha: MERGE_SHA,
      run: absent,
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
      unanswered: new Set<string>(),
    });
    expect(owners.size).toBe(0);
    expect(out.has(ABSENT_MARK)).toBe(true);
    /* 不是 403 那一档：两档的下一动作完全不同（装工具 vs 换证据）。 */
    expect(out.has(DENIED_MARK)).toBe(false);
  });

  it("归属链：403 那一档不会被读成执行者缺席", () => {
    const out = new Set<string>();
    readCallbackOwners({
      deniedOut: out,
      log: () => undefined,
      mergeSha: MERGE_SHA,
      run: (_cmd: string, _args: Array<string>) => ({
        error: null,
        status: 1,
        stderr: "status: 403 Forbidden: missing scope repo-cnb-history:r",
        stdout: "",
      }),
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
      unanswered: new Set<string>(),
    });
    expect(out.has(DENIED_MARK)).toBe(true);
    expect(out.has(ABSENT_MARK)).toBe(false);
  });

  it("absentLines：下一动作是「把 cnb 装上」，退码仍是 2", () => {
    const text = absentLines({ context: CTX, sha: "", sn, state: "error" }, MERGE_SHA).join("\n");
    expect(text).toContain("exit 2");
    expect(text).toContain("没有 `cnb` CLI");
    expect(text).toContain("cnbcool/cnb-cli");
    /* 预算走不走满说清判据（#6477 复核：这两句此前自相矛盾 —— 终态说收工、话术说走满）。 */
    expect(text).toContain("预算走不走满看本笔状态");
    expect(text).toContain("一眼收工");
    expect(text).toContain("未终态 ⇒ 照旧等满");
    /* 不许把「令牌 / 端点 / 读权」印成病因 —— 这一档三条都不是。 */
    expect(text).toContain("不是令牌");
  });

  it("主流程：执行者缺席 + 终态认不出 ⇒ 话术指向装工具，退码仍是 2", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6460",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ statuses: [described("error")] })(url, init),
      log: (line) => lines.push(line),
      run: absent,
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("没有 `cnb` CLI");
    expect(all).toContain("cnbcool/cnb-cli");
    /* 走不通的那条指针不许再出现（403 那一档才有它）。 */
    expect(all).not.toContain("没有开关可改");
  });

  it("主流程：开跑前取证念出执行者缺席（不是「平台没答」）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6460",
        "--repo",
        "moon-read/comfy-app-t3",
        "--budget-ms",
        "1",
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => fakeFetch({ statuses: [] })(url, init),
      log: (line) => lines.push(line),
      run: absent,
    });
    expect(code).toBe(2);
    const evidenceLine = lines.find((line) => line.includes("取证："));
    expect(evidenceLine).toBeDefined();
    expect(evidenceLine).toContain("没有 `cnb` CLI");
    /* 旧话术那句「`cnb` 不可用 / 平台没答」把它读成平台的问题 —— 这一档不是。 */
    expect(evidenceLine).not.toContain("不可用");
  });
});

describe("执行者不在场时，回读格不能拿「没钱 / 没答」冒充「有结论」（ISSUE #6461）", () => {
  /* 线上复核（PR #6466 · `cnb-tvv-1k9fpk6im` · `stage-0`，1h10m 后红）暴露了同一族的
   * 第三处：`readCallbackStatus()` 收的是 `owners`（归属表，`Map`），而 `absent` 只挂在
   * `deniedOut` 那个 `Set` 上 —— 于是「这台机器上没有 `cnb`」在**调用方这一层又要重算
   * 一次**，而它选错了证据（拿归属表是否为空去猜，现场正好是非空，猜成「没答」）。
   * 那一跑 L660 于是念成「认不出归属 · exit 2」，而不是「这一格没有 cnb」。
   *
   * 修法：读数**自带**一枚布尔（`status.absent`），两个 `Set` 只负责把成因交出去。
   * 判据仍只有一条（`executorAbsent()`），回读格不再自己猜。 */
  const MERGE_SHA = `5a4c3b2f${"c".repeat(32)}`;
  const sn = "cnb-o6j-1k9fpo63j";
  const absent = () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" });
  const described = (state: string) => ({
    context: CTX,
    description: `${state} [4s]`,
    state,
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T10:59:57Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("readCallbackStatus 自带 absent 读数（不再让调用方去猜两枚 Set）", () => {
    const deniedOut = new Set<string>();
    const owners = readCallbackOwners({
      deniedOut,
      log: () => undefined,
      mergeSha: MERGE_SHA,
      run: absent,
      slug: "moon-read/comfy-app-t3",
      sns: [sn],
      unanswered: new Set<string>(),
    });
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [described("error")] },
      { pr: "6466", sha: MERGE_SHA },
      owners,
      { absent: deniedOut.has(ABSENT_MARK), payloadSha: MERGE_SHA, ownersRead: true },
    );
    expect(status.absent).toBe(true);
    expect(status.denied).toBe(false);
  });

  it("主流程：归属表非空也确实认不出时，话术仍落「没有 cnb」而不是「补读权」", async () => {
    /* 现场那一形：归属链在环 1 / 环 3 上先认出了一笔（表非空），才在环 2 上撞到
     * `ENOENT`。旧的 `ownerDenied.has(ABSENT_MARK) && owners.size === 0` 于是整条落空。 */
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "40",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [described("error")] })(url, init),
      log: (line) => lines.push(line),
      run: absent,
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("没有 `cnb` CLI");
    expect(all).not.toContain("没有开关可改");
  });
});

describe("终态却读不出归属 ⇒ 提前收工，别把 70m 预算走满（ISSUE #6477）", () => {
  /* 现场（PR #6466 · `cnb-tvv-1k9fpk6im` · `GA 回调结论回读`，1h10m 后 exit 2）：
   *
   *   [ga-readout] 归属：回调构建列表取不到（平台没答 / 应答读不成列表）⇒ 归户证据缺席
   *   [ga-readout] cnb/api_trigger_ga_verdict：state=error（未终态，已等 33m / 预算 70m），继续等
   *
   * 那一笔回调**从第一眼起就是终态**（`error`），而循环把它当「还没判完」读了 70 分钟。
   * 成因：`unverified`（认不出归属）那一支只在 `denied !== true` 时提前收工 —— 而现场
   * 环 1 / 环 3 是 `ENOENT`（执行者缺席）、环 2 是 403，`deniedEarly` 为假 ⇒ 预算走满。
   * 判据一个字没松：退码仍是 2（fail-closed 拦合），变的只是「不必等一个已经落定的读数」。
   */
  const MERGE_SHA = `7d2e5a01${"e".repeat(32)}`;
  const sn = "cnb-o6j-1k9fpo63j";
  const CTX_SKELETON = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  const terminal = (state: string) => ({
    context: CTX_SKELETON,
    description: `${state} [4s]`,
    state,
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T10:59:57Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 403 那一形：平台答了，但 PR 档令牌没有 `repo-cnb-history:r`（#3491）。 */
  const deniedExec = () => ({
    error: null,
    status: 1,
    stderr: "status: 403 Forbidden: missing scope repo-cnb-history:r",
    stdout: "",
  });

  it("403 全程挡回来 + 终态 ⇒ 一眼收工（不退化成 70m 空转），退码仍是 2", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      /* 信封顶层救回本跑 sha ⇒ `unverified` 成立，正是现场那一形。 */
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [terminal("error")] })(url, init),
      log: (line) => lines.push(line),
      run: deniedExec,
    });
    expect(code).toBe(2);
    /* 收工了才会只念一次等待行之外的终局读数 —— 走满预算的话这里会是几十行。 */
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
    expect(lines.join("\n")).not.toContain("照旧把预算走满");
  });

  it("执行者缺席 + 终态 ⇒ 同样收工（结构性读不到不是「还没等到」）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [terminal("error")] })(url, init),
      log: (line) => lines.push(line),
      run: () => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" }),
    });
    expect(code).toBe(2);
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
  });

  it("本笔仍是 pending ⇒ 照旧等（收工只管终态，不拿「读不出来」替 GA 抢答）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "60",
        "--poll-ms",
        "5",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [terminal("pending")] })(url, init),
      log: (line) => lines.push(line),
      run: deniedExec,
    });
    expect(code).toBe(2);
    /* 未终态 ⇒ 一直等到预算（这里预算 60ms，只要出现过等待行就说明没提前收工）。 */
    expect(lines.some((line) => line.includes("继续等"))).toBe(true);
  });

  it("unrecognizedTerminalLines：成因是「本跑 sha 一个都没读到」，下一动作分开念", () => {
    const text = unrecognizedTerminalLines(
      { context: CTX_SKELETON, sha: "", sn, state: "error" },
      "",
      {
        absent: true,
      },
    ).join("\n");
    expect(text).toContain("exit 2");
    expect(text).toContain("已经是终态");
    expect(text).toContain("三个来源全空");
    expect(text).toContain("没有 `cnb` CLI");
    expect(text).toContain("GA_CALLBACK_SHA");
  });
});

describe("认出了归属、只是记录里没有 sha ⇒ 不念「来路不明」（ISSUE #6472）", () => {
  /* 现场（PR #6466 · `cnb-9kj-1k9fvtout5` · `GA 回调结论回读`，exit 2）：
   *
   *   [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
   *   [ga-readout]   回调 build=cnb-esh-1k9fvtda4 · state=error · 绑 sha=(未标) · 本跑 sha=8b06d33f
   *
   * 而同一笔在 `build get-build-logs --sn` 下是一条**带 `title` 的记录**
   * （`… (#6466)`）—— `belongsToOtherRun` 已经把它认成本跑的，缺的只是记录里的
   * `sha` 字段。上一版把「读不到 sha」当成「认不出是谁的」，于是这一笔终态回调
   * 既折不成红、话术还指错方向。
   */
  const MERGE_SHA = `8b06d33f${"a".repeat(32)}`;
  const sn = "cnb-9kj-1k9fvtout5";
  const CTX_LOCAL = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 一条终态 status：带 `target_url`（认得出构建号）、state=error。 */
  const row = () => ({
    context: CTX_LOCAL,
    description: "error [4s]",
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T12:47:40Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 归属链：记录读到了、自报 PR 号是本跑，但 `sha` 是 null。 */
  const ownerWithoutSha = () => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify({
      data: { data: [{ pr: "6466", sha: null, sn, title: "fix(ci): … (#6466)" }] },
    }),
  });

  it("readCallbackStatus：认出了归属、缺 sha ⇒ ownerShaMissing，不再算「认不出」", () => {
    const status = readCallbackStatus(
      { data: [row()] },
      { pr: "6466" },
      new Map([[sn, { pr: "6466", sha: "", title: "… (#6466)", eventUrl: "" }]]),
      { ownersRead: true, ownersUnanswered: new Set([sn]) },
    );
    expect(status.ownerShaMissing).toBe(true);
    expect(status.unrecognizedTerminal).toBe(false);
    expect(status.unverified).toBe(false);
    /* 认出来的 PR 号要留在读数上（判红 / 判绿那一行靠它说「这条是谁的」）。 */
    expect(status.pr).toBe("6466");
  });

  it("读不出归属（表里没有这一笔）⇒ 照旧是「认不出」，别被这次加宽带偏", () => {
    const status = readCallbackStatus({ data: [row()] }, { pr: "6466" }, new Map(), {
      ownersRead: true,
      ownersUnanswered: new Set([sn]),
    });
    expect(status.ownerShaMissing).toBe(false);
    expect(status.unrecognizedTerminal).toBe(true);
  });

  it("未终态时两档都不成立（pending 该继续等，收工依据是终态）", () => {
    const status = readCallbackStatus(
      { data: [{ ...row(), state: "pending" }] },
      { pr: "6466" },
      new Map([[sn, { pr: "6466", sha: "", title: "… (#6466)", eventUrl: "" }]]),
      { ownersRead: true, ownersUnanswered: new Set([sn]) },
    );
    expect(status.ownerShaMissing).toBe(false);
    expect(status.unrecognizedTerminal).toBe(false);
  });

  it("归属表全 403 空、而回调自报身份认得出 ⇒ 也算「认出了归属」（现场 cnb-1k3-1k9g0qftj）", () => {
    /* PR #6466 那一跑：三环全 403（`owners` 为空），`identityOfCallbackLog` 从回调
     * build 自己的日志里读出 `callback sha=7834f58e pr=6466`。旧判据只看 `owners`，
     * 于是这条现成的自报身份被浪费，日志念「认不出归属」。 */
    const status = readCallbackStatus({ data: [row()] }, { pr: "6466" }, new Map(), {
      identityOf: () => ({ pr: "6466", sha: `7834f58e${"b".repeat(32)}` }),
      ownersRead: true,
      ownersUnanswered: new Set([sn]),
    });
    /* sha 读到了 ⇒ 两档都不成立：它既不是「认不出」，也不是「认得出但缺 sha」。 */
    expect(status.unrecognizedTerminal).toBe(false);
    expect(status.ownerShaMissing).toBe(false);
    expect(status.pr).toBe("6466");
    expect(status.sha.startsWith("7834f58e")).toBe(true);
  });

  it("ownerShaMissingLines：说清「认得出、缺 sha」，下一动作不是补读权", () => {
    const text = ownerShaMissingLines({ context: CTX_LOCAL, sha: "", sn, state: "error" }, "").join(
      "\n",
    );
    expect(text).toContain("exit 2");
    expect(text).toContain("认得出是本跑的");
    expect(text).toContain("没有 sha 字段");
    expect(text).toContain("GA_CALLBACK_SHA");
    expect(text).toContain("补读权不是这一档的出路");
  });

  it("回读格现场：认得出缺 sha ⇒ 一眼收工、念对成因，不念「认不出归属」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [row()] })(url, init),
      log: (line) => lines.push(line),
      run: ownerWithoutSha,
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("认得出是本跑的");
    expect(all).not.toContain("认不出归属");
    /* 终态 + 归属读不到 ⇒ 不再把 70m 预算走满。 */
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
  });
});

describe("看见的那一笔认得出是别的跑的 ⇒ 不念「认不出归属」", () => {
  /* 现场（PR #6466 · `cnb-6fk-1k9g1p35t` · stage-0「GA 回调结论回读」· 53s · exit 2）：
   *
   *   L9  [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
   *   L10 [ga-readout]   回调 build=cnb-unc-1k9g1utg9 · state=error · 绑 sha=(未标) · 本跑 sha=b40a63d8
   *   L12 [ga-readout]   归属链三环全被读权挡回来了（403）… 所以「补读权」不是下一动作
   *   L14 ...那条走得通的路 … **这一跑也没认出这一笔**
   *
   * 而同一笔回调的自报身份**是认得出的**（`cnb-unc-1k9g1utg9` 的日志里逐字写着
   * `callback sha=b40a63d8… pr=6466`）：它属于本 PR、只是不属于**这一跑**
   * （`pull_request` build 被 `cancel-in-progress` 换代之后，上一代 run 的回调挂在一笔
   * 永远等不到 PR 事件的旧 sha 上）。于是入账判据把它排除、`status.others` 非空、
   * 而话术却走了「认不出」那一档 —— 把人指去补读权 / 送 `GA_CALLBACK_SHA`。
   * 判据一个字不改：退码仍是 2（fail-closed 拦合）。
   */
  const MERGE_SHA = `b40a63d8${"a".repeat(32)}`;
  /** 本分支头 sha（预合并 sha 与它不同源；回调 build 自报的 sha 与它同源）。 */
  const MERGE_HEAD_SHA = `c01a90b6${"d".repeat(32)}`;
  /** 回调自己日志里自报的那枚 sha（合并态合成提交）——**不是**本跑预合并 sha。 */
  const MERGED_SHA = `2f94fa74${"b".repeat(32)}`;
  const sn = "cnb-unc-1k9g1utg9";
  const CTX_LOCAL = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 一条终态 status：带 `target_url`（认得出构建号）、state=error。 */
  const row = () => ({
    context: CTX_LOCAL,
    description: "error [2.4s]",
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T13:23:27Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("readCallbackStatus：自报 PR 号是本跑、绑的 sha 是别的 ⇒ 收进 others 并带出 pr", () => {
    /* `headSha` 是唯一与本跑自报 sha **同源**的那一端（回调 build 绑的是
     * `Merged <head> into <base>` 的 head 合成提交）：拿它对号，才比得出来
     * 「号是本 PR、跑不是这一跑」（ISSUE #6472 现场）。 */
    const status = readCallbackStatus(
      { data: [row()] },
      { headSha: MERGE_HEAD_SHA, pr: "6466", sha: MERGE_SHA },
      new Map(),
      {
        identityOf: () => ({ pr: "6466", sha: MERGED_SHA }),
        ownersRead: true,
        denied: true,
        ownersUnanswered: new Set([sn]),
      },
    );
    /* 「别人那几笔」是**排除了**的意思：它不入账（`present` 为假），但那笔回调的
     * 身份读数、PR 号、状态都留着 —— 收工话术靠它们说清「认得出它不是这一跑的」。 */
    expect(status.present).toBe(false);
    expect(status.others).toHaveLength(1);
    expect(status.others[0]).toMatchObject({ pr: "6466", sn, state: "error" });
  });

  it("otherRunLines：念出成因与下一动作，不把人指去补读权", () => {
    const text = otherRunLines({ context: CTX_LOCAL, sha: "", sn, state: "error" }, MERGE_SHA, [
      { pr: "6466", sha: `2f94fa74${"b".repeat(32)}`, sn, state: "error" },
    ]).join("\n");
    expect(text).toContain("exit 2");
    expect(text).toContain("是本 PR 的、但不是本跑的");
    expect(text).toContain("本跑自己的那笔回调还没送到");
    expect(text).toContain("--rerun-ci");
    /* 这两条在「已经认出来了」的现场都不成立，念出来就是把人指向错的修复面。 */
    expect(text).not.toContain("补读权");
    expect(text).not.toContain("GA_CALLBACK_SHA");
  });

  it("finishHints：otherRun 那一档先于「认不出」念（两句话不许打架）", () => {
    const status = {
      context: CTX_LOCAL,
      sha: "",
      sn,
      state: "error",
      others: [
        { pr: "6466", sha: `2f94fa74${"b".repeat(32)}`, sn: "cnb-unc-1k9g1utg9", state: "error" },
      ],
    };
    const hints = finishHints({
      status,
      mergeSha: MERGE_SHA,
      notOurs: false,
      ownerShaMissing: false,
      terminalUnknown: true,
      terminalUnreachable: true,
      ownerIdentifiedBySelfReport: false,
      notVerifiable: true,
      otherRun: true,
    }).join("\n");
    expect(hints).toContain("是本 PR 的、但不是本跑的");
    expect(hints).not.toContain("认不出归属");
  });

  it("回读格现场：认得出是别的跑的 ⇒ 一眼收工、念对成因", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--head-sha",
        MERGE_HEAD_SHA,
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [row()] })(url, init),
      /* 归属链全被读权挡回来（403），身份只从回调**自己的日志**里读得到 —— 正是现场那一形。 */
      run: () => ({ error: "forbidden", status: 403, stderr: "", stdout: "" }),
      identityOf: () => ({ pr: "6466", sha: MERGED_SHA }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    /* 认得出它属于本 PR、跑不是这一跑 ⇒ 只说「别的跑的」，不再念「认不出归属」。 */
    expect(all).not.toContain("认不出归属");
    expect(all).toContain("不是本跑");
    expect(all).toContain("2f94fa74");
    /* 判据一个字不改：别人的红不许被折成本 PR 的红。 */
    expect(all).not.toContain("错误日志怎么取");
    /* 已入别的跑那一档 ⇒ 不必把 70m 预算走满。 */
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
  });
});

describe("终态读数不许被念成「未终态」（ISSUE #6477 线上复核那一跑）", () => {
  /* 现场（`cnb-3jn-1k9fuqqso` · stage-0「GA 回调结论回读」· 2m27s）逐行读数：
   *
   *   L15 [ga-readout] cnb/api_trigger_ga_verdict：state=pending（未终态，…），继续等
   *   L17 [ga-readout] cnb/api_trigger_ga_verdict：state=error ⇒ 还没判完（已等 2m / 预算 70m）
   *   L18 [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**
   *   L20 [ga-readout] 归属链三环全被读权挡回来了（403）
   *
   * 两件事同批：①`state=error` 是**终态**，却念成「还没判完」；②归属表**非空**
   * （归属链先认出了一笔），而收工口 `unverifiedUnreachable` / `unrecognizedTerminal`
   * 都要求「归属表全空」⇒ 一条判据都没接上。判据一个字不改：退码仍是 2。
   */
  const MERGE_SHA = `9b3c7f21${"a".repeat(32)}`;
  const sn = "cnb-3jn-1k9fuqqso";
  const CTX_SKELETON = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  const statusOf = (state: string) => ({
    context: CTX_SKELETON,
    description: `${state} [2.4s]`,
    state,
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T12:31:05Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 403 那一形：平台答了，但 PR 档令牌没有 `repo-cnb-history:r`（#3491）。 */
  const deniedExec = () => ({
    error: null,
    status: 1,
    stderr: "status: 403 Forbidden: missing scope repo-cnb-history:r",
    stdout: "",
  });

  it("`state=error` 是终态：读数自带 terminal，不被念成「还没判完」", () => {
    const status = readCallbackStatus(
      { sha: MERGE_SHA, statuses: [statusOf("error")] },
      { pr: "6466", sha: MERGE_SHA },
      new Map(),
      { payloadSha: MERGE_SHA },
    );
    expect(status.state).toBe("error");
    expect(status.terminal).toBe(true);
    /* pending 不是终态 —— 它该继续等，判据不拿「读不出来」替 GA 抢答。 */
    expect(
      readCallbackStatus(
        { sha: MERGE_SHA, statuses: [statusOf("pending")] },
        { pr: "6466", sha: MERGE_SHA },
        new Map(),
        { payloadSha: MERGE_SHA },
      ).terminal,
    ).toBe(false);
  });

  it("终态 + 403 ⇒ 收工，且终局那句念「已是终态」而不是「还没判完」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({ sha: MERGE_SHA, statuses: [statusOf("error")] })(url, init),
      log: (line) => lines.push(line),
      run: deniedExec,
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
    expect(all).toContain("已是终态");
    expect(all).not.toContain("⇒ 还没判完");
    /* 话术指向 403 那条走不通的路（自报身份 / `GA_CALLBACK_SHA`），不是「补读权」。 */
    expect(all).toContain("403");
  });

  it("终态 + 归属表非空（认出了别的笔）⇒ 同样收工（收工口不挂在「表全空」上）", async () => {
    /* 现场那一跑正是这一形：环 1 / 环 3 先认出了一笔 → `unverified` 与
     * `unrecognizedTerminal` 都恒假 → 上一版的收工口一条都接不上。 */
    const lines: Array<string> = [];
    const ownerSn = "cnb-other-1k9fuu000";
    const exec = (_cmd: string, args: Array<string>) => {
      if (args[1] === "get-build-logs" && args.includes("--sn") && args.includes(ownerSn)) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: [{ sha: "f".repeat(40), sn: ownerSn, snList: [ownerSn] }],
          }),
        };
      }
      return deniedExec();
    };
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) =>
        fakeFetch({
          sha: MERGE_SHA,
          statuses: [
            statusOf("error"),
            {
              context: `${STATUS_PREFIX}/pipeline-2(GA 判决回调（骨架·休眠）)`,
              description: "error [2s]",
              state: "error",
              target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${ownerSn}#001`,
              updated_at: "2026-12-10T12:31:00Z",
            },
          ],
        })(url, init),
      log: (line) => lines.push(line),
      run: exec,
    });
    expect(code).toBe(2);
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
  });

  it("取证：构建列表被 403 挡回来 ⇒ 不再念成「平台没答」", () => {
    const evidence = readDispatchEvidence({ pr: 6466, run: deniedExec, slug: "moon-read/x" });
    expect(evidence?.state).toBe("unknown");
    expect(evidence?.note).toContain("403");
    /* 两种「取不到」在读数上分得开：被读权挡回来 ≠ 平台没答。 */
    expect(evidence?.note).toContain("被读权挡回来了");
    expect(evidence?.note).not.toContain("平台没答");
    /* 退码一个字不改：取证只是增益，永远不改结论。 */
    expect(evidence?.absent).toBeUndefined();
  });
  it("话术里能念出回调 build 的构建号（认得出就该给出可粘贴的那条命令）", () => {
    /* 现场（`cnb-l16-1k9g074ha`）那两条可走的路都要「先认出回调 build 是哪一笔、再读
     * 它的日志」—— 而那串号本格早就读到了（`status.sn` / `callbackSnOf`）。 */
    const text = absentLines(
      { context: CTX_SKELETON, sha: "", sn, state: "error" },
      MERGE_SHA,
    ).join("\n");
    expect(text).toContain(sn);
    expect(text).toContain("get-build-stage");
    /* 认不出构建号时不写那条命令（否则会印出一个空号让读者粘贴）。 */
    const blank = absentLines(
      { context: CTX_SKELETON, sha: "", sn: "", state: "error" },
      MERGE_SHA,
    ).join("\n");
    expect(blank).not.toContain("get-build-stage");
  });

  it("callbackSnOf：`target_url` 缺席时仍然认得出本跑那一笔", () => {
    /* 平台那份 status 项可以不带 `target_url`（#6436），而「哪一条是本跑的」由归属表
     * 那份读数回答 —— 判据与 `readCallbackStatus` 同一份（`snOfTargetUrl`）。 */
    expect(
      callbackSnOf(
        { statuses: [{ context: CTX_SKELETON, state: "error" }] },
        { pr: "6466", sha: MERGE_SHA },
        new Map(),
      ),
    ).toBe("");
    const withUrl = {
      statuses: [statusOf("error")],
    };
    /* 归属表里认得出这一笔绑的是本跑的 sha ⇒ 收下；绑别的 sha ⇒ 不收。 */
    expect(
      callbackSnOf(withUrl, { pr: "6466", sha: MERGE_SHA }, new Map([[sn, { sha: MERGE_SHA }]])),
    ).toBe(sn);
    expect(
      callbackSnOf(
        withUrl,
        { pr: "6466", sha: MERGE_SHA },
        new Map([[sn, { sha: "e".repeat(40) }]]),
      ),
    ).toBe("");
  });
});

describe("「回调自报身份」这条出路这一跑走到了哪一步（ISSUE #6476）", () => {
  /* 现场（PR #6466 · `cnb-qfp-1k9g0vhg2` · stage-0，2m11s 后 exit 2）那一格念的是：
   *
   *   [ga-readout] 归属链三环全被读权挡回来了（403）… 可走的两条：① 回读侧认回调
   *   自报的身份（它自己日志里那句 `callback sha=… pr=…`，见 `identityOfCallbackLog`）
   *
   * —— 它把**自己那条唯一的出路**印成「可走的」，却一个字都没说那条路这一跑为什么
   * 没走通。而 `identityReadingOfCallbackLog` 的三种「认不出」（403 / 应答里没有
   * `content` / 有日志但没那一行）在旧读数上长得一模一样，下一步完全不同。
   *
   * 判据一个字没松：认不出仍是 `2`（fail-closed 拦合），变的只是读数。 */
  const MERGE_SHA = `d1e56e95${"c".repeat(32)}`;
  const sn = "cnb-mn8-1k9g13fft";
  const CTX_LOCAL = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  const row = () => ({
    context: CTX_LOCAL,
    description: "error [4s]",
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T13:08:27Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 读权被挡回来（403）—— 与归属链三环同一枚读权。 */
  const denied = () => ({ error: null, status: 1, stderr: "403 Forbidden", stdout: "" });
  /** 平台对已过清理期的跑只回骨架：`data` 在、`content` 不在。 */
  const noContent = () => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify({ data: { duration: 2146 } }),
  });
  /** 读到了日志，里面没有那一行（那一笔没跑到判定格 / 日志被截断）。 */
  const noLine = () => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify({ data: { content: ["Runner[10.0.0.1][docker] $ node judge.mjs"] } }),
  });

  /* ISSUE #6479 · PR #6480 现场（`cnb-7j4-1k9g3p6ee`）：`stage-0` 回来的应答**有 `data`
   * 没有 `content`**，按旧判据（`content` 是不是数组）它已经算「这一格读错了」，于是去
   * 问一次流水线结构 —— 而那一枚要构建历史读权、PR 档恒 403（#3491）⇒ 两格都没读到，
   * 读数落在 `no-content`，把「这一格没正文」念成了唯一结论。
   *
   * 判据换成「**认出了自报身份**才叫蒙对」：第一格认不出就再问一次格 id，第二次读到了
   * 就换掉第一次的应答（两格都空时保留第一次那份，`mark` 才不会从 `no-content` 漂走）。 */
  it("stage-0 没正文但按名字查到的那一格有自报行 ⇒ 认得出（#6479 现场）", () => {
    const selfLine = `[ga-verdict] callback sha=${MERGE_SHA} (short=${MERGE_SHA.slice(0, 8)}) pr=6466 role=callback`;
    /**
     * 两格各回什么：`stage-0` 回骨架、按名字查到的那一格回 `content`。`lookupStatus` 是
     * 「问流水线结构」那一跳的应答（403 ⇒ `callbackStageId()` 回落 `stage-0`）。
     *
     * @param {{lookupStatus?: number, selfLine?: string, stage0?: string[]}} io 两格的读数
     * @returns {(cmd: string, args: string[]) => unknown} 假执行者
     */
    const twoStages = (io: {
      lookupStatus?: number;
      selfLine?: string;
      stage0?: Array<string>;
    }) => {
      const lookupStatus = io.lookupStatus ?? 200;
      return (_cmd: string, args: Array<string>) => {
        if (args.includes("get-build-status")) {
          return lookupStatus === 403
            ? { error: null, status: 1, stderr: "403 Forbidden", stdout: "" }
            : {
                error: null,
                status: 0,
                stderr: "",
                stdout: JSON.stringify({
                  data: {
                    pipelinesStatus: {
                      "p-001": { stages: [{ id: "stage-9", name: CALLBACK_STAGE_NAME }] },
                    },
                  },
                }),
              };
        }
        const id = args[args.indexOf("--stageId") + 1];
        if (id === "stage-0") {
          return io.stage0 === undefined
            ? {
                error: null,
                status: 0,
                stderr: "",
                stdout: JSON.stringify({ data: { duration: 1 } }),
              }
            : {
                error: null,
                status: 0,
                stderr: "",
                stdout: JSON.stringify({ data: { content: io.stage0 } }),
              };
        }
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { content: [io.selfLine ?? selfLine] } }),
        };
      };
    };
    /* 现场形态：stage-0 只有骨架、真格答得出自报行 ⇒ 认得出。 */
    expect(identityReadingOfCallbackLog(twoStages({}), "moon-read/x", sn).mark).toBe(IDENTITY_READ);
    /* 两格都读不到（真格 403 回落 stage-0、stage-0 也是骨架）⇒ 仍是 `no-content` ——
     * 读数不许从「这一格没正文」漂成「执行者坏了」。 */
    expect(
      identityReadingOfCallbackLog(twoStages({ lookupStatus: 403 }), "moon-read/x", sn).mark,
    ).toBe(IDENTITY_NO_CONTENT);
  });

  /**
   * 复现 ISSUE #6492 的现场：**第一格认得出身份、第二格认不出**，旧判据把第一份换掉。
   *
   * 线上那一跑（PR #6487 · 回读格 `cnb-65t-1k9gc0eg4`）两条读数同时成立，看着自相矛盾：
   *
   *   · 回调 build `cnb-1oi-1k9gcc6pt` 的 `stage-0` 有 89 行，第 86 行就是
   *     `[ga-verdict] callback self sha=dfe7c1d4… pr=6487`；
   *   · 而回读格念的是「第二格（stage-lookup）· 没读到 content ⇒ 没认出来」。
   *
   * 病在换应答那一句 `again.read.pr !== "" || again.ok || !first.ok ? again : first`：
   * 第二次只要**带了 content 数组**（哪怕里面一个自报行都没有）就整体换成第二份。按名字
   * 查到的那一格若与 `stage-0` 不是同一格（回调流水线的 Ends 族也会被按名字命中），
   * 第二份就是一条认不出身份的空应答 —— 第一份里那句本来认得出的自报行被换掉了。
   *
   * 判据只该认「认出身份」这一件事：两份都认不出时留行数多的那一份。 */
  it("第一格认得出、第二格只是带了空 content ⇒ 认第一格（#6492 现场）", () => {
    const selfLine = `[ga-verdict] callback self sha=${MERGE_SHA} pr=6492`;
    const run = (_cmd: string, args: Array<string>) => {
      if (args.includes("get-build-status")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              pipelinesStatus: {
                "p-001": { stages: [{ id: "stage-9", name: CALLBACK_STAGE_NAME }] },
              },
            },
          }),
        };
      }
      const id = args[args.indexOf("--stageId") + 1];
      const content =
        id === "stage-0"
          ? [
              `[ga-verdict] callback sha=${MERGE_SHA} (short=${MERGE_SHA.slice(0, 8)}) pr=6492 role=callback`,
              selfLine,
            ]
          : [`[ga-verdict] role is not callback, inconclusive (not a pass)`];
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { content } }),
      };
    };
    const reading = identityReadingOfCallbackLog(run, "moon-read/x", sn);
    expect(reading.mark).toBe(IDENTITY_READ);
    expect(reading.identity).toEqual({ pr: "6492", sha: MERGE_SHA.toLowerCase() });
  });

  /**
   * 复现 ISSUE #6499 的现场：两次读**读到的是同一格**，而判据按行数把有正文的那一份换掉了。
   *
   * 线上（PR #6499 · 回读格 `cnb-abe-1k9hdfqkh` · 回调 build `cnb-4ht-1k9hdl48b`）三条读数
   * 同时成立，看着自相矛盾：
   *
   *   · `get-build-stage ... --stageId stage-0 -v` 有 **89 行**，第 84 行就是
   *     `[ga-verdict] callback self sha=035b6919… pr=6499`（平台答回来的 `name` 正是
   *     `GA 结论判定`，`id` = `stage-0`）；
   *   · 而回读格念的是「`stage-0` · 没读到 content ⇒ 没认出来」，于是终态 `state=error`
   *     折成 `2`（认不出归属），唯一一条不要构建历史读权的归属证据被读数自己扔掉。
   *
   * 病在选应答那一句：`again.ok && (!first.ok || again.lines > first.lines) ? again : first`
   * —— PR 档 `get-build-status` 恒 403，`callbackStageId()` 回落 `stage-0`，第二读与第一读
   * **读的是同一格**；同一份日志比行数，结果在「有正文」与「没正文」之间抖。
   */
  it("两读同一格、第一次有正文 ⇒ 认第一次（#6499 现场）", () => {
    const selfLine = `[ga-verdict] callback self sha=${MERGE_SHA} pr=6499`;
    let stageReads = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (args.includes("get-build-status")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      stageReads += 1;
      /* 第一读取回那一格的正文；第二读回骨架（平台对已过清理期的跑只回骨架）。 */
      const content =
        stageReads === 1
          ? [`[ga-verdict] callback cnb_commit=${MERGE_SHA} (short=x) sha_check=match`, selfLine]
          : null;
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify(content === null ? { data: {} } : { data: { content } }),
      };
    };
    const reading = identityReadingOfCallbackLog(run, "moon-read/x", sn);
    expect(reading.mark).toBe(IDENTITY_READ);
    expect(reading.identity).toEqual({ pr: "6499", sha: MERGE_SHA.toLowerCase() });
  });

  /**
   * 复现 ISSUE #6500 的现场：回调 build 一启动，判定格就挂在排行榜上（`duration=0`、
   * 没有正文），而平台答回来的格名**就是** `GA 结论判定`。
   *
   * 线上（PR #6499 · 回读格 `cnb-dap-1k9hei6ee` · 回调 build `cnb-u38-1k9hepfvb`）那一跑：
   *
   *   · 第一眼读到的正是这一格 —— 平台答了，但 `content` 还没有（那一笔刚 `start`）；
   *   · 回读格据此念「`stage-0` · 没读到 content」，并把这一份**落进了缓存**；
   *   · 4m 后回调那格写完 89 行（第 86 行就是 `callback self sha=6396d538… pr=6499`），
   *     回读格却每眼都交回缓存里那份 `(no-content)` ⇒ 终态 `state=error` 折成 `2`，
   *     那一枚不要构建历史读权的归属证据被缓存的**第一眼**永久判死。
   *
   * 两条成因必须分开念：`(no-content)` 在「已过清理期」那一档下一步是换通路
   * （`GA_CALLBACK_SHA`），在「还没跑到」这一档下一步是再等一眼。
   */
  it("判定格还没跑到（骨架 + 格名 GA 结论判定）⇒ 不再问一遍结构（#6500）", () => {
    const calls: Array<Array<string>> = [];
    const run = (_cmd: string, args: Array<string>) => {
      calls.push(args);
      /* 平台答了这一格、也答了它的名字，只是还没写正文。 */
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME } }),
      };
    };
    const seen: Array<{ stageName?: string }> = [];
    const reading = identityReadingOfCallbackLog(run, "moon-read/x", sn, {
      probe: (one) => seen.push(one),
    });
    expect(reading.mark).toBe(IDENTITY_NO_CONTENT);
    /* 一次 `get-build-status`（第一读的格 id）+ 一次 `get-build-stage`；**没有**第二读。 */
    expect(calls.filter((args) => args.includes("get-build-status"))).toHaveLength(1);
    expect(calls.filter((args) => args.includes("get-build-stage"))).toHaveLength(1);
    /* 读数里带得出「这一格叫什么」—— 那是「还没跑到」与「已过清理期」唯一分得开的地方。 */
    expect(seen[0]?.stageName).toBe(CALLBACK_STAGE_NAME);
  });

  /**
   * 「骨架不落缓存」那半（ISSUE #6493 / #6500）：判定格**还没跑到**的那一眼读回来的是
   * 骨架，而它在下一眼就会变成能读的那一份 —— 落进缓存就等于把整跑唯一的归属证据判死。
   *
   * 线上形状（PR #6499 · 回读格 `cnb-dap-1k9hei6ee` · 回调 build `cnb-u38-1k9hepfvb`）：
   * 第一眼 `stage-0` 有 `data`、`name=GA 结论判定`、没有 `content`；第二眼同一格 89 行、
   * 第 86 行就是 `callback self sha=6396d538… pr=6499`。
   */
  it("判定格先回骨架、后回正文 ⇒ 第二眼要认得出（骨架不落缓存，#6500）", async () => {
    const mergeSha = `6396d538${"c".repeat(32)}`;
    let stageReads = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (args.includes("get-build-status")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              pipelinesStatus: {
                "p-001": { stages: [{ id: "stage-0", name: CALLBACK_STAGE_NAME }] },
              },
            },
          }),
        };
      }
      stageReads += 1;
      /* 第一眼：那一格挂着、没正文；之后：正文写好了。 */
      const data =
        stageReads === 1
          ? { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME }
          : {
              content: [
                `[ga-verdict] callback cnb_commit=${mergeSha} (short=6396d538) sha_check=match`,
                `[ga-verdict] callback self sha=${mergeSha} pr=6499`,
              ],
              id: "stage-0",
              name: CALLBACK_STAGE_NAME,
            };
      return { error: null, status: 0, stderr: "", stdout: JSON.stringify({ data }) };
    };
    let eyes = 0;
    const lines: Array<string> = [];
    /* 时钟：前两眼在预算内，第三眼到顶 —— 轮询链跑三眼就收工，退码仍是 2（fail-closed）。 */
    const now = () => {
      eyes += 1;
      return eyes <= 4 ? 0 : 60_000;
    };
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        "--budget-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: (line) => lines.push(line),
      now,
      run,
      sleep: () => undefined,
    });
    const text = lines.join("\n");
    /* 第二眼认出了自报身份 ⇒ 读数里有那一份，且不再停在「没读到 content」。
     * 行形：`自报身份：build <sn> ⇒ pr=6499 · sha=6396d538 · stage-0（GA 结论判定） · 2 行 · 自报行 命中` */
    expect(text).toContain("pr=6499 · sha=6396d538");
    expect(text).toContain("自报行 命中");
    /* 第一眼那份 `(no-content)` 的读数**不许**被缓存下来跟着走到底。 */
    expect(text.split("没读到 content").length - 1).toBeLessThanOrEqual(1);
    /* 自报身份这条证据**认得出**了（那是本单要的那一格读数）；这一跑的红仍来自
     * commit-status 本身（`state=error`），与认没认出身份无关 —— 判据一个字没动。 */
    expect(code).toBe(1);
    expect(stageReads).toBeGreaterThan(1);
  });

  /**
   * 复现 ISSUE #6499 的现场（本单 #6510 要修的那一格）：**收工发生在「那一格」写完之前**。
   *
   * 线上三跑是同一形状：回调那一笔**一上来就是终态**（`state=error`），而自报身份要读的
   * `stage-0` 那一刻只有一个骨架（`data` 在、`content` 不在）；9.8s 后同一格 89 行、第 86 行
   * 就是 `[ga-verdict] callback self sha=… pr=6499`。
   *
   * 「骨架不落缓存」（#6500）只覆盖**未终态**那一半 —— 终态那一形当场收工，循环退出，
   * 于是**再也没有第二眼**。这一条守的就是那一眼：落终态之后再读一次那一格。
   *
   * 判据与退码一个字不改：这一跑的红仍来自 `state=error` 本身，绿的场景同理。
   *
   * **一次性**：那一读是在**同一眼**里补的，不是下一拍 —— 这条不靠时钟推进。
   */
  it("回调已经落终态、那一格还是骨架 ⇒ 收工之前再读一眼（#6510 / #6499 现场）", async () => {
    const mergeSha = `6396d538${"c".repeat(32)}`;
    let skels = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (!args.includes("get-build-stage")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      /* 首眼（含它内部的两次探测）全是骨架，**落终态之后补的那一读**才拿到正文 ——
       * 就是现场那 9.8s。第三读是终态后那一读（第一读被 `identityOf` 那一跳用掉）。 */
      skels += 1;
      const data =
        skels <= 3
          ? { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME }
          : {
              content: [`[ga-verdict] callback self sha=${mergeSha} pr=6499`],
              id: "stage-0",
              name: CALLBACK_STAGE_NAME,
            };
      return { error: null, status: 0, stderr: "", stdout: JSON.stringify({ data }) };
    };
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        "--budget-ms",
        "1",
        /* 这一条钉的是「读了几次」而不是「等了多久」：把那一拍收成 0，用例不必空等
         * 10s（等待本身与它的读数由 #6519 那两条钉）。 */
        "--final-look-wait-ms",
        "0",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: (line) => lines.push(line),
      sleep: () => undefined,
      run,
    });
    const text = lines.join("\n");
    /* 那一格**在落终态之后又被读了一遍**（首眼两次 + 终态后一次），就是那一眼认出了
     * 自报身份 —— 修复之前这里只会读到「没认出来」并当场退 2。 */
    expect(skels).toBe(4);
    expect(text).toContain("落终态之后再读一眼");
    expect(text).toContain("pr=6499");
    expect(text).toContain("自报行 命中");
    /* 判据与退码一个字没动：认出了身份，但归属仍读不出来 ⇒ 仍是 `2`（fail-closed）。 */
    expect(code).toBe(2);
  });

  it("终态之后那一读**只读一次**：仍是骨架也不反复读（#6510）", async () => {
    const mergeSha = `6396d538${"c".repeat(32)}`;
    let stageReads = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (!args.includes("get-build-stage")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      stageReads += 1;
      /* 全程骨架（已过清理期那一形）：重读也变不出正文 —— 不许每眼读一次。 */
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME } }),
      };
    };
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        "--budget-ms",
        "1",
        "--final-look-wait-ms",
        "0",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: () => undefined,
      sleep: () => undefined,
      run,
    });
    /* 首眼三读（`identityOf` 那一跳 + `callbackStageId()` 403 后的两读）+ 终态后那一读
     * = 4；再多就是「每眼都读」。 */
    expect(stageReads).toBe(4);
    expect(code).toBe(2);
  });

  it("认得出身份时不再重读（收益为零的那一读不做，#6510）", async () => {
    const mergeSha = `6396d538${"c".repeat(32)}`;
    let stageReads = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (!args.includes("get-build-stage")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      stageReads += 1;
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { content: [`[ga-verdict] callback self sha=${mergeSha} pr=6499`] },
        }),
      };
    };
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        "--budget-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: () => undefined,
      sleep: () => undefined,
      run,
    });
    /* 首眼就认出了 ⇒ 终态后不再读第二遍。 */
    expect(stageReads).toBe(1);
    expect(code).toBe(1);
  });

  it("terminalLookPending：三枚条件缺一不可，读过了就不再欠（#6510）", () => {
    const io = (over = {}) => ({
      at: { mark: IDENTITY_NO_CONTENT, pending: true },
      done: false,
      status: { terminal: true },
      stop: { stop: true },
      ...over,
    });
    expect(terminalLookPending(io())).toBe(true);
    /* 没收工 ⇒ 下一眼本来就会重读（#6500 那一半），这里不该再抢一次。 */
    expect(terminalLookPending(io({ stop: { stop: false } }))).toBe(false);
    /* 未终态同理：等待链自己会读，轮不到这一枚。 */
    expect(terminalLookPending(io({ status: { terminal: false } }))).toBe(false);
    /* 那一眼认出来了（或读权被挡）⇒ 再读一次收益为零。 */
    expect(terminalLookPending(io({ at: { mark: "(read)", pending: false } }))).toBe(false);
    /* 已经读过一次 ⇒ 这一跑再也不会重读。 */
    expect(terminalLookPending(io({ done: true }))).toBe(false);
  });

  /**
   * ISSUE #6519：落终态之后那一读**仍然读在正文写完之前**，所以现在先等一拍再读。
   *
   * 现场（PR #6513 · build `cnb-kf1-1k9hjp6fn`）：落终态立刻读是骨架，隔几分钟本机读
   * 同一格是 89 行。这一条钉的是「等」这件事本身 + 「等了几秒」那行读数 ——
   * 判据一个字不动：认不出仍是 `2`。
   */
  it("终态后那一读先等一拍（pollMs）再读，并把等了几秒念出来（#6519）", async () => {
    const mergeSha = `6396d538${"d".repeat(32)}`;
    /** 这一跑里每一次「等」的毫秒数（收工那一格也要看得见）。 */
    const slept: Array<number> = [];
    let stageReads = 0;
    const run = (_cmd: string, args: Array<string>) => {
      if (!args.includes("get-build-stage")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      stageReads += 1;
      /* 首眼（含它内部的探测）全是骨架；**等到那一拍之后**才写上去 —— 现场那 9.8s。 */
      const data =
        slept.length === 0
          ? { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME }
          : {
              content: [`[ga-verdict] callback self sha=${mergeSha} pr=6519`],
              id: "stage-0",
              name: CALLBACK_STAGE_NAME,
            };
      return { error: null, status: 0, stderr: "", stdout: JSON.stringify({ data }) };
    };
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6519",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        /* 预算要装得下那一拍（2000ms 的等待），否则会退化成「等 0 毫秒」那一档。 */
        "--budget-ms",
        "30000",
        /* 那一次等待是**单独一枚**旗标（#6519）：它只影响终态后那一读，后续各眼的间隔
         * 与预算一个字不动 —— 所以这里把两个数都显式写出来，用例不必空等 10s。 */
        "--poll-ms",
        "2000",
        "--final-look-wait-ms",
        "2000",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: (line) => lines.push(line),
      sleep: (ms: number) => {
        slept.push(ms);
      },
      run,
    });
    const text = lines.join("\n");
    /* 落终态之后**等过一拍**才读（`pollMs` 那一档），不是立刻读。 */
    expect(slept).toContain(2000);
    /* 等到之后读过来了，自报行命中 —— 那一读有意义。 */
    expect(text).toContain("pr=6519");
    expect(text).toContain("自报行 命中");
    /* 「等了几秒 / 读回什么形态」念成一行（#6519 期望第 1 条）。 */
    expect(text).toMatch(/终态后那一读：等 2\.0s 再读 build cnb-u38-1k9hepfvb ⇒/);
    /* 判据一个字不改：归属仍读不出来 ⇒ 仍是 `2`（fail-closed 拦合）。 */
    expect(code).toBe(2);
    expect(stageReads).toBeGreaterThan(1);
  });

  it("终态后那一读等 0 毫秒时也念出来（预算余量不够这一档，#6519）", async () => {
    const mergeSha = `6396d538${"e".repeat(32)}`;
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6519",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        mergeSha,
        "--budget-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "error [0.1s]",
            state: "error",
            target_url:
              "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-u38-1k9hepfvb#001",
            updated_at: "2026-12-11T02:27:23Z",
          },
        ],
      }),
      log: (line) => lines.push(line),
      sleep: () => undefined,
      run: (_cmd: string, args: Array<string>) => {
        if (!args.includes("get-build-stage")) {
          return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
        }
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME },
          }),
        };
      },
    });
    /* 「等 0 毫秒」与「等了 10 秒仍读到骨架」的下一动作完全不同 —— 前者要加预算。 */
    expect(lines.join("\n")).toContain("终态后那一读：等 0.0s");
    expect(code).toBe(2);
  });

  it("finalLookLines：没走到那一支就一个字都不念（#6519）", () => {
    expect(finalLookLines({ status: { sn: "cnb-x-1" } })).toEqual([]);
    const line = finalLookLines({
      finalLook: { mark: "(no-content)", waitedMs: 0 },
      status: { sn: "cnb-x-1" },
    });
    expect(line).toHaveLength(1);
    expect(line[0]).toContain("cnb-x-1");
    expect(line[0]).toContain("等 0.0s");
    expect(line[0]).toContain("(no-content)");
  });

  it("identityFromStage：格名与「算不算判定格」是原始读数，不参与认身份（#6500）", () => {
    const skeleton = identityFromStage({
      json: { data: { duration: 0, id: "stage-0", name: CALLBACK_STAGE_NAME } },
    });
    expect(skeleton).toMatchObject({
      isVerdictStage: true,
      pr: "",
      stageName: CALLBACK_STAGE_NAME,
    });
    /* `prepare` 那一格（整段 sh 回显）不算判定格。 */
    const prepare = identityFromStage({
      json: { data: { content: ["role=${GA_ROLE:-}"], name: "prepare" } },
    });
    expect(prepare.isVerdictStage).toBe(false);
    /* 平台没答名字时两枚都给得出来「没有」，不猜。 */
    expect(identityFromStage({ json: { data: {} } })).toMatchObject({
      isVerdictStage: false,
      stageName: "",
    });
  });

  it("identityReadingOfCallbackLog：三种「认不出」分得开（原来共用一句空读数）", () => {
    /* `text` 是那一格**读到的正文**（ISSUE #6487）：`(no-content)` 没有正文 ⇒ 空串，
     * 而 `(no-line)` 恰恰是「读到了、认不下」—— 正文必须在，话术才说得出两者的差别。 */
    expect(identityReadingOfCallbackLog(denied, "moon-read/x", sn)).toEqual({
      identity: { pr: "", sha: "" },
      mark: IDENTITY_DENIED,
      text: "",
    });
    expect(identityReadingOfCallbackLog(noContent, "moon-read/x", sn)).toEqual({
      identity: { pr: "", sha: "" },
      mark: IDENTITY_NO_CONTENT,
      text: "",
    });
    const noLineRead = identityReadingOfCallbackLog(noLine, "moon-read/x", sn);
    expect(noLineRead.mark).toBe(IDENTITY_NO_LINE);
    expect(noLineRead.identity).toEqual({ pr: "", sha: "" });
    expect(noLineRead.text).not.toBe("");
    /* 老出口一个字不改：认不出仍是空读数（既有调用方的契约）。 */
    expect(identityOfCallbackLog(denied, "moon-read/x", sn)).toEqual({ pr: "", sha: "" });
    /* 认出来了就报 (read) —— 这一档不进任何「缺席」话术。 */
    const replied = (_cmd: string, args: Array<string>) => {
      if (!args.includes("get-build-stage")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: {
            content: [
              `[ga-verdict] callback sha=${MERGE_SHA} (short=d1e56e95) pr=6466 role=callback`,
            ],
          },
        }),
      };
    };
    const read = identityReadingOfCallbackLog(replied, "moon-read/x", sn);
    expect(read).toEqual({
      identity: { pr: "6466", sha: MERGE_SHA },
      mark: IDENTITY_READ,
      text: read.text,
    });
  });

  /* ISSUE #6488 现场（PR #6484 · `cnb-9tp-1k9gcg7u`）那一行读数：`shape` 交给话术的是
   * **平台答回来的格 id**，不是「第一格 / 第二格」—— 那一跑回的是 `stage-0` 的骨架，
   * 而真正的判定格另有其名，读的人要能一眼看出「读的是哪一格」再去查它。 */
  it("identityLine：shape 里念的是格 id（不再用「第一格 / 第二格」）", () => {
    const line = identityLine({ pr: "", sha: "" }, IDENTITY_NO_CONTENT, "stage-0 · 没读到 content");
    expect(line).toContain("stage-0");
    expect(line).toContain("没读到 content");
    expect(line).not.toContain("第一格");
    /* 认出来了就念身份，不再念缺席理由。 */
    expect(identityLine({ pr: "6484", sha: MERGE_SHA }, IDENTITY_READ)).toBe(
      `pr=6484 · sha=${MERGE_SHA.slice(0, 8)}`,
    );
  });

  it("identityMarkLines：认出来了 / 没问过 ⇒ 什么都不念", () => {
    expect(identityMarkLines(IDENTITY_READ)).toEqual([]);
    expect(identityMarkLines("")).toEqual([]);
  });

  it("identityMarkLines：三种缺席各自的下一动作不同（别把它们念成同一句话）", () => {
    const deniedText = identityMarkLines(IDENTITY_DENIED).join("\n");
    const goneText = identityMarkLines(IDENTITY_NO_CONTENT).join("\n");
    const noLineText = identityMarkLines(IDENTITY_NO_LINE).join("\n");
    expect(deniedText).toContain("也被读权挡回来了");
    expect(goneText).toContain("没有日志正文");
    expect(noLineText).toContain("没有");
    expect(noLineText).toContain("[ga-verdict] callback");
    /* 三档都指向同一条走得通的出路，且都明说「不改判决」。 */
    for (const text of [deniedText, goneText, noLineText]) {
      expect(text).toContain("GA_CALLBACK_SHA");
      expect(text).toContain("退码仍是 2");
    }
  });

  /* ISSUE #6487 现场（PR #6484 · `cnb-9j5-1k9ga3dpm` · stage-0）：那一格回来 89 行**执行
   * 出来的**日志，自报行形状完全正确
   * （`[ga-verdict] callback self sha=55ec54f2… pr=6484`），而回读格念的是「那几格日志里
   * 没有 `callback sha=… pr=…` 这一行」—— 读者于是去查「那一笔没跑到判定格 / 日志被
   * 截断」，查的是一个没有病因的方向。所以要钉住：**正文在手时说正文**。 */
  it("identityMarkLines：日志里确有自报行时，不许再念「里面没有那一行」（ISSUE #6487）", () => {
    const line = `[ga-verdict] callback self sha=${MERGE_SHA} pr=6484`;
    const text = identityMarkLines(IDENTITY_NO_LINE, `role=callback\n${line}`).join("\n");
    expect(text).toContain("确有");
    /* 那一行照录出来：读者要能当场看见它长什么样，而不是读一句转述。 */
    expect(text).toContain(line);
    /* 不许再指「没跑到判定格 / 日志被截断」那两条走不通的下一动作。 */
    expect(text).not.toContain("里面没有");
    expect(text).not.toContain("日志被截断");
    /* 判据一个字没松：仍是 fail-closed 的 2。 */
    expect(text).toContain("退码仍是 2");
  });

  it("identityMarkLines：正文里真没有那一行 ⇒ 照旧念「没有」（有正文不等于有那一行）", () => {
    const text = identityMarkLines(
      IDENTITY_NO_LINE,
      "role=callback\nsha=${GA_CALLBACK_SHA:-}",
    ).join("\n");
    expect(text).toContain("里面没有");
    expect(text).not.toContain("确有");
  });

  it("identityMarkLines：读不到正文（空串）⇒ 不猜，仍念「没有」", () => {
    /* `(no-line)` 而 `text` 为空是「这一格没读到正文」—— 不拿空串推出「确认没有」，
     * 也不推出「有但没认下」，照旧念原来那一句（退回改动之前的行为）。 */
    expect(identityMarkLines(IDENTITY_NO_LINE, "").join("\n")).toContain("里面没有");
  });

  /* ISSUE #6490 第二处（PR #6484 · `cnb-p79-1k9gb2o1o` · stage-0 · 152s 现场）：那一跑念的是
   * 「那几格日志里没有 `callback sha=… pr=…` 这一行」，而那一格回的是**骨架**（`data` 在、
   * `content` 不在）—— 「没读到正文」被念成了「读到了、只是没有那一行」，读者于是去查
   * 「那一笔没跑到判定格 / 日志被截断」，两条都不是病因。 */
  it("missReasonOf：`(no-content)` 不许念成「里面没有那一行」（ISSUE #6490）", () => {
    const gone = missReasonOf(IDENTITY_NO_CONTENT);
    expect(gone).toContain("骨架");
    /* ISSUE #6550：骨架之后还有第二条路（构建记录），两条都不通才落这一档 ——
     * 这句话要念出「两条都试过了」，别把读者指去查日志正文那条已经试过的路。 */
    expect(gone).toContain("构建记录");
    expect(gone).toContain("两条路");
    expect(gone).not.toContain("没有 `callback");
    /* 反过来：`(no-line)` 才是「读到了、里面没有那一行」。两档必须读得出差别。 */
    expect(missReasonOf(IDENTITY_NO_LINE)).toContain("没有 `callback");
    expect(gone).not.toBe(missReasonOf(IDENTITY_NO_LINE));
  });

  /* ISSUE #6490 第三处（PR #6484 · `cnb-mki-1k9gbii4v` · stage-0 · 3m40s 现场）：回读格在
   * 报告 build `cnb-f44-1k9gboqor` 时它**还在跑**，平台只回骨架 ⇒ `(no-content)`。而这一档
   * 被缓存了，于是后面几眼（那一笔已经跑完、日志已落地）拿到的还是第一眼那份骨架 ——
   * 那一笔的正确自报行永远读不到。骨架是**暂时**读数，不是这一笔的结论。 */
  it("identityReadingOf：`(no-content)` 不进缓存，下一眼能读到就不再是骨架（ISSUE #6490）", async () => {
    const lines: Array<string> = [];
    let stageReads = 0;
    const code = await main({
      argv: [
        "--pr",
        "6484",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "30000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => fakeFetch({ data: [row()] })(url, init),
      log: (line) => lines.push(line),
      /* 归属链三环 403；`get-build-stage` 第一眼回骨架，之后回真正的自报行。 */
      run: (_cmd: string, args: Array<string>) => {
        if (!args.includes("get-build-stage")) {
          return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
        }
        stageReads += 1;
        /* 第一眼骨架；之后回**有正文但没有自报行**的那一份 —— 这样认法仍然是「认不出」，
         * 退码口径不会因为这条用例而变化，被判的只有「骨架有没有被当成结论缓存」。 */
        const content =
          stageReads === 1 ? undefined : ["Runner[10.0.0.1][docker] $ node judge.mjs"];
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: content ? { content } : { duration: 1 } }),
        };
      },
    });
    /* 退码口径不变：认不出归属仍是「没判过」的 2（fail-closed 拦合）。 */
    expect(code).toBe(2);
    /* 那一格被读了不止一次 —— 骨架没被当成结论缓存下来。 */
    expect(stageReads).toBeGreaterThan(1);
  });

  /**
   * 复现 ISSUE #6550 的现场：**同一枚令牌、同一版 CLI，CI 里拿到骨架、本机拿到 89 行**。
   *
   * PR #6521 那一跑（回调 build `cnb-jq2-1k9ie3v84`）：
   *
   *   · `get-build-stage` 只回骨架（`data` 在、`content` 不在）⇒ 落 `(no-content)`；
   *   · 结果这一格每次抖动都折成「没判过」并拦合，而那一笔回调**就是本跑的**。
   *
   * 修法不是放宽判据，是**换证据源**：骨架之后走 `get-build-logs --sn` 那条（构建记录上
   * 有 `sha`，标题 / `eventUrl` 里有 PR 号），它不读日志正文，所以「正文骨架」这一形打不到
   * 它。两条都空才落 `(no-content)` —— 退码仍是 2。
   */
  it("骨架之后换构建记录认身份：`get-build-logs --sn` 答得出绑的 sha（ISSUE #6550）", () => {
    const calls: Array<Array<string>> = [];
    /**
     * 假执行者：两格都是骨架（平台那一侧只回 `duration`），构建记录那一侧答得出 sha。
     *
     * @param {boolean} recordHasSha 构建记录里有没有 sha（负控：没有 ⇒ 仍是 `(no-content)`）
     * @returns {(cmd: string, args: string[]) => unknown} 假执行者
     */
    const run = (recordHasSha: boolean) => (_cmd: string, args: Array<string>) => {
      calls.push(args);
      if (args.includes("get-build-logs")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: [
              recordHasSha
                ? {
                    createTime: "2026-12-11T19:36:00Z",
                    eventUrl: "https://cnb.cool/moon-read/comfy-app-t3/-/pulls/6521",
                    sha: MERGE_SHA,
                    sn,
                    title: "chore(r5): 棘轮收窄 (#6521)",
                  }
                : { createTime: "2026-12-11T19:36:00Z", sn, title: "(没绑 sha 的那一笔)" },
            ],
          }),
        };
      }
      if (args.includes("get-build-status")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      /* 两格都只有骨架。 */
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { duration: 2146 } }),
      };
    };
    const reading = identityReadingOfCallbackLog(run(true), "moon-read/x", sn);
    expect(reading.mark).toBe(IDENTITY_READ);
    expect(reading.identity).toEqual({ pr: "6521", sha: MERGE_SHA.toLowerCase() });
    /* 这一读**真的**走了第二条路（不是靠日志正文蒙中的）。 */
    expect(calls.some((args) => args.includes("get-build-logs"))).toBe(true);

    /* 负控：构建记录也没绑 sha ⇒ 两条都不通，照旧落 `(no-content)`（退码口径一个字不改）。 */
    expect(identityReadingOfCallbackLog(run(false), "moon-read/x", sn).mark).toBe(
      IDENTITY_NO_CONTENT,
    );
  });

  /**
   * `identityFromBuildRecord` 自己那一面：应答的两种信封都认、没有 sha 就当没认出来。
   *
   * 两种信封实测都出现过（列表直挂 `data` / 套一层），只认一种会在那一形上静默回空 ——
   * 而回空在这里等于「这条证据也没了」，正是本单要治的那个折。
   */
  it("identityFromBuildRecord：两种信封都认，没 sha 就当没认出来（ISSUE #6550）", () => {
    const record = { sha: MERGE_SHA, sn, title: "fix: 某件事 (#6521)" };
    /** @param {unknown} payload 应答体 @returns {(cmd: string, args: string[]) => unknown} */
    const answering = (payload: unknown) => () => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify(payload),
    });
    const want = { identity: { pr: "6521", sha: MERGE_SHA.toLowerCase() } };
    /* 信封一：列表直挂 `data`。 */
    expect(identityFromBuildRecord(answering({ data: [record] }), "moon-read/x", sn)).toEqual(want);
    /* 信封二：套一层 `data.data`（`fetchBuildList` 记过的那两种形状之一）。 */
    expect(
      identityFromBuildRecord(answering({ data: { data: [record] } }), "moon-read/x", sn),
    ).toEqual(want);
    /* 没有 sha ⇒ 两枚空串（调用方据此落 `(no-content)`，不猜）。 */
    expect(
      identityFromBuildRecord(
        answering({ data: [{ sn, title: "(没绑 sha)" }] }),
        "moon-read/x",
        sn,
      ),
    ).toEqual({ identity: { pr: "", sha: "" } });
    /* #6550：记录 `sha` 字段缺席（现场出现过「带 title 而 sha 为 null」），但标题带着
     * 派发侧写进去的 ` · sha=<40hex>` ⇒ 身份仍认得出 —— 这就是「证据不再只挂在日志
     * 正文上」的那一半（另一半是标题拼装，见 ci-ga-verdict-callback.test.ts）。 */
    expect(
      identityFromBuildRecord(
        answering({
          data: [{ sn, title: `fix: 某件事 (#6521) · sha=${MERGE_SHA.toLowerCase()}`, sha: null }],
        }),
        "moon-read/x",
        sn,
      ),
    ).toEqual(want);
    /* 平台没答 / 执行者坏了 / 连构建号都没有 ⇒ 同一形状，都不抛。 */
    const boom = () => {
      throw new Error("cnb 不在场");
    };
    expect(identityFromBuildRecord(boom, "moon-read/x", sn)).toEqual({
      identity: { pr: "", sha: "" },
    });
    expect(identityFromBuildRecord(answering({ data: [record] }), "moon-read/x", "")).toEqual({
      identity: { pr: "", sha: "" },
    });
  });

  /**
   * 同一份应答，两个出口必须给同一个「认不出」口径（ISSUE #6563）。
   *
   * 环 1（`readOneCallbackBuild`）与「从记录认身份」（`identityFromBuildRecord`）此前各挑
   * 一遍记录、各决定「读不到时怎么落」—— 于是同一笔 build 上，一边说「认不出」并记
   * `asked`、另一边却在同一份应答里读出了 sha，日志里两行读数自相矛盾。现在两者共用
   * `readCallbackBuildRecord()`，「认出 / 认不出」只剩一个判据。
   */
  it("同一份应答两个出口同口径：认得出的一起认得出，认不出的一起认不出（ISSUE #6563）", () => {
    /** @param {unknown} payload 应答体 @returns {(cmd: string, args: string[]) => unknown} */
    const answering = (payload: unknown) => () => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify(payload),
    });
    const withSha = { data: [{ sha: MERGE_SHA, sn, title: "chore(r5): 棘轮收窄 (#6521)" }] };
    /* ① 记录带 sha：两边都认得出（身份那一侧交出 sha + PR 号，环 1 交出同一条记录）。 */
    const owner = readOneCallbackBuild(answering(withSha), "moon-read/x", sn);
    expect(owner.sha).toBe(MERGE_SHA.toLowerCase());
    expect(owner.pr).toBe("6521");
    expect(identityFromBuildRecord(answering(withSha), "moon-read/x", sn).identity.sha).toBe(
      owner.sha,
    );
    /* ② 记录没有 sha：这一笔**问到了**（环 1 拿得到 title 里的号），只是没有 sha ——
     * 身份那一侧于是老实交空，两边不再互相打脸（一边「认得出、只缺 sha」、另一边
     * 「什么都没读到」）。 */
    const noSha = { data: [{ sn, title: "chore(r5): 棘轮收窄 (#6521)" }] };
    expect(readOneCallbackBuild(answering(noSha), "moon-read/x", sn).pr).toBe("6521");
    expect(identityFromBuildRecord(answering(noSha), "moon-read/x", sn).identity.sha).toBe("");
    /* ③ 一条记录都没有 / 应答读不成：两边同形 —— 空读数（环 1 落「问过没答」，身份那侧落
     * `(no-content)`），一个字都不猜。 */
    expect(readOneCallbackBuild(answering({ data: [] }), "moon-read/x", sn).sha).toBe("");
    expect(identityFromBuildRecord(answering({ data: [] }), "moon-read/x", sn).identity).toEqual({
      pr: "",
      sha: "",
    });
    /* 认记录那一步本身：`sn` 对得上优先，对不上取首条，应答读不成回 `null`。 */
    expect(pickCallbackRecord({ data: [{ sn: "cnb-x", sha: "aa" }] }, sn)).toEqual({
      sn: "cnb-x",
      sha: "aa",
    });
    expect(pickCallbackRecord({ data: { data: [{ sn, sha: MERGE_SHA }] } }, sn)).toEqual({
      sn,
      sha: MERGE_SHA,
    });
    expect(pickCallbackRecord({ data: "不是数组" }, sn)).toBeNull();
    expect(pickCallbackRecord(null, sn)).toBeNull();
  });

  it("identityLine：认得出念身份，认不出念成因", () => {
    expect(identityLine({ pr: "6484", sha: MERGE_SHA }, IDENTITY_READ)).toBe(
      `pr=6484 · sha=${MERGE_SHA.slice(0, 8)}`,
    );
    /* 认不出时产出的是 `missReasonOf` 那一句 —— 一份出处，不在这里重写一份措辞。 */
    expect(identityLine({ pr: "", sha: "" }, IDENTITY_NO_CONTENT)).toBe(
      `没认出来（${missReasonOf(IDENTITY_NO_CONTENT)}）`,
    );
  });

  it("ownersDeniedLines：把「①认自报身份」这条出路自己的读数念出来（现场那一跑）", () => {
    const text = ownersDeniedLines({ sn, sha: "", state: "error", context: CTX_LOCAL }, MERGE_SHA, {
      identity: IDENTITY_DENIED,
    }).join("\n");
    /* 原来那句「那条走得通的路」原样保留 —— 判据与出路都没变。 */
    expect(text).toContain("走得通的路");
    /* 新增的是：那条路这一跑也走不通，以及它的成因。 */
    expect(text).toContain("也被读权挡回来了");
  });

  it("absentLines：取数命令不许写死格 id（回调流水线已不止判定那一格）", () => {
    /* 现场：那句建议原本硬编码 `--stageId stage-0`。而规范里那条现场早就记过 `stage-0` 常常是
     * `Prepare`（它把整段 sh 回显一遍，读起来「有正文」却不是判定格）；此后回调流水线又加了
     * 「归属绑定写入」那一格，判定格更不再固定是 `stage-0`。一条指向错格子的命令比没有命令
     * 更坏 —— 读者会拿 `Prepare` 的回显当成判定格的读数。 */
    const text = absentLines({ context: CTX, sha: "", sn, state: "error" }, MERGE_SHA).join("\n");
    expect(text).toContain("GA 结论判定");
    expect(text).toContain("stages[]");
    expect(text).not.toContain("--stageId stage-0");
  });

  it("回读格现场：identity 403 ⇒ 退 2（判据未松），且念出「那条路也走不通」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "30000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => fakeFetch({ data: [row()] })(url, init),
      log: (line) => lines.push(line),
      run: denied,
    });
    /* 判据一个字没松：认不出归属 ⇒ 2（fail-closed 拦合），不是红也不是绿。 */
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("认不出归属");
    expect(all).toContain("绿红未知");
    expect(all).toContain("也被读权挡回来了");
    /* 终态 + 结构性读不到 ⇒ 不再把 70m 预算走满（ISSUE #6477 的口径没变）。 */
    expect(lines.filter((line) => line.includes("继续等")).length).toBe(0);
  });

  it("回读格现场：日志里没有那一行 ⇒ 指向「换通路」，不是「换证据」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6466",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "30000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => fakeFetch({ data: [row()] })(url, init),
      log: (line) => lines.push(line),
      /* 归属链三环 403、而「读日志」这一环答了日志但没有那一行：两条路都断，但成因不同。 */
      run: (_cmd: string, args: Array<string>) =>
        args.includes("get-build-stage")
          ? {
              error: null,
              status: 0,
              stderr: "",
              stdout: JSON.stringify({
                data: { content: ["Runner[10.0.0.1][docker] $ node judge.mjs"] },
              }),
            }
          : { error: null, status: 1, stderr: "403 Forbidden", stdout: "" },
    });
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("没有");
    expect(all).toContain("[ga-verdict] callback");
  });
});

/* ---- ISSUE #6487 · PR #6487 现场：读数自相矛盾 ---- */
describe("自报身份那条读数的两处自相矛盾（ISSUE #6487）", () => {
  const MERGE_SHA = `dfe7c1d4${"a".repeat(32)}`;
  const sn = "cnb-1oi-1k9gcc6pt";
  const CTX_LOCAL = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  const row = () => ({
    context: CTX_LOCAL,
    description: "error [7s]",
    state: "error",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${sn}#001`,
    updated_at: "2026-12-10T16:25:32Z",
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 平台对已过清理期的跑只回骨架：`data` 在、`content` 不在（现场那一笔就是这个形状）。 */
  const skeletonOnly = (_cmd: string, args: Array<string>) =>
    args.includes("get-build-stage")
      ? {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { duration: 175 } }),
        }
      : { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };

  /* 现场那两行（同一次收工里逐字打出来的）：
   *
   *   [ga-readout] 自报身份：build cnb-1oi-1k9gcc6pt ⇒ 没认出来（那几格日志里没有
   *                `callback sha=… pr=…` 这一行） · 第二格（stage-lookup）· 没读到 content
   *   [ga-readout] … 它读到了 sha 却没有 `pr=`，于是归属判据只剩「sha 等不等」这一端
   *
   * 后一句是**写死的成因**：认法是「`sha=` 与 `pr=` 同一行、两枚都非空」，而现场连那
   * 一行都没有（骨架）⇒ 「缺 `pr=`」这句指错了方向。 */
  it("认不出时那句话不再写死「缺 pr=」这一种成因", () => {
    const text = identityNotRecognizedLines(IDENTITY_NO_CONTENT).join("\n");
    expect(text).not.toContain("没有 `pr=`");
    expect(text).toContain("没有可供认出的那一行");
    /* 出路本身一个字不改（仍是那条 `repo-cnb-trigger:r` 的读法）。 */
    expect(text).toContain("identityOfCallbackLog");
    /* 逐条的成因读数由 `identityMarkLines` 补在下面，两处不许互相打架。 */
    expect(identityMarkLines(IDENTITY_NO_CONTENT).join("\n")).toContain("没有日志正文");
  });

  it("认出来了却仍没入账 ⇒ 下一动作不是补读权、也不是再读日志", () => {
    const text = identityNotRecognizedLines(IDENTITY_READ).join("\n");
    expect(text).toContain("其实认出来了");
    expect(text).toContain("rerun-ci");
    expect(text).not.toContain("走 `get-build-stage`");
  });

  it("回读格现场：骨架日志⇒「没有那一行」，与「缺 pr=」不再同时出现", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6487",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--skip-evidence",
        "--budget-ms",
        "30000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (url: string, init: unknown) => fakeFetch({ data: [row()] })(url, init),
      log: (line) => lines.push(line),
      run: skeletonOnly,
    });
    /* 判据一个字没松：认不出归属 ⇒ 2（fail-closed 拦合）。 */
    expect(code).toBe(2);
    const all = lines.join("\n");
    expect(all).toContain("认不出归属");
    expect(all).toContain("绿红未知");
    expect(all).toContain("没有日志正文");
    expect(all).not.toContain("没有 `pr=`");
  });
});

describe("status 项不带 target_url 时也去认自报身份（ISSUE #6486）", () => {
  /* 现场（PR #6480 · `cnb-83a-1k9g3eqtu` · stage-0「GA 回调结论回读」· 2m24s）：
   *
   *   [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
   *   [ga-readout]   回调 build=cnb-p8c-1k9g3j237 · state=error · 绑 sha=(未标) · 本跑 sha=587096b5
   *
   * 而同一笔回调 build **自己的那一格日志**里那行自报身份是好的：
   *   `[ga-verdict] callback self sha=587096b5… pr=6480`
   * —— `identityOfCallbackLog()` 认得出（自报行形状那一条已由 #6480 修好）。
   *
   * 根因在 `describedOf(item)`：构建号只从 `target_url` 取，而平台那份 status 项
   * 可以不带它（同一跑里 `latestSn` 就是靠 `onlyOneEnum` 兜的）⇒ 注入的
   * `identityOf` 一次都没被调用，那条唯一不要构建历史读权的路白放着。 */
  const FALLBACK_SHA = `587096b5${"c".repeat(32)}`;
  const fallbackSn = "cnb-p8c-1k9g3j237";
  const CTX_LOCAL = `${STATUS_PREFIX}/pipeline-1(GA 判决回调（骨架·休眠）)`;
  /** 平台那一形：status 项**不带** `target_url`，state=error。 */
  const rowWithoutUrl = () => ({
    context: CTX_LOCAL,
    description: "error [3.5s]",
    state: "error",
    updated_at: "2026-12-10T13:55:25Z",
  });

  /* PR #6466 那一形：枚举出来的**记录里没有 sha 字段**（`ownerOf` 的 `.sha` 空着），
   * 于是「记录给出对号证据」这条端到端到不了。而同一笔回调 build **自己的日志**里
   * 那句自报身份就在 —— 两者是同一笔，别因为记录缺一格就把现成的读数扔掉
   * （ISSUE #6486 的第二处：`latestOwner` 的 `onlyOneEnum` 那一支）。 */
  it("枚举记录缺 sha 字段 ⇒ 身份读数退到回调自报那一份（PR #6466 那一形）", () => {
    const status = readCallbackStatus(
      { data: [rowWithoutUrl()] },
      { pr: "6466", sha: FALLBACK_SHA },
      new Map(),
      {
        byRunSha: new Map([[fallbackSn, { eventUrl: "", sha: "", title: "… (#6466)" }]]),
        identityOf: () => ({ pr: "6466", sha: FALLBACK_SHA }),
        ownersRead: true,
      },
    );
    expect(status.pr).toBe("6466");
    expect(status.sha).toBe(FALLBACK_SHA);
    /* 这枚 sha 来自**回调自报**（记录里那一格是空的）⇒ `selfReported` 为真：人读面
     * 据此不拿它与本跑预合并 sha 做等号（自报的 sha 是合并态合成提交，ISSUE #6473）。 */
    expect(status.selfReported).toBe(true);
    expect(status.unrecognizedTerminal).toBe(false);
    expect(status.ownerShaMissing).toBe(false);
  });

  it("describedOf 回落到「本跑 sha 只枚举出一笔」的那个 sn，自报身份被问到", () => {
    const status = readCallbackStatus(
      { data: [rowWithoutUrl()] },
      { pr: "6480", sha: FALLBACK_SHA },
      new Map(),
      {
        byRunSha: new Map([[fallbackSn, { eventUrl: "", sha: FALLBACK_SHA, title: "… (#6480)" }]]),
        identityOf: () => ({ pr: "6480", sha: FALLBACK_SHA }),
        ownersRead: true,
      },
    );
    /* 自报身份被问到 ⇒ 认得出来，不再念「认不出归属」。 */
    expect(status.pr).toBe("6480");
    expect(status.sha).toBe(FALLBACK_SHA);
    /* 枚举那一笔的归属是**归属链**读回来的（同源 sha），不是回调自报 ⇒ `selfReported`
     * 仍是 `false`：判红那一行据此照常用它做等号。 */
    expect(status.selfReported).toBe(false);
    expect(status.unrecognizedTerminal).toBe(false);
  });

  it("枚举出**多笔**时不猜：仍认不出，判据一个字没松", () => {
    const status = readCallbackStatus(
      { data: [rowWithoutUrl()] },
      { pr: "6480", sha: FALLBACK_SHA },
      new Map(),
      {
        byRunSha: new Map([
          [fallbackSn, { eventUrl: "", sha: FALLBACK_SHA, title: "… (#6480)" }],
          ["cnb-other-000000000", { eventUrl: "", sha: FALLBACK_SHA, title: "… (#6480)" }],
        ]),
        identityOf: () => ({ pr: "6480", sha: FALLBACK_SHA }),
        ownersRead: true,
      },
    );
    expect(status.pr).toBe("");
    expect(status.sha).toBe("");
  });

  it("回读格现场：不带 target_url + 自报身份认得出 ⇒ 不再念「认不出归属」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6480",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        FALLBACK_SHA,
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () => Promise.resolve({ sha: FALLBACK_SHA, statuses: [rowWithoutUrl()] }),
          ok: true,
          status: 200,
        }),
      log: (line) => lines.push(line),
      /* 归属链：按本跑 sha 枚举出的那一笔认得出，按 sn 定向查读不到。 */
      run: (_cmd: string, args: Array<string>) => {
        if (args.includes("--sha")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                data: [
                  {
                    eventUrl: "",
                    sha: FALLBACK_SHA,
                    sn: fallbackSn,
                    title: "fix(ci): 自报行改成一行 (#6480)",
                  },
                ],
              },
            }),
          };
        }
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { data: [] } }),
        };
      },
    });
    /* 那一笔终态是 error ⇒ 折红（1）。修复前它是「认不出归属」→ 2。 */
    expect(code).toBe(1);
    expect(lines.join("\n")).not.toContain("认不出归属");
  });

  /* 但「兜底读数拿得到归属」不等于「兜底那条路问得到自报身份」（ISSUE #6491 现场 ·
   * PR #6484 · build `cnb-mki-1k9gbii4v`）：
   *
   *   [ga-readout] 自报身份：build cnb-f44-1k9gboqor ⇒ 没认出来（那几格只回了骨架 …）
   *   [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**
   *
   * 而同一格日志里那行自报身份**认得出**（手工按同一个 sn 读回来：
   * `[ga-verdict] callback self sha=91e76812… pr=6484`）。根因同上一条，只是反了一边：
   * `describedOf` 已经会回落，而**喂给归属链的那张表**只收得到「从 `target_url` 认出来的」
   * 那些 sn —— 枚举出来的那一笔永远不进表 ⇒ 永远没人去问它的自报身份。
   *
   * 判据一个字不改：退 2 仍是退 2（fail-closed 拦合）。这里验的是「本来问得到的证据，
   * 这一跑真的去问了」。 */
  it("枚举出来的那一笔也要被问自报身份：不再念「没认出来」（#6491 现场）", async () => {
    const lines: Array<string> = [];
    const asked: Array<string> = [];
    const code = await main({
      argv: [
        "--pr",
        "6484",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        FALLBACK_SHA,
        "--skip-evidence",
        "--budget-ms",
        "60000",
        "--poll-ms",
        "10",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({
          json: () => Promise.resolve({ sha: FALLBACK_SHA, statuses: [rowWithoutUrl()] }),
          ok: true,
          status: 200,
        }),
      log: (line) => lines.push(line),
      run: (_cmd: string, args: Array<string>) => {
        /* 读那一格日志：自报身份就在里面（现场原话，ANSI 上色照抄）。这一支必须排在最前 ——
         * `get-build-stage` 的命令行里也带 `--sn`，先撞上下面那支就会把它当成「定向查」。 */
        if (args.includes("get-build-stage")) {
          asked.push(args[args.indexOf("--sn") + 1] ?? "");
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                content: [
                  `\u001b[37m[ga-verdict] callback self sha=${FALLBACK_SHA} pr=6484\u001b[39m`,
                ],
              },
            }),
          };
        }
        /* 按本跑 sha 枚举：恰好命中一笔（就是本跑那一笔）。 */
        if (args.includes("--sha")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                data: [{ eventUrl: "", sha: FALLBACK_SHA, sn: fallbackSn, title: "… (#6484)" }],
              },
            }),
          };
        }
        /* 按 sn 定向查：读权 403（PR 档那一枚读权恒缺）。 */
        if (args.includes("--sn")) {
          return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
        }
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { data: [] } }),
        };
      },
    });
    /* ① 那一笔真的被问过（修复前 `asked` 是空的 —— 没人去读它那一格）。 */
    expect(asked).toContain(fallbackSn);
    /* ② 读数是「认出来了」，不再是「没认出来」。 */
    const text = lines.join("\n");
    expect(text).toContain(`自报身份：build ${fallbackSn}`);
    expect(text).toContain("pr=6484");
    expect(text).not.toContain("没认出来");
    expect(text).not.toContain("认不出归属");
    /* ③ 同一格只读一次（走的是回读格那份缓存，别一次枚举读两遍平台）。 */
    expect(asked.filter((one) => one === fallbackSn)).toHaveLength(1);
    /* ④ 判决一个字不改：自报了本跑、终态 error ⇒ 折红（1）。 */
    expect(code).toBe(1);
  });
});

describe("绿档念得出「凭什么是绿的」（ISSUE #6478）", () => {
  const MERGE_SHA = "765a0613aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const row = (over: Record<string, unknown> = {}) => ({
    context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
    description: "success [2m42s]",
    state: "success",
    target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-4lm-1k9b0sjh2#001",
    updated_at: "2026-12-10T14:52:23Z",
    ...over,
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });
  /** 归属链的假执行者：`--sn` 定向查得出这一笔绑的 sha，别的形状一律空表。 */
  const ownerRun = (sha: string) => (_cmd: string, args: Array<string>) => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify({
      data: { data: args.includes("--sn") ? [{ sha, sn: "cnb-4lm-1k9b0sjh2" }] : [] },
    }),
  });

  it("认出了归属 ⇒ 明写「不是恰好等到绿」", () => {
    const text = greenCredentialLines({
      present: true,
      pr: "6478",
      sn: "cnb-4lm-1k9b0sjh2",
      state: "success",
    }).join("\n");
    expect(text).toContain("认出了归属");
    expect(text).toContain("自报 PR #6478");
    expect(text).toContain("不是「恰好等到绿」");
    expect(text).not.toContain("归属未认出");
  });

  it("归属未认出 ⇒ 恒有一行，且按成因说下一步", () => {
    /* 三环全 403（#6478 的现场形）与没有 `cnb` 是两档，下一动作不同。 */
    const denied = greenCredentialLines({
      denied: true,
      present: true,
      state: "success",
    }).join("\n");
    expect(denied).toContain("归属未认出");
    expect(denied).toContain("403");
    const absent = greenCredentialLines({ absent: true, present: true, state: "success" }).join(
      "\n",
    );
    expect(absent).toContain("没有 `cnb` CLI");
    /* 两档都必须明写「这是读数、不是判据」—— 别让人把绿读成被降级了。 */
    for (const one of [denied, absent]) {
      expect(one).toContain("这是读数、不是判据");
    }
  });

  it("绑定注解已定案 ⇒ 凭据念定案一行，不再误报「归属未认出」（读数层接上主证据）", () => {
    /* 绑定注解里就带着回调自报的 PR 号（ga-pr）—— 凭据层直接消费它，不再走
     * 「读回调日志正文」那条骨架路（PR 档上它结构性读不到）。
     * （PR 号经变量拼进期望串：源码行不带 tracker 形态，§13.13。） */
    const pr = "7291";
    const lines = greenCredentialLines(
      { present: true, state: "success" },
      { decided: true, sn: "cnb-2so-1kagenqei", pr },
    ).join("\n");
    expect(lines).toContain("归属已由绑定注解定案");
    expect(lines).toContain("回调 build=cnb-2so-1kagenqei");
    expect(lines).toContain(`自报 PR #${pr}`);
    expect(lines).toContain("属常态");
    expect(lines).not.toContain("归属未认出");
    expect(lines).not.toContain("零信息量");
  });

  it("绑定未定案 ⇒ 凭据保持警示一行（零信息量的绿要记账），判据不接绑定", () => {
    const lines = greenCredentialLines(
      { denied: true, present: true, state: "success" },
      { decided: false, sn: "", pr: "" },
    ).join("\n");
    expect(lines).toContain("凭什么是绿的：**归属未认出**");
    expect(lines).toContain("这是读数、不是判据");
    expect(lines).toContain("403");
  });

  it("attributionLines：绑定定案时尾注念「归属已由绑定注解定案」，不再念「缺 sha 读数」", () => {
    const status = {
      context: "cnb/api_trigger_ga_verdict/pipeline-1(GA 判决回调（骨架·休眠）)",
      sn: "cnb-2so-1kagenqei",
      sha: "",
      updatedAt: "",
    };
    const pr = "7291";
    const lines = attributionLines(status, MERGE_SHA, "", {
      decided: true,
      sn: "cnb-2so-1kagenqei",
      pr,
    }).join("\n");
    expect(lines).toContain("归属已由绑定注解定案");
    expect(lines).toContain(`自报 PR #${pr}`);
    expect(lines).not.toContain("归属不可判");
  });

  it("主流程判绿 ⇒ 凭据那一行在，退码仍是 0（读数不改三态）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6478", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [row()] }),
      run: ownerRun(MERGE_SHA),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    const all = lines.join("\n");
    expect(all).toContain("凭什么是绿的");
    /* 这一路（读权 403 + 自报骨架）落的是「归属未认出」档 —— 别拿「认出了归属」当
     * 断言：旧小作文的否定句「不是本格认出了归属」恰好含这个子串，宽松包含把否定句
     * 蒙混成了肯定（2026-12-23 话术压缩时现场实测）。 */
    expect(all).toContain("这是读数、不是判据");
  });

  it("归属读不出来时绿照样是绿：退码 0，但凭据念「归属未认出」", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6478", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [row()] }),
      /* 归属链每一环都被读权挡回来（PR 档令牌没有 `repo-cnb-history:r`，#3491）。 */
      run: () => ({ error: null, status: 1, stderr: "403 Forbidden", stdout: "" }),
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    const all = lines.join("\n");
    expect(all).toContain("凭什么是绿的：**归属未认出**");
    expect(all).toContain("这是读数、不是判据");
  });

  it("--json 不掺这条凭据（机器读数仍只有一行）", async () => {
    const lines: Array<string> = [];
    await main({
      argv: [
        "--pr",
        "6478",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--json",
        "--skip-evidence",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [row()] }),
      run: ownerRun(MERGE_SHA),
      log: (line) => lines.push(line),
    });
    expect(lines.join("\n")).not.toContain("凭什么是绿的");
    const machine = lines.filter((line) => line.trimStart().startsWith("{"));
    expect(machine).toHaveLength(1);
    expect(JSON.parse(machine[0] ?? "{}")).toMatchObject({ code: 0, present: true });
  });
});

/**
 * 收工口那一组读数（ISSUE #6491 / #6494 / #6496）。
 *
 * 这三张单改的都是**读数**，判据一个没动：认不出仍是 `2`（fail-closed 拦合）。所以这
 * 一组验的是「读数说得对不对」，不是「判决变没变」—— 每一条都同时钉住退码。
 */
describe("收工口的读数（ISSUE #6491 / #6494 / #6496）", () => {
  const MERGE_SHA = "765a0613aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const okRow = (over: Record<string, unknown> = {}) => ({
    context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
    description: "success [1m]",
    state: "success",
    target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-4lm-1k9b0sjh2#001",
    updated_at: "2026-12-08T14:52:23Z",
    ...over,
  });
  const fakeFetch = (payload: unknown) => (_url: string, _init: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(payload), ok: true, status: 200 });

  it("shapeOf：没读到正文时**不说**「里面没有那一行」（ISSUE #6494）", () => {
    /* 现场那两行读数的自相矛盾就出在这里：`没读到 content` 与「里面没有这一行」
     * 同时成立。没读到正文时只有「没读到」这一件事说得出口。 */
    expect(shapeOf({ lines: 0, ok: false, stageId: "stage-0" })).toBe("stage-0 · 没读到 content");
    expect(shapeOf({ ok: false })).not.toContain("自报行");
  });

  /**
   * 复现 ISSUE #6499 的接缝：`out.probe` 交出的那一份对象，`shapeOf` **必须读得懂**。
   *
   * `shapeOf` 自己的用例都是手造输入（形状永远对），抓不到「谁把什么递给谁」漂开：
   * 判据读 `{stageId, ok, lines, hit}`，而入口若把别的对象（例如整个回调参数）递进来，
   * `ok !== true` 恒成立 ⇒ 读数永远落在 `(未标) · 没读到 content`，**没有任何执行者
   * 看得见这件事**。所以这条走**端到端**：真跑一次 `identityReadingOfCallbackLog`，
   * 把 `probe` 收到的那个对象原样喂给 `shapeOf`。
   */
  it("out.probe 交出的那枚读数，shapeOf 念得出格名与行数（ISSUE #6499）", () => {
    const selfLine = `[ga-verdict] callback self sha=${MERGE_SHA} pr=6499`;
    const content = [selfLine, ...Array.from({ length: 74 }, () => "[noise]")];
    /** @param {string} _cmd 命令名 @param {string[]} args 参数 @returns {unknown} 假回执 */
    const run = (_cmd: string, args: Array<string>) => {
      if (args.includes("get-build-status")) {
        /* PR 档令牌没有 `repo-cnb-history:r` ⇒ 这一跳恒 403，`callbackStageId()`
         * 回落 `stage-0` —— 现场就是这一形。 */
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      const id = args[args.indexOf("--stageId") + 1];
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify(
          id === "stage-0"
            ? { data: { content, name: "GA 结论判定" } }
            : { data: { content: [selfLine] } },
        ),
      };
    };
    const box = { shape: "" };
    const reading = identityReadingOfCallbackLog(run, "moon-read/x", "cnb-4ht-1k9hdl48b", {
      probe: (one: {
        hit?: boolean;
        lines?: number;
        ok?: boolean;
        stageId?: string;
        stageName?: string;
      }) => {
        box.shape = shapeOf(one);
      },
    });
    /* 认出来了（这一条与判决无关，只保证走的是「读到了正文」那一侧）。 */
    expect(reading.mark).toBe(IDENTITY_READ);
    /* 读数念得出格 id、格名与行数 —— 恒空那一形当场红。 */
    expect(box.shape).toBe("stage-0（GA 结论判定） · 75 行 · 自报行 命中");
    expect(box.shape).not.toContain("没读到 content");
  });

  it("shapeOf：念得出平台答回来的格名（ISSUE #6500）", () => {
    /* 现场那三条读数打架的根因之一：`stage-0` 的真名**就是** `GA 结论判定`，而读数里
     * 只有 `stage-0` —— 读的人没法把「这一格是判定格」与「没读到 content」对上。 */
    expect(shapeOf({ ok: false, stageId: "stage-0", stageName: "GA 结论判定" })).toBe(
      "stage-0（GA 结论判定） · 没读到 content",
    );
    expect(shapeOf({ hit: true, lines: 89, ok: true, stageId: "stage-0" })).not.toContain("（");
  });

  it("shapeOf：读到正文 ⇒ 行数与自报行命中与否一起念（ISSUE #6494）", () => {
    expect(shapeOf({ hit: true, lines: 89, ok: true, stageId: "stage-0" })).toBe(
      "stage-0 · 89 行 · 自报行 命中",
    );
    /* `hit` 缺省按「未见」念：那是保守的一侧，与 `(no-line)` 的含义一致。 */
    expect(shapeOf({ lines: 12, ok: true, stageId: "prepare" })).toBe(
      "prepare · 12 行 · 自报行 未见",
    );
    /* 格名读不到也照念其余两半（不吞掉读数）。 */
    expect(shapeOf({ hit: true, lines: 3, ok: true })).toContain("(未标) · 3 行");
  });

  it("identityFromStage 的 hit 与「认没认下」分开（ISSUE #6494）", () => {
    /* 自报行在、值不合法 ⇒ hit 为真而身份仍认不出（成因在判据这一侧）。 */
    const bad = identityFromStage({
      json: { data: { content: ["[ga-verdict] callback self sha=zzz pr="] } },
    });
    expect(bad.hit).toBe(true);
    expect(bad.pr).toBe("");
    /* 自报行不在 ⇒ hit 为假（那一格真没有这一行）。 */
    const none = identityFromStage({
      json: { data: { content: ["[ga-verdict] callback conclusion=success"] } },
    });
    expect(none.hit).toBe(false);
  });

  it("骨架那一档补执行者版本，退码不变（ISSUE #6494 / #6493）", async () => {
    const lines: Array<string> = [];
    const code = await main({
      argv: ["--pr", "6493", "--repo", "moon-read/comfy-app-t3", "--sha", MERGE_SHA],
      env: { CNB_TOKEN: "t" },
      fetchImpl: fakeFetch({ data: [okRow()] }),
      /* 日志那一格只回骨架（有 `data`、没有 `content`）—— 线上那一形。 */
      run: (_cmd: string, args: Array<string>) => {
        if (args.includes("--version")) {
          return { error: null, status: 0, stderr: "", stdout: "1.24.0\n" };
        }
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { status: "running" } }),
        };
      },
      log: (line) => lines.push(line),
    });
    /* 判据一个字没松：归属认不出时绿照样是绿，只是读数把执行者版本摆出来。 */
    expect(code).toBe(0);
    expect(lines.join("\n")).toContain("执行者：cnb 1.24.0");
  });

  it("版本读不到时给空串，不编一个（ISSUE #6494）", () => {
    expect(executorVersionOf(() => ({ error: "ENOENT", status: -1, stderr: "", stdout: "" }))).toBe(
      "",
    );
  });

  it("终态 + 全 403 + 认不出归属 ⇒ 一眼收工，退码仍 2（ISSUE #6496）", () => {
    /* 救它的是 `unverifiedUnreachable`（`unverified` + `denied`），不是那条够不到的
     * `terminalUnreachable` —— 两支条件同形，读者别把它记成后者的功劳。 */
    const decision = stopDecision({
      at: 0,
      code: 2,
      deadline: 10_000,
      status: {
        absent: false,
        denied: true,
        others: [],
        present: true,
        terminal: true,
        unverified: true,
      },
    });
    expect(decision.stop).toBe(true);
    expect(decision.codeWithOwner).toBe(2);
  });

  it("归属表非空（认出了别的笔）⇒ 同样收工（ISSUE #6496）", () => {
    const decision = stopDecision({
      at: 0,
      code: 2,
      deadline: 10_000,
      status: {
        absent: false,
        denied: true,
        others: [],
        present: true,
        terminal: true,
        unverified: false,
      },
    });
    expect(decision.stop).toBe(true);
    expect(decision.codeWithOwner).toBe(2);
  });

  it("预算没到、判据也没接上 ⇒ 继续等（ISSUE #6496）", () => {
    const decision = stopDecision({
      at: 0,
      code: 2,
      deadline: 10_000,
      status: {
        absent: false,
        denied: true,
        others: [],
        present: false,
        terminal: false,
        unverified: false,
      },
    });
    expect(decision.stop).toBe(false);
  });
});

describe("回读格本体的 max-lines 余量（ISSUE #6491）", () => {
  it("留在 400 行口径以下，且话术搬去了同族模块", () => {
    const source = readFileSync(
      new URL("../scripts/ci/ci-ga-verdict-readout.mjs", import.meta.url),
      "utf8",
    );
    const counted = source.split("\n").filter((line) => {
      const one = line.trim();
      return one !== "" && !one.startsWith("//") && !one.startsWith("*") && !one.startsWith("/*");
    }).length;
    /* `skipBlankLines` + `skipComments` 的粗口径（实测 393 行）：真判据仍是 oxlint 的
     * `max-lines`（400），这条只是不让它再一次贴到 402 那种位置上（ISSUE #6491 的原则：
     * 余量要留够一次话术追加，别等下一个 PR 再撞一次）。 */
    expect(counted).toBeLessThan(398);
    expect(source).toContain("finishAndExit");
    expect(source).toContain("stopDecision");
  });
});

/**
 * 回读格盯着一笔**再也不会动**的回调 build 走满 70m 预算（ISSUE #6506）。
 *
 * 现场（PR #6499 · 回读格 `cnb-9m9-1k9i0sfsk` · 回调 `cnb-kfc-1k9i2k1qh`）：那一笔
 * `Pending` 12 次之后转 `State=Failed`，`updateTime` 96s 里 13 眼一个字都没动，而回读格
 * 每一眼念的都是「排队/启动中」，一直念到预算收工退 `2` —— 而它再等也不会变。
 *
 * 这一格补的是：**签名连续不动就请 GA 侧再送一次**。判据与退码一个都没松（重送失败 /
 * 重送之后仍然不动 ⇒ 照原路 `2`，fail-closed 拦合），所以这一组只判两件事 ——
 * 「该重送时真的重送了」与「不该重送时一次都没发」。
 */
describe("回调 build 连续不动 ⇒ 重送一次（ISSUE #6506）", () => {
  const MERGE_SHA = "035b6919aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const snOf = (n: number) => `cnb-kfc-1k9i2k1q${n}`;
  /** 一条带 `target_url` 的 pending status（回读格看到的就是这一形）。 */
  const row = (n: number) => ({
    context: `${STATUS_PREFIX}/cnb-asc-1(GA 判决回调)`,
    description: "pending",
    state: "pending",
    target_url: `https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/${snOf(n)}#001`,
    updated_at: "2026-12-11T10:58:53Z",
  });
  /**
   * 归属链 + 状态读数的假执行者。
   *
   * `clock` 给那一笔的 `updateTime` / 状态：**每次调用都回同一份**（现场那一形），
   * 于是签名不变、连续不动成立。
   */
  const runner =
    ({ status, updateTime }: { status: string; updateTime: string }) =>
    (_cmd: string, args: Array<string>) => {
      if (args.includes("get-build-logs")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: { data: [{ sha: MERGE_SHA, sn: snOf(0) }], hasMore: false },
          }),
        };
      }
      if (args.includes("get-build-status")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: { pipelinesStatus: { "p-001": { state: status, status, updateTime } } },
          }),
        };
      }
      /* 其余几读（自报身份那一格）回空骨架：本组不判它。 */
      return { error: null, status: 0, stderr: "", stdout: JSON.stringify({ data: {} }) };
    };

  it("同一笔一动不动 ⇒ 重送，且隔满一轮才送第二次（预算到点仍是 2）", async () => {
    const lines: Array<string> = [];
    const sent: Array<unknown> = [];
    let n = 0;
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({ json: () => Promise.resolve({ data: [row(0)] }), ok: true, status: 200 }),
      /* 每一眼推进 1s，预算 40s ⇒ 约 40 眼，够把 `STALL_POLLS`（18）走满一次。 */
      now: () => n++ * 1000,
      run: runner({ status: "Pending", updateTime: "2026-12-11T10:58:53Z" }),
      callbackFetch: (_url: string, init: unknown) => {
        sent.push(init);
        return Promise.resolve({
          json: () => Promise.resolve({ data: { sn: "cnb-rerun-1" } }),
          ok: true,
          status: 200,
        });
      },
      sleep: () => undefined,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    /* 预算 40s × 每秒一眼 ≈ 40 眼：第 18 眼送第一次、第 36 眼送第二次（`MAX_RERUNS` 到顶
     * 之后不再送）—— 「隔满一轮」那道准入条件就在这里被打到过一次，不是每次都立刻重送。 */
    expect(sent).toHaveLength(2);
    /* 送出去的是「再跑一次」，不是任何一档结论（读回侧据此判「还没跑完」继续等）。 */
    /* 请求体是 `startBuildRequest()` 拼的那一份（`body` 里再套一层 JSON）。 */
    expect(JSON.stringify(sent[0])).toContain(String.raw`GA_VERDICT\":\"rerun`);
    expect(JSON.stringify(sent[0])).toContain(MERGE_SHA);
    expect(lines.join("\n")).toContain("连续");
  });

  it("那一笔还在跑（Running）⇒ 一次都不重送（慢不等于坏）", async () => {
    const lines: Array<string> = [];
    let sent = 0;
    let n = 0;
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({ json: () => Promise.resolve({ data: [row(0)] }), ok: true, status: 200 }),
      now: () => n++ * 1000,
      run: runner({ status: "Running", updateTime: "2026-12-11T10:58:53Z" }),
      callbackFetch: () => {
        sent += 1;
        return Promise.resolve({ json: () => Promise.resolve({}), ok: true, status: 200 });
      },
      sleep: () => undefined,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    expect(sent).toBe(0);
    expect(lines.join("\n")).not.toContain("已重送");
  });

  it("`Running` 不在场但签名每眼都在变（还在推进）⇒ 也不重送", async () => {
    let sent = 0;
    let n = 0;
    const code = await main({
      argv: [
        "--pr",
        "6499",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        MERGE_SHA,
        "--poll-ms",
        "1",
      ],
      env: { CNB_TOKEN: "t" },
      fetchImpl: (_url: string, _init: unknown) =>
        Promise.resolve({ json: () => Promise.resolve({ data: [row(0)] }), ok: true, status: 200 }),
      now: () => n++ * 1000,
      /* 逐格状态串每眼都在变（`stage-0` 从 `pending` 走到 `running`）⇒ 它还在推进。 */
      run: (_cmd: string, args: Array<string>) =>
        args.includes("get-build-status")
          ? {
              error: null,
              status: 0,
              stderr: "",
              stdout: JSON.stringify({
                data: {
                  pipelinesStatus: {
                    "p-001": {
                      stages: [{ id: "stage-0", status: n % 2 === 0 ? "pending" : "running" }],
                      status: "pending",
                    },
                  },
                },
              }),
            }
          : {
              error: null,
              status: 0,
              stderr: "",
              stdout: JSON.stringify({
                data: { data: [{ sha: MERGE_SHA, sn: snOf(0) }], hasMore: false },
              }),
            },
      callbackFetch: () => {
        sent += 1;
        return Promise.resolve({ json: () => Promise.resolve({}), ok: true, status: 200 });
      },
      sleep: () => undefined,
      log: () => undefined,
    });
    expect(code).toBe(2);
    expect(sent).toBe(0);
  });
});

/* ── ISSUE #6606：PR 档令牌恒无 `repo-cnb-history:r`（#3491，且 PR 事件上没有开关 #2551）
 * ⇒ 构建**列表**查询（`build get-build-logs` 不带 `--sn`）在这一档一次都不该发出去。
 * 此前每跑最多六次注定 403 的请求（取证翻页 + `readListDenied()` 再探 + 归属环 3 + 归属翻页）
 * 换两行同义日志。这一组钉三件事：① PR 档零列表请求而 `--sn` 定向查照发；② 输出面与
 * 「被 403 挡回来」逐字同形（`denied` 语义不许松，回读格据此仍不许提前收工）；
 * ③ 非 PR 档（本机 / GA）行为一字不改 —— 不许为了少发请求把读得出的能力关掉。 ── */
describe("PR 档不发构建列表查询（ISSUE #6606）", () => {
  const PR_ENV = { CNB_PULL_REQUEST_IID: "6606" };
  const SHA = "7a".repeat(20);
  const buildSn = (i: number) => `cnb-9zz-1k9test${i}`;

  /** 列表查询的形状：带 `--event` 而不带 `--sn`（环 1 / 探针那条是定向查，另一片域）。 */
  const isListCall = (args: Array<string>) => args.includes("--event") && !args.includes("--sn");

  /** 一条「平台答了、但什么都没给」的执行者：既让 `--version` 探得出在场，也让列表读落到空表。 */
  const emptyRunner = (seen: Array<Array<string>>) => (_cmd: string, args: Array<string>) => {
    seen.push(args);
    return { error: null, status: 0, stderr: "", stdout: '{"data":{"data":[]}}' };
  };

  it("readCallbackOwners：PR 档 ⇒ 列表请求零发、`--sn` 照发、仍记 denied 与「问过没答」", () => {
    const seen: Array<Array<string>> = [];
    const deniedOut = new Set<string>();
    const unanswered = new Set<string>();
    const lines: Array<string> = [];
    const owners = readCallbackOwners({
      deniedOut,
      env: PR_ENV,
      log: (line) => lines.push(line),
      mergeSha: SHA,
      run: emptyRunner(seen),
      slug: "moon-read/comfy-app-t3",
      sns: [buildSn(1)],
      unanswered,
    });
    expect(owners.size).toBe(0);
    expect(seen.filter(isListCall)).toEqual([]);
    expect(seen.some((args) => args.includes("--sn"))).toBe(true);
    /* 与 403 那一支同形：这条路「走不通」而不是「问过没答」，回读格据此不许提前收工。 */
    expect(deniedOut.has(DENIED_MARK)).toBe(true);
    expect(unanswered.has(buildSn(1))).toBe(true);
    /* 那条缺口只念**一次**，且措辞是「不发」而不是「读不成」。 */
    expect(lines.filter((line) => line.includes("一次构建列表查询都不发"))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("读不成");
  });

  /* ISSUE #6606 把守卫提到环 3 之前，代价是这条缺席**每轮轮询**都会走到（线上 5m46s 那一跑
   * 念了约 30 遍）。#6609 借本格已有的输出面去重：第一轮把标记置进 `deniedOut`，之后闭嘴。 */
  it("同一 deniedOut 连调两轮（轮询形态）⇒ 那句缺席只念一次，判决面每轮一致", () => {
    const deniedOut = new Set<string>();
    const unanswered = new Set<string>();
    const lines: Array<string> = [];
    const oneRound = () =>
      readCallbackOwners({
        deniedOut,
        env: PR_ENV,
        log: (line) => lines.push(line),
        mergeSha: SHA,
        run: emptyRunner([]),
        slug: "moon-read/comfy-app-t3",
        sns: [buildSn(7)],
        unanswered,
      });
    const first = oneRound();
    const second = oneRound();
    const said = lines.filter((line) => line.includes("一次构建列表查询都不发"));
    expect(said).toHaveLength(1);
    /* 去重只收散文，判决面一个字不许跟着变。 */
    expect(second.size).toBe(first.size);
    expect(deniedOut.has(DENIED_MARK)).toBe(true);
    expect(unanswered.has(buildSn(7))).toBe(true);
  });

  it("非 PR 档（本机 / GA）⇒ 列表查询照发，能力不被关掉", () => {
    const seen: Array<Array<string>> = [];
    readCallbackOwners({
      env: {},
      log: () => undefined,
      mergeSha: SHA,
      run: emptyRunner(seen),
      slug: "moon-read/comfy-app-t3",
      sns: [buildSn(2)],
      unanswered: new Set<string>(),
    });
    expect(seen.filter(isListCall).length).toBeGreaterThan(0);
  });

  it("readDispatchEvidence：PR 档 ⇒ 取证一跳都不发（含那记「是不是 403」的再探）", () => {
    const seen: Array<Array<string>> = [];
    const evidence = readDispatchEvidence({
      env: PR_ENV,
      log: () => undefined,
      pr: 6606,
      run: emptyRunner(seen),
      slug: "moon-read/comfy-app-t3",
    });
    expect(evidence?.state).toBe("unknown");
    expect(seen.filter((args) => args.includes("get-build-logs"))).toEqual([]);
    expect(evidence?.note).toContain("恒无 `repo-cnb-history:r`");
    expect(evidence?.note).toContain("本跑不发构建列表查询");
  });

  it("readDispatchEvidence：非 PR 档 ⇒ 仍发候选查询，且「读不成」那两档读数留着", () => {
    const seen: Array<Array<string>> = [];
    const evidence = readDispatchEvidence({
      env: {},
      log: () => undefined,
      pr: 6606,
      run: emptyRunner(seen),
      slug: "moon-read/comfy-app-t3",
    });
    expect(evidence?.state).toBe("unknown");
    expect(seen.filter((args) => args.includes("get-build-logs")).length).toBeGreaterThan(0);
  });

  it("主流程：PR 档那一跑里列表请求一次都没发，且那条缺口只念一次", async () => {
    const lines: Array<string> = [];
    let tick = 0;
    const code = await main({
      argv: [
        "--budget-ms",
        "1",
        "--pr",
        "6606",
        "--repo",
        "moon-read/comfy-app-t3",
        "--sha",
        SHA,
        "--skip-evidence",
      ],
      env: { CNB_PULL_REQUEST_IID: "6606", CNB_TOKEN: "t" },
      fetchImpl: () =>
        Promise.resolve({
          json: () => Promise.resolve({ data: [] }),
          ok: true,
          status: 200,
        }),
      log: (line: string) => {
        lines.push(line);
      },
      run: (_cmd: string, args: Array<string>) => {
        if (isListCall(args)) {
          throw new Error("PR 档不该发构建列表查询（ISSUE #6606）");
        }
        return { error: null, status: 0, stderr: "", stdout: '{"data":{"data":[]}}' };
      },
      now: () => (tick++ === 0 ? 0 : 60_000),
      sleep: () => undefined,
    });
    /* 退码与判决一个字不改：认不出归属仍是 fail-closed 的 2。 */
    expect(code).toBe(2);
    expect(lines.filter((line) => line.includes("一次构建列表查询都不发"))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("回调构建列表读不成");
  });
});
