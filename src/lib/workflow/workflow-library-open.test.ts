// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { subscribeAppEvent } from "~/lib/app-events";

import { requestWorkflowOpen, takePendingWorkflowOpen } from "./workflow-library-open";

describe("workflow-library-open（#5713）", () => {
  it("记下目标工作流并广播切到工作流库视图；目标只被消费一次", () => {
    const navigations: Array<{ section?: string; view: string }> = [];
    const off = subscribeAppEvent("workspace:navigate", (payload) => {
      navigations.push(payload);
    });
    requestWorkflowOpen("wf-target-1");
    off();

    expect(navigations).toEqual([{ view: "workflows" }]);
    expect(takePendingWorkflowOpen()).toBe("wf-target-1");
    expect(takePendingWorkflowOpen()).toBeNull();
  });
});
