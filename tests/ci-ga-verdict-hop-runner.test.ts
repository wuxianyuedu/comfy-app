/**
 * `scripts/ci/ci-ga-verdict-hop-runner.mjs` 的判据 —— ISSUE #6685。
 *
 * 归属链每一跳走 `spawnSync`（`makeRunner`），同步阻塞一次就把事件循环堵住 ⇒ 回读格
 * 轮询循环里「到 deadline 就收工」轮不到执行，真正决定收工的是子进程的 180s。
 * 这一层把每一跳的超时压到剩余预算以内，钉三件事：
 *
 *   ① 剩余预算比单跳上限窄 ⇒ 用剩余预算（180s 缺省不许漏出来）；
 *   ② 预算用尽 / 为负 ⇒ 1ms 而不是 0（`spawnSync` 的 `timeout: 0` 是「不限时」，正好反向）；
 *   ③ 执行者缺席（`run` 为 `null` / 缺省）⇒ 仍是那一份「起不来」的回执，不抛。
 */
import { describe, expect, it } from "vitest";

import {
  makeBudgetedExecutor,
  makeBudgetedRunner,
} from "../scripts/ci/ci-ga-verdict-hop-runner.mjs";

type Exec = (cmd: string, args: Array<string>, opts?: { timeoutMs?: number }) => unknown;

/** 记下每一跳拿到的超时；回执照抄超时那一族的形状（`runGateStep` 的 `timedOut`）。 */
const recording = () => {
  const spent: Array<number | undefined> = [];
  const exec: Exec = (_cmd, _args, opts) => {
    spent.push(opts?.timeoutMs);
    return { error: "ETIMEDOUT", status: -1, stdout: "", stderr: "", timedOut: true };
  };
  return { exec, spent };
};

describe("makeBudgetedRunner：每一跳的超时 = max(1, min(单跳上限, 剩余预算))", () => {
  it("剩余预算比单跳上限窄 ⇒ 用剩余预算（180s 缺省不漏出来）", () => {
    const { exec, spent } = recording();
    makeBudgetedRunner({ remaining: () => 5000, run: exec })("cnb", ["build"]);
    expect(spent).toEqual([5000]);
  });

  it("剩余预算比单跳上限宽 ⇒ 仍是 180s（宽的那一头不许被放大）", () => {
    const { exec, spent } = recording();
    makeBudgetedRunner({ remaining: () => 600_000, run: exec })("cnb", ["build"]);
    expect(spent).toEqual([180_000]);
  });

  it("预算用尽 / 为负 ⇒ 1ms，不是 0（0 在 spawnSync 里等于「不限时」）", () => {
    const { exec, spent } = recording();
    const run = makeBudgetedRunner({ remaining: () => 0, run: exec });
    run("cnb", ["build"]);
    makeBudgetedRunner({ remaining: () => -5000, run: exec })("cnb", ["build"]);
    expect(spent).toEqual([1, 1]);
    expect(spent).not.toContain(0);
  });

  it("调用方自带的更窄超时优先，且其余 opts 原样带下去", () => {
    const seen: Array<{ env?: Record<string, string>; timeoutMs?: number }> = [];
    const exec = (
      _cmd: string,
      _args: Array<string>,
      opts?: { env?: Record<string, string>; timeoutMs?: number },
    ) => {
      seen.push(opts ?? {});
      return { error: null, status: 0, stdout: "", stderr: "" };
    };
    makeBudgetedRunner({ remaining: () => 50_000, run: exec })("cnb", ["build"], {
      env: { FOO: "1" },
      timeoutMs: 100,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ timeoutMs: 100 });
    expect(seen[0]?.env).toEqual({ FOO: "1" });
  });

  it("每一跳各自算一遍：剩余预算往下走，超时跟着往下走", () => {
    const { exec, spent } = recording();
    let left = 9000;
    const run = makeBudgetedRunner({
      remaining: () => left,
      run: (...args) => {
        left -= 3000;
        return exec(...args);
      },
    });
    run("cnb", ["a"]);
    run("cnb", ["b"]);
    run("cnb", ["c"]);
    expect(spent).toEqual([9000, 6000, 3000]);
  });

  it("执行者缺席 ⇒ 回「起不来」那一份回执（不抛、也不会被当作「预算用尽」）", () => {
    for (const run of [null, undefined]) {
      expect(makeBudgetedRunner({ remaining: () => 1000, run })("cnb", ["build"])).toMatchObject({
        error: "ENOENT",
      });
    }
  });
});

describe("makeBudgetedExecutor：谁是执行者与准它挂多久是同一处判据", () => {
  it("注入的假执行者照用，且拿到的是剩余预算", () => {
    const spent: Array<number | undefined> = [];
    const run = (_cmd: string, _args: Array<string>, opts?: { timeoutMs?: number }) => {
      spent.push(opts?.timeoutMs);
      return { error: null, status: 0, stdout: "", stderr: "" };
    };
    const exec = makeBudgetedExecutor({ deadline: 7000, injection: { run }, now: () => 2000 });
    exec("cnb", ["build"]);
    expect(spent).toEqual([5000]);
  });

  it("注入 `null` ⇒ 整条链不取（回「起不来」那一份，不碰平台）", () => {
    const exec = makeBudgetedExecutor({ deadline: 7000, injection: { run: null }, now: () => 0 });
    expect(exec("cnb", ["build"])).toMatchObject({ error: "ENOENT" });
  });
});
