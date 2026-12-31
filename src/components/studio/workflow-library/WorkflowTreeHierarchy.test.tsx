import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import type { WorkflowRow } from "./workflow-library-config";

const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory34(modeContractsStub),
);

beforeEach(() => {
  localStorage.clear();
  modeContractsStub.contracts = [];
});

afterEach(cleanup);

function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-hierarchy",
    name: "演示工作流",
    taskType: "t2i",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

function renderList(workflows: Array<WorkflowRow>) {
  return render(
    <TooltipProvider delay={0}>
      <WorkflowLibraryList
        onSearchChange={() => undefined}
        onSelect={() => undefined}
        search=""
        workflows={workflows}
      />
    </TooltipProvider>,
  );
}

function classTokens(el: HTMLElement | undefined): Array<string> {
  return (el?.className ?? "").split(/\s+/).filter(Boolean);
}

function branchRows(): Array<HTMLElement> {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="disclosure-trigger"]')];
}

function leafOf(name: string): HTMLElement | undefined {
  return screen.getAllByRole("treeitem").find((el) => el.textContent.includes(name));
}

describe("工作流树的层级可读性", () => {
  it("展开态分组头保持侧栏底，不被 ghost 变体染成叶子卡片的 bg-subtle", () => {
    renderList([row()]);

    const branches = branchRows();
    expect(branches.length).toBeGreaterThan(0);
    for (const el of branches) {
      const tokens = classTokens(el);
      expect(tokens).toContain("aria-expanded:bg-panel-deep");
      expect(tokens).not.toContain("aria-expanded:bg-muted");
      expect(tokens).not.toContain("bg-subtle");
    }
  });

  it("叶子卡片按层级整张左移：三级 ml-9、二级 ml-6，且用 w-auto 防溢出", async () => {
    renderList([row({ name: "image_minimax_h3_image_t2i", taskType: "T2I" })]);

    const third = leafOf("image_minimax_h3_image_t2i");
    expect(third?.getAttribute("aria-level")).toBe("3");
    expect(classTokens(third)).toContain("ml-9");
    expect(classTokens(third)).toContain("w-auto");
    expect(classTokens(third)).not.toContain("w-full");
    expect(classTokens(third)).toContain("bg-subtle");

    await userEvent.setup().click(screen.getByRole("radio", { name: "按用途" }));
    const second = leafOf("image_minimax_h3_image_t2i");
    expect(second?.getAttribute("aria-level")).toBe("2");
    expect(classTokens(second)).toContain("ml-6");
    expect(classTokens(second)).toContain("w-auto");
    expect(classTokens(second)).not.toContain("w-full");
  });
});
