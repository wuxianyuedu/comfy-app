// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：pollUntilTerminal · 第 2 段 + 被取消的那一跑。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import type { StallFakeResult } from "../helpers/ship-fixtures";
import { reportVerdict } from "../../scripts/ship/ship-platform.mjs";
import { pollUntilTerminal } from "../../scripts/ship/ship-poll.mjs";

describe("pollUntilTerminal：读数连着若干次一模一样就断流，不烧墙钟" + " · 第 2 段", () => {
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

  it("负控制：pipeline 级读数一字不动、stage 一路推进 ⇒ 不算断流，继续轮到终态", async () => {
    /* 这一条就是本仓那条拓扑的反例钉子：一条 pipeline、三十几个 stage 时 `done-total`
     * 整跑都停在 `0-1`。序列刻意排到 12 眼（> `POLL_STALL_MAX`）—— 只看 pipeline 级计数的
     * 旧版本会在第 10 眼断流落红，而那条流水线其实正推进到 28/33
     * （2026-10-22 实测 `cnb-7d9-1k5h9edct`）。 */
    const f = io({
      statuses: [...Array<string>(11).fill("pending"), "success"],
      progress: Array.from({ length: 12 }, () => "0-1"),
      stageProgress: [
        "1/33",
        "4/33",
        "7/33",
        "9/33",
        "12/33",
        "15/33",
        "18/33",
        "21/33",
        "24/33",
        "26/33",
        "28/33",
        "33/33",
      ],
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(12);
    expect(f.log.join("\n")).not.toContain("读数没变");
  });

  it("负控制（那次改动 那一形）：签名冻住但有一格在飞 ⇒ 不断流，且那句说明每轮只念一次", async () => {
    /* 那次改动 把 stage 计数取进签名之后，「一格跑了很久」仍然会被念成停滞：计数是离散的，
     * 那一格在 `start` 里自己不动签名（现场读数 `…/pending/0-1+11/33` 连满 10 眼，
     * 而几分钟后同一条构建是 28/33）。这一条喂 13 眼完全相同的签名 + 32/33（= 一格在飞），
     * 旧版本会在第 10 眼断流。 */
    const f = io({
      statuses: [...Array<string>(13).fill("pending"), "success"],
      progress: Array.from({ length: 14 }, () => "0-1"),
      stageProgress: Array.from({ length: 14 }, () => "32/33"),
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(14);
    const all = f.log.join("\n");
    expect(all).not.toContain("不再轮询");
    expect(all).toContain("有 1 格在飞");
    // 只念一次：反复复述「还在跑」与复述「没变化」是同一类噪音。
    expect(all.split("格在飞").length - 1).toBe(1);
  });

  it("负控制：所有格都已落定、签名还冻着 ⇒ 第 10 眼照旧断流（那一判不因为加了格数而失效）", async () => {
    const f = io({
      statuses: [...Array<string>(12).fill("pending"), "success"],
      progress: Array.from({ length: 13 }, () => "0-1"),
      stageProgress: Array.from({ length: 13 }, () => "33/33"),
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBe(CODE.CI_PENDING);
    expect(f.polls()).toBe(10);
    expect(f.log.join("\n")).toContain("且此刻没有一格在飞");
  });

  it("负控制：第 4 眼签名变了（pipeline 从 0-1 走到 1-1）⇒ 计数归零，继续轮到终态", async () => {
    const f = io({
      statuses: ["running", "running", "running", "running", "success"],
      progress: ["0-1", "0-1", "0-1", "1-1", "1-1"],
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(5);
    expect(f.log.join("\n")).not.toContain("读数没变");
  });
});

describe("被取消的那一跑：结论是「没有结论」，不是「CI 红」（那次改动 第 2 条）", () => {
  type CancelledFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
  };
  const SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (stdout: string): CancelledFakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  /* 真形状（`cnb-lm1-1k5h1otqt`）：第二格被顶掉、第三格根本没跑，而**构建级**是
     `error` —— 平台把「被取消」写成「红」，这正是这一族要分开的那个混淆。 */
  const CANCELLED = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "cancel",
          stages: [
            { status: "success", name: "工作区出处", id: "stage-0" },
            { status: "cancel", name: "被顶掉的那格", id: "stage-1" },
            { status: "skipped", name: "下面那一格", id: "stage-2" },
          ],
        },
      },
    },
  };

  function io() {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): CancelledFakeResult => {
      if (args[1] === "get-build-logs") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              data: [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }],
            },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(CANCELLED));
      }
      if (args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 7,
              mergeable_state: "mergeable",
              blocked_on: "",
              is_merged: false,
              state: "open",
            },
          }),
        );
      }
      return ok("");
    };
    return { log, run };
  }

  it("轮询那一格：状态是 cancelled，日志点名被顶掉的那一格与下面根本没跑的那几格", async () => {
    const f = io();
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      newSha: SHA,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("cancelled");
    const all = f.log.join("\n");
    expect(all).toContain("被取消");
    expect(all).toContain("被顶掉的那格");
    expect(all).toContain("下面那一格");
  });

  it("判决那一格：退 2（没有结论），并且**不**说「CI 红」", () => {
    const f = io();
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      number: 7,
      buildState: "cancelled",
      buildSn: "b1",
    });
    expect(code).toBe(CODE.NOT_RUN);
    const all = f.log.join("\n");
    expect(all).toContain("被取消");
    expect(all).toContain("不要去查产物");
    expect(all).not.toContain("CI 红");
  });

  it("负控制：真红的那一跑仍然是红、仍然退 1（这一族的行为一个字没改）", () => {
    const f = io();
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      number: 7,
      buildState: "red",
      buildSn: "b1",
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("CI 红");
  });
});

/**
 * 「PR 冲突 ⇒ 平台不跑 CI」的分型与念法（那次改动，活证据 PR 那次改动：解完 8 份冲突 push 后 CI 才起跑）。
 * 判四件：① `classifyPrMergeable` 三态各归各位（缺键 ≠ 冲突 ≠ 可合并，那次改动）；② 出口话术一份，有基线点名、缺则占位。
 * ③ 判决格「没拿到终态」按冲突 / 缺键 / 可合并三种念法，同退码 2；④ 合并格只有正面读到冲突才退 2（没跑起来），否则维持红。
 */
