/**
 * 「同一笔回调 build 连续几眼一动不动 ⇒ 请 GA 侧再送一次」的判据（ISSUE #6506）。
 *
 * 钉住三件最容易静默失效的事：
 *   ① 签名只认平台的原始字段（`sn` / 状态 / `updateTime`），四枚全空时**回空串**
 *      —— 「没读到」不许被当成「没在动」（那会把这一枚变成自己重跑自己的放大器）；
 *   ② `Running` 那一枚在场一律不重跑，而且计数归零（慢不等于坏）；
 *   ③ 重送的次数上限在，重送**不改判决**（拿不到结论仍是 `2`）。
 *
 * 现场（PR #6499 · 回读格 `cnb-9m9-1k9i0sfsk` · 回调 `cnb-kfc-1k9i2k1qh`）：那一笔
 * `Pending` 12 次之后转 `State=Failed`，`updateTime` 96s 里 13 眼一个字都没变，而回读格
 * 每一眼念的都是「排队/启动中」，一直到 70m 预算收工退 `2`。
 */
import { describe, expect, it } from "vitest";

import {
  handleStall,
  MAX_RERUNS,
  nextStall,
  rerunContextOf,
  rerunDecision,
  rerunLine,
  shouldRerun,
  STALL_POLLS,
  stallSignatureOf,
} from "../scripts/ci/ci-ga-verdict-rerun.mjs";
import { callbackBuildClockOf } from "../scripts/ci/ci-ga-verdict-owner.mjs";

describe("stallSignatureOf：只认平台给的原始字段", () => {
  it("四枚原值拼成签名（状态 / 更新时间都在里头）", () => {
    expect(
      stallSignatureOf({
        sn: "cnb-kfc-1k9i2k1qh",
        state: "error",
        stateCn: "Failed",
        updateTime: "2026-12-11T10:58:53Z",
      }),
    ).toContain("2026-12-11T10:58:53Z");
  });

  it("四枚全空 ⇒ 空串（「没读到」不是「没在动」）", () => {
    expect(stallSignatureOf({})).toBe("");
    expect(stallSignatureOf({ sn: "  ", stateCn: "" })).toBe("");
  });

  it("任一字段变了，签名就变（包括 updateTime 单独往前走）", () => {
    const base = { sn: "cnb-1", stateCn: "Pending", updateTime: "t1" };
    expect(stallSignatureOf(base)).not.toBe(stallSignatureOf({ ...base, updateTime: "t2" }));
    expect(stallSignatureOf(base)).not.toBe(stallSignatureOf({ ...base, stateCn: "Running" }));
  });
});

describe("nextStall / shouldRerun：计数与重送", () => {
  it("签名不变才累加；变了 / 没读数 / 在跑都归零", () => {
    expect(nextStall({ previous: "a", running: false, signature: "a", stall: 3 })).toBe(4);
    expect(nextStall({ previous: "a", running: false, signature: "b", stall: 3 })).toBe(0);
    expect(nextStall({ previous: "a", running: false, signature: "", stall: 3 })).toBe(0);
    expect(nextStall({ previous: "a", running: true, signature: "a", stall: 3 })).toBe(0);
  });

  it("连续不动到阈值才重送一次", () => {
    expect(shouldRerun({ reruns: 0, running: false, stall: STALL_POLLS - 1 })).toBe(false);
    expect(shouldRerun({ reruns: 0, running: false, stall: STALL_POLLS })).toBe(true);
  });

  it("在跑一律不重送（慢不等于坏）", () => {
    expect(shouldRerun({ reruns: 0, running: true, stall: STALL_POLLS * 10 })).toBe(false);
  });

  it("重送次数上限在：到顶就不再重送（别变成每 10s 起一个 build）", () => {
    expect(shouldRerun({ reruns: MAX_RERUNS, running: false, stall: STALL_POLLS })).toBe(false);
  });
});

describe("rerunContextOf / rerunLine：送的是「再跑一次」，不是判决", () => {
  it("送出去的 verdict 是 rerun（不是任何一档结论）", () => {
    const ctx = rerunContextOf({ pr: " 6499 ", sha: " 035b6919 " });
    expect(ctx.verdict).toBe("rerun");
    expect(ctx.pr).toBe("6499");
    expect(ctx.sha).toBe("035b6919");
  });

  it("重送成功 / 失败念得出区别，且都不改判决", () => {
    expect(rerunLine({ rerunSn: "cnb-new", reruns: 1, sn: "cnb-old", stall: 20 })).toContain(
      "已重送一次",
    );
    const failed = rerunLine({ rerunSn: "", reruns: 1, sn: "cnb-old", stall: 20 });
    expect(failed).toContain("重送没成功");
    expect(failed).toContain("仍是 2");
  });
});

describe("callbackBuildClockOf：那一笔自己的状态与进度", () => {
  const runner = (payload: unknown) => () => ({
    error: null,
    status: 0,
    stderr: "",
    stdout: JSON.stringify(payload),
  });
  /* 应答形状照平台**真的**那份（#6506 现场复核）：`pipelinesStatus[]` 里没有
   * `updateTime`，逐格 `stages[]` 才是「走到哪一步」的证据。 */
  const build = (status: string, stages: Array<{ id: string; status: string }>) => ({
    data: { pipelinesStatus: { "p-001": { stages, status } } },
  });

  it("读得到 ⇒ 流水线级状态 + 逐格状态串；Running 算「在跑」", () => {
    const clock = callbackBuildClockOf(
      runner(build("running", [{ id: "stage-0", status: "running" }])),
      "moon-read/x",
      "cnb-1",
    );
    expect(clock.running).toBe(true);
    expect(clock.stateCn).toBe("running");
    expect(clock.stageCn).toBe("stage-0=running");
  });

  it("终态那一形（现场）⇒ 不算在跑，而逐格串把「哪一格挂了」念出来", () => {
    const clock = callbackBuildClockOf(
      runner(
        build("error", [
          { id: "prepare", status: "success" },
          { id: "stage-0", status: "error" },
        ]),
      ),
      "moon-read/x",
      "cnb-1",
    );
    expect(clock.running).toBe(false);
    expect(clock.stageCn).toBe("prepare=success stage-0=error");
  });

  it("`updateTime` 恒空 —— 那一枚在应答里根本不存在", () => {
    const clock = callbackBuildClockOf(
      runner(build("error", [{ id: "stage-0", status: "error" }])),
      "moon-read/x",
      "cnb-1",
    );
    expect(clock.updateTime).toBe("");
    /* 但签名照样成立（它由状态与逐格串撑起来）。 */
    expect(stallSignatureOf({ sn: "cnb-1", state: "error", ...clock })).not.toBe("");
  });

  it("读不到（403 / 执行者缺席）⇒ 四枚空串，调用方据此不计数", () => {
    const denied = callbackBuildClockOf(
      () => ({ error: null, status: 1, stderr: "403 Forbidden", stdout: "" }),
      "moon-read/x",
      "cnb-1",
    );
    expect(denied).toEqual({ running: false, stageCn: "", stateCn: "", updateTime: "" });
    expect(callbackBuildClockOf(null, "moon-read/x", "cnb-1").running).toBe(false);
    expect(stallSignatureOf(denied)).toBe("");
  });
});

describe("rerunDecision：计数 / 准入 / 该不该，先后就是判据", () => {
  it("签名不变就一直累加，但「隔满一轮」那道闸不许它每眼都重送", () => {
    /* 第 18 眼：累计够了、间隔也够了 ⇒ 送。 */
    let d = rerunDecision({
      previous: "a",
      reruns: 0,
      running: false,
      signature: "a",
      sinceRerun: STALL_POLLS,
      stall: STALL_POLLS - 1,
    });
    expect(d).toEqual({ rerun: true, sinceRerun: STALL_POLLS + 1, stall: STALL_POLLS });
    /* 刚送完（`sinceRerun` 被调用方归零）⇒ 下一个**眼**不许再送（旧写法就在这一支上
     * 每 18 眼送一次，而 `sn` 还没换 —— 现场那一轮每秒都命中）。 */
    d = rerunDecision({
      previous: "a",
      reruns: 1,
      running: false,
      signature: "a",
      sinceRerun: 0,
      stall: STALL_POLLS,
    });
    expect(d.rerun).toBe(false);
    /* 再隔满一轮才允许第二次。 */
    d = rerunDecision({
      previous: "a",
      reruns: 1,
      running: false,
      signature: "a",
      sinceRerun: STALL_POLLS - 1,
      stall: STALL_POLLS * 2,
    });
    expect(d.rerun).toBe(true);
  });

  it("签名变了 ⇒ 累计归零、这一眼不送（这一笔还在动）", () => {
    const d = rerunDecision({
      previous: "a",
      reruns: 0,
      running: false,
      signature: "b",
      sinceRerun: STALL_POLLS,
      stall: STALL_POLLS * 3,
    });
    expect(d).toMatchObject({ rerun: false, stall: 0 });
  });
});

describe("handleStall：只把这几枚读数接回去，一次也不改判决", () => {
  const clock = (running: boolean) => () => ({
    running,
    stateCn: running ? "Running" : "Failed",
    updateTime: "2026-12-11T10:58:53Z",
  });
  const makeIo = (over: Record<string, unknown> = {}) => ({
    clockOf: clock(false),
    /* 上一眼那份签名与这一眼**逐字相同**（同一笔、同一状态、同一个 `updateTime`）——
     * 现场那一形：连续 18 眼一个字没变。签名变了就是新一轮，不该累计。 */
    counted: {
      reruns: 0,
      signature: "cnb-old|pending|Failed|2026-12-11T10:58:53Z",
      sinceRerun: STALL_POLLS,
      stall: STALL_POLLS - 1,
    },
    log: () => undefined,
    pr: "6499",
    send: () => Promise.resolve("cnb-rerun-1"),
    sha: "035b6919aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    silence: false,
    sn: "cnb-old",
    state: "pending",
    ...over,
  });

  it("该送时送一次、并记下送成功的那枚 sn", async () => {
    const lines: Array<string> = [];
    const sent: Array<unknown> = [];
    const next = await handleStall(
      makeIo({
        log: (line: string) => lines.push(line),
        send: (ctx: unknown) => {
          sent.push(ctx);
          return Promise.resolve("cnb-rerun-1");
        },
      }),
    );
    expect(sent).toHaveLength(1);
    expect(next).toMatchObject({ reruns: 1, sinceRerun: 0 });
    expect(lines.join("\n")).toContain("已重送一次");
  });

  it("在跑 ⇒ 一次也不伸手", async () => {
    let sent = 0;
    await handleStall(
      makeIo({
        clockOf: clock(true),
        send: () => {
          sent += 1;
          return Promise.resolve("");
        },
      }),
    );
    expect(sent).toBe(0);
  });

  it("没构建号 ⇒ 签名回空串、累计归零（「没读到」不是「没在动」）", async () => {
    const next = await handleStall(makeIo({ sn: "" }));
    expect(next).toMatchObject({ signature: "", stall: 0 });
  });

  it("送不成也照旧：读数记下「重送没成功」，不改任何结论", async () => {
    const lines: Array<string> = [];
    const next = await handleStall(
      makeIo({ log: (line: string) => lines.push(line), send: () => Promise.resolve(null) }),
    );
    expect(next).toMatchObject({ reruns: 1 });
    expect(lines.join("\n")).toContain("重送没成功");
  });
});
