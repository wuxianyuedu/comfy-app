/** 按工作流独立超时的解析口径（ISSUE #5378）。 */
import { describe, expect, it } from "vitest";

import { COMFY_JOB_TIMEOUT_MS } from "~/lib/retry-policy";
import {
  positiveTimeoutMs,
  resolveTaskTimeoutMs,
  resolveWorkflowTimeoutMs,
} from "./workflow-timeout";

const BUILTIN_ID = "nm5ni3vap18nn4kmq4rc2chc";

describe("resolveWorkflowTimeoutMs", () => {
  it("固件值优先于行内 paramMap（改仓库 JSON 即对老行生效）", () => {
    expect(
      resolveWorkflowTimeoutMs({
        workflowId: BUILTIN_ID,
        paramMap: { timeoutMs: 123_000 },
      }),
    ).toBe(900_000);
  });

  it("非固件工作流用行内 paramMap.timeoutMs", () => {
    expect(
      resolveWorkflowTimeoutMs({ workflowId: "wf-other", paramMap: { timeoutMs: 123_000 } }),
    ).toBe(123_000);
  });

  it("开发版行内值优先于固件，正式版仍以固件为权威（#5386）", () => {
    const input = {
      workflowId: BUILTIN_ID,
      paramMap: { timeoutMs: 123_000 },
    };
    expect(resolveWorkflowTimeoutMs({ ...input, nodeEnv: "development" })).toBe(123_000);
    expect(resolveWorkflowTimeoutMs({ ...input, nodeEnv: "production" })).toBe(900_000);
  });

  it("开发版行内非法值回落到固件 / 全局", () => {
    expect(
      resolveWorkflowTimeoutMs({
        nodeEnv: "development",
        workflowId: BUILTIN_ID,
        paramMap: { timeoutMs: "123000" },
      }),
    ).toBe(900_000);
    expect(
      resolveWorkflowTimeoutMs({
        nodeEnv: "development",
        workflowId: "wf-other",
        paramMap: { timeoutMs: 0 },
      }),
    ).toBe(COMFY_JOB_TIMEOUT_MS);
  });

  it("没有配置 / 脏形状回退全局 10min", () => {
    expect(resolveWorkflowTimeoutMs({ workflowId: "wf-other", paramMap: {} })).toBe(
      COMFY_JOB_TIMEOUT_MS,
    );
    expect(resolveWorkflowTimeoutMs({})).toBe(COMFY_JOB_TIMEOUT_MS);
    expect(resolveWorkflowTimeoutMs({ paramMap: "bad" })).toBe(COMFY_JOB_TIMEOUT_MS);
  });
});

describe("resolveTaskTimeoutMs / positiveTimeoutMs", () => {
  it("任务 params 里的正数直接用；老行与非法值回退", () => {
    expect(resolveTaskTimeoutMs({ timeoutMs: 900_000 })).toBe(900_000);
    expect(resolveTaskTimeoutMs({})).toBe(COMFY_JOB_TIMEOUT_MS);
    expect(resolveTaskTimeoutMs(null)).toBe(COMFY_JOB_TIMEOUT_MS);
    expect(resolveTaskTimeoutMs({ timeoutMs: -1 })).toBe(COMFY_JOB_TIMEOUT_MS);
  });

  it("0 / NaN / Infinity / 字符串都不算配置值", () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "600000", null]) {
      expect(positiveTimeoutMs(bad, 7)).toBe(7);
    }
    expect(positiveTimeoutMs(42, 7)).toBe(42);
  });
});
