// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：pollUntilTerminal · 第 1 段。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import type { StallFakeResult } from "../helpers/ship-fixtures";
import { pollUntilTerminal } from "../../scripts/ship/ship-poll.mjs";

const H = "#";

describe("pollUntilTerminal：读数连着若干次一模一样就断流，不烧墙钟" + " · 第 1 段", () => {
  const SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (stdout: string): StallFakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  function io(opts: {
    /** `pulls get-pull` 回读的 blocked_on。 */
    blockedOn?: string;
    /** false = 列表里没有这条 sha（平台还没开跑）。 */
    found?: boolean;
    /** `pulls get-pull` 回读的 mergeable_state；不给则这一问回空（读不到）。 */
    mergeableState?: string;
    /** true = 响应里**根本没有** mergeable_state 这个键（那次改动 缺键夹具）。 */
    omitMergeableState?: boolean;
    /** 每次的 pipeline 计数（"0-1" 这种 `完成-总`），与 statuses 同长。 */
    progress?: Array<string>;
    /** 每次的 stage 计数（"12/33" 这种 `完成/总`）；不给就造不出 stages 字段。 */
    stageProgress?: Array<string>;
    /** 每次 get-build-status 的 data.status；用完后重复最后一个。 */
    statuses?: Array<string>;
  }) {
    const log: Array<string> = [];
    const calls: Array<string> = [];
    let i = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      calls.push(args.join(" "));
      if (args[1] === "get-build-logs") {
        const builds =
          opts.found === false
            ? []
            : [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }];
        return ok(JSON.stringify({ status: 200, data: { data: builds } }));
      }
      if (args[0] === "pulls" && args[1] === "get-pull") {
        const data: Record<string, unknown> = {
          number: 2633,
          blocked_on: opts.blockedOn ?? "",
          is_merged: false,
          state: "open",
        };
        if (!opts.omitMergeableState) {
          data["mergeable_state"] = opts.mergeableState ?? "mergeable";
        }
        return ok(JSON.stringify({ status: 200, data }));
      }
      if (args[1] === "get-build-status") {
        const statuses = opts.statuses ?? ["pending"];
        const progress = opts.progress ?? ["0-1"];
        const st = statuses[Math.min(i, statuses.length - 1)] ?? "pending";
        const [done, total] = (progress[Math.min(i, progress.length - 1)] ?? "0-1").split("-");
        const stage = (opts.stageProgress ?? [])[
          Math.min(i, (opts.stageProgress ?? []).length - 1)
        ];
        i += 1;
        /** 平台那一层的外部形状（本测试只造得出判据看得见的字段）。 */
        const pipelinesStatus: Record<
          string,
          {
            stages?: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }>;
            status: string;
          }
        > = {};
        for (let p = 0; p < Number(total); p += 1) {
          const pipeline: {
            stages?: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }>;
            status: string;
          } = { status: p < Number(done) ? "success" : "running" };
          pipelinesStatus[`p${p}`] = pipeline;
          if (stage !== undefined && stage !== "") {
            /* 只有第一条 pipeline 带 stages（与本仓的真实拓扑一致：一条流水线，
             * 里面几十格）。运行中那一格的 `duration` 是占位 0 —— 平台按格缓冲。 */
            const [sDone, sTotal] = stage.split("/");
            const stages: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }> = [];
            for (let s = 0; s < Number(sTotal); s += 1) {
              stages.push({
                status: s < Number(sDone) ? "success" : "start",
                duration: 0,
                name: `stage-${s}`,
                id: `stage-${s}`,
              });
            }
            pipeline.stages = stages;
          }
        }
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: st, pipelinesStatus },
          }),
        );
      }
      return ok("");
    };
    return {
      log,
      calls,
      run,
      polls: () => i,
      now: () => 0,
      sleep: () => undefined,
    };
  }

  const base = { slug: "org/repo", newSha: SHA };

  it("轮询取数带 --sha 定向枚举（每一眼都是），掉出全量第一页的 build 照样钉住（2026-12-21 单子）", async () => {
    /* 现场：CI 已绿等合并的 PR build 是几分钟前的跑，全量列表第一页（page-size 30）
     * 滑过它 ⇒ 旧取数 `pickBuildForSha` 恒 null ⇒ 连续 10 眼「还没解析到」落
     * CI_PENDING，merge / close-issue 两格一条都执行不到；同一 PR `--status` 却读
     * 得到绿。定向枚举后窗口不存在——平台侧按 sha 过滤，没起跑就是真空列表。 */
    const f = io({ statuses: ["success"], progress: ["1-1"] });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => {
        f.log.push(s);
      },
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    /* 钉住成功：按 sn 读状态，绿到终态（绿收口的 stop 是 null —— 「自然走完」）。 */
    expect(out.buildSn).toBe("b1");
    expect(out.buildState).toBe("green");
    expect(out.stop).toBeNull();
    /* 每一次列表取数都带 --sha 且值就是本跑的 40 位 sha（定向，不是全量翻页）。 */
    const listCalls = f.calls.filter((c) => c.includes("get-build-logs"));
    expect(listCalls.length).toBeGreaterThan(0);
    for (const c of listCalls) {
      expect(c).toContain(`--sha ${SHA}`);
    }
  });

  it("同一读数连续 10 次 ⇒ 断流、记「没有终态结论」（退 4 CI_PENDING，不是红）", async () => {
    const f = io({ statuses: ["pending"], progress: ["0-1"] });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    /* 属「没跑起来家族」而不是 1：签名含 stage 级进度之后，「连着 10 眼一模一样」意味着
     * 一个格都没推进过，那是「拿不到测量」而不是「测出一个红」（那次改动 当初落红，理由在
     * 只看 pipeline 级计数的签名下会把推进中的流水线也念成没动；业主定：改记没跑起来）。
     * 那次改动 码表化把它从泛化的 2 细分到 4（CI 无终态、PR 可合并那一类）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    expect(f.polls()).toBe(10);
    const all = f.log.join("\n");
    expect(all).toContain("连续 10 次读数没变");
    expect(all).toContain("没有终态结论");
    // 断流那句要带着日志页，否则「不再等了」等于把人赶进下一步去猜。
    expect(all).toContain("/-/build/logs/b1");
  });

  it("那次改动：按 sha 查不到 build 且 PR 冲突 ⇒ 念 mergeable_state 并指明「平台不跑 CI」（每轮只念一次）", async () => {
    /* 真因常在冲突：mergeable_state=conflict 的 PR 平台不派生构建，干等只会烧预算。
     * 这一条喂 `found:false`（列表里没有这条 sha）+ PR 冲突。那次改动 只念警告却继续轮；
     * 那次改动 改成当场收口。验四件事：① 读出 `mergeable_state`/`blocked_on`；② 只念一次；
     * ③ 念出口命令；④ **第一眼就停**（断流那句「读数没变」不出现，
     * 「还没解析到 build」只念一次）。 */
    const f = io({
      found: false,
      mergeableState: "conflict",
      blockedOn: "code_conflict",
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
      baseRef: "origin/master",
    });
    expect(out.stop).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain(`PR ${H}2633：mergeable_state=conflict blocked_on=code_conflict`);
    expect(all).toContain("冲突的 PR 平台不派生 CI");
    expect(all).toContain("git fetch origin && git merge origin/master");
    expect(all).toContain("pnpm ship");
    // 只念一次：反复复述「PR 冲突」与复述「没变化」是同一类噪音。
    expect(all.split("mergeable_state=conflict").length - 1).toBe(1);
    /* 当场收口的钉子：继续轮才会出现的两句话都不许出现。 */
    expect(all.split("还没解析到 build").length - 1).toBe(1);
    expect(all).not.toContain("读数没变");
  });

  it("那次改动：mergeable_state 缺键 ⇒ 按「未知」念一句继续轮，既不当冲突也不当可合并", async () => {
    /* 缺键夹具（那次改动 口径）：响应里根本没有这个键 ⇒ 归一为 unknown。轮询不许把它
     * 读成冲突（不误退），也不许读成「可合并 ⇒ 排队」，只念「取不到，不猜」，
     * 然后照原样走到断流才停。 */
    const f = io({ found: false, omitMergeableState: true });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
    });
    /* 缺键按未知不拦，照原样走到断流才停 ⇒ 断流那一格给 4（CI 无终态）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    const all = f.log.join("\n");
    expect(all).toContain("mergeable_state=unknown");
    expect(all).toContain("不猜");
    expect(all).not.toContain("不派生 CI");
    expect(all).toContain("读数没变");
  });

  it("那次改动（负控制）：查不到 build 但 PR 可合并 ⇒ 只念 mergeable_state，不报冲突提示", async () => {
    const f = io({ found: false, mergeableState: "mergeable" });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
    });
    /* 可合并 ⇒ 不是冲突；查不到 build 走断流 ⇒ 4（CI 无终态）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    const all = f.log.join("\n");
    expect(all).toContain(`PR ${H}2633：mergeable_state=mergeable`);
    expect(all).not.toContain("冲突的 PR 平台不派生 CI");
  });
});
