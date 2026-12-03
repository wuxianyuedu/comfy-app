/**
 * `scripts/ci/ci-ga-verdict-readout.mjs` 的判据（ISSUE #3378 转正）。
 *
 * 钉住四件最容易静默失效的事：
 *   ① 只认 `cnb/api_trigger_ga_verdict/*` 这一条 context 的终态，多条并存取
 *      `updated_at` 最新那条（后写覆盖前写），不按数组顺序猜；
 *   ② success ⇒ 绿、failure/error ⇒ 红、pending / 缺席 / 未知词 ⇒ 没判过（fail-closed）；
 *   ③ 三种信封形状都能收，收不到是空读数而不是抛；
 *   ④ 前提不全 / 平台没回 / 到预算仍非终态 ⇒ 2，绝不静默成绿；
 *   ⑤ 明确判红时补「错误日志怎么取」的只读指针（绿 / 没判过 / --json 都不给）。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_BUDGET_MS,
  errorLogsHint,
  main,
  readCallbackStatus,
  STATUS_PREFIX,
  verdictFromStatus,
} from "../scripts/ci/ci-ga-verdict-readout.mjs";
import { relayCommentBody } from "../scripts/ci/ci-ga-logs-relay.mjs";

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

describe("主流程：站内短轮询，前提不全不静默", () => {
  const collect = (into: string[]) => (line: string) => {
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

  it("dry-run 不发起请求，也不冒充绿", async () => {
    const lines: string[] = [];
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
    const lines: string[] = [];
    const code = await main({
      argv: [...baseArgv, ...shortBudget, "--poll-ms", "1"],
      env: baseEnv,
      fetchImpl: fakeFetch({ data: [{ context: CTX, state: "pending" }] }),
      now: freshExpiredNow(),
      sleep: () => undefined,
      log: collect(lines),
    });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("还没判完");
    /* 「没判过」要念出已等墙钟与预算（#3593）：别让「GA 还在预算里跑」与
     * 「GA 压根没起跑」共用一句无声的 state=pending。 */
    expect(lines.join("\n")).toContain("已等");
  });

  it("status 缺席到预算 ⇒ 2，且把「没送回」念出来", async () => {
    const lines: string[] = [];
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
    const lines: string[] = [];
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

  it("--json 给机器可读的一行结论", async () => {
    const lines: string[] = [];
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

describe("回读预算：30 分钟上限（ISSUE #5807，原 #3593 的「对齐最坏路径」换成量程窗）", () => {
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
        if (m?.groups?.minutes) return Number(m.groups.minutes);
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

  /* 这条判据在 #5807 换了口径（派发者原话「pr 的 ga 回调时长上限改为 30 分钟」）：
   * 预算**不再**要求盖住 GA 自己的最坏路径（`heavy-gates` 60m + 回调 5m）——
   * 产品要的是「PR 在 30m 上出结论」，于是超时那一档由回读格先判「没判过」
   * （fail-closed 红，红的是「没等到」不是「GA 判了红」），这是刻意的取舍。
   *
   * 换成**两头都钉的量程窗**，免得下次有人把它悄悄改回去（或改成 5m 那种
   * 一到就红的形态）：
   *   · 下限 = 一轮 GA 真的判据时长（半条 30m 上限，即 15m）——连正常长度的
   *     GA 判据都等不到，这一格就等于没干活；
   *   · 上限 = 1h —— 上限本身是产品口径（30m），这里只钉住「别再长回小时级」。
   * 外加一条显式的产品口径断言：就是 30m，改它要连 ISSUE #5807 一起改。 */
  it("DEFAULT_BUDGET_MS 就是 30m —— 产品口径（ISSUE #5807）", () => {
    expect(DEFAULT_BUDGET_MS).toBe(30 * 60_000);
  });

  it("预算落在量程窗内：等得到一轮真判据，又不再长回小时级", () => {
    expect(DEFAULT_BUDGET_MS).toBeGreaterThanOrEqual(15 * 60_000);
    expect(DEFAULT_BUDGET_MS).toBeLessThanOrEqual(60 * 60_000);
  });
});

describe("判红时补「错误日志怎么取」的指针（只读，不改退码）", () => {
  const collect = (into: string[]) => (line: string) => {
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
    const lines: string[] = [];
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
    const greenLines: string[] = [];
    expect(
      await main({
        argv: baseArgv,
        env: baseEnv,
        fetchImpl: fakeFetch({ data: [{ context: CTX, state: "success" }] }),
        log: collect(greenLines),
      }),
    ).toBe(0);
    expect(greenLines.join("\n")).not.toContain("错误日志怎么取");
    const pendingLines: string[] = [];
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
    const lines: string[] = [];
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
    const lines: string[] = [];
    expect(await main({ argv: [], env: {}, log: collect(lines) })).toBe(2);
    expect(lines.join("\n")).not.toContain("错误日志怎么取");
  });
});
