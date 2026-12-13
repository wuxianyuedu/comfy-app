/**
 * `scripts/ci/ci-ga-verdict-fold.mjs` 的判据 —— 「这一眼折成什么」。
 *
 * 这份文件钉的是**三态那一个出处**与它周围三条分档规则，重点在
 * {@link unverifiedStatus}（「认不出归属的那一笔」到底算不算收工）：
 *
 *   · 没跑完 ⇒ 不收工（还有得等，`#3593` / `#5807`）；
 *   · 跑完了且是红 ⇒ 收工，退 2（**不许**把别人的红折成本跑的红）；
 *   · 跑完了且是绿 ⇒ **放行**（fail-closed 拦的是「没结论」，不是「信使的工牌没带」）。
 *
 * 现场依据：`cnb-m8e-1k9ba2upc`（pending 时收工 = 用「我没读权」替 GA 抢答，随后
 * 平台就把 `success` 送回来了）与 `#6478`（归属链连续读不出来时，同一条零信息量的绿
 * 会长出下一次红）。所以这条规则两个方向都要钉住。
 */
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ci/ci-github-mirror-push.mjs";
import {
  GREEN_STATES,
  onlyOthersRun,
  ownersDenied,
  RED_STATES,
  TERMINAL_STATES,
  unverifiedStatus,
  verdictFromStatus,
} from "../scripts/ci/ci-ga-verdict-fold.mjs";

describe("三态只有一个出处：词表与折法同源", () => {
  it("终态集合 = 绿 ∪ 红（新增词只改一处）", () => {
    expect([...TERMINAL_STATES].sort()).toEqual([...GREEN_STATES, ...RED_STATES].sort());
  });

  it("每个词按自己的档折：绿 0 / 红 1 / 其余 2", () => {
    for (const state of GREEN_STATES) {
      expect(verdictFromStatus({ present: true, state })).toBe(CODE.OK);
    }
    for (const state of RED_STATES) {
      expect(verdictFromStatus({ present: true, state })).toBe(CODE.FAIL);
    }
    for (const state of ["pending", "queued", "in_progress", "", "weird"]) {
      expect(verdictFromStatus({ present: true, state })).toBe(CODE.NO_FACT);
    }
  });

  it("本跑一份都没有 ⇒ 没判过（别人那几笔不替本跑作答）", () => {
    expect(verdictFromStatus({ present: false, state: "", others: [{ sha: "deadbeef" }] })).toBe(
      CODE.NO_FACT,
    );
  });
});

describe("unverifiedStatus：认不出归属的那一笔要不要收工", () => {
  it("没跑完 ⇒ 不收工（还有得等）", () => {
    for (const state of ["pending", "queued", "in_progress", ""]) {
      expect(unverifiedStatus({ state, unverified: true })).toBe(false);
    }
  });

  it("跑完了是绿 ⇒ 放行（结论到了，归属读不出来不盖住它）", () => {
    expect(unverifiedStatus({ state: "success", unverified: true })).toBe(false);
  });

  it("跑完了是红 ⇒ 收工，退 2（不拿别人的红拦合）", () => {
    expect(unverifiedStatus({ state: "failure", unverified: true })).toBe(true);
    expect(unverifiedStatus({ state: "error", unverified: true })).toBe(true);
  });

  it("大小写不敏感（平台那枚字段两种形态都出现过）", () => {
    expect(unverifiedStatus({ state: "FAILURE", unverified: true })).toBe(true);
    expect(unverifiedStatus({ state: "Success", unverified: true })).toBe(false);
  });

  it("不是「认不出」那一档 ⇒ 本条一个字都不管", () => {
    expect(unverifiedStatus({ state: "failure", unverified: false })).toBe(false);
    expect(unverifiedStatus({ state: "failure" })).toBe(false);
    /* 认得出归属的红由 `verdictFromStatus` 走 1，不经本条。 */
    expect(unverifiedStatus({ state: "failure", unverified: undefined })).toBe(false);
  });
});

describe("另两条分档：谁的收工与读权挡回来", () => {
  it("onlyOthersRun：认得出 sha 的一笔都不是本跑才为真", () => {
    expect(onlyOthersRun({ present: false, others: [{ sha: "a1" }, { sha: "b2" }] })).toBe(true);
    /* 本跑那一笔在 ⇒ 不是「只有别人」。 */
    expect(onlyOthersRun({ present: true, others: [{ sha: "a1" }] })).toBe(false);
    /* 认不出 sha ⇒ 证据不全，照旧等满预算。 */
    expect(onlyOthersRun({ present: false, others: [{ sha: "" }] })).toBe(false);
    expect(onlyOthersRun({ present: false, others: [] })).toBe(false);
    /* 已经判成「认不出」的那一档不归本条管。 */
    expect(onlyOthersRun({ present: false, unverified: true, others: [{ sha: "a1" }] })).toBe(
      false,
    );
  });

  it("ownersDenied：只认那一枚布尔，读不全不抛", () => {
    expect(ownersDenied({ denied: true })).toBe(true);
    expect(ownersDenied({ denied: false })).toBe(false);
    expect(ownersDenied({})).toBe(false);
  });
});
