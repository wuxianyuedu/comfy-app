/**
 * `scripts/ci/ci-ga-verdict-executor.mjs` 的判据 —— 「这一跳的执行者到底在不在场」。
 *
 * 这一枚读数存在的理由是两种缺席长得一样：`cnb` 不在 PATH 上（spawn 回 `ENOENT` /
 * `status === -1`）与「平台答了个空」在日志上一模一样，而下一步完全不同（装工具 vs
 * 查令牌）。判据因此只认 spawn 层那两个形状：
 *
 *   ① 答了（哪怕答的是 403）就算执行者在场 —— 命令起起来了；
 *   ② 探针自己坏掉（抛错）不构成结论（证据不全不作恶）；
 *   ③ 版本读数只取第一行非空，且长串截到 80，不把整份回显灌进日志。
 */
import { describe, expect, it } from "vitest";

import {
  executorAbsent,
  executorVersionOf,
  probeExecutorAbsent,
} from "../scripts/ci/ci-ga-verdict-executor.mjs";

type Exec = (cmd: string, args: Array<string>) => unknown;

describe("executorAbsent：只认 spawn 层那两个形状", () => {
  it("ENOENT 与 status=-1 都算缺席", () => {
    expect(executorAbsent({ error: "ENOENT", status: -1 })).toBe(true);
    expect(executorAbsent({ error: "ENOENT", status: 1 })).toBe(true);
    expect(executorAbsent({ error: null, status: -1 })).toBe(true);
  });

  it("答了就不算缺席（403 也是答了）", () => {
    expect(executorAbsent({ error: null, status: 1, stderr: "403 Forbidden" })).toBe(false);
    expect(executorAbsent({ error: null, status: 0, stdout: "[]" })).toBe(false);
    /* 起不动但不是「没有这个命令」：那是另一条排查线，不许折成缺席。 */
    expect(executorAbsent({ error: "EACCES", status: 1 })).toBe(false);
  });

  it("非对象回执（null / 字符串 / undefined）不算缺席", () => {
    expect(executorAbsent(null)).toBe(false);
    expect(executorAbsent(undefined)).toBe(false);
    expect(executorAbsent("ENOENT")).toBe(false);
    expect(executorAbsent(0)).toBe(false);
  });
});

describe("probeExecutorAbsent：探针坏掉不构成结论", () => {
  it("回 ENOENT ⇒ 执行者不在场", () => {
    const exec: Exec = () => ({ error: "ENOENT", status: -1 });
    expect(probeExecutorAbsent(exec)).toBe(true);
  });

  it("起得来 ⇒ 在场", () => {
    const exec: Exec = () => ({ error: null, status: 0, stdout: "cnb 1.25.25" });
    expect(probeExecutorAbsent(exec)).toBe(false);
  });

  it("探针自己抛错 ⇒ false（证据不全不作恶，不冒充缺席）", () => {
    const exec: Exec = () => {
      throw new Error("spawn failed");
    };
    expect(probeExecutorAbsent(exec)).toBe(false);
  });
});

describe("executorVersionOf：只念这一跳实际跑的那一版", () => {
  it("取第一行非空输出", () => {
    expect(
      executorVersionOf(() => ({ error: null, status: 0, stderr: "", stdout: "cnb 1.25.25\n" })),
    ).toBe("cnb 1.25.25");
  });

  it("stdout 为空时取 stderr 的第一行（有的版本把版本打到 stderr）", () => {
    expect(
      executorVersionOf(() => ({
        error: null,
        status: 0,
        stderr: "\n  cnb 1.26.0  \n",
        stdout: "",
      })),
    ).toBe("cnb 1.26.0");
  });

  it("起不来 / 没输出 / 探针抛错 ⇒ 空串（话术那边不猜）", () => {
    expect(executorVersionOf(() => ({ error: "ENOENT", status: -1 }))).toBe("");
    expect(executorVersionOf(() => ({ error: null, status: 0, stdout: "\n\n" }))).toBe("");
    expect(
      executorVersionOf(() => {
        throw new Error("boom");
      }),
    ).toBe("");
  });

  it("长串截到 80（整份回显不许灌进轮询日志）", () => {
    const long = "x".repeat(200);
    expect(executorVersionOf(() => ({ error: null, status: 0, stdout: long }))).toHaveLength(80);
  });
});
