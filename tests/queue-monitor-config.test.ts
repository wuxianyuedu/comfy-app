import { describe, expect, it } from "vitest";

import {
  QUEUE_STATUS_FILTER_OPTIONS,
  averageTerminalDurationMs,
  estimateQueuedWaitMs,
  isQueueStatusFilter,
  promptSummary,
  shortTaskId,
} from "~/components/studio/queue/queue-monitor-config";

describe("queue-monitor-config helpers", () => {
  it("识别状态筛选选项", () => {
    expect(isQueueStatusFilter("failed")).toBe(true);
    expect(isQueueStatusFilter("all")).toBe(true);
    expect(isQueueStatusFilter("unknown")).toBe(false);
    expect(QUEUE_STATUS_FILTER_OPTIONS.some((o) => o.value === "failed")).toBe(true);
  });

  it("生成任务短码和提示词摘要", () => {
    expect(shortTaskId("1234567890abcdef")).toBe("12345678");
    expect(promptSummary("  hello   world  ", 5)).toBe("hello…");
    expect(promptSummary("")).toBeNull();
  });

  it("估算排队等待", () => {
    const rows = [
      {
        status: "SUCCEEDED",
        createdAt: new Date(0),
        claimedAt: new Date(0),
        finishedAt: new Date(1000),
      },
      {
        status: "SUCCEEDED",
        createdAt: new Date(0),
        claimedAt: new Date(0),
        finishedAt: new Date(3000),
      },
    ] as unknown as Parameters<typeof averageTerminalDurationMs>[0];
    expect(averageTerminalDurationMs(rows)).toBe(2000);
    expect(estimateQueuedWaitMs(3, 2000, 500)).toBe(4500);
    expect(estimateQueuedWaitMs(1, null, 500)).toBeNull();
  });
});
