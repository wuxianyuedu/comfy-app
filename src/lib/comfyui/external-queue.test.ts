import { describe, expect, it } from "vitest";

import { externalQueueNotice, externalQueuePromptIds } from "./external-queue";

describe("externalQueuePromptIds", () => {
  it("把 /queue 里不属于本应用的 prompt_id 挑出来（元组与对象两种形态都认，去重）", () => {
    const snapshot = {
      queue_running: [[1, "own-1", {}, {}, []]],
      queue_pending: [[2, "ext-1", {}, {}, []], { prompt_id: "ext-1" }, { prompt_id: "own-2" }],
    };
    expect(externalQueuePromptIds(snapshot, ["own-1", "own-2"])).toEqual(["ext-1"]);
  });

  it("空队列 / 只有本应用任务时没有外部 prompt", () => {
    expect(externalQueuePromptIds({ queue_running: [], queue_pending: [] }, ["own-1"])).toEqual([]);
    expect(
      externalQueuePromptIds({ queue_running: [{ prompt_id: "own-1" }], queue_pending: [] }, [
        "own-1",
      ]),
    ).toEqual([]);
    expect(externalQueuePromptIds(null, ["own-1"])).toEqual([]);
  });
});

describe("externalQueueNotice", () => {
  it("有外部任务时给出统一口径（含「ComfyUI 里有外部任务」与不驱逐说明）", () => {
    const notice = externalQueueNotice(2);
    expect(notice).toContain("ComfyUI 里有外部任务");
    expect(notice).toContain("2 个非本应用提交的 prompt");
    expect(notice).toContain("不会驱逐");
  });

  it("没有外部任务时不占位", () => {
    expect(externalQueueNotice(0)).toBeNull();
    expect(externalQueueNotice(-1)).toBeNull();
  });
});
