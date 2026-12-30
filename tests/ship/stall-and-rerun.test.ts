// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：stallReadout / 停摆读数 / --rerun-ci 意图。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { runRerunCiStage } from "../../scripts/ship/ship-local.mjs";
import { pollUntilTerminal } from "../../scripts/ship/ship-poll.mjs";
import {
  stalledStages,
  stallReadout as stallReadoutLines,
} from "../../scripts/ci/ci-build-readout.mjs";
import {
  DIAGNOSE_STALL_MINUTES,
  runDiagnose,
  stallReadout,
} from "../../scripts/ship/ship-diagnose.mjs";
import { EMPTY_COMMIT_ENV } from "../../scripts/platform/intentional-empty-commit.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

describe("stallReadout：慢、没推进、没派发起来 是三件事（那次改动）", () => {
  const SIG_OLD = "b1/pending/0-1+11/37";
  const SIG_NEW = "b1/pending/0-1+30/37";
  const none = { count: 0, names: [] };
  const one = { count: 1, names: ["受影响用例"] };

  it("第一眼看：只落基数，不评价快慢", () => {
    const text = stallReadout({
      signature: SIG_OLD,
      flying: one,
      elapsedMinutes: 0,
      previous: null,
    }).join("\n");
    expect(text).toContain("第一眼看这一跑");
    expect(text).toContain("已落一份基数");
    expect(text).not.toContain("疑似");
  });

  it("落不了基数（git 目录取不到）就说落不了，不念「已落」", () => {
    const text = stallReadout({
      signature: SIG_OLD,
      flying: none,
      elapsedMinutes: 0,
      previous: null,
      stored: false,
    }).join("\n");
    expect(text).toContain("没有可比基数");
    expect(text).toContain("不念停滞");
    expect(text).not.toContain("已落一份基数");
  });

  it("签名变了 ⇒ 在推进，并把上一眼与这一眼并排给出来", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: one,
      elapsedMinutes: 30,
      previous: { signature: SIG_OLD, atMs: 0 },
    }).join("\n");
    expect(text).toContain("在推进");
    expect(text).toContain(SIG_OLD);
    expect(text).toContain(SIG_NEW);
    expect(text).not.toContain("疑似");
  });

  it("签名没变但有格在飞 ⇒ 还在跑（这一档**不许**念成停滞）", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: one,
      elapsedMinutes: 60,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("还在跑，继续等");
    expect(text).toContain("受影响用例");
    expect(text).not.toContain("疑似");
    expect(text).not.toContain("--rerun-ci");
  });

  it("三件同时成立 ⇒ 念「疑似派发未出勤」，并点名平台不给执行体归属 + 出口 --rerun-ci", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: none,
      elapsedMinutes: DIAGNOSE_STALL_MINUTES,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("疑似**派发未出勤**");
    expect(text).toContain("runner");
    expect(text).toContain("pnpm ship --rerun-ci");
    expect(text).toContain("仍退 2，不改成红");
  });

  it("签名没变、没格在飞、但没到阈值 ⇒ 先不下判断（阈值这一档是判断的一部分）", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: none,
      elapsedMinutes: DIAGNOSE_STALL_MINUTES - 1,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("未到");
    expect(text).toContain(String(DIAGNOSE_STALL_MINUTES));
    expect(text).not.toContain("疑似");
    expect(text).not.toContain("--rerun-ci");
  });
});

/**
 * 停摆读数（那次改动）：一格 `start` 而 `endTime<=startTime`。现场 `cnb-gc2-1k69nm1n6` /
 * `cnb-lpp-1k69nmnu9` 同秒失去心跳，字段自相矛盾（`duration: 5092`、`endTime == startTime`、`status: start`），
 * 平台不出终态、唯一兜底是 8640s 客户端超时，而轮询那一判永不触发（那格就是在飞）—— 故这里钉「念出来本身」。
 */

describe("停摆读数：start 格 + endTime 不大于 startTime（那次改动）", () => {
  const buildJson = (stages: Array<Record<string, unknown>>) => ({
    data: {
      status: "pending",
      pipelinesStatus: {
        "cnb-gc2-1k69nm1n6-001": {
          id: "cnb-gc2-1k69nm1n6-001",
          name: "pr",
          status: "running",
          stages,
        },
      },
    },
  });
  const start = Date.now() - 30 * 60_000;

  it("端到端：轮询第一眼就念「疑似 runner 失联」，并把两条出口点出来", async () => {
    /* 走真轮询（不吃 `stalledStages` 的结果直接念），因为要钉的正是「它接在轮询里」——
     * 只测那个纯函数，接线断了也照样绿。 */
    const log: Array<string> = [];
    let i = 0;
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-logs") {
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 200,
            data: {
              data: [
                {
                  sn: "b1",
                  sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
                  event: "pull_request",
                },
              ],
            },
          }),
          stderr: "",
          error: null,
        };
      }
      if (args[1] === "get-build-status") {
        i += 1;
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 200,
            data: {
              sn: "b1",
              status: i >= 10 ? "success" : "pending",
              pipelinesStatus: {
                "p-001": {
                  id: "p-001",
                  name: "pr",
                  status: "running",
                  stages: [
                    {
                      id: "stage-5",
                      name: "分支守卫",
                      status: "start",
                      startTime: start,
                      endTime: start,
                      duration: 5092,
                    },
                  ],
                },
              },
            },
          }),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const out = await pollUntilTerminal({
      run,
      log: (l) => log.push(l),
      slug: "org/repo",
      newSha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
      now: () => 0,
      sleep: () => undefined,
    });
    const all = log.join("\n");
    expect(all).toContain("疑似 runner 失联");
    expect(all).toContain("分支守卫");
    expect(all).toContain("--rerun-ci");
    expect(all).toContain("8640s");
    // 只念一次：同一句话每 20 秒复述一遍与复述「没变化」同类（那一格在飞，断流掐不掉它）。
    expect(all.split("疑似 runner 失联").length - 1).toBe(1);
    // 它是读数，不改退码：这一跑最后仍是平台自己给的终态。
    expect(out.buildState).toBe("green");
  });

  it("停摆读数不出现在「走完的格」上：结束 > 开始 ⇒ 一个字都不说", () => {
    const text = stallReadoutLines({
      signature: "b1/pending/0-1+0/2",
      sn: "b1",
      stalled: stalledStages(
        buildJson([
          {
            id: "stage-1",
            name: "准备",
            status: "success",
            startTime: start,
            endTime: start + 900,
          },
        ]),
      ),
      minutes: 10,
      slug: "org/repo",
    });
    expect(text).toEqual([]);
  });

  it("负控制：start 格但还没到阈值 ⇒ 不下「停摆」的判断（阈值是这一判的一部分）", () => {
    const text = stallReadoutLines({
      signature: "b1/pending/0-1+0/2",
      sn: "b1",
      stalled: stalledStages(
        buildJson([
          { id: "stage-1", name: "分支守卫", status: "start", startTime: start, endTime: start },
        ]),
      ),
      minutes: 600,
      slug: "org/repo",
    });
    expect(text).toEqual([]);
  });

  it("负控制：`pending` 的格不算停摆（它还没开跑，没有心跳可言）", () => {
    const got = stalledStages(
      buildJson([
        {
          id: "stage-2",
          name: "合并形态复核",
          status: "pending",
          startTime: start,
          endTime: start,
        },
      ]),
    );
    expect(got).toEqual([]);
  });

  it("`--diagnose` 那一支也要念（只读复核的入口不许只字不提）", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return {
          status: 0,
          stdout: JSON.stringify(
            buildJson([
              {
                id: "stage-5",
                name: "分支守卫",
                status: "start",
                startTime: start,
                endTime: start,
              },
            ]),
          ),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = runDiagnose({
      run,
      log: (l) => log.push(l),
      slug: "org/repo",
      cnbOk: true,
      sn: "cnb-gc2-1k69nm1n6",
    });
    const all = log.join("\n");
    expect(all).toContain("疑似 runner 失联");
    // 仍在跑 ⇒ 仍是 2（没拿到测量 ≠ 测量结果是红的）。
    expect(code).toBe(CODE.NOT_RUN);
  });
});

/**
 * `--rerun-ci` 那一格（那次改动）：平台侧没有 PR 重跑入口（`cnb build` 只有 start/stop，`--event` 只认
 * `api_trigger` 前缀），故它是「红了的 PR 再跑一次」唯一的名字；它推空提交，而 D0 有两步读暂存区、把空索引
 * 读成「取不到判决面 ⇒ 退 2」⇒ 钩子拦下提交。这里钉的不是返回值，是那一调带没带上说出来的意图。
 */

describe("--rerun-ci：空提交要说出自己的意图，否则 D0 把它读成「取不到面」", () => {
  type RunCall = {
    args: Array<string>;
    cmd: string;
    opts?: { env?: Record<string, string> } | undefined;
  };

  function rerunIo(env: { branch?: string; commitStatus?: number; dryRun?: boolean }) {
    const seen: Array<RunCall> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>, opts?: { env?: Record<string, string> }) => {
      seen.push({ cmd, args, opts });
      if (args[0] === "commit") {
        return {
          status: env.commitStatus ?? 0,
          stdout: "",
          stderr:
            env.commitStatus !== undefined && env.commitStatus !== 0
              ? "no changes added to commit"
              : "",
          error: null,
        };
      }
      if (args[0] === "rev-parse") {
        return { status: 0, stdout: "abc123\n", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = runRerunCiStage({
      up: { remote: "cnb" },
      branch: env.branch ?? "feat/x",
      root: "G:/nowhere",
      log: (s: string) => log.push(s),
      run,
      relay: () => undefined,
      opt: { dryRun: env.dryRun ?? false },
    });
    return { code, log: log.join("\n"), seen };
  }

  it("提交那一调带上刻意空提交的旗标（不带 = 这条路还是死的）", () => {
    const { code, seen, log } = rerunIo({});
    const commit = seen.find((c) => c.args[0] === "commit");
    expect(commit, "没有伸手去 commit").toBeTruthy();
    expect(commit!.args).toContain("--allow-empty");
    expect(commit!.opts?.env?.[EMPTY_COMMIT_ENV], "旗标没带上，D0 仍会退 2").toBe("1");
    expect(code).toBe(0);
    // 成功时钩子只留一行「入选档位全部通过」⇒ 这枚旗标由发起方在回执里说出口（读者在那一屏）。
    expect(log).toContain(EMPTY_COMMIT_ENV);
    // push 那一跳不带旗标：它是 git 动作，不是门禁的输入。
    const push = seen.find((c) => c.args[0] === "push");
    expect(push?.opts?.env?.[EMPTY_COMMIT_ENV]).toBeUndefined();
  });

  it("dry-run 一个字都不执行，但把「将带哪个旗标」念出来", () => {
    const { code, log, seen } = rerunIo({ dryRun: true });
    expect(seen).toHaveLength(0);
    expect(code).toBe(0);
    expect(log).toContain(`--allow-empty`);
    expect(log).toContain(EMPTY_COMMIT_ENV);
  });

  it("在 master 上不做这件事（那一跳要的是有 PR 的分支）", () => {
    const { code, log, seen } = rerunIo({ branch: "master" });
    expect(seen).toHaveLength(0);
    expect(code).toBe(2);
    expect(log).toContain("换到 PR 分支");
  });
});

/**
 * `--rerun-ci` 的只读前置读数（那次改动）：动手前按当前 head 的 sha 归属最近一条
 * build、念终态 —— 在跑的（再推是重复派生）、红的（带红在哪些格 + 节点形提醒）、被取消的
 * （重跑正是对的）。它是**读数不是闸**：所有情形下空提交照推、退码不变；读数取不到
 * （cnb 不在 / 列表取不到 / 归属不到）念一句照实，不冒充结论。
 */
