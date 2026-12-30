import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WorkflowLibraryIoPanel } from "./WorkflowLibraryIoPanel";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/components/studio/workflow/workflow-io";

describe("WorkflowLibraryIoPanel reset", () => {
  it("恢复默认会清除显示名、排序和当前模式覆盖", () => {
    const stepsKey = "7::widget::steps";
    const base = {
      direction: "input" as const,
      kind: "widget" as const,
      nodeId: "7",
      name: "steps",
    };
    const storedIO = {
      [stepsKey]: {
        ...base,
        enabled: true,
        required: false,
        label: "自定义步数",
        displayOrder: 9,
        modeOverrides: { t2i: { enabled: false } },
      },
    };
    const workflowIO: WorkflowIOMap = {
      [stepsKey]: { ...base, label: "步数", type: "INT", defaultValue: 20 } as WorkflowIOEntry,
    };
    const onPatchWorkflowIO = vi.fn().mockResolvedValue(undefined);
    render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={storedIO}
        workflowId="wf-1"
        workflowIO={workflowIO}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
    const p = (onPatchWorkflowIO.mock.calls.at(-1)?.[0] ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(p[stepsKey]?.["label"]).toBeUndefined();
    expect(p[stepsKey]?.["displayOrder"]).toBeUndefined();
    expect(
      (p[stepsKey]?.["modeOverrides"] as Record<string, unknown> | undefined)?.["t2i"],
    ).toBeUndefined();
  });
});
