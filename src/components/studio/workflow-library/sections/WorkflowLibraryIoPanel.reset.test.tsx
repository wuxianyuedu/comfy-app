import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WorkflowLibraryIoPanel } from "./WorkflowLibraryIoPanel";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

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
      [stepsKey]: { ...base, label: "步数", type: "INT", defaultValue: 20 },
    };
    const onPatchWorkflowIO = vi
      .fn<(io: Record<string, unknown>) => Promise<void>>()
      .mockResolvedValue(undefined);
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
    const arg = onPatchWorkflowIO.mock.calls.at(-1)?.[0] ?? {};
    const entry = arg[stepsKey];
    if (!isRecord(entry)) {
      throw new Error("expected patched entry");
    }
    expect(Object.hasOwn(entry, "label")).toBe(false);
    expect(Object.hasOwn(entry, "displayOrder")).toBe(false);
    const overrides = entry["modeOverrides"];
    expect(isRecord(overrides) ? Object.hasOwn(overrides, "t2i") : false).toBe(false);
  });
});
