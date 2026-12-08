// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { subscribeAppEvent } from "../app-events";
import { requestModelTestOpen, takePendingModelTestOpen } from "./model-test-open";

describe("工作流库 → 测试模型的跨页请求（#6358）", () => {
  it("记录目标并广播切到测试模型视图", () => {
    const views: Array<string> = [];
    const off = subscribeAppEvent("workspace:navigate", (payload) => {
      views.push(payload.view);
    });
    requestModelTestOpen("wf-1", "T2I");
    off();
    expect(views).toEqual(["model-test"]);
    expect(takePendingModelTestOpen()).toEqual({ mode: "T2I", workflowId: "wf-1" });
  });

  it("取走即清：一次性命令不是库的数据模型", () => {
    requestModelTestOpen("wf-2");
    expect(takePendingModelTestOpen()).toEqual({ mode: "", workflowId: "wf-2" });
    expect(takePendingModelTestOpen()).toBeNull();
  });
});
