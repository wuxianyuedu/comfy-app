/**
 * `scripts/ci/ci-ga-verdict-evidence.mjs` 的判据 —— 「本跑到底派发了没有」的取证链上
 * **那两枚纯解析**。
 *
 * 为什么钉它们：这一族的结论是「上游派发失败 ⇒ 早点收工，别把 70m 预算花在等一个不会
 * 来的结论上」。而收工的前提是**认得出这一跑自己**——认错了要么提前判红、要么白等：
 *
 *   · `prNumberFromEventUrl` 是「这条记录属于哪张 PR」的唯一解析，`pulls` / `pull` 两种
 *     形态平台都给过；
 *   · `mirrorCandidateSns` 决定「哪几跑值得去读那一格」：同一条事件下有两套流水线，
 *     只按 PR 号筛、按新→旧保序，不猜某一跑。
 *
 * 带 I/O 的两枚（`readDispatchEvidence` / `renderDispatchEvidence`）由
 * `tests/ci-ga-verdict-readout.test.ts` 的「开跑前取证」那一组端到端覆盖，这里只补它们的
 * 入口守卫（不取证 / 号不合法 ⇒ `null`）。
 */
import { describe, expect, it } from "vitest";

import {
  mirrorCandidateSns,
  prNumberFromEventUrl,
  readDispatchEvidence,
} from "../scripts/ci/ci-ga-verdict-evidence.mjs";

describe("prNumberFromEventUrl：两种链接形态都认", () => {
  it("`/pulls/N` 与旧形态 `/pull/N` 都认", () => {
    expect(prNumberFromEventUrl("https://cnb.cool/moon-read/comfy-app-t3/-/pulls/5803")).toBe(5803);
    expect(prNumberFromEventUrl("https://cnb.cool/moon-read/comfy-app-t3/-/pull/5803")).toBe(5803);
    expect(prNumberFromEventUrl("https://x/-/pulls/6620?tab=commits")).toBe(6620);
  });

  it("认不出就是 null，不猜（空 / 非数字 / 0 / 形状不对）", () => {
    expect(prNumberFromEventUrl("")).toBeNull();
    expect(prNumberFromEventUrl(null)).toBeNull();
    expect(prNumberFromEventUrl(undefined)).toBeNull();
    expect(prNumberFromEventUrl("https://x/-/pulls/abc")).toBeNull();
    expect(prNumberFromEventUrl("https://x/-/pulls/0")).toBeNull();
    expect(prNumberFromEventUrl("https://x/-/commit/5803")).toBeNull();
  });
});

describe("mirrorCandidateSns：同一条事件下只留本 PR 那几跑", () => {
  const rec = (sn: string, pr: number | string) => ({
    eventUrl: `https://cnb.cool/moon-read/comfy-app-t3/-/pulls/${String(pr)}`,
    sn,
  });

  it("按 PR 号筛、按列表顺序（新→旧）保序，空 sn 丢掉", () => {
    expect(
      mirrorCandidateSns(
        [rec("sn-new", 6620), rec("", 6620), rec("sn-other", 6619), rec("sn-old", 6620)],
        6620,
      ),
    ).toEqual(["sn-new", "sn-old"]);
  });

  it("一条都不匹配 / 空列表 ⇒ 空数组（不抛）", () => {
    expect(mirrorCandidateSns([rec("sn-other", 6619)], 6620)).toEqual([]);
    expect(mirrorCandidateSns([], 6620)).toEqual([]);
  });

  it("eventUrl 认不出 PR 号的记录不入候选（认不出 ≠ 是本跑的）", () => {
    expect(mirrorCandidateSns([{ eventUrl: "https://x/-/commit/abc", sn: "sn-x" }], 6620)).toEqual(
      [],
    );
  });
});

describe("readDispatchEvidence：入口守卫不收的两种输入", () => {
  it("显式不给执行者（run === null）⇒ 不取证，回 null", () => {
    expect(readDispatchEvidence({ pr: 6620, run: null, slug: "moon-read/x" })).toBeNull();
  });

  it("PR 号不合法（0 / 非整数 / 负数）⇒ 回 null", () => {
    const run = () => ({ error: null, status: 0, stderr: "", stdout: "{}" });
    expect(readDispatchEvidence({ pr: 0, run, slug: "moon-read/x" })).toBeNull();
    expect(readDispatchEvidence({ pr: -1, run, slug: "moon-read/x" })).toBeNull();
    expect(readDispatchEvidence({ pr: Number.NaN, run, slug: "moon-read/x" })).toBeNull();
  });
});
