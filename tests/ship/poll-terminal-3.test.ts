// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：pollUntilTerminal · 第 3 段 + 冲突三态分型。
import { describe, expect, it } from "vitest";
import { buildSignature } from "../../scripts/ship/ship-build.mjs";
import type { FakeResult, StallFakeResult } from "../helpers/ship-fixtures";
import { CODE, classifyPrMergeable, conflictAdviceLines } from "../../scripts/ship/ship-core.mjs";
import { mergeAndVerify, reportVerdict } from "../../scripts/ship/ship-platform.mjs";
import { pollUntilTerminal } from "../../scripts/ship/ship-poll.mjs";

const H = "#";

describe("pollUntilTerminal：读数连着若干次一模一样就断流，不烧墙钟" + " · 第 3 段", () => {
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

  it("「按 sha 还没解析到 build」刷 20 次那一形：第 10 次就断，不再烧满预算", async () => {
    const f = io({ found: false });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBe(CODE.CI_PENDING);
    const repeated = f.log.filter((s) => s.includes("还没解析到 build"));
    expect(repeated).toHaveLength(10);
    expect(f.log.join("\n")).toContain("(未解析到 build)");
  });

  it("那次改动：钉住 sn 之后不再拉列表 —— 第二眼起 get-build-logs 调用为 0", async () => {
    /* 签名序列论证：签名只看 (statusJson, sn)，列表从来不是输入；sha 已钉死（那次改动）、
     * sn 是平台分配的 ⇒ 钉住后再拉列表只是重复确认同一件事。这里第一眼钉住 b1，
     * 之后列表**即便一直在变**也不该再被问 —— 读数只许来自钉住的那一条。 */
    const log: Array<string> = [];
    const statusCalls: Array<string> = [];
    let logsCalls = 0;
    let statusReads = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      if (args[1] === "get-build-logs") {
        logsCalls += 1;
        const builds =
          logsCalls === 1
            ? [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }]
            : [{ sn: "b2", sha: "0".repeat(40), event: "pull_request", createTime: "t2" }];
        return ok(JSON.stringify({ status: 200, data: { data: builds } }));
      }
      if (args[1] === "get-build-status") {
        statusCalls.push(args.join(" "));
        statusReads += 1;
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: statusReads === 1 ? "running" : "success" },
          }),
        );
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      ...base,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(out.buildSn).toBe("b1");
    expect(logsCalls, "钉住之后还在拉列表").toBe(1);
    expect(log.join("\n")).not.toContain("还没解析到 build");
    // 第二眼起读的都是钉住的那一条，不是列表里新来的 b2。
    expect(statusCalls.every((c) => c.includes("--sn b1"))).toBe(true);
  });

  it("那次改动：钉住之后列表的瞬时失败不再有话语权（不再把整跑掐成 NOT_RUN）", async () => {
    /* 改前：钉住之后每一轮仍先拉列表，列表一抖（取不到）整跑退 2 —— 那一拉本来
     * 就是冗余的。这条把列表做成**第一次之后必炸**的饵：只要钉住后还去问它，
     * 这条就红。 */
    const log: Array<string> = [];
    let logsCalls = 0;
    let statusReads = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      if (args[1] === "get-build-logs") {
        logsCalls += 1;
        if (logsCalls > 1) {
          return { status: 1, stdout: "boom", stderr: "boom", error: "boom" };
        }
        return ok(
          JSON.stringify({
            status: 200,
            data: { data: [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }] },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        statusReads += 1;
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: statusReads === 1 ? "running" : "success" },
          }),
        );
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      ...base,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(logsCalls).toBe(1);
  });

  it("buildSignature：四件原值进签名，缺 data / 缺 sn / 缺 stages 都各有稳定形状", () => {
    expect(
      buildSignature(
        {
          data: {
            status: "running",
            pipelinesStatus: {
              p0: { status: "success" },
              p1: {
                status: "running",
                stages: [{ status: "success" }, { status: "start" }, { status: "pending" }],
              },
            },
          },
        },
        "b1",
      ),
    ).toBe("b1/running/1-2+1/3");
    /* stage 级那两件必须真的进签名 —— 本仓一条 pipeline 的拓扑下，它是唯一会动的量。
     * 两段的差别只在「多一格从 pending 走到 start」：运行中的那一格在平台词汇里就叫 `start`，
     * 把它数成已完成的话，这一对签名会相等，断流照旧掐掉正在推进的流水线。 */
    expect(
      buildSignature(
        {
          data: {
            status: "pending",
            pipelinesStatus: {
              p0: { status: "running", stages: [{ status: "success" }] },
            },
          },
        },
        "b1",
      ),
    ).not.toBe(
      buildSignature(
        {
          data: {
            status: "pending",
            pipelinesStatus: {
              p0: {
                status: "running",
                stages: [{ status: "success" }, { status: "start" }],
              },
            },
          },
        },
        "b1",
      ),
    );
    /* 外部形状不完整（没有 stages 字段）时按 0 计，不替平台补一个「大概在进行」的形状。 */
    expect(
      buildSignature(
        {
          data: {
            status: "running",
            pipelinesStatus: { p0: { status: "running" } },
          },
        },
        "b1",
      ),
    ).toBe("b1/running/0-1+0/0");
    expect(buildSignature(null, "")).toContain("(未解析到 build)");
    expect(buildSignature({}, "b2")).toContain("(取不到 data)");
  });
});

describe("那次改动：冲突三态分型与判决 / 合并两格的念法", () => {
  const ok = (stdout: string): FakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });
  /** 只会答 `pulls get-pull` 的量具（判决 / 合并两格的冲突分型只需要这一问）。 */
  const pullIo = (pull: unknown) => {
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (cmd === "cnb" && args[1] === "get-pull") {
        return ok(JSON.stringify({ status: 200, data: pull }));
      }
      return ok("");
    };
    return { run, log };
  };
  const CONFLICT_PULL = {
    number: 7,
    mergeable_state: "conflict",
    blocked_on: "code_conflict",
    is_merged: false,
    state: "open",
  };
  const MERGEABLE_PULL = {
    number: 7,
    mergeable_state: "mergeable",
    blocked_on: "",
    is_merged: false,
    state: "open",
  };

  it("classifyPrMergeable：conflict / mergeable / 缺键三态各归各位", () => {
    expect(classifyPrMergeable({ mergeableState: "conflict", blockedOn: "" })).toBe("conflict");
    /* mergeable_state 还在算，但 blocked_on 已经点名冲突 ⇒ 仍是冲突（两个键任一命中）。 */
    expect(classifyPrMergeable({ mergeableState: "unknown", blockedOn: "code_conflict" })).toBe(
      "conflict",
    );
    expect(classifyPrMergeable({ mergeableState: "mergeable", blockedOn: "" })).toBe("mergeable");
    /* 缺键（readPullVerdict 归一为 "unknown"）/ 回读没跑起来 ⇒ unknown，不猜。 */
    expect(classifyPrMergeable({ mergeableState: "unknown", blockedOn: "" })).toBe("unknown");
    expect(classifyPrMergeable(null)).toBe("unknown");
  });

  it("conflictAdviceLines：基线在就点名基线；缺基线给占位，不猜远端名", () => {
    const withBase = conflictAdviceLines({ number: 3075, baseRef: "origin/master" }).join("\n");
    expect(withBase).toContain("git fetch origin && git merge origin/master");
    expect(withBase).toContain(`PR ${H}3075`);
    expect(withBase).toContain("pnpm ship");
    const noBase = conflictAdviceLines({ number: 3075, baseRef: null }).join("\n");
    expect(noBase).toContain("<远端>/<主干>");
    expect(noBase).not.toContain("git merge origin/master");
  });

  it("判决格：没拿到终态 + PR 冲突 ⇒ 退 3，报冲突与出口，不念「排队」", () => {
    const f = pullIo(CONFLICT_PULL);
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
      baseRef: "origin/master",
    });
    expect(code).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain("与 base 冲突");
    expect(all).toContain("不是「还在排队」");
    expect(all).toContain("git fetch origin && git merge origin/master");
    expect(all).not.toContain("可能仍在排队");
  });

  it("判决格：没拿到终态 + mergeable_state 缺键 ⇒ 退 5 并照实念「取不到」，不猜排队", () => {
    const f = pullIo({ number: 7, is_merged: false, state: "open" });
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
    });
    expect(code).toBe(CODE.READOUT_MISSING);
    const all = f.log.join("\n");
    expect(all).toContain("取不到");
    expect(all).not.toContain("可能仍在排队");
    expect(all).not.toContain("与 base 冲突");
  });

  it("判决格：没拿到终态 + 可合并 ⇒ 退 4 且明说「可能仍在排队」", () => {
    const f = pullIo(MERGEABLE_PULL);
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
    });
    expect(code).toBe(CODE.CI_PENDING);
    expect(f.log.join("\n")).toContain("可能仍在排队");
  });

  it("合并格：CI 未绿 + PR 冲突 ⇒ 退 3（没跑起来 ≠ 失败），不是误导性的红", () => {
    const f = pullIo(CONFLICT_PULL);
    const code = mergeAndVerify({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      frags: [],
      baseRef: "origin/master",
      up: { remote: "origin", base: "origin/master", source: "origin" },
      merge: true,
      buildState: "unknown",
    });
    expect(code).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain("与 base 冲突");
    expect(all).not.toContain("CI 不是绿的");
  });

  it("合并格（负控制）：CI 红 + 可合并 ⇒ 维持退 1，并明说「CI 是红的」", () => {
    const f = pullIo(MERGEABLE_PULL);
    const code = mergeAndVerify({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      frags: [],
      baseRef: "origin/master",
      up: { remote: "origin", base: "origin/master", source: "origin" },
      merge: true,
      buildState: "red",
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("CI 是红的");
  });
});

/**
 * 那次改动：合并验真读的「主干顶端」必须来自合并回执的 sha，不是刷新前的
 * `origin/master`。squash 合并回执与 git 服务端 ref 传播之间有窗口：窗口内本地那条
 * 远端跟踪引用仍指向上一笔，拿它查本轮净新增的碎片必然得 false ⇒ 把「合上了」
 * 读成红。这组用例把「按哪一笔查」「查不到时算不算红」两件事分别钉住。
 */
