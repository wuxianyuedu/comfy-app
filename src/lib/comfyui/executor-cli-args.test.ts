/**
 * CLI 看门狗窗口：从 retry-policy 的绝对上限派生，不再另写 `+15 分钟` 常数。
 */
import { describe, expect, it } from "vitest";

import { COMFY_JOB_ABSOLUTE_TIMEOUT_MS, COMFY_JOB_TIMEOUT_MS } from "~/lib/retry-policy";
import { buildComfyCliRunArgs, cliWatchdogMs } from "./executor-cli-args";

describe("cliWatchdogMs", () => {
  it("缺省等于绝对上限常量；自定义任务超时短于绝对上限时仍取绝对上限", () => {
    expect(cliWatchdogMs(undefined)).toBe(COMFY_JOB_ABSOLUTE_TIMEOUT_MS);
    expect(cliWatchdogMs(COMFY_JOB_TIMEOUT_MS)).toBe(COMFY_JOB_ABSOLUTE_TIMEOUT_MS);
    expect(cliWatchdogMs(900_000)).toBe(COMFY_JOB_ABSOLUTE_TIMEOUT_MS);
  });

  it("任务超时本身超过绝对上限时，看门狗至少不短于任务超时", () => {
    expect(cliWatchdogMs(1_800_000)).toBe(1_800_000);
  });

  it("传给 comfy-cli 的 --timeout 仍是任务超时（秒）", () => {
    const args = buildComfyCliRunArgs({
      host: "127.0.0.1",
      port: 8188,
      timeoutMs: 900_000,
      workflowFile: "wf.json",
    });
    const idx = args.indexOf("--timeout");
    expect(args[idx + 1]).toBe("900");
  });
});
